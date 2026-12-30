import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { BrainDiagnosticEntry } from "@wendoo/bridge-app";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BrainDiagnosticsList } from "./BrainDiagnostics";

function diagnostic(index: number): BrainDiagnosticEntry {
  return { code: 1008, location: `Page 1/Rule ${index + 1}`, message: `message ${index}` };
}

describe("BrainDiagnosticsList", () => {
  test("renders every diagnostic as its own row inside the scroll region", () => {
    const diagnostics = [0, 1, 2, 3, 4, 5].map(diagnostic);
    const markup = renderToStaticMarkup(createElement(BrainDiagnosticsList, { diagnostics }));
    assert.match(markup, /data-testid="brain-diagnostics"/);
    const rows = markup.match(/data-testid="brain-diagnostic-row"/g) ?? [];
    assert.equal(rows.length, 6, "every diagnostic renders as a row; overflow scrolls within the region");
  });

  test("renders each diagnostic's location and message", () => {
    const markup = renderToStaticMarkup(createElement(BrainDiagnosticsList, { diagnostics: [diagnostic(0)] }));
    assert.match(markup, /Page 1\/Rule 1/);
    assert.match(markup, /message 0/);
  });
});
