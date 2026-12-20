/**
 * What a tile reads as the WHEN result when it runs on a WHEN side, on the VM.
 * A rule holds a WHEN result of its own from its gate to the start of its next
 * WHEN section (`WHEN_START` clears it), and a read (core host function 101)
 * takes the running rule's own where it holds one, else the nearest enclosing
 * rule's that holds one, else nil. So a WHEN-side read gives, on every
 * evaluation, the enclosing rule's WHEN result -- the value of the firing that
 * spawned the running rule -- and nil in a root rule; a DO-side read gives the
 * rule's own; a rule with no WHEN section holds none, so a read in it, or one
 * walking up through it from a rule below, reaches the rule above.
 *
 * Each test builds a brain of the shaper-chain fixture (`__fixtures__/shaper-chain.ts`,
 * whose header lists its tiles) and runs it one think per staged input. A
 * think's observation is everything the tiles logged on it, in order, written
 * `.` when nothing ran: `peekS`, `peekV` and `peekB` log the WHEN result they
 * read where they stand on a WHEN side, and `rec` and `child` the one they read
 * on a DO side. `src` reads the staged number, `par` reads 77, `none` reads
 * nothing, and `slow` hands its bit on a think later.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { RuleTriggerMode } from "@wendoo/core/brain";
import {
  createShaperChainFixture,
  type RuleSpec,
  type RunStaging,
  type ShaperChainFixture,
  type WhenSideReaders,
} from "./__fixtures__/shaper-chain";

let fixture: ShaperChainFixture;
let readers: WhenSideReaders;

before(() => {
  fixture = createShaperChainFixture();
  readers = fixture.addWhenSideReaders();
});

/** The fixture's tiles with the WHEN-side readers. */
function tiles() {
  return { ...fixture.tiles, ...readers };
}

/** What each think of the run logged, `.` for a think that logged nothing. */
function logs(pages: readonly (readonly RuleSpec[])[], staging: RunStaging): string[] {
  return fixture.run(pages, staging).map((think) => think.log.join(",") || ".");
}

/** The one-page brain whose one root rule is `spec`. */
function rule(spec: RuleSpec): RuleSpec[][] {
  return [[spec]];
}

const kInput: RunStaging = { input: [5, 7, 9, 2] };

describe("a read on the WHEN side of a child rule", () => {
  test("a sensor reads the parent's WHEN result of each think", () => {
    // The child's DO reads its own result, the 1 `peekS` reads.
    const { src, rec, peekS, child } = tiles();
    const pages = rule({ when: [src], do: [rec], children: [{ when: [peekS], do: [child] }] });
    assert.deepEqual(logs(pages, kInput), [
      "rec=5,peekS=5,child=1",
      "rec=7,peekS=7,child=1",
      "rec=9,peekS=9,child=1",
      "rec=2,peekS=2,child=1",
    ]);
  });

  test("a value shaper after a signal reads the parent's, not the signal's of the think before", () => {
    const { par, rec, src, peekV, child } = tiles();
    const pages = rule({ when: [par], do: [rec], children: [{ when: [src, peekV], do: [child] }] });
    assert.deepEqual(logs(pages, kInput), [
      "rec=77,peekV=77,child=5",
      "rec=77,peekV=77,child=7",
      "rec=77,peekV=77,child=9",
      "rec=77,peekV=77,child=2",
    ]);
  });

  test("a chain shaper reads the parent's, not the signal's value DO set the think before", () => {
    const { par, rec, src, peekB, child } = tiles();
    const pages = rule({ when: [par], do: [rec], children: [{ when: [src, peekB], do: [child] }] });
    assert.deepEqual(logs(pages, kInput), [
      "rec=77,peekB=77,child=5",
      "rec=77,peekB=77,child=7",
      "rec=77,peekB=77,child=9",
      "rec=77,peekB=77,child=2",
    ]);
  });

  test("a chain shaper reads the parent's changing value, not the child's own constant one", () => {
    const { src, rec, par, peekB, child } = tiles();
    const pages = rule({ when: [src], do: [rec], children: [{ when: [par, peekB], do: [child] }] });
    assert.deepEqual(logs(pages, kInput), [
      "rec=5,peekB=5,child=77",
      "rec=7,peekB=7,child=77",
      "rec=9,peekB=9,child=77",
      "rec=2,peekB=2,child=77",
    ]);
  });

  test("a grandchild reads its parent's, the child's", () => {
    const { par, src, child, peekS, rec } = tiles();
    const pages = rule({
      when: [par],
      children: [{ when: [src], do: [child], children: [{ when: [peekS], do: [rec] }] }],
    });
    assert.deepEqual(logs(pages, kInput), [
      "child=5,peekS=5,rec=1",
      "child=7,peekS=7,rec=1",
      "child=9,peekS=9,rec=1",
      "child=2,peekS=2,rec=1",
    ]);
  });

  test("a grandchild under a child with no WHEN section reads the root's", () => {
    // The child holds no WHEN result, so the read passes through it.
    const { src, child, peekS, rec } = tiles();
    const pages = rule({
      when: [src],
      children: [{ when: [], do: [child], children: [{ when: [peekS], do: [rec] }] }],
    });
    assert.deepEqual(logs(pages, kInput), [
      "child=5,peekS=5,rec=1",
      "child=7,peekS=7,rec=1",
      "child=9,peekS=9,rec=1",
      "child=2,peekS=2,rec=1",
    ]);
  });

  test("a child parked inside its WHEN section reads, on resuming, the parent's WHEN result of the firing that spawned it", () => {
    // `slow` parks the child until the next think, and the root does not
    // respawn while the child is live, so the root fires on thinks 1, 3 and 5
    // and the child reads 5, 9 and 4.
    const { src, rec, par, slow, peekB, child } = tiles();
    const pages = rule({ when: [src], do: [rec], children: [{ when: [par, slow, peekB], do: [child] }] });
    assert.deepEqual(logs(pages, { input: [5, 7, 9, 2, 4, 6] }), [
      "rec=5",
      "peekB=5,child=77",
      "rec=9",
      "peekB=9,child=77",
      "rec=4",
      "peekB=4,child=77",
    ]);
  });

  test("an otherwise rule reads the parent's", () => {
    // `none` does not fire, so the otherwise rule below it is armed.
    const { src, rec, none, child, peekS } = tiles();
    const pages = rule({
      when: [src],
      do: [rec],
      children: [
        { when: [none], do: [child] },
        { when: [peekS], do: [child], trigger: RuleTriggerMode.Otherwise },
      ],
    });
    assert.deepEqual(logs(pages, kInput), [
      "rec=5,peekS=5,child=1",
      "rec=7,peekS=7,child=1",
      "rec=9,peekS=9,child=1",
      "rec=2,peekS=2,child=1",
    ]);
  });

  test("a then rule reads the parent's", () => {
    // `par` fires, so the then rule below it is armed.
    const { src, rec, par, child, peekS } = tiles();
    const pages = rule({
      when: [src],
      do: [rec],
      children: [
        { when: [par], do: [child] },
        { when: [peekS], do: [child], trigger: RuleTriggerMode.Then },
      ],
    });
    assert.deepEqual(logs(pages, kInput), [
      "rec=5,child=77,peekS=5,child=1",
      "rec=7,child=77,peekS=7,child=1",
      "rec=9,child=77,peekS=9,child=1",
      "rec=2,child=77,peekS=2,child=1",
    ]);
  });

  test("a child that runs only when its parent fires reads that firing's value", () => {
    // The parent fires on thinks 1, 3 and 5; on 2 and 4 the child does not run.
    const { src, rec, peekS, child } = tiles();
    const pages = rule({ when: [src], do: [rec], children: [{ when: [peekS], do: [child] }] });
    assert.deepEqual(logs(pages, { input: [5, 0, 9, 0, 2] }), [
      "rec=5,peekS=5,child=1",
      ".",
      "rec=9,peekS=9,child=1",
      ".",
      "rec=2,peekS=2,child=1",
    ]);
  });
});

describe("a read on the WHEN side of a root rule", () => {
  test("a sensor reads nil on every think", () => {
    const { peekS, rec } = tiles();
    assert.deepEqual(logs(rule({ when: [peekS], do: [rec] }), kInput), [
      "peekS=nil,rec=1",
      "peekS=nil,rec=1",
      "peekS=nil,rec=1",
      "peekS=nil,rec=1",
    ]);
  });

  test("a chain shaper reads nil on every think, not the signal's value DO set the think before", () => {
    const { src, peekB, rec } = tiles();
    assert.deepEqual(logs(rule({ when: [src, peekB], do: [rec] }), kInput), [
      "peekB=nil,rec=5",
      "peekB=nil,rec=7",
      "peekB=nil,rec=9",
      "peekB=nil,rec=2",
    ]);
  });

  test("a rule parked inside its WHEN section reads nil on resuming", () => {
    // `slow` parks the rule until the next think, so it fires on thinks 2 and 4.
    const { src, slow, peekB, rec } = tiles();
    assert.deepEqual(logs(rule({ when: [src, slow, peekB], do: [rec] }), kInput), [
      ".",
      "peekB=nil,rec=5",
      ".",
      "peekB=nil,rec=9",
    ]);
  });
});

describe("a read on the DO side", () => {
  test("a root rule's DO reads its own WHEN result", () => {
    const { src, rec } = tiles();
    assert.deepEqual(logs(rule({ when: [src], do: [rec] }), kInput), ["rec=5", "rec=7", "rec=9", "rec=2"]);
  });

  test("a DO under a trailing chain reads the signal's value of the think it fires on", () => {
    const { src, once, rec } = tiles();
    assert.deepEqual(logs(rule({ when: [src, once], do: [rec] }), { input: [5, 8, 0, 3] }), [
      "rec=5",
      ".",
      ".",
      "rec=3",
    ]);
  });

  test("a child rule with no WHEN section reads the parent's", () => {
    const { src, rec, child } = tiles();
    const pages = rule({ when: [src], do: [rec], children: [{ when: [], do: [child] }] });
    assert.deepEqual(logs(pages, kInput), ["rec=5,child=5", "rec=7,child=7", "rec=9,child=9", "rec=2,child=2"]);
  });

  test("an otherwise rule with no WHEN expression reads its arming's true", () => {
    const { src, none, child } = tiles();
    const pages = rule({
      when: [src],
      children: [
        { when: [none], do: [] },
        { when: [], do: [child], trigger: RuleTriggerMode.Otherwise },
      ],
    });
    assert.deepEqual(logs(pages, kInput), ["child=true", "child=true", "child=true", "child=true"]);
  });
});
