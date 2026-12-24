// Browser checks for a local Braccato build. Uses no network or account.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createRequire } from "node:module";
import { chromium } from "playwright-core";
const require = createRequire(import.meta.url);
const { PNG } = require("playwright-core/lib/utilsBundle");
const root = process.env.BL_LOCAL_CORE;
const browser = await chromium.launch({
  headless: !process.env.HEADED,
  executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome",
  chromiumSandbox: true,
  args: [
    "--enable-gpu",
    "--enable-unsafe-webgpu",
    "--ignore-gpu-blocklist",
    "--use-angle=vulkan",
    "--enable-features=Vulkan",
    "--disable-vulkan-surface",
  ],
});
try {
  const context = await browser.newContext({ viewport: { width: 1200, height: 670 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", e => {
    if (e.type() === "error") {
      console.error(e.text().slice(0, 300));
      errors.push(e.text().slice(0, 300));
    }
  });
  const assets = {
    "/clip.mp4": ["video/mp4", process.env.CLIP],
    "/core.js": ["text/javascript", resolve(root, "pkg/braccato_core_rs.js")],
    "/js/commands.js": ["text/javascript", resolve(root, "js/commands.js")],
    "/core.wasm": ["application/wasm", resolve(root, "pkg/braccato_core_rs_bg.wasm")],
    "/gl.js": ["text/javascript", resolve(root, "pkg/webgl/braccato_gl.js")],
    "/gl.wasm": ["application/wasm", resolve(root, "pkg/webgl/braccato_gl_bg.wasm")],
    "/background.js": ["text/javascript", resolve(root, "dist/background.js")],
    "/kawarp.js": ["text/javascript", resolve(process.env.KAWARP, "dist/index.js")],
    "/font": ["font/ttf", process.env.FONT || "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"],
  };
  await page.route("**/*", r => {
    const path = new URL(r.request().url()).pathname;
    if (path === "/")
      return r.fulfill({
        contentType: "text/html",
        body: '<!doctype html><style>body{background:black;margin:0}#mount{width:540px;height:600px;overflow:auto}#left,#right{position:absolute;top:0;left:550px}#right{left:850px}</style><div id="mount"></div><canvas id="left"></canvas><canvas id="right"></canvas>',
      });
    if (!assets[path]) return r.fulfill({ status: 204, body: "" });
    return r.fulfill({ contentType: assets[path][0], body: readFileSync(assets[path][1]) });
  });
  await page.goto("https://test.invalid/");
  await page.evaluate(async () => {
    window.devices = [];
    const request = GPUAdapter.prototype.requestDevice;
    GPUAdapter.prototype.requestDevice = async function (...args) {
      const d = await request.apply(this, args);
      devices.push(d);
      return d;
    };
    window.core = await import("/core.js");
    await core.default({ module_or_path: "/core.wasm" });
    window.font = new Uint8Array(await (await fetch("/font")).arrayBuffer());
    window.initView = async (gl, stage) => {
      const api = gl ? await import("/gl.js") : core;
      if (gl) await api.default({ module_or_path: "/gl.wasm" });
      const r = (window.r = new api.Renderer(mount));
      r.setFonts([font]);
      r.setLayout(stage ? "stage" : "scroll");
      r.setProgram("", {
        rules: [],
        playing: false,
        sync: "richsync",
        host: { mode: stage ? "stage" : "scroll", root: 16, fullscreen: false, stylized: true },
        values: {
          "--blyrics-album-primary": "#ff0000",
          "--blyrics-lyric-active-color": "var(--blyrics-video-primary, var(--blyrics-album-primary, white))",
          "--blyrics-lyric-inactive-color": "var(--blyrics-video-primary, var(--blyrics-album-primary, white))",
          "--blyrics-glow-color": "var(--blyrics-video-secondary, white)",
          "--blyrics-highlight-glow-opacity": "var(--blyrics-video-brightness, 1)",
          "--blyrics-animate-highlight-glow": "1",
        },
      });
      r.setLyrics(
        Array.from({ length: 30 }, (_, i) => ({
          startTimeMs: i * 10000,
          durationMs: 10000,
          words: "Sustained word",
          parts: [{ words: "Sustained word", startTimeMs: i * 10000, durationMs: 10000 }],
        })),
        {}
      );
      r.setScrollElement(mount);
      r.setTime(stage ? 5 : 65, false);
    };
    const { createBackground, backgroundSettings } = await import("/background.js");
    const preset = backgroundSettings(
      { version: "2.0", settings: { videoBlurPasses: 90, videoWarpIntensity: 0.5, videoOpacity: "hidden" } },
      true
    );
    if (
      preset.mediaResponse !== 100 ||
      preset.stability !== 0.15 ||
      !preset.sceneCut ||
      preset.passes !== 40 ||
      preset.warp !== 0.5 ||
      preset.opacity !== 1 ||
      backgroundSettings({ version: 42, videoOpacity: 0 }, true).opacity !== 1
    )
      throw Error("preset");
    const controls = backgroundSettings(
      { version: "2.0", settings: { videoFrameRate: 12, videoColorResponse: 100 } },
      true,
      {
        videoFrameRate: 0,
        videoColorResponse: 0,
        videoBrightnessTransition: 0,
        videoBrightnessInterval: 0,
        videoBrightnessSampleSize: 64,
        mediaFrameRate: 15,
        mediaColorResponse: 42,
        mediaColorStability: 0,
        mediaSceneCut: false,
      }
    );
    if (
      controls.rate ||
      controls.response ||
      controls.dimMs ||
      controls.interval ||
      controls.grid !== 64 ||
      controls.mediaRate !== 15 ||
      controls.stability ||
      controls.sceneCut ||
      controls.mediaResponse !== 42
    )
      throw Error("Independent theme overrides");
    const { Kawarp } = await import("/kawarp.js");
    const art = (window.art = document.createElement("canvas"));
    art.width = 512;
    art.height = 256;
    const ctx = art.getContext("2d"),
      g = ctx.createLinearGradient(0, 0, 512, 256);
    ["#fff", "#ff4400", "#410075", "#000", "#05eff8", "#fff"].forEach((c, i) => g.addColorStop(i / 5, c));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 256);
    window.warp = new Kawarp(left, {
      highPrecisionInput: true,
      saturation: 1.5,
      dithering: 0.008,
      blurPasses: 8,
      transitionDuration: 0,
    });
    warp.resize();
    warp.loadImageElement(art);
    warp.renderFrame(0);
    window.createBackground = createBackground;
    const { joinPresentation } = await import("/js/commands.js");
    const acquire = Object.assign(canvas => core.acquireBackground(canvas), { joinPresentation });
    const start = createBackground(acquire, right, {
      batch: true,
      settings: { kawarpOpacity: 1, kawarpAnimationSpeed: 0, autoDimBrightArtwork: false },
      hdr: true,
      onError: e => (window.backgroundError = String(e)),
    });
    await initView(false, false);
    window.gpu = await start;
    gpu.setSource(art);
  });
  await page.waitForFunction(() => gpu.metrics.frames && r.stats().quads);
  await page.waitForTimeout(500);
  const difference = async () => {
    const img = PNG.sync.read(await page.screenshot({ clip: { x: 550, y: 0, width: 600, height: 150 } }));
    const differences = [];
    for (let y = 0; y < 150; y++)
      for (let x = 0; x < 300; x++)
        for (let k = 0; k < 3; k++) {
          const i = (y * 600 + x) * 4 + k;
          differences.push(Math.abs(img.data[i] - img.data[i + 1200]));
        }
    differences.sort((a, b) => a - b);
    const parity = {
      mean: differences.reduce((a, b) => a + b, 0) / differences.length,
      p99: differences[Math.floor(differences.length * 0.99)],
      max: differences.at(-1),
    };
    return parity;
  };
  const parity = await difference();
  console.log("Artwork", parity);
  assert.ok(parity.mean < 4);
  await page.evaluate(async () => {
    const video = document.createElement("video");
    video.muted = true;
    const ready = new Promise((resolve, reject) => {
      video.onloadeddata = resolve;
      video.onerror = reject;
    });
    video.src = "/clip.mp4";
    await ready;
    warp.loadVideo(video, { sampleWidth: 208, sampleHeight: 117, downsampleFactor: 2, smoothing: 0 });
    warp.renderFrame(0);
    gpu.setSource(video);
  });
  await page.waitForFunction(() => gpu.metrics.imports > 0);
  await page.waitForTimeout(400);
  const videoParity = await difference();
  console.log("Video", videoParity);
  assert.ok(videoParity.mean < 12);
  assert.equal(await page.evaluate(() => devices.length), 1);
  const range = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    const lease = await core.acquireBackground(canvas);
    const extended = lease.configure(true);
    const ctx = canvas.getContext("webgpu");
    const config = ctx.getConfiguration();
    const sdr = lease.configure(false);
    ctx.unconfigure();
    lease.free();
    return {
      extended,
      format: config.format,
      colorSpace: config.colorSpace,
      mapping: config.toneMapping?.mode,
      sdr,
      display: matchMedia("(dynamic-range: high)").matches,
      background: right.dataset.range,
    };
  });
  console.log("Canvas negotiation", range);
  assert.equal(range.sdr, false);
  if (!range.display) assert.equal(range.background, "sdr");
  if (range.extended)
    assert.deepEqual([range.format, range.colorSpace, range.mapping], ["rgba16float", "srgb", "extended"]);
  if (range.extended) {
    // Exercise both output paths on the same display. A gain of 1 must
    // preserve an in-range gray even on an extended sRGB canvas.
    const gray = await page.evaluate(async () => {
      const source = document.createElement("canvas");
      const ctx = source.getContext("2d");
      ctx.fillStyle = "#808080";
      ctx.fillRect(0, 0, source.width, source.height);
      const values = [];
      for (const [hdr, dim] of [
        [false, false],
        [true, false],
        [false, true],
      ]) {
        if (dim) {
          ctx.fillStyle = "#fff";
          ctx.fillRect(0, 0, source.width, source.height);
        }
        const canvas = document.createElement("canvas");
        const lease = await core.acquireBackground(canvas);
        const configure = lease.configure.bind(lease);
        lease.configure = () => configure(hdr);
        const bg = await createBackground(async () => lease, canvas, {
          settings: {
            kawarpAnimationSpeed: 0,
            kawarpDithering: 0,
            autoDimBrightArtwork: dim,
            autoDimStrength: 0.5,
            videoBrightnessTransition: 0,
          },
        });
        try {
          bg.setSource(source);
          await new Promise(requestAnimationFrame);
          if (!bg.metrics.frames || canvas.dataset.range !== (hdr ? "hdr" : "sdr")) throw Error("Missing gray frame");
          const read = document.createElement("canvas").getContext("2d");
          read.drawImage(canvas, 0, 0);
          values.push(read.getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data[0]);
        } finally {
          bg.destroy();
        }
      }
      return values;
    });
    console.log("Mid-gray in SDR and HDR, dimmed white", gray);
    assert.ok(Math.abs(gray.pop() - 153) <= 2);
    assert.ok(gray.every(value => Math.abs(value - 128) <= 2));
  }
  const paint = async () => {
    await page.waitForFunction(() => r.stats().quads);
    // The idle prefetcher can leave an offscreen line for the next frame.
    // Warm it using unchanged snapshots before attributing any uploads to paint.
    await page.evaluate(async () => {
      for (let i = 0; i < 10; i++) {
        r.setTime(r.backend === "webgpu" ? 65 : 5, false);
        await new Promise(resolve => requestAnimationFrame(resolve));
        await new Promise(resolve => requestIdleCallback(resolve, { timeout: 100 }));
      }
    });
    await page.waitForTimeout(2000);
    const stats = () =>
      page.evaluate(() => {
        const { layouts, lineUploads, drawnFrames } = r.stats();
        return {
          layouts,
          lineUploads,
          drawnFrames,
          generation: r.generation,
          scroll: mount.scrollTop,
          selection: getSelection().rangeCount ? getSelection().getRangeAt(0).toString() : "",
          backend: r.backend,
        };
      });
    await page.evaluate(() => {
      const text = mount;
      const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.nodeValue.includes("Sustained") && node.parentElement.tagName !== "STYLE") {
          const range = new Range();
          range.selectNodeContents(node);
          getSelection().removeAllRanges();
          getSelection().addRange(range);
          break;
        }
      }
    });
    const before = await stats();
    assert.equal(before.selection, "Sustained word");
    if (before.backend === "webgpu") assert.ok(before.scroll > 0);
    return { before, stats };
  };
  const { before, stats } = await paint();
  assert.equal(before.backend, "webgpu");
  // Paint generated frames and classify the visible lyric pixels. Never map
  // the palette buffer, even to test the hold rule and scene detector.
  async function renderedAccent() {
    await page.waitForTimeout(100);
    const { data: pixels } = PNG.sync.read(await page.screenshot({ clip: { x: 0, y: 0, width: 540, height: 600 } }));
    let red = 0,
      blue = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] > pixels[i + 2] + 30) red++;
      if (pixels[i + 2] > pixels[i] + 30) blue++;
    }
    assert.ok(Math.max(red, blue) > 100);
    return red > blue ? "R" : "B";
  }
  async function sequence(overrides, frames, render = true) {
    await page.evaluate(
      async ({ overrides, render }) => {
        const source = document.createElement("canvas");
        source.width = 640;
        source.height = 360;
        const ctx = source.getContext("2d");
        const track = source.captureStream(0).getVideoTracks()[0];
        const video = document.createElement("video");
        video.srcObject = new MediaStream([track]);
        video.muted = true;
        const bg = await createBackground(core.acquireBackground, document.createElement("canvas"), {
          palette: true,
          render,
          overrides: { videoColorResponse: 2000, videoAnimationSpeed: 0, ...overrides },
          onError: e => (window.backgroundError = String(e)),
        });
        window.nextSwatch = async ([base, accent = base, width = 0]) => {
          const count = bg.metrics.palettes;
          ctx.fillStyle = base;
          ctx.fillRect(0, 0, source.width, source.height);
          ctx.fillStyle = accent;
          ctx.fillRect(0, 0, width * source.width, source.height);
          if (base === "cover") {
            ctx.fillStyle = "red";
            ctx.fillRect(0, 0, source.width, source.height);
            bg.setSource(source);
            return count;
          }
          track.requestFrame();
          if (!count) {
            await video.play();
            bg.setSource(video);
          }
          return count;
        };
        window.testMetrics = bg.metrics;
        window.stopColor = () => {
          track.stop();
          bg.destroy();
        };
      },
      { overrides, render }
    );
    const winners = [];
    for (const frame of frames) {
      const count = await page.evaluate(frame => nextSwatch(frame), frame);
      await page.waitForFunction(count => testMetrics.palettes > count, count, { timeout: 4000 });
      winners.push(await renderedAccent());
    }
    const maps = await page.evaluate(() => {
      stopColor();
      return testMetrics.mapAnalyses;
    });
    if (render) assert.equal(maps, overrides.videoFrameRate ? 1 : frames.length);
    else assert.equal(maps, frames.filter(([base]) => base === "cover").length);
    return winners.join("");
  }
  // Palette-only playback should still repaint the held lyric and use
  // the artwork map when returning to Song mode.
  const onlyInk = await sequence({ videoBrightnessSampleSize: 8 }, [["red"], ["blue"], ["cover"]], false);
  assert.equal(onlyInk, "RBR");
  const ties = Array.from({ length: 8 }, (_, i) => ["#9270ff", "#ff0000", i % 2 ? 0.56 : 0.44]);
  const stable = await sequence({ mediaColorResponse: 0 }, ties);
  const free = await sequence({ mediaColorResponse: 0, mediaColorStability: 0 }, ties);
  const cuts = [["red"], ["blue"], ["red"]];
  const instant = await sequence({ mediaColorResponse: 2000 }, cuts);
  const eased = await sequence({ mediaColorResponse: 2000, mediaSceneCut: false }, cuts);
  const accent = await sequence({ mediaColorResponse: 0 }, [
    ["#101828", "#ffb37d", 0.1],
    ["#231e72", "#ffdc56", 0.15],
  ]);
  const independent = await sequence({ videoFrameRate: 1, mediaColorResponse: 0 }, cuts);
  console.log("Rendered accents", { free, stable, instant, eased, accent, independent });
  assert.equal(free, "RBRBRBRB");
  assert.equal(stable, "RRRRRRRR");
  assert.equal(instant, "RBR");
  assert.equal(eased, "RRR");
  assert.equal(accent, "RR");
  assert.equal(independent, "RBR");
  const after = await stats();
  for (const k of ["generation", "lineUploads", "layouts", "scroll", "selection"]) assert.equal(after[k], before[k]);
  // Delay completion notifications without delaying the actual GPU work.
  // The background must park at the limit and wake on completion even if
  // the lyrics stop presenting. Do not accumulate a retry loop.
  const startFrames = await page.evaluate(async () => {
    const queue = devices[0].queue;
    await queue.onSubmittedWorkDone();
    const complete = queue.onSubmittedWorkDone.bind(queue);
    const held = new Promise(resolve => {
      window.unblock = () => {
        delete queue.onSubmittedWorkDone;
        resolve();
      };
    });
    queue.onSubmittedWorkDone = () => complete().then(() => held);
    window.limitAt = gpu.metrics.throttled;
    gpu.setSource(art);
    return gpu.metrics.frames;
  });
  await page.waitForFunction(() => gpu.metrics.throttled > limitAt, null, { timeout: 3000 });
  await page.waitForTimeout(200);
  const blocked = await page.evaluate(() => [gpu.metrics.frames, gpu.metrics.throttled - limitAt]);
  assert.ok(blocked[0] > startFrames && blocked[0] <= startFrames + 4);
  assert.equal(blocked[1], 1);
  await page.evaluate(() => unblock());
  await page.waitForFunction(n => gpu.metrics.frames > n, blocked[0], { timeout: 3000 });
  await page.evaluate(() => {
    r.destroy();
    r.free();
    window.beforeResize = gpu.metrics.frames;
    right.width = 350;
    gpu.resize();
    const next = art.cloneNode();
    next.getContext("2d").fillRect(0, 0, next.width, next.height);
    gpu.setSource(next);
  });
  await page.waitForFunction(() => gpu.metrics.frames >= window.beforeResize + 2);
  await page.waitForTimeout(1150);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForTimeout(100);
  const idle = await page.evaluate(() => gpu.metrics.frames);
  await page.waitForTimeout(180);
  assert.equal(await page.evaluate(() => gpu.metrics.frames), idle);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.evaluate(() => devices[0].destroy());
  await page.waitForFunction(() => window.backgroundError?.includes("lost"));
  await page.evaluate(async () => {
    gpu.destroy();
    warp.dispose();
    window.gpu = await createBackground(core.acquireBackground, right, {
      settings: { kawarpAnimationSpeed: 0, autoDimBrightArtwork: false },
    });
    gpu.setSource(art);
  });
  await page.waitForFunction(() => gpu.metrics.frames > 0);
  assert.equal(await page.evaluate(() => devices.length), 2);
  await page.evaluate(async () => {
    gpu.destroy();
    window.gpu = await createBackground(core.acquireBackground, right, { settings: { autoDimBrightArtwork: false } });
    gpu.setSource(art);
  });
  await page.waitForFunction(() => gpu.metrics.frames > 3);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForTimeout(250);
  const motion = await page.evaluate(() => gpu.metrics.frames);
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => gpu.metrics.frames), motion);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.waitForFunction(f => gpu.metrics.frames > f + 1, motion);
  if (process.env.HEADED) {
    const cdp = await context.newCDPSession(page);
    // Automated Chrome can emulate focus in every tab. Exercise both the
    // visibility listener and the real browser freeze/resume lifecycle.
    const suspended = await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { value: true, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
      return gpu.metrics.frames;
    });
    await cdp.send("Page.setWebLifecycleState", { state: "frozen" });
    await page.waitForTimeout(300);
    await cdp.send("Page.setWebLifecycleState", { state: "active" });
    await page.waitForTimeout(100);
    assert.equal(await page.evaluate(() => gpu.metrics.frames), suspended);
    await page.evaluate(() => {
      delete document.hidden;
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await page.waitForFunction(f => gpu.metrics.frames > f, suspended, { timeout: 4000 });
    await page.evaluate(() => document.documentElement.requestFullscreen());
    await page.waitForFunction(() => !!document.fullscreenElement);
    await page.evaluate(() => document.exitFullscreen());
    if (await page.evaluate(() => !!window.documentPictureInPicture)) {
      await page.evaluate(async () => {
        const pip = await documentPictureInPicture.requestWindow({ width: 440, height: 340 });
        const host = pip.document.createElement("div");
        host.style.cssText = "width:400px;height:300px;overflow:auto";
        pip.document.body.append(host);
        const view = (window.pipView = new core.Renderer(host));
        view.setFonts([font]);
        view.setProgram("", {
          rules: [],
          playing: false,
          sync: "synced",
          host: { mode: "pip", root: 10, fullscreen: false },
          values: { "--blyrics-lyric-active-color": "var(--blyrics-video-primary, white)" },
        });
        view.setLyrics([{ words: "Picture in picture", startTimeMs: 0, durationMs: 10000 }], {});
        view.setTime(2, false);
      });
      await page.waitForFunction(() => pipView.stats().quads, null, { timeout: 5000 });
      const frames = await page.evaluate(async () => {
        const canvas = document.createElement("canvas");
        window.pipPalette = await createBackground(core.acquireBackground, canvas, { palette: true, render: false });
        const count = pipView.stats().drawnFrames;
        pipPalette.setSource(art);
        return count;
      });
      await page.waitForFunction(
        count => pipPalette.metrics.palettes > 0 && pipView.stats().drawnFrames > count,
        frames,
        { timeout: 5000 }
      );
      await page.evaluate(() => {
        pipPalette.destroy();
        pipView.destroy();
        pipView.free();
        documentPictureInPicture.window.close();
      });
    }
  }
  await page.evaluate(() => gpu.destroy());
  await page.evaluate(() => initView(true, true));
  assert.equal((await paint()).before.backend, "webgl2");
  assert.equal(await renderedAccent(), "R", "WebGL cover fallback");
  await page.evaluate(() => {
    r.destroy();
    r.free();
  });
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
