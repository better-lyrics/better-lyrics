import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
registerHooks({
  load(url, context, next) {
    if (!url.endsWith("/playwright-core/lib/coreBundle.js")) return next(url, context);
    const bundle = readFileSync(new URL(url), "utf8");
    const enable = '.send("Emulation.setFocusEmulationEnabled", { enabled: true })';
    if (!bundle.includes(enable)) throw Error("Check Playwright focus emulation before measuring hidden tabs");
    return {
      source: bundle.replace(enable, enable.replace("true", "false")),
      shortCircuit: true,
      format: "commonjs",
    };
  },
});
