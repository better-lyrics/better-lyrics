import {
  AD_PLAYER_BAR_SELECTOR,
  LYRICS_TAB_INDEX,
  PLAYER_PAGE_ID,
  PLAYER_UI_STATE_ATTRIBUTE,
  TAB_HEADER_CLASS,
  TAB_RENDERER_SELECTOR,
} from "@constants";

export function isLyricsTabVisible(doc: Document): boolean {
  const playerPage = doc.getElementById(PLAYER_PAGE_ID);
  const playerState = playerPage?.getAttribute(PLAYER_UI_STATE_ATTRIBUTE);
  const stateAllowsLyrics =
    !playerState ||
    playerState === "PLAYER_PAGE_OPEN" ||
    playerState === "FULLSCREEN" ||
    playerState === "MINIPLAYER_IN_PLAYER_PAGE";
  if (!stateAllowsLyrics) return false;

  const tab =
    playerPage?.getElementsByClassName(TAB_HEADER_CLASS)[LYRICS_TAB_INDEX] ??
    doc.getElementsByClassName(TAB_HEADER_CLASS)[LYRICS_TAB_INDEX];
  if (tab?.getAttribute("aria-selected") !== "true") return false;

  const tabRenderer = doc.querySelector(TAB_RENDERER_SELECTOR);
  return !tabRenderer || tabRenderer.checkVisibility({ visibilityProperty: true });
}

export function isPrimaryPlayerAdPlaying(doc: Document): boolean {
  const bar = doc.querySelector(AD_PLAYER_BAR_SELECTOR);
  return bar !== null && bar === doc.getElementsByTagName(bar.localName)[0];
}
