import type { ListedProvider } from "@wendoo/assistant-panel";

/**
 * The providers this app offers for its assistant, in the order the person sees
 * them. Import a provider's entry in its `load` only, so that the vendor's code
 * stays out of the page's load.
 *
 * @param isFolderMode Whether the app runs inside VS Code, which offers no local model.
 */
export function assistantProviders(isFolderMode: boolean): readonly ListedProvider[] {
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
  return isFolderMode ? [anthropic, openai] : [anthropic, openai, local];
}
