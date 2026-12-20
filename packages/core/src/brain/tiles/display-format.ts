import { MathOps } from "../../platform/math";
import { StringUtils as SU } from "../../platform/string";
import { TypeUtils } from "../../platform/types";
import { type LiteralDisplayFormat, LiteralDisplayFormats, parseDisplayFormat } from "../interfaces";

const DOT_CHAR_CODE = 46; // "."
const MINUS_CHAR_CODE = 45; // "-"
const PLUS_CHAR_CODE = 43; // "+"
const ZERO_CHAR_CODE = 48; // "0"
const NINE_CHAR_CODE = 57; // "9"
const LOWER_E_CHAR_CODE = 101; // "e"
const UPPER_E_CHAR_CODE = 69; // "E"

/** Find the index of the decimal point in a numeric string, or -1. */
function findDot(str: string): number {
  const len = SU.length(str);
  for (let i = 0; i < len; i++) {
    if (SU.charCodeAt(str, i) === DOT_CHAR_CODE) return i;
  }
  return -1;
}

/**
 * Applies a display format to a number and returns its text. "default" is the
 * number's string form; "percent" is that form with its decimal point moved two
 * places right, and "percent:N" is value * 100 to N decimals, each with "%";
 * "fixed:N" has N decimals; "thousands" groups digits with commas;
 * "time_seconds" (2 decimals) and "time_seconds:N" end in "s"; "time_ms"
 * (value * 1000, whole) and "time_ms:N" end in "ms". Uses no Intl or
 * toLocaleString, so it runs on every target.
 */
export function applyDisplayFormat(value: number, format: LiteralDisplayFormat): string {
  if (!format || format === LiteralDisplayFormats.Default) {
    return SU.toString(value);
  }

  const parsed = parseDisplayFormat(format);

  if (parsed.kind === "percent") {
    if (TypeUtils.isNumber(parsed.decimals)) {
      return `${toFixed(value * 100, parsed.decimals)}%`;
    }
    return `${shiftDecimalPoint(SU.toString(value), 2)}%`;
  }

  if (parsed.kind === "fixed") {
    const decimals = TypeUtils.isNumber(parsed.decimals) ? parsed.decimals : 0;
    return toFixed(value, decimals);
  }

  if (parsed.kind === "thousands") {
    return addThousandsSeparator(value);
  }

  if (parsed.kind === "time_seconds") {
    if (TypeUtils.isNumber(parsed.decimals)) {
      return `${toFixed(value, parsed.decimals)}s`;
    }
    const rounded = MathOps.round(value * 100) / 100;
    return `${SU.toString(rounded)}s`;
  }

  if (parsed.kind === "time_ms") {
    if (TypeUtils.isNumber(parsed.decimals)) {
      return `${toFixed(value * 1000, parsed.decimals)}ms`;
    }
    return `${SU.toString(MathOps.round(value * 1000))}ms`;
  }

  return SU.toString(value);
}

function isDigitCode(code: number): boolean {
  return code >= ZERO_CHAR_CODE && code <= NINE_CHAR_CODE;
}

/**
 * Moves the decimal point of a number's string form `places` places to the
 * right, digit by digit: "0.07" becomes "7", "0.125" becomes "12.5". A form
 * with an exponent ("1e-7") keeps its digits and raises the exponent ("1e-5").
 * Returns any other text, such as "NaN" or "Infinity", unchanged.
 */
function shiftDecimalPoint(str: string, places: number): string {
  const len = SU.length(str);
  let pos = 0;
  const isNegative = len > 0 && SU.charCodeAt(str, 0) === MINUS_CHAR_CODE;
  if (isNegative) pos = 1;

  const intStart = pos;
  while (pos < len && isDigitCode(SU.charCodeAt(str, pos))) pos++;
  const intDigits = SU.substring(str, intStart, pos);
  if (intDigits === "") return str;

  let fracDigits = "";
  if (pos < len && SU.charCodeAt(str, pos) === DOT_CHAR_CODE) {
    const fracStart = pos + 1;
    pos = fracStart;
    while (pos < len && isDigitCode(SU.charCodeAt(str, pos))) pos++;
    fracDigits = SU.substring(str, fracStart, pos);
  }
  const sign = isNegative ? "-" : "";

  if (pos < len) {
    const marker = SU.charCodeAt(str, pos);
    if (marker !== LOWER_E_CHAR_CODE && marker !== UPPER_E_CHAR_CODE) return str;
    pos++;
    let exponentSign = 1;
    if (pos < len && SU.charCodeAt(str, pos) === MINUS_CHAR_CODE) {
      exponentSign = -1;
      pos++;
    } else if (pos < len && SU.charCodeAt(str, pos) === PLUS_CHAR_CODE) {
      pos++;
    }
    if (pos >= len) return str;
    let exponent = 0;
    while (pos < len) {
      const code = SU.charCodeAt(str, pos);
      if (!isDigitCode(code)) return str;
      exponent = exponent * 10 + (code - ZERO_CHAR_CODE);
      pos++;
    }
    const shifted = exponentSign * exponent + places;
    const mantissa = fracDigits === "" ? intDigits : `${intDigits}.${fracDigits}`;
    return `${sign}${mantissa}e${shifted >= 0 ? "+" : ""}${SU.toString(shifted)}`;
  }

  const fracLen = SU.length(fracDigits);
  const digits = fracLen < places ? intDigits + fracDigits + SU.rep("0", places - fracLen) : intDigits + fracDigits;
  const point = SU.length(intDigits) + places;
  let wholeStart = 0;
  while (wholeStart < point - 1 && SU.charCodeAt(digits, wholeStart) === ZERO_CHAR_CODE) wholeStart++;
  const whole = SU.substring(digits, wholeStart, point);
  const fraction = SU.substring(digits, point);
  return fraction === "" ? `${sign}${whole}` : `${sign}${whole}.${fraction}`;
}

/**
 * Format a number with a fixed number of decimal places.
 * Cross-platform alternative to Number.toFixed().
 */
function toFixed(value: number, decimals: number): string {
  if (decimals < 0) decimals = 0;
  if (decimals > 20) decimals = 20;

  const factor = 10 ** decimals;
  const rounded = MathOps.round(value * factor) / factor;
  const str = SU.toString(rounded);
  const strLen = SU.length(str);

  if (decimals === 0) {
    const dotIdx = findDot(str);
    if (dotIdx >= 0) return SU.substring(str, 0, dotIdx);
    return str;
  }

  const dotIdx = findDot(str);
  if (dotIdx < 0) {
    return `${str}.${SU.rep("0", decimals)}`;
  }

  const existingDecimals = strLen - dotIdx - 1;
  if (existingDecimals >= decimals) {
    return SU.substring(str, 0, dotIdx + 1 + decimals);
  }

  return str + SU.rep("0", decimals - existingDecimals);
}

/**
 * Add comma thousands separators to a number.
 * Handles negative numbers and decimal portions.
 */
function addThousandsSeparator(value: number): string {
  const str = SU.toString(value);
  const dotIdx = findDot(str);
  const intPart = dotIdx >= 0 ? SU.substring(str, 0, dotIdx) : str;
  const decPart = dotIdx >= 0 ? SU.substring(str, dotIdx) : "";

  const isNegative = SU.startsWith(intPart, "-");
  const digits = isNegative ? SU.substring(intPart, 1) : intPart;
  const digitsLen = SU.length(digits);

  if (digitsLen <= 3) {
    return str;
  }

  let result = "";
  let count = 0;
  for (let i = digitsLen - 1; i >= 0; i--) {
    if (count > 0 && count % 3 === 0) {
      result = `,${result}`;
    }
    result = SU.substring(digits, i, i + 1) + result;
    count++;
  }

  return (isNegative ? "-" : "") + result + decPart;
}
