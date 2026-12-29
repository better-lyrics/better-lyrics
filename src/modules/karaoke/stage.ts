import type { PlaybackTheme } from "@core/lyricsTheme/program";
import type { LogSink } from "@core/logger";
import { applyLyricDecorations } from "@modules/lyrics/lyricDecorations";
import type { LyricDecorations } from "@modules/lyrics/injectLyrics";
import type { Lyric, LyricsRenderer, TickOptions } from "@braccato/core";
import { createLyricsView } from "@modules/ui/lyricsRenderer";
import { nextTitleCardDelay } from "@modules/karaoke/titleCard";
import { decorateEndCard } from "@modules/karaoke/endCard";
import type { ContributorCreditLabels } from "@modules/lyrics/contributorCredit";
import type { LyricContributor } from "@modules/lyrics/providers/shared";
import { createKaraokeOverlay, type KaraokeOverlayOptions } from "@modules/karaoke/overlay";

interface KaraokeStageOptions {
  readonly stageScale?: () => number;
  readonly doc: Document;
  readonly win: Window;
  readonly overlay: KaraokeOverlayOptions;
  readonly contributorLabels: ContributorCreditLabels;
  readonly isVisible: () => boolean;
  readonly isAdPlaying: () => boolean;
  readonly log: LogSink;
}

interface KaraokeStageLyrics {
  readonly lyrics: Lyric[];
  readonly songKey?: string;
  readonly language?: string | null;
  readonly songwriters?: readonly string[];
  readonly contributors?: readonly LyricContributor[];
  readonly title: string;
  readonly artist: string;
  readonly providerKey: string | null;
}

export interface KaraokeStage {
  build(input: KaraokeStageLyrics): void;
  setLanguage(language: string | null | undefined): void;
  applyDecorations(decorations: LyricDecorations, retick: () => void): void;
  tick(timeS: number, options: TickOptions): number;
  retick(read: Parameters<LyricsRenderer["retickFromPlaybackClock"]>[0]): void;
  relayout(): void;
  setTheme(theme: PlaybackTheme): void;
  setVisible(visible: boolean, onResize: () => void): void;
  clear(): void;
  destroy(): void;
}

export function createKaraokeStage(options: KaraokeStageOptions): KaraokeStage {
  const overlay = createKaraokeOverlay(options.overlay);
  const renderer = createLyricsView({
    document: options.doc,
    window: options.win,
    layout: "stage",
    pip: !!options.stageScale,
    stageScale: options.stageScale,
    creditsLabel: options.overlay.writtenByLabel,
    host: {
      isViewVisible: options.isVisible,
      syncAdState: options.isAdPlaying,
      get log(): LogSink {
        return options.log;
      },
      onStageLayout: box => overlay.setPlateBox(box),
    },
  });

  let firstSungLineStartS = Number.POSITIVE_INFINITY;
  let hasIntroNote = false;

  function clear(): void {
    renderer.clear();
    firstSungLineStartS = Number.POSITIVE_INFINITY;
    hasIntroNote = false;
  }

  return {
    build({
      lyrics,
      songKey,
      language,
      songwriters,
      contributors,
      title,
      artist,
      providerKey,
    }: KaraokeStageLyrics): void {
      renderer.setLyrics(lyrics, { mount: overlay.ensureMount(), songKey, language, songwriters });
      const firstSung = renderer.lines.find(line => line.lyricElement.dataset.instrumental !== "true");
      firstSungLineStartS = firstSung?.time ?? Number.POSITIVE_INFINITY;
      hasIntroNote = renderer.lines[0]?.lyricElement.dataset.instrumental === "true";
      overlay.setTitleCard({ title, artist, songwriters: songwriters ?? [] });
      decorateEndCard(renderer.container, providerKey, contributors, options.contributorLabels);
    },

    setLanguage(language: string | null | undefined): void {
      renderer.setLanguage(language);
    },

    applyDecorations(decorations: LyricDecorations, retick: () => void): void {
      applyLyricDecorations(renderer, decorations);
      renderer.scheduleLyricPositionUpdate(options.isVisible, retick);
    },

    tick(timeS: number, tickOptions: TickOptions): number {
      overlay.update(timeS, firstSungLineStartS, hasIntroNote);
      renderer.tick(timeS, tickOptions);
      return tickOptions.isPlaying
        ? nextTitleCardDelay({ timeS, firstSungLineStartS, introNote: hasIntroNote }, tickOptions.playbackRate ?? 1)
        : Infinity;
    },

    retick(read: Parameters<LyricsRenderer["retickFromPlaybackClock"]>[0]): void {
      renderer.retickFromPlaybackClock(read);
    },

    relayout(): void {
      renderer.relayout();
    },

    setTheme(theme: PlaybackTheme): void {
      renderer.applyProgram(theme);
    },

    setVisible(visible: boolean, onResize: () => void): void {
      renderer.renderer?.setHidden(!visible);
      overlay.setVisible(visible, onResize);
    },

    clear,

    destroy(): void {
      clear();
      overlay.destroy();
      renderer.destroy();
    },
  };
}
