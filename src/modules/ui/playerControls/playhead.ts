import type { PlayerDetails } from "@core/appState";
import { PROGRESS_JUMP_GLIDE_THRESHOLD_S } from "@constants";

export interface PlaybackSnapshot {
  currentTimeS: number;
  durationS: number;
  playbackRate: number;
  isPlaying: boolean;
  wallTime: number;
}

export function playbackSnapshot(detail: PlayerDetails): PlaybackSnapshot {
  return {
    currentTimeS: detail.currentTime,
    durationS: Number(detail.duration),
    playbackRate: detail.playbackRate ?? 1,
    isPlaying: detail.playing,
    wallTime: detail.browserTime,
  };
}

export function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x));
}

export function easeOutCubic(k: number): number {
  return 1 - (1 - k) ** 3;
}

export function interpolate(snapshot: PlaybackSnapshot | null, nowWall: number): number {
  if (!snapshot) return 0;
  const advance = snapshot.isPlaying ? ((nowWall - snapshot.wallTime) / 1000) * snapshot.playbackRate : 0;
  const value = snapshot.currentTimeS + advance;
  return Math.min(snapshot.durationS, Math.max(0, value));
}

export function lyricTime(snapshot: PlaybackSnapshot, nowWall: number, suppressZeroUntil = 0): number | null {
  // Interpolation would turn a transient zero from a playing source into a small positive seek.
  if (snapshot.currentTimeS === 0 && nowWall < suppressZeroUntil) return null;
  const elapsedS = snapshot.isPlaying ? (Math.max(0, nowWall - snapshot.wallTime) * snapshot.playbackRate) / 1000 : 0;
  return Math.min(snapshot.currentTimeS + elapsedS, snapshot.durationS || Infinity);
}

export function isPlayheadJump(
  displayedS: number,
  targetS: number,
  previousLive: PlaybackSnapshot | null,
  nowWall: number
): boolean {
  if (Math.abs(targetS - displayedS) <= PROGRESS_JUMP_GLIDE_THRESHOLD_S) return false;
  return (
    !previousLive?.isPlaying || Math.abs(targetS - interpolate(previousLive, nowWall)) > PROGRESS_JUMP_GLIDE_THRESHOLD_S
  );
}

export function nextPaintDelay(
  currentS: number,
  durationS: number,
  playbackRate: number,
  steps: number,
  remaining: boolean
): number {
  if (!(playbackRate > 0 && currentS < durationS && steps > 0)) return Infinity;
  const position = Math.round((currentS / durationS) * steps);
  const nextStep = ((position + 0.5) / steps) * durationS;
  const left = durationS - currentS;
  const until = Math.min(
    nextStep - currentS,
    Math.floor(currentS) + 1 - currentS,
    remaining ? left - Math.floor(left) : Infinity
  );
  return (1000 * until) / playbackRate;
}

export function pctFromClientX(rectLeft: number, rectWidth: number, clientX: number): number {
  if (rectWidth <= 0) return 0;
  return clamp01((clientX - rectLeft) / rectWidth);
}
