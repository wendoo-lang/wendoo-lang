import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { coreModule, createWendooEnvironment } from "@wendoo/core";
import type { IBrainDef } from "@wendoo/core/app";
import type { IBrainActionTileDef, IBrainTileDef } from "@wendoo/core/brain";
import { __test__appendTile } from "@wendoo/core/brain/__test__";
import { BrainDef, type BrainPageDef, BrainRuleDef } from "@wendoo/core/brain/model";
import { CompileDiagCode } from "@wendoo/ts-compiler";
import { collectBrainErrorDiagnostics, collectBrainTileCompileDiagnostics } from "./brain-diagnostics.js";
import { typecheckBrainProblems } from "./extension-install.js";

const PROJECT_ID = "p1";
const CUTEBOT = "acme/lib-cutebot";

/** A persisted brain whose only rule references an actuator owned by `ns`, which is not installed. */
function brainJsonUsingMissingLibrary(ns: string): Record<string, unknown> {
  return {
    version: 1,
    id: "brain00000000001",
    name: "Driver",
    catalog: [],
    pages: [
      {
        version: 2,
        pageId: "page000000000001",
        name: "Page 1",
        rules: [
          {
            version: 1,
            when: [],
            do: [{ k: "action", area: "actuator", id: "abcd000000000001", ns }],
            children: [],
          },
        ],
      },
    ],
  };
}

/** A persisted brain with one empty rule. */
function emptyBrainJson(): Record<string, unknown> {
  return {
    version: 1,
    id: "brain00000000002",
    name: "Quiet",
    catalog: [],
    pages: [
      {
        version: 2,
        pageId: "page000000000002",
        name: "Page 1",
        rules: [{ version: 1, when: [], do: [], children: [] }],
      },
    ],
  };
}

/** Deserialize a persisted brain and establish its stored typecheck state, as the host's load path does. */
function loadTypecheckedBrain(json: Record<string, unknown>): IBrainDef {
  const environment = createWendooEnvironment({ modules: [coreModule()] });
  const brain = environment.deserializeBrainJsonFromPlain(json, PROJECT_ID);
  typecheckBrainProblems(brain);
  return brain;
}

/** The stored per-rule diagnostics of a brain, read independently of the collector: {code, location, message} rows. */
function storedDiagnosticRows(brain: IBrainDef): { code: number; location: string; message: string }[] {
  const rows: { code: number; location: string; message: string }[] = [];
  brain.pages().forEach((page) => {
    page.children().forEach((rule) => {
      if (!(rule instanceof BrainRuleDef)) {
        return;
      }
      const result = rule.when().typecheckResult();
      if (!result) {
        return;
      }
      const location = rule.getLocationPath();
      result.whenParseResult.diags.forEach((diag) => {
        rows.push({ code: diag.code, location, message: diag.message });
      });
      result.doParseResult.diags.forEach((diag) => {
        rows.push({ code: diag.code, location, message: diag.message });
      });
      result.typeInfo.diags.forEach((diag) => {
        rows.push({ code: diag.code, location, message: diag.message });
      });
    });
  });
  return rows;
}

describe("collectBrainErrorDiagnostics", () => {
  it("reports nothing for a brain whose stored typecheck state is clean", () => {
    const brain = loadTypecheckedBrain(emptyBrainJson());
    assert.deepEqual(collectBrainErrorDiagnostics(brain), []);
  });

  it("returns the stored diagnostics verbatim: code, rule location, and compiler message", () => {
    const brain = loadTypecheckedBrain(brainJsonUsingMissingLibrary(CUTEBOT));
    const collected = collectBrainErrorDiagnostics(brain);
    assert.ok(collected.length > 0, "a rule holding a missing library tile carries stored diagnostics");
    assert.deepEqual(
      collected.map(({ code, location, message }) => ({ code, location, message })),
      storedDiagnosticRows(brain),
      "each row is the stored diagnostic as emitted"
    );
    for (const entry of collected) {
      assert.equal(entry.location, "Page 1/Rule 1");
      assert.equal(typeof entry.code, "number");
    }
  });
});

describe("the page and the severity of a brain's problems", () => {
  const environment = createWendooEnvironment({ modules: [coreModule()] });
  const tile = (tileId: string): IBrainTileDef => {
    const [found] = environment.tileCatalogs().flatMap((catalog) => catalog.get(tileId) ?? []);
    assert.ok(found, tileId);
    return found;
  };
  const RESTART = "tile.actuator->restart-page";
  const NOT = "tile.op->not";

  /** A brain with a page for each entry of `pages`, whose one rule holds those tiles on its WHEN side, under an empty rule if `isNested`. */
  function brainWith(pages: readonly (readonly string[])[], isNested = false): IBrainDef {
    const brain = environment.withServices((services) => BrainDef.emptyBrainDef(services));
    pages.forEach((tileIds, i) => {
      if (i > 0) {
        brain.appendNewPage();
      }
      const page = brain.pages().get(i) as BrainPageDef;
      const outer = page.appendNewRule();
      const rule = isNested ? outer.appendNewRule() : outer;
      for (const tileId of tileIds) {
        __test__appendTile(rule.when(), tile(tileId));
      }
    });
    typecheckBrainProblems(brain);
    return brain;
  }
  const pageIds = (brain: IBrainDef) =>
    brain
      .pages()
      .toArray()
      .map((page) => page.pageId());

  it("says for each problem of a rule on which page it is and whether the brain can be built with it", () => {
    for (const isNested of [false, true]) {
      // An operator without a value after it, nothing, and an action on the WHEN side.
      const brain = brainWith([[NOT], [], [RESTART]], isNested);
      const [first, , third] = pageIds(brain);
      assert.deepEqual(
        collectBrainErrorDiagnostics(brain).map(({ pageId, severity }) => [pageId, severity]),
        [
          [first, "warning"],
          [third, "error"],
        ]
      );
    }
  });

  it("names the first page that uses a tile whose code has an error", () => {
    const brain = brainWith([[], [RESTART], [RESTART]]);
    const { key } = (tile(RESTART) as IBrainActionTileDef).action;
    const diagnostic = { code: CompileDiagCode.TypeScriptError, message: "wrong", severity: "error" } as const;
    const found = collectBrainTileCompileDiagnostics(brain, (asked) =>
      asked === key ? { path: "src/restart.ts", diagnostics: [diagnostic] } : undefined
    );
    assert.deepEqual(
      found.map(({ pageId, severity, location }) => [pageId, severity, location]),
      [[pageIds(brain)[1], "error", "src/restart.ts"]]
    );
  });
});
