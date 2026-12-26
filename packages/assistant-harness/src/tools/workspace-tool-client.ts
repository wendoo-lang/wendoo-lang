import type { AuthoringWorkspace } from "@wendoo/assistant-bridge";
import { executeToolCall, readCatalog, readProject } from "@wendoo/assistant-bridge";
import type { ToolClient } from "./tool-client.js";

/**
 * A {@link ToolClient} that runs the bridge's tools in this process.
 *
 * @param workspace Gives the workspace to run against. It is called for every
 *   read and every call, so it can hand out the working copy that stands at that
 *   moment; when it throws, the brain cannot be reached.
 */
export function createWorkspaceToolClient(workspace: () => AuthoringWorkspace): ToolClient {
  return {
    project: async () => readProject(workspace()),
    catalog: async () => readCatalog(workspace(), {}),
    call: async (call) => executeToolCall(workspace(), call.name, call.input),
  };
}
