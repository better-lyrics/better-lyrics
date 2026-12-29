// Finds drum hits in an AnalyserNode's spectrum. Everything is relative to the song's own recent peak,
// so neither the player's volume nor a quiet master changes the outcome. The numbers were tuned on
// the labelled drums of MDB Drums and on synthetic basses, pads and hats.

const LOWS = [
  [35, 70],
  [70, 95],
  [95, 130],
];
const BODY = [
  [150, 220],
  [220, 320],
  [320, 480],
];
const MIDS = [
  [500, 800],
  [800, 1200],
  [1200, 1900],
];
const NOISE = [
  [2000, 2700],
  [2700, 3600],
  [3600, 4800],
  [4800, 6200],
  [6200, 7800],
];
const BANDS_HZ = [...LOWS, ...BODY, ...MIDS, ...NOISE];
const BODY_FROM = LOWS.length;
const MIDS_FROM = BODY_FROM + BODY.length;
const NOISE_FROM = MIDS_FROM + MIDS.length;

/** Displays refresh at up to 240 Hz, but the spectrum hardly changes that fast. */
const STEP_MS = 12;
const LOOK_BACK_MS = 38;
const PEAK_MS = 12_000;
const AVERAGE_MS = 1400;
const COMPRESSION = 15;
/** Two hits closer than this look like one. */
const GAP_MS = 90;
/** The spectrum covers 43 ms, so a hit takes a few frames to reach its full strength. */
const GROW_MS = 50;
const MEMORY_MS = 8000;
const FULL_STRENGTH_RANK = 0.7;
const KICK_FLOOR = 0.17;
/** A rise this close to the song's hard hits is a hit, even when hits come so fast that none stands out. */
const USUAL_HIT = 0.7;
const SNARE_ZOOM = 0.5;
/** Makes soft hits barely move. */
const CONTRAST = 1.5;
const DECAY_MS = 180;

type Frame = { now: number; levels: number[]; amplitudes: number[] };
type Hit = { now: number; before: number[]; snare: boolean; rise: number; click: number };

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const ranked = (values: number[], rank: number) =>
  [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) * rank)];

/** Tells when a value stands out from what it has been lately. Answers by how much, or 0. */
function outlier(floor: number, spread: number) {
  let average = 0;
  let deviation = 0.02;
  let previous = 0;
  return (value: number, elapsed: number, threshold: number) => {
    const limit = floor * threshold + average + spread * threshold * deviation;
    const out = value > limit && value >= 0.9 * previous ? value / limit : 0;
    const share = 1 - Math.exp(-elapsed / AVERAGE_MS);
    previous = value;
    average += (Math.min(value, 3 * limit) - average) * share;
    deviation += (Math.abs(value - average) - deviation) * share;
    return out;
  };
}

/**
 * Returns a function to call on every frame with the spectrum in dB. It answers how far to zoom, from
 * 0 to 1: kicks the most, snares and claps half as much, each by how hard it is for this song.
 */
export function createPercussion() {
  const kicks = outlier(KICK_FLOOR, 1);
  const snares = outlier(0.07, 1.2);
  let frames: Frame[] = [];
  let hits: Hit[] = [];
  let peak = 0;
  let last = Number.NEGATIVE_INFINITY;
  let pulse = 0;

  const risenSince = (before: number[], amplitudes: number[]) =>
    amplitudes.map((value, i) => (i >= MIDS_FROM && i < NOISE_FROM ? 0 : Math.max(0, value - before[i])));
  const hardHit = () =>
    ranked(
      hits.map(({ rise }) => rise),
      FULL_STRENGTH_RANK
    );

  function strength(hit: Hit, amplitudes: number[]) {
    const risen = risenSince(hit.before, amplitudes);
    // The click of a kick can come a frame before its lows, and looks like a snare until then.
    if (Math.hypot(...risen.slice(0, BODY_FROM)) > Math.hypot(...risen.slice(BODY_FROM))) hit.snare = false;
    hit.rise = Math.max(hit.rise, Math.hypot(...risen));
    const hardest = hardHit();
    if (!hardest) return 0;
    // A bass note rises in the lows alone. The beater of a kick is heard further up as well, but lasts
    // so briefly that a frame can miss it. The song's recent kicks together tell.
    const beater = Math.min(1, 2.5 * mean(hits.filter(({ snare }) => !snare).map(({ click }) => click)));
    const kind = hit.snare ? SNARE_ZOOM : 0.2 + 0.8 * beater;
    return kind * Math.min(1, hit.rise / hardest) ** CONTRAST;
  }

  return (spectrum: Float32Array, hzPerBin: number, now: number, threshold = 1) => {
    const elapsed = now - last;
    if (elapsed < STEP_MS) return pulse;
    last = now;
    pulse = elapsed < DECAY_MS * 5 ? pulse * Math.exp(-elapsed / DECAY_MS) : 0;

    const amplitudes = BANDS_HZ.map(([low, high]) => {
      const first = Math.max(1, Math.round(low / hzPerBin));
      const end = Math.min(spectrum.length - 1, Math.max(first, Math.round(high / hzPerBin)));
      let energy = 0;
      for (let bin = first; bin <= end; bin++) energy += 10 ** (spectrum[bin] / 10);
      return Math.sqrt(energy);
    });
    peak = Math.max(...amplitudes, peak * Math.exp(-Math.min(elapsed, PEAK_MS) / PEAK_MS));
    if (!peak) return pulse;

    const levels = amplitudes.map(value => Math.log1p((COMPRESSION * value) / peak));
    // After a gap there is nothing to compare with.
    if (elapsed > 4 * LOOK_BACK_MS) frames = [];
    frames.push({ now, levels, amplitudes });
    while (frames.length > 2 && now - frames[1].now >= LOOK_BACK_MS) frames.shift();
    const before = frames[0];
    const rises = levels.map((level, i) => Math.max(0, level - before.levels[i]));

    const low = mean(rises.slice(0, BODY_FROM));
    const click = low ? Math.min(1, (5 * ranked(rises.slice(NOISE_FROM - 1), 0.5)) / low) : 0;
    const noise = ranked(rises.slice(NOISE_FROM), 0.5);
    const body = mean(rises.slice(BODY_FROM, MIDS_FROM));
    const step = Math.min(elapsed, 100);
    const kick = kicks(low * (0.73 + 0.27 * click), step, threshold);
    const snare = snares(Math.min(noise, body), step, threshold);

    const usual =
      hits.length > 0 &&
      low > KICK_FLOOR * threshold &&
      Math.hypot(...risenSince(before.amplitudes, amplitudes)) > USUAL_HIT * hardHit();

    let hit = hits.at(-1);
    if ((kick || snare || usual) && (!hit || now - hit.now >= GAP_MS)) {
      hit = { now, before: before.amplitudes, snare: !kick && snare > 0, rise: 0, click: 0 };
      hits = hits.filter(old => now - old.now < MEMORY_MS);
      hits.push(hit);
    }
    if (hit && now - hit.now <= GROW_MS) {
      hit.click = Math.max(hit.click, click);
      pulse = Math.max(pulse, strength(hit, amplitudes));
    }
    return pulse;
  };
}
