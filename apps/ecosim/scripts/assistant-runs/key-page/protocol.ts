/**
 * What the key page and its server say to each other. The page opens `work` and
 * reads one {@link Work} per line for as long as it lives. It posts what comes of
 * a call to `head`, then `piece` by piece, then `end`, or to `fail`, each naming
 * the call in its query. No message has a place for the key.
 */
export type Work =
  | {
      readonly kind: "call";
      readonly id: string;
      readonly method: string;
      readonly url: string;
      readonly body?: string;
    }
  | { readonly kind: "abort"; readonly id: string };

/** What the runner asks of the server: a call for the page to make. */
export type AskedCall = Omit<Extract<Work, { kind: "call" }>, "kind" | "id">;

/** How an answer begins. */
export interface AnswerHead {
  readonly status: number;
  readonly contentType: string;
}

/** Why the page could not carry a call through. */
export interface CallFailure {
  readonly words: string;
}

/** What the runner is told of the page. */
export interface PageState {
  readonly isOpen: boolean;
  readonly holdsKey: boolean;
}

/** The header that carries the token of the page, or of the runner. */
export const tokenHeader = "x-key-page-token";
