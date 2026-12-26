import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { TurnEnding } from "@wendoo/assistant-harness";
import { ProviderErrorCode } from "@wendoo/assistant-harness";
import { writtenProvider } from "../assistant/test-only-stand";
import { endingReason } from "./ending-words";

type CutShort = Exclude<TurnEnding, { kind: "finished" }>;

/** What each ending offers the person: the way out it names, and whether to ask the same thing again. */
const offers: readonly (readonly [CutShort, string | undefined, boolean])[] = [
  [{ kind: "stopped" }, undefined, false],
  [{ kind: "person-took-over" }, undefined, false],
  [{ kind: "gave-up" }, undefined, true],
  [{ kind: "failed", error: ProviderErrorCode.CredentialRejected }, "changeKey", true],
  [{ kind: "failed", error: ProviderErrorCode.OutOfCredit }, "https://written.test/billing", true],
  [{ kind: "failed", error: ProviderErrorCode.RateLimited }, undefined, true],
  [{ kind: "failed", error: ProviderErrorCode.Overloaded }, undefined, true],
  [{ kind: "failed", error: ProviderErrorCode.Unreachable }, undefined, true],
  [{ kind: "failed", error: ProviderErrorCode.ContextFull }, "startOver", false],
  [{ kind: "failed", error: ProviderErrorCode.Refused }, undefined, false],
  [{ kind: "failed", error: "tool-failed" }, undefined, true],
];

describe("what the person can do about a turn that ended as", () => {
  for (const [ending, remedy, offersAskAgain] of offers) {
    const code = ending.kind === "failed" ? ending.error : ending.kind;
    test(code, () => {
      let led: string | undefined;
      const reason = endingReason(ending, writtenProvider(), {
        changeKey: () => {
          led = "changeKey";
        },
        startOver: () => {
          led = "startOver";
        },
      });

      assert.equal(reason.code, code);
      assert.notEqual(reason.text, "");
      if (reason.remedy?.kind === "link") led = reason.remedy.url;
      if (reason.remedy?.kind === "action") reason.remedy.run();
      assert.equal(led, remedy);
      assert.equal(reason.offersAskAgain, offersAskAgain);
    });
  }
});
