import assert from "node:assert/strict";
import { test } from "node:test";
import { createCurrentIdentity } from "@wendoo/identity";
import { createFakeIdentity } from "@wendoo/identity/testing";
import { assistantProviders } from "./assistant-providers";

test("the sign-in is offered first, and only by a build that has one and outside VS Code", () => {
  const huggingFace = createFakeIdentity({ id: "huggingface" });
  const identity = { current: createCurrentIdentity([huggingFace]), huggingFace };
  const ids = (isFolderMode: boolean, over: typeof identity | undefined): string[] =>
    assistantProviders(isFolderMode, over).map(({ id }) => id);

  assert.deepEqual(ids(false, identity), ["huggingface", "anthropic", "openai", "local"]);
  assert.deepEqual(ids(false, undefined), ["anthropic", "openai", "local"]);
  assert.deepEqual(ids(true, identity), ["anthropic", "openai"]);
});

test("the provider is loaded over the app's own sign-in, under the id it is listed by", async () => {
  const huggingFace = createFakeIdentity({ id: "huggingface" });
  const [listed] = assistantProviders(false, { current: createCurrentIdentity([huggingFace]), huggingFace });
  const { access, id } = await listed!.load();
  assert.equal(id, listed!.id);
  assert.ok(access.kind === "session");
  huggingFace.answerWith({ userId: "ada", name: "Ada" });
  await listed!.session!.access.request(new AbortController().signal);
  assert.equal(access.state(), "ready");
});
