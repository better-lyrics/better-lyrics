// Smoke test the packaged extension on a local fixture.
import { chromium } from "playwright-core";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
const clip = readFileSync(process.env.CLIP);
const ext = resolve("dist/chrome");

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
  const artworkCalls = [];
  const coverUrl = "https://mvod.itunes.apple.com/cover.mp4";
  await b.route("**/*", route => {
    const url = route.request().url();
    if (url.startsWith("chrome-extension:")) return route.continue();
    if (url === "https://music.youtube.com/") return route.fulfill({ contentType: "text/html", body: fixture });
    if (url.startsWith("https://artwork.boidu.dev/")) {
      artworkCalls.push(new URL(url).searchParams.get("s"));
      return route.fulfill({ headers: { "access-control-allow-origin": "*" }, json: { videoUrl: coverUrl } });
    }
    if (url !== "https://music.youtube.com/clip.mp4" && url !== coverUrl) return route.abort();
    const start = Number(
      route
        .request()
        .headers()
        .range?.match(/^bytes=(\d+)-/)?.[1] ?? 0
    );
    return route.fulfill({
      status: 206,
      contentType: "video/mp4",
      headers: {
        "access-control-allow-origin": "*",
        "accept-ranges": "bytes",
        "content-range": `bytes ${start}-${clip.length - 1}/${clip.length}`,
      },
      body: clip.subarray(start),
    });
  });
  const worker = b.serviceWorkers()[0] || (await b.waitForEvent("serviceworker", { timeout: 10000 }));
  assert.match(await worker.evaluate(() => chrome.runtime.getManifest().name), /Better Lyrics/);
  if (process.env.REAL_TABS) {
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
  // -- Background defaults --------------------------
  await page.waitForSelector('#blyrics-gpu-background[data-opaque][data-range="sdr"]', { timeout: 12000 });
  await worker.evaluate(() => chrome.storage.sync.set({ isGpuBackgroundEnabled: false }));
  await page.waitForSelector("#blyrics-gpu-background", { state: "detached" });
  // Inspect the actual content world so a hidden timer that merely returns
  // early still counts as a wakeup.
  let world;
  if (process.env.REAL_TABS) {
    const extensionId = new URL(worker.url()).host;
    world = contexts.find(c => c.origin.includes(extensionId) && c.auxData?.type === "isolated")?.id;
    assert.ok(world, "Missing extension content world");
    const reply = await cdp.send("Runtime.evaluate", {
      contextId: world,
      expression: `{
      const interval=window.setInterval.bind(window);
      window.polls={250:0,400:0};
      window.counters={palettes:0,readbacks:0};
      window.mediaWork={};
      for(const [proto,name] of [[GPUDevice.prototype,"importExternalTexture"],[GPUCommandEncoder.prototype,"beginComputePass"],[GPUQueue.prototype,"submit"],[HTMLVideoElement.prototype,"requestVideoFrameCallback"]]){
        const call=proto[name];
        mediaWork[name]=0;
        proto[name]=function(...args){mediaWork[name]++;return call.apply(this,args);};
      }
      const copy=GPUCommandEncoder.prototype.copyBufferToBuffer;
      GPUCommandEncoder.prototype.copyBufferToBuffer=function(...args){
        if(args[4]===48) counters.palettes++;
        return copy.apply(this,args);
      };
      for(const [proto,name] of [[GPUBuffer.prototype,"mapAsync"],[OffscreenCanvasRenderingContext2D.prototype,"getImageData"],[CanvasRenderingContext2D.prototype,"getImageData"],[WebGL2RenderingContext.prototype,"readPixels"],[WebGLRenderingContext.prototype,"readPixels"]]){
        const call=proto[name];
        proto[name]=function(...args){counters.readbacks++;return call.apply(this,args);};
      }
      window.setInterval=(fn,ms,...args)=>interval(ms===250||ms===400 ?
        (...values)=>{window.polls[ms]++;return fn(...values)}:fn,ms,...args);
    }`,
    });
    assert.ok(!reply.exceptionDetails);
  }
  // Keep the player running on the default theme. This fixture has no lyric
  // surface, so even a single queue submission would indicate unexpected work.
  async function checkDisabled(label) {
    const snapshot = async () => {
      const reply = await cdp.send("Runtime.evaluate", {
        contextId: world,
        expression: "({...mediaWork, ...counters, ...polls})",
        returnByValue: true,
      });
      assert.ok(!reply.exceptionDetails);
      return reply.result.value;
    };
    const frameCount = () =>
      page.evaluate(() => document.querySelector("video").getVideoPlaybackQuality().totalVideoFrames);
    await page.waitForFunction(() => !document.querySelector("video").paused);
    await page.waitForTimeout(500);
    const before = await snapshot();
    const start = await frameCount();
    await page.waitForTimeout(1500);
    const frames = (await frameCount()) - start;
    const after = await snapshot();
    const work = Object.fromEntries(Object.keys(before).map(key => [key, after[key] - before[key]]));
    console.log(label, { frames, work });
    assert.ok(frames > 10);
    assert.deepEqual(after, before);
    assert.equal(await page.locator("#blyrics-gpu-background").count(), 0);
  }
  const coverContent = () => page.locator("#player-page").evaluate(host => getComputedStyle(host, "::before").content);
  if (world) await checkDisabled("Default theme with background disabled");
  await page.waitForFunction(
    () => getComputedStyle(document.getElementById("player-page"), "::before").content === '""'
  );
  await worker.evaluate(async () => {
    await chrome.storage.sync.set({ isGpuBackgroundHdrEnabled: true });
    await chrome.storage.sync.remove("isGpuBackgroundEnabled");
  });
  await page.waitForSelector("#blyrics-gpu-background", { timeout: 12000 });
  await page.waitForFunction(() => document.querySelector("#blyrics-gpu-background")?.style.opacity === "1");
  assert.equal(await coverContent(), "none");
  const mounted = await page.locator("#blyrics-gpu-background").elementHandle();
  await page.evaluate(() => document.getElementById("player-page").removeAttribute("video-mode"));
  await page.waitForFunction(() => !document.getElementById("player-page").hasAttribute("blyrics-background-opaque"));
  assert.equal(await coverContent(), '""');
  await page.evaluate(() => document.getElementById("player-page").setAttribute("video-mode", ""));
  await page.waitForSelector("#player-page[blyrics-background-opaque]");
  assert.equal(await mounted.evaluate(canvas => canvas === document.getElementById("blyrics-gpu-background")), true);
  assert.equal(await coverContent(), "none");
  await page.evaluate(() => {
    const other = document.createElement("div");
    other.id = "better-lyrics-kawarp-player";
    document.body.append(other);
  });
  await page.waitForSelector("#blyrics-gpu-background", { state: "detached" });
  assert.equal(await coverContent(), '""');
  await page.evaluate(() => document.getElementById("better-lyrics-kawarp-player").remove());
  await page.waitForSelector("#blyrics-gpu-background");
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
  // A page reference must never trigger a video read or a palette request.
  const customCSS =
    readFileSync(resolve("benchmarks/media/video-palette.rics"), "utf8") +
    "\n#player-page { color: var(--blyrics-video-primary, var(--blyrics-album-primary, white)); }";
  await worker.evaluate(customCSS => chrome.storage.sync.set({ customCSS }), customCSS);
  await page.waitForFunction(() => document.querySelector("#blyrics-gpu-background")?.style.opacity === "0.73", null, {
    timeout: 7000,
  });
  assert.equal(await coverContent(), '""');
  await page.waitForTimeout(1400);
  const stats = async () => ({
    ...(world
      ? (
          await cdp.send("Runtime.evaluate", {
            contextId: world,
            expression: "({...window.counters, submits:window.mediaWork.submit})",
            returnByValue: true,
          })
        ).result.value
      : { readbacks: 0, palettes: 0, submits: 0 }),
    ...(await page.evaluate(() => {
      const v = document.querySelector("video"),
        c = document.querySelector("#blyrics-gpu-background");
      return {
        visible: !document.hidden,
        time: v.currentTime,
        buffer: [c?.width, c?.height],
        range: c?.dataset.range,
        requests,
        received,
        updates,
        color: document.documentElement.style.getPropertyValue("--blyrics-video-primary"),
        bl: document.documentElement.hasAttribute("data-lyrics-ytmusic"),
      };
    })),
  });
  const active = await stats();
  console.log("active", active, errors);
  assert.ok(active.bl && active.visible);
  assert.deepEqual(active.buffer, [300, 150]);
  const assertPrivate = sample => {
    assert.equal(sample.received, 0);
    assert.equal(sample.requests, 0);
    assert.equal(sample.updates, 0);
    assert.equal(sample.color, "");
    assert.equal(sample.readbacks, 0);
  };
  assertPrivate(active);
  if (world) assert.ok(active.palettes > 12);
  assert.ok(["sdr", "hdr"].includes(active.range));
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
    assert.ok(start[250] && start[400] === 0);
    await page.waitForTimeout(2200);
    assert.deepEqual(await polls(), start);
    assert.equal(await lookups(), initialLookups);
    await setPipHidden(false);
    assert.equal(await activeTracks(), 1);
    await page.waitForTimeout(2100);
    const pip = await polls();
    const pipLookups = await lookups();
    assert.ok(pipLookups > initialLookups);
    assert.ok(pip[400] === 0 && pip[250] > start[250]);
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
    assert.ok(resumed[250] > pip[250] && resumed[400] === 0);
    console.log("visibility polls", { start, pip, resumed });
  }
  if (process.env.TRACE) {
    const events = [];
    cdp.on("Tracing.dataCollected", d => events.push(...d.value));
    await cdp.send("Tracing.start", { categories: "cc,viz,gpu,blink,devtools.timeline" });
    await page.waitForTimeout(3300);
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
  await page.waitForTimeout(400);
  const seek = await stats();
  if (world) {
    assert.equal(stop.submits, still.submits, "paused playback keeps submitting work");
    await page.waitForTimeout(350);
    assert.equal((await stats()).submits, seek.submits, "paused seek kept rendering");
  }
  await page.evaluate(() => document.querySelector("#movie_player").classList.add("ad-showing"));
  await page.waitForTimeout(650);
  const ad = await stats();
  console.log("paused", stop, still, "seek", seek, "ad", ad);
  for (const sample of [stop, still, seek, ad]) assertPrivate(sample);
  if (world) {
    assert.equal(stop.palettes, still.palettes);
    assert.ok(seek.palettes > still.palettes);
  }
  assert.ok(Math.abs(seek.time - 12) < 0.1);
  assert.equal(await page.locator("#blyrics-gpu-background").count(), 0);
  await page.evaluate(() => document.querySelector("#movie_player").classList.remove("ad-showing"));
  await page.waitForSelector("#blyrics-gpu-background");
  await worker.evaluate(() => chrome.storage.sync.set({ isGpuBackgroundEnabled: false }));
  await page.waitForSelector("#blyrics-gpu-background", { state: "detached" });
  if (world) {
    const detached = await stats();
    await page.evaluate(() => document.querySelector("video").play());
    await page.waitForTimeout(1000);
    const live = await stats();
    assert.ok(live.palettes > detached.palettes + 5);
    assert.equal(live.readbacks, 0);
    await worker.evaluate(() => chrome.storage.sync.set({ customCSS: "" }));
    await checkDisabled("Restored default theme");

    // -- Late and replaced thumbnails --------------------------
    assert.deepEqual(artworkCalls, []);
    await page.evaluate(() => {
      const host = document.getElementById("player-page");
      host.removeAttribute("video-mode");
      const wrapper = document.createElement("div");
      wrapper.id = "art-wrapper";
      host.append(wrapper);
      const detail = {
        videoId: "fixtureCover",
        song: "Cover",
        artist: "Sample",
        duration: "225",
        currentTime: 1,
        browserTime: Date.now(),
        playing: true,
        isPlaying: true,
        contentRect: { width: 512, height: 512 },
      };
      document.dispatchEvent(new CustomEvent("blyrics-send-player-time", { detail }));
    });
    await page.waitForTimeout(500);
    assert.deepEqual(artworkCalls, []);
    await page.evaluate(() => {
      const thumbnail = document.createElement("div");
      thumbnail.id = "thumbnail";
      thumbnail.style.width = thumbnail.style.height = "200px";
      document.getElementById("art-wrapper").append(thumbnail);
    });
    const playingCover = () =>
      page.waitForFunction(
        () => {
          const cover = document.querySelector("#thumbnail #blyrics-animated-art");
          return cover?.muted && cover.loop && !cover.paused && cover.currentTime > 0;
        },
        null,
        { timeout: 7000 }
      );
    await playingCover();
    await page.evaluate(() => {
      const thumbnail = document.getElementById("thumbnail");
      thumbnail.replaceWith(thumbnail.cloneNode(false));
    });
    await playingCover();
    assert.deepEqual(artworkCalls, ["Cover"]);
    await worker.evaluate(() => chrome.storage.sync.set({ isAnimatedAlbumArtEnabled: false }));
    await page.waitForSelector("#blyrics-animated-art", { state: "detached" });
    assert.equal(await page.locator("#movie_player video").getAttribute("src"), "/clip.mp4");
  }
  assert.deepEqual(errors, []);
} finally {
  await b.close();
}
