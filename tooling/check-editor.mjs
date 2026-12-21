import assert from "node:assert/strict";
import { resolve } from "node:path";
import { chromium } from "playwright-core";

const extension = resolve("dist/chrome");
const browser = await chromium.launchPersistentContext("", {
  executablePath: process.env.CHROME_PATH || chromium.executablePath(),
  headless: true,
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
});
try {
  const worker = browser.serviceWorkers()[0] ?? await browser.waitForEvent("serviceworker");
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.goto(`chrome-extension://${new URL(worker.url()).host}/pages/standalone-editor.html`);
  const editor = page.locator(".cm-content");
  await editor.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(`@lyrics {
  @keyframes lift {
    from { translate-y: 0; }
    to { translate-y: -0.1em; }
  }
  word {
    pulse { attack: 180ms; }
  }
  letter {
    animation: lift when(letter.duration > 80);
    animation-timeline: highlight.progress;
  }
}`);
  const docs = page.locator(".lyrics-docs");
  await editor.getByText("attack", { exact: true }).hover();
  await docs.filter({ hasText: "peak pulse" }).waitFor();
  await page.mouse.move(0, 0);
  await docs.waitFor({ state: "hidden" });
  await editor.getByText("lift", { exact: true }).last().hover();
  await docs.filter({ hasText: "Defined on line 2" }).waitFor();
  await page.mouse.move(0, 0);
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Home");
  await page.keyboard.insertText("    opacity: letter.d");
  await page.keyboard.press("Control+Space");
  await page.getByRole("listbox").getByText("letter.duration").waitFor();
  await docs.filter({ hasText: "syllable.duration" }).waitFor();
  await page.keyboard.press("Escape");
  await page.keyboard.insertText("uration / (500 * letter.count);\n");
  await page.locator(".cm-lintRange-error").filter({ hasText: "letter.count" }).first().hover();
  await page.locator(".cm-diagnosticAction").filter({ hasText: "syllable.letters" }).click();
  assert.ok((await editor.innerText()).includes("letter.duration / (500 * syllable.letters)"));
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText("@lyrics { @keyframes _Lift2 { to { scale: 1; } } letter { animation: _Li");
  await page.keyboard.press("Control+Space");
  await page.getByRole("listbox").getByText("_Lift2").click();
  assert.ok((await editor.innerText()).trimEnd().endsWith("animation: _Lift2"));
} finally {
  await browser.close();
}
