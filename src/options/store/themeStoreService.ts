import { fetchWithTimeout } from "@utils";
import { THEME_DISCUSSIONS_URL, THEME_REGISTRY_URL } from "@constants";
import { isThemeCompatible, isVersionCompatible, resolveBuildForVersion } from "@/options/store/themeBuildResolver";
import { resolveThemeBuild } from "./themeStoreApi";
import type {
  InstalledStoreTheme,
  LockfileEntry,
  PermissionStatus,
  StoreTheme,
  StoreThemeMetadata,
  ThemeLockfile,
  ThemeValidationResult,
} from "./types";
import { warnStore } from "@core/logger";

const EXTENSION_VERSION = chrome.runtime.getManifest().version;

interface BranchCacheEntry {
  branch: string;
  timestamp: number;
}

const BRANCH_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const repoBranchCache = new Map<string, BranchCacheEntry>();

const ALLOWED_IMAGE_EXTENSIONS = /\.(png|jpe?g|gif|webp)$/i;

function themeFromMetadata(
  metadata: StoreThemeMetadata,
  descriptionMd: string | null,
  repo: string,
  baseUrl: string,
  cssUrl: string
): StoreTheme {
  const imageUrls = (metadata.images ?? [])
    .filter(filename => ALLOWED_IMAGE_EXTENSIONS.test(filename))
    .map(filename => `${baseUrl}images/${filename}`);
  if (!imageUrls.length) imageUrls.push(`${baseUrl}cover.png`);
  return {
    ...metadata,
    description: descriptionMd ?? metadata.description ?? "",
    repo,
    coverUrl: imageUrls[0],
    imageUrls,
    cssUrl,
  };
}

function getRawGitHubUrl(repo: string, branch: string, path: string, bustCache = true): string {
  const base = `https://raw.githubusercontent.com/${repo}/${branch}/${path}`;
  return bustCache ? `${base}?t=${Date.now()}` : base;
}

async function getDefaultBranch(repo: string, testFile = "metadata.json"): Promise<string> {
  const cached = repoBranchCache.get(repo);
  if (cached && Date.now() - cached.timestamp < BRANCH_CACHE_TTL_MS) {
    return cached.branch;
  }

  try {
    const response = await fetchWithTimeout(
      `https://api.github.com/repos/${repo}`,
      { headers: { Accept: "application/vnd.github.v3+json" } },
      5000
    );

    if (response.ok) {
      const data = await response.json();
      const branch = data.default_branch || "main";
      repoBranchCache.set(repo, { branch, timestamp: Date.now() });
      return branch;
    }
  } catch (err) {
    warnStore("GitHub API failed, falling back to branch testing:", err);
  }

  for (const branch of ["master", "main"]) {
    if (await checkFileExists(getRawGitHubUrl(repo, branch, testFile, false))) {
      repoBranchCache.set(repo, { branch, timestamp: Date.now() });
      return branch;
    }
  }

  return "main";
}

export async function checkUrlInstallPermissions(): Promise<PermissionStatus> {
  return { granted: true, canRequest: true };
}

export async function requestUrlInstallPermissions(): Promise<boolean> {
  return true;
}

function getLegacyRegistryPath(themeId: string): string {
  return `themes/${themeId}`;
}

function getRegistryFileUrl(basePath: string, file: string): string {
  return `${THEME_REGISTRY_URL}/${basePath}/${file}`;
}

function getLockfileUrl(): string {
  return `${THEME_REGISTRY_URL}/index.lock.json`;
}

async function fetchThemeLockfile(): Promise<ThemeLockfile> {
  const url = `${getLockfileUrl()}?t=${Date.now()}`;
  const response = await fetchWithTimeout(url, { cache: "no-store" });

  if (!response.ok) {
    throw new Error(`Failed to fetch theme lockfile: ${response.status}`);
  }

  return response.json();
}

function fetchRegistryMetadata(themeId: string, basePath: string): Promise<StoreThemeMetadata> {
  return fetchMetadata(themeId, getRegistryFileUrl(basePath, "metadata.json"));
}

async function fetchMetadata(themeId: string, url: string): Promise<StoreThemeMetadata> {
  const response = await fetchWithTimeout(url, { cache: "no-store" });

  if (!response.ok) {
    throw new Error(`Failed to fetch metadata for ${themeId}: ${response.status}`);
  }

  return response.json();
}

async function fetchDescription(url: string): Promise<string | null> {
  try {
    const response = await fetchWithTimeout(url, { cache: "no-store" });
    if (!response.ok) return null;
    return response.text();
  } catch (err) {
    warnStore("Failed to fetch theme description:", err);
    return null;
  }
}

/**
 * Local-only resolution used by the listing path: never hits store-api.
 * Order: local builds[] from the lockfile entry, then legacy latest.
 */
function resolveRegistryPathLocal(lockEntry: LockfileEntry): { path: string; integrity?: string } {
  if (lockEntry.builds && lockEntry.builds.length > 0) {
    const localResolved = resolveBuildForVersion(lockEntry.builds, EXTENSION_VERSION);
    if (localResolved) {
      return { path: localResolved.path, integrity: localResolved.integrity };
    }
  }

  return { path: getLegacyRegistryPath(lockEntry.id), integrity: lockEntry.integrity };
}

/**
 * Authoritative resolution used by the install/update path.
 * Order: store-api /resolve, then local builds[] from the lockfile entry, then legacy latest.
 */
async function resolveRegistryPathAuthoritative(
  lockEntry: LockfileEntry
): Promise<{ path: string; integrity?: string }> {
  const apiResolved = await resolveThemeBuild(lockEntry.id, EXTENSION_VERSION);
  if (apiResolved && isVersionCompatible(apiResolved.minVersion, EXTENSION_VERSION)) {
    return { path: apiResolved.path, integrity: apiResolved.integrity };
  }

  return resolveRegistryPathLocal(lockEntry);
}

interface RegistryFileUrls {
  cssUrl: string;
  registryPath: string;
  integrity?: string;
}

/**
 * Derives the stylesheet URL and base path for a resolved registry build.
 * Shared by the listing render and the install-time re-derivation.
 */
async function deriveRegistryFileUrls(basePath: string, integrity?: string): Promise<RegistryFileUrls> {
  const rics = getRegistryFileUrl(basePath, "style.rics");
  const cssUrl = (await checkFileExists(rics)) ? rics : getRegistryFileUrl(basePath, "style.css");
  return { cssUrl, registryPath: basePath, integrity };
}

/**
 * Install-time resolution for a registry theme. Calls the authoritative store-api /resolve first
 * (falling back to local builds[] then legacy), then re-derives the stylesheet URL from that
 * path so install uses the build chosen at install time rather than the listing-time URLs.
 */
export async function resolveRegistryInstallUrls(theme: StoreTheme): Promise<RegistryFileUrls> {
  const lockEntry: LockfileEntry = {
    repo: theme.repo,
    id: theme.id,
    version: theme.version,
    commit: theme.commit ?? "",
    integrity: theme.integrity ?? "",
    locked: theme.locked ?? "",
    builds: theme.builds,
  };

  const { path: basePath, integrity } = await resolveRegistryPathAuthoritative(lockEntry);
  return deriveRegistryFileUrls(basePath, integrity);
}

async function fetchFullThemeFromRegistry(lockEntry: LockfileEntry): Promise<StoreTheme> {
  const themeId = lockEntry.id;

  const { path: basePath, integrity } = resolveRegistryPathLocal(lockEntry);

  const [metadata, descriptionMd] = await Promise.all([
    fetchRegistryMetadata(themeId, basePath),
    fetchDescription(getRegistryFileUrl(basePath, "DESCRIPTION.md")),
  ]);

  const { cssUrl } = await deriveRegistryFileUrls(basePath);
  const builds = lockEntry.builds;
  const latestBuild = builds?.[0];

  return {
    ...themeFromMetadata(metadata, descriptionMd, lockEntry.repo, getRegistryFileUrl(basePath, ""), cssUrl),
    version: metadata.version ?? lockEntry.version,
    commit: lockEntry.commit,
    locked: lockEntry.locked,
    registryPath: basePath,
    integrity,
    builds,
    latestVersion: latestBuild?.version,
    latestMinVersion: latestBuild?.minVersion,
    discussionUrl: lockEntry.discussion ? `${THEME_DISCUSSIONS_URL}/${lockEntry.discussion}` : undefined,
  };
}

export async function fetchThemeCSS(repo: string, branchOverride?: string): Promise<{ css: string; isRics: boolean }> {
  const branch = branchOverride ?? (await getDefaultBranch(repo));

  const ricsUrl = getRawGitHubUrl(repo, branch, "style.rics");
  const ricsResponse = await fetchWithTimeout(ricsUrl, { cache: "no-store" }).catch(err => {
    warnStore("RICS fetch failed, trying CSS:", err);
    return null;
  });

  if (ricsResponse?.ok) {
    return { css: await ricsResponse.text(), isRics: true };
  }

  const cssUrl = getRawGitHubUrl(repo, branch, "style.css");
  const cssResponse = await fetchWithTimeout(cssUrl, { cache: "no-store" });

  if (!cssResponse.ok) {
    throw new Error(`Failed to fetch style file for ${repo}: no style.rics or style.css found`);
  }

  return { css: await cssResponse.text(), isRics: false };
}

async function checkFileExists(url: string): Promise<boolean> {
  try {
    const response = await fetchWithTimeout(url, { method: "HEAD" }, 5000);
    return response.ok;
  } catch (err) {
    warnStore("File existence check failed:", err);
    return false;
  }
}

export async function fetchFullTheme(
  repo: string,
  branchOverride: string | undefined,
  shouldUpdate: (metadata: StoreThemeMetadata) => boolean
): Promise<StoreTheme | null> {
  const branch = branchOverride ?? (await getDefaultBranch(repo));
  const metadata = await fetchMetadata(repo, getRawGitHubUrl(repo, branch, "metadata.json"));
  if (!shouldUpdate(metadata)) return null;

  const baseUrl = getRawGitHubUrl(repo, branch, "", false);
  const ricsUrl = `${baseUrl}style.rics`;
  const [descriptionMd, hasRics] = await Promise.all([
    fetchDescription(getRawGitHubUrl(repo, branch, "DESCRIPTION.md")),
    checkFileExists(ricsUrl),
  ]);
  return themeFromMetadata(metadata, descriptionMd, repo, baseUrl, hasRics ? ricsUrl : `${baseUrl}style.css`);
}

export async function fetchSingleStoreTheme(themeId: string): Promise<StoreTheme | null> {
  try {
    const lockfile = await fetchThemeLockfile();
    const entry = lockfile.themes.find(e => e.id === themeId);
    if (!entry) return null;
    return await fetchFullThemeFromRegistry(entry);
  } catch (err) {
    warnStore(`Failed to fetch single store theme ${themeId}:`, err);
    return null;
  }
}

function currentRegistryBuild(theme: InstalledStoreTheme, entry?: LockfileEntry): boolean {
  if (!entry?.commit || entry.commit !== theme.commit || entry.repo !== theme.repo) return false;
  if (!theme.version || !isThemeCompatible(theme)) return false;
  if (!entry.builds?.length) return entry.version === theme.version;

  // An extension update can make a newer build usable without changing the published commit.
  const build = resolveBuildForVersion(entry.builds, EXTENSION_VERSION);
  return build?.version === theme.version && build.minVersion === theme.minVersion;
}

/**
 * Supplying the installed themes enables a lockfile-only check for silent updates.
 * When uncertain, fetch the same public catalog for everyone so paths reveal no installed IDs.
 */
export async function fetchAllStoreThemes(installed?: InstalledStoreTheme[]): Promise<StoreTheme[]> {
  const registry = installed?.filter(theme => theme.source !== "url");
  if (registry?.length === 0) return [];

  const { themes: entries } = await fetchThemeLockfile();
  if (registry) {
    try {
      const byId = new Map(entries.map(entry => [entry.id, entry]));
      if (byId.size === entries.length && registry.every(theme => currentRegistryBuild(theme, byId.get(theme.id)))) {
        return [];
      }
    } catch (err) {
      warnStore("Cannot compare installed builds, checking the full catalog:", err);
    }
  }

  const themes: StoreTheme[] = [];
  const results = await Promise.allSettled(entries.map(fetchFullThemeFromRegistry));

  for (const result of results) {
    if (result.status === "fulfilled") {
      themes.push(result.value);
    } else {
      warnStore("Failed to fetch theme:", result.reason);
    }
  }

  return themes;
}

export async function fetchTopThemes(ids: string[], limit: number): Promise<StoreThemeMetadata[]> {
  const lock = await fetchThemeLockfile();
  const entries = new Map(lock.themes.map(entry => [entry.id, entry]));
  const themes: StoreThemeMetadata[] = [];
  let failed = false;
  let cursor = 0;
  while (cursor < ids.length && themes.length < limit) {
    const batch: Promise<StoreThemeMetadata>[] = [];
    while (cursor < ids.length && batch.length < limit) {
      const id = ids[cursor++];
      const entry = entries.get(id);
      if (!entry) continue;
      const path = entry.builds?.length
        ? resolveBuildForVersion(entry.builds, EXTENSION_VERSION)?.path
        : getLegacyRegistryPath(id);
      if (path !== undefined) batch.push(fetchRegistryMetadata(id, path));
    }
    for (const result of await Promise.allSettled(batch)) {
      if (result.status === "rejected") {
        failed = true;
      } else if (isVersionCompatible(result.value.minVersion, EXTENSION_VERSION)) {
        themes.push(result.value);
      }
    }
  }
  if (failed && !themes.length) throw new Error("Unable to load marketplace metadata");
  return themes.slice(0, limit);
}

export async function validateThemeRepo(repo: string, branchOverride?: string): Promise<ThemeValidationResult> {
  const errors: string[] = [];
  const missingFiles: string[] = [];
  const branch = branchOverride ?? (await getDefaultBranch(repo));

  const metadataUrl = getRawGitHubUrl(repo, branch, "metadata.json");
  if (!(await checkFileExists(metadataUrl))) {
    missingFiles.push("metadata.json");
    errors.push("Missing required file: metadata.json");
    return { valid: false, errors, missingFiles };
  }

  let metadata;
  try {
    metadata = await fetchMetadata(repo, metadataUrl);
  } catch (err) {
    errors.push(`Failed to parse metadata.json: ${err}`);
    return { valid: false, errors, missingFiles };
  }

  const ricsUrl = getRawGitHubUrl(repo, branch, "style.rics");
  const cssUrl = getRawGitHubUrl(repo, branch, "style.css");
  const hasRics = await checkFileExists(ricsUrl);
  if (!hasRics && !(await checkFileExists(cssUrl))) {
    missingFiles.push("style.rics or style.css");
    errors.push("Missing required file: style.rics or style.css");
    return { valid: false, errors, missingFiles };
  }

  const descriptionMd = await fetchDescription(getRawGitHubUrl(repo, branch, "DESCRIPTION.md"));

  if (!metadata.id) errors.push("metadata.json missing 'id' field");
  if (!metadata.title) errors.push("metadata.json missing 'title' field");
  if (!metadata.description && !descriptionMd) {
    errors.push("Theme must have either 'description' in metadata.json or a DESCRIPTION.md file");
  }
  if (!metadata.creators || metadata.creators.length === 0) {
    errors.push("metadata.json missing 'creators' field");
  }
  if (!metadata.minVersion) errors.push("metadata.json missing 'minVersion' field");
  if (!metadata.version) errors.push("metadata.json missing 'version' field");

  if (!metadata.images || metadata.images.length === 0) {
    const coverUrl = getRawGitHubUrl(repo, branch, "cover.png");
    const hasCover = await checkFileExists(coverUrl);
    if (!hasCover) {
      errors.push("Theme must have either cover.png or images in metadata (png, jpg, gif, webp)");
    }
  } else {
    const invalidImages = metadata.images.filter(f => !ALLOWED_IMAGE_EXTENSIONS.test(f));
    if (invalidImages.length > 0) {
      errors.push(`Invalid image format: ${invalidImages.join(", ")} (allowed: png, jpg, gif, webp)`);
    }
  }

  if (errors.length) return { valid: false, errors, missingFiles };
  const baseUrl = getRawGitHubUrl(repo, branch, "", false);
  const styleUrl = `${baseUrl}${hasRics ? "style.rics" : "style.css"}`;
  return {
    valid: true,
    errors,
    missingFiles,
    theme: themeFromMetadata(metadata, descriptionMd, repo, baseUrl, styleUrl),
  };
}

interface ParsedGitHubUrl {
  repo: string;
  branch?: string;
}

export function parseGitHubRepoUrl(input: string): ParsedGitHubUrl | null {
  const trimmed = input.trim();

  // Match: github.com/user/repo/tree/branch-name (with optional nested paths like feature/foo)
  const branchUrlMatch = trimmed.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/]+\/[^/]+)\/tree\/(.+?)\/?$/i);
  if (branchUrlMatch) {
    return {
      repo: branchUrlMatch[1],
      branch: branchUrlMatch[2],
    };
  }

  // Match: github.com/user/repo
  const fullUrlMatch = trimmed.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/]+\/[^/]+)\/?(?:\.git)?$/i);
  if (fullUrlMatch) {
    return { repo: fullUrlMatch[1].replace(/\.git$/, "") };
  }

  // Match: user/repo
  const shortMatch = trimmed.match(/^([^/]+\/[^/]+)$/);
  if (shortMatch && !trimmed.includes(" ") && !trimmed.includes(":")) {
    return { repo: shortMatch[1] };
  }

  return null;
}
