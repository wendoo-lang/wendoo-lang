/** The words of `cause` and of what lies under it: a failed connection names its reason only there. */
export function wordsOf(cause: unknown): string {
  if (!(cause instanceof Error)) return String(cause);
  return cause.cause === undefined ? cause.message : `${cause.message} ${wordsOf(cause.cause)}`;
}
