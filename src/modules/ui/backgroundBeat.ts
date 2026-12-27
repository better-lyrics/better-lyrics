import { logCore } from "@core/logger";

// Use a disposable stream. Routing the player through an AudioContext would permanently
// claim its output, including when the extension reloads or the context is suspended.
type Player = HTMLVideoElement & { captureStream?: () => MediaStream };
export function backgroundBeat() {
  let current: Player | null = null;
  let close: (() => void) | undefined;
  let sample: ((now: number) => number) | undefined;
  let threshold = 0.75;
  function connect(player: Player | null, sensitivity: number) {
    threshold = sensitivity;
    if (current === player) return;
    close?.();
    close = sample = undefined;
    current = player;
    const capture = player?.captureStream;
    if (!player || !capture) return;
    let stream: MediaStream;
    try {
      stream = capture.call(player);
      for (const track of stream.getVideoTracks()) track.stop();
      const audio = stream.getAudioTracks()[0];
      if (!audio) {
        current = null;
        return;
      }
      close = () => audio.stop();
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
        for (const track of stream.getTracks()) track.stop();
        void context.close().catch(error => logCore("Beat analysis cleanup failed", error));
      };
      audio.addEventListener("ended", end);
      document.addEventListener("pointerdown", resume, true);
      document.addEventListener("keydown", resume, true);
      resume();
      const analyser = context.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.3;
      context.createMediaStreamSource(new MediaStream([audio])).connect(analyser);
      const bin = analyser.fftSize / context.sampleRate;
      const low = Math.ceil(40 * bin);
      const bins = new Float32Array(Math.floor(150 * bin) + 1);
      let average = 0,
        previous = 0,
        last = -Infinity,
        onset = -Infinity,
        pulse = 0;
      sample = now => {
        if (context.state !== "running" || audio.muted) return 0;
        const elapsed = now - last;
        if (elapsed < 16) return pulse;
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
        return pulse;
      };
    } catch (error) {
      close?.();
      close = undefined;
      logCore("Beat analysis unavailable", error);
    }
  }
  return { connect, sample: (now: number) => sample?.(now) ?? 0 };
}
