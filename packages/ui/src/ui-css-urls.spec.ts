/**
 * Pins that `ui.css` is self-contained: an app serves the shared styles offline
 * and under a content policy that admits its own files alone, so every url the
 * stylesheet names is a file of this package.
 */

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const uiCssUrl = new URL("./ui.css", import.meta.url);
const uiCss = readFileSync(fileURLToPath(uiCssUrl), "utf8");

test("every url in ui.css names a file of the package", () => {
  const urls = Array.from(uiCss.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g), (match) => match[1]);
  assert.ok(urls.length > 0, "ui.css names its font files");
  for (const url of urls) {
    assert.match(url, /^\.\//, `${url} is relative to ui.css`);
    assert.ok(existsSync(fileURLToPath(new URL(url, uiCssUrl))), `${url} exists`);
  }
});

test("ui.css imports no other stylesheet", () => {
  assert.doesNotMatch(uiCss, /@import\b/);
});
