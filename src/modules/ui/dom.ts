import {
  AD_PLAYING_ATTR,
  ARTWORK_MIN_SIZE_PX,
  DISCORD_INVITE_URL,
  DISCORD_LOGO_SRC,
  DOCK_CLASS,
  FONT_LINK,
  FOOTER_CLASS,
  FOOTER_NOT_VISIBLE_LOG,
  GENIUS_LOGO_SRC,
  HIDDEN_CLASS,
  HOMEPAGE_DOMAIN,
  HOMEPAGE_ICON_URL,
  HOMEPAGE_URL,
  LINE_CLASS,
  LOADER_TRANSITION_ENDED,
  LYRICS_AD_OVERLAY_ID,
  LYRICS_CLASS,
  LYRICS_LOADER_ID,
  LYRICS_PAGE_TYPE,
  LYRICS_WRAPPER_CREATED_LOG,
  LYRICS_WRAPPER_ID,
  NO_LYRICS_TEXT_SELECTOR,
  NOTO_SANS_UNIVERSAL_LINK,
  PLAYER_BAR_SELECTOR,
  PROVIDER_CONFIGS,
  ROMANIZED_LYRICS_CLASS,
  SHADERS_AMO_URL,
  SHADERS_CWS_URL,
  SHADERS_DETECTION_SELECTOR,
  type SyncType,
  TAB_RENDERER_SELECTOR,
  TRANSLATED_LYRICS_CLASS,
} from "@constants";
import { AppState } from "@core/appState";
import { getBrowserVendor } from "@core/browser";
import { versionedStylesheetUrl } from "@core/extensionStylesheet";
import { t } from "@core/i18n";
import { createContributorCredit, translateContributorCreditLabels } from "@modules/lyrics/contributorCredit";
import type { LyricContributor } from "@modules/lyrics/providers/shared";
import type { ThumbnailElement } from "@modules/lyrics/requestSniffer/NextResponse";
import { getArtworkMetadata } from "@modules/lyrics/requestSniffer/requestSniffer";
import { measureWidth, type ObserverHandle, observeLayoutWidth, observeResize } from "@modules/ui/layout/layoutWidth";
import { lyricsElementAdded, mainView } from "@modules/ui/mainLyricsView";
import { publishSecondaryViews } from "@modules/ui/secondaryViews";
import { syncKaraoke } from "@modules/karaoke/karaokeView";
import {
  createFullscreenControls,
  type FullscreenControlsHandle,
  wrapSongInfoWithActions,
} from "@modules/ui/playerControls/fullscreenControls";
import { activateBylineLink, getBylineLinks, observeByline } from "@modules/ui/playerControls/playerBarControls";
import type { PlaybackSnapshot } from "@modules/ui/playerControls/playhead";
import { getResumeScrollElement } from "@modules/ui/resumeScrollButton";
import { getRequest, setRequest } from "@modules/unison/lyricsRequestTracker";
import { sealMarks } from "@modules/unison/gamification";
import { closeEditorCredit, createEditorCredit } from "@modules/unison/editorCredit";
import { appendInlineProfile, buildSeal, profileUrl } from "@modules/unison/gamificationRender";
import type { UnisonLyricsRequest } from "@modules/unison/types";
import { reflow, toMs } from "@braccato/core/util";
import { generatePetName } from "@/core/keyIdentity";
import { byId, deleteVote, report, type UnisonData, UnisonReportReason, vote } from "../lyrics/providers/unison";
import { noteListenerVoted } from "@modules/lyrics/exploration";
import {
  currentRanking,
  fetchRanking,
  findEntry,
  notifyListenerVote,
  onRankingChanged,
  onRankingIdentityChanged,
  rankingListenerVersion,
  rankingRequestedAt,
} from "@modules/lyrics/ranking";
import {
  PROVIDER_REPORT_REASONS,
  type ProviderEntryRef,
  type ProviderReportReason,
  removeProviderEntryVote,
  reportProviderEntry,
  requestLyrics,
  voteOnProviderEntry,
} from "@modules/unison/unisonApi";
import { buildControlsSegment, buildSourceSlot, closeSourceMenu } from "./lyricsDock/controls";
import { parseSvgString, syncTypeColors, syncTypeIcons } from "./lyricsDock/icons";
import { loadSavedOffset } from "./lyricsDock/offset";
import { scrollEventHandler } from "./observer";
import { showReportModal } from "./reportLyrics";
import { logCore, warnUnison } from "@core/logger";

const voteIcons = {
  upvote: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="20" height="20"><g fill="none"><path fill="currentColor" fill-opacity=".16" d="M7.895 7.69c-.294.3-.598.534-.895.71v12.334l8.509 1.223a4.1 4.1 0 0 0 2.82-.616a4.26 4.26 0 0 0 1.756-2.335l1.763-5.753a3.48 3.48 0 0 0-.497-3.04a3.36 3.36 0 0 0-1.183-1.023a3.3 3.3 0 0 0-1.509-.367h-3.633a9.7 9.7 0 0 0 .496-1.706a9 9 0 0 0 .164-1.706c0-.904-.352-1.772-.979-2.412C14.081 2.36 13.231 2 12.345 2s-1.736.36-2.362 1a3.45 3.45 0 0 0-.979 2.411c0 .597-.324 1.478-1.109 2.28"/><path stroke="currentColor" stroke-linejoin="round" stroke-miterlimit="10" stroke-width="1.5" d="M7.895 7.69c-.294.3-.598.534-.895.71v12.334l8.509 1.223a4.1 4.1 0 0 0 2.82-.616a4.26 4.26 0 0 0 1.756-2.335l1.763-5.753a3.48 3.48 0 0 0-.497-3.04a3.36 3.36 0 0 0-1.183-1.023a3.3 3.3 0 0 0-1.509-.367h-3.633a9.7 9.7 0 0 0 .496-1.706a9 9 0 0 0 .164-1.706c0-.904-.352-1.772-.979-2.412C14.081 2.36 13.231 2 12.345 2s-1.736.36-2.362 1a3.45 3.45 0 0 0-.979 2.411c0 .597-.324 1.478-1.109 2.28ZM6.2 7H2.8a.8.8 0 0 0-.8.8v13.4a.8.8 0 0 0 .8.8h3.4a.8.8 0 0 0 .8-.8V7.8a.8.8 0 0 0-.8-.8Z"/></g></svg>`,
  downvote: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="20" height="20"><g fill="none"><path fill="currentColor" fill-opacity=".16" d="M7.895 16.31A4.4 4.4 0 0 0 7 15.6V3.266l8.509-1.223a4.1 4.1 0 0 1 2.82.616a4.25 4.25 0 0 1 1.756 2.335l1.763 5.753a3.48 3.48 0 0 1-.497 3.04c-.31.43-.716.781-1.183 1.023a3.3 3.3 0 0 1-1.509.367h-3.633q.326.83.496 1.706a9 9 0 0 1 .164 1.706c0 .904-.352 1.772-.979 2.412c-.626.64-1.476.999-2.362.999s-1.736-.36-2.362-1a3.45 3.45 0 0 1-.979-2.411c0-.598-.324-1.478-1.109-2.28"/><path stroke="currentColor" stroke-linejoin="round" stroke-miterlimit="10" stroke-width="1.5" d="M7.895 16.31A4.4 4.4 0 0 0 7 15.6V3.266l8.509-1.223a4.1 4.1 0 0 1 2.82.616a4.25 4.25 0 0 1 1.756 2.335l1.763 5.753a3.48 3.48 0 0 1-.497 3.04c-.31.43-.716.781-1.183 1.023a3.3 3.3 0 0 1-1.509.367h-3.633q.326.83.496 1.706a9 9 0 0 1 .164 1.706c0 .904-.352 1.772-.979 2.412c-.626.64-1.476.999-2.362.999s-1.736-.36-2.362-1a3.45 3.45 0 0 1-.979-2.411c0-.598-.324-1.478-1.109-2.28ZM6.2 17H2.8a.8.8 0 0 1-.8-.8V2.8a.8.8 0 0 1 .8-.8h3.4a.8.8 0 0 1 .8.8v13.4a.8.8 0 0 1-.8.8Z"/></g></svg>`,
  report: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="20" height="20"><g fill="none" stroke="currentColor" stroke-linejoin="round" stroke-width="4"><path fill="currentColor" fill-opacity=".16" d="M36 35H12V21c0-6.627 5.373-12 12-12s12 5.373 12 12z"/><path stroke-linecap="round" d="M8 42h32M4 13l3 1m6-10l1 3m-4 3L7 7"/></g></svg>`,
};

const VOTE_ACTIVE_CLASS = `${FOOTER_CLASS}__vote--active`;

function appendIconTo(button: HTMLElement, svgString: string): void {
  const svg = parseSvgString(svgString);
  if (svg) button.appendChild(svg);
}

const providerDisplayInfo: Record<string, { name: string; syncType: SyncType }> = Object.fromEntries(
  PROVIDER_CONFIGS.map(p => [p.key, { name: p.displayName, syncType: p.syncType }])
);

interface ActionButtonOptions {
  text: string;
  href: string;
  logoSrc?: string;
  logoAlt?: string;
}

const SHIMMER_IN_VIEW_ATTR = "data-in-view";
let shimmerObserver: IntersectionObserver | null = null;

/**
 * Lets the shimmer run only while its button is on screen. The animation moves a background every
 * frame, which the main thread has to repaint, and the footer sits below the last line of most songs.
 * There is one footer at a time, so a new button replaces the previous observer.
 */
function observeShimmerVisibility(button: HTMLElement): void {
  if (typeof IntersectionObserver !== "function") {
    button.setAttribute(SHIMMER_IN_VIEW_ATTR, "");
    return;
  }
  shimmerObserver?.disconnect();
  shimmerObserver = new IntersectionObserver(entries => {
    for (const entry of entries) {
      entry.target.toggleAttribute(SHIMMER_IN_VIEW_ATTR, entry.isIntersecting);
    }
  });
  shimmerObserver.observe(button);
}

function createActionButton(options: ActionButtonOptions): HTMLElement {
  const { text, href, logoSrc, logoAlt } = options;

  const container = document.createElement("div");
  container.className = `${FOOTER_CLASS}__container`;

  if (logoSrc) {
    const img = document.createElement("img");
    img.src = logoSrc;
    img.alt = logoAlt ?? "";
    img.width = 20;
    img.height = 20;
    container.appendChild(img);
  }

  const link = document.createElement("a");
  link.href = href;
  link.target = "_blank";
  link.rel = "noreferrer noopener";
  link.textContent = text;
  link.style.height = "100%";
  container.appendChild(link);

  return container;
}

// -- Request Synced Version Button --------------------------

interface RequestButtonMeta {
  videoId: string;
  song: string;
  artist: string;
}

function thumbnailUrlFor(videoId: string): string {
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
}

async function resolveArtworkUrl(videoId: string): Promise<string> {
  const sniffed = await getArtworkMetadata(videoId);
  if (sniffed?.thumbnail?.url) return getHighResImageUrl(sniffed.thumbnail.url);

  const ytImg = document.querySelector<HTMLImageElement>("#thumbnail>#img");
  if (ytImg?.src) return getHighResImageUrl(ytImg.src);

  return thumbnailUrlFor(videoId);
}

function requestedLabel(requestCount: number): string {
  if (requestCount <= 1) return t("lyrics_requestedFirst");
  if (requestCount === 2) return t("lyrics_requestedOneOther");
  return t("lyrics_requestedNOthers", String(requestCount - 1));
}

function errorLabelFor(status: number | undefined): string {
  if (status === 429) return t("lyrics_requestErrorRateLimit");
  if (status === undefined) return t("lyrics_requestErrorNetwork");
  if (status >= 500) return t("lyrics_requestErrorServer");
  return t("lyrics_requestErrorGeneric");
}

function createRequestSyncedButton(meta: RequestButtonMeta): HTMLElement {
  const container = document.createElement("div");
  container.className = `${FOOTER_CLASS}__container`;

  const button = document.createElement("button");
  button.type = "button";
  button.style.height = "100%";
  button.style.background = "none";
  button.style.border = "none";
  button.style.color = "inherit";
  button.style.font = "inherit";
  button.style.cursor = "pointer";
  button.style.padding = "0";

  const setLabel = (text: string) => {
    button.textContent = text;
  };

  const setDisabled = (disabled: boolean) => {
    button.disabled = disabled;
    button.style.cursor = disabled ? "default" : "pointer";
  };

  let terminalState: "none" | "requested" | "landed" = "none";

  const revertToIdle = () => {
    setLabel(t("lyrics_requestSyncedVersion"));
    setDisabled(false);
  };

  const showRequested = (requestCount: number) => {
    terminalState = "requested";
    setLabel(requestedLabel(requestCount));
    setDisabled(true);
  };

  const showLanded = () => {
    terminalState = "landed";
    setLabel(t("lyrics_requestSyncedLanded"));
    setDisabled(false);
  };

  const showErrorTemporarily = (text: string) => {
    setLabel(text);
    setDisabled(true);
    window.setTimeout(() => {
      if (terminalState === "none") revertToIdle();
    }, 5000);
  };

  setLabel(t("lyrics_requestSyncedVersion"));
  setDisabled(true);

  getRequest(meta.videoId).then(entry => {
    if (entry && terminalState === "none") {
      showRequested(entry.requestCount);
    } else if (terminalState === "none") {
      setDisabled(false);
    }
  });

  button.addEventListener("click", async () => {
    if (terminalState === "landed") {
      location.reload();
      return;
    }
    if (terminalState === "requested") return;

    setDisabled(true);

    const submission: UnisonLyricsRequest = {
      videoId: meta.videoId,
      song: meta.song,
      artist: meta.artist,
      thumbnailUrl: await resolveArtworkUrl(meta.videoId),
    };

    const result = await requestLyrics(submission);

    if (!result.success || !result.data) {
      warnUnison("requestLyrics failed", {
        videoId: meta.videoId,
        status: result.status,
        error: result.error,
      });
      showErrorTemporarily(errorLabelFor(result.status));
      return;
    }

    const success = result.data;

    if (success.status === "already_available") {
      showLanded();
      return;
    }

    await setRequest(meta.videoId, success.requestCount);
    showRequested(success.requestCount);
  });

  container.appendChild(button);
  return container;
}

let lyricsObserver: MutationObserver | null = null;
let adStateObserver: MutationObserver | null = null;
/**
 * Creates or reuses the lyrics wrapper element and sets up scroll event handling.
 *
 * @returns The lyrics wrapper element
 */
export function createLyricsWrapper(keepContents = false): HTMLElement {
  const tabRenderer = document.querySelector(TAB_RENDERER_SELECTOR) as HTMLElement;

  tabRenderer.removeEventListener("scroll", scrollEventHandler);
  tabRenderer.addEventListener("scroll", scrollEventHandler);

  const existingWrapper = document.getElementById(LYRICS_WRAPPER_ID);

  if (existingWrapper) {
    existingWrapper.dataset.extensionRoot = "true";
    if (!keepContents) existingWrapper.replaceChildren();
    return existingWrapper;
  }

  const wrapper = document.createElement("div");
  wrapper.id = LYRICS_WRAPPER_ID;
  wrapper.dataset.extensionRoot = "true";
  tabRenderer.appendChild(wrapper);

  wrapper.addEventListener("copy", (e: ClipboardEvent) => {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed) return;

    const range = selection.getRangeAt(0);
    const fragment = range.cloneContents();

    const lineElements = fragment.querySelectorAll(`.${LINE_CLASS}`);

    if (lineElements.length === 0) {
      const text = fragment.textContent?.replace(/\s+/g, " ").trim();
      if (text && e.clipboardData) {
        e.preventDefault();
        e.clipboardData.setData("text/plain", text);
      }
      return;
    }

    const lines: string[] = [];

    for (const line of lineElements) {
      const mainLine = Array.from(line.children).find(child => child.classList.contains("blyrics-line-main"));
      const mainText = mainLine?.textContent?.replace(/\s+/g, " ").trim();

      const romanized = line.querySelector(`.${ROMANIZED_LYRICS_CLASS}`)?.textContent?.trim();
      const translated = line.querySelector(`.${TRANSLATED_LYRICS_CLASS}`)?.textContent?.trim();

      const lineParts = [mainText, romanized, translated].filter(Boolean);
      if (lineParts.length > 0) lines.push(lineParts.join("\n"));
    }

    if (lines.length > 0) {
      e.preventDefault();
      e.clipboardData?.setData("text/plain", lines.join("\n"));
    }
  });

  logCore(LYRICS_WRAPPER_CREATED_LOG);
  return wrapper;
}

/**
 * Adds a footer with source attribution and action buttons to the lyrics container.
 *
 * @param source - Source name for attribution
 * @param sourceHref - URL for the source link
 * @param song - Song title
 * @param artist - Artist name
 * @param album - Album name
 * @param duration - Song duration in seconds
 * @param providerKey - Provider key for display name and sync type lookup
 */
export function addFooter(
  source: string,
  sourceHref: string,
  song: string,
  artist: string,
  album: string,
  duration: number,
  providerKey?: string,
  videoId?: string,
  unisonData?: UnisonData,
  showRequestButton = false,
  contributors: LyricContributor[] = [],
  providerEntry: ProviderEntryRef | null = null
): void {
  if (document.getElementsByClassName(FOOTER_CLASS).length !== 0) {
    document.getElementsByClassName(FOOTER_CLASS)[0].remove();
  }

  const lyricsElement = document.getElementsByClassName(LYRICS_CLASS)[0];
  const footer = document.createElement("div");
  footer.classList.add(FOOTER_CLASS);
  lyricsElement.appendChild(footer);
  observeFooterForRecalc(footer);
  createFooter(song, artist, album, duration, videoId, showRequestButton);

  const footerLink = document.getElementById("betterLyricsFooterLink") as HTMLAnchorElement;
  sourceHref = sourceHref || HOMEPAGE_URL;

  const info = providerKey ? providerDisplayInfo[providerKey] : null;

  footerLink.textContent = "";
  footerLink.href = sourceHref;

  if (info) {
    footerLink.appendChild(document.createTextNode(info.name));
    const iconWrapper = document.createElement("span");
    iconWrapper.style.opacity = "0.5";
    iconWrapper.style.marginLeft = "6px";
    iconWrapper.style.display = "inline-flex";
    iconWrapper.style.verticalAlign = "middle";
    iconWrapper.style.color = syncTypeColors[info.syncType];
    const svgIcon = parseSvgString(syncTypeIcons[info.syncType]);
    if (svgIcon) {
      iconWrapper.appendChild(svgIcon);
    }
    footerLink.appendChild(iconWrapper);
  } else {
    footerLink.textContent = source || HOMEPAGE_DOMAIN;
  }
  const credit = createContributorCredit(
    document,
    contributors,
    `${FOOTER_CLASS}__contributor`,
    translateContributorCreditLabels(key => t(key))
  );
  if (credit.length > 0) footerLink.after(document.createTextNode(" · "), ...credit);

  AppState.currentProviderKey = providerKey ?? null;
  void loadSavedOffset(AppState.lastLoadedVideoId, AppState.currentProviderKey);

  if (AppState.isControlsDockEnabled) {
    mountDock(AppState.controlsDockPosition);
  }

  unmountVotingSegment();
  clearVoteControls();
  shownProviderEntry = null;
  if (source === "Unison" && unisonData) {
    AppState.currentUnisonData = unisonData;
    currentVoteTarget = unisonVoteTarget(unisonData, providerKey ?? null, videoId ?? null);
    footer.appendChild(createUnisonFooterCard(unisonData, currentVoteTarget));
  } else {
    AppState.currentUnisonData = null;
    currentVoteTarget = null;
    shownProviderEntry = providerEntry;
    watchProviderRankings();
    if (providerEntry && currentRanking(providerEntry.videoId)?.voting) {
      currentVoteTarget = providerVoteTarget(providerEntry);
      footer.appendChild(createProviderVoteCard(currentVoteTarget));
    }
  }
  if (explorationNotice) footer.appendChild(createExplorationNotice(explorationNotice));
  if (currentVoteTarget && AppState.isControlsDockEnabled) mountVotingSegment();

  updateNoLyricsSuppression();
}

const unisonControlsRegistry = {
  upvotes: [] as HTMLButtonElement[],
  downvotes: [] as HTMLButtonElement[],
  scoreLineRefs: [] as ScoreLineRefs[],
  editorCredits: [] as EditorCreditSlot[],
};

// -- Vote targets --------------------------
// What the footer card and the dock's voting segment vote on: the shown Unison lyric through its
// lyric routes, or any other source's fingerprint through the provider-entry routes.

interface VoteState {
  vote: 1 | -1 | null;
  score: number;
  votes: number;
}

interface VoteTarget {
  state: () => VoteState;
  setVote: (vote: 1 | -1 | null) => void;
  /** Sends the vote; false when it did not go through. */
  cast: (vote: 1 | -1) => Promise<boolean>;
  clear: () => Promise<boolean>;
  /** Reads back the server's view of the vote and score; false when that failed. */
  sync: () => Promise<boolean>;
  report: () => void;
  /** The vote went through. */
  onVoted: (vote: 1 | -1 | null) => void;
  /** Re-reads the state after the ranking changed underneath. */
  refresh?: () => void;
}

let currentVoteTarget: VoteTarget | null = null;
let shownProviderEntry: ProviderEntryRef | null = null;

function unisonVoteTarget(unisonData: UnisonData, providerKey: string | null, videoId: string | null): VoteTarget {
  return {
    state: () => ({ vote: unisonData.vote, score: unisonData.effectiveScore, votes: unisonData.votes }),
    setVote: value => {
      unisonData.vote = value;
    },
    cast: async value => {
      const res = await vote(unisonData.lyricsId, value === 1);
      return res.ok || res.status === 409;
    },
    clear: async () => {
      const res = await deleteVote(unisonData.lyricsId);
      return res.ok || res.status === 404;
    },
    sync: async () => {
      const data = await byId(unisonData.lyricsId);
      if (!data) return false;
      unisonData.effectiveScore = data.effectiveScore;
      unisonData.votes = data.voteCount;
      unisonData.vote = data.userVote;
      return true;
    },
    report: () =>
      showReportModal({
        reasons: Object.values(UnisonReportReason),
        submit: (reason, details) => report(unisonData.lyricsId, reason, details),
      }),
    onVoted: value => {
      noteListenerVoted();
      if (videoId) notifyListenerVote({ videoId, providerKey, fingerprint: null, vote: value });
    },
  };
}

/**
 * Votes cast here, by video and fingerprint, oldest first. A ranking requested before one of them,
 * or one that does not say how this listener voted, still carries the old vote, so the local one wins
 * until a ranking requested after it says otherwise.
 */
const localProviderVotes = new Map<string, { vote: 1 | -1 | null; at: number }>();
const MAX_LOCAL_PROVIDER_VOTES = 200;

function rememberProviderVote(key: string, vote: 1 | -1 | null): void {
  localProviderVotes.delete(key);
  localProviderVotes.set(key, { vote, at: Date.now() });
  if (localProviderVotes.size > MAX_LOCAL_PROVIDER_VOTES) {
    const oldest = localProviderVotes.keys().next().value;
    if (oldest !== undefined) localProviderVotes.delete(oldest);
  }
}

function providerVoteTarget(entry: ProviderEntryRef): VoteTarget {
  const localKey = `${entry.videoId}:${entry.fingerprint}:${entry.syncType}`;
  const listener = rankingListenerVersion();
  const knownVote = (fromServer: 1 | -1 | null | undefined): 1 | -1 | null | undefined => {
    const local = localProviderVotes.get(localKey);
    if (!local) return fromServer;
    if (fromServer === undefined || (rankingRequestedAt(entry.videoId) ?? 0) < local.at) return local.vote;
    localProviderVotes.delete(localKey);
    return fromServer;
  };
  const fromRanking = (): VoteState => {
    const ranked = findEntry(currentRanking(entry.videoId), entry.fingerprint, entry.syncType);
    return {
      vote: knownVote(ranked?.userVote) ?? null,
      score: ranked?.effectiveScore ?? 0,
      votes: ranked?.voteCount ?? 0,
    };
  };
  const state = fromRanking();
  return {
    state: () => state,
    setVote: value => {
      state.vote = value;
    },
    cast: async value => {
      const res = await voteOnProviderEntry(entry, value);
      if (listener !== rankingListenerVersion()) return false;
      const ok = res.success || res.status === 409;
      if (ok) rememberProviderVote(localKey, value);
      return ok;
    },
    clear: async () => {
      const res = await removeProviderEntryVote(entry);
      if (listener !== rankingListenerVersion()) return false;
      const ok = res.success || res.status === 404;
      if (ok) rememberProviderVote(localKey, null);
      return ok;
    },
    sync: async () => {
      // The vote went through; a vote held back (a new key, or past the downvote budget) changes no
      // score yet, so only the score and count are read back. A lookup already on its way was asked
      // before the vote, so a new one is made after it.
      await fetchRanking(entry.videoId, true);
      if (listener !== rankingListenerVersion()) return false;
      const ranked = fromRanking();
      state.score = ranked.score;
      state.votes = ranked.votes;
      return true;
    },
    refresh: () => {
      const ranked = findEntry(currentRanking(entry.videoId), entry.fingerprint, entry.syncType);
      if (!ranked) return;
      Object.assign(state, { score: ranked.effectiveScore, votes: ranked.voteCount });
      const vote = knownVote(ranked.userVote);
      if (vote !== undefined) state.vote = vote;
    },
    report: () =>
      showReportModal({
        reasons: PROVIDER_REPORT_REASONS,
        submit: async (reason, details) => {
          const res = await reportProviderEntry(entry, reason as ProviderReportReason, details);
          return { ok: res.success, status: res.status ?? 0 };
        },
      }),
    onVoted: value => {
      if (listener !== rankingListenerVersion()) return;
      noteListenerVoted();
      notifyListenerVote({
        videoId: entry.videoId,
        providerKey: entry.provider,
        fingerprint: entry.fingerprint,
        vote: value,
      });
    },
  };
}

let providerRankingWatch: (() => void) | null = null;

/** Shows, hides or repaints the provider vote controls when the shown video's ranking changes. */
function watchProviderRankings(): void {
  if (providerRankingWatch) return;
  onRankingIdentityChanged(() => {
    localProviderVotes.clear();
    if (shownProviderEntry) void fetchRanking(shownProviderEntry.videoId);
  });
  providerRankingWatch = onRankingChanged((videoId, ranking) => {
    const entry = shownProviderEntry;
    if (!entry || entry.videoId !== videoId) return;
    const footer = document.getElementsByClassName(FOOTER_CLASS)[0];
    const card = footer?.querySelector(`.${FOOTER_CLASS}__provider-vote`);
    if (!!ranking?.voting === !!card) {
      if (card && currentVoteTarget?.refresh) {
        currentVoteTarget.refresh();
        paintVoteControls(currentVoteTarget.state());
      }
      return;
    }
    unmountVotingSegment();
    clearVoteControls();
    card?.remove();
    currentVoteTarget = null;
    if (!ranking?.voting || !footer) {
      updateNoLyricsSuppression();
      return;
    }
    currentVoteTarget = providerVoteTarget(entry);
    const notice = footer.querySelector(`.${FOOTER_CLASS}__explore`);
    footer.insertBefore(createProviderVoteCard(currentVoteTarget), notice);
    if (AppState.isControlsDockEnabled) mountVotingSegment();
    updateNoLyricsSuppression();
  });
}

// -- Exploration notice --------------------------

interface ExplorationNotice {
  onSwitchBack: () => void;
}

let explorationNotice: ExplorationNotice | null = null;

/** Set before lyrics are shown: whether they are an exploration challenger, with its way back. */
export function setExplorationNotice(notice: ExplorationNotice | null): void {
  explorationNotice = notice;
  // One already on screen belongs to an earlier play, whose "Switch back" no longer does anything.
  if (!notice) document.querySelector(`.${FOOTER_CLASS}__explore`)?.remove();
}

function createExplorationNotice(notice: ExplorationNotice): HTMLElement {
  const container = document.createElement("div");
  container.className = `${FOOTER_CLASS}__container ${FOOTER_CLASS}__explore`;
  container.setAttribute("role", "status");
  const label = document.createElement("span");
  label.textContent = t("lyrics_explore_trying");
  const button = document.createElement("button");
  button.type = "button";
  button.className = `${FOOTER_CLASS}__explore-back`;
  button.textContent = t("lyrics_explore_switchBack");
  button.addEventListener("click", event => {
    event.stopPropagation();
    button.disabled = true;
    notice.onSwitchBack();
  });
  container.append(label, button);
  return container;
}

let unisonDockObserver: IntersectionObserver | null = null;
let layoutAttrObserver: MutationObserver | null = null;
let dockHoverActive = false;

function ensureLayoutAttrObserver(): void {
  if (layoutAttrObserver) return;
  const layout = document.getElementById("layout");
  if (!layout) return;
  layoutAttrObserver = new MutationObserver(() => {
    if (!dockHoverActive) return;
    if (!layout.hasAttribute("player-fullscreened")) return;
    if (!layout.hasAttribute("show-fullscreen-controls")) {
      layout.setAttribute("show-fullscreen-controls", "");
    }
  });
  layoutAttrObserver.observe(layout, { attributes: true, attributeFilter: ["show-fullscreen-controls"] });
}

function disconnectLayoutAttrObserver(): void {
  layoutAttrObserver?.disconnect();
  layoutAttrObserver = null;
}

function showPlayerBarOnDockHover(): void {
  dockHoverActive = true;
  ensureLayoutAttrObserver();
  const layout = document.getElementById("layout");
  if (layout?.hasAttribute("player-fullscreened")) {
    layout.setAttribute("show-fullscreen-controls", "");
  }
}

function hidePlayerBarOnDockLeave(): void {
  dockHoverActive = false;
  document.getElementById("layout")?.removeAttribute("show-fullscreen-controls");
}

type DockSuppressionReason = "ad" | "loading" | "noLyrics" | "notLyricsPage";
const dockSuppressionReasons = new Set<DockSuppressionReason>();

const DOCK_HOST_CLASS = "blyrics-has-dock";

let lyricsPageTypeObserver: MutationObserver | null = null;

function syncNotLyricsPageSuppression(tabRenderer: Element): void {
  setDockSuppression("notLyricsPage", tabRenderer.getAttribute("page-type") !== LYRICS_PAGE_TYPE);
}

export function observeLyricsPageType(): void {
  const tabRenderer = document.querySelector(TAB_RENDERER_SELECTOR);
  if (!tabRenderer) {
    setTimeout(observeLyricsPageType, 1000);
    return;
  }

  lyricsPageTypeObserver?.disconnect();
  syncNotLyricsPageSuppression(tabRenderer);
  lyricsPageTypeObserver = new MutationObserver(() => syncNotLyricsPageSuppression(tabRenderer));
  lyricsPageTypeObserver.observe(tabRenderer, { attributes: true, attributeFilter: ["page-type"] });
}

export function setFullscreenNoLyricsState(noLyrics: boolean): void {
  document.querySelector("#player-page")?.toggleAttribute("blyrics-no-lyrics", noLyrics);
}

function setVotingSegmentHidden(hidden: boolean): void {
  document.querySelector(`.${DOCK_CLASS}__voting`)?.classList.toggle(`${DOCK_CLASS}__voting--hidden`, hidden);
}

function updateNoLyricsSuppression(): void {
  const inner = document.getElementsByClassName(`${DOCK_CLASS}__inner`)[0];
  if (!inner) return;
  const controls = inner.querySelector(`.${DOCK_CLASS}__controls`);
  const hasControls = !!controls && controls.childElementCount > 0;
  const hasVoting = !!inner.querySelector(`.${DOCK_CLASS}__voting`);
  setDockSuppression("noLyrics", !hasControls && !hasVoting);
}

function applyDockSuppression(): void {
  const dock = document.getElementsByClassName(DOCK_CLASS)[0] as HTMLElement | undefined;
  if (!dock) return;
  dock.classList.toggle(`${DOCK_CLASS}--hidden`, dockSuppressionReasons.size > 0);
  dock.classList.toggle(`${DOCK_CLASS}--loading`, dockSuppressionReasons.has("loading"));
  dock.classList.toggle(`${DOCK_CLASS}--off-page`, dockSuppressionReasons.has("notLyricsPage"));
}

function setDockSuppression(reason: DockSuppressionReason, suppressed: boolean): void {
  const had = dockSuppressionReasons.has(reason);
  if (suppressed === had) return;
  if (suppressed) dockSuppressionReasons.add(reason);
  else dockSuppressionReasons.delete(reason);
  applyDockSuppression();
}

/** Repaints the vote controls when the shown Unison lyric's details change without a reload. */
export function refreshShownUnisonData(unisonData: UnisonData): void {
  if (AppState.currentUnisonData?.lyricsId !== unisonData.lyricsId) return;
  if (AppState.currentUnisonData !== unisonData) Object.assign(AppState.currentUnisonData, unisonData);
  if (currentVoteTarget) paintVoteControls(currentVoteTarget.state());
  for (const slot of unisonControlsRegistry.editorCredits) showEditorCredit(slot, AppState.currentUnisonData.editors);
}

function paintVoteControls(state: VoteState): void {
  for (const btn of unisonControlsRegistry.upvotes) {
    btn.classList.toggle(VOTE_ACTIVE_CLASS, state.vote === 1);
    btn.setAttribute("aria-pressed", String(state.vote === 1));
  }
  for (const btn of unisonControlsRegistry.downvotes) {
    btn.classList.toggle(VOTE_ACTIVE_CLASS, state.vote === -1);
    btn.setAttribute("aria-pressed", String(state.vote === -1));
  }
  for (const refs of unisonControlsRegistry.scoreLineRefs) {
    setScoreLine(refs, state.score, state.votes);
  }
}

function clearVoteControls(): void {
  unisonControlsRegistry.upvotes.length = 0;
  unisonControlsRegistry.downvotes.length = 0;
  unisonControlsRegistry.scoreLineRefs.length = 0;
  unisonControlsRegistry.editorCredits.length = 0;
}

/** Paints a target's state, unless the lyrics moved on to another source while a request ran. */
function paintIfShown(target: VoteTarget): void {
  if (currentVoteTarget === target) paintVoteControls(target.state());
}

function setOptimisticVote(target: VoteTarget, value: 1 | -1 | null): void {
  target.setVote(value);
  paintIfShown(target);
}

function buildVoteButton(target: VoteTarget, voteValue: 1 | -1): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = `${FOOTER_CLASS}__vote`;
  const label = t(voteValue === 1 ? "unison_upvote" : "unison_downvote");
  btn.setAttribute("aria-label", label);
  btn.title = label;

  appendIconTo(btn, voteValue === 1 ? voteIcons.upvote : voteIcons.downvote);
  const isActive = target.state().vote === voteValue;
  btn.classList.toggle(VOTE_ACTIVE_CLASS, isActive);
  btn.setAttribute("aria-pressed", String(isActive));

  const registry = voteValue === 1 ? unisonControlsRegistry.upvotes : unisonControlsRegistry.downvotes;
  registry.push(btn);

  btn.addEventListener("click", async e => {
    e.stopPropagation();
    const wasActive = target.state().vote === voteValue;

    if (wasActive) {
      setOptimisticVote(target, null);
      if (!(await target.clear())) {
        setOptimisticVote(target, voteValue);
        return;
      }
      await target.sync();
      paintIfShown(target);
      target.onVoted(null);
      return;
    }

    const prevVote = target.state().vote;
    setOptimisticVote(target, voteValue);
    if (!(await target.cast(voteValue)) || !(await target.sync())) {
      setOptimisticVote(target, prevVote);
      return;
    }
    paintIfShown(target);
    target.onVoted(voteValue);
  });

  return btn;
}

function buildVoteActions(target: VoteTarget): HTMLElement {
  const actionsBlock = document.createElement("div");
  actionsBlock.className = `${FOOTER_CLASS}__unison-actions-block`;

  const actionRow = document.createElement("div");
  actionRow.className = `${FOOTER_CLASS}__unison-actions`;
  actionRow.append(buildVoteButton(target, 1), buildVoteButton(target, -1), createReportButton(target));

  const { scoreLine, scoreLineRefs } = createScoreLine();
  unisonControlsRegistry.scoreLineRefs.push(scoreLineRefs);
  const state = target.state();
  setScoreLine(scoreLineRefs, state.score, state.votes);

  actionsBlock.append(actionRow, scoreLine);
  return actionsBlock;
}

/** The vote card for a source other than Unison: what the vote is about, then the same controls. */
function createProviderVoteCard(target: VoteTarget): HTMLElement {
  const container = document.createElement("div");
  container.className = `${FOOTER_CLASS}__unison ${FOOTER_CLASS}__provider-vote`;

  const card = document.createElement("div");
  card.className = `${FOOTER_CLASS}__container ${FOOTER_CLASS}__unison-card ${FOOTER_CLASS}__provider-vote-card`;

  const intro = document.createElement("div");
  intro.className = `${FOOTER_CLASS}__unison-author`;
  const title = document.createElement("span");
  title.className = `${FOOTER_CLASS}__author-name`;
  title.textContent = t("lyrics_providerVote_title");
  const hint = document.createElement("span");
  hint.className = `${FOOTER_CLASS}__unison-author-label`;
  hint.textContent = t("lyrics_providerVote_hint");
  intro.append(title, hint);

  const divider = document.createElement("div");
  divider.className = `${FOOTER_CLASS}__unison-divider`;

  card.append(intro, divider, buildVoteActions(target));
  container.appendChild(card);
  return container;
}

function createUnisonFooterCard(unisonData: UnisonData, target: VoteTarget): HTMLElement {
  const unisonContainer = document.createElement("div");
  unisonContainer.className = `${FOOTER_CLASS}__unison`;

  const unisonCard = document.createElement("div");
  unisonCard.className = `${FOOTER_CLASS}__container ${FOOTER_CLASS}__unison-card`;

  if (unisonData.submitter) {
    unisonCard.appendChild(createSubmitterBlock(unisonData.submitter, unisonData.marks, unisonData.editors));
    const divider = document.createElement("div");
    divider.className = `${FOOTER_CLASS}__unison-divider`;
    unisonCard.appendChild(divider);
  }

  unisonCard.appendChild(buildVoteActions(target));
  unisonContainer.appendChild(unisonCard);

  unisonContainer.addEventListener("click", e => {
    if ((e.target as HTMLElement).closest("button")) return;
    const url = new URL(chrome.runtime.getURL("pages/unison.html"));
    url.searchParams.set("id", String(unisonData.lyricsId));
    window.open(url.toString(), "_blank", "noopener,noreferrer");
  });

  return unisonContainer;
}

const DOCK_PROXIMITY = 104;
const DOCK_LEAVE_GRACE = 120;
const BOTTOM_REVEAL_ZONE = 100;
const PLAYER_BAR_HIDE_DELAY = 800;
let dockProximityAttached = false;
let dockProximityListener: ((event: MouseEvent) => void) | null = null;
let dockProximityRaf: number | null = null;
let dockLeaveTimer: ReturnType<typeof setTimeout> | null = null;
let playerBarHideTimer: ReturnType<typeof setTimeout> | null = null;
const DOCK_EXPANDED_CLASS = `${DOCK_CLASS}__inner--expanded`;

function setDockNear(inner: HTMLElement, near: boolean): void {
  if (near) {
    if (dockLeaveTimer) {
      clearTimeout(dockLeaveTimer);
      dockLeaveTimer = null;
    }
    inner.classList.add(DOCK_EXPANDED_CLASS);
  } else if (inner.classList.contains(DOCK_EXPANDED_CLASS) && !dockLeaveTimer) {
    dockLeaveTimer = setTimeout(() => {
      dockLeaveTimer = null;
      inner.classList.remove(DOCK_EXPANDED_CLASS);
    }, DOCK_LEAVE_GRACE);
  }
}

function setPlayerBarShown(shown: boolean): void {
  if (shown) {
    if (playerBarHideTimer) {
      clearTimeout(playerBarHideTimer);
      playerBarHideTimer = null;
    }
    showPlayerBarOnDockHover();
  } else if (dockHoverActive && !playerBarHideTimer) {
    playerBarHideTimer = setTimeout(() => {
      playerBarHideTimer = null;
      hidePlayerBarOnDockLeave();
    }, PLAYER_BAR_HIDE_DELAY);
  }
}

function isCursorNearBottom(event: MouseEvent): boolean {
  const layout = document.getElementById("layout");
  if (!layout?.hasAttribute("player-fullscreened")) return false;
  let threshold = window.innerHeight - BOTTOM_REVEAL_ZONE;
  if (layout.hasAttribute("show-fullscreen-controls")) {
    const bar = document.querySelector(PLAYER_BAR_SELECTOR)?.getBoundingClientRect();
    if (bar && bar.height > 0) threshold = Math.min(threshold, bar.top);
  }
  return event.clientY >= threshold;
}

function evaluateDockProximity(event: MouseEvent): void {
  const barNear = isCursorNearBottom(event);
  const inner = document.getElementsByClassName(`${DOCK_CLASS}__inner`)[0] as HTMLElement | undefined;
  if (!inner) {
    setPlayerBarShown(barNear);
    return;
  }

  const rect = inner.getBoundingClientRect();
  const dock = inner.parentElement as HTMLElement | null;
  const dockActive =
    rect.width > 0 &&
    !dock?.classList.contains(`${DOCK_CLASS}--hidden`) &&
    !dock?.classList.contains(`${DOCK_CLASS}--idle-hidden`);

  if (!dockActive) {
    setPlayerBarShown(barNear);
    return;
  }

  const position = dock?.dataset.position ?? "";
  let { left, right, top, bottom } = rect;
  if (position.includes("right")) left -= DOCK_PROXIMITY;
  if (position.includes("left")) right += DOCK_PROXIMITY;
  if (position.startsWith("top")) {
    bottom += DOCK_PROXIMITY;
  } else {
    top -= DOCK_PROXIMITY;
    // Activating a bottom dock translates it up by --dock-y-shift, which would carry this
    // zone off the cursor and oscillate. Extend the zone down to the dock's resting edge so
    // the shift can never eject the cursor. The live matrix stays exact mid-slide and follows
    // any themed shift value.
    const transform = dock ? getComputedStyle(dock).transform : "none";
    const shiftY = transform === "none" ? 0 : new DOMMatrixReadOnly(transform).m42;
    bottom -= shiftY;
  }

  let dockNear = event.clientX >= left && event.clientX <= right && event.clientY >= top && event.clientY <= bottom;

  // While the source dropdown is open, treat its bounds (plus a bridging margin) as
  // part of the dock so moving onto it does not collapse the dock or drop the player bar.
  if (!dockNear) {
    const menu = document.querySelector(`.${DOCK_CLASS}__menu--open`);
    if (menu) {
      const m = menu.getBoundingClientRect();
      const pad = 32;
      dockNear =
        event.clientX >= m.left - pad &&
        event.clientX <= m.right + pad &&
        event.clientY >= m.top - pad &&
        event.clientY <= m.bottom + pad;
    }
  }

  setDockNear(inner, dockNear);
  setPlayerBarShown(dockNear || barNear);
}

// Pre-expands the dock when the cursor comes near, so the controls have settled into
// their revealed positions before the pointer reaches them, and keeps the player bar
// shown while the cursor is near the dock. The trigger zone is extended only toward the
// panel interior (the approach side for the dock's anchor) and uses no overlay element,
// so it never shadows clicks on the lyrics or player. Being position-based rather than
// mouseenter/mouseleave, it stays stable while the cursor is held still during a click.
// Reads are coalesced to one per frame to bound the per-move layout/style cost.
function ensureDockProximityListener(): void {
  if (dockProximityAttached) return;
  dockProximityAttached = true;
  dockProximityListener = event => {
    if (dockProximityRaf !== null) cancelAnimationFrame(dockProximityRaf);
    dockProximityRaf = requestAnimationFrame(() => {
      dockProximityRaf = null;
      evaluateDockProximity(event);
    });
  };
  document.addEventListener("mousemove", dockProximityListener, { passive: true });
}

function removeDockProximityListener(): void {
  if (!dockProximityListener) return;
  document.removeEventListener("mousemove", dockProximityListener);
  dockProximityListener = null;
  dockProximityAttached = false;
  if (dockProximityRaf !== null) {
    cancelAnimationFrame(dockProximityRaf);
    dockProximityRaf = null;
  }
  if (dockLeaveTimer) {
    clearTimeout(dockLeaveTimer);
    dockLeaveTimer = null;
  }
  if (playerBarHideTimer) {
    clearTimeout(playerBarHideTimer);
    playerBarHideTimer = null;
  }
}

export function setupFullscreenPlayerBarReveal(): () => void {
  ensureDockProximityListener();
  return () => {
    disconnectLayoutAttrObserver();
    removeDockProximityListener();
  };
}

// -- Dock entry/exit effect ----------------------------------------------
// The dock's shared reveal: scale, blur, and fade, the same values the dock uses to hide and
// reappear. Used for elements entering or leaving the dock, and for the control set swap (which
// also transitions width so the dock resizes smoothly between the two states).
const DOCK_FX_CLASS = `${DOCK_CLASS}__fx`;
const DOCK_FX_OUT_CLASS = `${DOCK_CLASS}__fx-out`;
const DOCK_FX_MS = 320;

// Reveals an element with the dock effect (scale up + sharpen + fade in).
function animateDockEnter(el: HTMLElement): void {
  el.classList.add(DOCK_FX_CLASS, DOCK_FX_OUT_CLASS);
  void el.offsetWidth;
  el.classList.remove(DOCK_FX_OUT_CLASS);
  setTimeout(() => el.classList.remove(DOCK_FX_CLASS), DOCK_FX_MS + 40);
}

let dockControlsSwapFinalize: (() => void) | null = null;

// Swaps the dock's control set: the outgoing set scales down, blurs, and fades, then the
// incoming set reveals while the dock's width eases from the old to the new size. Finalizable
// mid-flight so a rapid second change settles cleanly first.
function animateControlsSwap(oldControls: HTMLElement, newControls: HTMLElement): void {
  const widthFrom = oldControls.offsetWidth;
  let swapTimer: ReturnType<typeof setTimeout>;
  let doneTimer: ReturnType<typeof setTimeout>;

  function finalize(): void {
    clearTimeout(swapTimer);
    clearTimeout(doneTimer);
    if (oldControls.isConnected) oldControls.replaceWith(newControls);
    newControls.classList.remove(DOCK_FX_CLASS, DOCK_FX_OUT_CLASS);
    newControls.style.width = "";
    dockControlsSwapFinalize = null;
  }

  dockControlsSwapFinalize = finalize;

  oldControls.classList.add(DOCK_FX_CLASS);
  void oldControls.offsetWidth;
  oldControls.classList.add(DOCK_FX_OUT_CLASS);

  swapTimer = setTimeout(() => {
    if (!oldControls.isConnected) {
      finalize();
      return;
    }
    oldControls.replaceWith(newControls);
    const widthTo = newControls.offsetWidth;
    newControls.classList.add(DOCK_FX_CLASS, DOCK_FX_OUT_CLASS);
    newControls.style.width = `${widthFrom}px`;
    void newControls.offsetWidth;
    newControls.classList.remove(DOCK_FX_OUT_CLASS);
    newControls.style.width = `${widthTo}px`;
    doneTimer = setTimeout(finalize, DOCK_FX_MS + 40);
  }, DOCK_FX_MS);
}

// Mounts the dock if absent, otherwise refreshes its controls in place. The dock
// element persists across re-injections so the cursor's hover state (and the expanded
// reveal) is never lost during a provider switch or toggle.
export function mountDock(position: string): void {
  let dock = document.getElementsByClassName(DOCK_CLASS)[0] as HTMLElement | undefined;
  let inner: HTMLElement | null;

  if (dock) {
    inner = dock.querySelector(`.${DOCK_CLASS}__inner`);
    if (!inner) return;
  } else {
    const sidePanel = document.querySelector("#side-panel");
    if (!sidePanel) return;

    dock = document.createElement("div");
    dock.className = DOCK_CLASS;
    dock.dataset.extensionRoot = "true";

    inner = document.createElement("div");
    inner.className = `${DOCK_CLASS}__inner`;

    // Drop focus after activating a control, otherwise :focus-within keeps the dock
    // expanded once the cursor leaves and it never collapses.
    inner.addEventListener("click", event => {
      (event.target as HTMLElement).closest("button")?.blur();
    });

    dock.appendChild(inner);
    sidePanel.appendChild(dock);
    sidePanel.classList.add(DOCK_HOST_CLASS);
  }

  dock.dataset.position = position;
  closeSourceMenu();
  closeEditorCredit();

  dockControlsSwapFinalize?.();

  const controls = buildControlsSegment();
  const existingControls = inner.querySelector(`.${DOCK_CLASS}__controls`) as HTMLElement | null;
  if (existingControls) {
    if (existingControls.dataset.shape !== controls.dataset.shape) {
      animateControlsSwap(existingControls, controls);
    } else {
      existingControls.replaceWith(controls);
    }
  } else {
    inner.prepend(controls);
    animateDockEnter(controls);
  }

  applyDockSuppression();
}

export function refreshDockSources(): void {
  if (!AppState.isControlsDockEnabled) return;
  if (!document.getElementsByClassName(DOCK_CLASS)[0]) return;

  const oldSlot = document.querySelector(`.${DOCK_CLASS}__source`) as HTMLElement | null;
  const newSlot = buildSourceSlot();
  if (!oldSlot || !newSlot) {
    mountDock(AppState.controlsDockPosition);
    return;
  }

  closeSourceMenu();
  closeEditorCredit();
  const widthFrom = oldSlot.offsetWidth;
  oldSlot.replaceWith(newSlot);
  const widthTo = newSlot.offsetWidth;
  newSlot.classList.add(DOCK_FX_CLASS, DOCK_FX_OUT_CLASS);
  newSlot.style.width = `${widthFrom}px`;
  void newSlot.offsetWidth;
  newSlot.classList.remove(DOCK_FX_OUT_CLASS);
  newSlot.style.width = `${widthTo}px`;
  setTimeout(() => {
    newSlot.classList.remove(DOCK_FX_CLASS);
    newSlot.style.width = "";
  }, DOCK_FX_MS + 40);
}

/** Mounts the dock's voting segment for whatever the footer card votes on, if anything. */
export function mountVotingSegment(): void {
  const target = currentVoteTarget;
  if (!target) return;
  const inner = document.querySelector(`.${DOCK_CLASS}__inner`);
  if (!inner) return;
  if (inner.querySelector(`.${DOCK_CLASS}__voting`)) return;

  const segment = document.createElement("div");
  segment.className = `${DOCK_CLASS}__voting`;
  const divider = document.createElement("span");
  divider.className = `${DOCK_CLASS}__divider`;
  segment.appendChild(divider);
  segment.appendChild(buildVoteButton(target, 1));
  segment.appendChild(buildVoteButton(target, -1));
  segment.appendChild(createReportButton(target));
  inner.appendChild(segment);
  animateDockEnter(segment);

  const card = document.querySelector<HTMLElement>(`.${FOOTER_CLASS}__unison-card`);
  if (card) {
    unisonDockObserver = new IntersectionObserver(
      entries => {
        for (const entry of entries) {
          setVotingSegmentHidden(entry.isIntersecting);
        }
      },
      { threshold: 0.4 }
    );
    unisonDockObserver.observe(card);
  }
}

function unmountVotingSegment(): void {
  if (unisonDockObserver) {
    unisonDockObserver.disconnect();
    unisonDockObserver = null;
  }
  document.querySelector(`.${DOCK_CLASS}__voting`)?.remove();
}

export function unmountDock(): void {
  dockControlsSwapFinalize?.();
  unmountVotingSegment();
  hidePlayerBarOnDockLeave();
  const dock = document.getElementsByClassName(DOCK_CLASS)[0];
  if (dock) dock.remove();
  document.querySelector("#side-panel")?.classList.remove(DOCK_HOST_CLASS);
}

export function updateDockPosition(position: string): void {
  const dock = document.getElementsByClassName(DOCK_CLASS)[0] as HTMLElement | undefined;
  if (dock) dock.dataset.position = position;
}

function createSubmitterBlock(
  submitter: NonNullable<UnisonData["submitter"]>,
  marks: UnisonData["marks"],
  editors: UnisonData["editors"]
): HTMLElement {
  const authorBlock = document.createElement("div");
  authorBlock.className = `${FOOTER_CLASS}__unison-author`;

  const authorRow = document.createElement("div");
  authorRow.className = `${FOOTER_CLASS}__unison-author-row`;

  const handleEl = document.createElement("strong");
  handleEl.className = `${FOOTER_CLASS}__author-name`;
  handleEl.textContent = submitter.displayName ?? generatePetName(submitter.keyId);

  const profileLink = document.createElement("a");
  profileLink.className = `${FOOTER_CLASS}__unison-profile`;
  profileLink.href = profileUrl(submitter.displayName, submitter.keyId);
  profileLink.target = "_blank";
  profileLink.rel = "noopener";
  profileLink.addEventListener("click", event => event.stopPropagation());

  appendInlineProfile(authorRow, handleEl, submitter, profileLink);
  authorBlock.appendChild(authorRow);

  const seals = sealMarks(marks);
  if (seals.length) {
    for (const mark of seals) authorBlock.appendChild(buildSeal(mark));
  } else {
    const subLabel = document.createElement("div");
    subLabel.className = `${FOOTER_CLASS}__unison-author-label`;
    subLabel.textContent = t("unison_submitted_this");
    authorBlock.appendChild(subLabel);
  }
  const slot: EditorCreditSlot = { block: authorBlock, credit: null, shown: "[]" };
  showEditorCredit(slot, editors);
  unisonControlsRegistry.editorCredits.push(slot);
  return authorBlock;
}

interface EditorCreditSlot {
  block: HTMLElement;
  credit: HTMLElement | null;
  shown: string;
}

function showEditorCredit(slot: EditorCreditSlot, editors: UnisonData["editors"]): void {
  const shown = JSON.stringify(editors ?? []);
  if (shown === slot.shown) return;
  if (slot.credit) closeEditorCredit();
  const credit = editors?.length ? createEditorCredit(editors) : null;
  if (slot.credit && credit) slot.credit.replaceWith(credit);
  else if (credit) slot.block.appendChild(credit);
  else slot.credit?.remove();
  slot.credit = credit;
  slot.shown = shown;
}

function createScoreLine(): { scoreLine: HTMLElement; scoreLineRefs: ScoreLineRefs } {
  const scoreLine = document.createElement("div");
  scoreLine.className = `${FOOTER_CLASS}__unison-score-line`;
  const scoreNum = document.createElement("strong");
  const scoreLabel = document.createElement("span");
  const scoreSeparator = document.createElement("span");
  scoreSeparator.textContent = " · ";
  const voteNum = document.createElement("strong");
  const voteLabel = document.createElement("span");
  scoreLine.appendChild(scoreNum);
  scoreLine.appendChild(scoreLabel);
  scoreLine.appendChild(scoreSeparator);
  scoreLine.appendChild(voteNum);
  scoreLine.appendChild(voteLabel);
  return { scoreLine, scoreLineRefs: { scoreNum, scoreLabel, voteNum, voteLabel } };
}

function createReportButton(target: VoteTarget): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `${FOOTER_CLASS}__vote`;
  const label = t("unison_report");
  button.setAttribute("aria-label", label);
  button.title = label;
  button.addEventListener("click", e => {
    e.stopPropagation();
    target.report();
  });

  appendIconTo(button, voteIcons.report);
  return button;
}

interface ScoreLineRefs {
  scoreNum: HTMLElement;
  scoreLabel: HTMLElement;
  voteNum: HTMLElement;
  voteLabel: HTMLElement;
}

function formatScoreNumber(score: number): string {
  return Number.isInteger(score) ? score.toString() : score.toFixed(2);
}

function setScoreLine(refs: ScoreLineRefs, score: number, votes: number): void {
  refs.scoreNum.textContent = formatScoreNumber(score);
  refs.scoreLabel.textContent = ` ${t("unison_score_label")}`;
  refs.voteNum.textContent = String(votes);
  refs.voteLabel.textContent = ` ${votes === 1 ? t("unison_vote_singular") : t("unison_vote_plural")}`;
}

function shouldRenderShadersPromo(): boolean {
  return document.querySelector(SHADERS_DETECTION_SELECTOR) === null;
}

function getShadersStoreUrl(): string {
  return getBrowserVendor() === "firefox" ? SHADERS_AMO_URL : SHADERS_CWS_URL;
}

/**
 * Creates the footer elements including source link, Discord link, and add lyrics button.
 *
 * @param song - Song title
 * @param artist - Artist name
 * @param album - Album name
 * @param duration - Song duration in seconds
 */
function createFooter(
  song: string,
  artist: string,
  album: string,
  duration: number,
  videoId?: string,
  showRequestButton = false
): void {
  try {
    const footer = document.getElementsByClassName(FOOTER_CLASS)[0] as HTMLElement;
    footer.replaceChildren();

    const footerContainer = document.createElement("div");
    footerContainer.className = `${FOOTER_CLASS}__container`;

    const footerImage = document.createElement("img");
    footerImage.src = HOMEPAGE_ICON_URL;
    footerImage.alt = "Better Lyrics Logo";
    footerImage.width = 20;
    footerImage.height = 20;

    footerContainer.appendChild(footerImage);
    footerContainer.appendChild(document.createTextNode(t("lyrics_source")));

    const footerLink = document.createElement("a");
    footerLink.target = "_blank";
    footerLink.id = "betterLyricsFooterLink";

    footerContainer.appendChild(footerLink);

    const discordImage = document.createElement("img");
    discordImage.src = DISCORD_LOGO_SRC;
    discordImage.alt = "Better Lyrics Discord";
    discordImage.width = 20;
    discordImage.height = 20;

    const discordLink = document.createElement("a");
    discordLink.className = `${FOOTER_CLASS}__discord`;
    discordLink.href = DISCORD_INVITE_URL;
    discordLink.target = "_blank";

    discordLink.appendChild(discordImage);

    footerLink.target = "_blank";

    const geniusContainer = createActionButton({
      text: t("lyrics_searchOnGenius"),
      href: getGeniusLink(song, artist),
      logoSrc: GENIUS_LOGO_SRC,
      logoAlt: "Genius",
    });

    footer.appendChild(footerContainer);
    footer.appendChild(geniusContainer);
    if (videoId) {
      footer.appendChild(
        createActionButton({
          text: t("lyrics_submitToUnison"),
          href: buildUnisonSubmitUrl(song, artist, album, duration, videoId).toString(),
        })
      );
    }
    if (videoId && showRequestButton) {
      footer.appendChild(createRequestSyncedButton({ videoId, song, artist }));
    }
    chrome.storage.sync.get({ isShadersPromoEnabled: true }, settings => {
      if (!discordLink.isConnected) return;
      if (!settings.isShadersPromoEnabled) return;
      if (!shouldRenderShadersPromo()) return;

      const shadersButton = document.createElement("a");
      shadersButton.className = `${FOOTER_CLASS}__container ${FOOTER_CLASS}__shaders`;
      shadersButton.href = getShadersStoreUrl();
      shadersButton.target = "_blank";
      shadersButton.rel = "noreferrer noopener";

      const shadersImage = document.createElement("img");
      shadersImage.src = chrome.runtime.getURL("images/icons/shaders.png");
      shadersImage.alt = "Better Lyrics Shaders";
      shadersImage.width = 20;
      shadersImage.height = 20;
      shadersButton.appendChild(shadersImage);

      const shadersLabel = document.createElement("span");
      shadersLabel.textContent = t("lyrics_getShaders");
      shadersButton.appendChild(shadersLabel);

      footer.insertBefore(shadersButton, discordLink);
      observeShimmerVisibility(shadersButton);
    });
    footer.appendChild(discordLink);

    footer.removeAttribute("is-empty");
  } catch (_err) {
    logCore(FOOTER_NOT_VISIBLE_LOG);
  }
}

let loaderStateTimeout: number | undefined;

type LoaderState = "full-loader" | "small-loader" | "showing-message" | "exiting" | "exiting-message" | "hidden";

function setLoaderState(state: LoaderState, text?: string): void {
  const loader = document.getElementById(LYRICS_LOADER_ID);
  if (!loader) return;

  loader.setAttribute("state", state);
  if (text !== undefined) {
    loader.style.setProperty("--blyrics-loader-text", `"${text}"`);
  }
}

/**
 * Renders and displays the loading spinner for lyrics fetching.
 */
export function renderLoader(small = false): void {
  if (isAdPlaying()) {
    return;
  }
  closeSourceMenu();
  closeEditorCredit();
  setDockSuppression("loading", true);
  if (!small) {
    cleanup();
  }

  try {
    const tabRenderer = document.querySelector(TAB_RENDERER_SELECTOR) as HTMLElement;
    let loaderWrapper = document.getElementById(LYRICS_LOADER_ID);
    if (!loaderWrapper) {
      loaderWrapper = document.createElement("div");
      loaderWrapper.id = LYRICS_LOADER_ID;
      tabRenderer.prepend(loaderWrapper);
    }

    clearTimeout(loaderStateTimeout);
    clearTimeout(AppState.loaderAnimationEndTimeout);

    // Reset state before applying new one to trigger animations correctly
    if (loaderWrapper.getAttribute("state") === "hidden" || loaderWrapper.hidden) {
      loaderWrapper.setAttribute("state", "hidden");
      reflow(loaderWrapper);
    }

    loaderWrapper.hidden = false;

    if (small) {
      setLoaderState("small-loader", t("lyrics_stillSearching"));
    } else {
      setLoaderState("full-loader", t("lyrics_searching"));
    }
  } catch (err) {
    logCore(err);
  }
}

/**
 * Removes the loading spinner with animation and cleanup.
 */
export function flushLoader(showNoSyncAvailable = false): void {
  try {
    setDockSuppression("loading", false);
    const loaderWrapper = document.getElementById(LYRICS_LOADER_ID);
    if (!loaderWrapper) return;

    clearTimeout(loaderStateTimeout);
    clearTimeout(AppState.loaderAnimationEndTimeout);

    const performExit = (fromMessage = false) => {
      setLoaderState(fromMessage ? "exiting-message" : "exiting");

      const duration = toMs(
        window.getComputedStyle(loaderWrapper).getPropertyValue("--blyrics-loader-transition-duration")
      );
      AppState.loaderAnimationEndTimeout = window.setTimeout(() => {
        setLoaderState("hidden");
        loaderWrapper.hidden = true;
        logCore(LOADER_TRANSITION_ENDED);
      }, duration * 2); // Make longer than css duration
    };

    if (showNoSyncAvailable) {
      setLoaderState("showing-message", t("lyrics_noSyncedLyrics"));

      loaderStateTimeout = window.setTimeout(() => {
        performExit(true);
      }, 3000);
    } else {
      // Lyrics were found, flush immediately to allow lyrics to animate in
      // simultaneously with the loader animating out
      performExit(loaderWrapper.getAttribute("state") === "showing-message");
    }
  } catch (err) {
    logCore(err);
  }
}

/**
 * Checks if the loader is currently active or animating.
 *
 * @returns True if loader is active
 */
export function isLoaderActive(): boolean {
  try {
    const loaderWrapper = document.getElementById(LYRICS_LOADER_ID);
    if (loaderWrapper) {
      const state = loaderWrapper.getAttribute("state");
      return state !== "hidden" && state !== null;
    }
  } catch (err) {
    logCore(err);
  }
  return false;
}

/**
 * Checks if an advertisement is currently playing.
 *
 * @returns True if an ad is playing
 */
export function isAdPlaying(): boolean {
  const playerBar = document.querySelector(PLAYER_BAR_SELECTOR);
  return playerBar?.hasAttribute(AD_PLAYING_ATTR) ?? false;
}

/**
 * Sets up a MutationObserver to watch for advertisement state changes.
 */
export function setupAdObserver(): void {
  const playerBar = document.querySelector(PLAYER_BAR_SELECTOR);
  const tabRenderer = document.querySelector(TAB_RENDERER_SELECTOR) as HTMLElement;

  if (!playerBar || !tabRenderer) {
    setTimeout(setupAdObserver, 1000);
    return;
  }

  if (adStateObserver) {
    adStateObserver.disconnect();
  }

  let adOverlay = document.getElementById(LYRICS_AD_OVERLAY_ID);
  if (!adOverlay) {
    adOverlay = document.createElement("div");
    adOverlay.id = LYRICS_AD_OVERLAY_ID;
    tabRenderer.prepend(adOverlay);
  }

  if (isAdPlaying()) {
    showAdOverlay();
  }

  adStateObserver = new MutationObserver(() => {
    if (isAdPlaying()) {
      showAdOverlay();
    } else {
      hideAdOverlay();
    }
    syncKaraoke();
  });

  adStateObserver.observe(playerBar, { attributes: true, attributeFilter: [AD_PLAYING_ATTR] });
}

/**
 * Shows the advertisement overlay on the lyrics panel.
 */
export function showAdOverlay(): void {
  const tabRenderer = document.querySelector(TAB_RENDERER_SELECTOR) as HTMLElement;
  if (!tabRenderer) {
    return;
  }

  const loader = document.getElementById(LYRICS_LOADER_ID);
  if (loader) {
    loader.removeAttribute("active");
  }

  let adOverlay = document.getElementById(LYRICS_AD_OVERLAY_ID);
  if (!adOverlay) {
    adOverlay = document.createElement("div");
    adOverlay.id = LYRICS_AD_OVERLAY_ID;
    tabRenderer.prepend(adOverlay);
  }

  adOverlay.setAttribute("active", "");
  setDockSuppression("ad", true);
}

/**
 * Hides the advertisement overlay from the lyrics panel.
 */
export function hideAdOverlay(): void {
  const adOverlay = document.getElementById(LYRICS_AD_OVERLAY_ID);
  if (adOverlay) {
    adOverlay.removeAttribute("active");
  }
  setDockSuppression("ad", false);
}

/**
 * Clears all lyrics content from the wrapper element.
 */
function clearLyrics(): void {
  try {
    const lyricsWrapper = document.getElementById(LYRICS_WRAPPER_ID);
    if (lyricsWrapper) {
      lyricsWrapper.replaceChildren();
    }
  } catch (err) {
    logCore(err);
  }
}

let preloadedThumbnail: HTMLImageElement | null = null;
let albumArtLoadController: AbortController | null = null;
let lastLoadedThumbnail: ThumbnailElement | null = null;
let thumbnailWidth: ObserverHandle | null = null;

export function reloadAlbumArt() {
  if (lastLoadedThumbnail) {
    addThumbnail(lastLoadedThumbnail);
  }
}

export function resetThumbnailState(): void {
  albumArtLoadController?.abort();
  thumbnailWidth?.destroy();
  thumbnailWidth = null;
  lastLoadedThumbnail = null;
}

function setBackgroundImage(src: string): void {
  const layout = document.getElementById("layout");
  if (AppState.shouldInjectAlbumArt) {
    layout?.style.setProperty("--blyrics-background-img", `url('${src}')`);
  } else {
    layout?.style.removeProperty("--blyrics-background-img");
  }
}

function containerSizeFor(width: number): number {
  return Math.round(Math.max(width * window.devicePixelRatio, ARTWORK_MIN_SIZE_PX));
}

function getContainerSize(): number {
  return containerSizeFor(measureWidth(document.getElementById("thumbnail")) ?? 0);
}

function getHighResImageUrl(url: string, size = getContainerSize()): string {
  if (/w\d+-h\d+/.test(url)) return url.replace(/w\d+-h\d+/, `w${size}-h${size}`);
  return url.replace(/\/(sd|hq|mq)?default\.jpg/, "/maxresdefault.jpg");
}

function loadThumbnail(url: string): HTMLImageElement {
  const image = new Image();
  image.src = url;
  return image;
}

export function preloadHighResThumbnail(smallThumbnail: ThumbnailElement): void {
  preloadedThumbnail = loadThumbnail(getHighResImageUrl(smallThumbnail.url));
}

export function addThumbnail(smallThumbnail: ThumbnailElement): void {
  resetThumbnailState();
  lastLoadedThumbnail = smallThumbnail;

  let imgElm = document.getElementById("blyrics-img") as HTMLImageElement | undefined;
  if (!imgElm) {
    imgElm = document.createElement("img");
    imgElm.id = "blyrics-img";
    imgElm.draggable = false;
    imgElm.classList.add("style-scope", "yt-img-shadow");
    imgElm.style.position = "absolute";
    imgElm.style.inset = "0";
    document.getElementById("thumbnail")?.appendChild(imgElm);
  }

  const containerSize = getContainerSize();
  const url = getHighResImageUrl(smallThumbnail.url, containerSize);
  const ready = [imgElm, preloadedThumbnail]
    .filter(
      (image): image is HTMLImageElement =>
        !!image?.complete && image.naturalWidth > 0 && getHighResImageUrl(image.src, containerSize) === url
    )
    .sort((a, b) => b.naturalWidth - a.naturalWidth)[0];

  const show = (src: string) => {
    if (imgElm.src !== src) imgElm.src = src;
    imgElm.classList.remove(HIDDEN_CLASS);
    setBackgroundImage(src);
  };

  const commit = (src: string) => {
    show(src);
    if (getContainerSize() !== containerSize) {
      reloadAlbumArt();
      return;
    }

    thumbnailWidth = observeLayoutWidth(
      () => document.getElementById("thumbnail"),
      width => {
        if (width === null || containerSizeFor(width) === containerSize) return;
        reloadAlbumArt();
      }
    );
  };

  if (ready && (ready.src === url || ready.naturalWidth >= containerSize)) {
    commit(ready.src);
    return;
  }

  const proxy =
    preloadedThumbnail?.src === url && !preloadedThumbnail.complete ? preloadedThumbnail : loadThumbnail(url);
  if (proxy.complete && proxy.naturalWidth > 0) {
    commit(proxy.src);
    return;
  }

  show(ready && ready.naturalWidth > smallThumbnail.width ? ready.src : smallThumbnail.url);
  albumArtLoadController = new AbortController();
  proxy.addEventListener("load", () => commit(proxy.src), { once: true, signal: albumArtLoadController.signal });
}

export function showYtThumbnail(): void {
  const blyricsImg = document.getElementById("blyrics-img") as HTMLImageElement | null;
  if (blyricsImg) {
    blyricsImg.src = "";
    blyricsImg.classList.add(HIDDEN_CLASS);
  }

  const ytImg = document.querySelector("#thumbnail>#img") as HTMLImageElement | null;
  if (ytImg?.src && AppState.shouldInjectAlbumArt) {
    setBackgroundImage(ytImg.src);
  }
}

/**
 * Adds a button for users to contribute lyrics.
 *
 * @param song - Song title
 * @param artist - Artist name
 * @param album - Album name
 * @param duration - Song duration in seconds
 */
export function addNoLyricsButton(
  song: string,
  artist: string,
  album: string,
  duration: number,
  videoId?: string
): void {
  const lyricsWrapper = document.getElementById(LYRICS_WRAPPER_ID);
  if (!lyricsWrapper) return;

  // No lyrics to control: the dock has nothing to offer here.
  unmountDock();

  const buttonContainer = document.createElement("div");
  buttonContainer.className = "blyrics-no-lyrics-button-container";

  const geniusSearch = createActionButton({
    text: t("lyrics_searchOnGenius"),
    href: getGeniusLink(song, artist),
    logoSrc: GENIUS_LOGO_SRC,
    logoAlt: "Genius",
  });

  buttonContainer.appendChild(geniusSearch);

  if (videoId) {
    buttonContainer.appendChild(
      createActionButton({
        text: t("lyrics_submitToUnison"),
        href: buildUnisonSubmitUrl(song, artist, album, duration, videoId).toString(),
      })
    );
    buttonContainer.appendChild(createRequestSyncedButton({ videoId, song, artist }));
  }

  (document.getElementsByClassName(LYRICS_CLASS)[0] ?? lyricsWrapper).appendChild(buttonContainer);
}

function buildUnisonSubmitUrl(song: string, artist: string, album: string, duration: number, videoId: string): URL {
  const url = new URL(chrome.runtime.getURL("pages/unison.html"));
  url.searchParams.set("submit", "true");
  if (song) url.searchParams.set("song", song);
  if (artist) url.searchParams.set("artist", artist);
  if (album) url.searchParams.set("album", album);
  if (duration) url.searchParams.set("duration", Math.round(duration).toString());
  url.searchParams.set("videoId", videoId);
  return url;
}

/**
 * Injects required head tags including font links and image preloads.
 */
export async function injectHeadTags(): Promise<void> {
  const imgURL = HOMEPAGE_ICON_URL;

  if (!document.head.querySelector(`link[rel="preload"][href="${imgURL}"]`)) {
    const imagePreload = document.createElement("link");
    imagePreload.rel = "preload";
    imagePreload.as = "image";
    imagePreload.href = imgURL;
    document.head.appendChild(imagePreload);
  }

  for (const href of [FONT_LINK, NOTO_SANS_UNIVERSAL_LINK]) {
    if (document.head.querySelector(`link[rel="stylesheet"][href="${href}"]`)) continue;
    const fontLink = document.createElement("link");
    fontLink.href = href;
    fontLink.rel = "stylesheet";
    document.head.appendChild(fontLink);
  }

  const cssFiles = ["css/ytmusic/index.css", "css/blyrics/index.css", "css/themesong.css"];

  for (const file of cssFiles) {
    const id = `blyrics-style-${file.replace(/(\/index)?\.css$/, "")}`;
    const href = versionedStylesheetUrl(file);
    const existing = document.getElementById(id);
    if (existing) {
      if (existing instanceof HTMLLinkElement && existing.href !== href) existing.href = href;
      continue;
    }
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = href;
    link.id = id;
    document.head.appendChild(link);
  }
}

/**
 * Cleans up this elements and resets state when switching songs.
 *
 * @param keepView - Leaves the lyric view standing for lyrics about to be swapped into it.
 */
export function cleanup(keepView = false): void {
  // The side panel's view only, even though on Chromium the floating window's is in the same
  // registry: clearing it from here would go around its own renderer and leave the container it
  // built standing in the floating document. It drops the song off the publish this function ends
  // with instead.
  if (!keepView) mainView.clear();
  setFullscreenNoLyricsState(false);

  if (lyricsObserver) {
    lyricsObserver.disconnect();
    lyricsObserver = null;
  }

  AppState.lyricData = null;
  AppState.parsedLyrics = null;
  AppState.lyricDecorations = {};

  const ytMusicLyrics = (document.querySelector(NO_LYRICS_TEXT_SELECTOR) as HTMLElement)?.parentElement;
  if (ytMusicLyrics) {
    ytMusicLyrics.style.display = "";
  }

  const blyricsFooter = document.getElementsByClassName(FOOTER_CLASS)[0];

  if (blyricsFooter) {
    blyricsFooter.remove();
  }
  closeEditorCredit();
  shimmerObserver?.disconnect();
  shimmerObserver = null;

  // The dock persists across re-injections (updated in place by addFooter) so a
  // provider switch or toggle never tears it out of the DOM. It is removed only when
  // there are no lyrics (addNoLyricsButton) or the dock setting is disabled.
  unmountVotingSegment();
  clearVoteControls();
  currentVoteTarget = null;
  shownProviderEntry = null;
  AppState.currentUnisonData = null;

  // Lyrics swapped into a view that stays keep its autoscroll paused, and so need the button.
  if (!keepView) getResumeScrollElement().setAttribute("autoscroll-hidden", "true");

  const buttonContainer = document.querySelector(".blyrics-no-lyrics-button-container");
  if (buttonContainer) {
    buttonContainer.remove();
  }

  if (!keepView) clearLyrics();
  publishSecondaryViews();
}

/**
 * Injects song title and artist information used in fullscreen mode.
 *
 * @param title - Song title
 * @param artist - Artist name
 */
let fullscreenControls: FullscreenControlsHandle | null = null;
let fullscreenColumnWidth: ObserverHandle | null = null;

function setFullscreenControls(handle: FullscreenControlsHandle | null): void {
  if (fullscreenControls && fullscreenControls !== handle) fullscreenControls.destroy();
  fullscreenControls = handle;
}

export function updateFullscreenControlsSnapshot(snapshot: PlaybackSnapshot | null): void {
  fullscreenControls?.setSnapshot(snapshot);
}

function trackFullscreenColumnWidth(column: HTMLElement): void {
  fullscreenColumnWidth?.destroy();
  fullscreenColumnWidth = observeLayoutWidth(
    () => document.querySelector<HTMLElement>("#player.ytmusic-player-page"),
    width => {
      if (width === null) {
        column.style.removeProperty("width");
        return;
      }
      column.style.width = `${width}px`;
    }
  );
}

function songInfoLabel(text: string, href: string | null): Node {
  if (!href) return document.createTextNode(text);
  const link = document.createElement("a");
  link.className = "blyrics-song-link";
  link.href = href;
  link.textContent = text;
  link.addEventListener("click", event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (activateBylineLink(document, href)) event.preventDefault();
  });
  return link;
}

let lastSongInfo: { song: string; artist: string; album?: string } | null = null;
let bylineObserverDisconnect: (() => void) | null = null;

function populateArtistElement(artistElm: HTMLElement, artist: string, album?: string): void {
  const { artistRuns, albumHref } = getBylineLinks(document);
  artistElm.replaceChildren();
  if (artistRuns.length > 0) {
    for (const run of artistRuns) artistElm.appendChild(songInfoLabel(run.text, run.href));
  } else {
    artistElm.textContent = artist;
  }
  if (album) {
    const albumElm = document.createElement("span");
    albumElm.id = "blyrics-album";
    albumElm.append(" · ", songInfoLabel(album, albumHref));
    artistElm.appendChild(albumElm);
  }
}

function refreshSongInfoLinks(): void {
  const artistElm = document.getElementById("blyrics-artist");
  if (!artistElm || !lastSongInfo) return;
  if (document.getElementById("blyrics-title")?.textContent !== lastSongInfo.song) return;
  populateArtistElement(artistElm, lastSongInfo.artist, lastSongInfo.album);
}

export function injectSongAttributes(title: string, artist: string, album?: string): void {
  const mainPanel = document.getElementById("main-panel")!;
  console.assert(mainPanel != null);
  const existingColumn = document.getElementById("blyrics-fs-column");
  const existingSongInfo = document.getElementById("blyrics-song-info");
  const existingWatermark = document.getElementById("blyrics-watermark");

  existingColumn?.remove();
  existingSongInfo?.remove();
  existingWatermark?.remove();
  fullscreenColumnWidth?.destroy();
  setFullscreenControls(null);

  const titleElm = document.createElement("p");
  titleElm.id = "blyrics-title";
  titleElm.textContent = title;

  const artistElm = document.createElement("p");
  artistElm.id = "blyrics-artist";
  populateArtistElement(artistElm, artist, album);

  lastSongInfo = { song: title, artist, album };
  bylineObserverDisconnect?.();
  bylineObserverDisconnect = observeByline(document, refreshSongInfoLinks);

  const songInfoWrapper = document.createElement("div");
  songInfoWrapper.id = "blyrics-song-info";
  songInfoWrapper.appendChild(titleElm);
  songInfoWrapper.appendChild(artistElm);

  const controls = createFullscreenControls(document);
  controls.element.id = "blyrics-fs-controls";

  const row = wrapSongInfoWithActions(document, songInfoWrapper, controls.volumeElement);
  row.id = "blyrics-fs-info-row";
  row.dir = "auto";

  const column = document.createElement("div");
  column.id = "blyrics-fs-column";
  column.append(row, controls.element);
  mainPanel.appendChild(column);
  trackFullscreenColumnWidth(column);
  setFullscreenControls(controls);
}

/**
 * Generates link to search on Genius
 *
 * @param song - Song name
 * @param artist - Artist name
 */
function getGeniusLink(song: string, artist: string): string {
  const query = encodeURIComponent(`!ducky site:genius.com ${artist.trim()} ${song.trim()}`);
  return `https://duckduckgo.com/?q=${query}`;
}

let footerResize: ObserverHandle | null = null;

function observeFooterForRecalc(footer: HTMLElement): void {
  footerResize?.destroy();
  footerResize = observeResize([footer], lyricsElementAdded);
}
