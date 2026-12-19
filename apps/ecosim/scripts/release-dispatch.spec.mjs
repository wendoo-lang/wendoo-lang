import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { decideRef, isEntryScript, refFromArgs, releaseLine } from "./release-dispatch.mjs";

const LOCAL = "0da6be5467856247af9d5df9bce33df27bbf6c98";
const OTHER = "1234567890abcdef1234567890abcdef12345678";

describe("refFromArgs", () => {
  test("finds no ref in arguments that name none", () => {
    assert.equal(refFromArgs([]), undefined);
    assert.equal(refFromArgs(["-f", "bump=minor", "-R", "other/repo"]), undefined);
  });

  test("reads every spelling of the ref flag", () => {
    assert.equal(refFromArgs(["--ref", "feat/x"]), "feat/x");
    assert.equal(refFromArgs(["--ref=feat/x"]), "feat/x");
    assert.equal(refFromArgs(["-r", "feat/x"]), "feat/x");
    assert.equal(refFromArgs(["-r=feat/x"]), "feat/x");
    assert.equal(refFromArgs(["-rfeat/x"]), "feat/x");
  });

  test("reads the ref among other arguments", () => {
    assert.equal(refFromArgs(["-f", "bump=minor", "--ref", "main", "-f", "deploy=false"]), "main");
  });

  test("reports a ref flag with no value as naming the empty ref", () => {
    assert.equal(refFromArgs(["--ref"]), "");
  });
});

describe("decideRef", () => {
  test("releases the current branch when GitHub has it at the local commit", () => {
    assert.deepEqual(decideRef({ branch: "feat/x", localSha: LOCAL, remoteSha: LOCAL }), {
      ok: true,
      ref: "feat/x",
      sha: LOCAL,
    });
  });

  test("refuses a detached HEAD", () => {
    const decision = decideRef({ branch: "HEAD", localSha: LOCAL, remoteSha: null });
    assert.equal(decision.ok, false);
    assert.equal(decision.reason, "detached");
  });

  test("refuses a branch GitHub does not have", () => {
    const decision = decideRef({ branch: "feat/x", localSha: LOCAL, remoteSha: null });
    assert.equal(decision.ok, false);
    assert.equal(decision.reason, "missing");
  });

  test("refuses a branch whose GitHub commit differs from the local one", () => {
    const decision = decideRef({ branch: "feat/x", localSha: LOCAL, remoteSha: OTHER });
    assert.equal(decision.ok, false);
    assert.equal(decision.reason, "diverged");
  });

  test("gives every refusal a single-line message", () => {
    for (const input of [
      { branch: "HEAD", localSha: LOCAL, remoteSha: null },
      { branch: "feat/x", localSha: LOCAL, remoteSha: null },
      { branch: "feat/x", localSha: LOCAL, remoteSha: OTHER },
    ]) {
      const { message } = decideRef(input);
      assert.ok(message.length > 0);
      assert.ok(!message.includes("\n"));
    }
  });
});

describe("releaseLine", () => {
  test("names the ref and the short commit", () => {
    const line = releaseLine("feat/x", LOCAL, "current");
    assert.ok(line.includes("feat/x"));
    assert.ok(line.includes(LOCAL.slice(0, 7)));
    assert.ok(!line.includes(LOCAL.slice(0, 8)));
  });

  test("tells a current-branch release from a given ref", () => {
    assert.notEqual(releaseLine("main", LOCAL, "current"), releaseLine("main", LOCAL, "given"));
  });

  test("names a given ref whose commit is unknown", () => {
    assert.ok(releaseLine("v1.2.3", undefined, "given").includes("v1.2.3"));
  });
});

describe("isEntryScript", () => {
  test("is true when the started script is this module", () => {
    assert.equal(isEntryScript("/repo/scripts/release-dispatch.mjs", "/repo/scripts/release-dispatch.mjs"), true);
  });

  test("is false when another script was started", () => {
    assert.equal(isEntryScript("/repo/scripts/release-dispatch.spec.mjs", "/repo/scripts/release-dispatch.mjs"), false);
  });

  test("is false when no script was started", () => {
    assert.equal(isEntryScript(undefined, "/repo/scripts/release-dispatch.mjs"), false);
  });
});
