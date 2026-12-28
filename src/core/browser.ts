import { RENDERER_WEBGPU_FALLBACK_LOG } from "@constants";
import { logCore } from "@core/logger";

type BrowserVendor = "firefox" | "edge" | "chromium";

export function getBrowserVendor(): BrowserVendor {
  const ua = navigator.userAgent;
  if (ua.includes("Firefox")) return "firefox";
  if (ua.includes("Edg")) return "edge";
  return "chromium";
}

export function guardContentScriptGpu(win: Pick<Window, "navigator">): void {
  if (!("wrappedJSObject" in win) || !win.navigator.gpu) return;

  // Firefox Xrays can expose WebGPU but throw on adapter.features.values() before
  // Braccato can fall back. Probe the same WebIDL iterator without requesting an adapter.
  try {
    win.navigator.gpu.wgslLanguageFeatures.values();
  } catch (error) {
    // Shadow only our isolated world's Xray, leaving the page's WebGPU intact.
    Object.defineProperty(win.navigator, "gpu", { value: undefined, configurable: true });
    logCore(RENDERER_WEBGPU_FALLBACK_LOG, error);
  }
}

/**
 * Loads an image or video from another origin so that its pixels can be read. Firefox fails every such request
 * that an extension's own world makes, but not when the page's world asks.
 */
export function loadReadable(media: HTMLImageElement | HTMLVideoElement, url: string) {
  media.crossOrigin = "anonymous";
  ((media as { wrappedJSObject?: { src: string } }).wrappedJSObject ?? media).src = url;
}
