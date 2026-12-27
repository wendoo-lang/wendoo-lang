import type { HuggingFaceSession } from "@wendoo/identity/hugging-face";
import type { SessionAccess } from "../contract/model-provider.js";

/** The permission to call models that are billed to the person. */
const inferenceScope = "inference-api";

/**
 * What a sign-in with Hugging Face gives the assistant, as `session` stands.
 * This module loads no vendor code, so an app can read the state of the sign-in
 * before it loads the provider.
 */
export function huggingFaceAccess(session: HuggingFaceSession): SessionAccess {
  return {
    kind: "session",
    state: () => {
      const state = session.state();
      if (state !== "signed-in") return state;
      return session.scopes().includes(inferenceScope) ? "ready" : "needs-permission";
    },
    request: (signal) => session.request([inferenceScope], signal),
    isWaiting: session.isWaiting,
    staySignedIn: session.staySignedIn,
    subscribe: session.subscribe,
  };
}
