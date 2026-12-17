import type { Lyric } from "@braccato/core";
import { loadLyricsRenderer } from "@modules/ui/rendererWasm";
import { createLyricsView } from "@modules/ui/lyricsRenderer";
import { versionedStylesheetUrl } from "@core/extensionStylesheet";
import { onReducedMotionChange, prefersReducedMotion } from "@/ui/motion";

const SUPPORT_LINES = [
  "hi, it's boidu and adalie",
  "it's free, and it's staying free",
  "so the server bill is on us",
  "if you can chip in, it helps a lot ♥",
];

const WORD_MS = 380;
const LINE_GAP_MS = 900;
const LEAD_IN_MS = 600;
const LOOP_TAIL_MS = 400;
const RENDERER_STYLESHEETS = ["css/blyrics/variables.css", "css/blyrics/lyrics.css"];

export interface SupportStage {
  play(): void;
  pause(): void;
}

function timedLines(): { lyrics: Lyric[]; loopMs: number } {
  const lyrics: Lyric[] = [];
  let timeMs = LEAD_IN_MS;
  for (const line of SUPPORT_LINES) {
    const words = line.split(" ");
    const startTimeMs = timeMs;
    const parts = words.map((word, i) => {
      const part = { startTimeMs: timeMs, durationMs: WORD_MS, words: i < words.length - 1 ? `${word} ` : word };
      timeMs += WORD_MS;
      return part;
    });
    lyrics.push({ startTimeMs, durationMs: timeMs - startTimeMs, words: line, parts });
    timeMs += LINE_GAP_MS;
  }
  return { lyrics, loopMs: timeMs + LOOP_TAIL_MS };
}

function linkRendererStylesheets(): void {
  for (const path of RENDERER_STYLESHEETS) {
    const href = versionedStylesheetUrl(path);
    if (document.head.querySelector(`link[href="${href}"]`)) continue;
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = href;
    document.head.append(link);
  }
}

export async function createSupportStage(mount: HTMLElement): Promise<SupportStage> {
  linkRendererStylesheets();
  await loadLyricsRenderer();
  const renderer = createLyricsView({ document, window, host: { getScrollElement: () => mount } });
  const { lyrics, loopMs } = timedLines();
  renderer.applyProgram({
    css: "",
    rules: [
      {
        conditions: [],
        settings: {},
        keyframes: {},
        values: { "--blyrics-padding": "6px", "--blyrics-font-size": "20px", "--blyrics-line-height": "1.5" },
      },
    ],
  });
  renderer.setLyrics(lyrics, { mount });

  let frame = 0;
  let elapsedMs = 0;
  let resumedAt = 0;
  let visible = false;

  const tick = (now: number): void => {
    renderer.tick(((elapsedMs + now - resumedAt) % loopMs) / 1000, { isPlaying: true });
    frame = requestAnimationFrame(tick);
  };

  const stop = (): void => {
    if (!frame) return;
    cancelAnimationFrame(frame);
    frame = 0;
    elapsedMs += performance.now() - resumedAt;
  };

  const start = (): void => {
    if (prefersReducedMotion()) {
      stop();
      renderer.tick((lyrics[0].startTimeMs + lyrics[0].durationMs) / 1000, { isPlaying: false });
      return;
    }
    if (frame) return;
    resumedAt = performance.now();
    frame = requestAnimationFrame(tick);
  };

  onReducedMotionChange(() => {
    if (visible) start();
  });

  return {
    play() {
      visible = true;
      start();
    },
    pause() {
      visible = false;
      stop();
    },
  };
}
