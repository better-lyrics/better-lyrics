import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { configureAlbumColors, disposeAlbumColors, setThemeArtwork } from "@modules/ui/mediaColors";

const { window } = new JSDOM("<video></video>");
const images: Cover[] = [];
let reads = 0;
let pixels = Uint8ClampedArray.of(255, 0, 0, 255);
class Cover {
  onload!: () => void;
  constructor() {
    images.push(this);
  }
}

class SamplingCanvas {
  getContext() {
    return {
      drawImage(source: unknown) {
        assert.ok(source instanceof Cover);
      },
      getImageData() {
        reads++;
        return { data: pixels };
      },
    };
  }
}

Object.assign(globalThis, { document: window.document, Image: Cover, OffscreenCanvas: SamplingCanvas });
const style = document.documentElement.style;
const update = () => {};
setThemeArtwork("first");
configureAlbumColors("var(--blyrics-video-primary)", update);
assert.equal(images.length, 0);

const css = "var(--blyrics-video-primary, var(--blyrics-album-primary, white))";
configureAlbumColors(css, update);
setThemeArtwork("second");
images[0].onload();
assert.equal(reads, 0);
images[1].onload();
const colors = configureAlbumColors(css, update);
assert.equal(reads, 1);
assert.equal(images.length, 2);
assert.equal(colors?.["--blyrics-album-primary"], "#ff0000");
assert.equal(style.getPropertyValue("--blyrics-album-brightness"), "0.213");
assert.equal(style.getPropertyValue("--blyrics-video-primary"), "");
assert.equal(style.getPropertyValue("--blyrics-video-brightness"), "");
assert.ok(Object.keys(colors ?? {}).every(key => key.startsWith("--blyrics-album-")));

setThemeArtwork("third");
disposeAlbumColors();
images[2].onload();
assert.equal(style.length, 0);
assert.equal(reads, 1);
// Accent and dominant have deliberately different roles, even on a pale cover.
for (const [base, accent, percent] of [
  ["101828", "ffb37d", 10],
  ["231e72", "ffdc56", 15],
  ["e7e1da", "33888c", 6],
  ["111111", "bbbbbb", 20],
] as const) {
  pixels = new Uint8ClampedArray(400);
  for (let i = 0; i < 100; i++) {
    const rgb = Number.parseInt(i < percent ? accent : base, 16);
    pixels.set([rgb >> 16, (rgb >> 8) & 255, rgb & 255, 255], i * 4);
  }
  configureAlbumColors(css, update);
  setThemeArtwork(base);
  images.at(-1)!.onload();
  assert.equal(style.getPropertyValue("--blyrics-album-primary"), "#" + accent);
  assert.equal(style.getPropertyValue("--blyrics-album-dominant"), "#" + base);
  assert.equal(style.getPropertyValue("--blyrics-album-secondary"), "#" + base);
  disposeAlbumColors();
}
window.close();
