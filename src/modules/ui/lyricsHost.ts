import { TAB_RENDERER_SELECTOR } from "@constants";
import { isKaraokeLayout } from "@modules/karaoke/state";
import { seekPlayer } from "@modules/lyrics/lyrics";
import { hideAdOverlay, isAdPlaying, isLoaderActive, showAdOverlay } from "@modules/ui/dom";
import { isLyricsTabVisible } from "@modules/ui/lyricsHostState";
import { getResumeScrollElement } from "@modules/ui/resumeScrollButton";
import type { LyricsRendererHost } from "@braccato/core";
import { resetDebugRender, resizeCanvas } from "./animationEngineDebug";
import { type LogSink, logCore } from "@core/logger";

/**
 * The side panel's answers to what a lyrics view cannot work out on its own. Every lookup runs on
 * demand: this is built at import time, long before YouTube Music has rendered a player page.
 */
export const ytmHost: LyricsRendererHost = {
  isViewVisible(): boolean {
    return !isKaraokeLayout() && isLyricsTabVisible(document);
  },
  isLoaderActive,
  syncAdState(): boolean {
    if (!isAdPlaying()) {
      hideAdOverlay();
      return false;
    }
    showAdOverlay();
    return true;
  },
  setResumeAffordanceVisible(visible: boolean): void {
    const resumeButton = getResumeScrollElement();
    if (visible) {
      resumeButton.removeAttribute("autoscroll-hidden");
    } else {
      resumeButton.setAttribute("autoscroll-hidden", "true");
    }
  },
  /**
   * Resolved per call rather than once at creation: the view is built at import time, long before
   * the tab renderer is mounted, and YouTube Music swaps the node out often enough that the tick
   * compares it against the node it observes and reinstalls its ResizeObserver whenever it changed.
   */
  getScrollElement(): HTMLElement | null {
    return document.querySelector<HTMLElement>(TAB_RENDERER_SELECTOR);
  },
  seek: seekPlayer,
  get log(): LogSink {
    return logCore;
  },
  debug: { beginFrame: resetDebugRender, resize: resizeCanvas },
};
