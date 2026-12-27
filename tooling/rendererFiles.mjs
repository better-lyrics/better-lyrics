import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

// Older releases ship just the main module. Resolve optional files beside it
// so a local build never borrows assets from the installed version.
export function rendererFiles(wasm) {
  const files = [["wasm/renderer.wasm", wasm]];
  for (const file of ["background.js", "background-gl.js"]) {
    const path = join(dirname(wasm), "../dist", file);
    if (existsSync(path)) files.push([`wasm/${file}`, path]);
  }
  const dictionaries = join(dirname(wasm), "dictionaries");
  if (existsSync(dictionaries)) {
    files.push(["fonts/lyrics/UNICODE-LICENSE.txt", join(dictionaries, "UNICODE-LICENSE.txt")]);
    for (const name of ["cjdict", "thaidict", "khmerdict", "laodict", "burmesedict"]) {
      files.push([`fonts/lyrics/${name}.bin`, join(dictionaries, `${name}.bin`)]);
    }
  }
  const webgl = join(dirname(wasm), "webgl");
  if (existsSync(join(webgl, "braccato_gl.js"))) {
    for (const file of ["braccato_gl.js", "braccato_gl_bg.wasm"]) {
      files.push([`wasm/${file}`, join(webgl, file)]);
    }
  }
  return files;
}
