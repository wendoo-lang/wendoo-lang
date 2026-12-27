/**
 * The agreement test: every row of the corpus agrees with TypeScript's own
 * emitted code, or is covered by the register of known differences and ends as
 * its entry says.
 *
 * A row agrees when it is `right`, or `throws`: it faults where TypeScript's
 * code throws. The register is a ratchet in both directions. A row that stops
 * agreeing fails, and so does a row an entry covers that agrees, an entry that
 * judges no row, and an item an entry names that none of its rows has.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { classOf } from "./classes.js";
import { type CorpusSet, DEPARTURES, type Departure, LIMITS, type Limit, type Selection } from "./known-differences.js";
import { askOracle } from "./oracle.js";
import type { OracleOutcome, RowOutcome } from "./outcome.js";
import { filesOf, type Row } from "./row.js";
import { runRow } from "./run-row.js";
import { rows as booleanNegation } from "./sets/boolean-negation.js";
import { rows as classMembers } from "./sets/class-members.js";
import { rows as computedKeys } from "./sets/computed-keys.js";
import { rows as constructors } from "./sets/constructors.js";
import { rows as earlyReturns } from "./sets/early-returns.js";
import { rows as enumAsPrimitive } from "./sets/enum-as-primitive.js";
import { rows as enums } from "./sets/enums.js";
import { rows as handedToHost } from "./sets/handed-to-host.js";
import { rows as hookedChains } from "./sets/hooked-chains.js";
import { rows as methodValues } from "./sets/method-values.js";
import { rows as moduleLevel } from "./sets/module-level.js";
import { rows as moduleNames } from "./sets/module-names.js";
import { rows as nothing } from "./sets/nothing.js";
import { rows as selfContaining } from "./sets/self-containing.js";
import { rows as statedLimits } from "./sets/stated-limits.js";
import { rows as systems } from "./sets/systems.js";
import { rows as truthiness } from "./sets/truthiness.js";

const CORPUS: Record<CorpusSet, readonly Row[]> = {
  "boolean-negation": booleanNegation,
  "class-members": classMembers,
  "computed-keys": computedKeys,
  constructors,
  "early-returns": earlyReturns,
  "enum-as-primitive": enumAsPrimitive,
  enums,
  "handed-to-host": handedToHost,
  "hooked-chains": hookedChains,
  "method-values": methodValues,
  "module-level": moduleLevel,
  "module-names": moduleNames,
  nothing,
  "self-containing": selfContaining,
  "stated-limits": statedLimits,
  systems,
  truthiness,
};

type KnownEnd = (Departure | Limit)["covers"][number]["ends"];

/** One selection of an entry, with the rows it is the first to cover. */
interface Known {
  title: string;
  selection: Selection<KnownEnd>;
  judges: Row[];
}

const REGISTER: readonly Known[] = [
  ...DEPARTURES.map((entry) => ({ kind: "departure", ...entry })),
  ...LIMITS.map((entry) => ({ kind: "limit", ...entry })),
].flatMap(({ kind, name, covers }) =>
  covers.map((selection) => ({ title: `${kind}: ${name}: ${JSON.stringify(selection.items)}`, selection, judges: [] }))
);

/** The selection that judges each row that has one. */
const knownOf = new Map<Row, Known>();
for (const [set, rows] of Object.entries(CORPUS)) {
  for (const row of rows) {
    const known = REGISTER.find(
      ({ selection }) =>
        selection.set === set &&
        Object.entries(selection.items).every(([list, items]) => items.includes(row.items?.[list] ?? ""))
    );
    known?.judges.push(row);
    if (known) knownOf.set(row, known);
  }
}

/** How a row ends, in the terms a selection states it: `gives` is left out where `expected` leaves it out. */
function endOf(outcome: RowOutcome, oracle: OracleOutcome, expected: KnownEnd): object {
  const { end } = outcome;
  return {
    class: classOf(outcome, oracle),
    ...(end.kind === "diagnostics" && {
      codes: [...new Set(end.diagnostics.map(({ code }) => code))].sort((a, b) => a - b),
    }),
    ...(end.kind === "value" && "gives" in expected && { gives: end.text }),
  };
}

describe("agreement with TypeScript: the register", () => {
  for (const [set, rows] of Object.entries(CORPUS)) {
    test(`every row of ${set} has a title of its own`, () => {
      assert.equal(new Set(rows.map(({ title }) => title)).size, rows.length);
    });
  }

  for (const { title, selection, judges } of REGISTER) {
    test(`${selection.set}: ${title}`, () => {
      assert.ok(judges.length > 0, "the entry is the first to cover no row of the set");
      for (const [list, items] of Object.entries(selection.items)) {
        const unused = items.filter((item) => !judges.some((row) => row.items?.[list] === item));
        assert.deepEqual(unused, [], `items of "${list}" no row the entry judges has`);
      }
    });
  }
});

for (const [set, rows] of Object.entries(CORPUS)) {
  describe(`agreement with TypeScript: ${set}`, () => {
    for (const row of rows) {
      test(row.title, () => {
        const outcome = runRow(row);
        const oracle = askOracle(row);
        const rowClass = classOf(outcome, oracle);
        const { program: _program, ...seen } = outcome;
        const account = `\n${JSON.stringify({ seen, oracle })}\n${filesOf(row)["entry.ts"]}`;
        const known = knownOf.get(row);
        if (known) {
          assert.ok(
            rowClass !== "right" && rowClass !== "throws",
            `the row agrees with TypeScript; remove it from the entry "${known.title}"${account}`
          );
          const { ends } = known.selection;
          assert.deepEqual(endOf(outcome, oracle, ends), ends, `not as the entry "${known.title}" says${account}`);
          return;
        }
        assert.ok(
          rowClass === "right" || rowClass === "throws",
          `the row is ${rowClass ?? "not judged by the oracle"} and no entry of the register covers it${account}`
        );
      });
    }
  });
}
