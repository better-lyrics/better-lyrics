import {
  LYRICS_TAB_INDEX,
  PLAYER_PAGE_ID,
  PLAYER_UI_STATE_ATTRIBUTE,
  TAB_HEADER_CLASS,
  TAB_RENDERER_SELECTOR,
} from "@constants";

/** A closed player page keeps its size: YouTube Music hides it with `visibility`, below the window. */
export function isPlayerPageClosed(playerPage: Element | null): boolean {
  const playerState = playerPage?.getAttribute(PLAYER_UI_STATE_ATTRIBUTE);
  return (
    !!playerState &&
    playerState !== "PLAYER_PAGE_OPEN" &&
    playerState !== "FULLSCREEN" &&
    playerState !== "MINIPLAYER_IN_PLAYER_PAGE"
  );
}

export function isLyricsTabVisible(doc: Document): boolean {
  const playerPage = doc.getElementById(PLAYER_PAGE_ID);
  if (isPlayerPageClosed(playerPage)) return false;

  const tab =
    playerPage?.getElementsByClassName(TAB_HEADER_CLASS)[LYRICS_TAB_INDEX] ??
    doc.getElementsByClassName(TAB_HEADER_CLASS)[LYRICS_TAB_INDEX];
  if (tab?.getAttribute("aria-selected") !== "true") return false;

  const tabRenderer = doc.querySelector(TAB_RENDERER_SELECTOR);
  return !tabRenderer || tabRenderer.checkVisibility({ visibilityProperty: true });
}

/** YouTube Music resets the panel to the top before the new song's player snapshot arrives. */
export function isSongChangeReset(scrollTop: number, search: string, playingVideoId: string | null): boolean {
  if (scrollTop !== 0) return false;
  const urlVideoId = new URLSearchParams(search).get("v");
  return urlVideoId !== null && urlVideoId !== playingVideoId;
}
