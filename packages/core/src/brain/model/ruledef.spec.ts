import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { List } from "@wendoo/core";
import { type BrainServices, CoreCapabilityBits, mkVariableTileId, RuleTriggerMode } from "@wendoo/core/brain";
import { __test__appendTile, __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { ParseDiagCode, type TypecheckResult } from "@wendoo/core/brain/compiler";
import type { BrainJson, RuleJson } from "@wendoo/core/brain/model";
import { BrainDef, BrainPageDef, BrainRuleDef, kMaxBrainRuleDepth } from "@wendoo/core/brain/model";
import {
  BrainTileActuatorDef,
  BrainTileLiteralDef,
  BrainTileOutputDef,
  BrainTileSensorDef,
  BrainTileVariableDef,
} from "@wendoo/core/brain/tiles";
import { bag, CoreTypeIds, mkActionDescriptor, mkCallDef, NIL_VALUE } from "@wendoo/core/runtime";
import { BitSet } from "@wendoo/core/util";

let services: BrainServices;

before(() => {
  services = __test__createBrainServices();
});

describe("BrainRuleDef", () => {
  test("clone resolves both global and brain-local tiles", () => {
    const brain = new BrainDef(services);
    const page = new BrainPageDef(services.app.rng);
    brain.addPage(page);

    const rule = page.appendNewRule() as BrainRuleDef;
    const globalTile = services.edit.tiles.get("tile.op->add");
    assert.ok(globalTile);

    const literalTile = new BrainTileLiteralDef(CoreTypeIds.Number, 1, {}, services);
    brain.catalog().registerTileDef(literalTile);

    __test__appendTile(rule.when(), globalTile);
    __test__appendTile(rule.do(), literalTile);

    const cloned = rule.clone();

    assert.equal(cloned.when().tiles().size(), 1);
    assert.equal(cloned.do().tiles().size(), 1);
    assert.equal(cloned.when().tiles().get(0).tileId, globalTile.tileId);
    assert.equal(cloned.do().tiles().get(0).tileId, literalTile.tileId);
  });

  describe("ruleId", () => {
    /** A brain of one page carrying `count` root rules. */
    function pageOfRules(count: number): { brain: BrainDef; page: BrainPageDef; rules: BrainRuleDef[] } {
      const brain = new BrainDef(services);
      const page = new BrainPageDef(services.app.rng);
      brain.addPage(page);
      const rules: BrainRuleDef[] = [];
      for (let i = 0; i < count; i++) rules.push(page.appendNewRule() as BrainRuleDef);
      return { brain, page, rules };
    }

    /** Every rule of `brain`, at any depth, in document order. */
    function allRules(brain: BrainDef): BrainRuleDef[] {
      const out: BrainRuleDef[] = [];
      const visit = (rules: readonly BrainRuleDef[]) => {
        for (const rule of rules) {
          out.push(rule);
          visit(rule.children().toArray() as BrainRuleDef[]);
        }
      };
      for (const page of brain.pages().toArray()) visit(page.children().toArray() as BrainRuleDef[]);
      return out;
    }

    test("is minted at creation and no two rules of a document share one", () => {
      const { brain, rules } = pageOfRules(2);
      rules[0]!.appendNewRule();

      const ids = allRules(brain).map((rule) => rule.ruleId());
      assert.equal(ids.length, 3);
      assert.equal(new Set(ids).size, 3);
      for (const id of ids) assert.ok(id.length > 0);
    });

    test("survives the structural edits the editor already makes", () => {
      const { brain, page, rules } = pageOfRules(3);
      const before = rules.map((rule) => rule.ruleId());

      rules[1]!.indent();
      rules[2]!.moveUp();
      rules[2]!.moveTo(undefined, page, 0);
      __test__appendTile(rules[0]!.when(), services.edit.tiles.get("tile.op->add")!);

      assert.deepEqual(
        rules.map((rule) => rule.ruleId()),
        before
      );
      assert.equal(new Set(allRules(brain).map((rule) => rule.ruleId())).size, 3);
    });

    test("round-trips through JSON, and a document saved without ids mints them on load", () => {
      const { brain, rules } = pageOfRules(2);
      rules[0]!.appendNewRule();
      const saved = brain.toJson();
      const ids = allRules(brain).map((rule) => rule.ruleId());

      const reopened = BrainDef.fromJson(saved, services);
      assert.deepEqual(
        allRules(reopened).map((rule) => rule.ruleId()),
        ids
      );

      const stripIds = (rule: RuleJson): RuleJson => ({
        ...rule,
        ruleId: undefined,
        children: List.from(rule.children.toArray().map(stripIds)),
      });
      const legacy: BrainJson = {
        ...saved,
        pages: List.from(
          saved.pages.toArray().map((page) => ({ ...page, rules: List.from(page.rules.toArray().map(stripIds)) }))
        ),
      };
      const loaded = allRules(BrainDef.fromJson(legacy, services));
      const minted = loaded.map((rule) => rule.ruleId());
      assert.equal(minted.length, ids.length);
      assert.equal(new Set(minted).size, minted.length);
      for (const id of minted) assert.ok(id.length > 0);
    });

    test("mintNewRuleIds gives a deserialized copy a fresh identity for its whole subtree", () => {
      const { brain, rules } = pageOfRules(1);
      rules[0]!.appendNewRule();
      const original = allRules(brain).map((rule) => rule.ruleId());

      const copy = BrainRuleDef.fromJson(rules[0]!.toJson(), brain.pages().get(0), brain);
      assert.deepEqual(
        [copy.ruleId(), (copy.children().get(0) as BrainRuleDef).ruleId()],
        original,
        "a copy deserialized from the rule's own JSON carries its ids"
      );

      copy.mintNewRuleIds();
      const renewed = [copy.ruleId(), (copy.children().get(0) as BrainRuleDef).ruleId()];
      assert.equal(new Set([...original, ...renewed]).size, 4);
    });
  });

  describe("moveTo", () => {
    test("reorders siblings within page", () => {
      const brain = new BrainDef(services);
      const page = new BrainPageDef(services.app.rng);
      brain.addPage(page);
      const a = page.appendNewRule() as BrainRuleDef;
      const b = page.appendNewRule() as BrainRuleDef;
      const c = page.appendNewRule() as BrainRuleDef;

      assert.equal(a.moveTo(undefined, page, 2), true);
      assert.equal(page.children().get(0), b);
      assert.equal(page.children().get(1), c);
      assert.equal(page.children().get(2), a);
    });

    test("moves page-level rule under another rule", () => {
      const brain = new BrainDef(services);
      const page = new BrainPageDef(services.app.rng);
      brain.addPage(page);
      const a = page.appendNewRule() as BrainRuleDef;
      const b = page.appendNewRule() as BrainRuleDef;

      assert.equal(b.moveTo(a, undefined, 0), true);
      assert.equal(page.children().size(), 1);
      assert.equal(a.children().size(), 1);
      assert.equal(a.children().get(0), b);
      assert.equal(b.ancestor(), a);
      assert.equal(b.page(), page);
    });

    test("moves child rule back to page level", () => {
      const brain = new BrainDef(services);
      const page = new BrainPageDef(services.app.rng);
      brain.addPage(page);
      const a = page.appendNewRule() as BrainRuleDef;
      const b = page.appendNewRule() as BrainRuleDef;
      b.moveTo(a, undefined, 0);

      assert.equal(b.moveTo(undefined, page, 0), true);
      assert.equal(page.children().get(0), b);
      assert.equal(a.children().size(), 0);
      assert.equal(b.ancestor(), undefined);
    });

    test("no-op when moving to current location", () => {
      const brain = new BrainDef(services);
      const page = new BrainPageDef(services.app.rng);
      brain.addPage(page);
      const a = page.appendNewRule() as BrainRuleDef;
      const b = page.appendNewRule() as BrainRuleDef;

      assert.equal(b.moveTo(undefined, page, 1), true);
      assert.equal(page.children().get(0), a);
      assert.equal(page.children().get(1), b);
    });

    test("rejects moving rule into its own descendant", () => {
      const brain = new BrainDef(services);
      const page = new BrainPageDef(services.app.rng);
      brain.addPage(page);
      const a = page.appendNewRule() as BrainRuleDef;
      const b = page.appendNewRule() as BrainRuleDef;
      b.moveTo(a, undefined, 0);

      assert.equal(a.moveTo(b, undefined, 0), false);
      assert.equal(page.children().get(0), a);
      assert.equal(a.children().get(0), b);
    });

    test("rejects when both or neither destination provided", () => {
      const brain = new BrainDef(services);
      const page = new BrainPageDef(services.app.rng);
      brain.addPage(page);
      const a = page.appendNewRule() as BrainRuleDef;

      assert.equal(a.moveTo(undefined, undefined, 0), false);
    });

    test("subtree moves with the rule", () => {
      const brain = new BrainDef(services);
      const page = new BrainPageDef(services.app.rng);
      brain.addPage(page);
      const a = page.appendNewRule() as BrainRuleDef;
      const b = page.appendNewRule() as BrainRuleDef;
      const c = page.appendNewRule() as BrainRuleDef;
      const childOfB = b.appendNewRule() as BrainRuleDef;

      assert.equal(b.moveTo(c, undefined, 0), true);
      assert.equal(page.children().size(), 2);
      assert.equal(c.children().get(0), b);
      assert.equal(b.children().get(0), childOfB);
      assert.equal(childOfB.ancestor(), b);
      assert.equal(a.ancestor(), undefined);
    });
  });

  describe("a rule standing in a page's child list is attached to that page", () => {
    /**
     * A page holding one rule with one child, where the child was created
     * directly under its parent and so has never stood in the page's own child
     * list.
     */
    function pageWithNestedChild(): { page: BrainPageDef; parent: BrainRuleDef; child: BrainRuleDef } {
      const brain = new BrainDef(services);
      const page = new BrainPageDef(services.app.rng);
      brain.addPage(page);
      const parent = page.appendNewRule() as BrainRuleDef;
      const child = parent.appendNewRule() as BrainRuleDef;
      return { page, parent, child };
    }

    /**
     * Assert that `rule` is live where the page's child list holds it: it names
     * its page and brain, and every move it could make answers for itself.
     */
    function assertAttached(page: BrainPageDef, rule: BrainRuleDef): void {
      assert.equal(page.children().indexOf(rule) >= 0, true, "the page's child list must hold the rule");
      assert.equal(rule.page(), page, "the rule must name the page holding it");
      assert.notEqual(rule.brain(), undefined, "the rule must reach its brain");
      assert.equal(rule.canMoveUp(), page.children().indexOf(rule) > 0);
      assert.equal(rule.canMoveDown(), page.children().indexOf(rule) < page.children().size() - 1);
      assert.equal(rule.canIndent(), page.children().indexOf(rule) > 0);
      assert.equal(rule.canOutdent(), false, "a rule at page level has nothing to outdent to");
    }

    test("outdent to page level attaches the rule", () => {
      const { page, child } = pageWithNestedChild();
      assert.equal(child.outdent(), true);
      assertAttached(page, child);
    });

    test("moveTo page level attaches the rule", () => {
      const { page, child } = pageWithNestedChild();
      assert.equal(child.moveTo(undefined, page, 1), true);
      assertAttached(page, child);
    });

    test("a rule outdented to page level can be indented back", () => {
      const { page, parent, child } = pageWithNestedChild();
      child.outdent();
      assert.equal(child.indent(), true);
      assert.equal(parent.children().get(0), child);
      assert.equal(page.children().size(), 1);
    });
  });

  describe("typecheck hierarchy providers", () => {
    /** Parse diagnostic codes reported for one side of a rule by typecheck(). */
    function typecheckSideDiags(rule: BrainRuleDef, side: "when" | "do"): number[] {
      const codes: number[] = [];
      const tileSet = side === "when" ? rule.when() : rule.do();
      const unsub = tileSet.events().on("tileSet_typechecked", (data) => {
        const result = data.typecheckResult as TypecheckResult;
        const sideResult = side === "when" ? result.whenParseResult : result.doParseResult;
        sideResult.diags.forEach((diag) => {
          codes.push(diag.code as number);
        });
      });
      rule.typecheck();
      unsub();
      return codes;
    }

    test("an ancestor's providing sensor satisfies a child rule's output tile", () => {
      const out = new BrainTileOutputDef(CoreTypeIds.Number, "tcSignal", { metadata: { label: "tc signal" } });
      const fnEntry = services.runtime.functions.register(
        4401,
        "test-tc-provider",
        false,
        { exec: () => NIL_VALUE },
        mkCallDef(bag())
      );
      const provider = new BrainTileSensorDef(
        "test-tc-provider",
        mkActionDescriptor("sensor", fnEntry, CoreTypeIds.Number),
        { metadata: { label: "tc provider" }, providedOutputs: List.from([out.outputKey]) }
      );

      const brain = BrainDef.emptyBrainDef(services, "tc-provider-brain");
      const rule = brain.pages().get(0).children().get(0) as BrainRuleDef;
      __test__appendTile(rule.when(), provider);
      const child = rule.appendNewRule();
      __test__appendTile(child.do(), out);

      const codes = typecheckSideDiags(child, "do");
      assert.ok(
        !codes.includes(ParseDiagCode.OutputTileMissingProvider),
        "the ancestor's provider must satisfy the child's output tile"
      );
    });

    test("an output tile with no provider anywhere in the hierarchy is diagnosed", () => {
      const out = new BrainTileOutputDef(CoreTypeIds.Number, "tcOrphan", { metadata: { label: "tc orphan" } });
      const brain = BrainDef.emptyBrainDef(services, "tc-orphan-brain");
      const rule = brain.pages().get(0).children().get(0) as BrainRuleDef;
      __test__appendTile(rule.do(), out);

      const codes = typecheckSideDiags(rule, "do");
      assert.ok(
        codes.includes(ParseDiagCode.OutputTileMissingProvider),
        "an orphan output tile must carry OutputTileMissingProvider"
      );
    });

    test("an ancestor's capability provider satisfies a child rule's gated tile", () => {
      const capabilityBit = 9;
      const fnEntry = services.runtime.functions.register(
        4402,
        "test-tc-cap-provider",
        false,
        { exec: () => NIL_VALUE },
        mkCallDef(bag())
      );
      const provider = new BrainTileSensorDef(
        "test-tc-cap-provider",
        mkActionDescriptor("sensor", fnEntry, CoreTypeIds.Number),
        { metadata: { label: "tc cap provider" }, capabilities: new BitSet().set(capabilityBit) }
      );
      const gated = new BrainTileLiteralDef(
        CoreTypeIds.Number,
        11,
        { metadata: { label: "tc gated" }, persist: false, requirements: new BitSet().set(capabilityBit) },
        services
      );

      const brain = BrainDef.emptyBrainDef(services, "tc-cap-provider-brain");
      const rule = brain.pages().get(0).children().get(0) as BrainRuleDef;
      __test__appendTile(rule.when(), provider);
      const child = rule.appendNewRule();
      __test__appendTile(child.do(), gated);

      const codes = typecheckSideDiags(child, "do");
      assert.ok(
        !codes.includes(ParseDiagCode.TileRequirementsNotProvided),
        "the ancestor's capability provider must satisfy the child's gated tile"
      );
    });

    test("a gated tile with no capability provider anywhere in the hierarchy is diagnosed", () => {
      const gated = new BrainTileLiteralDef(
        CoreTypeIds.Number,
        12,
        { metadata: { label: "tc orphan gated" }, persist: false, requirements: new BitSet().set(10) },
        services
      );
      const brain = BrainDef.emptyBrainDef(services, "tc-cap-orphan-brain");
      const rule = brain.pages().get(0).children().get(0) as BrainRuleDef;
      __test__appendTile(rule.do(), gated);

      const codes = typecheckSideDiags(rule, "do");
      assert.ok(
        codes.includes(ParseDiagCode.TileRequirementsNotProvided),
        "an orphan gated tile must carry TileRequirementsNotProvided"
      );
    });

    /** A Number-producing WHEN sensor and a DO actuator consuming a Number WHEN result, registered under fresh function ids. */
    function whenResultProbePair(baseFnId: number): { producer: BrainTileSensorDef; consumer: BrainTileActuatorDef } {
      const producerFn = services.runtime.functions.register(
        baseFnId,
        `test-tc-when-producer-${baseFnId}`,
        false,
        { exec: () => NIL_VALUE },
        mkCallDef(bag())
      );
      const producer = new BrainTileSensorDef(
        `test-tc-when-producer-${baseFnId}`,
        mkActionDescriptor("sensor", producerFn, CoreTypeIds.Number),
        { metadata: { label: "tc when producer" } }
      );
      const consumerFn = services.runtime.functions.register(
        baseFnId + 1,
        `test-tc-when-consumer-${baseFnId}`,
        false,
        { exec: () => NIL_VALUE },
        mkCallDef(bag())
      );
      const consumer = new BrainTileActuatorDef(
        `test-tc-when-consumer-${baseFnId}`,
        mkActionDescriptor("actuator", consumerFn),
        { metadata: { label: "tc when consumer" }, consumesWhenResult: CoreTypeIds.Number }
      );
      return { producer, consumer };
    }

    test("an ancestor's WHEN result satisfies a child rule's consumer through the empty-WHEN fall-through", () => {
      const { producer, consumer } = whenResultProbePair(4403);
      const brain = BrainDef.emptyBrainDef(services, "tc-when-result-brain");
      const rule = brain.pages().get(0).children().get(0) as BrainRuleDef;
      __test__appendTile(rule.when(), producer);
      const child = rule.appendNewRule();
      __test__appendTile(child.do(), consumer);

      const codes = typecheckSideDiags(child, "do");
      assert.ok(
        !codes.includes(ParseDiagCode.TileWhenResultUnavailable),
        "the ancestor's WHEN result must satisfy the child's consumer"
      );
    });

    test("a consumer with no compatible WHEN result anywhere in the hierarchy is diagnosed", () => {
      const { consumer } = whenResultProbePair(4405);
      const brain = BrainDef.emptyBrainDef(services, "tc-when-orphan-brain");
      const rule = brain.pages().get(0).children().get(0) as BrainRuleDef;
      __test__appendTile(rule.do(), consumer);

      const codes = typecheckSideDiags(rule, "do");
      assert.ok(
        codes.includes(ParseDiagCode.TileWhenResultUnavailable),
        "an orphan WHEN-result consumer must carry TileWhenResultUnavailable"
      );
    });

    /** A WHEN-side Boolean sensor declaring the preceding-sibling requirement. */
    function precedingSiblingProbe(fnId: number): BrainTileSensorDef {
      const fnEntry = services.runtime.functions.register(
        fnId,
        `test-tc-sibling-reader-${fnId}`,
        false,
        { exec: () => NIL_VALUE },
        mkCallDef(bag())
      );
      return new BrainTileSensorDef(
        `test-tc-sibling-reader-${fnId}`,
        mkActionDescriptor("sensor", fnEntry, CoreTypeIds.Boolean),
        {
          metadata: { label: "tc sibling reader" },
          capabilities: new BitSet().set(CoreCapabilityBits.RequiresPrecedingSiblingRule),
        }
      );
    }

    test("a tile reading the rule above it is clean while that rule is there", () => {
      const brain = BrainDef.emptyBrainDef(services, "tc-sibling-present-brain");
      const page = brain.pages().get(0);
      __test__appendTile(page.children().get(0).when(), precedingSiblingProbe(4411));
      const second = page.appendNewRule() as BrainRuleDef;
      __test__appendTile(second.when(), precedingSiblingProbe(4412));

      const codes = typecheckSideDiags(second, "when");
      assert.ok(
        !codes.includes(ParseDiagCode.NoPrecedingSiblingRule),
        "a rule with a rule above it must not carry NoPrecedingSiblingRule"
      );
    });

    test("removing the rules above re-derives the subject and diagnoses the tile", () => {
      const brain = BrainDef.emptyBrainDef(services, "tc-sibling-removed-brain");
      const page = brain.pages().get(0);
      const second = page.appendNewRule() as BrainRuleDef;
      __test__appendTile(second.when(), precedingSiblingProbe(4413));
      assert.ok(!typecheckSideDiags(second, "when").includes(ParseDiagCode.NoPrecedingSiblingRule));

      page.removeRuleAtIndex(0);

      const codes = typecheckSideDiags(second, "when");
      assert.ok(
        codes.includes(ParseDiagCode.NoPrecedingSiblingRule),
        "the rule left first at its level must carry NoPrecedingSiblingRule on the next typecheck"
      );
    });
  });

  describe("dirty propagation", () => {
    /**
     * A brain holding a single chain of `length` rules, each the only child of
     * the one above it. The returned rules run root-first, so index `i` is the
     * rule at nesting depth `i`.
     */
    function ruleChain(name: string, length: number): { brain: BrainDef; rules: BrainRuleDef[] } {
      const brain = BrainDef.emptyBrainDef(services, name);
      const rules: BrainRuleDef[] = [];
      let current = brain.pages().get(0).children().get(0) as BrainRuleDef;
      rules.push(current);
      for (let i = 1; i < length; i++) {
        current = current.appendNewRule();
        rules.push(current);
      }
      return { brain, rules };
    }

    /** Per-rule counts of `tileSet_dirtyChanged` events carrying `isDirty: true`. */
    interface DirtyMarkCounts {
      /** WHEN-side marks, indexed by the rule's position in the watched list. */
      readonly when: number[];
      /** DO-side marks, indexed by the rule's position in the watched list. */
      readonly do: number[];
      /** Sum of every WHEN-side and DO-side mark counted so far. */
      total(): number;
      /** Stop counting. */
      stop(): void;
    }

    /** Start counting dirty marks on both sides of every rule in `rules`. */
    function watchDirtyMarks(rules: BrainRuleDef[]): DirtyMarkCounts {
      const whenCounts = rules.map(() => 0);
      const doCounts = rules.map(() => 0);
      const unsubs: Array<() => void> = [];
      rules.forEach((rule, index) => {
        unsubs.push(
          rule
            .when()
            .events()
            .on("tileSet_dirtyChanged", (data) => {
              if (data.isDirty) whenCounts[index]++;
            })
        );
        unsubs.push(
          rule
            .do()
            .events()
            .on("tileSet_dirtyChanged", (data) => {
              if (data.isDirty) doCounts[index]++;
            })
        );
      });
      return {
        when: whenCounts,
        do: doCounts,
        total: () => whenCounts.reduce((a, b) => a + b, 0) + doCounts.reduce((a, b) => a + b, 0),
        stop: () => {
          unsubs.forEach((unsub) => {
            unsub();
          });
        },
      };
    }

    /** A tile that can stand on either side of a rule. */
    function editableTile(): BrainTileLiteralDef {
      return new BrainTileLiteralDef(CoreTypeIds.Number, 3, {}, services);
    }

    test("markDirty marks both sides of every rule in the subtree, at every depth", () => {
      const { rules } = ruleChain("dirty-subtree-brain", kMaxBrainRuleDepth + 1);
      const marks = watchDirtyMarks(rules);

      rules[0].markDirty();
      marks.stop();

      for (let i = 0; i < rules.length; i++) {
        assert.ok(marks.when[i] >= 1, `the rule at depth ${i} must have its WHEN side marked dirty`);
        assert.ok(marks.do[i] >= 1, `the rule at depth ${i} must have its DO side marked dirty`);
      }
      assert.equal(rules[0].isDirty(), true);
    });

    test("markDirty emits a linear number of dirty marks at maximum nesting depth", () => {
      const { rules } = ruleChain("dirty-linear-brain", kMaxBrainRuleDepth + 1);
      const marks = watchDirtyMarks(rules);

      rules[0].markDirty();
      marks.stop();

      const total = marks.total();
      assert.ok(
        total >= 2 * rules.length,
        `each of the ${rules.length} rules must have both sides marked; got ${total} marks`
      );
      assert.ok(
        total <= 4 * rules.length,
        `dirty marks must stay linear in rule count; ${rules.length} rules produced ${total} marks`
      );
    });

    test("editing a WHEN tile marks the rule's DO side and every descendant", () => {
      const { brain, rules } = ruleChain("when-edit-brain", 4);
      brain.typecheck();
      assert.equal(rules[0].isDirty(), false, "a freshly typechecked chain is clean");

      const marks = watchDirtyMarks(rules);
      __test__appendTile(rules[0].when(), editableTile());
      marks.stop();

      assert.ok(marks.do[0] >= 1, "the edited rule's DO side must be marked dirty");
      for (let i = 1; i < rules.length; i++) {
        assert.ok(marks.when[i] >= 1, `the descendant at depth ${i} must have its WHEN side marked dirty`);
        assert.ok(marks.do[i] >= 1, `the descendant at depth ${i} must have its DO side marked dirty`);
      }
      assert.equal(rules[rules.length - 1].isDirty(), true, "the deepest descendant reports dirty");
    });

    test("editing a DO tile marks the rules nested under the rule, and no rule beside it", () => {
      // A rule's providers and WHEN result reach every rule nested under it,
      // so a DO edit leaves their stored results possibly out of date; the
      // rule's own WHEN side, the rule around it, its siblings and their
      // children read nothing from that DO side.
      const brain = BrainDef.emptyBrainDef(services, "do-edit-brain");
      const parent = brain.pages().get(0).children().get(0) as BrainRuleDef;
      const before = parent.appendNewRule();
      const beforeChild = before.appendNewRule();
      const edited = parent.appendNewRule();
      const child = edited.appendNewRule();
      const grandchild = child.appendNewRule();
      const after = parent.appendNewRule();
      const afterChild = after.appendNewRule();
      brain.typecheck();

      __test__appendTile(edited.do(), editableTile());

      assert.equal(edited.do().isDirty(), true, "the edited DO side reads dirty");
      assert.equal(edited.when().isDirty(), false, "the edited rule's WHEN side reads clean");
      for (const [nested, what] of [
        [child, "the child"],
        [grandchild, "the grandchild"],
      ] as const) {
        assert.equal(nested.when().isDirty(), true, `${what}'s WHEN side reads dirty`);
        assert.equal(nested.do().isDirty(), true, `${what}'s DO side reads dirty`);
      }
      assert.equal(parent.when().isDirty(), false, "the rule around the edited one keeps its WHEN side clean");
      assert.equal(parent.do().isDirty(), false, "the rule around the edited one keeps its DO side clean");
      for (const [beside, what] of [
        [before, "the sibling before"],
        [beforeChild, "the child of the sibling before"],
        [after, "the sibling after"],
        [afterChild, "the child of the sibling after"],
      ] as const) {
        assert.equal(beside.isDirty(), false, `${what} reads clean`);
      }
    });

    test("one tile edit at the top of a chain marks every nested tile set, linearly in the chain's length", () => {
      // Every tile set the edit may leave out of date is marked. A marking
      // that multiplied on its way down (each rule marking its children once
      // per marked side) would grow exponentially with the chain instead.
      for (const side of ["when", "do"] as const) {
        const { brain, rules } = ruleChain(`edit-marks-${side}-brain`, kMaxBrainRuleDepth + 1);
        brain.typecheck();
        const marks = watchDirtyMarks(rules);

        __test__appendTile(side === "when" ? rules[0].when() : rules[0].do(), editableTile());
        marks.stop();

        assert.ok(marks.do[0] >= 1, `${side} edit: the top rule's DO side is marked`);
        for (let i = 1; i < rules.length; i++) {
          assert.ok(marks.when[i] >= 1, `${side} edit: the WHEN side at depth ${i} is marked`);
          assert.ok(marks.do[i] >= 1, `${side} edit: the DO side at depth ${i} is marked`);
        }
        const total = marks.total();
        assert.ok(
          total <= 3 * rules.length,
          `${side} edit: marks stay linear in the chain; ${rules.length} rules produced ${total} marks`
        );
      }
    });

    test("an edit deep in the subtree still reaches the root's rule_dirtyChanged", async () => {
      const { brain, rules } = ruleChain("dirty-event-brain", 3);
      brain.typecheck();

      const seen: boolean[] = [];
      const unsub = rules[0].events().on("rule_dirtyChanged", ({ isDirty }) => {
        seen.push(isDirty);
      });
      __test__appendTile(rules[rules.length - 1].when(), editableTile());
      await new Promise((resolve) => {
        setTimeout(resolve, 300);
      });
      unsub();

      assert.ok(seen.length > 0, "the root rule must report its dirty state changing");
      assert.equal(seen[seen.length - 1], true, "the root rule ends up dirty");
    });
  });

  describe("stored typecheck results", () => {
    /** DO-side diag codes read from the typecheck result stored on the rule's DO tileset. */
    function storedDoDiagCodes(rule: BrainRuleDef): number[] | undefined {
      const result = rule.do().typecheckResult();
      if (!result) return undefined;
      const codes: number[] = [];
      result.doParseResult.diags.forEach((diag) => {
        codes.push(diag.code as number);
      });
      return codes;
    }

    test("typecheck stores a retrievable result on both tilesets", () => {
      const brain = BrainDef.emptyBrainDef(services, "tc-stored-result-brain");
      const rule = brain.pages().get(0).children().get(0) as BrainRuleDef;
      const literal = new BrainTileLiteralDef(CoreTypeIds.Number, 7, {}, services);
      brain.catalog().registerTileDef(literal);
      __test__appendTile(rule.do(), literal);

      rule.typecheck();

      const whenResult = rule.when().typecheckResult();
      const doResult = rule.do().typecheckResult();
      assert.ok(whenResult, "the WHEN tileset must retain its typecheck result");
      assert.ok(doResult, "the DO tileset must retain its typecheck result");
      assert.equal(whenResult, doResult, "both sides store the combined rule result");
      assert.equal(rule.isDirty(), false);
    });

    test("a reloaded brain typechecks to the same WHEN-result diagnostics as the live brain", () => {
      // Register the consumer globally so it resolves on deserialization.
      const fnEntry = services.runtime.functions.register(
        4407,
        "test-tc-roundtrip-consumer",
        false,
        { exec: () => NIL_VALUE },
        mkCallDef(bag())
      );
      const consumer = new BrainTileActuatorDef("test-tc-roundtrip-consumer", mkActionDescriptor("actuator", fnEntry), {
        metadata: { label: "tc roundtrip consumer" },
        consumesWhenResult: CoreTypeIds.Number,
      });
      services.edit.tiles.registerTileDef(consumer);

      const liveBrain = BrainDef.emptyBrainDef(services, "tc-roundtrip-when-brain");
      const liveRule = liveBrain.pages().get(0).children().get(0) as BrainRuleDef;
      __test__appendTile(liveRule.do(), consumer);
      liveRule.typecheck();

      const liveCodes = storedDoDiagCodes(liveRule);
      assert.ok(liveCodes, "the live rule must store a typecheck result");
      assert.ok(
        liveCodes.includes(ParseDiagCode.TileWhenResultUnavailable),
        "the live rule must carry TileWhenResultUnavailable"
      );

      const loadedBrain = BrainDef.fromJson(liveBrain.toJson(), services);
      const loadedRule = loadedBrain.pages().get(0).children().get(0) as BrainRuleDef;
      loadedBrain.typecheck();

      assert.equal(loadedRule.isDirty(), false, "a loaded rule is not dirty");
      const loadedCodes = storedDoDiagCodes(loadedRule);
      assert.ok(loadedCodes, "the loaded rule must store a typecheck result after the load typecheck");
      assert.deepEqual(loadedCodes, liveCodes, "loaded diagnostics must match the live diagnostics");
    });

    test("a reloaded brain typechecks to the same incomplete-assignment diagnostics as the live brain", () => {
      const liveBrain = BrainDef.emptyBrainDef(services, "tc-roundtrip-assign-brain");
      const liveRule = liveBrain.pages().get(0).children().get(0) as BrainRuleDef;

      const varTile = new BrainTileVariableDef(mkVariableTileId("tcRtVar"), "tcRtVar", CoreTypeIds.Number, "tcRtVar");
      liveBrain.catalog().registerTileDef(varTile);
      const assignTile = services.edit.tiles.get("tile.op->assign");
      assert.ok(assignTile, "the assign operator tile must exist");

      __test__appendTile(liveRule.do(), varTile);
      __test__appendTile(liveRule.do(), assignTile);
      liveRule.typecheck();

      const liveCodes = storedDoDiagCodes(liveRule);
      assert.ok(liveCodes, "the live rule must store a typecheck result");
      assert.ok(liveCodes.length > 0, "an incomplete assignment must carry a parse diagnostic");

      const loadedBrain = BrainDef.fromJson(liveBrain.toJson(), services);
      const loadedRule = loadedBrain.pages().get(0).children().get(0) as BrainRuleDef;
      loadedBrain.typecheck();

      const loadedCodes = storedDoDiagCodes(loadedRule);
      assert.ok(loadedCodes, "the loaded rule must store a typecheck result after the load typecheck");
      assert.deepEqual(loadedCodes, liveCodes, "loaded diagnostics must match the live diagnostics");
    });

    /** How many times `work` makes `rule` store a freshly derived typecheck result. */
    function countStoredResults(rule: BrainRuleDef, work: () => void): number {
      let stored = 0;
      const unsub = rule
        .when()
        .events()
        .on("tileSet_typechecked", () => {
          stored++;
        });
      work();
      unsub();
      return stored;
    }

    test("a trigger change invalidates the stored result the way losing the rule above does", () => {
      const brain = BrainDef.emptyBrainDef(services, "tc-trigger-invalidation-brain");
      const page = brain.pages().get(0);
      const second = page.appendNewRule() as BrainRuleDef;
      brain.typecheck();

      assert.equal(
        countStoredResults(second, () => {
          second.typecheck();
        }),
        0,
        "a rule that has not changed reuses its stored result"
      );

      assert.equal(
        countStoredResults(second, () => {
          page.removeRuleAtIndex(0);
          second.typecheck();
        }),
        1,
        "losing the rule above re-derives the stored result"
      );

      assert.equal(
        countStoredResults(second, () => {
          second.setTrigger(RuleTriggerMode.Then);
          second.typecheck();
        }),
        1,
        "a trigger change re-derives the stored result"
      );

      assert.equal(
        countStoredResults(second, () => {
          second.typecheck();
        }),
        0,
        "the re-derived result stands until the next change"
      );
    });
  });

  /**
   * A nested rule's check reads more than its own tiles: the providers of every
   * rule around it, on both of their sides, and the WHEN result of the nearest
   * enclosing rule. Each test edits a rule around a nested one, runs the
   * brain's typecheck pass, and reads the nested rule's STORED result, the one
   * the editor paints badges from.
   *
   * Fixture tiles: `whenProvider` is a WHEN-side sensor and `doProvider` a
   * DO-side actuator, each providing the output key of `out` and the
   * capability bit `gated` requires. `numberWhen` and `bufferWhen` are WHEN-side
   * sensors reading a Number and a Buffer; `consumer` is a DO actuator
   * consuming a Number WHEN result.
   */
  describe("a nested rule's stored check follows the rules around it", () => {
    const capabilityBit = 11;
    let out: BrainTileOutputDef;
    let gated: BrainTileLiteralDef;
    let whenProvider: BrainTileSensorDef;
    let doProvider: BrainTileActuatorDef;
    let numberWhen: BrainTileSensorDef;
    let bufferWhen: BrainTileSensorDef;
    let consumer: BrainTileActuatorDef;

    before(() => {
      const fns = services.runtime.functions;
      const register = (fnId: number, name: string) =>
        fns.register(fnId, name, false, { exec: () => NIL_VALUE }, mkCallDef(bag()));
      out = new BrainTileOutputDef(CoreTypeIds.Number, "tcNestedSignal", { metadata: { label: "tc nested signal" } });
      gated = new BrainTileLiteralDef(
        CoreTypeIds.Number,
        13,
        { metadata: { label: "tc nested gated" }, persist: false, requirements: new BitSet().set(capabilityBit) },
        services
      );
      const provides = {
        capabilities: new BitSet().set(capabilityBit),
        providedOutputs: List.from([out.outputKey]),
      };
      whenProvider = new BrainTileSensorDef(
        "test-tc-nested-when-provider",
        mkActionDescriptor("sensor", register(4421, "test-tc-nested-when-provider"), CoreTypeIds.Boolean),
        { metadata: { label: "tc nested when provider" }, ...provides }
      );
      doProvider = new BrainTileActuatorDef(
        "test-tc-nested-do-provider",
        mkActionDescriptor("actuator", register(4422, "test-tc-nested-do-provider")),
        { metadata: { label: "tc nested do provider" }, ...provides }
      );
      numberWhen = new BrainTileSensorDef(
        "test-tc-nested-number-when",
        mkActionDescriptor("sensor", register(4423, "test-tc-nested-number-when"), CoreTypeIds.Number),
        { metadata: { label: "tc nested number when" } }
      );
      bufferWhen = new BrainTileSensorDef(
        "test-tc-nested-buffer-when",
        mkActionDescriptor("sensor", register(4424, "test-tc-nested-buffer-when"), CoreTypeIds.Buffer),
        { metadata: { label: "tc nested buffer when" } }
      );
      consumer = new BrainTileActuatorDef(
        "test-tc-nested-consumer",
        mkActionDescriptor("actuator", register(4425, "test-tc-nested-consumer")),
        { metadata: { label: "tc nested consumer" }, consumesWhenResult: CoreTypeIds.Number }
      );
    });

    /** A brain holding a chain of `length` rules, each the only child of the one above it, root first. */
    function chain(name: string, length: number): { brain: BrainDef; rules: BrainRuleDef[] } {
      const brain = BrainDef.emptyBrainDef(services, name);
      const rules = [brain.pages().get(0).children().get(0) as BrainRuleDef];
      for (let i = 1; i < length; i++) rules.push(rules[i - 1].appendNewRule());
      return { brain, rules };
    }

    /** The codes of the stored result of `rule`, both sides, parse and type diagnostics, sorted. */
    function storedCodes(rule: BrainRuleDef): number[] {
      const result = rule.do().typecheckResult();
      assert.ok(result, "the rule stores a typecheck result");
      const codes: number[] = [];
      result.whenParseResult.diags.forEach((diag) => {
        codes.push(diag.code as number);
      });
      result.doParseResult.diags.forEach((diag) => {
        codes.push(diag.code as number);
      });
      result.typeInfo.diags.forEach((diag) => {
        codes.push(diag.code as number);
      });
      return codes.sort((a, b) => a - b);
    }

    const missingOut = ParseDiagCode.OutputTileMissingProvider;
    const missingCap = ParseDiagCode.TileRequirementsNotProvided;
    const providerCodes = [missingOut, missingCap].sort((a, b) => a - b);

    /** The provider codes in the stored result of `rule`. */
    function storedProviderCodes(rule: BrainRuleDef): number[] {
      return storedCodes(rule).filter((code) => code === missingOut || code === missingCap);
    }

    /**
     * Places the provider on `side` of `around`, `out` and `gated` on the
     * nested rule `nested`, then removes the provider and puts it back,
     * asserting the nested rule's stored provider codes after each typecheck
     * pass of `brain`.
     */
    function assertFollowsProvider(
      brain: BrainDef,
      around: BrainRuleDef,
      side: "when" | "do",
      nested: BrainRuleDef,
      what: string
    ): void {
      const sideSet = side === "when" ? around.when() : around.do();
      const provider = side === "when" ? whenProvider : doProvider;
      __test__appendTile(sideSet, provider);
      __test__appendTile(nested.do(), out);
      __test__appendTile(nested.when(), gated);
      brain.typecheck();
      assert.deepEqual(storedProviderCodes(nested), [], `${what}: the provider is there`);

      sideSet.removeTileAtIndex(0);
      brain.typecheck();
      assert.deepEqual(storedProviderCodes(nested), providerCodes, `${what}: the only provider is gone`);

      __test__appendTile(sideSet, provider);
      brain.typecheck();
      assert.deepEqual(storedProviderCodes(nested), [], `${what}: the provider is back`);
    }

    test("a parent's DO side losing and regaining the only provider", () => {
      const { brain, rules } = chain("tc-nested-parent-do", 2);
      assertFollowsProvider(brain, rules[0], "do", rules[1], "parent DO");
    });

    test("a parent's WHEN side losing and regaining the only provider", () => {
      const { brain, rules } = chain("tc-nested-parent-when", 2);
      assertFollowsProvider(brain, rules[0], "when", rules[1], "parent WHEN");
    });

    test("a grandparent's DO side losing and regaining the only provider", () => {
      const { brain, rules } = chain("tc-nested-grandparent-do", 3);
      assertFollowsProvider(brain, rules[0], "do", rules[2], "grandparent DO");
    });

    test("a grandparent's WHEN side losing and regaining the only provider", () => {
      const { brain, rules } = chain("tc-nested-grandparent-when", 3);
      assertFollowsProvider(brain, rules[0], "when", rules[2], "grandparent WHEN");
    });

    test("a child's WHEN-result consumer follows the parent's WHEN-result type", () => {
      // The child's WHEN side is empty, so its DO side reads the parent's WHEN
      // result; no conversion takes a Buffer to a Number.
      const { brain, rules } = chain("tc-nested-when-result", 2);
      const [parent, child] = rules;
      __test__appendTile(parent.when(), numberWhen);
      __test__appendTile(child.do(), consumer);
      const unavailable = ParseDiagCode.TileWhenResultUnavailable;
      const has = () => storedCodes(child).includes(unavailable);
      brain.typecheck();
      assert.equal(has(), false, "a Number WHEN result feeds the consumer");

      parent.when().replaceTileAtIndex(0, bufferWhen);
      brain.typecheck();
      assert.equal(has(), true, "a Buffer WHEN result does not");

      parent.when().replaceTileAtIndex(0, numberWhen);
      brain.typecheck();
      assert.equal(has(), false, "a Number WHEN result again feeds the consumer");
    });

    /** How many times `work` makes each of `rules` store a freshly derived typecheck result. */
    function countChecks(rules: BrainRuleDef[], work: () => void): number[] {
      const counts = rules.map(() => 0);
      const unsubs = rules.map((rule, index) =>
        rule
          .do()
          .events()
          .on("tileSet_typechecked", () => {
            counts[index]++;
          })
      );
      work();
      for (const unsub of unsubs) unsub();
      return counts;
    }

    test("a rule re-checks the rules nested under it, and a pass over unchanged rules checks none", () => {
      const { brain, rules } = chain("tc-nested-check-count", 3);
      const page = brain.pages().get(0);
      const neighbour = page.appendNewRule() as BrainRuleDef;
      const neighbourChild = neighbour.appendNewRule();
      const watched = [...rules, neighbour, neighbourChild];
      brain.typecheck();

      assert.deepEqual(
        countChecks(watched, () => {
          brain.typecheck();
        }),
        [0, 0, 0, 0, 0],
        "nothing changed, so nothing is checked"
      );
      assert.deepEqual(
        countChecks(watched, () => {
          __test__appendTile(rules[1].do(), doProvider);
          brain.typecheck();
        }),
        [0, 1, 1, 0, 0],
        "the edited rule and the rule under it are checked once each; every other rule is not"
      );
      const stored = rules[2].do().typecheckResult();
      assert.deepEqual(
        countChecks(watched, () => {
          brain.typecheck();
        }),
        [0, 0, 0, 0, 0],
        "the next pass checks nothing"
      );
      assert.equal(rules[2].do().typecheckResult(), stored, "the nested rule keeps its stored result");
    });

    test("a nested rule checked on its own follows a DO edit of a rule around it", () => {
      // Chain a > b > c > d; `out` stands on c and d, the provider moves from
      // a's WHEN side to a's DO side. The DO edit on a marks b, c and d dirty,
      // so `d.typecheck()` re-checks d although no pass started at a.
      const { brain, rules } = chain("tc-nested-direct-check", 4);
      const [a, b, c, d] = rules;
      __test__appendTile(a.when(), whenProvider);
      __test__appendTile(c.do(), out);
      __test__appendTile(d.do(), out);
      brain.typecheck();
      const hasMissingOut = (rule: BrainRuleDef) => storedCodes(rule).includes(missingOut);
      assert.equal(hasMissingOut(d), false, "the provider on a's WHEN side reaches d");

      a.when().removeTileAtIndex(0);
      brain.typecheck();
      assert.equal(hasMissingOut(c), true, "c lost its only provider");
      assert.equal(hasMissingOut(d), true, "d lost its only provider");

      __test__appendTile(a.do(), doProvider);
      assert.equal(b.isDirty(), true, "b may be out of date after the edit on a");
      assert.equal(c.isDirty(), true, "c may be out of date after the edit on a");
      assert.equal(d.isDirty(), true, "d may be out of date after the edit on a");

      d.typecheck();
      assert.equal(hasMissingOut(d), false, "the provider on a's DO side reaches d");
      assert.equal(d.isDirty(), false, "d holds a current result");
      assert.equal(c.isDirty(), true, "d's check leaves c dirty");
    });
  });
});
