import type { HuggingFaceSession } from "@wendoo/identity/hugging-face";
import { checkOutputTokens, checkTurn } from "../common/check-turn.js";
import type { ModelProvider } from "../contract/model-provider.js";
import { huggingFaceAccess } from "./access.js";
import { huggingFaceGuide } from "./guide.js";
import { createHuggingFaceTransport } from "./hugging-face-transport.js";

/** What the Hugging Face provider takes from outside. */
export interface HuggingFaceProviderOptions {
  /** The app's one sign-in with Hugging Face. */
  readonly session: HuggingFaceSession;
  /** Sends every request. Defaults to the global `fetch`. */
  readonly fetch?: typeof fetch;
}

/** Milliseconds a company may go without a word. The router's own signs of life do not reach the transport. */
export const huggingFaceSilenceMs = 180_000;

/** An open model, served through Hugging Face and paid for by the person's account there. */
export function huggingFaceProvider({ session, fetch }: HuggingFaceProviderOptions): ModelProvider {
  const over = { session, ...(fetch ? { fetch } : {}) };
  return {
    id: "huggingface",
    displayName: "Hugging Face",
    guide: huggingFaceGuide,
    access: huggingFaceAccess(session),
    silenceMs: huggingFaceSilenceMs,
    check: (_connection, signal) =>
      checkTurn(createHuggingFaceTransport({ ...over, maxOutputTokens: checkOutputTokens }), signal),
    createTransport: () => createHuggingFaceTransport(over),
  };
}
