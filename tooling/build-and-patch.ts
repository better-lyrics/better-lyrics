import { execFileSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SOURCEMAPS_STAGING_ROOT } from "./sourcemap-utils.js";

const browsers = ["chrome", "edge", "firefox"];

try {
  rmSync(SOURCEMAPS_STAGING_ROOT, { recursive: true, force: true });

  execFileSync("extension", ["build", "--browser", "all", "--polyfill"], {
    stdio: "inherit",
    env: { ...process.env, SOURCEMAPS_ENABLED: "true" },
  });

  console.log("Removing store-forbidden fields (key, update_url) from manifest.json for edge...");
  const manifestPath = join("dist", "edge", "manifest.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf-8"));
  delete manifest.key;
  delete manifest.update_url;
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

  execFileSync("tsx", ["tooling/patch-sourcemaps.ts", ...browsers], { stdio: "inherit" });
  execFileSync("tsx", ["tooling/upload-sourcemaps.ts", ...browsers], { stdio: "inherit" });
} catch (error) {
  console.error("Build and patch process failed:", error);
  process.exit(1);
}
