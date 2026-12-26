import type { TurnEnding } from "@wendoo/assistant-harness";
import type { ModelProvider } from "@wendoo/assistant-providers";
import type { AssistantConnect } from "../session/channel";
import type { InPageConnectOptions } from "./in-page-channel";
import { createInPageConnect } from "./in-page-channel";
import type { KeyStorage } from "./provider-access";
import { ProviderAccess } from "./provider-access";

/** What an assistant that runs in the page is built over. */
export interface InPageAssistantOptions extends Pick<InPageConnectOptions, "manifest" | "workspace" | "activity"> {
  /**
   * Loads the provider the assistant runs on, called when the assistant is first
   * opened. Import the provider's entry in here, so the page does not load the
   * vendor's code before it is wanted.
   */
  readonly loadProvider: () => Promise<ModelProvider>;
  readonly keyStorage: KeyStorage;
}

/**
 * An assistant that runs in the page on the person's own key. Hand `connect` to
 * the `AssistantProvider` and the whole to an `InPageAssistantSurface` under it.
 */
export interface InPageAssistant {
  readonly connect: AssistantConnect;
  readonly access: ProviderAccess;
  /** How each turn on a brain ended, in order. A turn stands here before its end is in the conversation's record. */
  readonly endings: (brainId: string) => readonly TurnEnding[];
}

const noEndings: readonly TurnEnding[] = [];

/** Build the assistant an app runs in its own page. Nothing is loaded or sent until it is opened. */
export function createInPageAssistant(options: InPageAssistantOptions): InPageAssistant {
  const { activity, keyStorage, loadProvider, manifest, workspace } = options;
  const access = new ProviderAccess(loadProvider, keyStorage);
  const endings = new Map<string, readonly TurnEnding[]>();
  return {
    access,
    endings: (brainId) => endings.get(brainId) ?? noEndings,
    connect: createInPageConnect({
      manifest,
      workspace,
      ...(activity ? { activity } : {}),
      modelAccess: () => {
        const state = access.getState();
        return state.kind === "ready" ? state : undefined;
      },
      onEnded: (brainId, ending) => {
        endings.set(brainId, [...(endings.get(brainId) ?? noEndings), ending]);
      },
    }),
  };
}
