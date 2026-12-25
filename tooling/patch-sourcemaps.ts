import { DEFAULT_SOURCEMAPS_BASE_URL, getSourcemapBuildIdentity, stageBrowserSourcemaps } from "./sourcemap-utils.js";

const browsers = process.argv.slice(2);
if (!browsers.length) {
  console.error("Browser argument is missing.");
  process.exit(1);
}

const identity = getSourcemapBuildIdentity();
for (const browser of browsers) {
  const staged = stageBrowserSourcemaps({
    browser,
    versionWithHash: identity.versionWithHash,
    baseUrl: process.env.SOURCEMAPS_BASE_URL || DEFAULT_SOURCEMAPS_BASE_URL,
    keyPrefix: process.env.SOURCEMAPS_KEY_PREFIX,
  });

  console.log(`Staged and patched ${staged.length} sourcemap(s) for ${browser}.`);
}
