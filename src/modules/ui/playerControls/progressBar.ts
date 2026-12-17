import { PROGRESS_FRAME_CUTOFF_MS, PROGRESS_PAINT_STEPS_PER_DEVICE_PX, PROGRESS_WAKE_LEAD_MS } from "@constants";
import { measureWidth, observeLayoutWidth } from "@modules/ui/layout/layoutWidth";
import {
  clamp01,
  easeOutCubic,
  interpolate,
  isPlayheadJump,
  nextPaintDelay,
  pctFromClientX,
  type PlaybackSnapshot,
} from "@modules/ui/playerControls/playhead";
import { formatRemaining, formatTime } from "@modules/ui/playerControls/timeFormat";

type EndTimeMode = "total" | "remaining";

interface ProgressBarOptions {
  doc: Document;
  getSnapshot: () => PlaybackSnapshot | null;
  onSeek: (seconds: number) => void;
  initialEndMode?: EndTimeMode;
  onEndModeChange?: (mode: EndTimeMode) => void;
}

export interface ProgressBarHandle {
  element: HTMLElement;
  refresh: () => void;
  destroy: () => void;
}

const GLIDE_MS = 260;
const SEEK_LATCH_TOLERANCE_S = 1;
const SEEK_LATCH_TIMEOUT_MS = 2000;

export function createProgressBar(options: ProgressBarOptions): ProgressBarHandle {
  const { doc, getSnapshot, onSeek, initialEndMode, onEndModeChange } = options;
  const win = doc.defaultView ?? window;

  const element = doc.createElement("div");
  element.className = "blyrics-progress";

  const bar = doc.createElement("div");
  bar.className = "blyrics-progress__bar";
  const fillClip = doc.createElement("div");
  fillClip.className = "blyrics-progress__fill-clip";
  const fill = doc.createElement("div");
  fill.className = "blyrics-progress__fill";
  fillClip.appendChild(fill);
  const knob = doc.createElement("div");
  knob.className = "blyrics-progress__knob";
  const dot = doc.createElement("span");
  dot.className = "blyrics-progress__knob-dot";
  knob.appendChild(dot);
  bar.append(fillClip, knob);

  const times = doc.createElement("div");
  times.className = "blyrics-progress__times";
  const elapsed = doc.createElement("span");
  elapsed.className = "blyrics-progress__elapsed";
  const endTime = doc.createElement("button");
  endTime.type = "button";
  endTime.className = "blyrics-progress__end";
  endTime.dataset.mode = initialEndMode ?? "total";
  times.append(elapsed, endTime);

  element.append(bar, times);

  let barWidth = 0;
  let dragging = false;
  let displayedS: number | null = null;
  let gliding = false;
  let glideFrom = 0;
  let glideStart = 0;
  let glideTarget = 0;
  let glideTracksLive = false;
  let scrubValue = 0;
  let pendingSeekS: number | null = null;
  let pendingSeekWall = 0;
  let frame: number | null = null;
  let running = false;
  let wake: number | undefined;
  let previousLive: PlaybackSnapshot | null = null;

  const barWidthObservation = observeLayoutWidth(
    () => bar,
    width => {
      barWidth = width ?? 0;
      refresh();
    }
  );

  const positionFor = (clientX: number): number => {
    const rect = bar.getBoundingClientRect();
    return pctFromClientX(rect.left, rect.width, clientX);
  };

  let paintedFill = Number.NaN;
  let paintedKnob = Number.NaN;
  let paintedElapsed = Number.NaN;
  let paintedEnd = Number.NaN;
  let paintedRemaining = false;
  let paintedDuration = Number.NaN;

  const paint = (currentS: number, durationS: number): number => {
    const pct = durationS > 0 ? clamp01(currentS / durationS) : 0;
    const step = 1 / (PROGRESS_PAINT_STEPS_PER_DEVICE_PX * (win.devicePixelRatio || 1));
    const knobPx = Math.round((pct * barWidth) / step) * step;
    const ratio = barWidth > 0 ? knobPx / barWidth : pct;
    if (ratio !== paintedFill) {
      fill.style.transform = `scaleX(${ratio})`;
      paintedFill = ratio;
    }
    if (knobPx !== paintedKnob) {
      knob.style.transform = `translateX(${knobPx}px)`;
      paintedKnob = knobPx;
    }
    const seconds = Math.floor(currentS);
    if (paintedElapsed !== seconds) {
      elapsed.textContent = formatTime(currentS);
      paintedElapsed = seconds;
    }
    const remaining = endTime.dataset.mode === "remaining";
    const end = Math.floor(remaining ? durationS - currentS : durationS);
    if (paintedEnd !== end || paintedRemaining !== remaining) {
      endTime.textContent = remaining ? formatRemaining(currentS, durationS) : formatTime(durationS);
      paintedEnd = end;
      paintedRemaining = remaining;
    }
    paintedDuration = durationS;
    return barWidth / step;
  };

  const liveTarget = (snapshot: PlaybackSnapshot | null, now: number, nowWall: number): number => {
    const live = interpolate(snapshot, nowWall);
    if (pendingSeekS === null) return live;
    if (Math.abs(live - pendingSeekS) < SEEK_LATCH_TOLERANCE_S || now - pendingSeekWall > SEEK_LATCH_TIMEOUT_MS) {
      pendingSeekS = null;
      return live;
    }
    return pendingSeekS;
  };

  function refresh(): void {
    if (!running || frame !== null) return;
    if (wake !== undefined) {
      win.clearTimeout(wake);
      wake = undefined;
    }
    frame = win.requestAnimationFrame(tick);
  }

  function tick(): void {
    frame = null;
    const snapshot = getSnapshot();
    const durationS = snapshot?.durationS ?? 0;
    const now = win.performance.now();
    const nowWall = win.Date.now();

    if (gliding) {
      const target = glideTracksLive ? liveTarget(snapshot, now, nowWall) : glideTarget;
      const k = clamp01((now - glideStart) / GLIDE_MS);
      displayedS = glideFrom + (target - glideFrom) * easeOutCubic(k);
      if (k >= 1) {
        gliding = false;
        displayedS = target;
      }
    } else if (dragging) {
      displayedS = scrubValue;
    } else {
      const target = liveTarget(snapshot, now, nowWall);
      if (displayedS === null || !isPlayheadJump(displayedS, target, previousLive, nowWall)) {
        displayedS = target;
      } else {
        gliding = true;
        glideTracksLive = true;
        glideFrom = displayedS;
        glideStart = now;
      }
    }

    previousLive = gliding || dragging || pendingSeekS !== null ? null : snapshot;
    const steps = paint(displayedS, durationS);
    if (gliding || pendingSeekS !== null) {
      refresh();
    } else if (!dragging && snapshot?.isPlaying) {
      const delay = nextPaintDelay(
        displayedS,
        durationS,
        snapshot.playbackRate,
        steps,
        endTime.dataset.mode === "remaining"
      );
      if (delay <= PROGRESS_FRAME_CUTOFF_MS) refresh();
      else if (Number.isFinite(delay)) wake = win.setTimeout(refresh, delay - PROGRESS_WAKE_LEAD_MS);
    }
  }

  const start = (): void => {
    if (running) return;
    running = true;
    barWidth = measureWidth(bar) ?? barWidth;
    refresh();
  };

  const stop = (): void => {
    if (!running) return;
    running = false;
    win.clearTimeout(wake);
    wake = undefined;
    if (frame !== null) win.cancelAnimationFrame(frame);
    frame = null;
    gliding = false;
    displayedS = null;
    previousLive = null;
  };

  const onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0) return;
    pendingSeekS = null;
    const durationS = getSnapshot()?.durationS ?? 0;
    dragging = true;
    refresh();
    bar.classList.add("dragging");
    bar.setPointerCapture(event.pointerId);
    const clicked = positionFor(event.clientX) * durationS;
    glideFrom = displayedS ?? interpolate(getSnapshot() ?? null, win.Date.now());
    glideTarget = clicked;
    glideTracksLive = false;
    scrubValue = clicked;
    glideStart = win.performance.now();
    gliding = true;
  };

  const onPointerMove = (event: PointerEvent): void => {
    if (!dragging) return;
    gliding = false;
    const durationS = getSnapshot()?.durationS ?? 0;
    scrubValue = positionFor(event.clientX) * durationS;
    refresh();
  };

  const onPointerUp = (event: PointerEvent): void => {
    if (!dragging) return;
    dragging = false;
    bar.classList.remove("dragging");
    if (bar.hasPointerCapture(event.pointerId)) bar.releasePointerCapture(event.pointerId);
    const durationS = getSnapshot()?.durationS ?? 0;
    const target = gliding ? glideTarget : scrubValue;
    const seekS = clamp01(durationS > 0 ? target / durationS : 0) * durationS;
    pendingSeekS = seekS;
    pendingSeekWall = win.performance.now();
    refresh();
    onSeek(seekS);
  };

  const onEndClick = (): void => {
    const first = endTime.getBoundingClientRect();
    const nextMode: EndTimeMode = endTime.dataset.mode === "remaining" ? "total" : "remaining";
    endTime.dataset.mode = nextMode;
    onEndModeChange?.(nextMode);
    const snapshot = getSnapshot();
    paint(interpolate(snapshot ?? null, win.Date.now()), snapshot?.durationS ?? 0);
    refresh();
    const last = endTime.getBoundingClientRect();
    const dx = first.right - last.right;
    const scale = last.width > 0 ? first.width / last.width : 1;
    endTime.animate(
      [
        { transform: `translateX(${dx}px) scale(${scale})`, opacity: 0 },
        { transform: "none", opacity: 1 },
      ],
      { duration: 420, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }
    );
  };

  bar.addEventListener("pointerdown", onPointerDown);
  bar.addEventListener("pointermove", onPointerMove);
  bar.addEventListener("pointerup", onPointerUp);
  bar.addEventListener("pointercancel", onPointerUp);
  endTime.addEventListener("click", onEndClick);

  const visibilityObserver = new win.IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) start();
    else stop();
  });
  visibilityObserver.observe(element);

  return {
    element,
    refresh() {
      const snapshot = getSnapshot();
      if (!snapshot?.isPlaying && snapshot?.currentTimeS === displayedS && snapshot?.durationS === paintedDuration)
        return;
      refresh();
    },
    destroy(): void {
      stop();
      barWidthObservation.destroy();
      visibilityObserver.disconnect();
    },
  };
}
