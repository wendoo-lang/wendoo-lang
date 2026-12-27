import type { ListedProvider } from "@wendoo/assistant-panel";
import { huggingFaceAccess } from "@wendoo/assistant-providers/hugging-face/access";
import type { AppIdentity } from "./identity";

/**
 * The providers this app offers for its assistant, in the order the person sees
 * them. Import a provider's entry in its `load` only, so that the vendor's code
 * stays out of the page's load.
 *
 * @param isFolderMode Whether the app runs inside VS Code, which offers only the providers reached with a key.
 * @param identity The app's identity, whose Hugging Face sign-in the assistant can run on; absent in a build
 * that offers no sign-in.
 */
export function assistantProviders(
  isFolderMode: boolean,
  identity: Pick<AppIdentity, "current" | "huggingFace"> | undefined
): readonly ListedProvider[] {
  const anthropic: ListedProvider = {
    id: "anthropic",
    displayName: "Anthropic",
    cost: "own-account",
    load: async () => {
      const { anthropicProvider } = await import("@wendoo/assistant-providers/anthropic");
      return anthropicProvider();
    },
  };
  const openai: ListedProvider = {
    id: "openai",
    displayName: "OpenAI",
    cost: "own-account",
    load: async () => {
      const { openaiProvider } = await import("@wendoo/assistant-providers/openai");
      return openaiProvider();
    },
  };
  const local: ListedProvider = {
    id: "local",
    displayName: "Local model",
    cost: "none",
    load: async () => {
      const { localProvider } = await import("@wendoo/assistant-providers/local");
      return localProvider({ origin: window.location.origin, permissions: navigator.permissions });
    },
  };
  if (isFolderMode) return [anthropic, openai];
  if (!identity) return [anthropic, openai, local];
  const { current, huggingFace: session } = identity;
  const huggingFace: ListedProvider = {
    id: session.id,
    displayName: session.displayName,
    cost: "own-account",
    session: { access: huggingFaceAccess(session), signOut: current.signOut },
    load: async () => {
      const { huggingFaceProvider } = await import("@wendoo/assistant-providers/hugging-face");
      return huggingFaceProvider({ session });
    },
  };
  return [huggingFace, anthropic, openai, local];
}
