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
    window.initView = async (gl, stage, relative = false) => {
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
          ...(relative && {
            "--blyrics-lyric-active-color":
              "color(from var(--blyrics-video-primary, var(--blyrics-album-primary, white)) srgb-linear b g calc(r * 1.5))",
            "--blyrics-lyric-inactive-color":
              "color(from var(--blyrics-video-primary, var(--blyrics-album-primary, white)) srgb b g r)",
            "--blyrics-word-active-color":
              "color(from var(--blyrics-video-primary, var(--blyrics-album-primary, white)) srgb-linear b g calc(r * 1.5))",
            "--blyrics-edge-color": "oklch(from var(--blyrics-video-primary, white) l c h / 0)",
            "--blyrics-glow-color": "oklch(from var(--blyrics-video-secondary, white) max(l, .8) c h / .1)",
            "--blyrics-long-glow-color": "oklab(from var(--blyrics-video-secondary, white) l a b / .1)",
          }),
        },
      });
      r.setLyrics(
        Array.from({ length: relative ? 1 : 30 }, (_, i) => ({
          startTimeMs: i * 10000,
          durationMs: 10000,
          words: "Sustained word",
          parts: [{ words: "Sustained word", startTimeMs: i * 10000, durationMs: 10000 }],
        })),
        {}
      );
      r.setScrollElement(mount);
      r.setTime(stage || relative ? 5 : 65, false);
    };
    const { createBackground, backgroundSettings } = await import("/background.js");
    for (const video of [false, true]) {
      const defaults = backgroundSettings(undefined, video);
      if (defaults.opacity !== 1 || defaults.brightness !== 0.5)
        throw Error("Expected fully opaque background at half brightness");
    }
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
        backgroundFrameRate: 30,
        mediaFrameRate: 15,
        mediaColorResponse: 42,
        mediaColorStability: 0,
        mediaSceneCut: false,
      }
    );
    if (
      controls.drawRate !== 30 ||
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
      settings: { backgroundBrightness: 1, kawarpAnimationSpeed: 0, autoDimBrightArtwork: false },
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
    const sdrAlpha = ctx.getConfiguration().alphaMode;
    ctx.unconfigure();
    lease.free();
    return {
      extended,
      format: config.format,
      alpha: config.alphaMode,
      sdrAlpha,
      colorSpace: config.colorSpace,
      mapping: config.toneMapping?.mode,
      sdr,
      display: matchMedia("(dynamic-range: high)").matches,
      background: right.dataset.range,
    };
  });
  console.log("Canvas negotiation", range);
  assert.equal(range.sdr, false);
  assert.equal(range.alpha, "opaque");
  assert.equal(range.sdrAlpha, "opaque");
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
      for (const [hdr, dim, brightness] of [
        [false, false, 1],
        [true, false, 1],
        [false, true, 1],
        [false, false],
        [true, false],
        [false, false, 0.25],
        [true, false, 0.25],
        [true, false, 0],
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
            backgroundBrightness: brightness,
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
    const expected = [128, 128, 153, 188, 188, 137, 137, 0];
    assert.ok(gray.every((value, i) => Math.abs(value - expected[i]) <= 2));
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
  async function sequence(overrides, frames, render = true, checkRange = false) {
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
    if (checkRange && range.extended) {
      // Read only the test glyph surface before SDR compositing. A solid red
      // fixture lets us compare encoded, linear and perceptual transforms.
      const peaks = await page.evaluate(async () => {
        const capture = async channel => {
          r.setTime(7.5, false);
          r.snapshot();
          const texture = outputCanvas.getCurrentTexture();
          const { device } = outputCanvas.getConfiguration();
          const { width, height } = texture;
          const bytesPerRow = Math.ceil(width / 32) * 256;
          const buffer = device.createBuffer({
            size: bytesPerRow * height,
            usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
          });
          const encoder = device.createCommandEncoder();
          encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow }, [width, height]);
          device.queue.submit([encoder.finish()]);
          await buffer.mapAsync(GPUMapMode.READ);
          const pixels = new Float16Array(buffer.getMappedRange());
          let peak = 0;
          for (let i = channel; i < pixels.length; i += 4) peak = Math.max(peak, pixels[i]);
          buffer.unmap();
          buffer.destroy();
          return peak;
        };
        const result = [await capture(2)];
        const base = "var(--blyrics-video-primary, black)";
        // Scaling OKLab coordinates by the cube root of 1.5 scales
        // linear RGB by 1.5. OKLCH retains the original hue.
        for (const color of [
          `color(from ${base} srgb calc(r * 1.194) g b)`,
          `oklab(from ${base} calc(l * 1.144714) calc(a * 1.144714) calc(b * 1.144714))`,
          `oklch(from ${base} calc(l * 1.144714) calc(c * 1.144714) h)`,
        ]) {
          r.setProgram("", {
            rules: [],
            playing: false,
            sync: "richsync",
            host: { mode: "scroll", root: 16, fullscreen: false, stylized: true },
            values: { "--blyrics-word-active-color": color, "--blyrics-animate-highlight-glow": "0" },
          });
          result.push(await capture(0));
        }
        return result;
      });
      console.log("Extended sRGB peaks from linear, encoded, OKLab and OKLCH", peaks);
      assert.ok(peaks.every(value => Math.abs(value - 1.194) < 0.02));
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
    // A failed lyric pass discards the shared encoder. The cover must
    // remain transparent until its retry reaches the queue.
    let prepare;
    const acquire = Object.assign(canvas => core.acquireBackground(canvas), {
      joinPresentation: (_device, callback) => {
        prepare = callback;
      },
    });
    window.gpu = await createBackground(acquire, right, {
      batch: true,
      settings: { kawarpAnimationSpeed: 0, autoDimBrightArtwork: false },
    });
    gpu.setSource(art);
    const encoder = devices.at(-1).createCommandEncoder();
    if (!prepare(encoder)) throw Error("Background did not join the abandoned frame");
    encoder.finish();
    await Promise.resolve();
    if (gpu.metrics.frames || right.hasAttribute("data-opaque")) throw Error("Published an abandoned frame");
  });
  await page.waitForFunction(() => gpu.metrics.frames > 0);
  assert.equal(await page.evaluate(() => devices.length), 2);
  assert.equal(await page.evaluate(() => right.hasAttribute("data-opaque")), true);
  await page.evaluate(() => gpu.setSource(null));
  assert.equal(await page.evaluate(() => right.hasAttribute("data-opaque")), false);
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
  // Drive a second of 240 Hz callbacks, draining the queue between pairs
  // of draws. This checks scheduling independently of physical refresh.
  const draws = await page.evaluate(async () => {
    gpu.destroy();
    const bg = await createBackground(core.acquireBackground, right, {
      settings: { backgroundFrameRate: 60, autoDimBrightArtwork: false },
    });
    const raf = window.requestAnimationFrame;
    let next;
    function dispatch(callback) {
      window.requestAnimationFrame = fn => {
        next = fn;
        return 0;
      };
      try {
        callback();
      } finally {
        window.requestAnimationFrame = raf;
      }
    }
    try {
      dispatch(() => bg.setSource(art));
      for (let i = 0; i < 240; i++) {
        const tick = next;
        next = undefined;
        dispatch(() => tick((i * 1000) / 240));
        if (i % 8 === 7) await devices.at(-1).queue.onSubmittedWorkDone();
      }
      return bg.metrics.presentations;
    } finally {
      bg.destroy();
    }
  });
  assert.equal(draws, 60);
  // A slow background must leave video color updates independent.
  await page.evaluate(async () => {
    window.gpu = await createBackground(core.acquireBackground, right, {
      palette: true,
      settings: { backgroundFrameRate: 5, videoColorResponse: 0 },
    });
    window.clockVideo = document.createElement("video");
    clockVideo.muted = true;
    clockVideo.loop = true;
    clockVideo.src = "/clip.mp4";
    await clockVideo.play();
    gpu.setSource(clockVideo);
  });
  await page.waitForFunction(() => gpu.metrics.presentations >= 3);
  const cadence = await page.evaluate(() => ({ ...gpu.metrics }));
  assert.ok(cadence.palettes > cadence.presentations, JSON.stringify(cadence));
  assert.equal(cadence.imports, cadence.palettes);
  // Song mode uses the video element only as its playback clock.
  await page.evaluate(() => {
    clockVideo.pause();
    gpu.setSource(art, clockVideo);
  });
  await page.waitForTimeout(120);
  const paused = await page.evaluate(() => gpu.metrics.frames);
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => gpu.metrics.frames), paused);
  await page.evaluate(() => {
    right.width++;
    gpu.resize();
  });
  await page.waitForFunction(n => gpu.metrics.frames > n, paused);
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => gpu.metrics.frames), paused + 1);
  await page.evaluate(() => clockVideo.play());
  await page.waitForFunction(n => gpu.metrics.frames > n + 2, paused + 1);
  const stopped = await page.evaluate(() => {
    clockVideo.pause();
    return gpu.metrics.frames;
  });
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => gpu.metrics.frames), stopped);
  await page.evaluate(() => {
    clockVideo.removeAttribute("src");
    gpu.destroy();
    const media = window.matchMedia.bind(window);
    window.matchMedia = q =>
      q === "(dynamic-range: high)" ? Object.assign(new EventTarget(), { matches: true }) : media(q);
    const configure = GPUCanvasContext.prototype.configure;
    GPUCanvasContext.prototype.configure = function (config) {
      if (config.format === "rgba16float") {
        window.outputCanvas = this;
        return configure.call(this, { ...config, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
      }
      return configure.call(this, config);
    };
    window.restoreDisplay = () => {
      GPUCanvasContext.prototype.configure = configure;
      window.matchMedia = media;
    };
    return initView(false, false, true);
  });
  await page.waitForFunction(() => r.stats().quads);
  assert.equal(await sequence({ mediaColorResponse: 0 }, [["red"], ["blue"], ["cover"]], false), "BRB");
  if (range.extended) assert.equal(await sequence({ mediaColorResponse: 0 }, [["red"]], false, true), "B");
  await page.evaluate(() => {
    r.destroy();
    r.free();
    restoreDisplay();
    return initView(true, true, true);
  });
  assert.equal((await paint()).before.backend, "webgl2");
  assert.equal(await renderedAccent(), "B", "WebGL transformed cover fallback");
  await page.evaluate(() => {
    r.destroy();
    r.free();
  });
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
