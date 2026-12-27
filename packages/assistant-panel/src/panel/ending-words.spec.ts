import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { TurnEnding } from "@wendoo/assistant-harness";
import { ProviderErrorCode } from "@wendoo/assistant-harness";
import type { ModelProvider } from "@wendoo/assistant-providers";
import { listing, writtenProvider, writtenServer, writtenSignIn } from "../assistant/test-only-stand";
import { endingReason } from "./ending-words";

type CutShort = Exclude<TurnEnding, { kind: "finished" }>;

/** What each ending offers the person: the way out it names, and whether to ask the same thing again. */
const offers: readonly (readonly [CutShort, string | undefined, boolean])[] = [
  [{ kind: "stopped" }, undefined, false],
  [{ kind: "person-took-over" }, undefined, false],
  [{ kind: "gave-up" }, undefined, true],
  [{ kind: "failed", error: ProviderErrorCode.CredentialRejected }, "manage", true],
  [{ kind: "failed", error: ProviderErrorCode.ModelUnavailable }, "chooseProvider", true],
  [{ kind: "failed", error: ProviderErrorCode.OutOfCredit }, "https://written.test/billing", true],
  [{ kind: "failed", error: ProviderErrorCode.RateLimited }, undefined, true],
  [{ kind: "failed", error: ProviderErrorCode.Overloaded }, undefined, true],
  [{ kind: "failed", error: ProviderErrorCode.Unreachable }, undefined, true],
  [{ kind: "failed", error: ProviderErrorCode.ContextFull }, "startOver", false],
  [{ kind: "failed", error: ProviderErrorCode.Refused }, undefined, false],
  [{ kind: "failed", error: "tool-failed" }, undefined, true],
];

describe("what the person can do about a turn that ended as", () => {
  /** Assert what `ending` offers after a turn on `provider`, or on none. */
  function assertOffers(
    provider: ModelProvider | undefined,
    [ending, remedy, offersAskAgain]: (typeof offers)[number],
    isShared = false
  ): void {
    let led: string | undefined;
    const reason = endingReason(ending, provider && { listed: listing(provider), provider, isShared }, {
      manage: () => {
        led = "manage";
      },
      chooseProvider: () => {
        led = "chooseProvider";
      },
      startOver: () => {
        led = "startOver";
      },
    });

    assert.equal(reason.code, ending.kind === "failed" ? ending.error : ending.kind);
    assert.notEqual(reason.text, "");
    if (reason.remedy?.kind === "link") led = reason.remedy.url;
    if (reason.remedy?.kind === "action") reason.remedy.run();
    assert.equal(led, remedy);
    assert.equal(reason.offersAskAgain, offersAskAgain);
  }

  for (const offer of offers) {
    const [ending] = offer;
    test(ending.kind === "failed" ? ending.error : ending.kind, () => assertOffers(writtenProvider(), offer));
  }

  test("a server of their own that did not answer, which is theirs to look at", () =>
    assertOffers(writtenServer(), [{ kind: "failed", error: ProviderErrorCode.Unreachable }, "manage", true]));

  test("a sign-in that is refused or has expired", () =>
    assertOffers(writtenSignIn(), [{ kind: "failed", error: ProviderErrorCode.CredentialRejected }, "manage", true]));

  test("a shared key whose account has no credit, which need not be theirs to add to", () =>
    assertOffers(
      writtenProvider(),
      [{ kind: "failed", error: ProviderErrorCode.OutOfCredit }, "chooseProvider", true],
      true
    ));

  test("no provider in use", () =>
    assertOffers(undefined, [{ kind: "failed", error: ProviderErrorCode.CredentialRejected }, "chooseProvider", true]));
});
