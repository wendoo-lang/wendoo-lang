/**
 * Whether a brain, or one page of it, holds a tile with a capability bit
 * (`pageHasCapability`, `brainHasCapability`).
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  APP_CAPABILITY_BIT_OFFSET,
  BitSet,
  brainHasCapability,
  coreModule,
  createWendooEnvironment,
  mkCallDef,
  pageHasCapability,
} from "@wendoo/core/app";
import type { IBrainRuleDef } from "@wendoo/core/brain";
import { BrainDef } from "@wendoo/core/brain/model";
import { BrainTileSensorDef } from "@wendoo/core/brain/tiles";
import { CoreTypeIds } from "@wendoo/core/runtime";

const BIT = APP_CAPABILITY_BIT_OFFSET + 5;
const OTHER_BIT = APP_CAPABILITY_BIT_OFFSET + 6;

const callDef = mkCallDef({ type: "bag", items: [] });

function sensorTile(key: string, ...bits: number[]): BrainTileSensorDef {
  const capabilities = new BitSet();
  for (const bit of bits) capabilities.set(bit);
  return new BrainTileSensorDef(
    key,
    { key, kind: "sensor", callDef, isAsync: false, outputType: CoreTypeIds.Number },
    { capabilities }
  );
}

/** An environment, and a brain of it with two pages of one empty rule each. */
function setUp() {
  const environment = createWendooEnvironment({ modules: [coreModule()] });
  const brain = BrainDef.emptyBrainDef(environment.brainServices, "Brain");
  brain.appendNewPage();
  const rules = brain
    .pages()
    .toArray()
    .map((page) => page.children().get(0));
  return { environment, brain, rules };
}

function childOf(rule: IBrainRuleDef): IBrainRuleDef {
  const child = rule.page()!.appendNewRule()!;
  child.indent();
  assert.equal(child.ancestor(), rule);
  return child;
}

describe("a brain asked for a capability bit", () => {
  test("has none while no tile has it", () => {
    const { brain, rules } = setUp();
    rules[0]!.when().appendTile(sensorTile("other", OTHER_BIT));

    assert.equal(brainHasCapability(brain, BIT), false);
  });

  for (const side of ["when", "do"] as const) {
    test(`has the bit of a tile on the ${side} side, on the page of that tile alone`, () => {
      const { brain, rules } = setUp();
      rules[1]![side]().appendTile(sensorTile("reader", BIT));

      assert.equal(brainHasCapability(brain, BIT), true);
      assert.deepEqual(
        brain
          .pages()
          .toArray()
          .map((page) => pageHasCapability(page, BIT)),
        [false, true]
      );
    });
  }

  test("has the bit of a tile in a rule nested two levels deep", () => {
    const { brain, rules } = setUp();
    const child = childOf(rules[0]!);
    const grandchild = child.page()!.appendNewRule()!;
    grandchild.indent();
    grandchild.indent();
    assert.equal(grandchild.ancestor(), child);
    grandchild.when().appendTile(sensorTile("reader", BIT));

    assert.equal(brainHasCapability(brain, BIT), true);
  });
});
