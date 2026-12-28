import { logCore } from "@core/logger";
import { createPercussion } from "@modules/ui/percussion";

// Use a disposable stream. Routing the player through an AudioContext would permanently
// claim its output, including when the extension reloads or the context is suspended.
type Player = HTMLVideoElement & { captureStream?: () => MediaStream };
/** Bass pushes the speed, drum hits the zoom. Each is a pulse from 0 to 1. */
export type Beat = { speed: number; zoom: number };
const SILENT: Beat = { speed: 0, zoom: 0 };
const DEFAULT_THRESHOLD = 0.75;
/** Chrome gives the sound to the newest capture alone, such as the floating window's, and the others go silent. */
const LOST_SOUND_MS = 3000;
const LONGEST_WAIT_MS = 60_000;
export function backgroundBeat() {
  let current: Player | null = null;
  let close: (() => void) | undefined;
  let sample: ((now: number) => Beat) | undefined;
  let threshold = DEFAULT_THRESHOLD;
  let captured: Player | null = null;
  let capturedAt = 0;
  let stream: MediaStream | undefined;
  let wait = LOST_SOUND_MS;
  // Chrome never lets go of a captured stream and gives it new tracks for every song. So there is one per
  // player, and a stream that was replaced must not collect live tracks.
  function capture(player: Player) {
    for (const track of stream?.getTracks() ?? []) track.stop();
    const next = player.captureStream?.();
    stream = next;
    captured = player;
    capturedAt = performance.now();
    if (!next) return;
    for (const track of next.getVideoTracks()) track.stop();
    next.addEventListener("addtrack", ({ track }) => {
      if (track.kind === "video" || next !== stream) track.stop();
    });
  }
  function connect(player: Player | null, sensitivity: number) {
    threshold = sensitivity;
    if (current === player) return;
    close?.();
    close = sample = undefined;
    current = player;
    if (!player?.captureStream) return;
    try {
      const live = () => stream?.getAudioTracks().find(track => track.readyState === "live");
      // A song that is played again after its end gives no new tracks to a stream from before.
      if (captured !== player || (!live() && performance.now() - capturedAt > LOST_SOUND_MS)) capture(player);
      const audio = live();
      if (!audio) {
        current = null;
        return;
      }
      const context = new AudioContext();
      const resume = () => {
        if (context.state === "suspended")
          void context.resume().catch(error => logCore("Beat analysis suspended", error));
      };
      const end = () => connect(null, threshold);
      close = () => {
        audio.removeEventListener("ended", end);
        document.removeEventListener("pointerdown", resume, true);
        document.removeEventListener("keydown", resume, true);
        void context.close().catch(error => logCore("Beat analysis cleanup failed", error));
      };
      audio.addEventListener("ended", end);
      document.addEventListener("pointerdown", resume, true);
      document.addEventListener("keydown", resume, true);
      resume();
      const analyser = context.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.3;
      // Smoothing over time would hide how suddenly a drum sets in.
      const sudden = context.createAnalyser();
      sudden.fftSize = 2048;
      sudden.smoothingTimeConstant = 0;
      const source = context.createMediaStreamSource(new MediaStream([audio]));
      source.connect(analyser);
      source.connect(sudden);
      const bin = analyser.fftSize / context.sampleRate;
      const low = Math.ceil(40 * bin);
      const bins = new Float32Array(Math.floor(150 * bin) + 1);
      const spectrum = new Float32Array(Math.ceil(8000 * bin));
      const percussion = createPercussion();
      let average = 0,
        previous = 0,
        last = -Infinity,
        onset = -Infinity,
        heard = Infinity,
        pulse = 0;
      const drums = (now: number) => {
        sudden.getFloatFrequencyData(spectrum);
        if (spectrum.some(Number.isFinite)) {
          heard = now;
          wait = LOST_SOUND_MS;
        } else if (heard === Infinity) heard = now;
        else if (now - heard > wait) {
          // The next sync captures the player again. A song can also be silent, so ask less and less often.
          wait = Math.min(2 * wait, LONGEST_WAIT_MS);
          captured = null;
          connect(null, threshold);
        }
        return percussion(spectrum, 1 / bin, now, threshold / DEFAULT_THRESHOLD);
      };
      sample = now => {
        if (context.state !== "running" || audio.muted) return SILENT;
        const zoom = drums(now);
        const elapsed = now - last;
        if (elapsed < 16) return { speed: pulse, zoom };
        last = now;
        analyser.getFloatFrequencyData(bins);
        let energy = 0;
        for (let i = low; i < bins.length; i++) if (bins[i] > -70) energy += 10 ** (bins[i] / 10);
        if (elapsed > 500) average = energy;
        const ratio = average ? energy / average : 0;
        pulse *= Math.exp(-elapsed / 180);
        if (energy > previous && ratio > 1 + threshold && now - onset >= 150) {
          onset = now;
          pulse = Math.max(pulse, Math.min(1, 0.35 + Math.log(ratio / (1 + threshold)) * 0.7));
        }
        previous = energy;
        average += (energy - average) * (1 - Math.exp(-elapsed / 1000));
        return { speed: pulse, zoom };
      };
    } catch (error) {
      close?.();
      close = undefined;
      logCore("Beat analysis unavailable", error);
    }
  }
  return { connect, sample: (now: number) => sample?.(now) ?? SILENT };
}
