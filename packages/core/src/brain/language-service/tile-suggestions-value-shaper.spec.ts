/**
 * The tile picker around a value shaper (invariant 27 of
 * `.github/instructions/tile-suggestions.instructions.md`). The first suites
 * stand on the nested-call probe and hold sides only editing reaches, where
 * the scenarios, the consistency oracle and the walk of the picker's own
 * offers do not reach: a value or a call result only a shaper reads, and a
 * shaper over an operand it cannot read. The last ones stand on the picker
 * scenarios (`__fixtures__/picker-scenarios.ts`, whose header lists its tiles
 * and its side notation), with the tiles those suites add: no value shaper is
 * offered where it ends an incomplete call, as after `!stow 1 @pick 1`, which
 * the picker's own offers reach; a shaper reading the WHEN result or the rule
 * above it is offered where the rule gives it, and a tile reading the WHEN
 * result is not offered where a chain holding core's `invert` is the WHEN
 * side the result would come from; and nothing is offered after a sum or a
 * value shaper over a shaper producing the unknown type.
 *
 * The probe's environment is core's module less its value shapers and the
 * nested-call probe (`__fixtures__/nested-call-probe.ts`) with its family
 * `deepStruct`, whose struct `Tag` has no field, so no accessor and no
 * operator reads it, and the tiles this file adds: `measure`, a value shaper reading a `Tag` to a number;
 * `smoothen`, a value shaper reading a number to a number; and `tagOf`, an
 * inline sensor giving a `Tag`, taking an optional bare number. `takeNumber` is
 * the probe's actuator taking a number.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { List } from "@wendoo/core";
import { CoreCapabilityBits, type IBrainTileDef, RuleSide } from "@wendoo/core/brain";
import { parseRule, TypeDiagCode } from "@wendoo/core/brain/compiler";
import { __test__usageCorpus as corpus } from "@wendoo/core/brain/compiler/__test__";
import { buildInsertionContext, suggestTiles } from "@wendoo/core/brain/language-service";
import { BrainTileSensorDef, BrainTileShaperDef } from "@wendoo/core/brain/tiles";
import {
  bag,
  CoreTypeIds,
  mkCallDef,
  mkShaperActionDescriptor,
  mkShaperCallDef,
  NIL_VALUE,
  optional,
  param,
  type ShaperSignature,
  type TypeId,
} from "@wendoo/core/runtime";
import { BitSet } from "@wendoo/core/util";

import { nestedCallProbe } from "./__fixtures__/nested-call-probe";
import { pickerScenarios, type ScenarioEnvironment } from "./__fixtures__/picker-scenarios";

type ProbeEnvironment = ReturnType<typeof nestedCallProbe.createEnvironment>;

let env: ProbeEnvironment;
let named: Record<string, IBrainTileDef>;

before(() => {
  env = nestedCallProbe.createEnvironment("deepStruct");
  const tagType = nestedCallProbe.typeIdOf("Tag");
  const exec = { exec: () => NIL_VALUE };
  const valueShaper = (key: string, inputType: string, outputType: string) =>
    new BrainTileShaperDef(
      `value-shaper.${key}`,
      mkShaperActionDescriptor(
        { id: 0, name: key, callDef: mkShaperCallDef(bag()), isAsync: false, fn: exec },
        { reads: "value", inputType, produces: "value", outputType }
      )
    );
  const measure = valueShaper("measure", tagType, CoreTypeIds.Number);
  const smoothen = valueShaper("smoothen", CoreTypeIds.Number, CoreTypeIds.Number);
  const tagOf = new BrainTileSensorDef("value-shaper.tagOf", {
    key: "value-shaper.tagOf",
    kind: "sensor",
    callDef: mkCallDef(bag(optional(param("anon.number", { anonymous: true })))),
    isAsync: false,
    outputType: tagType,
  });
  for (const tile of [measure, smoothen, tagOf]) env.catalog.registerTileDef(tile);
  const tile = (id: string): IBrainTileDef => {
    const found = env.catalog.get(id);
    assert.ok(found, id);
    return found;
  };
  named = {
    measure,
    smoothen,
    tagOf,
    tag: tile(nestedCallProbe.literalId("Tag")),
    "1": tile(nestedCallProbe.literalId("number")),
    takeNumber: tile(nestedCallProbe.actuatorId("takeNumber")),
    add: tile("tile.op->add"),
    lt: tile("tile.op->lt"),
  };
});

/** The tiles a side spelled as space-separated names of `named` reads as. */
function tiles(spelled: string): IBrainTileDef[] {
  return spelled.split(" ").map((name) => {
    const tile = named[name];
    assert.ok(tile, `tile ${name}`);
    return tile;
  });
}

/** The tile ids the picker offers on `side` after the tiles `spelled`. */
function offered(side: RuleSide, spelled: string): string[] {
  const context = buildInsertionContext({ side, existingTiles: List.from(tiles(spelled)) });
  const offer = suggestTiles(context, env.catalogs, env.services);
  return [...offer.exact.toArray(), ...offer.withConversion.toArray()].map((s) => s.tileDef.tileId);
}

/** The parse and type diagnostic codes of a rule whose side `side` is `spelled`, the other side empty. */
function codes(side: RuleSide, spelled: string): number[] {
  const placed = List.from(tiles(spelled));
  const none = List.empty<IBrainTileDef>();
  const onWhen = side === RuleSide.When;
  const rule = parseRule(
    onWhen ? placed : none,
    onWhen ? none : placed,
    env.catalogs,
    env.services.shared.conversions,
    env.services.runtime.types,
    env.services.app.localizer
  );
  return [...(onWhen ? rule.whenParseResult : rule.doParseResult).diags.toArray(), ...rule.typeInfo.diags.toArray()]
    .map((diag) => diag.code)
    .filter((code) => code !== TypeDiagCode.DataTypeConverted);
}

describe("a value that waits for a reader is offered the value shapers that make it usable", () => {
  // No accessor or operator reads a `Tag`, so without the shaper nothing
  // would be offered; `measure` reads it to a number the place takes.
  test("a bare value only a shaper reads is offered that shaper alone", () => {
    assert.deepEqual(offered(RuleSide.Do, "takeNumber tag"), [named.measure.tileId]);
    assert.deepEqual(codes(RuleSide.Do, "takeNumber tag measure"), []);
  });

  test("a right operand only a shaper reads is offered that shaper alone", () => {
    assert.deepEqual(offered(RuleSide.When, "1 lt tag"), [named.measure.tileId]);
    assert.deepEqual(codes(RuleSide.When, "1 lt tag measure"), []);
  });

  test("a call result only a shaper reads is offered that shaper, and none of the call's arguments", () => {
    // `takeNumber tagOf 1 measure` is accepted: `measure` ends the sensor's
    // argument value and reads the sensor. The number is not offered for the
    // shaper placed after it to make the result fit.
    assert.deepEqual(offered(RuleSide.Do, "takeNumber tagOf"), [named.measure.tileId]);
    assert.deepEqual(codes(RuleSide.Do, "takeNumber tagOf 1 measure"), []);
  });
});

describe("nothing is offered after a value shaper over an operand it cannot read", () => {
  // `smoothen` reads a number and a `Tag` is none: type checking reports the
  // operand on the shaper, and no tile placed after it mends that.
  test("at a WHEN side's root, as a sum's right operand, and in an actuator's argument", () => {
    for (const [side, spelled] of [
      [RuleSide.When, "tag smoothen"],
      [RuleSide.When, "1 add tag smoothen"],
      [RuleSide.Do, "takeNumber tag smoothen"],
    ] as const) {
      assert.deepEqual(codes(side, spelled), [TypeDiagCode.DataTypeMismatch], spelled);
      assert.deepEqual(offered(side, spelled), [], spelled);
    }
  });
});

describe("on the picker scenarios", () => {
  let scenes: ScenarioEnvironment;
  const exec = { exec: () => NIL_VALUE };
  /** A shaper of the corpus prefix, `~key` in the side notation, with no argument. */
  const shaper = (key: string, signature: ShaperSignature, opts: { consumes?: TypeId; afterRule?: true } = {}) =>
    new BrainTileShaperDef(
      `${corpus.prefix}${key}`,
      mkShaperActionDescriptor(
        { id: 0, name: key, callDef: mkShaperCallDef(bag()), isAsync: false, fn: exec },
        signature
      ),
      {
        consumesWhenResult: opts.consumes,
        capabilities: opts.afterRule ? new BitSet().set(CoreCapabilityBits.RequiresPrecedingSiblingRule) : undefined,
      }
    );
  const numberToNumber: ShaperSignature = {
    reads: "value",
    inputType: CoreTypeIds.Number,
    produces: "value",
    outputType: CoreTypeIds.Number,
  };
  const bitToBit: ShaperSignature = { reads: "bit", produces: "bit" };

  before(() => {
    scenes = pickerScenarios.createEnvironment();
    for (const tile of [
      shaper("unknown-of", { ...numberToNumber, outputType: CoreTypeIds.Unknown }),
      shaper("result-reader", numberToNumber, { consumes: CoreTypeIds.Number }),
      shaper("rule-reader", numberToNumber, { afterRule: true }),
      shaper("result-bit", bitToBit, { consumes: CoreTypeIds.Number }),
      shaper("rule-bit", bitToBit, { afterRule: true }),
    ]) {
      scenes.catalog.registerTileDef(tile);
    }
  });

  /** The tile ids the picker offers at the end of the side `index` of the brain the rules `text` build. */
  const offeredAtEnd = (text: string, index: number): string[] => {
    const side = pickerScenarios.buildBrain(scenes, text).sides[index];
    return pickerScenarios.offersAt(scenes, side, side.tiles.length);
  };
  /** Whether the tile written `token` is offered at the end of the side `index` of the rules `text`. */
  const offers = (text: string, index: number, token: string): boolean =>
    offeredAtEnd(text, index).includes(corpus.tileOfToken(scenes.catalog, token).tileId);
  /** The value shapers among the tile ids `ids`. */
  const valueShapersOf = (ids: string[]): string[] =>
    ids.filter((id) => {
      const tile = scenes.catalog.get(id);
      return tile?.kind === "shaper" && (tile as BrainTileShaperDef).signature.produces === "value";
    });

  describe("a value shaper is not offered where it ends an incomplete call", () => {
    // Placed after `!stow 1 @pick 1`, a shaper ends `pick`'s argument value
    // (V2), so `pick`, still waiting for `earliest`, stays incomplete; the
    // trial holds `smoothed(1)` as a value `stow` turned away, under `pick`.
    test("after a value inside an incomplete sensor's argument, no value shaper is offered", () => {
      assert.deepEqual(valueShapersOf(offeredAtEnd("WHEN DO !stow 1 @pick 1", 1)), []);
      assert.ok(pickerScenarios.buildProblems(scenes, "WHEN DO !stow 1 @pick 1 ~smoothed earliest").length > 0);
    });

    test("in an actuator's argument, after a complete sensor, in a group inside a sensor's argument, and under a prefix operator there", () => {
      // After `!stow 1 @pick earliest`, the nil literal is a value `stow`
      // turned away, held under the complete `pick`: `seat-of` makes it a
      // Seat, which `stow` takes.
      for (const [text, token] of [
        ["WHEN DO !nudge 1", "~smoothed"],
        ["WHEN DO !stow 1 1", "~piece-at"],
        ["WHEN DO !stow $Piece $Piece", "~seat-of"],
        ["WHEN DO !stow 1 @pick earliest nil", "~seat-of"],
        ["WHEN DO !nudge @jitter ( 1", "~smoothed"],
        ["WHEN DO !nudge @jitter ( neg 1", "~smoothed"],
      ] as const) {
        assert.ok(offers(text, 1, token), `${text} ${token}`);
      }
      for (const rule of [
        "WHEN DO !stow 1 1 ~piece-at 1 earliest",
        "WHEN DO !stow $Piece $Piece ~seat-of",
        "WHEN DO !stow 1 @pick earliest nil ~seat-of",
        "WHEN DO !nudge @jitter ( neg 1 ~smoothed )",
      ]) {
        assert.deepEqual(pickerScenarios.buildProblems(scenes, rule), [], rule);
      }
    });
  });

  describe("a shaper that reads the WHEN result or the rule above it is offered where the rule gives it", () => {
    // Every other tile's offer asks the same two gates the build reports
    // (`TileWhenResultUnavailable`, `NoPrecedingSiblingRule`).
    test("a value shaper reading the WHEN result: after a WHEN side giving a number, not after an empty one", () => {
      assert.ok(offers("WHEN $number DO !nudge 1", 1, "~result-reader"));
      assert.ok(!offers("WHEN DO !nudge 1", 1, "~result-reader"));
      assert.ok(
        pickerScenarios.buildProblems(scenes, "WHEN DO !nudge 1 ~result-reader").includes("TileWhenResultUnavailable")
      );
    });

    test("a bit shaper reading the WHEN result: in a child rule under a WHEN side giving a number, not at the root", () => {
      assert.ok(offers("WHEN $number DO\n  WHEN yes DO !reset", 2, "~result-bit"));
      assert.ok(!offers("WHEN yes DO !reset", 0, "~result-bit"));
      assert.ok(
        pickerScenarios.buildProblems(scenes, "WHEN yes ~result-bit DO !reset").includes("TileWhenResultUnavailable")
      );
    });

    test("a value shaper reading the WHEN result on a WHEN side: in a child rule under a WHEN side giving a number, not at the root", () => {
      // A WHEN-side tile reads the WHEN result of the rule above, so a root
      // rule's WHEN side has none, whatever its own WHEN side gives.
      assert.ok(offers("WHEN $number DO !reset\n  WHEN $number DO !reset", 2, "~result-reader"));
      assert.ok(!offers("WHEN $number DO !reset", 0, "~result-reader"));
      assert.ok(
        pickerScenarios
          .buildProblems(scenes, "WHEN $number ~result-reader DO !reset")
          .includes("TileWhenResultUnavailable")
      );
    });

    test("after a bit chain, core's `invert` anywhere in it included, a tile reading the WHEN result is offered wherever that result reaches", () => {
      // A chain's WHEN result is its signal's (`whenExprResultType`), a number
      // here, whatever shapers it holds: it reaches the rule's DO side, a child
      // rule's WHEN side, and the DO side of a child rule with no WHEN of its
      // own, and the build does not report the tile's WHEN result there. The
      // build of these rules fails on the scenario tiles' missing action
      // bindings, so only the WHEN-result code is asserted absent.
      for (const chain of [
        "&invert",
        "&once &invert",
        "&invert &once",
        "&latch &invert &toggle",
        "&once",
        "&latch",
        "&toggle",
        "&nth 1",
      ]) {
        const when = `WHEN $number ${chain} DO`;
        assert.ok(offers(`${when} !nudge 1`, 1, "~result-reader"), `${when} !nudge 1 ~result-reader`);
        assert.ok(offers(`${when}\n  WHEN yes DO !reset`, 2, "~result-bit"), `${when} / WHEN yes ~result-bit`);
        assert.ok(offers(`${when}\n  WHEN DO !nudge 1`, 3, "~result-reader"), `${when} / DO !nudge 1 ~result-reader`);
        assert.ok(
          !pickerScenarios
            .buildProblems(scenes, `${when} !nudge 1 ~result-reader`)
            .includes("TileWhenResultUnavailable"),
          `${when} !nudge 1 ~result-reader is not reported`
        );
      }
    });

    test("a value shaper and a bit shaper reading the rule above: in a second rule, not in the first", () => {
      assert.ok(offers("WHEN DO !reset\nWHEN DO !nudge 1", 3, "~rule-reader"));
      assert.ok(!offers("WHEN DO !nudge 1", 1, "~rule-reader"));
      assert.ok(offers("WHEN DO !reset\nWHEN yes DO !reset", 2, "~rule-bit"));
      assert.ok(!offers("WHEN yes DO !reset", 0, "~rule-bit"));
      assert.ok(
        pickerScenarios.buildProblems(scenes, "WHEN yes ~rule-bit DO !reset").includes("NoPrecedingSiblingRule")
      );
    });
  });

  describe("after a shaper producing the unknown type, the typing rule judges it by that type", () => {
    // As a sensor of the unknown type is judged: no operator resolves over it
    // and no value reader takes it, so no placed tile mends either side.
    test("nothing is offered after a sum or a value shaper over it", () => {
      for (const text of ["WHEN 1 ~unknown-of + DO !reset", "WHEN 1 ~unknown-of ~smoothed DO !reset"]) {
        assert.deepEqual(offeredAtEnd(text, 0), [], text);
      }
    });
  });
});
