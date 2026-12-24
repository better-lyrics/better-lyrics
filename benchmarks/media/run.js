// Run from the extension root after npm run theme:build. See README.md for fixtures and flags.
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { createRequire } from "node:module";
import { chromium } from "playwright-core";

const require = createRequire(import.meta.url);
const { buildSync } = createRequire(require.resolve("tsx"))("esbuild");
const read = file => readFileSync(file, "utf8");
const base64 = file => readFileSync(file).toString("base64");
for (const key of ["KAWARP", "CLIP"]) {
  if (!process.env[key]) throw Error("Missing " + key + ". See benchmarks/media/README.md.");
}
const kawarp = resolve(process.env.KAWARP, "dist/index.js");
const video = readFileSync(process.env.CLIP);
const font = base64(process.env.FONT || "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf");
const wasm = base64("node_modules/@braccato/core/pkg/braccato_core_rs_bg.wasm");
function bundle(source, globalName) {
  return buildSync({
    stdin: { contents: source, resolveDir: process.cwd(), loader: "ts" },
    tsconfig: "tsconfig.json",
    bundle: true,
    write: false,
    globalName,
    format: "iife",
  }).outputFiles[0].text;
}
function paletteBundle(path, mirror = "./src/modules/ui/pictureInPicture/videoMirror.ts") {
  return bundle(
    `
 export * from "@braccato/core";
 export {defaultTheme} from "./src/core/generated/defaultTheme.ts";
 export {createVideoMirror} from ${JSON.stringify(mirror)};
 export {Kawarp} from ${JSON.stringify(kawarp)};
 ${read(path)}
`,
    "bench"
  );
}
const code = paletteBundle("src/modules/ui/mediaColors.ts");
const local = process.env.BL_LOCAL_CORE;
const previous = process.env.PREVIOUS_CORE;
function rendererBundle(local) {
  if (!local) return;
  const wasm = base64(resolve(local, "pkg/braccato_core_rs_bg.wasm"));
  const script = bundle(
    `
export * from ${JSON.stringify(resolve(local, "js/renderer.js"))};
export * from ${JSON.stringify(resolve(local, "dist/background.js"))};
`,
    "nextCore"
  );
  return { wasm, script };
}
const prototype = rendererBundle(local);
const originalCore = rendererBundle(previous);

const duration = Number(process.env.MS || 5000);
const runs = Number(process.env.RUNS || 3);
const scenarios = (
  process.env.CASES ||
  "video,video+palette,video+lyrics,video+warp,video+lyrics+warp,video+lyrics+warp+palette,art+lyrics,art+lyrics+warp,video+lyrics+warp+full"
).split(",");
const originalCode =
  previous &&
  paletteBundle(
    resolve(previous, "mediaColors.ts"),
    scenarios.some(name => name.includes("song") && name.includes("before"))
      ? resolve(previous, "videoMirror.ts")
      : undefined
  );
if (scenarios.some(name => /phase1|shared|nodim|readOnly|computeOnly|dim400/.test(name))) {
  throw Error("Historical CPU video sampling scenarios require the original benchmark revision");
}
const browser = await chromium.launch({
  headless: !process.env.HEADED,
  executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome",
  chromiumSandbox: true,
  ignoreDefaultArgs: [
    "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding",
    "--disable-background-timer-throttling",
  ],
  args: [
    "--enable-gpu",
    "--enable-unsafe-webgpu",
    "--ignore-gpu-blocklist",
    "--use-angle=vulkan",
    "--enable-features=Vulkan",
    "--disable-vulkan-surface",
  ],
});
const cdp = await browser.newBrowserCDPSession();
const report = reportEntry => console.log(JSON.stringify(reportEntry));

// Count each i915 client once even if several file descriptors refer to it.
function graphics(pid) {
  const dir = "/proc/" + pid + "/fdinfo/";
  const times = new Map();
  for (const name of readdirSync(dir)) {
    let drmCounters;
    try {
      drmCounters = read(dir + name);
    } catch (error) {
      if (error.code === "ENOENT") continue;
      throw error;
    }
    const key = drmCounters.match(/drm-client-id:\s*(\d+)/)?.[1];
    if (!key || !drmCounters.includes("i915")) continue;
    const render = drmCounters.match(/drm-engine-render:\s*(\d+) ns/)?.[1];
    if (render === undefined) throw Error("Missing i915 render time");
    times.set(key, Number(render));
  }
  if (!times.size) throw Error("Missing Intel render-engine counters");
  return [...times.values()].reduce((a, b) => a + b) / 1e6;
}
async function counters(session) {
  const { processInfo } = await cdp.send("SystemInfo.getProcessInfo");
  const gpu = processInfo.find(p => p.type === "GPU");
  const { metrics } = await session.send("Performance.getMetrics");
  return {
    pid: gpu.id,
    render: graphics(gpu.id),
    processes: processInfo.map(p => [p.id, p.cpuTime]),
    main: metrics.find(m => m.name === "TaskDuration").value * 1000,
    time: performance.now(),
  };
}
async function albumTrial() {
  const page = await browser.newPage();
  await page.setContent("<!doctype html><body></body>");
  await page.addScriptTag({ content: code });
  const times = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 60;
    const ctx = canvas.getContext("2d");
    const urls = Array.from({ length: 110 }, (_, i) => {
      const gradient = ctx.createLinearGradient(0, 0, 60, 60);
      gradient.addColorStop(0, "hsl(" + i * 7 + " 80% 35%)");
      gradient.addColorStop(1, "hsl(" + i * 3 + " 90% 70%)");
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, 60, 60);
      return canvas.toDataURL();
    });
    const times = [];
    for (const url of urls) {
      const elapsed = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Error("Artwork failed to load")), 2000);
        bench.configureAlbumColors("var(--blyrics-album-primary)", colors => {
          if (!colors) return;
          const primary = document.documentElement.style.getPropertyValue("--blyrics-album-primary");
          if (
            !primary ||
            primary !== colors["--blyrics-album-primary"] ||
            Object.keys(colors).some(key => !key.startsWith("--blyrics-album-"))
          ) {
            reject(Error("Invalid album palette"));
          }
          clearTimeout(timer);
          resolve(performance.now() - start);
        });
        const start = performance.now();
        bench.setThemeArtwork(url);
      });
      times.push(elapsed);
    }
    return times.slice(10);
  });
  await page.close();
  report({ name: "album-load", times });
}
async function trial(name, run) {
  if (name.includes("before") && !previous) throw Error("Set PREVIOUS_CORE to the reference snapshot");
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: name.includes("dpr2") ? 2 : 1,
  });
  const page = await context.newPage();
  const hidden = name.includes("hidden");
  const paused = name.includes("paused");
  const mse = name.includes("mse");
  const session = await context.newCDPSession(page);
  await session.send("Performance.enable");
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", e => {
    if (e.type() === "error" || e.type() === "warning") console.error(e.text().slice(0, 500));
  });
  await page.route("**/*", r =>
    r.fulfill({
      contentType: "text/html",
      body: `<!doctype html><style>
 body{margin:0;background:#111;color:var(--blyrics-video-primary,white)}
 canvas#back{position:absolute;width:1280px;height:720px}
 #mount{position:absolute;left:700px;top:60px;width:540px;height:600px;overflow:hidden}
 video,#art{position:absolute;left:30px;top:180px;width:640px;height:360px}
 #art{width:360px;left:170px}
 #swatch{position:absolute;top:0;width:48px;height:48px;background:var(--blyrics-video-primary,transparent)}
 </style><body><canvas id="back"></canvas><ytmusic-player-page video-mode></ytmusic-player-page>
 <ytmusic-player-bar></ytmusic-player-bar><div id="movie_player"><video muted playsinline></video></div>
 <canvas id="art" width="512" height="512"></canvas><div id="mount"></div><div id="swatch"></div></body>`,
    })
  );
  await page.route("**/clip.mp4", r => r.fulfill({ contentType: "video/mp4", body: video }));
  await page.goto("https://bench.test/");
  await page.addScriptTag({ content: name.includes("before") ? originalCode : code });
  const useLocal = name.includes("next");
  const renderer = name.includes("before") ? originalCore : prototype;
  if (useLocal) await page.addScriptTag({ content: renderer.script });
  const rendererDetails = await page.evaluate(
    async ({ name, font, wasm }) => {
      const bytes = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
      const q = s => document.querySelector(s);
      const player = q("video"),
        mount = q("#mount"),
        background = q("#back"),
        art = q("#art");
      const core = name.includes("next") ? nextCore : bench;
      if (name.includes("hdr")) {
        const media = window.matchMedia.bind(window);
        const high = Object.assign(new EventTarget(), { matches: true });
        window.matchMedia = query => (query === "(dynamic-range: high)" ? high : media(query));
      }
      window.devices = 0;
      const request = GPUAdapter.prototype.requestDevice;
      GPUAdapter.prototype.requestDevice = function (...args) {
        window.devices++;
        return request.apply(this, args);
      };
      const isVideo = name.startsWith("video");
      const ctx = art.getContext("2d");
      const gradient = ctx.createLinearGradient(0, 0, 512, 512);
      ["#131432", "#590041", "#ff9e20", "#176194"].forEach((v, i) => gradient.addColorStop(i / 3, v));
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, 512, 512);
      if (isVideo) {
        art.remove();
        if (name.includes("mse")) {
          // An unmuted audio track lets Chrome suspend video independently.
          player.removeAttribute("muted");
          player.muted = false;
          const clipBytes = await (await fetch("/clip.mp4")).arrayBuffer();
          const media = new MediaSource();
          const opened = new Promise(resolve => media.addEventListener("sourceopen", resolve, { once: true }));
          player.src = URL.createObjectURL(media);
          await opened;
          const buffer = media.addSourceBuffer('video/mp4; codecs="avc1.64001f,mp4a.40.2"');
          await new Promise((resolve, reject) => {
            buffer.addEventListener("error", () => reject(Error("Invalid fragmented MP4")), { once: true });
            buffer.addEventListener("updateend", resolve, { once: true });
            buffer.appendBuffer(clipBytes);
          });
          media.endOfStream();
        } else player.src = "/clip.mp4";
        await player.play();
      } else player.remove();
      const waits = [];
      const counts = {
        polls: 0,
        submits: 0,
        buffers: 0,
        writes: 0,
        fences: 0,
        waits: 0,
        waitMs: 0,
        submitMs: 0,
        passes: 0,
        mediaPasses: 0,
        videoImports: 0,
        joined: 0,
        lyricPixels: 0,
        lyricStrips: 0,
        lyricBaseFrames: 0,
      };
      const state = (window.work = {
        counts,
        waits,
        player,
        isVideo,
        gaps: [],
        updates: 0,
        outputs: 0,
        imports: 0,
        reads: 0,
        errors: [],
        measuring: false,
      });
      // Cap both surfaces and the probe at the same cadence for paired controls.
      if (name.includes("hz30")) {
        const raf = window.requestAnimationFrame.bind(window);
        const pending = new Map();
        let last = -Infinity,
          id = 0,
          scheduled = false;
        function deliver(now) {
          if (now - last >= 32) {
            last = now;
            for (const [key, cb] of [...pending]) {
              if (pending.delete(key)) cb(now);
            }
          }
          scheduled = pending.size > 0;
          if (scheduled) raf(deliver);
        }
        window.requestAnimationFrame = cb => {
          if (!scheduled) raf(deliver);
          scheduled = true;
          pending.set(++id, cb);
          return id;
        };
        window.cancelAnimationFrame = key => pending.delete(key);
      }
      if (name.includes("measure")) {
        const interval = window.setInterval.bind(window);
        window.setInterval = (fn, ms, ...args) =>
          interval(
            ms === 400
              ? () => {
                  if (state.measuring) counts.polls++;
                  fn(...args);
                }
              : fn,
            ms,
            ...args
          );
        const acquire = GPUCanvasContext.prototype.getCurrentTexture;
        GPUCanvasContext.prototype.getCurrentTexture = function () {
          const texture = acquire.call(this);
          if (state.measuring && this.canvas !== background) {
            counts.lyricPixels += texture.width * texture.height;
            if (this.canvas.previousElementSibling?.classList.contains("brs-canvas")) counts.lyricStrips++;
            else counts.lyricBaseFrames++;
          }
          return texture;
        };
        const queue = GPUQueue.prototype;
        const { submit, writeBuffer, onSubmittedWorkDone } = queue;
        const split = name.includes("split");
        state.split = split;
        queue.submit = function (buffers) {
          const start = performance.now();
          if (split && buffers.length > 1) for (const cmd of buffers) submit.call(this, [cmd]);
          else submit.call(this, buffers);
          if (state.measuring) {
            counts.submitMs += performance.now() - start;
            counts.submits += split ? buffers.length : 1;
            counts.buffers += buffers.length;
            if (!split && buffers.length > 1) counts.joined++;
          }
        };
        queue.writeBuffer = function (...args) {
          if (state.measuring) counts.writes++;
          return writeBuffer.apply(this, args);
        };
        // Ordinary lyric glow also uses compute. Count just the two palette pipelines.
        const setPipeline = GPUComputePassEncoder.prototype.setPipeline;
        GPUComputePassEncoder.prototype.setPipeline = function (pipeline) {
          if (
            state.measuring &&
            (pipeline.label === "Braccato analyzeMap" || pipeline.label === "Braccato analyzeVideo")
          )
            counts.mediaPasses++;
          return setPipeline.call(this, pipeline);
        };
        const external = GPUDevice.prototype.importExternalTexture;
        GPUDevice.prototype.importExternalTexture = function (...args) {
          if (state.measuring) counts.videoImports++;
          return external.apply(this, args);
        };
        const begin = GPUCommandEncoder.prototype.beginRenderPass;
        GPUCommandEncoder.prototype.beginRenderPass = function (desc) {
          if (state.measuring) counts.passes++;
          return begin.call(this, desc);
        };
        queue.onSubmittedWorkDone = function () {
          const start = performance.now();
          if (state.measuring) counts.fences++;
          return onSubmittedWorkDone.call(this).then(() => {
            if (state.measuring && start >= state.started) {
              const time = performance.now() - start;
              counts.waitMs += time;
              waits.push(time);
              counts.waits++;
            }
          });
        };
      }
      if (name.includes("song")) {
        state.mirror = bench.createVideoMirror({
          sourceDocument: document,
          isEnabled: () => true,
          onChange: () => {},
          onModeFlip: () => {},
          onQualityBoost: () => {},
          log: message => state.errors.push(message),
        });
        if (state.mirror.state !== "on") throw Error("Expected an active video mirror");
        q("ytmusic-player-page").removeAttribute("video-mode");
      }
      // Compare individual video consumers. Each stops on the tab switch.
      // Playback belongs to the page, so never pause or seek it here.
      if (name.includes("probe")) {
        const device = name.includes("external") ? await (await navigator.gpu.requestAdapter()).requestDevice() : null;
        const canvas = name.includes("canvas") ? new OffscreenCanvas(32, 32).getContext("2d") : null;
        let frameId;
        function request() {
          frameId = player.requestVideoFrameCallback(request);
        }
        if (name.includes("rvfc")) request();
        let paintId;
        function sample() {
          device?.importExternalTexture({ source: player });
          canvas?.drawImage(player, 0, 0, 32, 32);
          if (name.includes("copy")) new VideoFrame(player).close();
          paintId = requestAnimationFrame(sample);
        }
        sample();
        document.addEventListener(
          "visibilitychange",
          () => {
            if (!document.hidden) return;
            if (frameId !== undefined) player.cancelVideoFrameCallback(frameId);
            cancelAnimationFrame(paintId);
          },
          { once: true }
        );
      }
      function frame(ts) {
        if (state.measuring && state.last) state.gaps.push(ts - state.last);
        state.last = ts;
        requestAnimationFrame(frame);
      }
      if (!name.includes("paused")) requestAnimationFrame(frame);
      if (name.includes("lyrics")) {
        core.loadSync(bytes(wasm));
        mount.addEventListener("braccato:error", e => state.errors.push(String(e.detail.error)));
        const view = (state.view = core.createLyricsRenderer({ document, window, mount, fonts: [bytes(font)] }));
        const { css, rules } = bench.defaultTheme;
        view.setTheme(css, {
          rules,
          values: name.includes("kit")
            ? {
                "--blyrics-animate-highlight-glow": "1",
                "--blyrics-edge-color":
                  "oklch(from var(--blyrics-video-primary, var(--blyrics-album-primary, white)) 1.15 .1 h)",
                "--blyrics-edge-trail-half-life": "250ms",
                "--blyrics-glow-color":
                  "oklch(from var(--blyrics-video-secondary, var(--blyrics-album-secondary, white)) .85 clamp(.12, c, .24) h)",
                "--blyrics-highlight-glow-opacity": "var(--blyrics-video-brightness, 1)",
                "--blyrics-lyric-active-color":
                  "oklch(from var(--blyrics-video-primary, var(--blyrics-album-primary, white)) max(l, .8) c h)",
                "--blyrics-word-active-color":
                  "color(from var(--blyrics-video-primary, var(--blyrics-album-primary, white)) srgb-linear calc(r * 1.5) calc(g * 1.5) calc(b * 1.5))",
              }
            : name.includes("relative")
              ? {
                  "--blyrics-lyric-active-color":
                    "color(from var(--blyrics-video-primary, white) srgb-linear calc(r * 2) calc(g * 2) calc(b * 2))",
                  "--blyrics-glow-color": "oklch(from var(--blyrics-video-secondary, white) .85 c h)",
                }
              : name.includes("live")
                ? {
                    "--blyrics-lyric-active-color": "var(--blyrics-video-primary, white)",
                    "--blyrics-glow-color": "var(--blyrics-video-secondary, white)",
                  }
                : {},
          sync: "richsync",
          playing: true,
          host: { mode: "scroll", root: 10, fullscreen: false, stage_scale: 1, stylized: true },
        });
        const lines = Array.from({ length: 100 }, (_, i) => {
          // Two-second lines at this spacing have up to three simultaneous sweeps.
          const startTimeMs = i * (name.includes("overlap") ? 800 : 2000);
          const parts = ["Sample ", "row ", String(i + 1) + " ", "with ", "timed ", "words"].map((words, j) => ({
            words,
            startTimeMs: startTimeMs + 320 * j,
            durationMs: 320,
          }));
          return { startTimeMs, durationMs: 2000, words: parts.map(p => p.words).join(""), parts };
        });
        view.setLyrics(lines);
        const tick = () =>
          view.tick(isVideo ? player.currentTime : (performance.now() - start) / 1000, {
            isPlaying: !player.paused || !isVideo,
            eventCreationTime: Date.now(),
          });
        const start = performance.now();
        tick();
        state.tick = tick;
        if (!name.includes("paused")) {
          let timer = setInterval(tick, 1000);
          document.addEventListener("visibilitychange", () => {
            clearInterval(timer);
            if (document.hidden) return;
            tick();
            timer = setInterval(tick, 1000);
          });
        }
      }
      if (name.includes("gpuBack") || name.includes("palette")) {
        const map = GPUBuffer.prototype.mapAsync;
        GPUBuffer.prototype.mapAsync = function (...args) {
          if (state.measuring && !name.includes("profile")) state.reads++;
          return map.apply(this, args);
        };
      }
      let target = background;
      if (name.includes("container")) {
        target = document.createElement("div");
        target.style.cssText = "position:absolute;inset:0;will-change:opacity,transform";
        background.replaceWith(target);
        target.append(background);
      }
      let glName;
      if (name.includes("gpuBack")) {
        const start = performance.now();
        if (!core.isLoaded()) core.loadSync(bytes(wasm));
        const acquire = core.load.acquireBackground;
        // Withhold the lyric encoder in the split control to get two buffers
        // even when a still cover could share the lyric command buffer.
        const surface =
          name.includes("split") && acquire.joinPresentation
            ? Object.assign(canvas => acquire(canvas), {
                joinPresentation: (device, prepare) => acquire.joinPresentation(device, () => prepare()),
              })
            : acquire;
        const gpu = (state.gpu = await core.createBackground(surface, background, {
          batch: name.includes("batch") || name.includes("split"),
          profile: name.includes("profile"),
          fullMap: name.includes("fullMap"),
          render: !name.includes("onlyInk"),
          hdr: true,
          settings: {
            ...(name.includes("kit") && {
              backgroundBrightness: 0.55,
              videoColorResponse: 0,
              videoBrightnessInterval: 0,
              videoBrightnessTransition: 0,
              kawarpOpacity: 1,
            }),
            backgroundFrameRate: Number(name.match(/\+bg(\d+)/)?.[1] ?? 0),
            videoFrameRate: name.includes("cap15") ? 15 : 0,
            mediaFrameRate: name.includes("media10") ? 10 : 0,
            videoBrightnessSampleSize: name.includes("grid16") ? 16 : undefined,
          },
          palette: name.includes("palette"),
          onError: e => state.errors.push(String(e)),
        }));
        gpu.setSource(isVideo ? player : art);
        state.startup = performance.now() - start;
      } else if (name.includes("warp")) {
        if (name.includes("full")) {
          background.width = 1280;
          background.height = 720;
        }
        const start = performance.now();
        const warp = (state.warp = new bench.Kawarp(background, {
          highPrecisionInput: true,
          highPrecisionOutput: false,
          blurPasses: 8,
          animationSpeed: 1,
          warpIntensity: 1,
          saturation: 1.5,
          dithering: 0.008,
        }));
        warp.resize();
        const gl = background.getContext("webgl2");
        glName = gl.getParameter(gl.getExtension("WEBGL_debug_renderer_info").UNMASKED_RENDERER_WEBGL);
        if (!glName.includes("Intel")) throw Error(glName);
        const upload = gl.texImage2D.bind(gl);
        gl.texImage2D = (...args) => {
          if (state.measuring && args.at(-1) === player) state.imports++;
          return upload(...args);
        };
        const readPixels = gl.readPixels.bind(gl);
        gl.readPixels = (...args) => {
          if (state.measuring) state.reads++;
          return readPixels(...args);
        };
        if (isVideo)
          warp.loadVideo(player, {
            sampleWidth: 208,
            sampleHeight: 117,
            downsampleFactor: 2,
            smoothing: 250,
            frameRate: name.includes("cap15") ? 15 : 0,
            onError: e => state.errors.push(String(e)),
          });
        else {
          warp.loadImageElement(art);
          background.style.opacity = "0.75";
        }
        const render = warp.render.bind(warp);
        warp.render = (...args) => {
          if (state.measuring) state.outputs++;
          return render(...args);
        };
        warp.start();
        state.startup = performance.now() - start;
      } else background.remove();
      if (name.includes("palette")) {
        const original = OffscreenCanvasRenderingContext2D.prototype.getImageData;
        OffscreenCanvasRenderingContext2D.prototype.getImageData = function (...args) {
          const out = original.apply(this, args);
          if (state.measuring) state.updates++;
          return out;
        };
        bench.configureAlbumColors("var(--blyrics-video-primary)", () => {});
      }
      const a = await navigator.gpu.requestAdapter();
      if (!a || a.info.vendor !== "intel" || a.info.isFallbackAdapter) throw Error("Need Intel WebGPU");
      return {
        startup: state.startup,
        adapter: a.info.vendor + " " + a.info.architecture,
        glName,
        highPrecision: state.warp?.highPrecisionInput,
        buffer: state.warp || state.gpu ? [background.width, background.height] : null,
      };
    },
    { name, font, wasm: useLocal ? renderer.wasm : wasm }
  );
  await page.waitForTimeout(mse ? 4500 : 2000);
  if (await page.evaluate(() => document.hidden)) throw Error("Expected a visible tab after warmup");
  let cover;
  if (hidden) {
    if (mse) {
      await page.evaluate(() => {
        if (!work.player.webkitAudioDecodedByteCount || !work.player.webkitDecodedFrameCount || work.player.muted)
          throw Error("Expected active video and unmuted audio before hiding");
        if (work.mirror && work.mirror.state !== "off") throw Error("Expected Song mode before hiding");
      });
    }
    cover = await context.newPage();
    await cover.bringToFront();
    await page.waitForFunction(() => document.hidden, null, { polling: 100, timeout: 3000 });
  }
  if (paused)
    await page.evaluate(() => {
      work.player.pause();
      work.tick?.();
    });
  if (hidden || paused) await page.waitForTimeout(Number(process.env.SETTLE || (mse ? 12500 : 1200)));
  const start = await counters(session);
  const sample = await page.evaluate(async ms => {
    const s = window.work,
      r = s.view?.renderer;
    if (r && (r.backend !== "webgpu" || !r.stats().quads)) throw Error(JSON.stringify(r.stats()));
    const baseline = s.player.getVideoPlaybackQuality(),
      before = r?.stats().drawnFrames;
    const initial = { ...s.gpu?.metrics };
    const decoded = s.player.webkitDecodedFrameCount,
      audio = s.player.webkitAudioDecodedByteCount,
      position = s.player.currentTime;
    s.started = performance.now();
    s.measuring = true;
    s.last = null;
    const start = performance.now();
    await new Promise(done => setTimeout(done, ms));
    const elapsed = performance.now() - start;
    s.measuring = false;
    const after = s.player.getVideoPlaybackQuality(),
      stats = r?.stats();
    const delta = k => s.gpu.metrics[k] - initial[k];
    const sorted = s.gaps.sort((a, b) => a - b);
    const waits = s.waits.sort((a, b) => a - b);
    return {
      elapsed,
      hidden: document.hidden,
      ...s.counts,
      waitP95: waits[Math.floor(waits.length * 0.95)],
      devices: window.devices,
      callbacks: s.last === null ? 0 : sorted.length + 1,
      p95: sorted[Math.floor(sorted.length * 0.95)],
      slow: sorted.filter(n => n > 25).length,
      videoFrames: after.totalVideoFrames - baseline.totalVideoFrames,
      decoded: s.player.webkitDecodedFrameCount - decoded,
      audioBytes: s.player.webkitAudioDecodedByteCount - audio,
      playback: s.player.currentTime - position,
      dropped: after.droppedVideoFrames - baseline.droppedVideoFrames,
      drawn: stats ? stats.drawnFrames - before : undefined,
      backend: r?.backend,
      hdr: stats?.hdr,
      range: document.querySelector("#back")?.dataset.range,
      imports: s.gpu ? delta("imports") : s.imports,
      reads: s.reads,
      backgroundFrames: s.gpu ? delta("presentations" in initial ? "presentations" : "frames") : s.outputs,
      ...(s.gpu && {
        joined: initial.joined === undefined || s.split ? s.counts.joined : delta("joined"),
        throttled: delta("throttled"),
        importMs: delta("importMs"),
        ingestMs: delta("ingestMs"),
        outputMs: delta("outputMs"),
        gpuMs: delta("gpuMs"),
        timings: delta("timings"),
        textureBytes: s.gpu.metrics.textureBytes,
      }),
      lyricBytes: stats?.textureBytes,
      shared: s.gpu ? delta("palettes") : 0,
      fromMap: s.gpu?.metrics.mapAnalyses !== undefined ? delta("mapAnalyses") : undefined,
      samples: s.gpu ? delta("analyses") : 0,
      updates: s.updates,
      errors: s.errors,
    };
  }, duration);
  const end = await counters(session);
  if (cover) {
    await cover.close();
    await page.bringToFront();
    if (mse) {
      const frames = await page.evaluate(() => {
        if (work.mirror) {
          if (work.mirror.state !== "off") throw Error("Expected artwork in Song mode");
          document.querySelector("ytmusic-player-page").setAttribute("video-mode", "");
        }
        return work.player.webkitDecodedFrameCount;
      });
      await page.waitForFunction(
        count =>
          !document.hidden &&
          work.player.webkitDecodedFrameCount > count + 2 &&
          (!work.mirror || work.mirror.state === "on"),
        frames,
        { timeout: 4000 }
      );
    }
  }
  if (paused)
    await page.evaluate(async () => {
      await work.player.play();
      work.tick?.();
    });
  if ((hidden || paused) && name.includes("gpuBack")) {
    const frames = await page.evaluate(() => [work.gpu.metrics.frames, work.view?.renderer.stats().drawnFrames]);
    await page.waitForFunction(
      ([bg, lyrics]) =>
        !document.hidden &&
        work.gpu.metrics.frames > bg + 1 &&
        (!work.view || work.view.renderer.stats().drawnFrames > lyrics),
      frames,
      { timeout: 4000 }
    );
  }
  await context.close();
  const idle = hidden || paused;
  const expectCapture = name.includes("song") && name.includes("before");
  const unexpectedPlayback =
    hidden &&
    mse &&
    !paused &&
    (!(sample.audioBytes > 0) ||
      !(sample.playback >= sample.elapsed / 1000 - 0.25) ||
      (expectCapture ? !(sample.decoded > 0) : sample.decoded !== 0));
  const unexpectedWork =
    sample.submits ||
    sample.drawn ||
    sample.backgroundFrames ||
    sample.imports ||
    sample.reads ||
    sample.updates ||
    sample.writes ||
    sample.fences ||
    sample.passes ||
    (hidden && !name.includes("before") && sample.polls);
  if (
    unexpectedPlayback ||
    (name.includes("measure") && !/gpuBack|warp|probe/.test(name) && (sample.videoImports || sample.mediaPasses)) ||
    (name.includes("measure") && sample.fromMap !== undefined && sample.mediaPasses !== sample.samples) ||
    (name.includes("hdr") &&
      ((sample.backend && !sample.hdr) ||
        (name.includes("gpuBack") && !name.includes("onlyInk") && sample.range !== "hdr"))) ||
    sample.hidden !== hidden ||
    start.pid !== end.pid ||
    end.render < start.render ||
    errors.length ||
    sample.errors.length ||
    (idle
      ? unexpectedWork
      : (name.includes("gpuBack") &&
          ((!name.includes("onlyInk") && !sample.backgroundFrames) ||
            (name.includes("measure") && name.includes("lyrics") && name.includes("batch") && !sample.joined) ||
            sample.devices !== 1 ||
            (name.includes("video") && (!sample.imports || !sample.samples)))) ||
        (name.includes("video") && !sample.videoFrames) ||
        (name.includes("lyrics") && !sample.drawn) ||
        (name.includes("onlyInk") && sample.fromMap) ||
        (name.includes("fullMap") && !sample.fromMap) ||
        sample.reads ||
        sample.updates ||
        (name.includes("video") && name.includes("gpuBack") && name.includes("palette") && !sample.shared))
  )
    throw Error(JSON.stringify({ name, errors, sample, start, end }));
  const before = new Map(start.processes);
  const cpuMs = end.processes.reduce((sum, [id, cpu]) => sum + 1000 * (cpu - (before.get(id) ?? cpu)), 0);
  const cpu = Math.round((cpuMs * 10000) / (end.time - start.time)) / 10;
  const rates = Object.fromEntries(
    ["main", "render"].map(k => [k, Math.round((10000 * (end[k] - start[k])) / (end.time - start.time)) / 10])
  );
  report({ name, run, cpu, ...rates, ...sample, ...rendererDetails });
}
try {
  report({
    chrome: browser.version(),
    features: (await cdp.send("SystemInfo.getInfo")).gpu.featureStatus,
    ms: duration,
    runs,
    braccato: JSON.parse(read("node_modules/@braccato/core/package.json")).version,
    kawarp: JSON.parse(read(resolve(process.env.KAWARP, "package.json"))).version,
  });
  if (process.env.ALBUM) await albumTrial();
  for (let run = 1; run <= runs; run++) {
    const order = run % 2 === 0 ? [...scenarios].reverse() : scenarios.slice();
    if (run === 3) order.push(...order.splice(0, Math.floor(order.length / 2)));
    for (const name of order) await trial(name, run);
  }
} finally {
  await browser.close();
}
