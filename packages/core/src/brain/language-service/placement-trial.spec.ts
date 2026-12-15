/**
 * The trial and its problem predicate on their own (the section "Open-End
 * Parsing" of `docs/devs/call-spec-matching.md`).
 *
 * - `showsUnmendableProblem` over an open-end parse: each problem it reads
 *   from the tree, beside the same kind of tree where the problem is one a
 *   tile placed at the end mends.
 * - `trialPlacement`: the call and slot of the argument that starts at the
 *   candidate, for a word, a bare value, a parameter's value and a nested
 *   call, and whether that call is complete with the candidate as its last
 *   tile (the parse does not mark its node `incomplete`); none for an
 *   operator's operand. Where a reading would keep a lone
 *   word that a tile follows, the trial names what the parse with the end
 *   closed gives. `holdsValue` says whether the parse ends in a surplus
 *   holding a value its tier turned away with no problem in its own tree.
 * - `trialPlacement` where the reading of the side holds such a value: a trial
 *   whose tiles all go after where the value starts, and whose parse holds a
 *   value starting there, shows the problems of the held value's own tree
 *   alone; the trial of a value placed where the held value starts (the
 *   reader's trial) is read whole, so a value turned away again is a problem.
 * - `trialValueTile`, the stand-in for a value of a type no tile is at hand
 *   for, placed among the anonymous arguments of a choice by its tier
 *   ("Typed Bare Values"): a core type and a struct type in their exact tier,
 *   the `any` type in the exact tier of an argument of the `any` type, and a
 *   type no argument declares in its converted tier where a registered
 *   conversion reaches one, else in the third tier, every argument, where the
 *   first in declaration order takes it.
 *
 * - The limits of the open end ("Open-End Parsing"), asserted as they are:
 *   where ordered matching stops short, the open end shows no problem on tiles
 *   no sequence up to a stated bound completes.
 *
 * The calls are actuators of the conformance kit's words heading the tiles, or
 * inline sensors where a test says so, in the usage corpus's environment,
 * whose struct types and Spot-to-buffer conversion the stand-in cases read.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { coreModule, createWendooEnvironment, List } from "@wendoo/core";
import {
  type BrainServices,
  CoreControlFlowId,
  type IBrainActionTileDef,
  type IBrainTileDef,
} from "@wendoo/core/brain";
import { parseBrainTiles, parseBrainTilesOpenEnd } from "@wendoo/core/brain/compiler";
import {
  type __test__GrammarHarness,
  __test__usageCorpus as corpus,
  __test__grammar as grammar,
} from "@wendoo/core/brain/compiler/__test__";
import { showsUnmendableProblem, trialPlacement, trialValueTile } from "@wendoo/core/brain/language-service";
import { BrainTileControlFlowDef, BrainTileOperatorDef } from "@wendoo/core/brain/tiles";
import {
  type BrainActionCallArgSpec,
  type BrainActionCallSpec,
  bag,
  CoreTypeIds,
  choice,
  optional,
  param,
  repeated,
  seq,
} from "@wendoo/core/runtime";

const { m, p, anon, astr, aany } = grammar;

/** An anonymous argument of the type named `type`. */
const anonOf = (type: string): BrainActionCallArgSpec => param(`anon.${type}`, { anonymous: true });

describe("the trial and its problem predicate", () => {
  let services: BrainServices;
  let harness: __test__GrammarHarness;
  const open = new BrainTileControlFlowDef(CoreControlFlowId.OpenParen);

  before(() => {
    services = createWendooEnvironment({ modules: [coreModule(), corpus.module()] }).brainServices;
    harness = grammar.createHarness(services, { firstFnId: 55000 });
  });

  const w = (name: string): IBrainTileDef => harness.tileOf({ name, kind: "mod", tileId: m(name).tileId });
  const word = (spec: BrainActionCallArgSpec): IBrainTileDef =>
    harness.tileOf({ name: "P", kind: "param", tileId: spec.tileId });
  const one = (): IBrainTileDef => harness.tileOf(grammar.values.number);
  const op = (id: string): IBrainTileDef => new BrainTileOperatorDef(id, {}, services);

  /** Whether the open-end parse of `tiles` shows a problem no tile placed after them mends. */
  const shows = (tiles: IBrainTileDef[]): boolean =>
    showsUnmendableProblem(
      parseBrainTilesOpenEnd(
        List.from(tiles),
        services.shared.conversions,
        services.runtime.types,
        services.app.localizer
      ).exprs,
      tiles.length
    );

  /** The trial of `candidate` after `tiles`. */
  const trial = (tiles: IBrainTileDef[], candidate: IBrainTileDef) =>
    trialPlacement(List.from(tiles), candidate, services.shared.conversions, services.runtime.types);

  /** The slot ids `arg` fills on `call`. */
  const slotsOf = (call: IBrainActionTileDef, arg: BrainActionCallArgSpec): number[] =>
    harness.slotsOf(call.action.callDef)(arg);

  describe("the problem predicate reads the tree", () => {
    test("no tiles, and a call alone, show no problem", () => {
      assert.equal(shows([]), false);
      assert.equal(shows([harness.mkCall(seq(m("A"), m("B")))]), false);
    });

    test("the side's surplus is a problem", () => {
      const call = harness.mkCall(seq(m("A")));
      assert.equal(shows([call, w("A")]), false);
      assert.equal(shows([call, w("A"), w("A")]), true);
    });

    test("an error node is a problem but the missing operand at the end", () => {
      const call = harness.mkCall(anon());
      assert.equal(shows([call, one(), op("add")]), false);
      // The second add is a stray tile where the right operand stands.
      assert.equal(shows([call, one(), op("add"), op("add"), one()]), true);
    });

    test("an assignment inside an argument value is a problem", () => {
      const call = harness.mkCall(anon());
      const variable = trialValueTile(CoreTypeIds.Number);
      assert.equal(shows([variable, op("assign"), one()]), false);
      assert.equal(shows([call, variable, op("assign"), one()]), true);
    });

    test("a lone word of a parameter without `optionalValue` is a problem unless it is the last tile", () => {
      const pSpec = p("P");
      const call = harness.mkCall(bag(pSpec, optional(m("A"))));
      assert.equal(shows([call, word(pSpec)]), false);
      assert.equal(shows([call, word(pSpec), w("A")]), true);
    });

    test("an incomplete call is a problem when it ends before the end of the tiles", () => {
      const sensor = harness.mkSensor(seq(m("A"), m("B")), true);
      assert.equal(shows([sensor, w("A")]), false);
      // The add ends the sensor's call, which waits for B.
      assert.equal(shows([sensor, w("A"), op("add"), one()]), true);
    });

    test("a group that ended at a tile, unclosed, is a problem; one that ended at the end is not", () => {
      const call = harness.mkCall(repeated(anon()));
      assert.equal(shows([call, open, one()]), false);
      assert.equal(shows([call, open, one(), one()]), true);
    });
  });

  describe("the trial names the call and the slot of the argument that starts at the candidate", () => {
    test("a word, a bare value, and a parameter's value", () => {
      const [a, n, pSpec] = [m("A"), anon(), p("P")];
      const call = harness.mkCall(bag(optional(a), optional(n), optional(pSpec)));
      assert.deepEqual(trial([call], w("A")), {
        call: 0,
        slotId: slotsOf(call, a)[0],
        callComplete: true,
        holdsProblem: false,
        holdsValue: false,
      });
      assert.deepEqual(trial([call], one()), {
        call: 0,
        slotId: slotsOf(call, n)[0],
        callComplete: true,
        holdsProblem: false,
        holdsValue: false,
      });
      assert.deepEqual(trial([call, word(pSpec)], one()), {
        call: 0,
        slotId: slotsOf(call, pSpec)[0],
        callComplete: true,
        holdsProblem: false,
        holdsValue: false,
      });
    });

    test("a word a nested call takes is that call's, by the index of its tile", () => {
      const inner = m("A");
      const sensor = harness.mkSensor(seq(inner, m("B")), true);
      const call = harness.mkCall(bag(anon(), optional(m("A"))));
      assert.deepEqual(trial([call, sensor], w("A")), {
        call: 1,
        slotId: slotsOf(sensor, inner)[0],
        callComplete: false,
        holdsProblem: false,
        holdsValue: false,
      });
    });

    test("an operator's operand starts no argument", () => {
      const call = harness.mkCall(anon());
      assert.deepEqual(trial([call, one(), op("add")], one()), {
        call: undefined,
        slotId: undefined,
        callComplete: false,
        holdsProblem: false,
        holdsValue: false,
      });
    });

    test("a word no call takes is no argument, and the surplus it starts is a problem", () => {
      const call = harness.mkCall(seq(m("A")));
      assert.deepEqual(trial([call, w("A")], w("A")), {
        call: undefined,
        slotId: undefined,
        callComplete: false,
        holdsProblem: true,
        holdsValue: false,
      });
    });
  });

  describe("the trial says whether the call it names is complete with the candidate as its last tile", () => {
    test("a word before a required value leaves the call incomplete; the value after it completes the call", () => {
      const [a, n] = [m("A"), anon()];
      const call = harness.mkCall(seq(optional(a), n));
      assert.deepEqual(trial([call], w("A")), {
        call: 0,
        slotId: slotsOf(call, a)[0],
        callComplete: false,
        holdsProblem: false,
        holdsValue: false,
      });
      assert.deepEqual(trial([call, w("A")], one()), {
        call: 0,
        slotId: slotsOf(call, n)[0],
        callComplete: true,
        holdsProblem: false,
        holdsValue: false,
      });
    });

    test("an optional word beside a required value completes the call only after the value", () => {
      // The bag takes the word first, and the call then waits for its number.
      const [n, a] = [anon(), m("A")];
      const call = harness.mkCall(bag(n, optional(a)));
      assert.equal(trial([call], w("A")).callComplete, false);
      assert.equal(trial([call, one()], w("A")).callComplete, true);
    });

    test("a word an inline sensor takes reports that sensor's completeness, not the outer call's", () => {
      const inner = m("A");
      const sensor = harness.mkSensor(seq(optional(inner), anon()), true);
      const call = harness.mkCall(bag(anon(), optional(m("B"))));
      const result = trial([call, sensor], w("A"));
      assert.equal(result.call, 1);
      assert.equal(result.callComplete, false);
      assert.equal(trial([call, sensor, w("A")], one()).callComplete, true);
    });
  });

  describe("a lone word that a tile follows is not kept, so a clean parse shows no problem", () => {
    test("single call: the predicate shows no problem, and the trial names the slot the clean parse gives", () => {
      const [p1, a1, b, p2, a2] = [p("P"), m("A"), m("B"), grammar.pv("P"), m("A")];
      const call = harness.mkCall(choice(seq(p1, a1, b), seq(p2, a2)));
      const pWord = word(p1);
      assert.equal(shows([call, pWord, w("A")]), false);
      assert.deepEqual(trial([call, pWord], w("A")), {
        call: 0,
        slotId: slotsOf(call, a2)[0],
        callComplete: true,
        holdsProblem: false,
        holdsValue: false,
      });
    });

    test("a match inside an option holding P lone is not kept: no problem shown, and the companion shows one", () => {
      const [p1, a2] = [p("P"), m("A")];
      const call = harness.mkCall(choice(seq(p1, choice(seq(m("A"), m("B")))), seq(grammar.pv("P"), a2)));
      assert.equal(shows([call, word(p1), w("A")]), false);
      assert.deepEqual(trial([call, word(p1)], w("A")), {
        call: 0,
        slotId: slotsOf(call, a2)[0],
        callComplete: true,
        holdsProblem: false,
        holdsValue: false,
      });
      // The first option counts with P alone; A is the side's surplus, as
      // with the end closed.
      const companion = harness.mkCall(choice(seq(p1, optional(seq(m("A"), m("B")))), seq(grammar.pv("P"), m("A"))));
      assert.equal(shows([companion, word(p1), w("A")]), true);
    });

    test("nested: the predicate shows no problem, and A is the outer call's", () => {
      const [pO, aO] = [grammar.pv("P"), m("A")];
      const host = harness.mkCall(seq(anon(), pO, aO));
      const sensor = harness.mkSensor(optional(seq(p("P"), m("A"), m("B"))), true);
      const pWord = word(pO);
      assert.equal(shows([host, sensor, pWord, w("A")]), false);
      assert.deepEqual(trial([host, sensor, pWord], w("A")), {
        call: 0,
        slotId: slotsOf(host, aO)[0],
        callComplete: true,
        holdsProblem: false,
        holdsValue: false,
      });
    });
  });

  describe("a trial into a value its tier turned away reads the held value's own tree", () => {
    // `holder` tells a number from a string by type (a one-option choice), so
    // after `holder 1`, the number sensor `sensor` lies in the tier of the
    // filled number argument: it is turned away and held by the side's
    // surplus, which starts at its tile (index 2).
    const held = 2;
    const text = astr();
    let holder: IBrainActionTileDef;
    let sensor: IBrainActionTileDef;
    const close = new BrainTileControlFlowDef(CoreControlFlowId.CloseParen);

    before(() => {
      holder = harness.mkCall(choice(bag(optional(anon()), optional(text))));
      sensor = harness.mkSensor(bag(optional(m("A")), optional(anon())), true);
    });

    /** The trial of `candidate` after `tiles`, where the reading of the whole side holds a value starting at `held`. */
    const heldTrial = (tiles: IBrainTileDef[], candidate: IBrainTileDef) =>
      trialPlacement(List.from(tiles), candidate, services.shared.conversions, services.runtime.types, held);

    test("a word the held call takes shows no problem, and the parse holds the value", () => {
      const tiles = [holder, one(), sensor];
      const result = heldTrial(tiles, w("A"));
      assert.equal(result.call, held);
      assert.equal(result.holdsProblem, false);
      assert.equal(result.holdsValue, true);
      // Read whole, the same parse holds the side's surplus.
      assert.equal(trial(tiles, w("A")).holdsProblem, true);
      assert.equal(trial(tiles, w("A")).holdsValue, true);
    });

    test("a problem inside the held value shows, and the parse does not hold the value", () => {
      // The group in the held call's argument closes over no expression.
      const result = heldTrial([holder, one(), sensor, open], close);
      assert.equal(result.holdsProblem, true);
      assert.equal(result.holdsValue, false);
    });

    test("the reader's trial, a value placed where the held value starts, shows the value turned away again", () => {
      const tiles = [holder, one(), sensor];
      const again = heldTrial(tiles.slice(0, held), trialValueTile(CoreTypeIds.Number));
      assert.equal(again.holdsProblem, true);
      assert.equal(again.holdsValue, true);
      // A string fills the free argument: no problem, and no value held.
      const taken = heldTrial(tiles.slice(0, held), trialValueTile(CoreTypeIds.String));
      assert.deepEqual(taken, {
        call: 0,
        slotId: slotsOf(holder, text)[0],
        callComplete: true,
        holdsProblem: false,
        holdsValue: false,
      });
    });
  });

  describe("the stand-in value takes the slot its tier gives it", () => {
    /** The slot the stand-in of the type named `type` takes after a call of `options`, by the option's index. */
    const optionTaking = (options: BrainActionCallArgSpec[], type: string): number => {
      const call = harness.mkCall(choice(...options) as BrainActionCallSpec);
      const typeId = type === "any" ? CoreTypeIds.Any : corpus.typeIdOf(type);
      const result = trial([call], trialValueTile(typeId));
      assert.equal(result.call, 0);
      assert.equal(result.holdsProblem, false);
      return options.findIndex((arg) => slotsOf(call, arg).includes(result.slotId as number));
    };

    test("a core type takes the argument of its type, its exact tier", () => {
      assert.equal(optionTaking([astr(), anon()], "number"), 1);
    });

    test("a struct type takes the argument of its type, its exact tier", () => {
      assert.equal(optionTaking([anon(), anonOf("Spot")], "Spot"), 1);
    });

    test("the `any` type takes the argument of the `any` type, its exact tier", () => {
      assert.equal(optionTaking([anon(), aany()], "any"), 1);
    });

    test("a type no argument declares takes the argument a registered conversion reaches, its converted tier", () => {
      // The corpus registers a conversion from Spot to buffer.
      assert.equal(optionTaking([astr(), anonOf("buffer")], "Spot"), 1);
    });

    test("a type no argument declares and no conversion reaches takes the first argument, its third tier", () => {
      assert.equal(optionTaking([astr(), anonOf("buffer")], "Offset"), 0);
    });
  });

  describe("the limits of the open end, as they are", () => {
    /** Whether some sequence of up to `depth` tiles of `alphabet` after `tiles` parses clean with the end closed. */
    const parsesCleanWithin = (tiles: IBrainTileDef[], alphabet: IBrainTileDef[], depth: number): boolean => {
      const clean =
        parseBrainTiles(
          List.from(tiles),
          services.shared.conversions,
          services.runtime.types,
          services.app.localizer
        ).diags.size() === 0;
      return clean || (depth > 0 && alphabet.some((tile) => parsesCleanWithin([...tiles, tile], alphabet, depth - 1)));
    };

    test("a repeat below its `min` in a bag item that went on past it, no other item to match between: no problem shown, no completion", () => {
      // The repeat stopped at B and the item went on; the item does not
      // continue where its own last match ended, so the repeat never rises.
      const call = harness.mkCall(bag(seq(repeated(m("A"), { min: 2 }), m("B"))));
      assert.equal(shows([call, w("B")]), false);
      assert.equal(parsesCleanWithin([call, w("B")], [w("A"), w("B")], 7), false);
      // The same item with another item in its bag completes, which is why
      // the attempt is kept.
      const twoItems = harness.mkCall(bag(seq(repeated(m("A"), { min: 2 }), m("B")), m("C")));
      assert.equal(shows([twoItems, w("B")]), false);
      assert.equal(parsesCleanWithin([twoItems, w("B"), w("C"), w("A"), w("A")], [], 0), true);
    });

    test("a repetition kept at the end whose repeat stopped below its `min`: the default tree shows the surplus, the open end no problem", () => {
      const call = harness.mkCall(repeated(bag(seq(repeated(m("A"), { min: 2 }), m("B")))));
      const tiles = [call, w("A"), w("B")];
      const closed = parseBrainTiles(
        List.from(tiles),
        services.shared.conversions,
        services.runtime.types,
        services.app.localizer
      );
      assert.equal(closed.exprs.size(), 2);
      assert.equal(shows(tiles), false);
      assert.equal(parsesCleanWithin(tiles, [w("A"), w("B")], 7), false);
    });

    test("a trial may name the slot of a reading no tile completes", () => {
      // The open end keeps the first option, whose repeat is short; the side
      // `A B` parses clean through the second option, with B in its slot.
      const [firstB, secondA, secondB] = [m("B"), m("A"), m("B")];
      const call = harness.mkCall(choice(bag(seq(repeated(m("A"), { min: 2 }), firstB)), seq(secondA, secondB)));
      assert.deepEqual(trial([call, w("A")], w("B")), {
        call: 0,
        slotId: slotsOf(call, firstB)[0],
        callComplete: false,
        holdsProblem: false,
        holdsValue: false,
      });
      const closed = parseBrainTiles(
        List.from([call, w("A"), w("B")]),
        services.shared.conversions,
        services.runtime.types,
        services.app.localizer
      );
      assert.equal(closed.diags.size(), 0);
      const node = closed.exprs.get(0);
      assert.ok(node.kind === "actuator");
      assert.deepEqual(
        node.modifiers.toArray().map((slot) => slot.slotId),
        [slotsOf(call, secondA)[0], slotsOf(call, secondB)[0]]
      );
    });

    test("a nested call whose repeat takes every tile the call around it still needs: no problem shown, no completion", () => {
      // I takes every `A 1` pair, so O never gets its second repetition; only
      // a group opened before I would end I.
      const spec = repeated(seq(m("A"), anon()), { min: 2 });
      const call = harness.mkCall(spec);
      const sensor = harness.mkSensor(spec, true);
      const close = new BrainTileControlFlowDef(CoreControlFlowId.CloseParen);
      const tiles = [call, w("A"), sensor];
      assert.equal(shows(tiles), false);
      assert.equal(parsesCleanWithin(tiles, [w("A"), one(), sensor, open, close], 6), false);
    });
  });
});
