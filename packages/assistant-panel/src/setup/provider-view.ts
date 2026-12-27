import type { ModelProvider } from "@wendoo/assistant-providers";
import type { ReactNode } from "react";
import type { ProviderStanding, Providers } from "./providers";

/** What the view of one provider in the dialog is given. */
export interface ProviderViewProps {
  readonly providers: Providers;
  /** Where the person stands with the provider. Access that stands already can be changed or removed here. */
  readonly standing: ProviderStanding;
  /** The provider's code. */
  readonly provider: ModelProvider;
  /** Whether what is connected here goes in use where another provider already is. */
  readonly use: boolean;
  /** Draws what the provider's package has written: trusted markdown with links and nested lists. */
  readonly renderGuide: (markdown: string) => ReactNode;
  /** Called once access has been checked and kept. */
  readonly onConnected: () => void;
  /** Called once the access has been removed. */
  readonly onRemoved: () => void;
  /** Go back to the list after something else was done, whose words are for a person who cannot see it. */
  readonly onDone: (said: string) => void;
}
