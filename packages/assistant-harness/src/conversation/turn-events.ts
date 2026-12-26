import type { EditOutcome, ProposeEditInput } from "@wendoo/assistant-bridge";
import type { ProviderErrorCode } from "../transport/provider-error.js";

/**
 * What a turn is at. A tool sets it from the moment the model begins writing a
 * call until the results go back; `thinking` covers everything between, and
 * `waiting-to-retry` the hold before a busy provider is called again.
 */
export type TurnActivity = "thinking" | "reading" | "editing" | "checking" | "waiting-to-retry";

/** One editor command of an accepted proposal, with what it left behind. */
export interface LandedCommand {
  readonly command: ProposeEditInput;
  readonly outcome: EditOutcome;
}

/** How a turn ended. Edits that landed stay in the brain, whatever the ending. */
export type TurnEnding =
  /** The model answered; `message` is the text of its last call alone. */
  | { readonly kind: "finished"; readonly message: string }
  /** The caller stopped it. */
  | { readonly kind: "stopped" }
  /** The person changed the brain while the turn ran. */
  | { readonly kind: "person-took-over" }
  /** It ran out of model calls, kept repeating a failing call, or kept producing nothing usable. */
  | { readonly kind: "gave-up" }
  /** The provider did not serve it, or the brain could not be reached. */
  | { readonly kind: "failed"; readonly error: ProviderErrorCode | "tool-failed" };

/**
 * What a turn reports as it runs. Every turn opens with one `started`, at which
 * its activity is `thinking`, and closes with one `ended`. No event but `ended`
 * carries text the model wrote for the person.
 */
export type TurnEvent =
  | { readonly kind: "started" }
  /** The turn's activity changed. */
  | { readonly kind: "activity"; readonly activity: TurnActivity }
  /** One proposal was accepted: the editor commands it ran, in order, all in the brain now. */
  | { readonly kind: "landed"; readonly edits: readonly LandedCommand[] }
  /** The assistant offered these libraries, by `<owner>/<repo>` coordinate. */
  | { readonly kind: "offered"; readonly coordinates: readonly string[] }
  | { readonly kind: "ended"; readonly ending: TurnEnding };
