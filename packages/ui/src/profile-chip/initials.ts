/**
 * The one or two letters that stand for a person who has no picture: the first
 * of the first word of `name`, and of the last where there is another. Empty when
 * the name has no letter or digit in it.
 */
export function initialsOf(name: string): string {
  const letters = name.split(/\s+/).flatMap((word) => word.match(/[\p{L}\p{N}]/u)?.[0] ?? []);
  const ends = letters.length > 1 ? [letters[0], letters[letters.length - 1]] : letters;
  return ends.join("").toLocaleUpperCase();
}
