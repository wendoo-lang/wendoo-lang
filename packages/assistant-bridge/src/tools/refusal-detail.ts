import type { z } from "zod";

/**
 * One thing wrong with a call's input, as a refusal states it to the model: the
 * path that is wrong, the code it is wrong under, and in parentheses the facts
 * that help to correct it.
 */
export function refusalDetail(at: string, code: string, facts: readonly string[]): string {
  return `${at}: ${code}${facts.length > 0 ? ` (${facts.join(", ")})` : ""}`;
}

/** The fact that a property takes one of `values`. */
function oneOf(values: readonly unknown[]): string {
  return `one of ${values.map(String).join(", ")}`;
}

/** Whether `issue` found nothing at all where it looked. */
function isMissing(issue: z.core.$ZodIssue): boolean {
  if (issue.code === "invalid_union" && "discriminator" in issue && issue.discriminator !== undefined) {
    return (issue.input as Readonly<Record<string, unknown>> | undefined)?.[issue.discriminator] === undefined;
  }
  return issue.input === undefined;
}

/** What `issue` says would have been right. */
function expectation(issue: z.core.$ZodIssue): string[] {
  switch (issue.code) {
    case "too_big":
      return [`maximum ${String(issue.maximum)}`];
    case "too_small":
      return [`minimum ${String(issue.minimum)}`];
    case "unrecognized_keys":
      return [issue.keys.join(", ")];
    case "invalid_type":
      return [`expected ${issue.expected}`];
    case "invalid_value":
      return [oneOf(issue.values)];
    case "invalid_union": {
      if ("options" in issue && issue.options) return [oneOf(issue.options)];
      const types = issue.errors.flat().flatMap((inner) => (inner.code === "invalid_type" ? [inner.expected] : []));
      return types.length > 0 ? [`expected ${types.join(" or ")}`] : [];
    }
    default:
      return [];
  }
}

/**
 * One schema failure as a {@link refusalDetail}. Parse with `reportInput`, which
 * is how a property that is missing is told from one that is wrong. A value of
 * a type some branch of a plain union takes is described by what that branch
 * found wrong inside it.
 */
export function issueDetail(issue: z.core.$ZodIssue): string {
  if (issue.code === "invalid_union") {
    const entered = issue.errors.find((branch) => branch.length > 0 && branch.every((inner) => inner.path.length > 0));
    if (entered) {
      return entered.map((inner) => issueDetail({ ...inner, path: [...issue.path, ...inner.path] })).join("; ");
    }
  }
  const facts = [...(isMissing(issue) ? ["missing"] : []), ...expectation(issue)];
  return refusalDetail(issue.path.join(".") || "<root>", issue.code, facts);
}
