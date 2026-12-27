/** The number `text` holds, or `undefined` for text that is absent, blank or no number. */
function numberIn(text: string | null): number | undefined {
  const value = text?.trim() ? Number(text) : Number.NaN;
  return Number.isFinite(value) ? value : undefined;
}

/**
 * How long, in milliseconds, an answer with `headers` asks to wait: `Infinity`
 * where it asks for no other call, and `undefined` where it says nothing or, as
 * in a page, its headers cannot be read.
 */
export function retryAfterMs(headers: Headers | undefined): number | undefined {
  if (!headers) return undefined;
  if (headers.get("x-should-retry") === "false") return Number.POSITIVE_INFINITY;
  const milliseconds = numberIn(headers.get("retry-after-ms"));
  if (milliseconds !== undefined) return milliseconds;
  const wait = headers.get("retry-after");
  const seconds = numberIn(wait);
  if (seconds !== undefined) return seconds * 1000;
  const until = Date.parse(wait ?? "");
  return Number.isNaN(until) ? undefined : Math.max(0, until - Date.now());
}
