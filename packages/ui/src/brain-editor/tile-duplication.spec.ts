/**
 * Pins duplicating the marked literal from its menu: at which armed positions it
 * is offered, what it hands the create dialog, and that opening that dialog and
 * abandoning it leaves the brain exactly as it stood.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { List } from "@wendoo/core";
import type { BrainServices, IBrainTileDef } from "@wendoo/core/brain";
import { mkLiteralFactoryTileId, RuleSide } from "@wendoo/core/brain";
import { __test__appendTile, __test__createBrainServices } from "@wendoo/core/brain/__test__";
import {
  BrainCommandHistory,
  BrainDef,
  type BrainRuleDef,
  InsertTileCommand,
  mintDocumentId,
  ReplaceTileCommand,
} from "@wendoo/core/brain/model";
import { BrainTileFactoryDef, BrainTileLiteralDef, manufactureLiteralTile } from "@wendoo/core/brain/tiles";
import type { StructValue, TypeId, Value } from "@wendoo/core/runtime";
import { CoreTypeIds, mkClosedStructValue, mkNumberValue, TARGET_TYPE_ATOM_BASE } from "@wendoo/core/runtime";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ArmedTileTarget, LiteralCreationSeed } from "./ArmedTargetContext";
import { BrainEditorProvider } from "./BrainEditorContext";
import { armEditPoint, type EditPointPosition } from "./edit-point";
import { type CandidateStripState, useCandidateStrip } from "./hooks/useCandidateStrip";
import { routeTileSelection } from "./hooks/useTileSelection";
import { literalForkSeed } from "./literal-naming";
import { makeSensor } from "./test-only-rule-fixtures";

/** Factory id of the unique-identity literal factory these specs register. */
const kBadgeFactoryId = "badge";

let services: BrainServices;
let badgeTypeId: TypeId;

before(() => {
  services = __test__createBrainServices();
  badgeTypeId = services.runtime.types.addStructType("Badge", {
    atomId: TARGET_TYPE_ATOM_BASE,
    fields: List.from([{ name: "level", typeId: CoreTypeIds.Number, fieldIndex: 0 }]),
  });
  services.edit.tiles.registerTileDef(
    new BrainTileFactoryDef(
      mkLiteralFactoryTileId(kBadgeFactoryId),
      kBadgeFactoryId,
      (factoryTileDef, opts) =>
        new BrainTileLiteralDef(
          factoryTileDef.producedDataType,
          opts.value as StructValue,
          { uniqueId: mintDocumentId(services.app.rng), displayName: opts.displayName as string | undefined },
          services
        ),
      badgeTypeId
    )
  );
});

/** A badge value of `level`. */
function badge(level: number): StructValue {
  return mkClosedStructValue(badgeTypeId, List.from<Value>([mkNumberValue(level)]));
}

/** A badge literal of its own identity, reading by `displayName`. */
function namedBadge(displayName: string): BrainTileLiteralDef {
  return new BrainTileLiteralDef(
    badgeTypeId,
    badge(3),
    { uniqueId: mintDocumentId(services.app.rng), displayName },
    services
  );
}

describe("the seed a duplicate opens its editor on", () => {
  test("carries the literal's own value and the next free number under its word", () => {
    const literalDef = namedBadge("rock");

    const seed = literalForkSeed(literalDef, new Set(["rock", "rock 2"]));

    assert.equal(seed.value, literalDef.value);
    assert.equal(seed.displayName, "rock 3");
  });

  test("numbers under the stem of an already numbered word", () => {
    assert.equal(literalForkSeed(namedBadge("heart 1"), new Set(["heart 1"])).displayName, "heart 2");
  });
});

/** A brain whose first rule holds one badge literal on its DO side. */
function placedBadge(): {
  brainDef: BrainDef;
  ruleDef: BrainRuleDef;
  placed: BrainTileLiteralDef;
  factory: BrainTileFactoryDef;
} {
  const brainDef = BrainDef.emptyBrainDef(services, "duplicate command");
  const ruleDef = brainDef.pages().get(0).children().get(0) as BrainRuleDef;
  const factory = services.edit.tiles.get(mkLiteralFactoryTileId(kBadgeFactoryId)) as BrainTileFactoryDef;
  const placed = manufactureLiteralTile(factory, brainDef.catalog(), badge(1), undefined, "rock");
  assert.ok(placed);
  ruleDef.side(RuleSide.Do).appendTile(placed);
  return { brainDef, ruleDef, placed, factory };
}

describe("opening a duplicate and abandoning it", () => {
  for (const mode of ["replace", "insert"] as const) {
    test(`leaves the brain as it stands, ${mode === "replace" ? "replacing" : "inserting beside"} the literal`, () => {
      const { brainDef, ruleDef, placed, factory } = placedBadge();
      const commandHistory = new BrainCommandHistory();
      const catalogSizeBefore = brainDef.catalog().getAll().size();
      const tilesBefore = ruleDef.side(RuleSide.Do).tiles().size();
      let deferredSeedName: string | undefined;
      let placements = 0;
      const place = (tileDef: IBrainTileDef) => {
        placements += 1;
        commandHistory.executeCommand(
          mode === "replace"
            ? new ReplaceTileCommand(ruleDef, RuleSide.Do, 0, tileDef)
            : new InsertTileCommand(ruleDef, RuleSide.Do, 0, tileDef)
        );
      };

      const completed = routeTileSelection(
        factory,
        place,
        {
          deferVariableCreation: () => assert.fail("a literal factory defers to the literal dialog"),
          deferLiteralCreation: (deferredFactory, _action, seed) => {
            assert.equal(deferredFactory, factory);
            deferredSeedName = seed?.displayName;
          },
        },
        literalForkSeed(placed, new Set(["rock"]))
      );

      assert.equal(completed, false, "the selection waits on the dialog");
      assert.equal(deferredSeedName, "rock 2");
      assert.equal(placements, 0, "nothing is placed until the dialog is submitted");
      assert.equal(brainDef.catalog().getAll().size(), catalogSizeBefore, "no literal is minted");
      assert.equal(ruleDef.side(RuleSide.Do).tiles().size(), tilesBefore);
      assert.equal(commandHistory.canUndo(), false, "nothing is recorded on the history");
      assert.equal(ruleDef.side(RuleSide.Do).tiles().get(0), placed);
    });
  }
});

describe("where the marked literal can be duplicated", () => {
  /** What the picker offers for the edit point at `position` of the one tile `tileDef` of a WHEN side. */
  function duplicateAt(tileDef: IBrainTileDef, position: EditPointPosition) {
    const brainDef = BrainDef.emptyBrainDef(services);
    const ruleDef = brainDef.pages().get(0).children().get(0) as BrainRuleDef;
    if (tileDef.kind === "literal") brainDef.catalog().registerTileDef(tileDef);
    __test__appendTile(ruleDef.when(), tileDef);
    ruleDef.typecheck();
    const chosen: { tileDef: IBrainTileDef; seed: LiteralCreationSeed | undefined }[] = [];
    const arming = armEditPoint(position, 0, 1);
    const target: ArmedTileTarget = {
      ruleDef,
      side: RuleSide.When,
      mode: arming.mode,
      tileIndex: arming.mode === "append" ? undefined : arming.tileIndex,
      anchorTileIndex: 0,
      onTileSelected: (chosenDef, seed) => chosen.push({ tileDef: chosenDef, seed }),
    };
    let state: CandidateStripState | undefined;
    function Probe() {
      state = useCandidateStrip({
        ruleDef,
        target,
        catalogs: List.from([services.edit.tiles, brainDef.catalog()]).asReadonly(),
        revision: "",
      });
      return null;
    }
    const config = {
      dataTypeIcons: new Map(),
      dataTypeNames: new Map(),
      customLiteralTypes: [
        {
          typeId: badgeTypeId,
          description: "",
          isValid: () => true,
          parseValue: () => badge(1),
          toInputState: () => ({}),
          renderInputFields: () => null,
          formatValue: () => "",
        },
      ],
      brainServices: services,
      tileCatalogs: [services.edit.tiles],
    };
    renderToStaticMarkup(createElement(BrainEditorProvider, { config }, createElement(Probe)));
    return { run: state?.duplicateMarked, chosen };
  }

  test("in its own place, and at an insertion point that takes a value of its type", () => {
    assert.ok(duplicateAt(namedBadge("rock"), "replace").run);
    assert.ok(duplicateAt(namedBadge("rock"), "before").run);
  });

  test("not at an insertion point that takes no value of its type", () => {
    assert.equal(duplicateAt(namedBadge("rock"), "after").run, undefined);
  });

  test("not on a tile that is no such literal", () => {
    for (const position of ["before", "replace", "after"] as const) {
      assert.equal(duplicateAt(makeSensor(services, `duplicate-${position}`), position).run, undefined, position);
    }
  });

  test("it chooses the type's factory at the armed position, seeded from the literal", () => {
    const { run, chosen } = duplicateAt(namedBadge("rock"), "before");
    run?.();
    assert.equal(chosen.length, 1);
    assert.equal(chosen[0].tileDef.tileId, mkLiteralFactoryTileId(kBadgeFactoryId));
    assert.ok(chosen[0].seed);
  });
});
