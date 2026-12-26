import { strict as assert } from "node:assert";
import { JSDOM } from "jsdom";
import { AD_PLAYING_ATTR, PLAYER_BAR_SELECTOR, TAB_HEADER_CLASS } from "@constants";
import { isLyricsTabVisible, isSongChangeReset } from "@modules/ui/lyricsHostState";
import { isPrimaryPlayerAdPlaying } from "@modules/ui/playerControls/playerBarControls";

assert.equal(isSongChangeReset(0, "?v=next", "playing"), true);
assert.equal(isSongChangeReset(120, "?v=next", "playing"), false, "a stale watch URL must not block manual scrolling");

const { window } = new JSDOM();
const doc = window.document;
const page = doc.createElement("ytmusic-player-page");
page.id = "player-page";
doc.body.append(page);
assert.equal(isLyricsTabVisible(doc), false);

const queue = doc.createElement("button");
queue.className = TAB_HEADER_CLASS;
const lyrics = queue.cloneNode() as HTMLElement;
page.append(queue, lyrics);
assert.equal(isLyricsTabVisible(doc), false);
lyrics.setAttribute("aria-selected", "true");
assert.equal(isLyricsTabVisible(doc), true, "the selected tab works before the page gets its first state");

for (const state of ["PLAYER_PAGE_OPEN", "MINIPLAYER_IN_PLAYER_PAGE", "FULLSCREEN"]) {
  page.setAttribute("player-ui-state", state);
  assert.equal(isLyricsTabVisible(doc), true);
}
page.setAttribute("player-ui-state", "CLOSED");
assert.equal(isLyricsTabVisible(doc), false);
page.removeAttribute("player-ui-state");

const renderer = doc.createElement("div");
renderer.id = "tab-renderer";
renderer.checkVisibility = options => !options?.visibilityProperty;
page.append(renderer);
assert.equal(isLyricsTabVisible(doc), false, "a hidden renderer still suppresses the host");
renderer.remove();

const replacement = page.cloneNode(true) as HTMLElement;
page.replaceWith(replacement);
replacement.lastElementChild?.removeAttribute("aria-selected");
assert.equal(isLyricsTabVisible(doc), false, "a remount cannot reuse the old tab");
doc.body.append(queue, lyrics);
assert.equal(isLyricsTabVisible(doc), false, "tabs on the player page take precedence");
replacement.replaceChildren();
assert.equal(isLyricsTabVisible(doc), true, "fall back to the document while the tabs are outside the page");
replacement.remove();
assert.equal(isLyricsTabVisible(doc), true);

const bar = doc.createElement(PLAYER_BAR_SELECTOR);
const next = doc.createElement(PLAYER_BAR_SELECTOR);
next.setAttribute(AD_PLAYING_ATTR, "");
assert.equal(isPrimaryPlayerAdPlaying(doc), false);
doc.body.append(bar, next);
assert.equal(isPrimaryPlayerAdPlaying(doc), false, "a second bar cannot obscure the playing song");
bar.remove();
assert.equal(isPrimaryPlayerAdPlaying(doc), true);
next.removeAttribute(AD_PLAYING_ATTR);
assert.equal(isPrimaryPlayerAdPlaying(doc), false);
window.close();
