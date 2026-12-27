import { UNISON_API_BASE_URL, UNISON_LYRICS_PREVIEW_DEBOUNCE_MS, UNISON_MAX_VIDEOS_PER_LYRIC } from "@constants";
import { t } from "@core/i18n";
import { languageName } from "@modules/unison/languageNames";
import { formatTimeAgo } from "@core/relativeTime";
import {
  DEFAULT_FEED_FILTERS,
  type FeedFilters,
  type LinkedVideo,
  type ReportReason,
  type SuggestedVideo,
  type SuggestedVideoMatchLevel,
  type UnisonActor,
  type UnisonConfidence,
  type UnisonFeedEntry,
  type UnisonFormat,
  type UnisonLyricsEntry,
  type UnisonSearchEntry,
  type UnisonSubmitter,
  type VoteValue,
} from "@modules/unison/types";
import {
  castVote,
  deleteLyrics,
  getFeed,
  getLyricsById,
  getLyricsByVideoId,
  getMySubmissions,
  linkVideo,
  listVideos,
  removeVote,
  reportLyrics,
  searchLyrics,
  submitLyrics,
  suggestedVideos,
  suggestVideosForSubmission,
  unlinkVideo,
} from "@modules/unison/unisonApi";
import { UnisonErrorCode } from "@modules/unison/errorCodes";
import { createAvatar } from "@modules/unison/avatar";
import { appendInlineProfile, profileUrl } from "@modules/unison/gamificationRender";
import { generatePetName, getDisplayName, getIdentity } from "@/core/keyIdentity";
import { warnUnison } from "@core/logger";
import { observeResize } from "@modules/ui/layout/layoutWidth";
import { bindLyricsFileDrop, LYRICS_FILE_READING_EVENT } from "@/options/unison/lyricsFile";
import { createFeedback, fillFeedback } from "@/options/unison/feedback";
import { activeSyncChip, applyFormatChip, applySyncChip, isSyncChip } from "@/options/unison/feedSyncFilter";
import { type IconKey, svgIcon } from "@/options/unison/icons";
import { bindDetectedField, type DetectedField } from "@/options/unison/detectedField";
import { bindDetectedInput } from "@/options/unison/detectedInput";
import { createLanguageDropdown } from "@/options/unison/languageDropdown";
import { matchLanguageOption } from "@/options/unison/languages";
import { readTtmlMetadata, type TtmlSongMetadata } from "@/options/unison/ttmlMetadata";
import { renderPreviewInto } from "@/options/unison/lyricsPreview";
import { detectFormat } from "@/options/unison/lyricsPreviewLines";
import { searchResultsMessage, splitSearchResultsMessage } from "@/options/unison/searchResultsLabel";
import { type ReadableLyricsField, bindReadableLyricsField } from "@/options/unison/readableLyricsField";
import { createSubmitterByline } from "@/options/unison/submitterByline";
import { readableTtml } from "@/options/unison/ttmlLayout";
import { appendMetaRow } from "@/options/unison/metaTable";
import { IS_DEV, devFixtureHint, devFixtures } from "@modules/unison/devFixtures";
import { renderRevisionBar } from "@/options/unison/revisions/revisionBar";
import { type EditorSurface, renderRevisionEditor } from "@/options/unison/revisions/revisionEditor";
import { renderRevisionsPage } from "@/options/unison/revisions/revisionList";
import { type RevisionHost, createBackButton, createButton } from "@/options/unison/revisions/revisionUi";
import { createActionMenu } from "@/ui/actionMenu";
import { createDropdown, type Dropdown } from "@/ui/dropdown";
import { element } from "@/ui/element";
import { createModal, isAnyModalOpen } from "@/ui/modal";
import { renderSortChip } from "@/ui/sortIcon";
import { initTabStrip, type TabStrip } from "@/ui/tabStrip";
import { attachScrollFade } from "@/ui/scrollFade";
import { isTextEntry } from "@/ui/textEntry";
import { linkListParts } from "@/ui/linkList";
import { createSyncIcon, createSyncTag } from "@/ui/syncTag";
import { syncTypeForLyric } from "@modules/unison/syncType";
import { initTooltips } from "@/ui/tooltip";
import { attachEditor, highlightInto } from "@braccato/highlight";

// -- Icons --------------------------

const CONFIDENCE_ICON_KEY = {
  low: "confidenceUnverified",
  medium: "confidenceTrusted",
  high: "confidenceTopRated",
} as const satisfies Record<"low" | "medium" | "high", IconKey>;

// -- DOM References --------------------------

let searchInput: HTMLInputElement;
let viewSearch: HTMLElement;
let viewDetail: HTMLElement;
let viewSubmit: HTMLElement;
let viewRevisions: HTMLElement;
let revisionsRoot: HTMLElement;
let resultsGrid: HTMLElement;
let noResults: HTMLElement;
let feedContainer: HTMLElement;
let feedMoreBtn: HTMLElement;
let filterBar: HTMLElement;
let filterLanguage: Dropdown;
let detailMeta: HTMLElement;
let detailFrame: HTMLElement;
let detailPreviewHead: HTMLElement;
let detailPreview: HTMLElement;
let detailLyricsHead: HTMLElement;
let detailLyrics: HTMLElement;
let revisionSlot: HTMLElement;
let savebarSlot: HTMLElement;
let submitBtn: HTMLButtonElement;
let submitFeedback: HTMLElement;
let previewContent: HTMLElement;
let previewHead: HTMLElement;
let lyricsTextarea: HTMLTextAreaElement;
let submitLanguageDropdown: Dropdown;
let submitFormatDropdown: Dropdown;
let submitLanguageField: DetectedField;
let submitFormatField: DetectedField;
let submitMetadataFields: Record<keyof TtmlSongMetadata, DetectedField>;
let lyricsField: ReadableLyricsField;
let composerLink: HTMLAnchorElement;

// -- Feed State --------------------------

type FeedTabName = "recent" | "mine";

interface FeedTabCache {
  fragment: DocumentFragment;
  cursor: number | undefined;
  hasMore: boolean;
  loaded: boolean;
  loading: boolean;
  scrollY: number;
  filters: FeedFilters;
  requestId: number;
}

function createEmptyFeedTabCache(filters: FeedFilters = { ...DEFAULT_FEED_FILTERS }): FeedTabCache {
  return {
    fragment: document.createDocumentFragment(),
    cursor: undefined,
    hasMore: true,
    loaded: false,
    loading: false,
    scrollY: 0,
    filters,
    requestId: 0,
  };
}

const feedTabCache: Record<FeedTabName, FeedTabCache> = {
  recent: createEmptyFeedTabCache(),
  mine: createEmptyFeedTabCache(),
};

let activeFeedTab: FeedTabName = "recent";
let feedSentinelObserver: IntersectionObserver | undefined;
interface VideoIdTokenInput {
  getIds(): string[];
  add(videoId: string, options?: { suggested?: boolean }): void;
  hasInvalid(): boolean;
  focus(): void;
  removeSuggested(): void;
}

let additionalVideosInput: VideoIdTokenInput | null = null;
let activeView = new AbortController();

// -- Dev Stub --------------------------

const DEV_STUB_BASE = {
  id: -1,
  videoId: "dQw4w9WgXcQ",
  song: "[DEV] Test Submission",
  artist: "Stub Artist",
  album: "Stub Album",
  format: "lrc" as const,
  language: "en",
  syncType: "linesync" as const,
  score: 5,
  effectiveScore: 5,
  voteCount: 12,
  confidence: "high" as const,
  submitter: {
    keyId: "cea10b57de8e060ed1a180a00c2bc717a2ab4f231d88fd33ffa6a50a04f23b6e",
    reputation: 1.6,
    displayName: "DevCuratorStub",
  },
  fulfilled: {
    demand: 42,
    requestCount: 7,
    fulfilledAt: 1718755200,
  },
  userVote: null,
};

const DEV_STUB_SUBMISSION: UnisonFeedEntry = {
  ...DEV_STUB_BASE,
  duration: 240,
  createdAt: Math.floor(Date.now() / 1000) - 3600,
};

const DEV_STUB_LYRICS_ENTRY: UnisonLyricsEntry = {
  ...DEV_STUB_BASE,
  lyrics:
    "[00:00.00]This is a dev stub for testing\n[00:05.00]Click the delete button below\n[00:10.00]Confirm to send DELETE /lyrics/-1\n[00:15.00]Server returns 404 (treated as success)\n[00:20.00]You'll be sent back to My Submissions",
};

function createDevFixtureHint(): HTMLElement {
  return createFeedback({ kind: "neutral", icon: "info", title: "Dev fixture", hint: devFixtureHint() });
}

// -- Router --------------------------

type View = "search" | "detail" | "submit" | "revisions";

function claimView(): AbortSignal {
  activeView.abort();
  activeView = new AbortController();
  return activeView.signal;
}

function showView(view: View): void {
  if (view !== "search") saveActiveTabContent();
  viewSearch.hidden = view !== "search";
  viewDetail.hidden = view !== "detail";
  viewSubmit.hidden = view !== "submit";
  viewRevisions.hidden = view !== "revisions";
  if (view !== "submit") flushLyricsChecks();
  const submitNav = document.getElementById("unison-submit-nav-btn");
  if (view === "submit") submitNav?.setAttribute("aria-current", "page");
  else submitNav?.removeAttribute("aria-current");
}

function pageHref(params: Record<string, string>): string {
  const query = new URLSearchParams(params).toString();
  const path = window.location.origin + window.location.pathname;
  return query ? `${path}?${query}` : path;
}

function navigateTo(params: Record<string, string>, options: { replace?: boolean } = {}): void {
  const href = pageHref(params);
  if (options.replace) {
    window.history.replaceState(window.history.state, "", href);
  } else {
    window.history.pushState({ inApp: true }, "", href);
  }
  routeFromParams();
}

function routeFromParams(): void {
  const params = new URLSearchParams(window.location.search);
  const view = claimView();

  if (params.get("submit") === "true") {
    showView("submit");
    prefillSubmitForm(params);
    return;
  }

  const lyricsId = params.get("id");
  if (lyricsId) {
    const id = Number(lyricsId);
    if (params.get("revisions") === "1") {
      showView("revisions");
      const rev = params.get("rev");
      void loadRevisions(id, rev ? Number(rev) : null, view);
      return;
    }
    showView("detail");
    if (params.get("edit") === "1") {
      void loadEditor(id, view);
      return;
    }
    void loadDetailById(id, view);
    return;
  }

  const videoId = params.get("v");
  if (videoId) {
    showView("detail");
    void loadDetailByVideoId(videoId, view);
    return;
  }

  const query = params.get("q");
  if (query) {
    searchInput.value = query;
    showView("search");
    showSearchResults();
    void performSearch(query, view);
    return;
  }

  showView("search");
  searchInput.value = "";

  const requestedTab: FeedTabName = params.get("tab") === "mine" ? "mine" : "recent";
  if (!feedContainer.hidden && requestedTab !== activeFeedTab) {
    switchTab(requestedTab);
  } else {
    activeFeedTab = requestedTab;
    showFeed();
  }
}

// -- Init --------------------------

export function initUnisonPage(): void {
  searchInput = document.getElementById("unison-search") as HTMLInputElement;
  viewSearch = document.getElementById("unison-view-search") as HTMLElement;
  viewDetail = document.getElementById("unison-view-detail") as HTMLElement;
  viewSubmit = document.getElementById("unison-view-submit") as HTMLElement;
  viewRevisions = document.getElementById("unison-view-revisions") as HTMLElement;
  revisionsRoot = document.getElementById("unison-revisions-root") as HTMLElement;
  resultsGrid = document.getElementById("unison-results-grid") as HTMLElement;
  noResults = document.getElementById("unison-no-results") as HTMLElement;
  feedContainer = document.getElementById("unison-feed") as HTMLElement;
  feedMoreBtn = document.getElementById("unison-feed-more") as HTMLElement;
  filterBar = document.getElementById("unison-filters") as HTMLElement;
  detailMeta = document.getElementById("unison-detail-meta") as HTMLElement;
  detailFrame = viewDetail.querySelector(".unison-rev-detail-main") as HTMLElement;
  detailPreviewHead = document.getElementById("unison-detail-preview-head") as HTMLElement;
  detailPreview = document.getElementById("unison-detail-preview") as HTMLElement;
  detailLyricsHead = document.getElementById("unison-detail-lyrics-head") as HTMLElement;
  detailLyrics = document.getElementById("unison-detail-lyrics") as HTMLElement;
  revisionSlot = document.getElementById("unison-revision-slot") as HTMLElement;
  savebarSlot = document.getElementById("unison-revision-savebar-slot") as HTMLElement;
  submitBtn = document.getElementById("unison-submit-btn") as HTMLButtonElement;
  submitFeedback = document.getElementById("unison-submit-feedback") as HTMLElement;
  previewContent = document.getElementById("unison-preview-content") as HTMLElement;
  previewHead = document.getElementById("unison-preview-head") as HTMLElement;
  lyricsTextarea = document.getElementById("unison-field-lyrics") as HTMLTextAreaElement;
  composerLink = document.getElementById("unison-composer-link") as HTMLAnchorElement;

  setupFeedTabs();
  setupFilterBar();
  setupFilterShortcuts();
  setupSearch();
  setupFeedMore();
  setupSubmitForm();
  setupNavButtons();
  initTooltips(document.querySelector(".unison-page") as HTMLElement);
  attachScrollFade(detailPreview, detailPreview, { pane: true });
  loadIdentity();
  routeFromParams();

  window.addEventListener("popstate", routeFromParams);
}

// -- Identity --------------------------

async function loadIdentity(): Promise<void> {
  try {
    const name = await getDisplayName();
    const identity = document.getElementById("unison-identity");
    if (identity) identity.textContent = `${t("unison_interactingAs")} ${name}`;
  } catch (err) {
    warnUnison("Failed to load identity:", err);
  }
}

// -- Feed / Search Visibility --------------------------

function showFeed(): void {
  resultsMeta.hidden = true;
  feedContainer.hidden = false;
  filterBar.hidden = false;
  resultsGrid.hidden = true;
  resultsGrid.replaceChildren();
  noResults.hidden = true;
  updateTabActiveState();
  applyActiveTabContent();
}

function showSearchResults(): void {
  saveActiveTabContent();
  feedContainer.hidden = true;
  feedContainer.replaceChildren();
  feedMoreBtn.hidden = true;
  filterBar.hidden = true;
  resultsGrid.hidden = false;
  noResults.hidden = true;
  resultsMeta.hidden = true;
  updateTabActiveState();
}

function saveActiveTabContent(): void {
  if (feedContainer.hidden) return;
  const cache = feedTabCache[activeFeedTab];
  cache.scrollY = window.scrollY;
  while (feedContainer.firstChild) {
    cache.fragment.appendChild(feedContainer.firstChild);
  }
}

function applyActiveTabContent(): void {
  const cache = feedTabCache[activeFeedTab];
  feedContainer.replaceChildren(cache.fragment);
  renderFilterBarFromActiveTab();
  updateSentinel();
  if (!cache.loaded) {
    void loadActiveTabPage();
  } else {
    window.scrollTo({ top: cache.scrollY });
  }
}

// -- Filter Bar --------------------------

function setupFilterBar(): void {
  filterBar.querySelectorAll<HTMLLabelElement>(".unison-filter-chip--sort").forEach(chip => {
    chip.addEventListener("click", e => {
      if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
      const input = chip.querySelector<HTMLInputElement>('input[type="radio"]');
      if (!input) return;
      const cache = feedTabCache[activeFeedTab];
      let animateDirChange = false;
      if (cache.filters.sort !== input.value) {
        cache.filters.sort = input.value as FeedFilters["sort"];
        cache.filters.sortDir = "desc";
      } else if (cache.filters.sortDir === "desc") {
        cache.filters.sortDir = "asc";
        animateDirChange = true;
      } else {
        cache.filters.sort = "default";
        cache.filters.sortDir = "desc";
      }
      renderFilterBarFromActiveTab(animateDirChange);
      onFilterChange();
    });
  });

  for (const chip of filterBar.querySelectorAll<HTMLLabelElement>(
    '.unison-filter-chip:has(input[name="unison-filter-sync"])'
  )) {
    chip.addEventListener("click", e => {
      if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
      const value = chip.querySelector<HTMLInputElement>('input[type="radio"]')?.value;
      if (!isSyncChip(value)) return;
      const cache = feedTabCache[activeFeedTab];
      const next = activeSyncChip(cache.filters) === value && value !== "all" ? "all" : value;
      cache.filters = applySyncChip(cache.filters, next);
      renderFilterBarFromActiveTab();
      onFilterChange();
    });
  }
  for (const chip of filterBar.querySelectorAll<HTMLElement>("[data-sync-chip]")) {
    const type = chip.dataset.syncChip;
    const icon = isSyncChip(type) && type !== "all" ? createSyncIcon(type) : null;
    if (icon) chip.querySelector(".unison-filter-chip__sync-icon")?.appendChild(icon);
  }

  const radioGroups: ReadonlyArray<readonly [string, keyof FeedFilters]> = [
    ["unison-filter-tier", "tier"],
    ["unison-filter-format", "format"],
  ];
  for (const [name, key] of radioGroups) {
    filterBar.querySelectorAll<HTMLLabelElement>(`.unison-filter-chip:has(input[name="${name}"])`).forEach(chip => {
      chip.addEventListener("click", e => {
        if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
        const input = chip.querySelector<HTMLInputElement>('input[type="radio"]');
        if (!input) return;
        const cache = feedTabCache[activeFeedTab];
        const current = cache.filters[key] as string;
        const next = current === input.value && input.value !== "all" ? "all" : input.value;
        if (key === "format") {
          cache.filters = applyFormatChip(cache.filters, next as FeedFilters["format"]);
        } else {
          (cache.filters[key] as string) = next;
        }
        renderFilterBarFromActiveTab();
        onFilterChange();
      });
    });
  }

  for (const chip of filterBar.querySelectorAll<HTMLLabelElement>('.unison-filter-chip:has(input[type="radio"])')) {
    chip.addEventListener("keydown", e => {
      if (e.key !== " " && e.key !== "Enter") return;
      e.preventDefault();
      chip.click();
    });
  }

  filterLanguage = createLanguageDropdown({
    label: t("unison_language"),
    leading: { value: "all", label: t("unison_languageAll") },
    value: feedTabCache[activeFeedTab].filters.language,
    variant: "chip",
    onChange: value => {
      feedTabCache[activeFeedTab].filters.language = value;
      onFilterChange();
    },
  });
  document.getElementById("unison-filter-language-mount")?.appendChild(filterLanguage.root);
}

function detectTtmlLanguage(text: string): string | null {
  const match = text.match(/<tt\b[^>]*\bxml:lang\s*=\s*["']([^"']+)["']/i);
  return match ? match[1] : null;
}

function detectLanguageOption(text: string): string | null {
  const lang = detectTtmlLanguage(text);
  return lang ? matchLanguageOption(lang) : null;
}

function clearFeedTabCache(cache: FeedTabCache): void {
  cache.requestId++;
  cache.loading = false;
  cache.cursor = undefined;
  cache.hasMore = true;
  cache.loaded = false;
  cache.scrollY = 0;
  cache.fragment.replaceChildren();
}

function onFilterChange(): void {
  clearFeedTabCache(feedTabCache[activeFeedTab]);
  if (!feedContainer.hidden) feedContainer.replaceChildren();
  void loadActiveTabPage();
}

function renderFilterBarFromActiveTab(animateSort = false): void {
  const filters = feedTabCache[activeFeedTab].filters;

  for (const chip of filterBar.querySelectorAll<HTMLLabelElement>(".unison-filter-chip--sort")) {
    const input = chip.querySelector<HTMLInputElement>('input[type="radio"]');
    if (!input) continue;
    const selected = filters.sort !== "default" && input.value === filters.sort;
    input.checked = selected;
    renderSortChip(chip, { selected, direction: filters.sortDir, animate: animateSort, ascendingClears: true });
  }

  setFilterRadio("unison-filter-sync", activeSyncChip(filters));
  setFilterRadio("unison-filter-tier", filters.tier);
  setFilterRadio("unison-filter-format", filters.format);

  filterLanguage.setValue(filters.language);
}

function setFilterRadio(name: string, value: string): void {
  filterBar.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`).forEach(input => {
    input.checked = input.value === value;
  });
}

function setupFilterShortcuts(): void {
  const shortcutMap = new Map<string, HTMLLabelElement>();
  for (const chip of filterBar.querySelectorAll<HTMLLabelElement>(".unison-filter-chip")) {
    const kbd = chip.querySelector("kbd");
    if (!kbd?.textContent) continue;
    const key = kbd.textContent.trim().toUpperCase();
    shortcutMap.set(key, chip);
    const name = Array.from(chip.querySelectorAll("span"), span => span.textContent?.trim()).find(Boolean);
    if (name) chip.dataset.tooltip = `${name} · ${key}`;
  }

  document.addEventListener("keydown", e => {
    if (isInputFocused()) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (viewSearch.hidden || filterBar.hidden) return;
    const chip = shortcutMap.get(e.key.toUpperCase());
    if (!chip) return;
    e.preventDefault();
    chip.click();
  });
}

function updateSentinel(): void {
  const cache = feedTabCache[activeFeedTab];
  feedMoreBtn.hidden = !cache.hasMore || !cache.loaded;
  if (feedMoreBtn.hidden || cache.loading) return;
  requestAnimationFrame(() => {
    const current = feedTabCache[activeFeedTab];
    if (feedMoreBtn.hidden || current.loading || !current.hasMore) return;
    const rect = feedMoreBtn.getBoundingClientRect();
    if (rect.top < window.innerHeight + 200) {
      void loadActiveTabPage();
    }
  });
}

// -- Feed Tabs --------------------------

let feedTabs: TabStrip | undefined;
let resultsMeta: HTMLElement;

function createFeedTab(name: FeedTabName, label: string): HTMLButtonElement {
  const tab = element("button", "ui-tabs__tab", label);
  tab.type = "button";
  tab.dataset.tab = name;
  tab.id = `unison-feed-tab-${name}`;
  tab.setAttribute("aria-controls", "unison-feed");
  return tab;
}

function setupFeedTabs(): void {
  const tabsRow = element("div", "unison-feed-tabs");

  const strip = element("div", "ui-tabs");
  strip.setAttribute("aria-label", t("unison_feedTabsLabel"));
  const bar = element("span", "ui-tabs__bar");
  bar.setAttribute("aria-hidden", "true");
  const tabRecent = createFeedTab("recent", t("unison_tabFeed"));
  tabRecent.setAttribute("aria-selected", String(activeFeedTab === "recent"));
  const tabMine = createFeedTab("mine", t("unison_tabMySubmissions"));
  tabMine.setAttribute("aria-selected", String(activeFeedTab === "mine"));
  strip.append(bar, tabRecent, tabMine);

  resultsMeta = element("span", "unison-results-meta");
  resultsMeta.hidden = true;

  tabsRow.append(strip, resultsMeta);
  const anchor = filterBar ?? feedContainer;
  anchor.parentElement?.insertBefore(tabsRow, anchor);
  feedContainer.setAttribute("role", "tabpanel");
  feedContainer.setAttribute("aria-labelledby", `unison-feed-tab-${activeFeedTab}`);
  feedTabs = initTabStrip(strip, {
    variant: "underline",
    onChange: tab => onTabClick(tab.dataset.tab === "mine" ? "mine" : "recent"),
    onReselect: tab => onTabClick(tab.dataset.tab === "mine" ? "mine" : "recent"),
  });
}

function onTabClick(next: FeedTabName): void {
  if (resultsGrid.hidden) switchTab(next);
  else navigateTo(next === "mine" ? { tab: "mine" } : {});
}

function switchTab(next: FeedTabName): void {
  if (next === activeFeedTab) return;
  saveActiveTabContent();
  activeFeedTab = next;
  const url = new URL(window.location.href);
  if (next === "mine") url.searchParams.set("tab", "mine");
  else url.searchParams.delete("tab");
  window.history.replaceState(window.history.state, "", url.toString());
  updateTabActiveState();
  applyActiveTabContent();
}

function updateTabActiveState(): void {
  const tab = feedTabs?.tabs.find(candidate => candidate.dataset.tab === activeFeedTab);
  if (feedTabs && tab) feedTabs.select(tab, { notify: false });
  feedContainer?.setAttribute("aria-labelledby", `unison-feed-tab-${activeFeedTab}`);
}

// -- Feed --------------------------

function isDefaultFilters(filters: FeedFilters): boolean {
  return (
    filters.sort === DEFAULT_FEED_FILTERS.sort &&
    filters.sortDir === DEFAULT_FEED_FILTERS.sortDir &&
    filters.syncType === DEFAULT_FEED_FILTERS.syncType &&
    filters.tier === DEFAULT_FEED_FILTERS.tier &&
    filters.format === DEFAULT_FEED_FILTERS.format &&
    filters.language === DEFAULT_FEED_FILTERS.language
  );
}

function createFeedEmptyState(tab: FeedTabName, filters: FeedFilters): HTMLElement {
  const wrap = element("div", "unison-empty-state");
  const title = element("p", "unison-empty-state__title");
  if (!isDefaultFilters(filters)) {
    title.textContent = t("unison_noFilterResults");
    wrap.appendChild(title);
    return wrap;
  }
  title.textContent = tab === "mine" ? t("unison_noSubmissions") : t("unison_noFeedYet");
  wrap.appendChild(title);
  if (tab === "mine") {
    const hint = element("p", "unison-empty-state__hint", t("unison_emptyMineHint"));
    const submit = createButton({ label: t("unison_submit"), icon: "submit" });
    submit.addEventListener("click", () => navigateTo({ submit: "true" }));
    wrap.append(hint, submit);
  }
  return wrap;
}

async function loadActiveTabPage(): Promise<void> {
  const tab = activeFeedTab;
  const cache = feedTabCache[tab];
  if (cache.loading || !cache.hasMore) return;
  cache.loading = true;
  const { cursor, requestId } = cache;
  try {
    const load = tab === "mine" ? getMySubmissions : getFeed;
    const result = await load(cursor, cache.filters);
    if (requestId !== cache.requestId) return;

    const target = tab === activeFeedTab && !feedContainer.hidden ? feedContainer : cache.fragment;
    let entries = result.success ? result.data.entries : [];
    if (IS_DEV && tab === "mine" && cursor === undefined) {
      entries = [DEV_STUB_SUBMISSION, ...devFixtures.feed(), ...entries];
    }

    if (entries.length) {
      target.append(...entries.map(createLyricsCard));
      cache.cursor = result.success ? result.data.nextCursor : undefined;
    } else if (cursor === undefined && result.success) {
      target.appendChild(createFeedEmptyState(tab, cache.filters));
    }
    cache.hasMore = entries.length > 0 && cache.cursor !== undefined;
    cache.loaded = true;
  } finally {
    if (requestId === cache.requestId) {
      cache.loading = false;
      if (tab === activeFeedTab) updateSentinel();
    }
  }
}

function setupFeedMore(): void {
  feedSentinelObserver = new IntersectionObserver(
    entries => {
      if (!entries.some(e => e.isIntersecting)) return;
      const cache = feedTabCache[activeFeedTab];
      if (!cache.loaded || cache.loading || !cache.hasMore) return;
      void loadActiveTabPage();
    },
    { rootMargin: "200px" }
  );
  feedSentinelObserver.observe(feedMoreBtn);
}

// -- Search --------------------------

let searchTimeout: ReturnType<typeof setTimeout> | undefined;

function triggerSearch(): void {
  clearTimeout(searchTimeout);
  const query = searchInput.value.trim();
  if (query) {
    navigateTo({ q: query });
  } else {
    navigateTo({});
  }
}

function setupSearch(): void {
  searchInput.addEventListener("input", () => {
    clearTimeout(searchTimeout);
    searchTimeout = setTimeout(triggerSearch, 400);
  });

  searchInput.addEventListener("keydown", (e: KeyboardEvent) => {
    if (e.key === "Enter") {
      clearTimeout(searchTimeout);
      triggerSearch();
    }
    if (e.key === "Escape") {
      searchInput.value = "";
      searchInput.blur();
      triggerSearch();
    }
  });

  document.addEventListener("keydown", (e: KeyboardEvent) => {
    if (e.key === "/" && !isInputFocused() && !isAnyModalOpen()) {
      e.preventDefault();
      searchInput.focus();
      searchInput.select();
    }
  });
}

function isInputFocused(): boolean {
  const active = document.activeElement;
  if (isTextEntry(active)) return true;
  return active instanceof HTMLElement && active.closest("[role=listbox]") !== null;
}

async function performSearch(query: string, view: AbortSignal): Promise<void> {
  resultsGrid.replaceChildren();
  noResults.hidden = true;

  const result = await searchLyrics(query);
  if (view.aborted) return;
  renderResultsMeta(query, result.success ? result.data.length : 0);

  if (!result.success || result.data.length === 0) {
    noResults.hidden = false;
    return;
  }

  resultsGrid.append(...result.data.map(createLyricsCard));
}

function renderResultsMeta(query: string, count: number): void {
  const { key, subs } = searchResultsMessage(count);
  const { before, query: term, after } = splitSearchResultsMessage(t(key, subs), query);
  const bold = document.createElement("b");
  bold.textContent = term;
  resultsMeta.replaceChildren(before, bold, after);
  resultsMeta.hidden = false;
}

function formatScoreNumber(score: number): string {
  return Number.isInteger(score) ? score.toString() : score.toFixed(2);
}

// -- Lyrics Card --------------------------

function createLyricsCard(entry: UnisonSearchEntry | UnisonFeedEntry): HTMLElement {
  const card = element("a", "ui-tile unison-card");

  const navParams = { id: String(entry.id) };
  card.href = pageHref(navParams);

  if ("userVote" in entry && entry.userVote === 1) {
    card.classList.add("unison-card--voted-up");
  } else if ("userVote" in entry && entry.userVote === -1) {
    card.classList.add("unison-card--voted-down");
  }

  card.addEventListener("click", e => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    navigateTo(navParams);
  });

  const header = element("div", "unison-card-header");
  header.append(element("h3", "unison-card-title", entry.song), element("p", "unison-card-artist", entry.artist));

  const badges = element("div", "unison-card-badges");
  badges.append(
    element("span", "ui-badge ui-badge--accent", t(`unison_format_${entry.format}`)),
    createSyncTag(syncTypeForLyric(entry.syncType, entry.format)),
    createConfidenceBadge(entry.confidence)
  );

  const footer = element("div", "unison-card-footer");
  const scoreGroup = element("span", "unison-card-score-group");
  const score = `${entry.effectiveScore >= 0 ? "+" : ""}${formatScoreNumber(entry.effectiveScore)}`;
  scoreGroup.append(
    element("span", "unison-card-score", score),
    element("span", "unison-card-sep", "\u00B7"),
    element("span", "unison-card-votes", `${entry.voteCount} ${t("unison_votes")}`)
  );
  footer.appendChild(scoreGroup);

  if (entry.submitter || "createdAt" in entry) {
    const meta = element("span", "unison-card-meta");
    if (entry.submitter) meta.appendChild(createSubmitterByline(entry.submitter));
    if ("createdAt" in entry) {
      if (entry.submitter) meta.appendChild(element("span", "unison-card-sep", "\u00B7"));
      meta.appendChild(element("span", "unison-card-time", formatTimeAgo(entry.createdAt * 1000, "narrow")));
    }
    footer.appendChild(meta);
  }

  card.append(header, badges, footer);
  return card;
}

// -- Detail View --------------------------

function renderDetailSkeleton(): void {
  detailMeta.replaceChildren();
  detailPreview.replaceChildren();
  detailLyrics.replaceChildren();
  revisionSlot.replaceChildren();
  savebarSlot.replaceChildren();

  const titleSkel = element("div", "ui-skeleton");
  titleSkel.style.width = "60%";
  titleSkel.style.height = "1.25rem";

  const artistSkel = element("div", "ui-skeleton");
  artistSkel.style.width = "40%";
  artistSkel.style.height = "0.875rem";

  const metaSkel = element("div", "ui-skeleton");
  metaSkel.style.width = "100%";
  metaSkel.style.height = "6rem";

  detailMeta.appendChild(titleSkel);
  detailMeta.appendChild(artistSkel);
  detailMeta.appendChild(metaSkel);

  renderPreviewInto(detailPreview, "", false, detailPreviewHead);
  const previewSkel = element("div", "ui-skeleton");
  previewSkel.style.width = "100%";
  previewSkel.style.height = "50vh";
  detailPreview.appendChild(previewSkel);

  const lyricsSkel = element("div", "ui-skeleton");
  lyricsSkel.style.width = "100%";
  lyricsSkel.style.height = "50vh";
  detailLyrics.appendChild(lyricsSkel);
}

async function loadDetailById(id: number, view: AbortSignal): Promise<void> {
  renderDetailSkeleton();
  if (IS_DEV && id === DEV_STUB_LYRICS_ENTRY.id) {
    const { keyId } = await getIdentity();
    await renderDetail({ ...DEV_STUB_LYRICS_ENTRY, submitter: { ...DEV_STUB_BASE.submitter, keyId } }, view);
    return;
  }
  const result = await getLyricsById(id);
  if (view.aborted) return;
  if (result.success && result.data) {
    await renderDetail(result.data, view);
  }
}

async function loadDetailByVideoId(videoId: string, view: AbortSignal): Promise<void> {
  renderDetailSkeleton();
  const result = await getLyricsByVideoId(videoId);
  if (view.aborted) return;
  if (result.success && result.data) {
    await renderDetail(result.data, view);
  }
}

async function renderDetail(entry: UnisonLyricsEntry, view: AbortSignal): Promise<void> {
  const isOwn = await isOwnerOf(entry);
  if (view.aborted) return;
  detailMeta.replaceChildren();
  detailPreview.replaceChildren();
  detailLyrics.replaceChildren();
  revisionSlot.replaceChildren();
  savebarSlot.replaceChildren();

  // -- Meta sidebar
  const title = element("h2", "unison-detail-title", entry.song);

  const artist = element("p", "unison-detail-artist", entry.artist);

  const metaTable = element("table", "unison-detail-table");

  appendMetaRow(metaTable, t("unison_format"), t(`unison_format_${entry.format}`));
  appendMetaRow(metaTable, t("unison_sync"), createSyncTag(syncTypeForLyric(entry.syncType, entry.format)));
  if (entry.album) appendMetaRow(metaTable, t("unison_album"), entry.album);
  if (entry.language) appendMetaRow(metaTable, t("unison_language"), languageName(entry.language));
  if (entry.isrc) appendMetaRow(metaTable, "ISRC", entry.isrc);
  if (entry.submitter) appendMetaRow(metaTable, t("unison_uploadedBy"), createUploaderCell(entry.submitter));
  if (entry.editors?.length) appendMetaRow(metaTable, t("unison_credit_title"), createEditorsCell(entry.editors));

  const scoreRow = element("div", "unison-detail-score-row");

  const scoreText = element("span", "unison-detail-score", formatScoreNumber(entry.effectiveScore));

  const voteText = element("span", "unison-detail-votes", `${entry.voteCount} ${t("unison_votes")}`);

  scoreRow.append(scoreText, voteText, createConfidenceBadge(entry.confidence));

  const votingRow = createDetailVoting(entry.id, view, entry.userVote, isOwn);

  const ytLink = createVideoLink("unison-yt-link", entry.videoId);
  ytLink.append(svgIcon("externalLink"), t("unison_openInYTMusic"));

  const backBtn = createBackButton(t("unison_back"), () => window.history.back());

  detailMeta.append(backBtn, title, artist, metaTable, scoreRow);
  if (entry.fulfilled) detailMeta.appendChild(createFulfilledBlock(entry.submitter));
  detailMeta.appendChild(votingRow);
  if (isOwn) {
    detailMeta.appendChild(createDetailDeleteButton(entry.id));
  }
  detailMeta.appendChild(ytLink);
  if (IS_DEV && devFixtures.has(entry.id)) detailMeta.appendChild(createDevFixtureHint());
  void renderOwnerVideoTools(entry, view);
  void renderDetailRevisionBar(entry, view);

  // -- Preview column
  renderPreviewInto(detailPreview, entry.lyrics, false, detailPreviewHead);

  // -- Raw lyrics column
  const frame = element("div", "ui-frame");
  const pre = element("pre", "unison-detail-pre");
  highlightInto(pre, readableTtml(entry.lyrics).text);
  frame.appendChild(pre);
  detailLyrics.appendChild(frame);
  const fade = attachScrollFade(pre, pre, { pane: true });
  view.addEventListener("abort", fade.destroy, { once: true });
  fitToViewport(detailFrame, view);
}

const CONFIDENCE_TONE: Record<UnisonConfidence, string> = {
  low: "ui-badge--warning",
  medium: "ui-badge--info",
  high: "ui-badge--success",
};

function createConfidenceBadge(confidence: UnisonConfidence): HTMLElement {
  const badge = element("span", `ui-badge ${CONFIDENCE_TONE[confidence]} unison-badge--confidence`);

  const iconWrap = element("span", "unison-confidence-icon");
  iconWrap.appendChild(svgIcon(CONFIDENCE_ICON_KEY[confidence]));

  const label = document.createElement("span");
  label.textContent = t(`unison_confidence_${confidence}`);

  badge.append(iconWrap, label);
  return badge;
}

function createExternalLink(className: string, href: string, label?: string): HTMLAnchorElement {
  const link = element("a", className, label);
  link.href = href;
  link.target = "_blank";
  link.rel = "noreferrer noopener";
  return link;
}

function createProfileLink({ displayName, keyId }: UnisonActor): HTMLAnchorElement {
  return createExternalLink(
    "unison-uploader-link",
    profileUrl(displayName, keyId),
    displayName || generatePetName(keyId)
  );
}

const EDITOR_FACES_MAX = 5;

function createEditorsCell(editors: UnisonActor[]): HTMLElement {
  const cell = element("span", "unison-editors");

  const stack = element("span", "unison-editors__stack");
  for (const editor of editors.slice(0, EDITOR_FACES_MAX)) {
    stack.appendChild(createAvatar(editor.avatarUrl, "unison-editors__face"));
  }

  const names = element("span", "unison-editors__names");
  names.append(...linkListParts(editors.map(createProfileLink)));

  cell.append(stack, names);
  return cell;
}

function createUploaderCell(submitter: UnisonSubmitter): HTMLElement {
  const cell = element("span", "unison-uploader");

  appendInlineProfile(cell, createProfileLink(submitter), submitter);
  return cell;
}

function createFulfilledBlock(submitter?: UnisonSubmitter): HTMLElement {
  const block = element("div", "ui-callout ui-callout--success");

  const icon = svgIcon("success");
  icon.classList.add("ui-callout__icon");
  const body = element("div", "ui-callout__body");
  block.append(icon, body);

  body.appendChild(element("p", "ui-callout__title", t("unison_fulfilledBadge")));

  const name = submitter ? submitter.displayName || generatePetName(submitter.keyId) : "";
  if (name) {
    body.appendChild(element("p", "ui-callout__text", t("unison_fulfilledNote", [name])));
  }

  const boardLink = createExternalLink("unison-fulfilled-board-link", `${UNISON_API_BASE_URL}/queue`);
  boardLink.append(svgIcon("externalLink"), t("unison_fulfilledBoardLink"));
  body.appendChild(boardLink);

  return block;
}

function showVote(upBtn: HTMLButtonElement, downBtn: HTMLButtonElement, vote: "up" | "down" | null): void {
  for (const [button, direction] of [
    [upBtn, "up"],
    [downBtn, "down"],
  ] as const) {
    button.classList.toggle("ui-button--accent-tint", vote === direction);
    button.setAttribute("aria-pressed", String(vote === direction));
  }
}

function createDetailVoting(
  unisonId: number,
  view: AbortSignal,
  userVote?: 1 | -1 | null,
  isOwn: boolean = false
): HTMLElement {
  const row = element("div", "unison-detail-voting");

  const upBtn = createButton({ label: t("unison_upvote"), icon: "upvote" });
  const downBtn = createButton({ label: t("unison_downvote"), icon: "downvote" });

  let currentVote: "up" | "down" | null = userVote === 1 ? "up" : userVote === -1 ? "down" : null;
  showVote(upBtn, downBtn, currentVote);

  async function handleVote(direction: "up" | "down") {
    const vote: VoteValue = direction === "up" ? 1 : -1;
    const isToggleOff = currentVote === direction;
    if (isToggleOff) {
      const result = await removeVote(unisonId);
      if (result.success) {
        currentVote = null;
        showVote(upBtn, downBtn, null);
      }
    } else {
      const result = await castVote(unisonId, vote);
      if (result.success) {
        currentVote = direction;
        showVote(upBtn, downBtn, direction);
      }
    }
  }

  upBtn.addEventListener("click", () => handleVote("up"));
  downBtn.addEventListener("click", () => handleVote("down"));

  row.appendChild(upBtn);
  row.appendChild(downBtn);

  if (!isOwn) {
    const reportBtn = createButton({ label: t("unison_report"), icon: "report" });
    reportBtn.classList.add("unison-vote-btn--report");
    createReportMenu(unisonId, reportBtn, view);
    row.appendChild(reportBtn);
  }

  return row;
}

function createDetailDeleteButton(unisonId: number): HTMLButtonElement {
  const btn = createButton({ label: t("unison_delete"), icon: "trash" });
  btn.classList.add("ui-button--danger-tint", "unison-vote-btn--delete");

  const setIdle = () => {
    btn.replaceChildren(svgIcon("trash"), document.createTextNode(t("unison_delete")));
    btn.classList.replace("ui-button--danger", "ui-button--danger-tint");
  };

  const setConfirm = () => {
    btn.replaceChildren(svgIcon("trash"), document.createTextNode(t("unison_deleteConfirm")));
    btn.classList.replace("ui-button--danger-tint", "ui-button--danger");
  };

  const setError = (message: string) => {
    btn.replaceChildren(svgIcon("trash"), document.createTextNode(message));
    btn.classList.replace("ui-button--danger", "ui-button--danger-tint");
  };

  setIdle();

  let confirming = false;
  let revertTimer: ReturnType<typeof setTimeout> | undefined;

  const clearRevertTimer = () => {
    if (revertTimer) {
      clearTimeout(revertTimer);
      revertTimer = undefined;
    }
  };

  btn.addEventListener("click", async () => {
    if (btn.disabled) return;

    if (!confirming) {
      confirming = true;
      setConfirm();
      clearRevertTimer();
      revertTimer = setTimeout(() => {
        confirming = false;
        revertTimer = undefined;
        setIdle();
      }, 4000);
      return;
    }

    clearRevertTimer();
    btn.disabled = true;

    const result = await deleteLyrics(unisonId);

    if (result.success || result.code === UnisonErrorCode.NOT_FOUND) {
      clearFeedTabCache(feedTabCache.mine);
      navigateTo({ tab: "mine" });
      return;
    }

    confirming = false;
    btn.disabled = false;
    const message = result.code === UnisonErrorCode.NOT_OWNER ? t("unison_deleteForbidden") : t("unison_deleteFailed");
    setError(message);
    revertTimer = setTimeout(() => {
      revertTimer = undefined;
      setIdle();
    }, 3000);
  });

  return btn;
}

// -- Video linking (detail page) --------------------------

function videoLinkErrorMessage(code: string | undefined, fallback: string): string {
  switch (code) {
    case UnisonErrorCode.NOT_OWNER:
      return t("unison_deleteForbidden");
    case UnisonErrorCode.LINK_CAP_REACHED:
      return t("unison_error_linkCapReached");
    case UnisonErrorCode.DURATION_MISMATCH:
      return t("unison_error_durationMismatch");
    case UnisonErrorCode.VIDEO_UNVERIFIABLE:
      return t("unison_error_videoUnverifiable");
    case UnisonErrorCode.CANNOT_UNLINK_PRIMARY:
      return t("unison_error_cannotUnlinkPrimary");
    default:
      return fallback;
  }
}

async function isOwnerOf(entry: UnisonLyricsEntry): Promise<boolean> {
  if (!entry.submitter) return false;
  try {
    const { keyId } = await getIdentity();
    return keyId === entry.submitter.keyId;
  } catch (err) {
    warnUnison("owner check failed", err);
    return false;
  }
}

function formatDurationSeconds(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

function createVideoLink(className: string, videoId: string, label?: string): HTMLAnchorElement {
  return createExternalLink(className, `https://music.youtube.com/watch?v=${encodeURIComponent(videoId)}`, label);
}

function createCompactButton(label?: string): HTMLButtonElement {
  const button = element("button", "ui-button ui-button--compact", label);
  button.type = "button";
  return button;
}

function renderLinkedVideoList(
  lyricsId: number,
  listEl: HTMLElement,
  videos: LinkedVideo[],
  refresh: () => Promise<void>
): void {
  listEl.replaceChildren();
  if (!videos.length) {
    listEl.appendChild(element("li", "unison-video-empty", t("unison_noLinkedVideos")));
    return;
  }

  for (const video of videos) {
    const row = element("li", "unison-video-row");
    row.appendChild(createVideoLink("unison-video-id", video.videoId, video.videoId));

    if (video.isPrimary) {
      row.appendChild(element("span", "unison-video-primary", t("unison_videoPrimary")));
    } else {
      const removeBtn = createCompactButton();
      removeBtn.append(svgIcon("trash"), t("unison_removeVideo"));
      removeBtn.addEventListener("click", async () => {
        removeBtn.disabled = true;
        const result = await unlinkVideo(lyricsId, video.videoId);
        if (result.success) {
          await refresh();
          return;
        }
        removeBtn.disabled = false;
        removeBtn.replaceChildren(
          document.createTextNode(videoLinkErrorMessage(result.code, t("unison_unlinkFailed")))
        );
      });
      row.appendChild(removeBtn);
    }

    listEl.appendChild(row);
  }
}

function renderVideoListError(listEl: HTMLElement, onRetry: () => void): void {
  const row = element("li", "unison-video-empty unison-video-error");
  row.append(t("unison_videosLoadFailed"));

  const retryBtn = createCompactButton(t("marketplace_retry"));
  retryBtn.addEventListener("click", () => {
    retryBtn.disabled = true;
    onRetry();
  });
  row.appendChild(retryBtn);

  listEl.replaceChildren(row);
}

const SUGGESTED_VIDEO_PAGE_SIZE = 5;

function normalizeTitle(title: string): string {
  return title.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

function suggestionMeta({ artist, durationSeconds }: SuggestedVideo): string {
  return `${artist} · ${formatDurationSeconds(durationSeconds)}`;
}

function createVideoPreview(suggestion: SuggestedVideo): HTMLElement {
  const preview = createVideoLink("unison-link-preview", suggestion.videoId);

  const thumb = element("img", "unison-link-preview-thumb");
  thumb.src = `https://i.ytimg.com/vi/${encodeURIComponent(suggestion.videoId)}/mqdefault.jpg`;
  thumb.alt = "";
  thumb.loading = "lazy";

  const info = element("span", "unison-link-preview-info");
  const title = element("span", "unison-link-preview-title", suggestion.title);
  const meta = element("span", "unison-link-preview-meta", suggestionMeta(suggestion));
  const id = element("span", "unison-link-preview-id");
  id.append(svgIcon("externalLink"), suggestion.videoId);
  info.append(title, meta, id);

  preview.append(thumb, info);
  return preview;
}

function confirmLinkVideo(song: string, suggestion: SuggestedVideo): Promise<boolean> {
  return new Promise(resolve => {
    const overlay = element("div", "ui-modal");
    const surface = element("div", "ui-modal__surface unison-confirm");

    const head = element("div", "ui-modal__head");
    head.append(element("h3", "ui-modal__title", t("unison_linkConfirmTitle")));

    const body = element("div", "ui-modal__body");
    const message = element("p", "ui-modal__message", t("unison_linkConfirmBody", [suggestion.title, song]));
    body.append(message, createVideoPreview(suggestion));

    const foot = element("div", "ui-modal__foot");
    const cancelBtn = createButton({ label: t("options_modal_cancel") });
    cancelBtn.dataset.modalClose = "";
    const confirmBtn = createButton({ label: t("unison_addVideo"), primary: true });
    foot.append(cancelBtn, confirmBtn);

    surface.append(head, body, foot);
    overlay.append(surface);
    document.body.appendChild(overlay);

    let confirmed = false;
    const modal = createModal(overlay, {
      initialFocus: () => cancelBtn,
      onClose: () => resolve(confirmed),
      onHidden: () => overlay.remove(),
    });
    confirmBtn.addEventListener("click", () => {
      confirmed = true;
      modal.close();
    });
    modal.open();
  });
}

type AddSuggestion = (suggestion: SuggestedVideo) => Promise<string | null>;

const MATCH_MARKS: Record<SuggestedVideoMatchLevel, { icon: IconKey; hintKey: string }> = {
  same: { icon: "verified", hintKey: "unison_suggestMatchSameHint" },
  related: { icon: "question", hintKey: "unison_suggestMatchRelated" },
  different: { icon: "layers", hintKey: "unison_suggestMatchDifferentHint" },
};

function createMatchMark(level: SuggestedVideoMatchLevel): HTMLSpanElement {
  const { icon, hintKey } = MATCH_MARKS[level];
  const mark = element("span", `unison-match-mark unison-match-mark--${level}`);
  mark.setAttribute("role", "img");
  mark.tabIndex = 0;
  mark.dataset.tooltip = t(hintKey);
  mark.setAttribute("aria-label", mark.dataset.tooltip);
  mark.appendChild(svgIcon(icon));
  return mark;
}

function createSuggestedVideoRow(song: string, suggestion: SuggestedVideo, onAdd: AddSuggestion): HTMLLIElement {
  const row = element("li", "unison-suggest-row");
  row.dataset.videoId = suggestion.videoId;

  const info = element("div", "unison-suggest-info");

  const title = createVideoLink("unison-suggest-title", suggestion.videoId);
  title.title = suggestion.videoId;
  title.append(suggestion.title, svgIcon("externalLink"));
  info.append(title, element("span", "unison-suggest-meta", suggestionMeta(suggestion)));
  row.appendChild(info);

  const level = suggestion.match?.level;
  if (level) row.appendChild(createMatchMark(level));

  const addBtn = createCompactButton(t("unison_addVideo"));
  addBtn.addEventListener("click", async () => {
    const titleDiffers = normalizeTitle(suggestion.title) !== normalizeTitle(song);
    if (level !== "same" && titleDiffers && !(await confirmLinkVideo(song, suggestion))) return;
    addBtn.disabled = true;
    const error = await onAdd(suggestion);
    if (error === null) return;
    addBtn.disabled = false;
    addBtn.textContent = error;
  });
  row.appendChild(addBtn);

  return row;
}

function renderSuggestedVideoList(
  listEl: HTMLElement,
  song: string,
  suggestions: SuggestedVideo[],
  onAdd: AddSuggestion
): void {
  listEl.replaceChildren();
  const createEmptyRow = (key: string): HTMLLIElement => element("li", "unison-video-empty", t(key));
  if (!suggestions.length) {
    listEl.appendChild(createEmptyRow("unison_noSuggestions"));
    return;
  }

  const createRows = (items: SuggestedVideo[]): HTMLLIElement[] =>
    items.map(suggestion => createSuggestedVideoRow(song, suggestion, onAdd));

  const likely = suggestions.filter(suggestion => suggestion.match?.level !== "different");
  const others = suggestions.filter(suggestion => suggestion.match?.level === "different");

  if (!likely.length) listEl.appendChild(createEmptyRow("unison_noMatchingVideos"));
  listEl.append(...createRows(likely.slice(0, SUGGESTED_VIDEO_PAGE_SIZE)));

  if (likely.length > SUGGESTED_VIDEO_PAGE_SIZE) {
    const moreRow = element("li", "unison-suggest-more");
    const moreBtn = createCompactButton(t("unison_showMore"));
    moreBtn.addEventListener("click", () => {
      moreRow.replaceWith(...createRows(likely.slice(SUGGESTED_VIDEO_PAGE_SIZE)));
    });
    moreRow.appendChild(moreBtn);
    listEl.appendChild(moreRow);
  }

  if (!others.length) return;

  const othersRow = element("li", "unison-suggest-others");
  const othersDetails = document.createElement("details");
  const closedLabel = t("unison_suggestOtherVersions", [String(others.length)]);
  const othersToggle = element("summary", "unison-suggest-others-toggle", closedLabel);
  othersDetails.addEventListener("toggle", () => {
    othersToggle.textContent = othersDetails.open ? t("unison_suggestHideOtherVersions") : closedLabel;
  });
  const othersList = element("ul", "unison-video-list");
  othersList.append(...createRows(others));
  othersDetails.append(othersToggle, othersList);
  othersRow.appendChild(othersDetails);
  listEl.appendChild(othersRow);
}

function createManualVideoLinkForm(onLink: (videoId: string) => Promise<string | null>): HTMLFormElement {
  const form = element("form", "unison-video-link-form");

  const field = element("input", "ui-field unison-input--mono");
  field.type = "text";
  field.placeholder = t("unison_linkVideoPlaceholder");
  field.setAttribute("aria-label", field.placeholder);

  const addBtn = element("button", "ui-button", t("unison_addVideo"));
  addBtn.type = "submit";

  const error = element("p", "unison-video-link-error");
  error.setAttribute("role", "alert");
  error.hidden = true;

  const showError = (message: string): void => {
    error.textContent = message;
    error.hidden = false;
  };

  field.addEventListener("input", () => {
    error.hidden = true;
  });

  form.addEventListener("submit", async event => {
    event.preventDefault();
    const submitted = field.value;
    const videoId = parseVideoId(submitted);
    if (!videoId) {
      showError(t("unison_linkVideoInvalid"));
      return;
    }
    addBtn.disabled = true;
    const failure = await onLink(videoId);
    addBtn.disabled = false;
    if (failure !== null) {
      showError(failure);
      return;
    }
    if (field.value === submitted) field.value = "";
    error.hidden = true;
  });

  form.append(field, addBtn, error);
  return form;
}

async function renderOwnerVideoTools(entry: UnisonLyricsEntry, view: AbortSignal): Promise<void> {
  if (!(await isOwnerOf(entry))) return;
  if (view.aborted) return;

  const section = element("div", "unison-detail-videos");

  const linkedHeading = element("h3", "ui-section-label unison-detail-videos-heading", t("unison_linkedVideos"));

  const linkedList = element("ul", "unison-video-list");

  const suggestHeading = element("h3", "ui-section-label unison-detail-videos-heading", t("unison_suggestedVideos"));

  const suggestList = element("ul", "unison-video-list unison-suggest-list");

  const linkAndRefresh = async (videoId: string): Promise<string | null> => {
    const result = await linkVideo(entry.id, videoId);
    if (!result.success) return videoLinkErrorMessage(result.code, t("unison_linkFailed"));
    await refresh();
    return null;
  };
  const manualLinkForm = createManualVideoLinkForm(linkAndRefresh);

  section.append(linkedHeading, linkedList, manualLinkForm, suggestHeading, suggestList);
  detailMeta.appendChild(section);

  async function refresh(): Promise<void> {
    const [linkedRes, suggestRes] = await Promise.all([listVideos(entry.id), suggestedVideos(entry.id)]);
    if (view.aborted) return;
    const retry = (): void => void refresh();

    if (linkedRes.success) renderLinkedVideoList(entry.id, linkedList, linkedRes.data, refresh);
    else renderVideoListError(linkedList, retry);

    if (!suggestRes.success) {
      renderVideoListError(suggestList, retry);
      return;
    }
    renderSuggestedVideoList(suggestList, entry.song, suggestRes.data, suggestion =>
      linkAndRefresh(suggestion.videoId)
    );
  }

  await refresh();
}

// -- Revisions --------------------------

function revisionHost(view: AbortSignal): RevisionHost {
  return {
    navigate: (params, options) => {
      if (!view.aborted) navigateTo(params, options);
    },
    leave: fallback => {
      if (view.aborted) return;
      if (window.history.state?.inApp) window.history.back();
      else navigateTo(fallback, { replace: true });
    },
    isCurrent: () => !view.aborted,
    onLeave: callback => view.addEventListener("abort", callback, { once: true }),
  };
}

async function renderDetailRevisionBar(entry: UnisonLyricsEntry, view: AbortSignal): Promise<void> {
  if (!entry.revision) return;
  const isOwner = await isOwnerOf(entry);
  if (view.aborted) return;
  renderRevisionBar(entry, revisionSlot, revisionHost(view), isOwner);
}

async function loadRevisionEntry(
  id: number,
  view: AbortSignal,
  ownerOnly: boolean
): Promise<{ entry: UnisonLyricsEntry; isOwner: boolean } | null> {
  const result = await getLyricsById(id);
  const entry = result.success ? result.data : null;
  const isOwner = entry?.revision ? await isOwnerOf(entry) : false;
  if (view.aborted) return null;
  if (!entry?.revision || (ownerOnly && !isOwner)) {
    revisionHost(view).navigate({ id: String(id) }, { replace: true });
    return null;
  }
  return { entry, isOwner };
}

async function loadEditor(id: number, view: AbortSignal): Promise<void> {
  renderDetailSkeleton();
  const loaded = await loadRevisionEntry(id, view, true);
  if (!loaded) return;
  const surface: EditorSurface = {
    meta: detailMeta,
    previewHead: detailPreviewHead,
    preview: detailPreview,
    lyricsHead: detailLyricsHead,
    lyrics: detailLyrics,
    savebar: savebarSlot,
  };
  renderRevisionEditor(loaded.entry, surface, revisionHost(view));
  fitToViewport(detailFrame, view);
  if (IS_DEV && devFixtures.has(id)) detailMeta.appendChild(createDevFixtureHint());
}

const FIT_BOTTOM_GAP_PX = 24;

function fitToViewport(frame: HTMLElement, view: AbortSignal): void {
  const layout = frame.parentElement;
  const heightHost = layout ?? frame;
  const update = (): void => {
    const top = frame.getBoundingClientRect().top + window.scrollY;
    const height = window.innerHeight - top - FIT_BOTTOM_GAP_PX;
    heightHost.style.setProperty("--unison-fit-height", `${height}px`);
    const scroller = document.scrollingElement ?? document.documentElement;
    const overflow = scroller.scrollHeight - window.innerHeight;
    if (overflow > 0) {
      heightHost.style.setProperty("--unison-fit-height", `${height - overflow}px`);
    }
  };
  frame.classList.add("unison-rev-detail-main--fit");
  layout?.classList.add("unison-detail-layout--fit");
  update();
  window.addEventListener("resize", update);
  const pageResize = observeResize([document.body], () => {
    requestAnimationFrame(() => {
      if (!view.aborted) update();
    });
  });
  view.addEventListener(
    "abort",
    () => {
      window.removeEventListener("resize", update);
      pageResize.destroy();
      frame.classList.remove("unison-rev-detail-main--fit");
      layout?.classList.remove("unison-detail-layout--fit");
      heightHost.style.removeProperty("--unison-fit-height");
    },
    { once: true }
  );
}

async function loadRevisions(id: number, openRevNo: number | null, view: AbortSignal): Promise<void> {
  const skeleton = element("div", "ui-skeleton");
  skeleton.style.width = "100%";
  skeleton.style.height = "50vh";
  revisionsRoot.replaceChildren(skeleton);
  const loaded = await loadRevisionEntry(id, view, false);
  if (!loaded) return;
  renderRevisionsPage(loaded.entry, revisionsRoot, revisionHost(view), loaded.isOwner, openRevNo);
}

const REPORT_REASONS: ReportReason[] = ["wrong_song", "bad_sync", "offensive", "spam", "other"];

function createReportMenu(unisonId: number, anchor: HTMLButtonElement, view: AbortSignal): void {
  createActionMenu(anchor, {
    label: t("unison_report"),
    signal: view,
    items: () =>
      REPORT_REASONS.map(reason => ({
        label: t(`unison_report_${reason}`),
        onSelect: async () => {
          const result = await reportLyrics(unisonId, reason);
          if (!result.success) return;
          anchor.replaceChildren(svgIcon("report"), t("unison_reportSuccess"));
          const hadFocus = document.activeElement === anchor;
          anchor.disabled = true;
          const fallback = anchor.previousElementSibling;
          if (hadFocus && fallback instanceof HTMLElement) fallback.focus();
        },
      })),
  });
}

// -- Submit Form --------------------------

function setupSubmitForm(): void {
  submitBtn.addEventListener("click", handleSubmit);

  const additionalMount = document.getElementById("unison-additional-videos-mount");
  if (additionalMount) {
    additionalVideosInput = createVideoIdTokenInput(
      additionalMount,
      () => (document.getElementById("unison-field-videoId") as HTMLInputElement).value.trim(),
      onAdditionalVideoRemoved
    );
  }
  for (const id of SUBMIT_SUGGESTION_FIELDS) {
    document.getElementById(id)?.addEventListener("change", () => void refreshSubmitSuggestions());
  }

  submitLanguageDropdown = createLanguageDropdown({
    label: t("unison_language"),
    leading: { value: "", label: t("unison_languageUnspecified") },
    value: "",
    variant: "stretch",
    onChange: () => submitLanguageField.edited(),
  });
  document.getElementById("unison-field-language-mount")?.appendChild(submitLanguageDropdown.root);

  submitFormatDropdown = createDropdown({
    label: t("unison_format"),
    onChange: () => submitFormatField.edited(),
    variant: "stretch",
  });
  submitFormatDropdown.setOptions(
    [
      { value: "auto", label: t("unison_autoDetect") },
      { value: "lrc", label: t("unison_format_lrc") },
      { value: "ttml", label: t("unison_format_ttml") },
      { value: "plain", label: t("unison_format_plain") },
    ],
    "auto"
  );
  document.getElementById("unison-field-format-mount")?.appendChild(submitFormatDropdown.root);

  submitLanguageField = bindDetectedField(submitLanguageDropdown.getValue, submitLanguageDropdown.setValue, "");
  submitFormatField = bindDetectedField(submitFormatDropdown.getValue, submitFormatDropdown.setValue, "auto");
  submitMetadataFields = {
    song: bindDetectedInput(document.getElementById("unison-field-song") as HTMLInputElement),
    artist: bindDetectedInput(document.getElementById("unison-field-artist") as HTMLInputElement),
    album: bindDetectedInput(document.getElementById("unison-field-album") as HTMLInputElement),
    isrc: bindDetectedInput(document.getElementById("unison-field-isrc") as HTMLInputElement),
    videoId: bindDetectedInput(document.getElementById("unison-field-videoId") as HTMLInputElement),
    duration: bindDetectedInput(document.getElementById("unison-field-duration") as HTMLInputElement),
  };

  const durationField = document.getElementById("unison-field-duration") as HTMLInputElement | null;
  durationField?.addEventListener("blur", () => {
    if (!durationField.value.trim()) return;
    const normalized = String(parseDurationInput(durationField.value));
    if (normalized === durationField.value) return;
    durationField.value = normalized;
    submitMetadataFields.duration.edited();
  });

  const composerHint = document.getElementById("unison-composer-hint");
  if (composerHint) {
    const link = createExternalLink("unison-inline-link", "https://composer.betterlyrics.org/", "Composer");
    composerHint.append(`${t("unison_composerHintPrefix")} `, link, ` ${t("unison_composerHintSuffix")}`);
  }

  const isrcHint = document.getElementById("unison-isrc-hint");
  if (isrcHint) {
    const finderLink = createExternalLink(
      "unison-inline-link",
      "https://soundcharts.com/en/isrc-finder",
      t("unison_isrcHintLinkText")
    );
    isrcHint.append(`${t("unison_isrcHintPrefix")} `, finderLink);
  }

  const lyricsFrame = element("div", "ui-frame ui-frame--field unison-submit-lyrics-frame");
  lyricsTextarea.before(lyricsFrame);
  lyricsFrame.appendChild(lyricsTextarea);
  const lyricsEditor = attachEditor(lyricsTextarea);
  attachScrollFade(lyricsEditor.wrap, lyricsTextarea);
  lyricsField = bindReadableLyricsField(lyricsTextarea, lyricsEditor);

  runLyricsChecks();

  lyricsTextarea.addEventListener("input", scheduleLyricsChecks);

  lyricsTextarea.addEventListener(LYRICS_FILE_READING_EVENT, syncSubmitButton);
  bindLyricsFileDrop(lyricsTextarea, text => {
    lyricsField.replace(text);
    runLyricsChecks();
  });
}

let lyricsChecksTimer: ReturnType<typeof setTimeout> | undefined;
let lastCheckedLyrics = "";

function runLyricsChecks(): void {
  cancelLyricsChecks();
  lastCheckedLyrics = lyricsTextarea.value;
  updatePreview();
  const text = lyricsTextarea.value;
  const hasText = text.trim() !== "";
  submitFormatField.apply(hasText ? detectFormat(text) : null);
  submitLanguageField.apply(hasText ? detectLanguageOption(text) : null);
  const metadata = hasText ? readTtmlMetadata(text) : null;
  submitMetadataFields.isrc.apply(metadata?.isrc ?? null);
  const durationSeconds = parseDurationInput(metadata?.duration ?? "");
  const detected = {
    song: metadata?.song ?? null,
    artist: metadata?.artist ?? null,
    album: metadata?.album ?? null,
    videoId: metadata?.videoId ?? null,
    duration: durationSeconds > 0 ? String(durationSeconds) : null,
  };
  const suggestionInputChanged = (Object.keys(detected) as (keyof typeof detected)[])
    .map(key => submitMetadataFields[key].apply(detected[key]))
    .some(Boolean);
  if (suggestionInputChanged) void refreshSubmitSuggestions();
}

function cancelLyricsChecks(): void {
  clearTimeout(lyricsChecksTimer);
  lyricsChecksTimer = undefined;
}

function flushLyricsChecks(): void {
  if (lyricsTextarea.value !== lastCheckedLyrics) runLyricsChecks();
  else cancelLyricsChecks();
}

function scheduleLyricsChecks(): void {
  clearTimeout(lyricsChecksTimer);
  lyricsChecksTimer = setTimeout(runLyricsChecks, UNISON_LYRICS_PREVIEW_DEBOUNCE_MS);
}

function setupNavButtons(): void {
  const navBtn = document.getElementById("unison-submit-nav-btn");
  navBtn?.addEventListener("click", () => navigateTo({ submit: "true" }));
}

function prefillSubmitForm(params: URLSearchParams): void {
  const fields: Record<string, string> = {
    song: "unison-field-song",
    artist: "unison-field-artist",
    album: "unison-field-album",
    duration: "unison-field-duration",
    videoId: "unison-field-videoId",
    isrc: "unison-field-isrc",
  };

  for (const [param, elementId] of Object.entries(fields)) {
    const value = params.get(param);
    const el = document.getElementById(elementId) as HTMLInputElement | null;
    if (value && el) el.value = param === "duration" ? String(parseDurationInput(value)) : value;
  }

  for (const [key, field] of Object.entries(submitMetadataFields)) {
    if (params.get(key)) field.edited();
  }
  updateComposerLink();
  void refreshSubmitSuggestions();
}

// -- Submit suggestions --------------------------

const SUBMIT_SUGGESTION_FIELDS = [
  "unison-field-song",
  "unison-field-artist",
  "unison-field-album",
  "unison-field-duration",
  "unison-field-videoId",
];

let submitSuggestionToken = 0;

interface SubmitSuggestionState {
  queryKey: string;
  song: string;
  suggestions: SuggestedVideo[];
}

let submitSuggestionState: SubmitSuggestionState | null = null;
let submitDismissed = { songKey: "", videoIds: new Set<string>() };

async function refreshSubmitSuggestions(): Promise<void> {
  const section = document.getElementById("unison-submit-suggestions");
  const list = document.getElementById("unison-submit-suggestions-list");
  if (!section || !list) return;
  const token = ++submitSuggestionToken;

  const value = (id: string): string => (document.getElementById(id) as HTMLInputElement).value.trim();
  const song = value("unison-field-song");
  const artist = value("unison-field-artist");
  const duration = parseDurationInput(value("unison-field-duration"));
  const videoId = parseVideoId(value("unison-field-videoId"));
  if (!song || !artist || !duration) {
    clearSubmitSuggestionState();
    section.hidden = true;
    return;
  }

  const query = {
    song,
    artist,
    album: value("unison-field-album") || null,
    duration,
    videoId: videoId ?? undefined,
  };
  const queryKey = JSON.stringify(query);
  if (submitSuggestionState?.queryKey !== queryKey) clearSubmitSuggestionState();
  const songKey = `${song}\n${artist}`.toLowerCase();
  if (submitDismissed.songKey !== songKey) submitDismissed = { songKey, videoIds: new Set() };

  const result = await suggestVideosForSubmission(query);
  if (token !== submitSuggestionToken) return;

  if (!result.success) {
    section.hidden = false;
    renderVideoListError(list, () => void refreshSubmitSuggestions());
    return;
  }

  submitSuggestionState ??= { queryKey, song, suggestions: [] };
  submitSuggestionState.suggestions = result.data;
  addSameSuggestions(submitSuggestionState);
  renderSubmitSuggestions();
}

function clearSubmitSuggestionState(): void {
  submitSuggestionState = null;
  additionalVideosInput?.removeSuggested();
}

function addSameSuggestions(state: SubmitSuggestionState): void {
  const input = additionalVideosInput;
  if (!input) return;
  const linkedIds = input.getIds();
  const room = UNISON_MAX_VIDEOS_PER_LYRIC - 1 - linkedIds.length;
  if (room <= 0) return;

  const sameSuggestions = state.suggestions
    .filter(
      suggestion =>
        suggestion.match?.level === "same" &&
        !submitDismissed.videoIds.has(suggestion.videoId) &&
        !linkedIds.includes(suggestion.videoId)
    )
    .slice(0, room);
  for (const suggestion of sameSuggestions) input.add(suggestion.videoId, { suggested: true });
}

function renderSubmitSuggestions(): void {
  const section = document.getElementById("unison-submit-suggestions");
  const list = document.getElementById("unison-submit-suggestions-list");
  const state = submitSuggestionState;
  if (!section || !list || !state) return;

  const linkedIds = additionalVideosInput?.getIds() ?? [];
  const suggestions = state.suggestions.filter(suggestion => !linkedIds.includes(suggestion.videoId));
  section.hidden = suggestions.length === 0;
  renderSuggestedVideoList(list, state.song, suggestions, async suggestion => {
    additionalVideosInput?.add(suggestion.videoId);
    renderSubmitSuggestions();
    return null;
  });
}

function onAdditionalVideoRemoved(videoId: string, wasSuggested: boolean): void {
  if (wasSuggested) submitDismissed.videoIds.add(videoId);
  renderSubmitSuggestions();
}

function updateComposerLink(): void {
  const song = (document.getElementById("unison-field-song") as HTMLInputElement).value;
  const artist = (document.getElementById("unison-field-artist") as HTMLInputElement).value;
  const album = (document.getElementById("unison-field-album") as HTMLInputElement).value;
  const duration = (document.getElementById("unison-field-duration") as HTMLInputElement).value;
  const videoId = (document.getElementById("unison-field-videoId") as HTMLInputElement).value;
  const isrc = (document.getElementById("unison-field-isrc") as HTMLInputElement).value;

  const url = new URL("https://composer.betterlyrics.org/");
  if (song) url.searchParams.set("title", song);
  if (artist) url.searchParams.set("artist", artist);
  if (album) url.searchParams.set("album", album);
  if (duration) url.searchParams.set("duration", duration);
  if (videoId) url.searchParams.set("videoId", videoId);
  if (isrc) url.searchParams.set("isrc", isrc);

  composerLink.href = url.toString();
}

function parseDurationInput(value: string): number {
  const seconds = value
    .replace(",", ".")
    .trim()
    .split(":")
    .reduce((total, part) => total * 60 + Number(part), 0);
  return Number.isFinite(seconds) ? Math.round(seconds) : 0;
}

function updatePreview(): void {
  renderPreviewInto(previewContent, lyricsTextarea.value, true, previewHead);
}

function parseVideoId(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const idPattern = /^[\w-]{11}$/;
  if (idPattern.test(trimmed)) return trimmed;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch (err) {
    warnUnison(`Not a video ID or link: ${trimmed}`, err);
    return null;
  }
  const v = url.searchParams.get("v");
  if (v) return idPattern.test(v) ? v : null;
  const segment = url.pathname.split("/").filter(Boolean).pop();
  return segment && idPattern.test(segment) ? segment : null;
}

interface VideoIdToken {
  id: string | null;
  text: string;
  suggested: boolean;
}

function createVideoIdTokenInput(
  container: HTMLElement,
  getPrimaryId: () => string,
  onRemove: (videoId: string, wasSuggested: boolean) => void
): VideoIdTokenInput {
  const tokens: VideoIdToken[] = [];

  container.classList.add("ui-frame--field", "unison-token-input");

  const field = element("input", "unison-token-input-field");
  field.type = "text";
  field.setAttribute("aria-label", t("unison_additionalVideos"));

  const flashPill = (id: string): void => {
    const pill = container.querySelector(`.unison-token[data-token-id="${id}"]`);
    if (!pill) return;
    pill.classList.add("unison-token--flash");
    setTimeout(() => pill.classList.remove("unison-token--flash"), 500);
  };

  const removeToken = (index: number): void => {
    const [removed] = tokens.splice(index, 1);
    render();
    if (removed?.id) onRemove(removed.id, removed.suggested);
  };

  const render = (): void => {
    for (const pill of container.querySelectorAll(".unison-token")) pill.remove();
    tokens.forEach((token, index) => {
      const pill = element("span", "ui-badge unison-token");
      pill.classList.toggle("ui-badge--danger", !token.id);
      pill.classList.toggle("unison-token--suggested", token.suggested);
      if (token.id) pill.dataset.tokenId = token.id;

      pill.appendChild(element("span", "unison-token-label", token.text));

      if (token.suggested) pill.appendChild(createMatchMark("same"));

      const remove = element("button", "unison-token-remove", "×");
      remove.type = "button";
      remove.setAttribute("aria-label", t("unison_removeVideo"));
      remove.addEventListener("click", () => {
        removeToken(index);
        field.focus();
      });
      pill.appendChild(remove);

      container.insertBefore(pill, field);
    });
  };

  const commit = (raw: string, suggested = false): void => {
    const primaryId = parseVideoId(getPrimaryId());
    for (const part of raw.split(/[\s,]+/)) {
      const piece = part.trim();
      if (!piece) continue;
      const id = parseVideoId(piece);
      if (!id) {
        tokens.push({ id: null, text: piece, suggested: false });
        continue;
      }
      if (id === primaryId) continue;
      const existing = tokens.find(token => token.id === id);
      if (existing) {
        if (!suggested) existing.suggested = false;
        flashPill(id);
        continue;
      }
      tokens.push({ id, text: id, suggested });
    }
    render();
  };

  field.addEventListener("keydown", (event: KeyboardEvent) => {
    if (event.key === "Enter" || event.key === "," || event.key === " ") {
      if (!field.value.trim()) return;
      event.preventDefault();
      commit(field.value);
      field.value = "";
    } else if (event.key === "Backspace" && !field.value && tokens.length) {
      removeToken(tokens.length - 1);
    }
  });

  field.addEventListener("paste", (event: ClipboardEvent) => {
    const text = event.clipboardData?.getData("text") ?? "";
    if (!/[\s,]/.test(text)) return;
    event.preventDefault();
    commit(text);
    field.value = "";
  });

  field.addEventListener("blur", () => {
    if (!field.value.trim()) return;
    commit(field.value);
    field.value = "";
  });

  container.addEventListener("mousedown", (event: MouseEvent) => {
    if (event.target === container) {
      event.preventDefault();
      field.focus();
    }
  });

  container.appendChild(field);

  return {
    getIds: () => {
      const ids: string[] = [];
      for (const token of tokens) if (token.id) ids.push(token.id);
      return ids;
    },
    add: (videoId, options) => commit(videoId, options?.suggested ?? false),
    hasInvalid: () => tokens.some(token => !token.id),
    focus: () => field.focus(),
    removeSuggested: () => {
      const kept = tokens.filter(token => !token.suggested);
      if (kept.length === tokens.length) return;
      tokens.splice(0, tokens.length, ...kept);
      render();
    },
  };
}

async function linkAdditionalVideos(lyricsId: number, ids: string[]): Promise<string[]> {
  const skipped: string[] = [];
  for (const [index, id] of ids.entries()) {
    const result = await linkVideo(lyricsId, id);
    if (result.code === UnisonErrorCode.RATE_LIMITED) return [...skipped, ...ids.slice(index)];
    if (!result.success) skipped.push(id);
  }
  return skipped;
}

let submitting = false;

function syncSubmitButton(): void {
  submitBtn.disabled = submitting || lyricsTextarea.readOnly;
}

async function handleSubmit(): Promise<void> {
  flushLyricsChecks();
  const song = (document.getElementById("unison-field-song") as HTMLInputElement).value.trim();
  const artist = (document.getElementById("unison-field-artist") as HTMLInputElement).value.trim();
  const album = (document.getElementById("unison-field-album") as HTMLInputElement).value.trim();
  const duration = parseDurationInput((document.getElementById("unison-field-duration") as HTMLInputElement).value);
  const videoId = (document.getElementById("unison-field-videoId") as HTMLInputElement).value.trim();
  const isrc = (document.getElementById("unison-field-isrc") as HTMLInputElement).value.trim();
  const language = submitLanguageDropdown.getValue();
  const lyrics = lyricsField.text();
  const chosenFormat = submitFormatDropdown.getValue();

  if (!song || !artist || !videoId || !lyrics) {
    showFeedback(submitFeedback, { title: t("unison_validationRequired"), isError: true });
    return;
  }

  if (additionalVideosInput?.hasInvalid()) {
    showFeedback(submitFeedback, { title: t("unison_additionalVideosInvalid"), isError: true });
    additionalVideosInput.focus();
    return;
  }

  const format = isUnisonFormat(chosenFormat) ? chosenFormat : detectFormat(lyrics);

  submitting = true;
  syncSubmitButton();

  const result = await submitLyrics({
    videoId,
    song,
    artist,
    duration,
    lyrics,
    format,
    album: album || undefined,
    isrc: isrc || undefined,
    language: language || undefined,
  });

  if (!result.success) {
    submitting = false;
    syncSubmitButton();
    showFeedback(submitFeedback, {
      title: result.error ?? t("unison_submitFailed"),
      hint: result.hint,
      isError: true,
    });
    return;
  }

  const newId = result.data?.id;
  const additionalIds = additionalVideosInput?.getIds().filter(id => id !== videoId) ?? [];
  const skipped = newId != null && additionalIds.length ? await linkAdditionalVideos(newId, additionalIds) : [];

  submitting = false;
  syncSubmitButton();

  if (skipped.length && newId != null) {
    showFeedback(submitFeedback, {
      title: t("unison_additionalVideosSkipped", [skipped.join(", ")]),
      isError: false,
      action: { label: t("unison_viewSubmittedLyrics"), onClick: () => navigateTo({ id: String(newId) }) },
    });
    return;
  }

  showFeedback(submitFeedback, { title: t("unison_submitSuccess"), isError: false });

  if (newId != null) {
    setTimeout(() => navigateTo({ id: String(newId) }), 1500);
  }
}

function isUnisonFormat(value: string): value is UnisonFormat {
  return value === "lrc" || value === "ttml" || value === "plain";
}

interface FeedbackOptions {
  title: string;
  hint?: string;
  isError: boolean;
  action?: { label: string; onClick: () => void };
}

function humanizeTitle(s: string): string {
  if (!/^[A-Z][A-Z0-9_]*$/.test(s)) return s;
  const spaced = s.replace(/_/g, " ").toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function showFeedback(el: HTMLElement, opts: FeedbackOptions): void {
  const actions: HTMLElement[] = [];
  if (opts.action) {
    const actionBtn = createButton({ label: opts.action.label });
    actionBtn.addEventListener("click", opts.action.onClick);
    actions.push(actionBtn);
  }
  fillFeedback(el, {
    kind: opts.isError ? "error" : "success",
    icon: opts.isError ? "error" : "success",
    title: humanizeTitle(opts.title),
    hint: opts.hint,
    actions,
  });
}
