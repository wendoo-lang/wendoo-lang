/** Something the person can do about a turn that ended: follow a link, or press a button. */
export type EndingRemedy =
  | { readonly kind: "link"; readonly label: string; readonly url: string }
  | { readonly kind: "action"; readonly label: string; readonly run: () => void };

/** Why a turn ended as it did, where whoever answered it can say more than the turn's own ending does. */
export interface EndingReason {
  /** Names the reason; stable, and never shown. */
  readonly code: string;
  /** Display wording for the person. */
  readonly text: string;
  readonly remedy?: EndingRemedy;
  /** Whether asking the same thing again can go better. */
  readonly offersAskAgain: boolean;
}
