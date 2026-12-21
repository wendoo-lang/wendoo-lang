/**
 * The agreement of the ambient declaration and the compiler, member for member
 * (`docs/specs/user-code-builtins.md`, "Enforcement and testing"): every key
 * the walk of the declaration gives -- a member the global scope offers, or a
 * parameter a call of one can leave out -- has an entry in the member
 * manifest, and every use the entry holds ends in its pinned state. The states
 * and the ratchet they follow are defined in
 * `src/testsupport/builtin-member-manifest.ts`.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { NativeType, type Value } from "@wendoo/core/runtime";
import { ambientMembers } from "../testsupport/ambient-members.js";
import {
  MEMBER_USES,
  type MemberUse,
  memberUseSource,
  type UseRefusal,
  type UseValue,
} from "../testsupport/builtin-member-manifest.js";
import { expectDiagnostic } from "../testsupport/diag-coverage.js";
import { runUserSource, type UserSourceOutcome, userSourceAmbient } from "../testsupport/run-user-source.js";
import { CompileDiagCode, LoweringDiagCode } from "./diag-codes.js";

const NATIVE_TYPE_OF: Record<string, NativeType> = {
  number: NativeType.Number,
  string: NativeType.String,
  boolean: NativeType.Boolean,
};

/** A one-line account of `outcome` for assertion messages. */
function describeOutcome(outcome: UserSourceOutcome): string {
  switch (outcome.kind) {
    case "value":
      return `returns ${JSON.stringify(outcome.value)}`;
    case "fault":
      return `faults: ${outcome.detail}`;
    default:
      return `${outcome.kind}: ${JSON.stringify(outcome.diagnostics.map((d) => [d.code, d.message]))}`;
  }
}

/** Whether `value` is `expected`: the same native type and the same value, NaN equal to NaN. */
function isValue(value: Value | undefined, expected: UseValue): boolean {
  if (value === undefined || value.t !== NATIVE_TYPE_OF[typeof expected]) {
    return false;
  }
  return Object.is((value as { v: unknown }).v, expected);
}

/** Whether `outcome` is the refusal `refusal`: its code, or any diagnostic when it names none. */
function isRefusal(outcome: UserSourceOutcome, refusal: UseRefusal): boolean {
  if (outcome.kind !== "typescript-error" && outcome.kind !== "diagnostics") {
    return false;
  }
  if (refusal.code === undefined) {
    return true;
  }
  if (refusal.code === CompileDiagCode.TypeScriptError) {
    return outcome.kind === "typescript-error";
  }
  return outcome.diagnostics.some((d) => d.code === refusal.code);
}

/** Assert `outcome` is a refusal with `code`, recording a lowering code for the coverage gate. */
function assertRefused(outcome: UserSourceOutcome, code: number, title: string): void {
  if (code === CompileDiagCode.TypeScriptError) {
    assert.equal(
      outcome.kind,
      "typescript-error",
      `${title}: expected a TypeScript error; ${describeOutcome(outcome)}`
    );
    return;
  }
  assert.equal(outcome.kind, "diagnostics", `${title}: expected diagnostic ${code}; ${describeOutcome(outcome)}`);
  if (outcome.kind !== "diagnostics") {
    return;
  }
  if (LoweringDiagCode[code] !== undefined) {
    expectDiagnostic(outcome.diagnostics, code, `${title}: expected diagnostic ${code}; ${describeOutcome(outcome)}`);
    return;
  }
  assert.ok(
    outcome.diagnostics.some((d) => d.code === code),
    `${title}: expected diagnostic ${code}; ${describeOutcome(outcome)}`
  );
}

function assertUse(title: string, use: MemberUse): void {
  const outcome = runUserSource(memberUseSource(use));
  switch (use.state) {
    case "works":
      assert.ok(
        outcome.kind === "value" && isValue(outcome.value, use.expected),
        `${title}: expected ${String(use.expected)}; ${describeOutcome(outcome)}`
      );
      return;
    case "refused-kept":
    case "refused-interim":
      assertRefused(outcome, use.code, title);
      return;
    case "diverges": {
      const right = use.right;
      const conforms =
        typeof right === "object"
          ? isRefusal(outcome, right)
          : outcome.kind === "value" && isValue(outcome.value, right);
      assert.ok(
        !conforms,
        `DIVERGES use "${title}" reaches its right outcome; move it to ${typeof right === "object" ? "REFUSED, kept, with its code" : "WORKS"}.`
      );
      return;
    }
  }
}

describe("the built-ins agree with the ambient declaration", () => {
  const walked = ambientMembers(userSourceAmbient());

  test("every key the declaration offers has an entry, and every entry names a declared key", () => {
    const walkedKeys = new Set(walked.map((m) => m.key));
    const entryKeys = new Set(Object.keys(MEMBER_USES));
    const missing = [...walkedKeys].filter((k) => !entryKeys.has(k));
    const undeclared = [...entryKeys].filter((k) => !walkedKeys.has(k));
    assert.deepEqual(missing, [], "declared keys with no entry in the member manifest");
    assert.deepEqual(undeclared, [], "member manifest entries naming no declared key");
  });

  test("every entry has a use, and a use of a named member spells its name", () => {
    for (const member of walked) {
      const uses = MEMBER_USES[member.key] ?? [];
      assert.ok(uses.length > 0, `entry "${member.key}" has no use`);
      for (const use of uses) {
        if (member.name !== undefined) {
          assert.ok(
            memberUseSource(use).includes(member.name),
            `use "${use.label}" of "${member.key}" does not mention "${member.name}"`
          );
        }
      }
    }
  });

  for (const [key, uses] of Object.entries(MEMBER_USES)) {
    for (const use of uses) {
      const title = `${key} - ${use.label}`;
      test(title, () => {
        assertUse(title, use);
      });
    }
  }
});
