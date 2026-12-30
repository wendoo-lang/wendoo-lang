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
  test("LibrariesDialog.tsx references no diagnostic payload of the install report", () => {
    const source = componentSource("LibrariesDialog.tsx");
    for (const identifier of REPORT_DIAGNOSTIC_ACCESSES) {
      assert.doesNotMatch(source, identifier);
    }
  });
});

/**
 * `panel/panel-standing.spec.ts` of `@wendoo/assistant-panel` pins what each change does to the
 * panel and to the count of the person's own opens. These pin where ProjectView.tsx
 * makes each change, which decides whose doing it is.
 */
describe("the assistant region opens and takes the keyboard only when it should", () => {
  const viewSource = readFileSync(fileURLToPath(new URL("../ProjectView.tsx", import.meta.url)), "utf8");

  /** Asserts that ProjectView.tsx names `change` once outside its imports, between `start` and the next `end`. */
  function assertOnlyWithin(change: string, start: string, end: string): void {
    const uses = indexesOf(viewSource, new RegExp(`\\b${change}\\b(?!,\\n)`));
    const from = viewSource.indexOf(start);
    const to = viewSource.indexOf(end, from);
    assert.ok(from >= 0 && to >= 0, `ProjectView.tsx holds ${start}`);
    assert.equal(uses.length, 1, `${change} is used in one place`);
    assert.ok(uses[0] > from && uses[0] < to, `${change} stands in ${start}`);
  }

  test("ProjectView.tsx counts an open as the person's nowhere but where they open and close the region", () => {
    assertOnlyWithin("panelSetByPerson", "const setAssistantOpen = useCallback(", "[brainKey, onPanelStandingChange]");
  });

  test("ProjectView.tsx starts the count over for the brain the editor stands, so a restored open takes no keyboard", () => {
    assert.match(
      viewSource,
      /onPanelStandingChange\(panelAtBrainChange\);\s*\}, \[brainKey, onPanelStandingChange\]\);/
    );
  });

  // A provider that comes or goes under an open editor leaves the region as it
  // stands, so the provider in use is read as the editor opens and is not followed.
  test("ProjectView.tsx reads the provider in use nowhere but where the editor opens", () => {
    assertOnlyWithin(
      "panelAtEditorOpening",
      "const handleEditBrains = useCallback(",
      "[assistant, onPanelStandingChange, showCreature, store]"
    );
    assertOnlyWithin(
      "inUse",
      "const handleEditBrains = useCallback(",
      "[assistant, onPanelStandingChange, showCreature, store]"
    );
  });

  test("ProjectView.tsx hands the count to the region's tenant", () => {
    assert.match(viewSource, /opensByPerson=\{assistantOpensByPerson\}/);
  });

  test("AssistantSidePanel.tsx hands the count on to the conversation surface", () => {
    assert.match(componentSource("AssistantSidePanel.tsx"), /opensByPerson=\{opensByPerson\}/);
  });

  test("ProjectView.tsx hands the count of opens by touch to the region's tenant", () => {
    assert.match(viewSource, /opensByTouch=\{assistantOpensByTouch\}/);
  });

  test("AssistantSidePanel.tsx hands the count of opens by touch on to the conversation surface", () => {
    assert.match(componentSource("AssistantSidePanel.tsx"), /opensByTouch=\{opensByTouch\}/);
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
