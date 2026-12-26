import { strict as assert } from "node:assert";
import { guardContentScriptGpu } from "@core/browser";

const gpu = {
  wgslLanguageFeatures: {
    values() {
      throw new Error("Xray wrapping of iterators not supported.");
    },
  },
};
const page = { navigator: { gpu } };
const sandbox = { wrappedJSObject: page, navigator: Object.create(page.navigator) };
guardContentScriptGpu(sandbox);
assert.equal(sandbox.navigator.gpu, undefined);
assert.equal(page.navigator.gpu, gpu);
