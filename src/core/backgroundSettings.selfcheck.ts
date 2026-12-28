import assert from "node:assert/strict";
import { mergeBackground } from "@core/backgroundSettings";

const theme = { backgroundBrightness: 0.3, kawarpBrightness: 0.4, autoDimBrightArtwork: false };

assert.equal(mergeBackground(theme, {}).autoDimBrightArtwork, false, "an untouched setting follows the theme");
assert.equal(mergeBackground(theme, {}).videoBrightness, 0.3, "the theme's overall brightness reaches video");
assert.equal(
  mergeBackground(theme, { backgroundBrightness: 0.8 }).kawarpBrightness,
  0.8,
  "the user's overall brightness beats the theme's artwork brightness"
);
assert.equal(
  mergeBackground(theme, { backgroundBrightness: 0.8, kawarpBrightness: 0.6 }).kawarpBrightness,
  0.6,
  "the user's artwork brightness beats their overall brightness"
);

assert.equal(mergeBackground({}, {}).audioResponsive, true, "beats are on until someone turns them off");
assert.equal(mergeBackground({ audioResponsive: false }, {}).audioResponsive, false, "a theme can turn beats off");

console.log("background settings passed");
