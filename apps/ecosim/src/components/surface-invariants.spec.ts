import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

function componentSource(name: string): string {
  return readFileSync(fileURLToPath(new URL(`./${name}`, import.meta.url)), "utf8");
}

/** Every index `pattern` matches in `source`. */
function indexesOf(source: string, pattern: RegExp): number[] {
  return [...source.matchAll(new RegExp(pattern, "g"))].map((match) => match.index ?? -1);
}

/**
 * Diagnostic-payload accesses of the install report. The toast path presents
 * through the shared presenter, whose payloads carry no diagnostics, so the
 * component never reads the report's problem lists.
 */
const REPORT_DIAGNOSTIC_ACCESSES = [/outcome\.newProblems/, /outcome\.resolvedProblems/, /typecheckResult/i];

describe("the extension toast path consumes no brain-diagnostic state", () => {
  test("Sidebar.tsx references no diagnostic payload of the install report", () => {
    const source = componentSource("Sidebar.tsx");
    for (const identifier of REPORT_DIAGNOSTIC_ACCESSES) {
      assert.doesNotMatch(source, identifier);
    }
  });
});

/**
 * `services/assistant-panel-standing.spec.ts` pins what each change does to the
 * panel and to the count of the person's own opens. These pin where App.tsx
 * makes each change, which decides whose doing it is.
 */
describe("the assistant region opens and takes the keyboard only when it should", () => {
  const appSource = readFileSync(fileURLToPath(new URL("../App.tsx", import.meta.url)), "utf8");

  /** Asserts that App.tsx names `change` once outside its imports, between `start` and the next `end`. */
  function assertOnlyWithin(change: string, start: string, end: string): void {
    const uses = indexesOf(appSource, new RegExp(`\\b${change}\\b(?!,\\n)`));
    const from = appSource.indexOf(start);
    const to = appSource.indexOf(end, from);
    assert.ok(from >= 0 && to >= 0, `App.tsx holds ${start}`);
    assert.equal(uses.length, 1, `${change} is used in one place`);
    assert.ok(uses[0] > from && uses[0] < to, `${change} stands in ${start}`);
  }

  test("App.tsx counts an open as the person's nowhere but in the region's toggle", () => {
    assertOnlyWithin(
      "panelToggledByPerson",
      "const toggleAssistant = useCallback(",
      "[brainId, onPanelStandingChange]"
    );
  });

  test("App.tsx starts the count over for the brain the editor stands, so a restored open takes no keyboard", () => {
    assert.match(appSource, /onPanelStandingChange\(panelAtBrainChange\);\s*\}, \[brainId, onPanelStandingChange\]\);/);
  });

  // A provider that comes or goes under an open editor leaves the region as it
  // stands, so the provider in use is read as the editor opens and is not followed.
  test("App.tsx reads the provider in use nowhere but where the editor opens", () => {
    assertOnlyWithin("panelAtEditorOpening", "const handleEditBrain = useCallback(", "[assistant, store]");
    assertOnlyWithin("inUse", "const handleEditBrain = useCallback(", "[assistant, store]");
  });

  test("App.tsx hands the count to the region's tenant", () => {
    assert.match(appSource, /opensByPerson=\{assistantOpensByPerson\}/);
  });

  test("AssistantSidePanel.tsx hands the count on to the conversation surface", () => {
    assert.match(componentSource("AssistantSidePanel.tsx"), /opensByPerson=\{opensByPerson\}/);
  });
});

describe("the brain the assistant panel draws and navigates against", () => {
  const panelSource = componentSource("AssistantSidePanel.tsx");

  test("AssistantSidePanel.tsx builds the places from the brain the editor stands", () => {
    assert.match(panelSource, /brainPlacesOf\(edited, workspaces\)/);
  });

  test("AssistantSidePanel.tsx hands those places to the conversation surface", () => {
    assert.match(panelSource, /brainPlaces=\{brainPlaces\}/);
  });
});
