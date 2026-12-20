import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { applyThemeTransitions, disposeThemeTransitions } from "@modules/ui/themeTransitions";

const { window } = new JSDOM(
  `
<div id="layout" player-ui-state="MINIMIZED">
  <ytmusic-player-page><div id="side-panel"><tp-yt-paper-tab></tp-yt-paper-tab>
  <ytmusic-player-queue-item><span class="song-title">&lt;b&gt;Title&lt;/b&gt;</span></ytmusic-player-queue-item>
  </div></ytmusic-player-page>
</div>`,
  { pretendToBeVisual: true }
);
const { document, MutationObserver, Element, AbortController } = window;
const motion = Object.assign(new window.EventTarget(), { matches: true });
Object.assign(globalThis, { document, MutationObserver, Element, AbortController, matchMedia: () => motion });
Object.assign(Element.prototype, {
  getAnimations: () => [{ finished: new Promise(() => {}) }],
  getBoundingClientRect: () => ({ top: 0, bottom: 42, left: 0, width: 200, height: 42 }),
});
const layout = document.getElementById("layout")!;
const click = () => document.querySelector<HTMLElement>("tp-yt-paper-tab")!.click();
const queue = () => document.querySelector<HTMLElement>(".blyrics-transition-queue");
applyThemeTransitions(".blyrics-transition-enter, .blyrics-transition-queue {}");
layout.setAttribute("player-ui-state", "PLAYER_PAGE_OPEN");
await Promise.resolve();
assert.equal(document.querySelector(".blyrics-transition-enter")?.getAttribute("aria-hidden"), "true");
click();
assert.equal(queue()?.textContent, "<b>Title</b>");
assert.equal(queue()?.childElementCount, 0);
assert.equal(queue()?.style.getPropertyValue("--blyrics-transition-index"), "0");
motion.matches = false;
motion.dispatchEvent(new window.Event("change"));
click();
assert.equal(queue(), null);
motion.matches = true;
applyThemeTransitions("/* .blyrics-transition-queue */");
click();
assert.equal(queue(), null);
disposeThemeTransitions();
window.close();
