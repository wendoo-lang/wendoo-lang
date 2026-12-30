import { SOUNDS } from "./sounds";

/**
 * The source of `lib/sounds.ts`, the module of the app's library that exports
 * `sounds`: a `Sound` for each entry of {@link SOUNDS}, under its name and in
 * its order. `npm run generate:ambient` writes it to the file.
 */
export function buildLibrarySounds(): string {
  const members = SOUNDS.map(({ name }) => `  ${name}: soundOf("${name}"),\n`).join("");
  return `// Generated from src/brain/sounds.ts by \`npm run generate:ambient\`. Do not edit.

import type { Sound } from "wendoo";

function soundOf(name: string): Sound {
  return { name };
}

/** The sounds a creature can make, by name, as in \`ctx.self.playSound(sounds.happy)\`. */
export const sounds = {
${members}} as const;
`;
}
