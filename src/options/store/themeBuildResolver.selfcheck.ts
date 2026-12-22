import assert from "node:assert/strict";
import type { ThemeBuild } from "./types";

// The resolver transitively imports @constants, which reads chrome.runtime at load.
// Provide a minimal stub so this self-check runs standalone under tsx.
const globalRecord = globalThis as unknown as Record<string, unknown>;
if (!globalRecord.chrome) {
  globalRecord.chrome = {
    runtime: { getManifest: () => ({ version: "3.2.0.0", externally_connectable: { matches: [] } }) },
  };
}

const {
  resolveBuildForVersion,
  isAnyBuildCompatible,
  isThemeCompatible,
  compareExtensionVersions,
  lowestBuildFloor,
  isOlderBuild,
  isVersionCompatible,
  isCanaryVersion,
} = await import("./themeBuildResolver");

function build(version: string, minVersion: string): ThemeBuild {
  return {
    version,
    minVersion,
    path: `themes/example/v/${version}`,
    integrity: `sha256-${version}`,
  };
}

assert.equal(compareExtensionVersions("3.2.0", "3.2.0.0"), 0);
assert.equal(compareExtensionVersions("3.2.0.0", "3.2.0"), 0);
for (const previous of ["", "3.1.0.3", "3.1.9", "3.1.9.0", "3.1.9.8"]) {
  assert.equal(isVersionCompatible(previous, "3.2.0.0"), false);
  assert.equal(isVersionCompatible("3.2.0", previous), false);
}
assert.equal(isVersionCompatible("3.2.0", "3.2.0.0"), true);
assert.equal(isVersionCompatible("3.2.0.0", "3.2.0"), true);
assert.equal(isVersionCompatible("3.2.0", "3.2.1"), true);
assert.equal(isVersionCompatible("3.2.1", "3.2.1"), true);

const nativeBuilds = [build("3", "3.2.0.2"), build("2", "3.2.0.1"), build("1", "3.2.0")];
assert.equal(resolveBuildForVersion(nativeBuilds, "3.2.0")?.version, "3");
assert.equal(resolveBuildForVersion(nativeBuilds, "3.2.0.0")?.version, "3");
assert.equal(resolveBuildForVersion(nativeBuilds, "3.2.0.1-canary")?.version, "2");
assert.equal(isVersionCompatible("3.2.0", "3.2.0.1"), true);
assert.equal(isVersionCompatible("3.2.0.0", "3.2.0.1"), true);
assert.ok(compareExtensionVersions("3.2.0", "3.2.0.1") > 0);

const saved = [{ minVersion: "3.2.0.5" }, { minVersion: "3.2.0" }, { minVersion: "3.2.1" }, {}];
assert.deepEqual(saved.filter(isThemeCompatible), [saved[0], saved[1]]);
const registry = { builds: [build("3", "3.2.1"), build("1", "3.1.0.3")] };
assert.equal(isThemeCompatible(registry), false);
registry.builds.push(build("2", "3.2.0"));
assert.equal(isThemeCompatible(registry), true);
assert.equal(resolveBuildForVersion(registry.builds, "3.2.0.0")?.version, "2");

// Happy path: picks the highest build whose minVersion the extension satisfies.
{
  const builds: ThemeBuild[] = [build("6.0.0", "5.4.0"), build("5.0.0", "5.0.0"), build("4.0.0", "4.0.0")];
  const resolved = resolveBuildForVersion(builds, "5.3.2");
  assert.equal(resolved?.version, "5.0.0", "should pick highest build the extension satisfies");
}

// Extension is new enough for the latest build.
{
  const builds: ThemeBuild[] = [build("6.0.0", "5.4.0"), build("5.0.0", "5.0.0")];
  const resolved = resolveBuildForVersion(builds, "5.5.0");
  assert.equal(resolved?.version, "6.0.0", "should pick the newest build when extension satisfies it");
}

// Equality boundary: minVersion exactly equal to extension version qualifies.
{
  const builds: ThemeBuild[] = [build("5.0.0", "5.3.2")];
  const resolved = resolveBuildForVersion(builds, "5.3.2");
  assert.equal(resolved?.version, "5.0.0", "equal minVersion should qualify");
}

// Mixed 3-part vs 4-part versions: missing parts treated as zero.
{
  const builds: ThemeBuild[] = [build("5.0.0.1", "5.3.2.0"), build("4.5.0", "5.0")];
  const resolved = resolveBuildForVersion(builds, "5.3.2");
  assert.equal(resolved?.version, "5.0.0.1", "should tolerate 3-part vs 4-part version comparison");
}

{
  assert.equal(isVersionCompatible("5.4.0.8", "5.4.0"), true, "release 5.4.0 outranks canary 5.4.0.8 floor");
  assert.equal(isVersionCompatible("5.4.0.8", "5.4.0.3"), false, "canary 5.4.0.3 is below a 5.4.0.8 floor");
  assert.equal(isVersionCompatible("5.4.0.8", "5.5.0"), true, "a later release satisfies a canary floor");
  assert.equal(isVersionCompatible("5.2.0.0", "5.2.0"), true, "trailing zeros do not lower precedence");
  assert.equal(isVersionCompatible("5.2.0", "5.2.0.0"), true, "trailing zeros do not raise the floor either");
  assert.equal(isVersionCompatible("3.3.0", "3.3.0.1"), true, "the first canary meets a three-part minimum");
  assert.equal(isVersionCompatible("5.4.0.10", "5.4.0.9"), false, "canary ordinals compare numerically");
  assert.equal(isVersionCompatible("5.3.3", "5.4.0.1"), true, "a canary still outranks the previous release");
  assert.equal(isVersionCompatible("5.0.5.6-canary", "5.0.5.6"), true, "a prerelease suffix is ignored");
}

{
  const lyricGlow: ThemeBuild[] = [build("4.4.1", "5.4.0.1")];
  assert.equal(resolveBuildForVersion(lyricGlow, "5.4.0")?.version, "4.4.1", "canary-floored theme resolves on stable");

  const wolfthee: ThemeBuild[] = [build("4.1.0", "5.4.0.1"), build("4.0.1", "5.0.5.6")];
  assert.equal(
    resolveBuildForVersion(wolfthee, "5.4.0")?.version,
    "4.1.0",
    "stable picks the latest, not the fallback"
  );
  assert.equal(resolveBuildForVersion(wolfthee, "5.3.3")?.version, "4.0.1", "an older release still gets the fallback");
}

{
  const descending: ThemeBuild[] = [build("4.0.0.1", "4.0.0"), build("4.0.0", "4.0.0")];
  assert.equal(
    resolveBuildForVersion(descending, "5.4.0")?.version,
    "4.0.0.1",
    "a 4th segment outranks its absence on the theme axis"
  );

  const ascending: ThemeBuild[] = [build("4.0.0", "4.0.0"), build("4.0.0.1", "4.0.0")];
  assert.equal(
    resolveBuildForVersion(ascending, "5.4.0")?.version,
    "4.0.0.1",
    "theme build ordering does not depend on input order"
  );

  const deep: ThemeBuild[] = [build("4.0.0.0.5", "4.0.0"), build("4.0.0", "4.0.0")];
  assert.equal(
    resolveBuildForVersion(deep, "5.4.0")?.version,
    "4.0.0.0.5",
    "segments past the 4th still compare positionally"
  );

  const tied: ThemeBuild[] = [
    { version: "4.0.0", minVersion: "4.0.0", path: "first", integrity: "sha256-first" },
    { version: "4.0.0", minVersion: "4.0.0", path: "second", integrity: "sha256-second" },
  ];
  assert.equal(resolveBuildForVersion(tied, "5.4.0")?.path, "second", "equal theme versions keep last-wins");
}

{
  assert.equal(isCanaryVersion("5.4.0.8"), true, "a non-zero 4th segment is a canary");
  assert.equal(isCanaryVersion("5.4.0"), false, "a three-part release is not a canary");
  assert.equal(isCanaryVersion("5.4.0.0"), false, "a zero 4th segment is not a canary");
  assert.equal(isCanaryVersion("5.4.0-dev (abc1234) 47"), false, "a nightly off a release is not a canary");
  assert.equal(isCanaryVersion("5.4.0.8-dev (abc1234) 47"), true, "a nightly off a canary is still a canary");
}

// No build qualifies: extension too old for every build.
{
  const builds: ThemeBuild[] = [build("6.0.0", "6.0.0"), build("5.0.0", "5.4.0")];
  const resolved = resolveBuildForVersion(builds, "5.3.2");
  assert.equal(resolved, null, "should return null when no build qualifies");
}

// Empty builds list.
{
  const resolved = resolveBuildForVersion([], "5.3.2");
  assert.equal(resolved, null, "empty builds should resolve to null");
}

// Highest qualifying chosen even when input is not sorted.
{
  const builds: ThemeBuild[] = [build("4.0.0", "4.0.0"), build("5.5.0", "5.0.0"), build("5.2.0", "5.0.0")];
  const resolved = resolveBuildForVersion(builds, "5.3.2");
  assert.equal(resolved?.version, "5.5.0", "unsorted input should still yield highest qualifying version");
}

// isAnyBuildCompatible: true when at least one build qualifies for the extension.
{
  const builds: ThemeBuild[] = [build("6.0.0", "5.4.0"), build("5.0.0", "5.0.0")];
  assert.equal(isAnyBuildCompatible(builds, "5.3.2"), true, "a qualifying build means compatible");
}

// isAnyBuildCompatible: false when the extension is too old for every build.
{
  const builds: ThemeBuild[] = [build("6.0.0", "6.0.0"), build("5.0.0", "5.4.0")];
  assert.equal(isAnyBuildCompatible(builds, "5.3.2"), false, "no qualifying build means incompatible");
}

// isAnyBuildCompatible: empty builds list is never compatible.
{
  assert.equal(isAnyBuildCompatible([], "5.3.2"), false, "empty builds is incompatible");
}

// lowestBuildFloor: the lowest-version build's minVersion (builds sorted version DESC).
{
  const builds: ThemeBuild[] = [build("3.0.0", "2.4.0"), build("2.0.0", "2.0.0"), build("1.0.0", "1.0.0")];
  assert.equal(lowestBuildFloor(builds), "1.0.0", "floor is the lowest-version build's minVersion");
}

// lowestBuildFloor: single build returns its own minVersion.
{
  const builds: ThemeBuild[] = [build("2.0.0", "1.5.0")];
  assert.equal(lowestBuildFloor(builds), "1.5.0", "single build floor is its minVersion");
}

// lowestBuildFloor: empty builds returns null.
{
  assert.equal(lowestBuildFloor([]), null, "empty builds has no floor");
}

// isOlderBuild: resolved version differs from the latest build.
{
  const builds: ThemeBuild[] = [build("3.0.0", "2.4.0"), build("2.0.0", "2.0.0")];
  assert.equal(isOlderBuild("2.0.0", builds), true, "resolved below latest is an older build");
}

// isOlderBuild: resolved version equals the latest build.
{
  const builds: ThemeBuild[] = [build("3.0.0", "2.4.0"), build("2.0.0", "2.0.0")];
  assert.equal(isOlderBuild("3.0.0", builds), false, "resolved on latest is not an older build");
}

// isOlderBuild: empty builds is never an older build.
{
  assert.equal(isOlderBuild("1.0.0", []), false, "empty builds cannot be older");
}

console.log("themeBuildResolver self-check passed");
