import type { z } from "zod";
import type { TargetAdapter } from "../target/adapter.js";
import { compileBrain } from "./compile.js";
import { LibraryOfferVerdict, type LibraryOfferView, offerLibraries } from "./offer-libraries.js";
import { proposeEdit, proposeEditBatch } from "./propose-edit.js";
import { readCatalog } from "./read-catalog.js";
import { readLibraries } from "./read-libraries.js";
import { readProject } from "./read-project.js";
import { simulate } from "./simulate.js";
import { suggestTiles } from "./suggest-tiles.js";
import type { ToolName } from "./tool-schemas.js";
import { toolInputSchemas } from "./tool-schemas.js";
import type { AuthoringWorkspace } from "./workspace.js";

/** Why the bridge could not serve a call at all. */
export const ToolCallErrorCode = {
  /** The call named something other than one of the bridge tools. */
  UnknownTool: "unknown_tool",
  /** The input did not match the named tool's schema. */
  InvalidInput: "invalid_input",
  /** The client could not run the call, so nothing of it reached a tool. */
  ServingFailed: "serving_failed",
} as const;

/** Why the bridge could not serve a call at all. */
export type ToolCallErrorCode = (typeof ToolCallErrorCode)[keyof typeof ToolCallErrorCode];

/** Payload returned for a call the bridge could not serve. */
export interface ToolCallError {
  readonly error: ToolCallErrorCode;
  /** The tool name that is unknown, a description of the schema failure, or why the call could not run. */
  readonly detail: string;
}

/** One call's outcome: the tool's payload, or the reason it was not served. */
export interface ToolCallOutcome {
  /** JSON-serializable payload, or a {@link ToolCallError} when `isError` is set. */
  readonly payload: unknown;
  /** `true` when the call was not served at all. */
  readonly isError?: boolean;
}

/** True when `name` is one of the bridge tools. */
export function isToolName(name: string): name is ToolName {
  return Object.hasOwn(toolInputSchemas, name);
}

/**
 * One schema failure as the `detail` of a {@link ToolCallError} reports it:
 * the path that failed and the issue's code, followed by the bound it ran into
 * when the issue names one, so a call refused for being too large reads back
 * the size it may take.
 */
function issueDetail(issue: z.core.$ZodIssue): string {
  const at = issue.path.join(".") || "<root>";
  if (issue.code === "too_big") return `${at}: ${issue.code} (maximum ${String(issue.maximum)})`;
  if (issue.code === "too_small") return `${at}: ${issue.code} (minimum ${String(issue.minimum)})`;
  return `${at}: ${issue.code}`;
}

/** The outcome of a call that reached no tool. */
function unserved(error: ToolCallErrorCode, detail: string): ToolCallOutcome {
  const payload: ToolCallError = { error, detail };
  return { payload, isError: true };
}

/** Run one validated call that needs nothing beside the workspace. */
async function runTool(
  workspace: AuthoringWorkspace,
  name: Exclude<ToolName, "simulate">,
  input: unknown
): Promise<unknown> {
  switch (name) {
    case "compile":
      return compileBrain(workspace);
    case "offer_libraries":
      return offerLibraries(workspace, toolInputSchemas.offer_libraries.parse(input));
    case "propose_edit": {
      const edit = toolInputSchemas.propose_edit.parse(input);
      return edit.op === "batch" ? await proposeEditBatch(workspace, edit) : proposeEdit(workspace, edit);
    }
    case "read_catalog":
      return readCatalog(workspace, toolInputSchemas.read_catalog.parse(input));
    case "read_libraries":
      return readLibraries(workspace, toolInputSchemas.read_libraries.parse(input));
    case "read_project":
      return readProject(workspace);
    case "suggest_tiles":
      return suggestTiles(workspace, toolInputSchemas.suggest_tiles.parse(input));
  }
}

/**
 * Execute one tool call by name against `workspace`, validating `input` against
 * the named tool's schema first. An unknown name, an input the schema refuses,
 * or a `simulate` call without an adapter comes back as an error outcome; a
 * tool that refuses the request itself reports through its own payload.
 *
 * @param adapter The target a `simulate` call rehearses in. No other tool uses
 *   it.
 */
export async function executeToolCall(
  workspace: AuthoringWorkspace,
  name: string,
  input: unknown,
  adapter?: TargetAdapter
): Promise<ToolCallOutcome> {
  if (!isToolName(name)) {
    return unserved(ToolCallErrorCode.UnknownTool, name);
  }
  const parsed = toolInputSchemas[name].safeParse(input);
  if (!parsed.success) {
    return unserved(ToolCallErrorCode.InvalidInput, parsed.error.issues.map(issueDetail).join("; "));
  }
  if (name === "simulate") {
    if (!adapter) return unserved(ToolCallErrorCode.ServingFailed, "no target to rehearse in was given");
    return { payload: await simulate(workspace, adapter, toolInputSchemas.simulate.parse(input)) };
  }
  const payload = await runTool(workspace, name, input);
  return isEmptyHandedOffer(name, payload) ? { payload, isError: true } : { payload };
}

/**
 * Whether an `offer_libraries` answer presented nothing: every verdict unknown.
 * Such an answer keeps its structured payload but rides back error-flagged, so
 * the loop's churn guard sees a repeated identical empty-handed offer.
 */
function isEmptyHandedOffer(name: ToolName, payload: unknown): boolean {
  if (name !== "offer_libraries") return false;
  const offers = (payload as LibraryOfferView).offers;
  return offers.every((offer) => offer.verdict === LibraryOfferVerdict.Unknown);
}
