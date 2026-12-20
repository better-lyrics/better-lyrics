import { chromium } from "playwright-core";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export async function launch(output, first, { headed, video, software }) {
  const sandbox = "/opt/google/chrome/chrome-sandbox";
  if (process.platform === "linux" && existsSync(sandbox)) process.env.CHROME_DEVEL_SANDBOX ??= sandbox;
  const executablePath = process.env.CHROME_PATH || chromium.executablePath();
  if (!existsSync(executablePath))
    throw new Error(
      "Install Chromium with npx playwright-core install chromium or set CHROME_PATH to Chrome for Testing."
    );
  const profile = mkdtempSync(join(tmpdir(), "bl-chrome-"));
  const open = () =>
    chromium.launchPersistentContext(profile, {
      executablePath,
      ignoreDefaultArgs: ["--disable-extensions"],
      headless: !headed && process.platform !== "linux",
      chromiumSandbox: true,
      handleSIGINT: false,
      handleSIGTERM: false,
      args: [
        ...(!headed && process.platform === "linux" ? ["--ozone-platform=headless"] : []),
        ...(software
          ? [
              "--enable-features=Vulkan",
              "--use-angle=swiftshader",
              "--use-vulkan=swiftshader",
              "--enable-unsafe-webgpu",
            ]
          : []),
        `--load-extension=${output}`,
        "--mute-audio",
        "--autoplay-policy=no-user-gesture-required",
      ],
    });
  let context, page, onClose, closing;
  const closed = () => onClose?.();
  const interrupt = () => (onClose ? onClose() : close());
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  const close = () => (closing ??= cleanup());
  async function cleanup() {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", interrupt);
    context?.off("close", closed);
    try {
      await context?.close();
    } finally {
      rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
    }
  }
  const start = async (build, target) => {
    if (closing) return;
    context = await open();
    if (closing) {
      await context.close();
      rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
      throw new Error("Browser launch interrupted");
    }
    context.on("close", closed);
    const nextPage = context.pages()[0] ?? (await context.newPage());
    const worker =
      context.serviceWorkers().find(w => w.url().startsWith("chrome-extension://")) ??
      (await context.waitForEvent("serviceworker", {
        predicate: w => w.url().startsWith("chrome-extension://"),
        timeout: 15000,
      }));
    const origin = new URL(worker.url()).host;
    const tab = await context.newPage();
    try {
      await tab.goto("chrome-extension://" + origin + "/build-info.json");
      const result = await tab.evaluate(async ({ id, info }) => {
        if (!chrome.runtime.getManifest().version_name.endsWith(" · bl " + id)) return "manifest version";
        for (const [file, expected] of Object.entries(info.assets)) {
          const response = await fetch(chrome.runtime.getURL(file), { cache: "no-store" });
          if (!response.ok) return file;
          const bytes = await response.arrayBuffer();
          if (file.endsWith(".wasm")) await WebAssembly.compile(bytes);
          const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
          if (Array.from(digest, n => n.toString(16).padStart(2, "0")).join("") !== expected) return file;
        }
        return null;
      }, build);
      if (result) throw new Error("Loaded extension mismatch: " + result);
      console.log("Verified loaded Chrome build", build.id);
    } finally {
      await tab.close();
    }

    await nextPage.addInitScript(() => {
      document.addEventListener(
        "braccato:backend",
        event => {
          if (event.target.closest?.("#tab-renderer")) window.blBackend = event.detail.backend;
        },
        true
      );
      document.addEventListener("blyrics-send-player-time", event => {
        if (event.detail.playing) window.blPlayingId = event.detail.videoId;
      });
    });

    const response = await nextPage.goto(target, { waitUntil: "domcontentloaded", timeout: 45000 });
    if (!response?.ok() || new URL(nextPage.url()).origin !== "https://music.youtube.com") {
      throw new Error("YouTube Music unavailable or redirected to consent/sign-in (" + response?.status() + ")");
    }
    page = nextPage;
  };
  const url = "https://music.youtube.com/" + (video ? "watch?v=" + video : "");
  let target = url;
  let time;
  try {
    await start(first, url);
    return {
      async check() {
        await page.locator("ytmusic-app").waitFor({ state: "attached", timeout: 20000 });
        await page.locator("html[data-lyrics-ytmusic]").waitFor({ state: "attached", timeout: 20000 });
        console.log("YouTube Music loaded and Better Lyrics initialized.");
        if (!video) return;
        await page.waitForFunction(id => window.blPlayingId === id, video, { timeout: 45000 });
        await page.locator("ytmusic-player-page .tab-header").nth(1).click({ timeout: 15000 });
        if (first.info.assets["wasm/braccato_gl_bg.wasm"]) {
          await page.waitForFunction(() => ["webgpu", "webgl2"].includes(window.blBackend), null, { timeout: 30000 });
        }
        await page
          .locator("#tab-renderer canvas.brs-canvas:visible")
          .first()
          .waitFor({ state: "visible", timeout: 30000 });
        await page.waitForFunction(() => document.querySelector("#tab-renderer [data-line-number]"), null, {
          timeout: 15000,
        });
        console.log("Playback bridge, lyrics tab, canvas and transcript verified.");
      },
      async reload(build) {
        // Keep the last good session until a replacement page has loaded.
        if (page && !page.isClosed()) {
          const current = page.url();
          target = current.startsWith("https://music.youtube.com/") ? current : url;
          time = await page.evaluate(() => document.querySelector("video")?.currentTime).catch(() => undefined);
        }
        page = undefined;
        context.off("close", closed);
        await context.close();
        await start(build, target);
        if (time && target.includes("/watch") && !closing) {
          await page.waitForFunction(() => document.querySelector("video")?.readyState >= 1, null, { timeout: 15000 });
          await page.evaluate(value => {
            document.querySelector("video").currentTime = value;
          }, time);
        }
      },
      close,
      onClose: callback => {
        onClose = callback;
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
