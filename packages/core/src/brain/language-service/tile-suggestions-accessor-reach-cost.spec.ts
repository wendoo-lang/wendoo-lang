/**
 * The tile picker's reach through accessors (invariant 11 of
 * `tile-suggestions.instructions.md`) costs no more than the struct graph:
 * for one way a value fits where it stands, the answer for a struct type is a
 * shortest path over the types and accessors reachable from it, computed once,
 * however many accessor paths the graph holds.
 *
 * Each environment holds core's module and one module of struct types:
 *   Leaf     field `v` a number; `takeLeaf` takes a `Leaf`
 *   Lone     field `x` a number: it reaches no `Leaf`
 *   lattice  `L` layers of `W` types (`Lat<layer>x<i>`), each with a string
 *            field `k`; each type of a layer but the last holds a field
 *            `f<j>` of every type of the next layer, each type of the last a
 *            field `leaf` of type `Leaf`. Defined last layer first with
 *            `defineType` alone, so it has no cycle; from the first layer
 *            `W` to the power `L - 1` accessor paths reach a `Leaf`.
 *   ring     `N` types (`Ring<i>`), each with a string field `k`, the first
 *            also a field `leaf` of type `Leaf`; once every type is defined,
 *            each gains a field `w<s>` of the type `s` places on, for `s`
 *            from 1 to `D`, through `addStructFields`, with an accessor tile
 *            registered for it, so every type lies on cycles.
 * Every struct type has a variable tile.
 *
 * Each graph is asked two questions: where the value of `takeLeaf` starts,
 * the variable of the first type is offered and that of `Lone` is not; after
 * that variable, the accessors to the next types are offered and `k` is not.
 * Each test first asks a gate graph, on which a reach that follows every
 * accessor path takes seconds and fails the time bound, then a graph with
 * astronomically many paths, which such a reach would not finish. `node:test`'s
 * `timeout` option cannot stop a synchronous call, so the bounds are asserted
 * on the fastest of three runs of each question; they are far above what the
 * questions take.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { WendooModule, WendooModuleApi } from "@wendoo/core";
import { coreModule, createHostActuator, createWendooEnvironment, List } from "@wendoo/core";
import type { BrainServices, IBrainTileDef, ITileCatalog } from "@wendoo/core/brain";
import { mkVariableTileId, RuleSide } from "@wendoo/core/brain";
import { buildInsertionContext, suggestTiles } from "@wendoo/core/brain/language-service";
import { BrainTileAccessorDef, BrainTileVariableDef } from "@wendoo/core/brain/tiles";
import {
  bag,
  CoreTypeIds,
  mkCallDef,
  mkTypeId,
  NativeType,
  param,
  TARGET_ACTION_ID_BASE,
  TARGET_FUNC_ID_BASE,
  TARGET_TYPE_ATOM_BASE,
  type TypeId,
  VOID_VALUE,
} from "@wendoo/core/runtime";

/** A struct graph: the lattice of `layers` layers of `width` types, or the ring of `size` types each holding the next `reach`. */
type StructGraph =
  | { readonly kind: "lattice"; readonly width: number; readonly layers: number }
  | { readonly kind: "ring"; readonly size: number; readonly reach: number };

/** The most milliseconds one question may take. */
const kBoundMs = 1000;

const typeIdOf = (name: string): TypeId =>
  name === "number" ? CoreTypeIds.Number : name === "string" ? CoreTypeIds.String : mkTypeId(NativeType.Struct, name);

const variableIdOf = (name: string): string => mkVariableTileId(`reach.var.${name}`);

const accessorIdOf = (struct: string, field: string): string => `tile.accessor->struct:<${struct}>->${field}`;

/** The struct types of `graph` in definition order, each with its fields, and the fields added once all are defined. */
function graphTypes(graph: StructGraph): {
  defined: [string, [string, string][]][];
  added: [string, string, string][];
} {
  const defined: [string, [string, string][]][] = [];
  const added: [string, string, string][] = [];
  if (graph.kind === "lattice") {
    for (let layer = graph.layers - 1; layer >= 0; layer--) {
      for (let i = 0; i < graph.width; i++) {
        const fields: [string, string][] = [["k", "string"]];
        if (layer === graph.layers - 1) fields.push(["leaf", "Leaf"]);
        else for (let j = 0; j < graph.width; j++) fields.push([`f${j}`, `Lat${layer + 1}x${j}`]);
        defined.push([`Lat${layer}x${i}`, fields]);
      }
    }
  } else {
    for (let i = 0; i < graph.size; i++) {
      defined.push([
        `Ring${i}`,
        i === 0
          ? [
              ["k", "string"],
              ["leaf", "Leaf"],
            ]
          : [["k", "string"]],
      ]);
      for (let s = 1; s <= graph.reach; s++) added.push([`Ring${i}`, `w${s}`, `Ring${(i + s) % graph.size}`]);
    }
  }
  return { defined, added };
}

/** The module of `Leaf`, `Lone`, the types of `graph`, a variable of each, and `takeLeaf`. */
function graphModule(graph: StructGraph): WendooModule {
  const { defined, added } = graphTypes(graph);
  return {
    id: "reach.graph",
    install(api: WendooModuleApi): void {
      let atom = TARGET_TYPE_ATOM_BASE + 700;
      const structs: [string, [string, string][]][] = [
        ["Leaf", [["v", "number"]]],
        ["Lone", [["x", "number"]]],
        ...defined,
      ];
      for (const [name, fields] of structs) {
        api.defineType({
          coreType: NativeType.Struct,
          typeId: typeIdOf(name),
          name,
          atomId: atom++,
          nominal: true,
          fields: List.from(
            fields.map(([field, type], fieldIndex) => ({ name: field, typeId: typeIdOf(type), fieldIndex }))
          ),
          accessors: true,
        });
        api.registerTile(
          new BrainTileVariableDef(variableIdOf(name), `reach.${name}`, typeIdOf(name), `reach.var.${name}`)
        );
      }
      const types = api.brainServices.runtime.types;
      const fieldCount = new Map(structs.map(([name, fields]) => [name, fields.length]));
      for (const [struct, field, fieldType] of added) {
        const fieldIndex = fieldCount.get(struct) ?? 0;
        fieldCount.set(struct, fieldIndex + 1);
        types.addStructFields(typeIdOf(struct), List.from([{ name: field, typeId: typeIdOf(fieldType), fieldIndex }]));
        api.registerTile(new BrainTileAccessorDef(typeIdOf(struct), field, typeIdOf(fieldType)));
      }
      api.registerParameters([{ id: "anon.Leaf", dataType: typeIdOf("Leaf"), hidden: true }]);
      api.registerHostActuator(
        createHostActuator({
          key: "reach.takeLeaf",
          actionId: TARGET_ACTION_ID_BASE + 1300,
          fnId: TARGET_FUNC_ID_BASE + 1300,
          callDef: mkCallDef(bag(param("anon.Leaf", { anonymous: true }))),
          fn: { exec: () => VOID_VALUE },
        })
      );
    },
  };
}

/** The first type of `graph`, the accessors it offers after a variable of it, and the accessor off every path. */
function firstTypeOf(graph: StructGraph): { name: string; onPath: string[]; offPath: string } {
  if (graph.kind === "lattice") {
    const onPath = Array.from({ length: graph.width }, (_, j) => accessorIdOf("Lat0x0", `f${j}`));
    return { name: "Lat0x0", onPath, offPath: accessorIdOf("Lat0x0", "k") };
  }
  const onPath = Array.from({ length: graph.reach }, (_, s) => accessorIdOf("Ring0", `w${s + 1}`));
  return { name: "Ring0", onPath: [...onPath, accessorIdOf("Ring0", "leaf")], offPath: accessorIdOf("Ring0", "k") };
}

/** The fastest of three runs of `question`, in milliseconds, and its last answer. */
function fastest<T>(question: () => T): { ms: number; answer: T } {
  let ms = Number.POSITIVE_INFINITY;
  let answer: T | undefined;
  for (let run = 0; run < 3; run++) {
    const start = performance.now();
    answer = question();
    ms = Math.min(ms, performance.now() - start);
  }
  return { ms, answer: answer! };
}

/** Asks `graph` both questions, asserting the offers and that each takes less than the bound. */
function asksWithinBound(graph: StructGraph): void {
  const services: BrainServices = createWendooEnvironment({
    modules: [coreModule(), graphModule(graph)],
  }).brainServices;
  const catalog: ITileCatalog = services.edit.tiles;
  const catalogs = List.from([catalog]);
  const tileOf = (id: string): IBrainTileDef => {
    const found = catalog.get(id);
    assert.ok(found, id);
    return found;
  };
  const offers = (ids: readonly string[]): string[] => {
    const context = buildInsertionContext({ side: RuleSide.Do, existingTiles: List.from(ids.map(tileOf)) });
    const offer = suggestTiles(context, catalogs, services);
    return [...offer.exact.toArray(), ...offer.withConversion.toArray()].map((s) => s.tileDef.tileId);
  };
  const shape = JSON.stringify(graph);
  const head = "tile.actuator->reach.takeLeaf";
  const first = firstTypeOf(graph);

  const atStart = fastest(() => offers([head]));
  assert.ok(
    atStart.ms < kBoundMs,
    `${shape}: the value start answers within ${kBoundMs} ms (took ${atStart.ms.toFixed(1)} ms)`
  );
  assert.ok(atStart.answer.includes(variableIdOf(first.name)), `${shape}: ${first.name} offered`);
  assert.ok(!atStart.answer.includes(variableIdOf("Lone")), `${shape}: Lone withheld`);

  const afterValue = fastest(() => offers([head, variableIdOf(first.name)]));
  assert.ok(
    afterValue.ms < kBoundMs,
    `${shape}: after a value answers within ${kBoundMs} ms (took ${afterValue.ms.toFixed(1)} ms)`
  );
  for (const id of first.onPath) assert.ok(afterValue.answer.includes(id), `${shape}: ${id} offered`);
  assert.ok(!afterValue.answer.includes(first.offPath), `${shape}: ${first.offPath} withheld`);
}

describe("the reach through accessors costs no more than the struct graph", () => {
  test("a lattice without cycles", () => {
    asksWithinBound({ kind: "lattice", width: 6, layers: 8 });
    asksWithinBound({ kind: "lattice", width: 6, layers: 12 });
  });

  test("a ring whose types hold one another", () => {
    asksWithinBound({ kind: "ring", size: 18, reach: 3 });
    asksWithinBound({ kind: "ring", size: 48, reach: 3 });
  });
});
