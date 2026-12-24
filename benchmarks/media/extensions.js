// Smoke test the packaged extensions in separate isolated worlds on a local fixture.
import { chromium } from "playwright-core";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
const clip = readFileSync(process.env.CLIP);
const builtin = !!process.env.BUILTIN;
const legacy = !!process.env.LEGACY;
const shaders = resolve(process.env.SHADERS, "build/chrome-mv3-prod");
const ext = builtin ? resolve("dist/chrome") : [resolve("dist/chrome"), shaders].join(",");

const b = await chromium.launchPersistentContext("", {
  executablePath: process.env.CHROME_PATH,
  headless: false,
  ignoreDefaultArgs: [
    "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding",
    "--disable-background-timer-throttling",
  ],
  chromiumSandbox: true,
  viewport: { width: 1280, height: 720 },
  args: [
    "--disable-extensions-except=" + ext,
    "--load-extension=" + ext,
    "--enable-gpu",
    "--enable-unsafe-webgpu",
    "--ignore-gpu-blocklist",
    "--use-angle=vulkan",
    "--enable-features=Vulkan",
    "--disable-vulkan-surface",
    "--host-resolver-rules=MAP * ~NOTFOUND",
  ],
});
try {
  const page = b.pages()[0];
  const cdp = await b.newCDPSession(page);
  const errors = [];
  const contexts = [];
  cdp.on("Runtime.executionContextCreated", ({ context }) => contexts.push(context));
  await cdp.send("Runtime.enable");
  page.on("console", msg => {
    if (process.env.DEBUG_BL) console.log(msg.type(), msg.text().slice(0, 280));
  });
  page.on("pageerror", e => errors.push(e.message.slice(0, 95)));
  const fixture =
    '<!doctype html><style>html,body{margin:0;background:black}#player-page{display:block;position:relative;width:1040px;height:584px;margin:64px 0 0 240px}video{width:640px;height:360px}</style><ytmusic-app><ytmusic-player-page id="player-page" video-mode><div id="movie_player"><video playsinline autoplay muted loop src="/clip.mp4"></video></div></ytmusic-player-page><ytmusic-player-bar></ytmusic-player-bar></ytmusic-app>';
  await b.route("**/*", route => {
    const url = route.request().url();
    if (url.startsWith("chrome-extension:")) return route.continue();
    if (url === "https://music.youtube.com/") return route.fulfill({ contentType: "text/html", body: fixture });
    if (url !== "https://music.youtube.com/clip.mp4") return route.abort();
    const start = Number(
      route
        .request()
        .headers()
        .range?.match(/^bytes=(\d+)-/)?.[1] ?? 0
    );
    return route.fulfill({
      status: 206,
      contentType: "video/mp4",
      headers: { "accept-ranges": "bytes", "content-range": `bytes ${start}-${clip.length - 1}/${clip.length}` },
      body: clip.subarray(start),
    });
  });
  const worker = b.serviceWorkers()[0] || (await b.waitForEvent("serviceworker", { timeout: 10000 }));
  assert.match(await worker.evaluate(() => chrome.runtime.getManifest().name), /Better Lyrics/);
  if (builtin && process.env.REAL_TABS) {
    await page.addInitScript(() => {
      const interval = window.setInterval.bind(window);
      window.lookupPolls = 0;
      window.setInterval = (fn, ms, ...args) =>
        interval(
          ms === 1000
            ? (...values) => {
                window.lookupPolls++;
                return fn(...values);
              }
            : fn,
          ms,
          ...args
        );
    });
  }
  await page.goto("https://music.youtube.com/");
  await page.bringToFront();
  assert.equal(await page.locator("#blyrics-gpu-background").count(), 0);
  // Inspect the actual content world so a hidden timer that merely returns
  // early still counts as a wakeup.
  let world;
  if (builtin && process.env.REAL_TABS) {
    const extensionId = new URL(worker.url()).host;
    world = contexts.find(c => c.origin.includes(extensionId) && c.auxData?.type === "isolated")?.id;
    assert.ok(world, "Missing extension content world");
    await cdp.send("Runtime.evaluate", {
      contextId: world,
      expression: `{
      const interval=window.setInterval.bind(window);
      window.polls={250:0,400:0};
      window.setInterval=(fn,ms,...args)=>interval(ms===250||ms===400 ?
        (...values)=>{window.polls[ms]++;return fn(...values)}:fn,ms,...args);
    }`,
    });
  }
  await worker.evaluate(() =>
    chrome.storage.sync.set({ isGpuBackgroundEnabled: true, isGpuBackgroundHdrEnabled: true })
  );
  await page.waitForSelector(builtin ? "#blyrics-gpu-background" : "#better-lyrics-kawarp-player canvas", {
    timeout: 12000,
  });
  await page.evaluate(() => {
    window.received = 0;
    window.updates = 0;
    window.requests = 0;
    const v = document.querySelector("video");
    v.addEventListener("blyrics:video-colors:v1", () => window.received++);
    v.addEventListener("blyrics:video-palette:v1", () => window.requests++);
    document.addEventListener("blyrics:video-colors-changed", () => window.updates++);
    return v.play();
  });
  // The Shaders bridge also works with the published compiler through page CSS.
  const customCSS = builtin
    ? "@lyrics { line:active { color: video.primary; } }"
    : "#player-page { color: var(--blyrics-video-primary); }";
  await worker.evaluate(customCSS => chrome.storage.sync.set({ customCSS }), customCSS);
  await page.waitForFunction(() => window.updates >= 4, null, { timeout: 7000 });
  await page.waitForTimeout(200);
  const stats = () =>
    page.evaluate(() => {
      const v = document.querySelector("video"),
        c = document.querySelector("#blyrics-gpu-background, #better-lyrics-kawarp-player canvas");
      return {
        visible: !document.hidden,
        time: v.currentTime,
        buffer: [c?.width, c?.height],
        range: c?.dataset.range,
        filter: c && getComputedStyle(c.parentNode).filter,
        requests,
        received,
        updates,
        color: document.documentElement.style.getPropertyValue("--blyrics-video-primary"),
        bl: document.documentElement.hasAttribute("data-lyrics-ytmusic"),
      };
    });
  const active = await stats();
  console.log("active", active, errors);
  assert.ok(active.bl && active.visible && active.updates > 0 && active.color);
  assert.deepEqual(active.buffer, [300, 150]);
  if (builtin) {
    assert.ok(["sdr", "hdr"].includes(active.range));
    assert.equal(active.received, 0);
    assert.ok(active.requests < active.updates);
  } else if (legacy) {
    assert.equal(active.received, 0);
    assert.match(active.filter, /brightness/);
  } else {
    assert.ok(active.requests > 0);
    assert.equal(active.received, active.requests);
    assert.equal(active.filter, "none");
  }
  if (world) {
    const polls = async () =>
      (await cdp.send("Runtime.evaluate", { contextId: world, expression: "window.polls", returnByValue: true })).result
        .value;
    // Exercise the packaged PiP host in its isolated world. Keep the same
    // A/V source while switching modes so stale capture tracks are observable.
    const isolated = async expression => {
      const reply = await cdp.send("Runtime.evaluate", { contextId: world, expression, returnByValue: true });
      assert.equal(reply.exceptionDetails, undefined, reply.exceptionDetails?.exception?.description);
      return reply.result.value;
    };
    await isolated(`{
      const capture = HTMLVideoElement.prototype.captureStream;
      window.captures = [];
      HTMLVideoElement.prototype.captureStream = function () {
        const stream = capture.call(this);
        captures.push(...stream.getVideoTracks());
        return stream;
      };
    }`);
    await page.evaluate(() => {
      const button = document.createElement("button");
      button.className = "player-minimize-button";
      document.body.append(button);
      button.click();
      button.remove();
    });
    await page.waitForFunction(() => document.documentElement.hasAttribute("blyrics-pip-visible"), null, {
      timeout: 5000,
    });
    const activeTracks = () => isolated('captures.filter(track => track.readyState === "live").length');
    assert.equal(await activeTracks(), 1);
    await page.evaluate(() => document.querySelector("ytmusic-player-page").removeAttribute("video-mode"));
    assert.equal(await activeTracks(), 0);
    await page.evaluate(() => document.querySelector("ytmusic-player-page").setAttribute("video-mode", ""));
    assert.equal(await activeTracks(), 1);
    // Simulate occlusion inside the actual PiP document. The window stays open.
    const setPipHidden = hidden =>
      isolated(`{
      const doc = documentPictureInPicture.window.document;
      if (${hidden}) Object.defineProperty(doc, "hidden", {value: true, configurable: true});
      else delete doc.hidden;
      doc.dispatchEvent(new Event("visibilitychange"));
    }`);
    await setPipHidden(true);
    assert.equal(await activeTracks(), 0);
    const cover = await b.newPage();
    await cover.bringToFront();
    await page.waitForFunction(() => document.hidden, null, { polling: 100, timeout: 3000 });
    const lookups = () => page.evaluate(() => window.lookupPolls);
    const initialLookups = await lookups();
    assert.ok(initialLookups > 0);
    // An open but hidden PiP window has no visible consumer.
    assert.ok(await page.evaluate(() => document.documentElement.hasAttribute("blyrics-pip-open")));
    const start = await polls();
    assert.ok(start[250] && start[400]);
    await page.waitForTimeout(2200);
    assert.deepEqual(await polls(), start);
    assert.equal(await lookups(), initialLookups);
    await setPipHidden(false);
    assert.equal(await activeTracks(), 1);
    await page.waitForTimeout(2100);
    const pip = await polls();
    const pipLookups = await lookups();
    assert.ok(pipLookups > initialLookups);
    assert.ok(pip[400] > start[400] && pip[250] === start[250]);
    await isolated("documentPictureInPicture.window.close()");
    await page.waitForTimeout(1500);
    assert.deepEqual(await polls(), pip);
    assert.equal(await lookups(), pipLookups);
    assert.equal(await activeTracks(), 0);
    assert.equal(await page.evaluate(() => document.documentElement.hasAttribute("blyrics-pip-open")), false);
    await cover.close();
    await page.bringToFront();
    await page.waitForTimeout(1100);
    const resumed = await polls();
    assert.ok((await lookups()) > pipLookups);
    assert.ok(resumed[250] > pip[250] && resumed[400] > pip[400]);
    console.log("visibility polls", { start, pip, resumed });
  }
  if (process.env.TRACE) {
    const events = [];
    cdp.on("Tracing.dataCollected", d => events.push(...d.value));
    await cdp.send("Tracing.start", { categories: "cc,viz,gpu,blink,devtools.timeline" });
    await page.waitForTimeout(1200);
    const style = await page.addStyleTag({
      content: "#better-lyrics-kawarp-player{filter:none!important;transition:none!important}",
    });
    await page.waitForTimeout(1200);
    await style.evaluate(s => s.remove());
    await page.waitForTimeout(900);
    const complete = new Promise(r => cdp.once("Tracing.tracingComplete", r));
    await cdp.send("Tracing.end");
    await complete;
    writeFileSync(process.env.TRACE, JSON.stringify({ traceEvents: events }));
    console.log("trace events", events.length);
  }
  await page.evaluate(() => document.querySelector("video").pause());
  await page.waitForTimeout(600);
  const stop = await stats();
  await page.waitForTimeout(650);
  const still = await stats();
  await page.evaluate(async () => {
    const video = document.querySelector("video");
    const ready = new Promise(resolve => video.addEventListener("seeked", resolve, { once: true }));
    video.currentTime = 12;
    await ready;
  });
  await page.waitForFunction(
    () => {
      const video = document.querySelector("video");
      return (
        !video.seeking &&
        video.readyState >= 2 &&
        document.documentElement.style.getPropertyValue("--blyrics-video-primary")
      );
    },
    null,
    { timeout: 5000 }
  );
  const seek = await stats();
  await page.evaluate(() => document.querySelector("#movie_player").classList.add("ad-showing"));
  await page.waitForTimeout(650);
  const ad = await stats();
  console.log("paused", stop, still, "seek", seek, "ad", ad);
  assert.ok(stop.color && seek.color);
  assert.equal(stop.requests, still.requests);
  assert.ok(Math.abs(seek.time - 12) < 0.1);
  assert.equal(ad.color, "");
  if (!legacy && !builtin) assert.equal(seek.received, still.received + 1);
  assert.equal(await page.locator("#blyrics-gpu-background").count(), 0);
  if (builtin) {
    await page.evaluate(() => document.querySelector("#movie_player").classList.remove("ad-showing"));
    await page.waitForSelector("#blyrics-gpu-background");
    await worker.evaluate(() => chrome.storage.sync.set({ isGpuBackgroundEnabled: false }));
    await page.waitForSelector("#blyrics-gpu-background", { state: "detached" });
  }
  assert.deepEqual(errors, []);
} finally {
  await b.close();
}
