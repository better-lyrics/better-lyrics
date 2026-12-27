import { compatibilityMessage } from "@/options/store/compatibility";
import {
  isThemeCompatible,
  isOlderBuild,
  lowestBuildFloor,
  targetsOldLayout,
} from "@/options/store/themeBuildResolver";
import { formatCreators } from "@core/customCss";
import { t, uiLocale } from "@core/i18n";
import { formatTimeAgo } from "@core/relativeTime";
import { getAppliedStoreThemeId, getLocalStorage } from "@core/storage";
import type { AnimationController } from "@formkit/auto-animate";
import { applyStoreThemeComplete } from "../editor/features/storage";
import type { AllThemeStats, InstalledStoreTheme, StoreTheme, ThemeStats } from "./types";

let gridAnimationController: AnimationController | null = null;
let gridAnimationGeneration = 0;

import { getDisplayName, hasCertificate } from "@core/keyIdentity";

import { fetchAllStats, fetchUserRatings, submitRating, trackInstall } from "./themeStoreApi";
import {
  clearActiveStoreTheme,
  getActiveStoreTheme,
  getInstalledStoreThemes,
  getInstalledTheme,
  type InstallOptions,
  installTheme,
  getCompatibleInstalledThemes,
  onStoreThemesChanged,
  performSilentUpdates,
  refreshUrlThemesMetadata,
  removeTheme,
  ThemeStorageFullError,
} from "@/options/store/themeStoreManager";
import {
  checkUrlInstallPermissions,
  fetchAllStoreThemes,
  parseGitHubRepoUrl,
  requestUrlInstallPermissions,
  validateThemeRepo,
} from "@/options/store/themeStoreService";
import { cleanupTurnstile, getTurnstileToken } from "./turnstile";
import { errorStore, warnStore } from "@core/logger";
import { attachDeclaredScrollFades, attachScrollFade } from "@/ui/scrollFade";
import { isTextEntry } from "@/ui/textEntry";
import { type ActionMenu, type ActionMenuItem, createActionMenu } from "@/ui/actionMenu";
import { type CreateModalOptions, createModal, isAnyModalOpen, type Modal } from "@/ui/modal";
import { renderSortChip } from "@/ui/sortIcon";
import { toast } from "@/ui/toast";
import { element } from "@/ui/element";

let detailModal: Modal | null = null;
let urlModal: Modal | null = null;
let urlPermissionModal: Modal | null = null;
let shortcutsModal: Modal | null = null;
let currentDetailTheme: StoreTheme | null = null;
let currentSlideIndex = 0;
const storeThemesCache = new Map<string, GridTheme>();
let storeStatsCache: AllThemeStats = {};
let userRatingsCache: Record<string, number> = {};
let userInstallsCache: Record<string, boolean> = {};
let installOperationInProgress = false;

function bindModal(id: string, options?: CreateModalOptions): Modal | null {
  const overlay = document.getElementById(id);
  return overlay ? createModal(overlay, options) : null;
}

function installedThemeToStoreTheme(installed: InstalledStoreTheme): StoreTheme {
  return {
    id: installed.id,
    repo: installed.repo,
    title: installed.title,
    description: installed.description || "",
    creators: installed.creators,
    version: installed.version,
    minVersion: installed.minVersion || "0.0.0",
    tags: installed.tags,
    coverUrl: installed.coverUrl || "",
    imageUrls: installed.imageUrls || [],
    cssUrl: "",
  };
}

async function loadUserRatings(): Promise<void> {
  const { userThemeRatings } = await getLocalStorage<{ userThemeRatings?: Record<string, number> }>([
    "userThemeRatings",
  ]);
  userRatingsCache = userThemeRatings || {};

  const { success, data: serverRatings } = await fetchUserRatings();
  if (success && Object.keys(serverRatings).length > 0) {
    userRatingsCache = { ...userRatingsCache, ...serverRatings };
    await chrome.storage.local.set({ userThemeRatings: userRatingsCache });
  }
}

async function saveUserRating(themeId: string, rating: number): Promise<void> {
  userRatingsCache[themeId] = rating;
  await chrome.storage.local.set({ userThemeRatings: userRatingsCache });
}

async function loadUserInstalls(): Promise<void> {
  const { userThemeInstalls } = await getLocalStorage<{ userThemeInstalls?: Record<string, boolean> }>([
    "userThemeInstalls",
  ]);
  userInstallsCache = userThemeInstalls || {};
}

async function markUserInstall(themeId: string): Promise<void> {
  userInstallsCache[themeId] = true;
  await chrome.storage.local.set({ userThemeInstalls: userInstallsCache });
}

function setActionButtonContent(button: HTMLElement, text: string, shortcut?: string): void {
  button.textContent = text;
  if (shortcut) button.appendChild(element("kbd", "ui-kbd ui-kbd--small", shortcut));
}

function setInstallButtonState(button: HTMLElement, installed: boolean, shortcut?: string): void {
  button.className = `ui-button ui-button--header store-card-btn ${installed ? "ui-button--danger-tint store-card-btn-remove" : "ui-button--success-tint store-card-btn-install"}`;
  setActionButtonContent(button, t(installed ? "marketplace_remove" : "marketplace_install"), shortcut);
}

interface FilterState {
  searchQuery: string;
  sortBy: "rating" | "downloads" | "newest";
  sortDirection: "desc" | "asc";
  showFilter: "all" | "installed" | "not-installed";
}

const DEFAULT_FILTERS: FilterState = {
  searchQuery: "",
  sortBy: "rating",
  sortDirection: "desc",
  showFilter: "all",
};

let currentFilters = { ...DEFAULT_FILTERS };

function themeFloorVersion(theme: StoreTheme): string {
  const native = theme.builds?.filter(build => !targetsOldLayout(build.minVersion));
  return lowestBuildFloor(native ?? []) ?? theme.minVersion;
}

const INITIAL_BATCH_SIZE = 30;
const LOAD_MORE_BATCH_SIZE = 20;
const EMPTY_STATS: ThemeStats = { installs: 0, rating: 0, ratingCount: 0 };

interface GridTheme {
  theme: StoreTheme;
  lockedAt: number;
  searchText?: string;
  urlInfo?: UrlThemeInfo;
  card?: { render(): HTMLElement; refresh(): void };
}

function gridTheme(theme: StoreTheme, urlInfo?: UrlThemeInfo): GridTheme {
  return { theme, lockedAt: theme.locked ? Date.parse(theme.locked) : 0, urlInfo };
}

let installedIds = new Set<string>();
let activeStoreId: string | null = null;
let urlThemes: GridTheme[] = [];
let installations: Promise<void> | undefined;
let currentVisibleThemes: GridTheme[] = [];
let renderedCount = 0;
let infiniteScrollObserver: IntersectionObserver | null = null;

const TEST_GENERATED_COUNT = 200;

const TEST_THEMES_ENABLED = (() => {
  try {
    return process.env.EXTENSION_PUBLIC_ENABLE_TEST_THEMES === "true";
  } catch {
    return false;
  }
})();

function pseudoRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0xffffffff;
  };
}

function generateSyntheticTestThemes(): StoreTheme[] {
  const palettes = ["1a1a2e", "2d3748", "4a5568", "744210", "742a2a", "276749", "2c5282", "44337a", "702459"];
  const adjectives = ["Neon", "Pastel", "Midnight", "Sunset", "Aurora", "Velvet", "Glacier", "Ember", "Cosmic", "Lush"];
  const nouns = ["Wave", "Glow", "Mist", "Pulse", "Drift", "Bloom", "Shade", "Veil", "Spark", "Dawn"];
  const authors = ["Ada", "Linus", "Grace", "Dennis", "Margaret", "Tim", "Donald", "Barbara", "Anita", "Brian"];
  const rand = pseudoRandom(0xb1c7);

  return Array.from({ length: TEST_GENERATED_COUNT }, (_, i) => {
    const palette = palettes[Math.floor(rand() * palettes.length)];
    const adj = adjectives[Math.floor(rand() * adjectives.length)];
    const noun = nouns[Math.floor(rand() * nouns.length)];
    const creatorCount = 1 + Math.floor(rand() * 3);
    const creators = Array.from({ length: creatorCount }, () => authors[Math.floor(rand() * authors.length)]);
    const cover = `https://placehold.co/400x240/${palette}/ffffff?text=${encodeURIComponent(`${adj}+${noun}`)}`;
    return {
      id: `test-generated-${i}`,
      title: `${adj} ${noun} ${i + 1}`,
      description: `Auto-generated theme #${i + 1}: ${adj.toLowerCase()} ${noun.toLowerCase()} aesthetic for stress-testing the marketplace.`,
      creators,
      version: "1.0.0",
      minVersion: i % 17 === 0 ? "99.0.0" : "2.0.0",
      repo: `test/generated-${i}`,
      coverUrl: cover,
      imageUrls: [cover],
      cssUrl: "",
    };
  });
}

function getTestThemes(): StoreTheme[] {
  if (!TEST_THEMES_ENABLED) {
    return [];
  }

  const placeholderImage = "https://placehold.co/400x240/333333/666666?text=Preview";

  const coloredImages = [
    "https://placehold.co/400x240/cc4444/ffffff?text=Image+1",
    "https://placehold.co/400x240/44cc44/ffffff?text=Image+2",
    "https://placehold.co/400x240/4444cc/ffffff?text=Image+3",
    "https://placehold.co/400x240/cc44cc/ffffff?text=Image+4",
  ];

  const curated: StoreTheme[] = [
    {
      id: "test-basic",
      title: "Basic Theme",
      description: "A simple theme with minimal features.",
      creators: ["Test Author"],
      version: "1.0.0",
      minVersion: "2.0.0",
      repo: "test/basic-theme",
      coverUrl: placeholderImage,
      imageUrls: [placeholderImage],
      cssUrl: "",
    },
    {
      id: "test-markdown",
      title: "Markdown Description",
      description:
        "This theme has a **rich markdown description** with various formatting.\n\n## Features\n\n- Custom fonts and typography\n- Gradient backgrounds\n- Smooth animations\n- Dark mode optimized\n\n### Installation Notes\n\nCheck out the `code styling` and [documentation](https://example.com).\n\n> This is a blockquote for additional context about the theme.",
      creators: ["Markdown Master"],
      version: "1.5.0",
      minVersion: "2.0.0",
      repo: "test/markdown-theme",
      coverUrl: placeholderImage,
      imageUrls: [placeholderImage],
      cssUrl: "",
    },
    {
      id: "test-markdown-images",
      title: "Markdown + Inline Images",
      description:
        "A theme showcasing **markdown description** with embedded images.\n\n## Preview\n\n![Main Preview](https://placehold.co/600x300/1a1a2e/ffffff?text=Main+Preview)\n\n## Features\n\n- Custom color palette\n- Animated transitions\n- Responsive design\n\n### Light Mode\n\n![Light Mode](https://placehold.co/400x200/f0f0f0/333333?text=Light+Mode)\n\n### Dark Mode\n\n![Dark Mode](https://placehold.co/400x200/1a1a2e/ffffff?text=Dark+Mode)\n\n## Installation\n\nSimply click install and enjoy!",
      creators: ["Gallery Designer"],
      version: "2.0.0",
      minVersion: "2.0.0",
      repo: "test/markdown-gallery-theme",
      coverUrl: coloredImages[0],
      imageUrls: coloredImages,
      cssUrl: "",
    },
    {
      id: "test-multi-image",
      title: "Multi-Image Gallery",
      description: "A theme with multiple preview images to showcase different views and states.",
      creators: ["Gallery Pro"],
      version: "1.0.0",
      minVersion: "2.0.0",
      repo: "test/gallery-theme",
      coverUrl: coloredImages[0],
      imageUrls: coloredImages.slice(0, 3),
      cssUrl: "",
    },
    {
      id: "test-incompatible",
      title: "Incompatible Theme",
      description: "This theme requires a newer version of Better Lyrics. Update to use this theme.",
      creators: ["Future Dev"],
      version: "1.0.0",
      minVersion: "99.0.0",
      repo: "test/future-theme",
      coverUrl: placeholderImage,
      imageUrls: [placeholderImage],
      cssUrl: "",
    },
    {
      id: "test-multi-author",
      title: "Collaboration Theme",
      description: "Created by multiple authors working together on a shared vision.",
      creators: ["Alice", "Bob", "Charlie"],
      version: "3.0.0",
      minVersion: "2.0.0",
      repo: "test/collab-theme",
      coverUrl: placeholderImage,
      imageUrls: [placeholderImage],
      cssUrl: "",
    },
    {
      id: "test-long-description",
      title: "Long Description Theme",
      description:
        "This theme has a very detailed description that spans multiple paragraphs to test how the UI handles longer content.\n\nLorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris.\n\n**Key Features:**\n\n1. Custom color palette with 12 accent colors\n2. Animated transitions for all interactive elements\n3. Fully responsive design that works on all screen sizes\n4. Dark mode support with automatic switching\n5. High contrast accessibility mode\n\nFor more information, visit [our website](https://example.com) or check out the [full documentation](https://docs.example.com).\n\n---\n\n*Last updated: December 2024*",
      creators: ["Verbose Author"],
      version: "2.0.0",
      minVersion: "2.0.0",
      repo: "test/long-theme",
      coverUrl: placeholderImage,
      imageUrls: [placeholderImage],
      cssUrl: "",
    },
    {
      // Latest build needs 2.5.0.0 (above this 2.3.2 extension), older 1.2.0 build needs 2.0.0.0.
      // The resolver serves 1.2.0, so the card shows v1.2.0 plus an "older build" notice.
      id: "test-older-build",
      title: "Pinned Older Build",
      description:
        "Latest build needs a newer Better Lyrics than you have, so the store serves you the older build that still works.",
      creators: ["Build Pinner"],
      version: "1.2.0",
      minVersion: "2.0.0.0",
      repo: "test/older-build-theme",
      coverUrl: placeholderImage,
      imageUrls: [placeholderImage],
      cssUrl: "",
      builds: [
        { version: "2.0.0", minVersion: "2.5.0.0", path: "themes/test-older-build", integrity: "sha256-test" },
        { version: "1.2.0", minVersion: "2.0.0.0", path: "themes/test-older-build/v/1.2.0", integrity: "sha256-test" },
      ],
      latestVersion: "2.0.0",
      latestMinVersion: "2.5.0.0",
    },
    {
      // Multiple builds, and this 2.3.2 extension qualifies for the newest one, so no older-build notice.
      id: "test-builds-latest",
      title: "Multi-Build On Latest",
      description:
        "Has multiple builds, and your version qualifies for the newest one, so no older-build notice shows.",
      creators: ["Build Author"],
      version: "2.0.0",
      minVersion: "2.0.0.0",
      repo: "test/builds-latest-theme",
      coverUrl: placeholderImage,
      imageUrls: [placeholderImage],
      cssUrl: "",
      builds: [
        { version: "2.0.0", minVersion: "2.0.0.0", path: "themes/test-builds-latest", integrity: "sha256-test" },
        {
          version: "1.0.0",
          minVersion: "1.5.0.0",
          path: "themes/test-builds-latest/v/1.0.0",
          integrity: "sha256-test",
        },
      ],
      latestVersion: "2.0.0",
      latestMinVersion: "2.0.0.0",
    },
    {
      // Every build needs more than 2.3.2. Install stays enabled but warns first; the floor copy
      // shows the lowest build floor (2.5.0.0), not the latest build's floor.
      id: "test-builds-incompatible",
      title: "Incompatible (Builds)",
      description:
        "Every build needs a newer Better Lyrics than you have. Install is not blocked, but it warns before installing.",
      creators: ["Future Dev"],
      version: "3.0.0",
      minVersion: "3.0.0.0",
      repo: "test/builds-incompatible-theme",
      coverUrl: placeholderImage,
      imageUrls: [placeholderImage],
      cssUrl: "",
      builds: [
        { version: "3.0.0", minVersion: "3.0.0.0", path: "themes/test-builds-incompatible", integrity: "sha256-test" },
        {
          version: "2.5.0",
          minVersion: "2.5.0.0",
          path: "themes/test-builds-incompatible/v/2.5.0",
          integrity: "sha256-test",
        },
      ],
      latestVersion: "3.0.0",
      latestMinVersion: "3.0.0.0",
    },
  ];

  return [...curated, ...generateSyntheticTestThemes()];
}

function getTestStats(): AllThemeStats {
  if (!TEST_THEMES_ENABLED) {
    return {};
  }

  const stats: AllThemeStats = {
    "test-basic": { installs: 150, rating: 4.0, ratingCount: 80 },
    "test-markdown": { installs: 500, rating: 4.5, ratingCount: 200 },
    "test-markdown-images": { installs: 1200, rating: 4.8, ratingCount: 450 },
    "test-multi-image": { installs: 800, rating: 4.2, ratingCount: 300 },
    "test-incompatible": { installs: 50, rating: 4.0, ratingCount: 50 },
    "test-multi-author": { installs: 3000, rating: 4.0, ratingCount: 3500 },
    "test-long-description": { installs: 600, rating: 4.3, ratingCount: 180 },
    "test-older-build": { installs: 420, rating: 4.6, ratingCount: 130 },
    "test-builds-latest": { installs: 980, rating: 4.4, ratingCount: 260 },
    "test-builds-incompatible": { installs: 75, rating: 4.1, ratingCount: 40 },
  };

  const rand = pseudoRandom(0x5ed5);
  for (let i = 0; i < TEST_GENERATED_COUNT; i++) {
    stats[`test-generated-${i}`] = {
      installs: Math.floor(rand() * 5000),
      rating: 3 + rand() * 2,
      ratingCount: Math.floor(rand() * 800),
    };
  }
  return stats;
}

function pathIcon(size: number, data: string, evenOdd = false): () => SVGSVGElement {
  let template: SVGSVGElement | undefined;
  return () => {
    if (!template) {
      template = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      template.setAttribute("viewBox", `0 0 ${size} ${size}`);
      template.setAttribute("fill", "currentColor");
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      if (evenOdd) {
        path.setAttribute("fill-rule", "evenodd");
        path.setAttribute("clip-rule", "evenodd");
      }
      path.setAttribute("d", data);
      template.appendChild(path);
    }
    return template.cloneNode(true) as SVGSVGElement;
  };
}

const createGitHubIcon = pathIcon(
  24,
  "M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385c.6.105.825-.255.825-.57c0-.285-.015-1.23-.015-2.235c-3.015.555-3.795-.735-4.035-1.41c-.135-.345-.72-1.41-1.23-1.695c-.42-.225-1.02-.78-.015-.795c.945-.015 1.62.87 1.845 1.23c1.08 1.815 2.805 1.305 3.495.99c.105-.78.42-1.305.765-1.605c-2.67-.3-5.46-1.335-5.46-5.925c0-1.305.465-2.385 1.23-3.225c-.12-.3-.54-1.53.12-3.18c0 0 1.005-.315 3.3 1.23c.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23c.66 1.65.24 2.88.12 3.18c.765.84 1.23 1.905 1.23 3.225c0 4.605-2.805 5.625-5.475 5.925c.435.375.81 1.095.81 2.22c0 1.605-.015 2.895-.015 3.3c0 .315.225.69.825.57A12.02 12.02 0 0 0 24 12c0-6.63-5.37-12-12-12z"
);

function createGitHubBadge(className: string, title: string): HTMLSpanElement {
  const badge = element("span", className);
  badge.dataset.tooltip = title;
  badge.append(createGitHubIcon(), t("marketplace_githubBadge"));
  return badge;
}

const createDownloadIcon = pathIcon(
  20,
  "M10.75 2.75a.75.75 0 0 0-1.5 0v8.614L6.295 8.235a.75.75 0 1 0-1.09 1.03l4.25 4.5a.75.75 0 0 0 1.09 0l4.25-4.5a.75.75 0 0 0-1.09-1.03l-2.955 3.129V2.75ZM3.5 12.75a.75.75 0 0 0-1.5 0v2.5A2.75 2.75 0 0 0 4.75 18h10.5A2.75 2.75 0 0 0 18 15.25v-2.5a.75.75 0 0 0-1.5 0v2.5c0 .69-.56 1.25-1.25 1.25H4.75c-.69 0-1.25-.56-1.25-1.25v-2.5Z"
);

const createStarIcon = pathIcon(
  20,
  "M10.868 2.884c-.321-.772-1.415-.772-1.736 0l-1.83 4.401-4.753.381c-.833.067-1.171 1.107-.536 1.651l3.62 3.102-1.106 4.637c-.194.813.691 1.456 1.405 1.02L10 15.591l4.069 2.485c.713.436 1.598-.207 1.404-1.02l-1.106-4.637 3.62-3.102c.635-.544.297-1.584-.536-1.65l-4.752-.382-1.831-4.401Z",
  true
);

const createClockIcon = pathIcon(
  20,
  "M10 18a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm.75-13a.75.75 0 0 0-1.5 0v5c0 .414.336.75.75.75h3.5a.75.75 0 0 0 0-1.5h-2.75V5Z",
  true
);

const createTagIcon = pathIcon(
  24,
  "M2.123 12.816c.287 1.003 1.06 1.775 2.605 3.32l1.83 1.83C9.248 20.657 10.592 22 12.262 22c1.671 0 3.015-1.344 5.704-4.033c2.69-2.69 4.034-4.034 4.034-5.705c0-1.67-1.344-3.015-4.033-5.704l-1.83-1.83c-1.546-1.545-2.318-2.318-3.321-2.605c-1.003-.288-2.068-.042-4.197.45l-1.228.283c-1.792.413-2.688.62-3.302 1.233S3.27 5.6 2.856 7.391l-.284 1.228c-.491 2.13-.737 3.194-.45 4.197m8-5.545a2.017 2.017 0 1 1-2.852 2.852a2.017 2.017 0 0 1 2.852-2.852m8.928 4.78l-6.979 6.98a.75.75 0 0 1-1.06-1.061l6.978-6.98a.75.75 0 0 1 1.061 1.061",
  true
);

const createCommitIcon = pathIcon(
  16,
  "M11.93 8.5a4.002 4.002 0 0 1-7.86 0H.75a.75.75 0 0 1 0-1.5h3.32a4.002 4.002 0 0 1 7.86 0h3.32a.75.75 0 0 1 0 1.5Zm-1.43-.75a2.5 2.5 0 1 0-5 0 2.5 2.5 0 0 0 5 0Z"
);

function installsTooltip(count: number): string {
  return count === 1 ? t("marketplace_tooltipInstallsSingular") : t("marketplace_tooltipInstalls", String(count));
}

function formatNumber(num: number): string {
  if (num >= 1000000) return (num / 1000000).toFixed(1) + "M";
  if (num >= 1000) return (num / 1000).toFixed(1) + "K";
  return num.toString();
}

export function initStoreUI(): void {
  setupYourThemesButton();
  setupThemeChangeListener();
  setTimeout(checkForThemeUpdatesIfDue, 500);
}

export async function initMarketplaceUI(): Promise<void> {
  detailModal = bindModal("detail-modal-overlay");
  urlModal = bindModal("url-modal-overlay");
  urlPermissionModal = bindModal("url-permission-modal-overlay", { onClose: () => settleUrlPermission(false) });
  shortcutsModal = bindModal("shortcuts-modal-overlay");
  attachDeclaredScrollFades();

  setupMarketplaceListeners();
  setupDetailModalListeners();
  setupUrlModalListeners();
  setupUrlPermissionModalListeners();
  setupMarketplaceKeyboardListeners();

  onStoreThemesChanged(invalidateInstallations);
  const userData = Promise.all([loadUserRatings(), loadUserInstalls(), ensureInstallations(true)]);
  await loadMarketplace(userData);
  setupInfiniteScroll();
}

function setupMarketplaceListeners(): void {
  const refreshBtn = document.getElementById("store-refresh-btn");
  refreshBtn?.addEventListener("click", () => refreshMarketplace());

  const shortcutsBtn = document.getElementById("shortcuts-btn");
  shortcutsBtn?.addEventListener("click", () => openShortcutsModal());

  const retryBtn = document.getElementById("store-retry-btn");
  retryBtn?.addEventListener("click", () => loadMarketplace());

  const urlInstallBtn = document.getElementById("url-install-btn");
  urlInstallBtn?.addEventListener("click", () => openUrlModal());

  setupMarketplaceFilters();
}

function updateSortChipsUI(animate = true): void {
  for (const chip of document.querySelectorAll<HTMLLabelElement>(".marketplace-filter-chip--sort")) {
    const selected = Boolean(chip.querySelector("input")?.checked);
    renderSortChip(chip, { selected, direction: currentFilters.sortDirection, animate });
  }
}

function setupMarketplaceFilters(): void {
  const searchInput = document.getElementById("store-search-input") as HTMLInputElement;
  const sortChips = document.querySelectorAll(".marketplace-filter-chip--sort");
  const showRadios = document.querySelectorAll('input[name="store-filter-show"]');

  searchInput?.addEventListener("input", () => {
    currentFilters.searchQuery = searchInput.value.trim().toLowerCase();
    applyFiltersToGrid();
  });

  sortChips.forEach(chip => {
    const label = chip as HTMLLabelElement;
    const input = label.querySelector("input") as HTMLInputElement;

    label.addEventListener("click", e => {
      if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
      setSortFilter(input.value as FilterState["sortBy"]);
    });

    label.addEventListener("keydown", e => {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      setSortFilter(input.value as FilterState["sortBy"]);
    });
  });

  showRadios.forEach(radio => {
    radio.addEventListener("change", () => {
      currentFilters.showFilter = (radio as HTMLInputElement).value as FilterState["showFilter"];
      applyFiltersToGrid();
    });
  });

  updateSortChipsUI(false);
}

function setupInfiniteScroll(): void {
  const sentinel = document.getElementById("marketplace-scroll-sentinel");
  if (!sentinel) return;

  if (infiniteScrollObserver) infiniteScrollObserver.disconnect();
  infiniteScrollObserver = new IntersectionObserver(
    entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          renderNextBatch(LOAD_MORE_BATCH_SIZE);
          break;
        }
      }
    },
    { rootMargin: "400px 0px" }
  );
  infiniteScrollObserver.observe(sentinel);
}

function setSentinelVisible(visible: boolean): void {
  const sentinel = document.getElementById("marketplace-scroll-sentinel");
  if (!sentinel) return;
  sentinel.style.display = visible ? "" : "none";
  if (visible && infiniteScrollObserver) {
    // A wide or zoomed-out view can fit another batch without crossing the observer threshold.
    infiniteScrollObserver.unobserve(sentinel);
    infiniteScrollObserver.observe(sentinel);
  }
}

function openShortcutsModal(): void {
  shortcutsModal?.open();
}

function isInputFocused(): boolean {
  return isTextEntry(document.activeElement);
}

function setSortFilter(value: FilterState["sortBy"]): void {
  const radio = document.querySelector<HTMLInputElement>(`input[name="store-filter-sort"][value="${value}"]`);
  if (!radio) return;
  radio.checked = true;
  currentFilters.sortDirection =
    currentFilters.sortBy === value && currentFilters.sortDirection === "desc" ? "asc" : "desc";
  currentFilters.sortBy = value;
  updateSortChipsUI();
  void applyFiltersToGrid();
}

function setShowFilter(value: FilterState["showFilter"]): void {
  const radio = document.querySelector(`input[name="store-filter-show"][value="${value}"]`) as HTMLInputElement;
  if (radio && !radio.checked) {
    radio.checked = true;
    currentFilters.showFilter = value;
    applyFiltersToGrid();
  }
}

function setupMarketplaceKeyboardListeners(): void {
  document.addEventListener("keydown", e => {
    if (e.key === "/") {
      if (isInputFocused() || isAnyModalOpen()) return;
      e.preventDefault();
      const searchInput = document.getElementById("store-search-input") as HTMLInputElement;
      searchInput?.focus();
      searchInput?.select();
      return;
    }

    if (e.key === "Escape") {
      if (e.defaultPrevented || isAnyModalOpen()) return;
      if (isInputFocused()) (document.activeElement as HTMLElement)?.blur();
      return;
    }

    if (detailModal?.isTopmost()) {
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        navigateSlide(-1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        navigateSlide(1);
      } else if (e.key.toLowerCase() === "i") {
        e.preventDefault();
        const actionBtn = document.getElementById("detail-action-btn") as HTMLButtonElement;
        actionBtn?.click();
      } else if (e.key.toLowerCase() === "a") {
        e.preventDefault();
        const applyBtn = document.getElementById("detail-apply-btn") as HTMLButtonElement;
        if (applyBtn && !applyBtn.disabled && applyBtn.style.display !== "none") {
          applyBtn.click();
        }
      }
      return;
    }

    if (isInputFocused() || isAnyModalOpen()) return;

    switch (e.key) {
      case "r":
        e.preventDefault();
        refreshMarketplace();
        break;
      case "u":
        e.preventDefault();
        openUrlModal();
        break;
      case "?":
        e.preventDefault();
        openShortcutsModal();
        break;
      case "l":
        e.preventDefault();
        setShowFilter("all");
        break;
      case "i":
        e.preventDefault();
        setShowFilter("installed");
        break;
      case "n":
        e.preventDefault();
        setShowFilter("not-installed");
        break;
      case "1":
        e.preventDefault();
        setSortFilter("rating");
        break;
      case "2":
        e.preventDefault();
        setSortFilter("downloads");
        break;
      case "3":
        e.preventDefault();
        setSortFilter("newest");
        break;
    }
  });
}

async function loadMarketplace(userData?: Promise<void[]>): Promise<void> {
  const grid = document.getElementById("store-modal-grid");
  const loading = document.getElementById("store-loading");
  const error = document.getElementById("store-error");

  if (!grid) return;

  grid.replaceChildren();
  if (loading) loading.style.display = "flex";
  if (error) error.style.display = "none";

  try {
    const [themes, statsResult] = await Promise.all([
      fetchAllStoreThemes(),
      fetchAllStats(),
      userData ?? ensureInstallations(),
    ]);
    if (!grid.isConnected) return;

    storeThemesCache.clear();
    for (const theme of [...themes, ...getTestThemes()]) {
      if (isThemeCompatible(theme)) storeThemesCache.set(theme.id, gridTheme(theme));
    }
    storeStatsCache = { ...statsResult.data, ...getTestStats() };
    if (loading) loading.style.display = "none";

    await applyFiltersToGrid();
    if (!grid.isConnected) return;

    const generation = ++gridAnimationGeneration;
    import("@formkit/auto-animate")
      .then(({ default: autoAnimate }) => {
        if (generation !== gridAnimationGeneration || !grid.isConnected || gridAnimationController) return;
        gridAnimationController = autoAnimate(grid, { duration: 200, easing: "cubic-bezier(0.2, 0, 0, 1)" });
        gridAnimationController.enable();
      })
      .catch(err => warnStore("Grid animation unavailable:", err));

    openThemeFromUrlParam();
  } catch (err) {
    if (!grid.isConnected) return;
    errorStore("Failed to load themes:", err);
    if (loading) loading.style.display = "none";
    if (error) {
      error.style.display = "flex";
      const errorMsg = error.querySelector(".store-error-message");
      if (errorMsg) errorMsg.textContent = t("marketplace_loadFailed");
    }
  }
}

function openThemeFromUrlParam(): void {
  const themeId = new URLSearchParams(window.location.search).get("theme");
  if (!themeId) return;

  const theme = storeThemesCache.get(themeId)?.theme;
  if (theme) openDetailModal(theme);

  history.replaceState(null, "", window.location.pathname);
}

async function refreshMarketplace(): Promise<void> {
  gridAnimationGeneration++;
  if (gridAnimationController?.destroy) gridAnimationController.destroy();
  else gridAnimationController?.disable();
  gridAnimationController = null;
  const grid = document.getElementById("store-modal-grid");
  grid?.replaceWith(grid.cloneNode());
  storeThemesCache.clear();
  storeStatsCache = {};
  invalidateInstallations();
  currentVisibleThemes = [];
  renderedCount = 0;
  setSentinelVisible(false);
  resetFilters();
  await loadMarketplace();
}

const THEME_UPDATE_CHECK_KEY = "lastThemeUpdateCheck";
const THEME_UPDATE_CHECK_INTERVAL_MS = 15 * 60 * 1000;

/**
 * A full check reads metadata for each installed registry theme, so opening the popup
 * repeatedly should not re-run it. The background alarm covers the long tail.
 */
async function checkForThemeUpdatesIfDue(): Promise<void> {
  try {
    const stored = await getLocalStorage<{ [THEME_UPDATE_CHECK_KEY]?: number }>([THEME_UPDATE_CHECK_KEY]);
    const lastCheck = stored[THEME_UPDATE_CHECK_KEY] ?? 0;
    if (Date.now() - lastCheck < THEME_UPDATE_CHECK_INTERVAL_MS) return;

    await chrome.storage.local.set({ [THEME_UPDATE_CHECK_KEY]: Date.now() });
  } catch (err) {
    warnStore("Update check throttle failed:", err);
    return;
  }

  await checkForThemeUpdates();
}

async function checkForThemeUpdates(): Promise<void> {
  try {
    const installed = await getInstalledStoreThemes();
    if (installed.length === 0) return;

    const storeThemes = await fetchAllStoreThemes(installed);
    const updatedIds = await performSilentUpdates(storeThemes);

    if (updatedIds.length > 0) {
      refreshYourThemesMenu();
    }
  } catch (err) {
    warnStore("Update check failed:", err);
  }
}

function setupThemeChangeListener(): void {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync" && changes.themeName) {
      const newThemeName = changes.themeName.newValue as string | undefined;
      if (!newThemeName || !newThemeName.startsWith("store:")) {
        clearActiveStoreTheme().then(refreshYourThemesMenu);
      } else {
        refreshYourThemesMenu();
      }
    }
  });
}

function invalidateInstallations(): void {
  installations = undefined;
}

// Keep only listing data between filters. Installed records also include the full stylesheet.
async function ensureInstallations(refreshCovers = false): Promise<void> {
  if (!installations) {
    const read = Promise.all([getInstalledStoreThemes(), getActiveStoreTheme()]).then(([installed, active]) => {
      if (read !== installations) return;
      if (refreshCovers) void refreshUrlThemesMetadata(installed);
      const compatible = installed.filter(isThemeCompatible);
      activeStoreId = active;
      installedIds = new Set(compatible.map(theme => theme.id));
      urlThemes = compatible
        .filter(theme => theme.source === "url")
        .map(theme => gridTheme(installedThemeToStoreTheme(theme), { sourceUrl: theme.sourceUrl, repo: theme.repo }));

      for (let i = 0; i < renderedCount; i++) currentVisibleThemes[i].card?.refresh();
    });
    installations = read;
  }

  const pending = installations;
  try {
    await pending;
  } catch (err) {
    if (pending === installations) invalidateInstallations();
    throw err;
  }
  if (pending !== installations) await ensureInstallations(refreshCovers);
}

async function applyFiltersToGrid(): Promise<void> {
  const grid = document.getElementById("store-modal-grid");
  if (!grid) return;
  await ensureInstallations();
  if (!grid.isConnected) return;

  const { searchQuery, showFilter, sortBy, sortDirection } = currentFilters;
  const visible: GridTheme[] = [];
  function include(entry: GridTheme): void {
    const { theme } = entry;
    if (showFilter !== "all" && installedIds.has(theme.id) !== (showFilter === "installed")) return;
    if (searchQuery) {
      entry.searchText ??= [theme.title, theme.description, formatCreators(theme.creators)].join(" ").toLowerCase();
      if (!entry.searchText.includes(searchQuery)) return;
    }
    visible.push(entry);
  }

  storeThemesCache.forEach(include);
  for (const entry of urlThemes) {
    if (!storeThemesCache.has(entry.theme.id)) include(entry);
  }

  const direction = sortDirection === "desc" ? 1 : -1;
  visible.sort((a, b) => {
    if (sortBy === "newest") return (b.lockedAt - a.lockedAt) * direction;
    const left = storeStatsCache[a.theme.id] ?? EMPTY_STATS;
    const right = storeStatsCache[b.theme.id] ?? EMPTY_STATS;
    if (sortBy === "downloads") return (right.installs - left.installs) * direction;
    return (right.rating - left.rating || right.ratingCount - left.ratingCount) * direction;
  });

  currentVisibleThemes = visible;
  renderedCount = 0;
  if (!visible.length) {
    const message = t(storeThemesCache.size || urlThemes.length ? "marketplace_noThemesMatch" : "theme_picker_empty");
    grid.replaceChildren(element("p", "store-empty", message));
    setSentinelVisible(false);
    return;
  }

  renderNextBatch(INITIAL_BATCH_SIZE);
}

function renderNextBatch(batchSize: number): void {
  const grid = document.getElementById("store-modal-grid");
  if (!grid || renderedCount >= currentVisibleThemes.length) return;

  const start = renderedCount;
  const end = Math.min(start + batchSize, currentVisibleThemes.length);
  const cards = currentVisibleThemes.slice(start, end).map((entry, index) => {
    const card = (entry.card ??= createStoreThemeCard(entry));
    const root = card.render();
    if (!gridAnimationController) {
      root.style.animationDelay = `${index * 25}ms`;
      root.classList.add("card-initial");
      root.addEventListener("animationend", finishCardAnimation, { once: true });
    }
    return root;
  });

  if (start) grid.append(...cards);
  else if (grid.childElementCount !== end || cards.some((card, i) => grid.children[i] !== card)) {
    const focused = document.activeElement;
    grid.replaceChildren(...cards);
    if (focused instanceof HTMLElement && grid.contains(focused)) focused.focus({ preventScroll: true });
  }
  renderedCount = end;
  setSentinelVisible(end < currentVisibleThemes.length);
}

function finishCardAnimation(this: HTMLElement): void {
  this.classList.remove("card-initial");
  this.style.animationDelay = "";
}

function setupDetailModalListeners(): void {
  const prevBtn = document.getElementById("detail-prev-btn");
  const nextBtn = document.getElementById("detail-next-btn");
  prevBtn?.addEventListener("click", () => navigateSlide(-1));
  nextBtn?.addEventListener("click", () => navigateSlide(1));
}

function setupUrlModalListeners(): void {
  const installBtn = document.getElementById("url-modal-install");
  installBtn?.addEventListener("click", handleUrlInstall);

  const input = document.getElementById("url-modal-input") as HTMLInputElement;
  input?.addEventListener("keypress", e => {
    if (e.key === "Enter") handleUrlInstall();
  });
}

let urlPermissionResolve: ((granted: boolean) => void) | null = null;

function settleUrlPermission(granted: boolean): void {
  const resolve = urlPermissionResolve;
  urlPermissionResolve = null;
  resolve?.(granted);
}

function setupUrlPermissionModalListeners(): void {
  const grantBtn = document.getElementById("url-permission-modal-grant");
  grantBtn?.addEventListener("click", async () => {
    const granted = await requestUrlInstallPermissions();
    closeUrlPermissionModal(granted);
  });
}

function openUrlPermissionModal(): Promise<boolean> {
  if (!urlPermissionModal) return Promise.resolve(false);
  settleUrlPermission(false);
  const modal = urlPermissionModal;
  return new Promise(resolve => {
    urlPermissionResolve = resolve;
    modal.open();
  });
}

function closeUrlPermissionModal(granted: boolean): void {
  settleUrlPermission(granted);
  urlPermissionModal?.close();
}

interface UrlThemeInfo {
  sourceUrl?: string;
  repo: string;
}

function createStoreThemeCard(entry: GridTheme) {
  const { theme, urlInfo: urlThemeInfo } = entry;
  const stats = urlThemeInfo ? undefined : storeStatsCache[theme.id];
  function createRoot(): HTMLElement {
    const root = element("div", "ui-tile store-card");
    root.dataset.themeId = theme.id;
    if (urlThemeInfo) root.dataset.urlTheme = "true";
    root.addEventListener("click", () => {
      if (!root.dataset.loading) openDetailModal(theme, urlThemeInfo);
    });
    return root;
  }
  let card = createRoot();

  const coverImg = element("img", "store-card-cover");
  coverImg.src = theme.coverUrl;
  coverImg.alt = theme.title;
  coverImg.loading = "lazy";
  coverImg.onerror = () => {
    coverImg.src = "https://placehold.co/400x240/333333/666666?text=No+Preview";
  };

  const content = element("div", "store-card-content");

  const info = element("div", "store-card-info");

  const title = element("div", "store-card-title", theme.title);
  title.title = theme.title;

  const author = element("div", "store-card-author", t("theme_author_prefix", formatCreators(theme.creators)));

  const actionBtn = document.createElement("button");

  actionBtn.addEventListener("click", async e => {
    e.stopPropagation();
    card.dataset.loading = "true";
    try {
      await handleThemeAction(theme, actionBtn, !!urlThemeInfo, installed => {
        if (!installed && urlThemeInfo) card.remove();
        else refresh();
      });
    } finally {
      delete card.dataset.loading;
    }
  });

  const applyBtn = element(
    "button",
    "ui-button ui-button--header ui-button--accent-tint store-card-btn store-card-btn-apply"
  );
  let installed: boolean | undefined;
  let active: boolean | undefined;
  function refresh(): void {
    const nextInstalled = installedIds.has(theme.id);
    const nextActive = activeStoreId === theme.id;
    if (installed === nextInstalled && active === nextActive) return;
    installed = nextInstalled;
    active = nextActive;
    setInstallButtonState(actionBtn, installed);
    setApplyButtonState(applyBtn, installed, active);
  }

  applyBtn.addEventListener("click", e => {
    e.stopPropagation();
    void handleApplyTheme(theme.id, applyBtn);
  });

  const btnGroup = element("div", "store-card-btn-group");
  info.append(title, author);
  btnGroup.append(applyBtn, actionBtn);
  content.append(info, btnGroup);
  card.append(coverImg, content);
  appendThemeStats(card, stats, "card");

  if (urlThemeInfo) {
    const title = urlThemeInfo.sourceUrl || t("marketplace_installedFrom", urlThemeInfo.repo);
    card.appendChild(createGitHubBadge("ui-badge store-card-badge store-card-badge-url", title));
  }

  if (theme.builds && theme.latestVersion && isOlderBuild(theme.version, theme.builds)) {
    content.appendChild(createOlderBuildBadge(theme.version, theme.latestVersion, theme.latestMinVersion));
  }

  function render(): HTMLElement {
    // AutoAnimate will detach an outgoing absolute-positioned tile when its exit finishes.
    // A quick search reversal or another page can need the same controls before then.
    if (card.style.position === "absolute") {
      const exiting = card;
      card = createRoot();
      if (exiting.dataset.loading) card.dataset.loading = "true";
      card.append(...exiting.childNodes);
      exiting.remove();
    }
    refresh();
    return card;
  }

  return { render, refresh };
}

const createInfoIcon = pathIcon(
  24,
  "m12 2l.642.005l.616.017l.299.013l.579.034l.553.046c4.687.455 6.65 2.333 7.166 6.906l.03.29l.046.553l.041.727l.006.15l.017.617L22 12l-.005.642l-.017.616l-.013.299l-.034.579l-.046.553c-.455 4.687-2.333 6.65-6.906 7.166l-.29.03l-.553.046l-.727.041l-.15.006l-.617.017L12 22l-.642-.005l-.616-.017l-.299-.013l-.579-.034l-.553-.046c-4.687-.455-6.65-2.333-7.166-6.906l-.03-.29l-.046-.553l-.041-.727l-.006-.15l-.017-.617l-.004-.318v-.648l.004-.318l.017-.616l.013-.299l.034-.579l.046-.553c.455-4.687 2.333-6.65 6.906-7.166l.29-.03l.553-.046l.727-.041l.15-.006l.617-.017Q11.673 2 12 2m0 9h-1l-.117.007a1 1 0 0 0 0 1.986L11 13v3l.007.117a1 1 0 0 0 .876.876L12 17h1l.117-.007a1 1 0 0 0 .876-.876L14 16l-.007-.117a1 1 0 0 0-.764-.857l-.112-.02L13 15v-3l-.007-.117a1 1 0 0 0-.876-.876zm.01-3l-.127.007a1 1 0 0 0 0 1.986L12 10l.127-.007a1 1 0 0 0 0-1.986z",
  true
);

/**
 * Shows on a card when the locally resolved build is behind the latest published build.
 * The latest build needs a newer extension, so we surface the version gap without blocking.
 */
function createOlderBuildBadge(
  resolvedVersion: string,
  latestVersion: string,
  latestMinVersion?: string
): HTMLSpanElement {
  const badge = element("span", "ui-badge ui-badge--info store-card-badge-older");
  badge.dataset.tooltip = latestMinVersion
    ? t("marketplace_tooltipOlderBuildFloor", [resolvedVersion, latestVersion, latestMinVersion])
    : t("marketplace_tooltipOlderBuild", [resolvedVersion, latestVersion]);
  badge.append(createInfoIcon(), `v${resolvedVersion}`);
  return badge;
}

function themeActionFailedMessage(err: unknown, removing: boolean, title: string): string {
  if (err instanceof ThemeStorageFullError) return t("marketplace_alert_storageFull");
  return t(removing ? "marketplace_alert_removeFailed" : "marketplace_alert_installFailed", title);
}

async function handleThemeAction(
  theme: StoreTheme,
  button: HTMLButtonElement,
  isUrlTheme: boolean,
  onChange: (installed: boolean) => void | Promise<void>
): Promise<void> {
  button.disabled = true;
  const removing = button.classList.contains("store-card-btn-remove");
  try {
    if (removing) {
      await removeTheme(theme.id);
      installedIds.delete(theme.id);
      if (activeStoreId === theme.id) activeStoreId = null;
      showRemovedToast(theme);
    } else {
      const installed = await installTheme(theme, { source: "marketplace" });
      installedIds.add(theme.id);
      showInstalledToast(t("marketplace_alert_installed", theme.title), installed);
      if (!isUrlTheme && !userInstallsCache[theme.id]) {
        trackInstall(theme.id)
          .then(result => {
            if (!result.success || result.data === null) return;
            const stats = (storeStatsCache[theme.id] ??= { ...EMPTY_STATS });
            stats.installs = result.data;
            return markUserInstall(theme.id);
          })
          .catch(err => errorStore("Failed to track install:", err));
      }
    }
    invalidateInstallations();
    refreshYourThemesMenu();
    await onChange(!removing);
  } catch (err) {
    errorStore("Action failed:", err);
    toast.error(themeActionFailedMessage(err, removing, theme.title));
  } finally {
    button.disabled = false;
  }
}

function appendThemeStats(parent: HTMLElement, stats: ThemeStats | undefined, target: "card" | "detail"): void {
  if (!stats || !(stats.installs > 0 || stats.ratingCount > 0)) return;
  const card = target === "card";
  const row = element("div", card ? "store-card-stats" : "detail-stats-row");
  if (stats.installs > 0) {
    const installs = element("span", card ? "store-card-stat" : "detail-stat");
    installs.dataset.tooltip = installsTooltip(stats.installs);
    installs.append(createDownloadIcon(), formatNumber(stats.installs));
    row.appendChild(installs);
  }
  if (stats.ratingCount > 0) {
    const rating = element("span", card ? "store-card-stat" : "detail-stat detail-stat-rating");
    const number = stats.rating.toFixed(1);
    if (card) rating.dataset.tooltip = t("marketplace_tooltipRating", [number, String(stats.ratingCount)]);
    rating.append(createStarIcon(), card ? number : `${number} (${stats.ratingCount})`);
    row.appendChild(rating);
  }
  parent.appendChild(row);
}

function setApplyButtonState(button: HTMLButtonElement, installed: boolean, active: boolean, shortcut?: string): void {
  button.style.display = installed ? "" : "none";
  setActionButtonContent(button, t(active ? "marketplace_active" : "marketplace_apply"), shortcut);
  button.disabled = active;
}

let parseMarkdown: ((text: string) => DocumentFragment) | null = null;

function renderDescription(descEl: HTMLElement, theme: StoreTheme): void {
  if (parseMarkdown) {
    descEl.style.visibility = "";
    descEl.replaceChildren(parseMarkdown(theme.description));
    return;
  }
  descEl.style.visibility = "hidden";
  const isCurrent = () => currentDetailTheme?.id === theme.id;
  import("@/options/store/markdown")
    .then(module => {
      parseMarkdown = module.parseMarkdown;
      if (isCurrent()) descEl.replaceChildren(module.parseMarkdown(theme.description));
    })
    .catch(err => {
      errorStore("Failed to render theme description:", err);
      if (isCurrent()) descEl.textContent = theme.description;
    })
    .finally(() => {
      if (isCurrent()) descEl.style.visibility = "";
    });
}

async function openDetailModal(theme: StoreTheme, urlThemeInfo?: UrlThemeInfo): Promise<void> {
  currentDetailTheme = theme;
  currentSlideIndex = 0;

  if (!detailModal) return;

  const titleEl = document.getElementById("detail-title");
  const authorEl = document.getElementById("detail-author");
  const descEl = document.getElementById("detail-description");
  const actionBtn = document.getElementById("detail-action-btn") as HTMLButtonElement;
  const dotsContainer = document.getElementById("detail-dots");

  if (titleEl) {
    titleEl.replaceChildren(document.createTextNode(theme.title));
    if (urlThemeInfo) {
      const title = urlThemeInfo.sourceUrl || t("marketplace_installedFrom", urlThemeInfo.repo);
      titleEl.appendChild(createGitHubBadge("ui-badge", title));
    }
  }
  if (authorEl) authorEl.textContent = t("marketplace_byline", [formatCreators(theme.creators), theme.version]);
  if (descEl) renderDescription(descEl, theme);

  const statsEl = document.getElementById("detail-stats");
  const ratingSectionEl = document.getElementById("detail-rating-section");
  const ratingStarsEl = document.getElementById("detail-rating-stars");
  const ratingStatusEl = document.getElementById("detail-rating-status");

  const isUrlTheme = !!urlThemeInfo;

  if (statsEl) {
    statsEl.replaceChildren();
    if (!isUrlTheme) appendThemeStats(statsEl, storeStatsCache[theme.id], "detail");
  }

  // -- Footer meta chips --------------------------
  const metaRow = document.getElementById("detail-meta-row");
  if (metaRow) {
    metaRow.replaceChildren();
    const floor = themeFloorVersion(theme);
    if (floor) {
      const requiresChip = element("span", "detail-meta-chip");
      requiresChip.appendChild(createTagIcon());
      const requiresText = element("span", "detail-meta-text", compatibilityMessage(floor));
      requiresChip.appendChild(requiresText);
      metaRow.appendChild(requiresChip);
    }
    if (theme.repo && theme.commit) {
      const commitChip = element("a", "detail-meta-chip detail-meta-link");
      commitChip.href = `https://github.com/${theme.repo}/commit/${theme.commit}`;
      commitChip.target = "_blank";
      commitChip.rel = "noopener";
      commitChip.appendChild(createCommitIcon());
      const commitText = element("span", "detail-meta-text", t("marketplace_commit", [theme.commit.slice(0, 7)]));
      commitChip.appendChild(commitText);
      metaRow.appendChild(commitChip);
    }
    if (theme.locked) {
      const updatedChip = element("span", "detail-meta-chip");
      const timestamp = new Date(theme.locked);
      const localized = timestamp.toLocaleString(uiLocale(), {
        year: "numeric",
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      });
      updatedChip.appendChild(createClockIcon());
      const updatedText = element("span", "detail-meta-text");
      updatedText.appendChild(document.createTextNode(`${t("marketplace_lastUpdatedOn", [localized])} `));
      const relative = element("span", "detail-meta-muted", `(${formatTimeAgo(timestamp.getTime())})`);
      updatedText.appendChild(relative);
      updatedChip.appendChild(updatedText);
      metaRow.appendChild(updatedChip);
    }
    metaRow.style.display = metaRow.childElementCount > 0 ? "flex" : "none";
  }

  const repoLinkContainer = document.getElementById("detail-repo-link");
  const repoAnchor = document.getElementById("detail-repo-anchor") as HTMLAnchorElement;
  const discussionLink = document.getElementById("detail-discussion-link") as HTMLAnchorElement | null;
  const discussionSep = document.getElementById("detail-footer-sep");
  const ricsBadge = document.getElementById("detail-rics-badge");
  if (repoLinkContainer && repoAnchor) {
    if (theme.repo) {
      repoLinkContainer.style.display = "flex";
      repoAnchor.href = `https://github.com/${theme.repo}`;
      repoAnchor.textContent = theme.repo;
    } else {
      repoLinkContainer.style.display = "none";
    }
  }

  if (discussionLink) {
    if (theme.discussionUrl) {
      discussionLink.href = theme.discussionUrl;
      discussionLink.style.display = "inline-flex";
      if (discussionSep) discussionSep.style.display = "inline-flex";
    } else {
      discussionLink.style.display = "none";
      if (discussionSep) discussionSep.style.display = "none";
    }
  }

  if (ricsBadge) {
    const isRics = theme.cssUrl.endsWith(".rics");
    ricsBadge.classList.toggle("visible", isRics);
  }

  const [saved, activeThemeId] = await Promise.all([getInstalledTheme(theme.id), getActiveStoreTheme()]);
  const initialInstalled = !!saved && isThemeCompatible(saved);

  let updateRatingEnabled: ((enabled: boolean) => void) | null = null;

  if (isUrlTheme) {
    ratingSectionEl?.remove();
  } else if (ratingSectionEl && ratingStarsEl && ratingStatusEl) {
    const starButtons = ratingStarsEl.querySelectorAll(".detail-star");
    const existingUserRating = userRatingsCache[theme.id];
    const displayName = await getDisplayName();

    starButtons.forEach((btn, i) => {
      btn.classList.remove("active", "hover");
      if (existingUserRating && i < existingUserRating) {
        btn.classList.add("active");
      }
    });

    let currentRating = existingUserRating || 0;

    const updateStarDisplay = (rating: number, isHover = false) => {
      starButtons.forEach((btn, i) => {
        btn.classList.toggle("hover", isHover && i < rating);
        btn.classList.toggle("active", !isHover && i < rating);
      });
    };

    const ratingColumnEl = ratingSectionEl.querySelector<HTMLElement>(".detail-rating-column");
    updateRatingEnabled = (enabled: boolean) => {
      ratingColumnEl?.classList.toggle("disabled", !enabled);
      starButtons.forEach(btn => {
        (btn as HTMLButtonElement).disabled = !enabled;
      });
    };

    if (existingUserRating) {
      ratingStatusEl.textContent = t("marketplace_ratedAs", [String(existingUserRating), displayName]);
      ratingStatusEl.className = "detail-rating-status";
    } else {
      ratingStatusEl.textContent = "";
      ratingStatusEl.className = "detail-rating-status";
    }

    ratingStarsEl.onmouseleave = () => {
      updateStarDisplay(currentRating, false);
    };

    starButtons.forEach((btn, index) => {
      const rating = index + 1;

      (btn as HTMLButtonElement).onmouseenter = () => {
        updateStarDisplay(rating, true);
      };

      (btn as HTMLButtonElement).onclick = async () => {
        const previousRating = currentRating;
        updateStarDisplay(rating, false);
        currentRating = rating;

        ratingStatusEl.textContent = t("marketplace_ratingSubmitting");
        ratingStatusEl.className = "detail-rating-status";

        let turnstileToken: string | undefined;
        try {
          const isCertified = await hasCertificate();
          if (!isCertified) {
            ratingStatusEl.textContent = t("marketplace_ratingVerifying");
            turnstileToken = await getTurnstileToken();
          }
        } catch (turnstileError) {
          errorStore("Turnstile verification failed:", turnstileError);
          currentRating = previousRating;
          updateStarDisplay(previousRating, false);
          ratingStatusEl.textContent = t("marketplace_ratingVerifyFailed");
          ratingStatusEl.className = "detail-rating-status error";
          cleanupTurnstile();
          return;
        }

        ratingStatusEl.textContent = t("marketplace_ratingSubmitting");

        const { success, data: ratingData, error } = await submitRating(theme.id, rating, turnstileToken);
        if (success && ratingData) {
          await saveUserRating(theme.id, rating);
          ratingStatusEl.textContent = t("marketplace_ratedAs", [String(rating), displayName]);
          ratingStatusEl.className = "detail-rating-status success";

          const stats = (storeStatsCache[theme.id] ??= { ...EMPTY_STATS });
          stats.rating = ratingData.average;
          stats.ratingCount = ratingData.count;
          if (statsEl) {
            statsEl.replaceChildren();
            appendThemeStats(statsEl, stats, "detail");
          }
        } else {
          currentRating = previousRating;
          updateStarDisplay(previousRating, false);
          ratingStatusEl.textContent = error || t("marketplace_ratingFailed");
          ratingStatusEl.className = "detail-rating-status error";
        }
      };
    });

    updateRatingEnabled(initialInstalled);
  }

  const detailApplyBtn = document.getElementById("detail-apply-btn") as HTMLButtonElement | null;

  if (detailApplyBtn) {
    setApplyButtonState(detailApplyBtn, initialInstalled, activeThemeId === theme.id, "A");
    detailApplyBtn.onclick = () => handleApplyTheme(theme.id, detailApplyBtn);
  }

  if (actionBtn) {
    setInstallButtonState(actionBtn, initialInstalled, "I");
    actionBtn.onclick = async () => {
      if (installOperationInProgress) return;
      installOperationInProgress = true;
      try {
        await handleThemeAction(theme, actionBtn, isUrlTheme, installed => {
          setInstallButtonState(actionBtn, installed, "I");
          if (detailApplyBtn) setApplyButtonState(detailApplyBtn, installed, false, "A");
          updateRatingEnabled?.(installed);
          return refreshStoreCards();
        });
      } finally {
        installOperationInProgress = false;
      }
    };
  }

  if (dotsContainer) {
    dotsContainer.replaceChildren();
    for (let i = 0; i < theme.imageUrls.length; i++) {
      const dot = element("span", `detail-dot ${i === 0 ? "active" : ""}`);
      dot.addEventListener("click", () => goToSlide(i));
      dotsContainer.appendChild(dot);
    }
  }

  initSlideshow();

  detailModal.open();
}

let slideshowImages: HTMLImageElement[] = [];

function initSlideshow(): void {
  if (!currentDetailTheme) return;

  const container = document.getElementById("detail-slideshow-container");
  if (!container) return;

  container.replaceChildren();
  slideshowImages = [];

  currentDetailTheme.imageUrls.forEach((url, index) => {
    const img = element("img", "detail-slideshow-img");
    img.src = url;
    img.alt = `Preview ${index + 1}`;
    img.draggable = false;
    img.onerror = () => {
      img.style.display = "none";
    };

    if (index === 0) {
      img.classList.add("current");
    } else {
      img.classList.add("next");
    }

    container.appendChild(img);
    slideshowImages.push(img);
  });

  updateSlideshowState();
}

function updateSlideshowState(): void {
  if (!currentDetailTheme) return;

  slideshowImages.forEach((img, index) => {
    img.classList.remove("prev", "current", "next");
    if (index < currentSlideIndex) {
      img.classList.add("prev");
    } else if (index === currentSlideIndex) {
      img.classList.add("current");
    } else {
      img.classList.add("next");
    }
  });

  const dots = document.querySelectorAll(".detail-dot");
  dots.forEach((dot, i) => {
    dot.classList.toggle("active", i === currentSlideIndex);
  });

  const prevBtn = document.getElementById("detail-prev-btn");
  const nextBtn = document.getElementById("detail-next-btn");
  if (prevBtn) prevBtn.classList.toggle("disabled", currentSlideIndex === 0);
  if (nextBtn) {
    nextBtn.classList.toggle("disabled", currentSlideIndex === currentDetailTheme.imageUrls.length - 1);
  }
}

function navigateSlide(direction: number): void {
  if (!currentDetailTheme) return;

  const newIndex = currentSlideIndex + direction;
  if (newIndex >= 0 && newIndex < currentDetailTheme.imageUrls.length) {
    currentSlideIndex = newIndex;
    updateSlideshowState();
  }
}

function goToSlide(index: number): void {
  if (index === currentSlideIndex) return;
  currentSlideIndex = index;
  updateSlideshowState();
}

function openUrlModal(): void {
  if (!urlModal) return;
  const input = document.getElementById("url-modal-input") as HTMLInputElement;
  if (input) input.value = "";

  const error = document.getElementById("url-modal-error");
  if (error) error.style.display = "none";

  urlModal.open();
}

function closeUrlModal(): void {
  urlModal?.close();
}

async function handleUrlInstall(): Promise<void> {
  const input = document.getElementById("url-modal-input") as HTMLInputElement;
  const error = document.getElementById("url-modal-error");
  const installBtn = document.getElementById("url-modal-install") as HTMLButtonElement;

  if (!input || !installBtn) return;

  const url = input.value.trim();
  if (!url) {
    if (error) {
      error.textContent = t("marketplace_urlModalError");
      error.style.display = "block";
    }
    return;
  }

  const parsed = parseGitHubRepoUrl(url);
  if (!parsed) {
    if (error) {
      error.textContent = t("marketplace_urlInvalid");
      error.style.display = "block";
    }
    return;
  }

  const { repo, branch } = parsed;

  installBtn.disabled = true;
  installBtn.textContent = t("options_nickname_status_checking");
  if (error) error.style.display = "none";

  try {
    const permission = await checkUrlInstallPermissions();
    let granted = permission.granted;

    if (!granted) {
      closeUrlModal();
      granted = await openUrlPermissionModal();
      if (!granted) {
        installBtn.disabled = false;
        installBtn.textContent = t("marketplace_install");
        return;
      }
      openUrlModal();
      const inputEl = document.getElementById("url-modal-input") as HTMLInputElement;
      if (inputEl) inputEl.value = url;
    }

    installBtn.textContent = t("marketplace_urlValidating");

    const validation = await validateThemeRepo(repo, branch);
    if (!validation.valid) {
      throw new Error(validation.errors.join("; "));
    }

    installBtn.textContent = t("marketplace_urlInstalling");

    const { theme } = validation;
    const sourceUrl = branch ? `https://github.com/${repo}/tree/${branch}` : `https://github.com/${repo}`;
    const installOptions: InstallOptions = {
      source: "url",
      sourceUrl,
      branch,
    };
    const installedTheme = await installTheme(theme, installOptions);

    const branchInfo = branch ? ` (${branch})` : "";
    showInstalledToast(t("marketplace_alert_installedFrom", [theme.title, `${repo}${branchInfo}`]), installedTheme);
    closeUrlModal();
    refreshYourThemesMenu();
    invalidateInstallations();
    await applyFiltersToGrid();
  } catch (err) {
    errorStore("URL install failed:", err);
    if (error) {
      error.textContent = `${err}`;
      error.style.display = "block";
    }
  } finally {
    installBtn.disabled = false;
    installBtn.textContent = t("marketplace_install");
  }
}

let yourThemesMenu: ActionMenu | null = null;

function refreshYourThemesMenu(): void {
  void yourThemesMenu?.refresh();
}

function createYourThemesRow(theme: InstalledStoreTheme, isActive: boolean): HTMLElement {
  const row = element("span", "your-themes-item");

  const info = element("span", "your-themes-item-info");

  const titleRow = element("span", "your-themes-item-title-row");
  const title = element("span", "your-themes-item-title", theme.title);
  titleRow.appendChild(title);
  if (theme.source === "url") {
    titleRow.appendChild(createGitHubBadge("ui-badge", theme.sourceUrl || t("marketplace_installedFrom", theme.repo)));
  }

  const meta = element(
    "span",
    "your-themes-item-meta",
    t("marketplace_byline", [formatCreators(theme.creators), theme.version])
  );
  info.append(titleRow, meta);
  row.appendChild(info);

  if (isActive) {
    const active = element("span", "ui-badge ui-badge--success", t("marketplace_active"));
    row.appendChild(active);
  }
  return row;
}

async function yourThemesItems(): Promise<ActionMenuItem[]> {
  const [installed, storedActiveThemeId, activeThemeId] = await Promise.all([
    getCompatibleInstalledThemes(),
    getActiveStoreTheme(),
    getAppliedStoreThemeId(),
  ]);

  if (storedActiveThemeId && storedActiveThemeId !== activeThemeId) {
    await clearActiveStoreTheme();
  }

  return installed.map(theme => {
    const { id } = theme;
    const isActive = id === activeThemeId;
    return {
      label: isActive ? t("marketplace_themeActiveLabel", theme.title) : theme.title,
      key: id,
      content: createYourThemesRow(theme, isActive),
      onSelect: () => void handleApplyTheme(id),
    };
  });
}

const installToastId = (themeId: string): string => `install:${themeId}`;

function showInstalledToast(message: string, installedTheme: InstalledStoreTheme): void {
  const { id } = installedTheme;
  toast.success(message, {
    id: installToastId(id),
    action: { label: t("marketplace_apply"), onClick: () => void handleApplyTheme(id) },
  });
}

function showRemovedToast(theme: StoreTheme): void {
  toast.dismiss(installToastId(theme.id));
  toast.success(t("marketplace_alert_removed", theme.title));
}

async function handleApplyTheme(id: string, button?: HTMLButtonElement): Promise<void> {
  if (button) button.disabled = true;
  let applied = false;
  try {
    const installed = await getInstalledTheme(id);
    if (!installed) {
      if (button) return;
      throw new Error("Theme is no longer installed");
    }
    if (!(await applyStoreThemeComplete(installed))) return;

    toast.success(t("builtin_applied", installed.title));
    yourThemesMenu?.close();
    await refreshStoreCards();

    const detailApplyBtn = document.getElementById("detail-apply-btn") as HTMLButtonElement | null;
    if (detailApplyBtn && detailApplyBtn.style.display !== "none") {
      setApplyButtonState(detailApplyBtn, true, currentDetailTheme?.id === id, "A");
    }
    applied = true;
  } catch (err) {
    errorStore("Failed to apply theme:", err);
    toast.error(t("marketplace_applyFailed"));
  } finally {
    if (!applied && button) button.disabled = false;
  }
}

function resetFilters(): void {
  currentFilters = { ...DEFAULT_FILTERS };

  const searchInput = document.getElementById("store-search-input") as HTMLInputElement;
  if (searchInput) searchInput.value = "";

  const ratingSortRadio = document.querySelector('input[name="store-filter-sort"][value="rating"]') as HTMLInputElement;
  if (ratingSortRadio) ratingSortRadio.checked = true;

  const allRadio = document.querySelector('input[name="store-filter-show"][value="all"]') as HTMLInputElement;
  if (allRadio) allRadio.checked = true;

  updateSortChipsUI(false);
}

async function refreshStoreCards(): Promise<void> {
  if (!document.getElementById("store-modal-grid")) return;
  invalidateInstallations();
  await ensureInstallations();
}

function setupYourThemesButton(): void {
  const btn = document.getElementById("your-themes-btn");
  if (!btn) return;
  yourThemesMenu = createActionMenu(btn, {
    label: t("options_themes_installedThemes"),
    className: "your-themes-menu",
    emptyLabel: t("marketplace_noThemesInstalled"),
    items: yourThemesItems,
  });
}
