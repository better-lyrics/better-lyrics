import { DOCK_CLASS } from "@constants";
import { AppState } from "@core/appState";
import { isLoaderActive } from "@modules/ui/dom";
import { mainView } from "@modules/ui/mainLyricsView";

const CLEAR_CLASS = `${DOCK_CLASS}--clear`;
/** Pixels the dock may move, or a word grow, until the next look. */
const MARGIN = 24;

/**
 * Lets the dock go without its frost while only the player's background is behind it. That has no
 * detail left to blur, but as it always moves, Chromium would blur it again on every frame.
 */
export function updateDockFrost(): void {
  const dock = document.getElementsByClassName(DOCK_CLASS)[0];
  if (dock) dock.classList.toggle(CLEAR_CLASS, isBackgroundEven() && !hasLyricsBehind(dock));
}

/** A panel that a theme paints could show an edge or a picture. general.css looks for the same. */
function isBackgroundEven(): boolean {
  return !!(
    document.querySelector("#blyrics-gpu-background[data-even][data-opaque]") &&
    document.querySelector("#blyrics-wrapper[data-panel-fade]")
  );
}

/** Nobody keeps looking while the lyrics don't tick, so then anything may have moved there. */
function hasLyricsBehind(dock: Element): boolean {
  if (!AppState.areLyricsTicking || !AppState.playbackSnapshot?.isPlaying || isLoaderActive()) return true;
  const { x, y, width, height } = (dock.firstElementChild ?? dock).getBoundingClientRect();
  return mainView.covers(new DOMRect(x - MARGIN, y - MARGIN, width + 2 * MARGIN, height + 2 * MARGIN));
}
