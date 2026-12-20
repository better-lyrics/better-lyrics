const pageSelector = "ytmusic-player-page";
const artSelector = "ytmusic-player #song-image #thumbnail img";
const openState = "PLAYER_PAGE_OPEN";
const prefix = "blyrics-transition-";
const limit = 10;
let stop: (() => void) | undefined;

export function disposeThemeTransitions() {
  stop?.();
  stop = undefined;
}

export function applyThemeTransitions(css: string) {
  disposeThemeTransitions();
  if (!css.includes(".blyrics-transition-")) return;
  const enabled = new Set(
    Array.from(
      css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/\.blyrics-transition-(enter|leave|queue|cover|track)\b/g),
      m => m[1]
    )
  );
  if (!enabled.size) return;
  const motion = matchMedia("(prefers-reduced-motion: no-preference)");
  const controller = new AbortController();
  const signal = controller.signal;
  const layers = new Map<HTMLElement, () => void>();
  const active = () => motion.matches && !document.hidden;
  const clear = () => {
    for (const remove of layers.values()) remove();
  };
  const show = (parent: Element, kind: string, layer: HTMLElement) => {
    layer.className = prefix + kind;
    layer.setAttribute("aria-hidden", "true");
    layer.inert = true;
    layer.style.position = "absolute";
    layer.style.pointerEvents = "none";
    parent.append(layer);
    const remove = () => {
      clearTimeout(timer);
      layers.delete(layer);
      layer.remove();
    };
    const timer = setTimeout(remove, 5000);
    layers.set(layer, remove);
    queueMicrotask(() => {
      if (!layers.has(layer)) return;
      const animations = layer.getAnimations();
      if (!animations.length) remove();
      else void Promise.allSettled(animations.map(animation => animation.finished)).then(remove);
    });
  };

  let layout = document.getElementById("layout");
  let state = layout?.getAttribute("player-ui-state");
  const observer = new MutationObserver(() => {
    if (!layout) {
      layout = document.getElementById("layout");
      if (!layout) return;
      state = layout.getAttribute("player-ui-state");
      observer.disconnect();
      observer.observe(layout, { attributes: true, attributeFilter: ["player-ui-state"] });
      return;
    }
    const before = state;
    state = layout?.getAttribute("player-ui-state");
    if (!before || !state || state === before || !active() || ![state, before].includes(openState)) return;
    const kind = state === openState ? "enter" : "leave";
    if (enabled.has(kind) && layout.querySelector(pageSelector + ":not([player-fullscreened])")) {
      for (const [layer, remove] of layers) if (layer.parentElement === layout) remove();
      show(layout, kind, document.createElement("div"));
    }
  });
  if (enabled.has("enter") || enabled.has("leave")) {
    if (layout) observer.observe(layout, { attributes: true, attributeFilter: ["player-ui-state"] });
    else observer.observe(document, { childList: true, subtree: true });
  }

  if (enabled.has("queue"))
    document.addEventListener(
      "click",
      event => {
        if (!active() || !(event.target instanceof Element)) return;
        const tab = event.target.closest("#side-panel tp-yt-paper-tab");
        if (
          !tab ||
          tab.matches("[aria-selected=true],[aria-disabled=true]") ||
          !tab.closest("#layout[player-ui-state=PLAYER_PAGE_OPEN] ytmusic-player-page:not([player-fullscreened])")
        )
          return;
        const panel = tab.closest("#side-panel");
        if (!panel) return;
        const bounds = panel.getBoundingClientRect();
        const items = [];
        for (const row of panel.querySelectorAll("ytmusic-player-queue-item")) {
          const box = row.getBoundingClientRect();
          if (!box.width || !box.height || box.top < bounds.top || box.bottom > bounds.bottom) continue;
          items.push({ box, text: row.querySelector(".song-title")?.textContent ?? "" });
          if (items.length === limit) break;
        }
        for (const [layer, remove] of layers) if (layer.parentElement === panel) remove();
        items.forEach(({ box, text }, index) => {
          const layer = document.createElement("div");
          layer.textContent = text;
          Object.assign(layer.style, {
            top: box.top - bounds.top + "px",
            left: box.left - bounds.left + "px",
            width: box.width + "px",
            height: box.height + "px",
          });
          layer.style.setProperty("--blyrics-transition-index", String(index));
          show(panel, "queue", layer);
        });
      },
      { capture: true, signal }
    );

  if (enabled.has("cover") || enabled.has("track")) {
    let previous = "";
    let lastTrack = -Infinity;
    const artwork = (img: HTMLImageElement | null, metadata: boolean) => {
      if (!img?.naturalWidth) return;
      const src = img.currentSrc || img.src;
      const old = previous;
      if (!src || (!metadata && old === src)) return;
      previous = src;
      const parent = img.parentElement;
      const page = img.closest(pageSelector);
      if (
        !old ||
        !active() ||
        !parent ||
        !page ||
        !img.offsetWidth ||
        img.closest("[is-advertisement-playing]") ||
        page.matches("[video-mode],[blyrics-video-mode],[blyrics-dfs],[blyrics-karaoke]") ||
        (!page.hasAttribute("player-fullscreened") && !page.closest("#layout[player-ui-state=PLAYER_PAGE_OPEN]"))
      )
        return;
      if (old !== src) {
        for (const [layer, remove] of layers) if (layer.parentElement === parent) remove();
        if (enabled.has("cover")) {
          const cover = document.createElement("div");
          cover.style.backgroundImage = "url(" + JSON.stringify(old) + ")";
          show(parent, "cover", cover);
        }
      } else if (performance.now() - lastTrack < 650) return;
      lastTrack = performance.now();
      if (enabled.has("track")) show(parent, "track", document.createElement("div"));
    };
    document.addEventListener(
      "load",
      event => {
        if (event.target instanceof HTMLImageElement && event.target.matches(artSelector)) artwork(event.target, false);
      },
      { capture: true, signal }
    );
    document.addEventListener(
      "loadedmetadata",
      event => {
        if (event.target instanceof HTMLVideoElement && event.target.matches("ytmusic-player video"))
          artwork(document.querySelector(artSelector), true);
      },
      { capture: true, signal }
    );
    artwork(document.querySelector(artSelector), false);
  }
  motion.addEventListener("change", clear, { signal });
  document.addEventListener("visibilitychange", clear, { signal });
  stop = () => {
    controller.abort();
    observer.disconnect();
    clear();
  };
}
