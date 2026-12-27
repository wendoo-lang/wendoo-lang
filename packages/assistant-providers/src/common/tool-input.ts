/** The object `json` holds, or `undefined` for text that is cut off, malformed or no object. */
export function parseInput(json: string): object | undefined {
  try {
    const input: unknown = JSON.parse(json);
    return typeof input === "object" && input !== null && !Array.isArray(input) ? input : undefined;
  } catch {
    return undefined;
  }
}
