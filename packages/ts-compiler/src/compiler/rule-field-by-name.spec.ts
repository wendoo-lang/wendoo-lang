/**
 * Compiled tiles that hand a rule a struct whose own type is another than the
 * one they declare, and what the rule reads and stores in it.
 *
 * TypeScript is structurally typed: a sensor declared to return the interface
 * `Pt` returns any value that has an `x` and a `y`. The value keeps its own
 * struct type, whose fields stand under other ids than those of `Pt`. A rule
 * finds a field by its name in the value's own type, so `.x` is the field `x`
 * of whatever value the tile handed over.
 *
 * Every value here has `x` 5 and `y` 2. A brain has one page; each of its
 * rules is a DO side written as words: a compiled tile by its file name,
 * `$p` a variable of type `Pt`, `$b` one of type `Box`, `$h` one of the host
 * struct type `HostPt`, any other `$` name a number variable, `.x`, `.y` and
 * `.p` the fields of `Pt` and `Box`, `h.x` and `h.y` the fields of `HostPt`,
 * `=`, and a number. `HostPt` is `x:0, y:1`; it is the type
 * `ctx.brain.setVariable` takes the value under, since that method takes values
 * of the types the host registers.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { List } from "@wendoo/core";
import { Brain, type IBrainTileDef, mkVariableTileId } from "@wendoo/core/brain";
import { __test__appendTile } from "@wendoo/core/brain/__test__";
import { BrainDef, type BrainPageDef, type BrainRuleDef } from "@wendoo/core/brain/model";
import {
  BrainTileAccessorDef,
  BrainTileLiteralDef,
  BrainTileOperatorDef,
  BrainTileVariableDef,
} from "@wendoo/core/brain/tiles";
import { CoreOpId, CoreTypeIds, isNumberValue, mkTypeId, NativeType, type TypeId } from "@wendoo/core/runtime";
import { registerUserTile } from "../runtime/registration-bridge.js";
import { buildUserTileMetadata } from "../runtime/user-tile-metadata.js";
import { compileUserSources, mkUserSourceHost } from "../testsupport/run-user-source.js";

const kHostPt = mkTypeId(NativeType.Struct, "HostPt");

/** The module every tile imports: the declared types, and the types of the values handed over. */
const SHAPES = `
export interface Pt { x: number; y: number; }
export interface Box { p: Pt; }
export interface Turned { y: number; x: number; }

export class Flipped { y = 2; x = 5; }
export class Crate {
  q = 1;
  p: Pt = { x: 5, y: 2 };
}

export function declared(): Pt { return { x: 5, y: 2 }; }
export function flipped(): Pt { return new Flipped(); }
export function wide(): Pt {
  const value = { tag: 7, x: 5, y: 2 };
  return value;
}
export function turned(): Pt {
  const value: Turned = { y: 2, x: 5 };
  return value;
}
`;

const HEAD = `
import { Actuator, Sensor, type Context } from "wendoo";
import { type Box, Crate, declared, flipped, type Pt, turned, wide } from "./shapes";
`;

/** A sensor whose declared result is `type` and whose value is `expression`. */
function sensor(name: string, type: "Pt" | "Box", expression: string): string {
  return `${HEAD}
export default Sensor({
  name: "${name}",
  onExecute(ctx: Context): ${type} { return ${expression}; },
});
`;
}

/** The functions of `SHAPES` that make a value, by what the value is. */
const VALUES = [
  { name: "an object of the declared interface", make: "declared()" },
  { name: "an instance of a class with the fields in another order", make: "flipped()" },
  { name: "an object with one more field, declared first", make: "wide()" },
  { name: "a value of another interface", make: "turned()" },
] as const;

/**
 * Compiles the sensors `pt` (declared `Pt`, returning `point`) and `box`
 * (declared `Box`, returning `box`) and the actuator `put` (setting the brain
 * variable `h` to `point`), runs one think of the brain of `rules`, and
 * returns the number each of `names` holds after it, with the faults raised.
 */
function run(
  source: { point: string; box?: string },
  rules: readonly string[],
  names: readonly string[]
): { values: (number | undefined)[]; faults: string[] } {
  const host = mkUserSourceHost((b) => {
    b.runtime.types.addStructType("HostPt", {
      atomId: 1024,
      fields: List.from([
        { name: "x", typeId: CoreTypeIds.Number, fieldIndex: 0 },
        { name: "y", typeId: CoreTypeIds.Number, fieldIndex: 1 },
      ]),
    });
  });
  const { services } = host;
  const result = compileUserSources(
    {
      "shapes.ts": SHAPES,
      "pt.ts": sensor("pt", "Pt", source.point),
      "box.ts": sensor("box", "Box", source.box ?? `{ p: ${source.point} }`),
      "put.ts": `${HEAD}
import type { HostPt } from "wendoo";

export default Actuator({
  name: "put",
  onExecute(ctx: Context): void {
    const point: HostPt = ${source.point};
    ctx.brain.setVariable("h", point);
  },
});
`,
    },
    host
  );
  assert.deepStrictEqual([...result.tsErrors.values()].flat(), []);
  const words = new Map<string, IBrainTileDef>();
  const outputTypes = new Map<string, TypeId>();
  for (const name of ["pt", "box", "put"]) {
    const compiled = result.results.get(`${name}.ts`);
    assert.ok(compiled?.program, `diagnostics of ${name}: ${JSON.stringify(compiled?.diagnostics)}`);
    assert.deepStrictEqual(compiled.diagnostics, []);
    registerUserTile(compiled.program, services);
    const metadata = buildUserTileMetadata(compiled.program, (type) => services.runtime.types.resolveByName(type));
    assert.ok(metadata, `tile metadata of ${name}`);
    words.set(name, metadata.actionTile);
    if (compiled.program.outputType !== undefined) outputTypes.set(name, compiled.program.outputType);
  }
  const pt = outputTypes.get("pt");
  const box = outputTypes.get("box");
  assert.ok(pt && box, "both sensors declare a result type");

  words.set("=", new BrainTileOperatorDef(CoreOpId.Assign, {}, services));
  words.set(".x", new BrainTileAccessorDef(pt, "x", CoreTypeIds.Number));
  words.set(".y", new BrainTileAccessorDef(pt, "y", CoreTypeIds.Number));
  words.set(".p", new BrainTileAccessorDef(box, "p", pt));
  words.set("h.x", new BrainTileAccessorDef(kHostPt, "x", CoreTypeIds.Number));
  words.set("h.y", new BrainTileAccessorDef(kHostPt, "y", CoreTypeIds.Number));
  const wordOf = (word: string): IBrainTileDef => {
    const known = words.get(word);
    if (known) return known;
    if (!word.startsWith("$")) return new BrainTileLiteralDef(CoreTypeIds.Number, Number(word), {}, services);
    const name = word.slice(1);
    const type = name === "p" ? pt : name === "b" ? box : name === "h" ? kHostPt : CoreTypeIds.Number;
    const tile = new BrainTileVariableDef(mkVariableTileId(name), name, type, name);
    words.set(word, tile);
    return tile;
  };

  const brainDef = new BrainDef(services);
  const appended = brainDef.appendNewPage();
  assert.ok(appended.success, "expected a page");
  const page = appended.value.page as BrainPageDef;
  rules.forEach((line, index) => {
    const rule = index === 0 ? (page.children().get(0) as BrainRuleDef) : page.appendNewRule();
    for (const word of line.split(" ")) __test__appendTile(rule.do(), wordOf(word) as never);
  });

  const faults: string[] = [];
  const brain = new Brain(brainDef, services);
  brain.initialize(undefined, {
    onFiberFault: ({ err }) => {
      faults.push(err.message);
    },
  });
  brain.startup();
  brain.think(1000);
  const values = names.map((name) => {
    const value = brain.getVariable(name);
    return value !== undefined && isNumberValue(value) ? value.v : undefined;
  });
  return { values, faults };
}

for (const { name, make } of VALUES) {
  describe(`a tile declared to give a Pt gives ${name}`, () => {
    test("a rule reads its fields from the sensor", () => {
      const observed = run({ point: make }, ["$n = pt .x", "$m = pt .y"], ["n", "m"]);
      assert.deepStrictEqual(observed, { values: [5, 2], faults: [] });
    });

    test("a rule reads its fields through a variable", () => {
      const observed = run({ point: make }, ["$p = pt", "$n = $p .x", "$m = $p .y"], ["n", "m"]);
      assert.deepStrictEqual(observed, { values: [5, 2], faults: [] });
    });

    test("a rule stores into its field `x` alone", () => {
      const observed = run({ point: make }, ["$p = pt", "$p .x = 9", "$n = $p .x", "$m = $p .y"], ["n", "m"]);
      assert.deepStrictEqual(observed, { values: [9, 2], faults: [] });
    });

    test("a rule reads and writes back through it in a struct the sensor returns", () => {
      const observed = run(
        { point: make },
        ["$n = box .p .x", "$b = box", "$b .p .x = 9", "$m = $b .p .x", "$k = $b .p .y"],
        ["n", "m", "k"]
      );
      assert.deepStrictEqual(observed, { values: [5, 9, 2], faults: [] });
    });

    test("a rule reads its fields from a brain variable the tile set", () => {
      const observed = run({ point: make }, ["put", "$n = $h h.x", "$m = $h h.y"], ["n", "m"]);
      assert.deepStrictEqual(observed, { values: [5, 2], faults: [] });
    });
  });
}

describe("a tile declared to give a Box gives an instance of a class with one more field, declared first", () => {
  const source = { point: "declared()", box: "new Crate()" };

  test("a rule reads through its field `p`", () => {
    const observed = run(source, ["$n = box .p .x", "$m = box .p .y"], ["n", "m"]);
    assert.deepStrictEqual(observed, { values: [5, 2], faults: [] });
  });

  test("a rule writes back through its field `p`", () => {
    const observed = run(source, ["$b = box", "$b .p .x = 9", "$n = $b .p .x", "$m = $b .p .y"], ["n", "m"]);
    assert.deepStrictEqual(observed, { values: [9, 2], faults: [] });
  });
});
