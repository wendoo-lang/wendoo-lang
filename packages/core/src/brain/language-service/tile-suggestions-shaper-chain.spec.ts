/**
 * The tile picker around a trailing chain ("The Trailing Chain" of
 * `docs/devs/call-spec-matching.md`; invariant 26 of
 * `.github/instructions/tile-suggestions.instructions.md`).
 *
 * - A bit shaper is offered on a WHEN side where the chain takes it: the
 *   open-end parse of the tiles before the position with a bit shaper after
 *   them shows no problem no tile mends, its root is that shaper, no head-only
 *   sensor stands off the head, and the typing rule shows no problem. Every
 *   bit shaper of the catalogs is offered there but one already standing in
 *   the run of shapers it would join, and none anywhere else.
 * - A value shaper is offered where, placed, it reads the operand before it
 *   and its output is usable where that operand stood (invariant 27); never
 *   where a value starts, after the chain, or over an operand it cannot read.
 * - A bit shaper's call takes its arguments as a sensor's call of the same
 *   spec does; its result takes no operator and no accessor, only a further
 *   bit shaper. A value shaper's call takes them as a sensor's call too, and
 *   its result is read as the sensor's is.
 * - A DO side that holds a chain, which only editing reaches, is offered
 *   nothing.
 * - A side that holds a value shaper is read as any expression: after it the
 *   picker offers the shaper's arguments and what it offers after a value of
 *   the shaper's output type, and the compiler takes each offer.
 *
 * The first suites use the shaper-chain fixture (`../__fixtures__/shaper-chain.ts`,
 * whose header lists its tiles), with the number literal `1`, core's `+`, `<`
 * and `not`, the parentheses, and four tiles this file adds: `capSrc`, a Boolean
 * sensor providing the probe capability; `capped`, a bit shaper needing it;
 * `dial`, a sensor of the struct `Dial`, which a registered conversion turns
 * into a number; and `note`, a sensor of the struct `Note`, which one turns
 * into a string.
 * Each side is judged both ways: a bit shaper is offered exactly where the
 * editor's check accepts the side with `once` placed after it (`need` with its
 * number), and a value shaper exactly where it accepts the side with that
 * shaper placed after it, its unclosed groups closed, with no diagnostic but
 * `DataTypeConverted`; every value shaper of the fixture is complete alone but
 * `mapped`, placed with its required input `to` and a number
 * (`kRequiredWords`).
 * In both, a shaper the run it would join already holds is withheld
 * (`repeatsInItsRun`): no shaper of the fixture can repeat.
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
/** The catalog's shapers that read and produce a bit, by tile id, in catalog order, taken before `capped` is registered. */
let bitShapers: string[];
/** The fixture's shapers that produce a value, by tile id. */
let valueShapers: string[];
/** The words and values a value shaper needs after it to be complete, by fixture name; absent for one complete alone. */
const kRequiredWords: Record<string, readonly string[]> = { mapped: ["inTo", "1"] };

before(() => {
  fixture = createShaperChainFixture();
  const { services } = fixture;
  const core = (tileId: string): IBrainTileDef => {
    const tile = services.edit.tiles.get(tileId);
    assert.ok(tile, `core tile ${tileId}`);
    return tile;
  };
  bitShapers = services.edit.tiles
    .getAll()
    .toArray()
    .filter((tile) => tile instanceof BrainTileShaperDef && tile.signature.produces === "bit")
    .map((tile) => tile.tileId);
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
  const convertible = (key: string, typeName: string, atomId: number, toType: string, convId: number) => {
    const typeId = services.runtime.types.addStructType(typeName, { atomId, fields: List.empty() });
    services.shared.conversions.register({ id: convId, fromType: typeId, toType, cost: 1, fn: exec });
    const outputType = typeId;
    const sensor = new BrainTileSensorDef(key, {
      key,
      kind: "sensor",
      callDef: mkCallDef(bag()),
      isAsync: false,
      outputType,
    });
    services.edit.tiles.registerTileDef(sensor);
    return sensor;
  };
  const dial = convertible("dial", "Dial", 2321, CoreTypeIds.Number, 29710);
  const note = convertible("note", "Note", 2322, CoreTypeIds.String, 29711);
  named = {
    ...fixture.tiles,
    capSrc,
    capped,
    dial,
    note,
    "1": new BrainTileLiteralDef(CoreTypeIds.Number, 1, {}, services),
    "+": core(mkOperatorTileId(CoreOpId.Add)),
    "<": core(mkOperatorTileId(CoreOpId.LessThan)),
    not: core(mkOperatorTileId(CoreOpId.Not)),
    "(": core(mkControlFlowTileId(CoreControlFlowId.OpenParen)),
    ")": core(mkControlFlowTileId(CoreControlFlowId.CloseParen)),
  };
  const { count, threshold, mapped, changed, smoothed, ramp, bitNumber, smooth, plus, sum, slowV, big, bigN, passV } =
    fixture.tiles;
  valueShapers = [
    count,
    threshold,
    mapped,
    changed,
    smoothed,
    ramp,
    bitNumber,
    smooth,
    plus,
    sum,
    slowV,
    big,
    bigN,
    passV,
  ].map((tile) => tile.tileId);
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

/** The bit shapers among the tile ids `ids`, the shapers that read and produce a bit. */
function bitShapersOf(ids: string[]): string[] {
  return ids.filter((id) => id.startsWith("tile.shaper->") && !valueShapers.includes(id));
}

/**
 * Whether the editor's check accepts a rule whose side `side` is `spelled`, the
 * other side empty: no diagnostic but `DataTypeConverted`.
 */
function acceptsOn(side: RuleSide, spelled: string): boolean {
  const { services } = fixture;
  const placed = List.from(tiles(spelled));
  const none = List.empty<IBrainTileDef>();
  const onWhen = side === RuleSide.When;
  const result = parseRule(
    onWhen ? placed : none,
    onWhen ? none : placed,
    fixture.catalogs,
    services.shared.conversions,
    services.runtime.types,
    services.app.localizer
  );
  return (
    (onWhen ? result.whenParseResult : result.doParseResult).diags.size() === 0 &&
    result.typeInfo.diags.toArray().every((d) => d.code === TypeDiagCode.DataTypeConverted)
  );
}

/**
 * Whether the shaper at `index` of the side `spelled` joins a run of shapers
 * that already holds it: in the parse of the side, the shapers each reading
 * the one before it, from its signal down to the first operand that is no
 * shaper. The picker withholds such a shaper where it cannot repeat
 * (invariant 26), whatever the editor's check says of the side.
 */
function repeatsInItsRun(side: RuleSide, spelled: string, index: number): boolean {
  const { services } = fixture;
  const placed = List.from(tiles(spelled));
  const none = List.empty<IBrainTileDef>();
  const onWhen = side === RuleSide.When;
  const result = parseRule(
    onWhen ? placed : none,
    onWhen ? none : placed,
    fixture.catalogs,
    services.shared.conversions,
    services.runtime.types,
    services.app.localizer
  );
  for (const expr of result.parseResult.nodes.values().toArray()) {
    if (expr.kind !== "shaper" || expr.callSpan.from !== index) continue;
    for (let below = expr.signal; below.kind === "shaper"; below = below.signal) {
      if (below.tileDef.tileId === expr.tileDef.tileId) return true;
    }
  }
  return false;
}

/** The fixture's name of the tile `tileId`. */
function nameOf(tileId: string): string {
  const name = Object.keys(named).find((key) => named[key].tileId === tileId);
  assert.ok(name, `a name for ${tileId}`);
  return name;
}

/** The bit shapers a WHEN side `spelled` is offered where its chain takes one: each but those its run holds. */
function bitShapersAfter(spelled: string): string[] {
  const before = spelled === "" ? [] : spelled.split(" ");
  return bitShapers.filter((id) => !repeatsInItsRun(RuleSide.When, [...before, nameOf(id)].join(" "), before.length));
}

/** Whether the editor's check accepts a rule whose WHEN side is `when` (see `acceptsOn`). */
function accepts(when: string): boolean {
  return acceptsOn(RuleSide.When, when);
}

/**
 * Asserts each value shaper of the fixture is offered on `side` after the tiles
 * `spelled` exactly where the editor's check accepts the side with it placed
 * after them, with the words it requires, their unclosed groups closed, and
 * its run does not hold it.
 */
function assertValueShaperOffers(side: RuleSide, spelled: string): void {
  const offer = offered(side, spelled);
  const names = spelled === "" ? [] : spelled.split(" ");
  const unclosed = names.filter((name) => name === "(").length - names.filter((name) => name === ")").length;
  for (const shaper of valueShapers) {
    const name = nameOf(shaper);
    const placed = [...names, name, ...(kRequiredWords[name] ?? []), ...Array(unclosed).fill(")")].join(" ");
    assert.equal(
      offer.includes(shaper),
      acceptsOn(side, placed) && !repeatsInItsRun(side, placed, names.length),
      `${side === RuleSide.When ? "WHEN" : "DO"} ${placed}`
    );
  }
}

/**
 * Asserts the bit shapers are offered after the WHEN side `side` exactly when `expected`, as the editor's
 * check decides, each but those its run holds (`bitShapersAfter`).
 */
function assertChainOffer(side: string, expected: boolean): void {
  const before = side === "" ? "" : `${side} `;
  assert.equal(accepts(`${before}once`), expected, `WHEN ${before}once is ${expected ? "accepted" : "refused"}`);
  assert.equal(accepts(`${before}need 1`), expected, `WHEN ${before}need 1 is ${expected ? "accepted" : "refused"}`);
  assert.deepEqual(
    bitShapersOf(offered(RuleSide.When, side)),
    expected ? bitShapersAfter(side) : [],
    `the bit shapers after ${side}`
  );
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
    for (const side of ["1 + head", "src gate head", "src once bitNumber", "src src"]) {
      assertChainOffer(side, false);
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
    assert.deepEqual(bitShapersOf(offered(RuleSide.Do, "rec")), []);
    assert.deepEqual(offered(RuleSide.Do, "rec once"), []);
    assert.deepEqual(offered(RuleSide.Do, "rec once inv"), []);
  });
});

describe("a value shaper is offered where it reads the operand before it and its output is usable where that operand stood", () => {
  // The sides hold complete signals, a group closed and open, a group inside
  // a shaper's argument, the places a value starts, a chain, a shaper's
  // argument value, a call missing its value, and a shaper over an operand it
  // cannot read. Each is judged both ways: each value shaper is offered there
  // exactly where the editor's check accepts the side with it placed. `ramp`
  // and `bitNumber` read any bit; `changed` reads a number or a Boolean as it is, and `dial`
  // and `note` by their conversions; the others read a number, which `pos` is
  // not and a Boolean and `dial` convert to.
  test("each value shaper is offered exactly where the editor's check accepts the side with it placed", () => {
    for (const side of [
      "src",
      "src + 1",
      "src < 1",
      "not src",
      "( src )",
      "( src",
      "pos",
      "head",
      "srcP",
      "1",
      "capSrc",
      "src smooth",
      "src gate ( 1",
      "dial",
      "note",
      "",
      "src +",
      "not",
      "(",
      "src once",
      "src gate 1",
      "src need",
      "pos smooth",
    ]) {
      assertValueShaperOffers(RuleSide.When, side);
    }
    const changed = named.changed.tileId;
    assert.ok(offered(RuleSide.When, "dial").includes(changed), "WHEN dial changed, by the conversion to a number");
    assert.ok(offered(RuleSide.When, "note").includes(changed), "WHEN note changed, by the conversion to a string");
    assert.ok(!offered(RuleSide.When, "pos").includes(changed), "WHEN pos changed: no conversion");
  });

  test("on a DO side: in an actuator's argument, never right after its tile", () => {
    for (const side of ["set src", "set 1 + src", "set ( src", "set", "rec", "set src once", "set dial"]) {
      assertValueShaperOffers(RuleSide.Do, side);
    }
    assert.ok(offered(RuleSide.Do, "set src").includes(named.smooth.tileId), "DO set src smooth");
  });
});

describe("a side that holds a value shaper is read as any expression", () => {
  test("after the shaper the picker offers what it offers after the operand alone, but the shapers its run holds", () => {
    const after = (side: RuleSide, spelled: string, like: string): string[] =>
      offered(side, like).filter(
        (id) =>
          !id.startsWith("tile.shaper->") ||
          !repeatsInItsRun(side, `${spelled} ${nameOf(id)}`, spelled.split(" ").length)
      );
    for (const [side, like] of [
      ["src smooth", "src"],
      ["src < 1 smooth", "src < 1"],
      ["src smooth once", "src once"],
    ]) {
      assert.deepEqual(offered(RuleSide.When, side), after(RuleSide.When, side, like), `WHEN ${side} as ${like}`);
    }
    assert.deepEqual(
      offered(RuleSide.Do, "set src smooth"),
      after(RuleSide.Do, "set src smooth", "set src"),
      "DO set src smooth"
    );
    assert.ok(!offered(RuleSide.When, "src smooth").includes(named.smooth.tileId), "WHEN src smooth: no smooth");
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
  test("after a shaper with no argument: only the bit shapers, but itself", () => {
    assert.deepEqual(offered(RuleSide.When, "src once"), bitShapersAfter("src once"));
    assert.ok(!offered(RuleSide.When, "src once").includes(named.once.tileId), "src once: no once");
  });

  test("after a shaper that takes arguments: its words, value starts and the bit shapers but itself, no operator", () => {
    const offer = offered(RuleSide.When, "src gate");
    const { by, strict, par, gate } = fixture.tiles;
    for (const id of [by.tileId, strict.tileId, par.tileId, named["("].tileId, ...bitShapersAfter("src gate")]) {
      assert.ok(offer.includes(id), `src gate: ${id}`);
    }
    assert.ok(!offer.includes(named["+"].tileId) && !offer.includes(named["<"].tileId), "src gate: no operator");
    assert.ok(!offer.includes(gate.tileId), "src gate: no gate");
  });

  test("after a shaper's bare value: the arithmetic operators, its words and the bit shapers but itself", () => {
    const offer = offered(RuleSide.When, "src gate 1");
    const { by, strict } = fixture.tiles;
    const operators = offer.filter((id) => id.startsWith("tile.op->")).sort();
    assert.deepEqual(
      operators,
      ["add", "div", "mod", "mul", "sub"].map((op) => `tile.op->${op}`)
    );
    assert.deepEqual(
      offer.filter((id) => !id.startsWith("tile.op->")),
      [by.tileId, strict.tileId, ...bitShapersAfter("src gate 1")]
    );
  });
});

describe("over every call spec of the corpora, a shaper and a Boolean sensor of that spec take the same arguments", () => {
  // Each sensor and actuator of the scenario catalog (core, the usage corpus,
  // the scenario module) lends its spec to a bit shaper standing after `yes`,
  // to a value shaper reading a number to a Boolean standing after `1`, and to
  // a Boolean sensor at the head; tails of the bit shaper's own offers, two
  // deep and a few per level, are placed after each. A tile offered after the
  // value shaper is offered after the sensor and the other way round. A tile
  // offered after the bit shaper is offered after the sensor and the other way
  // round, except the infix operators and value shapers that read the sensor's
  // result at the side's root, those the picker offers after `yes` alone: a
  // value shaper after the chain is the side's surplus.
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
    const one = corpus.valueTile(env.catalog, "number", "literal");
    const isValueShaper = (id: string) => {
      const tile = env.catalog.get(id);
      return tile?.kind === "shaper" && (tile as BrainTileShaperDef).signature.produces === "value";
    };
    const rootReaders = new Set(ask([yes]).filter((id) => id.startsWith("tile.op->") || isValueShaper(id)));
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
      const valueShaper = new BrainTileShaperDef(
        `as-value-shaper.${key}`,
        mkShaperActionDescriptor(
          { id: 0, name: key, callDef: mkShaperCallDef(spec), isAsync: false, fn: exec },
          { reads: "value", inputType: CoreTypeIds.Number, produces: "value", outputType: CoreTypeIds.Boolean }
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
          const afterValueShaper = ask([one, valueShaper, ...tail]);
          const valueShaperSet = new Set(afterValueShaper);
          for (const id of afterValueShaper)
            if (!afterSensor.has(id)) differ.push(`only after the value shaper: ${id} | ${where}`);
          for (const id of afterSensor) {
            if (!valueShaperSet.has(id)) differ.push(`only after the sensor, not the value shaper: ${id} | ${where}`);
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
