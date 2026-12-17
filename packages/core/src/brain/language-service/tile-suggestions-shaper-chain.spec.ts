/**
 * The tile picker around a trailing chain ("The Trailing Chain" of
 * `docs/devs/call-spec-matching.md`; invariant 26 of
 * `.github/instructions/tile-suggestions.instructions.md`).
 *
 * - A bit shaper is offered on a WHEN side where the chain takes it: the
 *   open-end parse of the tiles before the position with a bit shaper after
 *   them shows no problem no tile mends, its root is that shaper, no head-only
 *   sensor stands off the head, and the typing rule shows no problem. Every
 *   bit shaper of the catalogs is offered there, and none anywhere else; a
 *   shaper that reads or produces a value is never offered.
 * - A bit shaper's call takes its arguments as a sensor's call of the same
 *   spec does; its result takes no operator and no accessor, only a further
 *   bit shaper.
 * - A DO side that holds a chain, which only editing reaches, is offered
 *   nothing.
 * - A side that holds a value shaper, which only editing reaches, is read as
 *   any expression: after it the picker offers the shaper's arguments and
 *   what it offers after a value of the shaper's output type, and the
 *   compiler takes each offer.
 *
 * The first suites use the shaper-chain fixture (`../__fixtures__/shaper-chain.ts`,
 * whose header lists its tiles), with the number literal `1`, core's `+`, `<`
 * and `not`, the parentheses, and two tiles this file adds: `capSrc`, a Boolean
 * sensor providing the probe capability, and `capped`, a bit shaper needing it.
 * Each side is judged both ways: a bit shaper is offered exactly where the
 * editor's check accepts the side with `once` placed after it (`need` with its
 * number), with no diagnostic but `DataTypeConverted`.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { List } from "@wendoo/core";
import {
  CoreControlFlowId,
  type IBrainTileDef,
  isActionTileDef,
  mkControlFlowTileId,
  mkOperatorTileId,
  RuleSide,
} from "@wendoo/core/brain";
import { parseRule, TypeDiagCode } from "@wendoo/core/brain/compiler";
import { __test__usageCorpus as corpus } from "@wendoo/core/brain/compiler/__test__";
import { buildInsertionContext, suggestTiles } from "@wendoo/core/brain/language-service";
import { BrainTileLiteralDef, BrainTileSensorDef, BrainTileShaperDef } from "@wendoo/core/brain/tiles";
import {
  bag,
  CoreOpId,
  CoreTypeIds,
  mkCallDef,
  mkShaperActionDescriptor,
  mkShaperCallDef,
  NIL_VALUE,
} from "@wendoo/core/runtime";
import { BitSet } from "@wendoo/core/util";
import { createShaperChainFixture, type ShaperChainFixture } from "../__fixtures__/shaper-chain";
import { pickerScenarios } from "./__fixtures__/picker-scenarios";

/** The capability bit `capSrc` provides and `capped` needs. */
const kProbeCapabilityBit = 9;

let fixture: ShaperChainFixture;
let named: Record<string, IBrainTileDef>;
/** The fixture's shapers that read and produce a bit, by tile id. */
let bitShapers: string[];

before(() => {
  fixture = createShaperChainFixture();
  const { services } = fixture;
  const core = (tileId: string): IBrainTileDef => {
    const tile = services.edit.tiles.get(tileId);
    assert.ok(tile, `core tile ${tileId}`);
    return tile;
  };
  const exec = { exec: () => NIL_VALUE };
  const capSrc = new BrainTileSensorDef(
    "capSrc",
    { key: "capSrc", kind: "sensor", callDef: mkCallDef(bag()), isAsync: false, outputType: CoreTypeIds.Boolean },
    { capabilities: new BitSet().set(kProbeCapabilityBit) }
  );
  const capped = new BrainTileShaperDef(
    "capped",
    mkShaperActionDescriptor(
      { id: 0, name: "capped", callDef: mkShaperCallDef(bag()), isAsync: false, fn: exec },
      { reads: "bit", produces: "bit" }
    ),
    { requirements: new BitSet().set(kProbeCapabilityBit) }
  );
  services.edit.tiles.registerTileDef(capSrc);
  services.edit.tiles.registerTileDef(capped);
  named = {
    ...fixture.tiles,
    capSrc,
    capped,
    "1": new BrainTileLiteralDef(CoreTypeIds.Number, 1, {}, services),
    "+": core(mkOperatorTileId(CoreOpId.Add)),
    "<": core(mkOperatorTileId(CoreOpId.LessThan)),
    not: core(mkOperatorTileId(CoreOpId.Not)),
    "(": core(mkControlFlowTileId(CoreControlFlowId.OpenParen)),
    ")": core(mkControlFlowTileId(CoreControlFlowId.CloseParen)),
  };
  const { once, inv, gate, need, slow, pass } = fixture.tiles;
  bitShapers = [once, inv, gate, need, slow, pass].map((tile) => tile.tileId);
});

/** The tiles a side spelled as space-separated tile names reads as. */
function tiles(side: string): IBrainTileDef[] {
  if (side === "") return [];
  return side.split(" ").map((name) => {
    const tile = named[name];
    assert.ok(tile, `tile ${name}`);
    return tile;
  });
}

/** The tile ids offered on `side` after the tiles `spelled`. */
function offered(side: RuleSide, spelled: string): string[] {
  const offer = suggestTiles(
    buildInsertionContext({ side, existingTiles: List.from(tiles(spelled)) }),
    fixture.catalogs,
    fixture.services
  );
  return [...offer.exact.toArray(), ...offer.withConversion.toArray()].map((s) => s.tileDef.tileId);
}

/** The shapers among the tile ids `ids`. */
function shapersOf(ids: string[]): string[] {
  return ids.filter((id) => id.startsWith("tile.shaper->"));
}

/** Whether the editor's check accepts a rule whose WHEN side is `when`: no diagnostic but `DataTypeConverted`. */
function accepts(when: string): boolean {
  const { services } = fixture;
  const result = parseRule(
    List.from(tiles(when)),
    List.empty<IBrainTileDef>(),
    fixture.catalogs,
    services.shared.conversions,
    services.runtime.types,
    services.app.localizer
  );
  return (
    result.whenParseResult.diags.size() === 0 &&
    result.typeInfo.diags.toArray().every((d) => d.code === TypeDiagCode.DataTypeConverted)
  );
}

/** Asserts the WHEN side `side`'s bit shapers are offered exactly when `expected`, as the editor's check decides. */
function assertChainOffer(side: string, expected: boolean): void {
  const before = side === "" ? "" : `${side} `;
  assert.equal(accepts(`${before}once`), expected, `WHEN ${before}once is ${expected ? "accepted" : "refused"}`);
  assert.equal(accepts(`${before}need 1`), expected, `WHEN ${before}need 1 is ${expected ? "accepted" : "refused"}`);
  assert.deepEqual(shapersOf(offered(RuleSide.When, side)), expected ? bitShapers : [], `the shapers after ${side}`);
}

describe("a bit shaper is offered where the trailing chain takes it, and nowhere else", () => {
  test("after a complete signal: a sensor, an operator expression, `not`, a closed group, a struct, a head-only sensor, a presence-gated sensor, a literal", () => {
    for (const side of ["src", "src + 1", "src < 1", "not src", "( src )", "pos", "head", "srcP", "1"]) {
      assertChainOffer(side, true);
    }
  });

  test("after a chain whose last call is complete: no argument, a bare value, a parameter's value, a word, a group", () => {
    for (const side of [
      "src once",
      "src once inv",
      "src gate",
      "src gate 1",
      "src gate 1 + 1",
      "src gate by 1",
      "src gate strict",
      "src gate ( 1 )",
      "src need 1",
      "src need 1 once",
      "prov gate level",
    ]) {
      assertChainOffer(side, true);
    }
  });

  test("not at the start of a side, after an operator or an opening parenthesis, nor inside a group", () => {
    for (const side of ["", "src +", "src <", "not", "(", "( src", "( src < 1", "src gate (", "src gate ( 1"]) {
      assertChainOffer(side, false);
    }
  });

  test("not while a call before it misses something or holds an unfinished value", () => {
    for (const side of ["src need", "src gate by", "src gate 1 +", "src need 1 once need"]) {
      assertChainOffer(side, false);
    }
  });

  test("not where a value before it has a type its place does not take", () => {
    for (const side of ["src need pos", "src gate by pos", "pos + 1"]) {
      assertChainOffer(side, false);
    }
  });

  test("not after a head-only sensor off the head, nor after the side's surplus", () => {
    for (const side of ["1 + head", "src gate head", "src once ramp", "src src"]) {
      assertChainOffer(side, false);
    }
  });

  test("a shaper that reads or produces a value is never offered", () => {
    const { ramp, smooth } = fixture.tiles;
    for (const side of ["", "src", "src + 1", "src once", "src gate 1", "src smooth"]) {
      const offer = offered(RuleSide.When, side);
      assert.ok(!offer.includes(ramp.tileId) && !offer.includes(smooth.tileId), `WHEN ${side}`);
    }
  });

  test("a shaper needing a provider is offered where it sees one, as its compiler check says", () => {
    assert.ok(offered(RuleSide.When, "capSrc").includes(named.capped.tileId), "after capSrc, which provides it");
    assert.ok(accepts("capSrc capped"));
    assert.ok(!offered(RuleSide.When, "src").includes(named.capped.tileId), "after src, which does not");
    assert.ok(!accepts("src capped"));
    assert.ok(offered(RuleSide.When, "src").includes(named.once.tileId), "the other shapers stand");
  });

  test("on a DO side no shaper is offered, and a side that holds a chain is offered nothing", () => {
    assert.deepEqual(shapersOf(offered(RuleSide.Do, "rec")), []);
    assert.deepEqual(offered(RuleSide.Do, "rec once"), []);
    assert.deepEqual(offered(RuleSide.Do, "rec once inv"), []);
  });
});

describe("a side that holds a value shaper is read as any expression", () => {
  test("after the shaper the picker offers what it offers after the operand alone", () => {
    for (const [side, like] of [
      ["src smooth", "src"],
      ["src < 1 smooth", "src < 1"],
      ["src smooth once", "src once"],
    ]) {
      assert.deepEqual(offered(RuleSide.When, side), offered(RuleSide.When, like), `WHEN ${side} as ${like}`);
    }
    assert.deepEqual(offered(RuleSide.Do, "set src smooth"), offered(RuleSide.Do, "set src"), "DO set src smooth");
  });

  test("the compiler takes each tile offered after the shaper as it takes it after the sensor", () => {
    // Each verdict after `src` is the oracle's to audit; the same verdict
    // after `src smooth` shows no offer there is refused.
    const { services } = fixture;
    const codes = (when: IBrainTileDef[]): number[] => {
      const result = parseRule(
        List.from(when),
        List.empty<IBrainTileDef>(),
        fixture.catalogs,
        services.shared.conversions,
        services.runtime.types,
        services.app.localizer
      );
      return [...result.whenParseResult.diags.toArray(), ...result.typeInfo.diags.toArray()].map((d) => d.code).sort();
    };
    const offers = offered(RuleSide.When, "src smooth");
    assert.ok(offers.length > 0, "the picker offers tiles after src smooth");
    for (const id of offers) {
      const tile = fixture.services.edit.tiles.get(id);
      assert.ok(tile, `tile ${id}`);
      assert.deepEqual(codes([...tiles("src smooth"), tile]), codes([...tiles("src"), tile]), `src smooth ${id}`);
    }
  });
});

describe("a shaper's call takes its arguments as a sensor's does", () => {
  test("after a shaper with no argument: only the bit shapers", () => {
    assert.deepEqual(offered(RuleSide.When, "src once"), bitShapers);
  });

  test("after a shaper that takes arguments: its words, value starts and the bit shapers, no operator", () => {
    const offer = offered(RuleSide.When, "src gate");
    const { by, strict, par } = fixture.tiles;
    for (const id of [by.tileId, strict.tileId, par.tileId, named["("].tileId, ...bitShapers]) {
      assert.ok(offer.includes(id), `src gate: ${id}`);
    }
    assert.ok(!offer.includes(named["+"].tileId) && !offer.includes(named["<"].tileId), "src gate: no operator");
  });

  test("after a shaper's bare value: the arithmetic operators, its words and the bit shapers", () => {
    const offer = offered(RuleSide.When, "src gate 1");
    const { by, strict } = fixture.tiles;
    const operators = offer.filter((id) => id.startsWith("tile.op->")).sort();
    assert.deepEqual(
      operators,
      ["add", "div", "mod", "mul", "sub"].map((op) => `tile.op->${op}`)
    );
    assert.deepEqual(
      offer.filter((id) => !id.startsWith("tile.op->")),
      [by.tileId, strict.tileId, ...bitShapers]
    );
  });
});

describe("over every call spec of the corpora, a shaper and a Boolean sensor of that spec take the same arguments", () => {
  // Each sensor and actuator of the scenario catalog (core, the usage corpus,
  // the scenario module) lends its spec to a bit shaper standing after `yes`
  // and to a Boolean sensor at the head; tails of the shaper's own offers, two
  // deep and a few per level, are placed after each. A tile offered after one
  // is offered after the other, except the infix operators that read the
  // sensor's result at the side's root, those the picker offers after `yes`
  // alone.
  test("the offers after each tail agree", () => {
    const env = pickerScenarios.createEnvironment();
    const ask = (placed: IBrainTileDef[]): string[] => {
      const offer = suggestTiles(
        buildInsertionContext({ side: RuleSide.When, existingTiles: List.from(placed) }),
        env.catalogs,
        env.services
      );
      return [...offer.exact.toArray(), ...offer.withConversion.toArray()].map((s) => s.tileDef.tileId);
    };
    const yes = corpus.valueTile(env.catalog, "boolean", "literal");
    const rootReaders = new Set(ask([yes]).filter((id) => id.startsWith("tile.op->")));
    const byId = (id: string) => env.catalog.get(id) as IBrainTileDef;
    const exec = { exec: () => NIL_VALUE };
    let specs = 0;
    let sides = 0;
    const differ: string[] = [];
    for (const call of env.catalog.getAll().toArray()) {
      if ((call.kind !== "sensor" && call.kind !== "actuator") || !isActionTileDef(call)) continue;
      specs++;
      const spec = call.action.callDef.callSpec;
      const key = call.tileId;
      const shaper = new BrainTileShaperDef(
        `as-shaper.${key}`,
        mkShaperActionDescriptor(
          { id: 0, name: key, callDef: mkShaperCallDef(spec), isAsync: false, fn: exec },
          { reads: "bit", produces: "bit" }
        )
      );
      const sensor = new BrainTileSensorDef(`as-sensor.${key}`, {
        key,
        kind: "sensor",
        callDef: mkCallDef(spec),
        isAsync: false,
        outputType: CoreTypeIds.Boolean,
      });
      let level: IBrainTileDef[][] = [[]];
      for (let depth = 0; depth <= 2; depth++) {
        const next: IBrainTileDef[][] = [];
        for (const tail of level) {
          sides++;
          const afterShaper = ask([yes, shaper, ...tail]);
          const afterSensor = new Set(ask([sensor, ...tail]));
          const shaperSet = new Set(afterShaper);
          const where = `${key} ${tail.map((tile) => tile.tileId).join(" ")}`;
          for (const id of afterShaper)
            if (!afterSensor.has(id)) differ.push(`only after the shaper: ${id} | ${where}`);
          for (const id of afterSensor) {
            if (!shaperSet.has(id) && !rootReaders.has(id)) differ.push(`only after the sensor: ${id} | ${where}`);
          }
          const steps = afterShaper.map(byId).filter((tile) => tile.kind !== "factory" && tile.kind !== "shaper");
          const stride = Math.max(1, Math.floor(steps.length / 8));
          for (let i = 0; i < steps.length; i += stride) next.push([...tail, steps[i]]);
        }
        level = next.slice(0, 64);
      }
    }
    assert.ok(specs >= 63, `the call specs of the corpora shrank to ${specs}`);
    assert.ok(sides >= 1900, `the sides compared shrank to ${sides}`);
    assert.deepEqual(differ, []);
  });
});
