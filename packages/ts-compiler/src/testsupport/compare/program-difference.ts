import type { ProgramIdentity, ProgramListings } from "./program-identity.js";

/** How the programs of a row differ on two builds: in the bytecode, in the surface alone, or not at all. */
export type ProgramChange = "bytecode" | "surface" | "same";

/** How `first` and `second` differ. */
export function programChange(first: ProgramIdentity, second: ProgramIdentity): ProgramChange {
  if (first.code !== second.code) return "bytecode";
  return first.surface === second.surface ? "same" : "surface";
}

/** One function of a program that is not the same on two builds, by the digests of its listings. A side without one lacks the function. */
export interface FunctionChange {
  name: string;
  first?: string;
  second?: string;
}

/**
 * The functions that differ, are added or are removed between two programs.
 * Functions are matched by name; of several with one name those that are the
 * same are matched first, and the others in their order.
 */
export function functionChanges(first: ProgramIdentity, second: ProgramIdentity): FunctionChange[] {
  const names = new Set([...first.functions, ...second.functions].map(({ name }) => name));
  return [...names].flatMap((name) => {
    const listingsOf = ({ functions }: ProgramIdentity): string[] =>
      functions.filter((fn) => fn.name === name).map(({ listing }) => listing);
    const left = listingsOf(first);
    const right: string[] = [];
    for (const listing of listingsOf(second)) {
      const same = left.indexOf(listing);
      if (same >= 0) left.splice(same, 1);
      else right.push(listing);
    }
    return Array.from({ length: Math.max(left.length, right.length) }, (_, i) => ({
      name,
      first: left[i],
      second: right[i],
    }));
  });
}

/** The lines of `first` and `second` between their common start and their common end, each with its index. */
function linesApart(first: readonly string[], second: readonly string[]): string[] {
  const shorter = Math.min(first.length, second.length);
  let start = 0;
  while (start < shorter && first[start] === second[start]) start++;
  let end = 0;
  while (end < shorter - start && first.at(-1 - end) === second.at(-1 - end)) end++;
  const between = (side: string, lines: readonly string[]): string[] =>
    lines.slice(start, lines.length - end).map((line, i) => `${side} ${String(start + i).padStart(4)}  ${line}`);
  return [`(${start} the same before, ${end} after)`, ...between("first ", first), ...between("second", second)];
}

/** One part of a program that is not the same on two builds: which and how, and the lines apart. */
export interface ProgramDifference {
  title: string;
  details: string[];
}

/**
 * What differs between two programs: each function that is not the same, then
 * every other part that differs. `firstListings` and `secondListings` hold the
 * listings of each build.
 */
export function programDifferences(
  first: ProgramIdentity,
  second: ProgramIdentity,
  firstListings: ProgramListings,
  secondListings: ProgramListings
): ProgramDifference[] {
  const functions = functionChanges(first, second);
  const differences = functions.map((change): ProgramDifference => {
    if (change.first === undefined || change.second === undefined) {
      const added = change.first === undefined;
      const [, ...code] = added ? secondListings[change.second!] : firstListings[change.first!];
      return {
        title: `function ${change.name}: ${added ? "added" : "removed"}`,
        details: [`${code.length} instructions`],
      };
    }
    const [firstCounts, ...firstCode] = firstListings[change.first];
    const [secondCounts, ...secondCode] = secondListings[change.second];
    const counts = firstCounts === secondCounts ? [] : [`first  ${firstCounts}`, `second ${secondCounts}`];
    return { title: `function ${change.name}: differs`, details: [...counts, ...linesApart(firstCode, secondCode)] };
  });
  const order = ({ functions: all }: ProgramIdentity): string =>
    all.map(({ name, listing }) => `${name} ${listing}`).join("\n");
  if (functions.length === 0 && order(first) !== order(second)) {
    differences.push({ title: "the order of the functions differs", details: [] });
  }
  for (const part of ["constants", "types", "frame", "surface"] as const) {
    if (first[part] !== second[part]) {
      const details = linesApart(firstListings[first[part]], secondListings[second[part]]);
      differences.push({ title: `${part}: differs`, details });
    }
  }
  return differences;
}
