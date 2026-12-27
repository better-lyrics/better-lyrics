import { NATIVE_LAYOUT_VERSION } from "@/options/store/nativeLayout";
import type { ThemeBuild } from "./types";
import { warnStore } from "@core/logger";

function parseVersionParts(version: string): number[] {
  const cleanVersion = version.replace(/-.*$/, "");
  return cleanVersion.split(".").map(part => {
    const num = parseInt(part, 10);
    if (isNaN(num)) {
      warnStore(`Non-numeric version part "${part}" in "${version}", treating as 0`);
      return 0;
    }
    return num;
  });
}

const nativeLayout = parseVersionParts(NATIVE_LAYOUT_VERSION);
let runningVersion: number[] | undefined;

function compareParts(a: number[], b: number[], length = Math.max(a.length, b.length)): number {
  for (let i = 0; i < length; i++) {
    const left = a[i] ?? 0;
    const right = b[i] ?? 0;
    if (left !== right) return left - right;
  }
  return 0;
}

// A stable release outranks every canary of that release.
export function compareExtensionVersions(a: string, b: string): number {
  const partsA = parseVersionParts(a);
  const partsB = parseVersionParts(b);
  const releaseOrder = compareParts(partsA, partsB, 3);
  if (releaseOrder !== 0) return releaseOrder;

  const canaryA = partsA[3] ?? 0;
  const canaryB = partsB[3] ?? 0;

  if (canaryA === canaryB) return 0;
  if (!canaryA) return 1;
  if (!canaryB) return -1;
  return canaryA - canaryB;
}

export function isCanaryVersion(version: string): boolean {
  return Boolean(parseVersionParts(version)[3]);
}

export function targetsOldLayout(minVersion?: string): boolean {
  return !minVersion || compareParts(parseVersionParts(minVersion), nativeLayout) < 0;
}

function meetsMinimum(running: number[], minVersion?: string): boolean {
  if (!minVersion) return false;
  const minimum = parseVersionParts(minVersion);
  if (compareParts(minimum, nativeLayout) < 0) return false;
  const releaseOrder = compareParts(running, minimum, 3);
  if (releaseOrder !== 0) return releaseOrder > 0;

  return !running[3] || running[3] >= (minimum[3] ?? 0);
}

export function isVersionCompatible(themeMinVersion: string, extensionVersion: string): boolean {
  return meetsMinimum(parseVersionParts(extensionVersion), themeMinVersion);
}

export function isThemeCompatible(theme: { minVersion?: string; builds?: ThemeBuild[] }): boolean {
  const running = (runningVersion ??= parseVersionParts(chrome.runtime.getManifest().version));
  return theme.builds?.length
    ? theme.builds.some(build => meetsMinimum(running, build.minVersion))
    : meetsMinimum(running, theme.minVersion);
}

export function resolveBuildForVersion(builds: ThemeBuild[], extensionVersion: string): ThemeBuild | null {
  const running = parseVersionParts(extensionVersion);
  let best: ThemeBuild | null = null;
  let bestVersion: number[] | undefined;

  for (const candidate of builds) {
    if (!meetsMinimum(running, candidate.minVersion)) continue;
    const version = parseVersionParts(candidate.version);
    if (!bestVersion || compareParts(version, bestVersion) >= 0) {
      best = candidate;
      bestVersion = version;
    }
  }

  return best;
}

/**
 * A theme is usable when at least one of its builds qualifies for the extension version.
 */
export function isAnyBuildCompatible(builds: ThemeBuild[], extensionVersion: string): boolean {
  const running = parseVersionParts(extensionVersion);
  return builds.some(build => meetsMinimum(running, build.minVersion));
}

/**
 * The lowest minVersion floor across all builds. Builds are sorted version DESC,
 * so the lowest-version build (last entry) carries the lowest floor.
 * Returns null when there are no builds (caller falls back to the legacy minVersion).
 */
export function lowestBuildFloor(builds: ThemeBuild[]): string | null {
  if (builds.length === 0) return null;
  return builds[builds.length - 1].minVersion;
}

/**
 * True when the locally resolved build is not the latest published build.
 * Builds are sorted version DESC, so builds[0] is the latest.
 */
export function isOlderBuild(resolvedVersion: string, builds: ThemeBuild[]): boolean {
  if (builds.length === 0) return false;
  return resolvedVersion !== builds[0].version;
}
