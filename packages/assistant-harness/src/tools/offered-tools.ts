import type { ToolDefinition, ToolName } from "@wendoo/assistant-bridge";
import { toolDefinitions } from "@wendoo/assistant-bridge";
import type { TurnActivity } from "../conversation/turn-events.js";

/** Every tool the model is offered, with the activity a call of it shows as. */
const activities: Readonly<Record<Exclude<ToolName, "simulate">, TurnActivity>> = {
  compile: "checking",
  offer_libraries: "reading",
  propose_edit: "editing",
  read_catalog: "reading",
  read_libraries: "reading",
  read_project: "reading",
  suggest_tiles: "reading",
};

/** The bridge tools the model is offered, in the bridge's own order. */
export const offeredTools: readonly ToolDefinition[] = toolDefinitions.filter((tool) => isOffered(tool.name));

/** Whether `name` is a tool the model is offered. */
export function isOffered(name: string): name is keyof typeof activities {
  return Object.hasOwn(activities, name);
}

/** The activity a call of `name` shows as; `thinking` for a name the model was not offered. */
export function activityOf(name: string): TurnActivity {
  return isOffered(name) ? activities[name] : "thinking";
}
