import type { LiteralDisplayFormat } from "@wendoo/core/brain";
import { LiteralDisplayFormats, percentFormat, timeMsFormat, timeSecondsFormat } from "@wendoo/core/brain";
import { applyDisplayFormat } from "@wendoo/core/brain/tiles";

/**
 * What text typed in the picker's search reads as:
 *
 * - "number" -- a number, in a display format of its unit that rounds no typed digit away
 * - "text" -- what follows a leading double quote, up to a closing one
 * - "quote" -- a double quote alone
 * - "variable" -- the name after a leading `$`, empty for a `$` alone
 * - "word" -- text that starts with a letter, trimmed
 */
export type TypedTileText =
  | { readonly kind: "number"; readonly value: number; readonly displayFormat?: LiteralDisplayFormat }
  | { readonly kind: "text"; readonly value: string }
  | { readonly kind: "quote" }
  | { readonly kind: "variable"; readonly name: string }
  | { readonly kind: "word"; readonly text: string };

/** A number, its digits after the point captured, then a unit. */
const kNumber = /^(-?(?:\d+(?:\.(\d*))?|\.(\d+)))\s*(%|ms|s)?$/i;

/** Text after a double quote, straight or curly, with the quote that closes it left out. */
const kQuotedText = /^\s*["\u201C\u201D\u201E](.*?)(?:["\u201C\u201D\u201E]\s*)?$/;

/** What each unit does to a number: the power of ten it scales by, its plain display format, and the one with a decimal count. */
const kUnits = {
  "%": { exponent: -2, plain: LiteralDisplayFormats.Percent, withDecimals: percentFormat },
  s: { exponent: 0, plain: LiteralDisplayFormats.TimeSeconds, withDecimals: timeSecondsFormat },
  ms: { exponent: -3, plain: LiteralDisplayFormats.TimeMs, withDecimals: timeMsFormat },
} as const;

/** Read `text` as the start of a number, a text value or a variable, or undefined where it is none of these. */
export function readTypedTileText(text: string): TypedTileText | undefined {
  const trimmed = text.trim();
  const number = kNumber.exec(trimmed);
  if (number) return readNumber(number[1], number[2] ?? number[3] ?? "", number[4]);
  const quoted = kQuotedText.exec(text);
  if (quoted) return trimmed.length === 1 ? { kind: "quote" } : { kind: "text", value: quoted[1] };
  if (trimmed.startsWith("$")) return { kind: "variable", name: trimmed.slice(1).trim() };
  return /^\p{L}/u.test(trimmed) ? { kind: "word", text: trimmed } : undefined;
}

function readNumber(digits: string, decimals: string, unitText: string | undefined): TypedTileText | undefined {
  const unit = unitText === undefined ? undefined : kUnits[unitText.toLowerCase() as keyof typeof kUnits];
  // The exponent is part of the numeral, so "0.7%" is 0.007 exactly as written. Adding 0 turns -0 into 0.
  const value = Number(`${digits}e${unit?.exponent ?? 0}`) + 0;
  if (!Number.isFinite(value)) return undefined;
  if (unit === undefined) return { kind: "number", value };
  const isShownExactly = Number.parseFloat(applyDisplayFormat(value, unit.plain)) === Number(digits);
  const displayFormat = isShownExactly ? unit.plain : unit.withDecimals(decimals.replace(/0+$/, "").length);
  return { kind: "number", value, displayFormat };
}
