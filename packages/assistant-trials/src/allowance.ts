import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Trials } from "./trials";
import type { Vendor } from "./vendors";
import { vendors } from "./vendors";

/** Dollars all live invocations on each vendor may cost together. `0` allows none. */
export type Allowance = Readonly<Record<Vendor, number>>;

/** An app's trials, and what may be spent on them here. */
export interface AllowedTrials extends Trials {
  readonly allowance: Allowance;
}

/** The file in `resultsDir` where a person writes the allowance, for example `{ "anthropic": 5 }`. */
export const allowancePath = (resultsDir: string): string => join(resultsDir, "allowance.json");

/**
 * The allowance written in `resultsDir`: nothing for a vendor it does not name,
 * and for every vendor when there is no file. Throws, in words for the person,
 * for a file that holds anything but dollars by vendor.
 */
export function readAllowance(resultsDir: string): Allowance {
  const none: Allowance = { anthropic: 0, openai: 0, huggingface: 0 };
  const path = allowancePath(resultsDir);
  if (!existsSync(path)) return none;
  let written: unknown;
  try {
    written = JSON.parse(readFileSync(path, "utf8"));
  } catch {}
  const isSound =
    typeof written === "object" &&
    written !== null &&
    !Array.isArray(written) &&
    Object.entries(written).every(
      ([vendor, dollars]) => Object.keys(vendors).includes(vendor) && typeof dollars === "number" && dollars >= 0
    );
  if (!isSound) {
    throw new Error(`${path} must hold dollars by vendor, of ${Object.keys(vendors).join(", ")}: { "anthropic": 5 }`);
  }
  return { ...none, ...(written as Partial<Allowance>) };
}
