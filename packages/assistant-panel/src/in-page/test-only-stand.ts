/**
 * Stands the whole in-page assistant for a spec: the real machine, channel and
 * harness over a real brain of the bridge's fake target, with a provider whose
 * model calls are written out. Nothing here reaches a network.
 *
 * The fake target senses a signal and acts by emitting. The brain opens with
 * one page holding one empty rule.
 */

import type { AuthoringWorkspace } from "@wendoo/assistant-bridge";
import { createAuthoringWorkspace, readProject } from "@wendoo/assistant-bridge";
import { assistantToolManifest } from "@wendoo/assistant-bridge/relay";
import { createTargetAdapter, FakeActionKeys, ruleIdAt } from "@wendoo/assistant-bridge/testing";
import type { ModelTransport, ToolCall } from "@wendoo/assistant-harness";
import type { ScriptedCall } from "@wendoo/assistant-harness/testing";
import { ScriptedTransport } from "@wendoo/assistant-harness/testing";
import type { ModelProvider, ProviderConnection } from "@wendoo/assistant-providers";
import type { ConversationAssistantEntry } from "@wendoo/assistant-relay";
import { __test__clientBuild } from "@wendoo/core/__test__";
import type { PersonActivity } from "../app/person-activity";
import { createPersonActivity } from "../app/person-activity";
import { recordFor } from "../conversation/store";
import type { AssistantMachineState } from "../session/machine";
import { AssistantMachine, AssistantStatus } from "../session/machine";
import type { InPageAssistant } from "./in-page-assistant";
import { createInPageAssistant } from "./in-page-assistant";
import type { KeyStorage, StoredKey } from "./provider-access";

export const signalTile = `tile.sensor->${FakeActionKeys.Signal}`;

/** A key the written provider takes the form of. */
export const goodKey = "written-key-1";

/** A provider whose model calls are played from scripts. */
export interface WrittenProvider extends ModelProvider {
  /** What each transport plays, in the order they are made. A script stands here before the turn that makes its transport. */
  readonly scripts: (readonly ScriptedCall[])[];
  /** The transports made, in order, with the connection each was made for. */
  readonly made: { readonly connection: ProviderConnection; readonly transport: ScriptedTransport }[];
}

/** Build a {@link WrittenProvider}. `check` accepts every key unless one is given. */
export function writtenProvider(check: ModelProvider["check"] = () => Promise.resolve()): WrittenProvider {
  const scripts: WrittenProvider["scripts"] = [];
  const made: WrittenProvider["made"] = [];
  return {
    id: "written",
    displayName: "Written",
    guide: {
      body: { en: "Ask for a key." },
      links: [
        { purpose: "billing", url: "https://written.test/billing" },
        { purpose: "revoke", url: "https://written.test/keys" },
      ],
    },
    access: { kind: "key", looksValid: (key) => key.startsWith("written-key-") },
    check,
    createTransport: (connection): ModelTransport => {
      const transport = new ScriptedTransport(scripts[made.length] ?? []);
      made.push({ connection, transport });
      return transport;
    },
    scripts,
    made,
  };
}

/** Storage over a map, holding `stored` for the written provider to begin with. */
export function mapStorage(stored?: StoredKey): KeyStorage & { readonly held: Map<string, StoredKey> } {
  const held = new Map<string, StoredKey>(stored ? [["written", stored]] : []);
  return {
    held,
    load: (id) => held.get(id),
    save: (id, key) => void held.set(id, key),
    clear: (id) => void held.delete(id),
  };
}

export interface InPageStand {
  readonly machine: AssistantMachine;
  readonly assistant: InPageAssistant;
  readonly activity: PersonActivity;
  readonly brainId: string;
  readonly ruleId: string;
  /** Take the brain away, as an editor closing does. */
  closeEditor(): void;
  /** The WHEN tiles of the brain's first rule. */
  whenTiles(): string[];
  /** The turns recorded so far. */
  turns(): ConversationAssistantEntry[];
  /** Resolves once the machine's state is one `predicate` accepts. */
  until(predicate: (state: AssistantMachineState) => boolean): Promise<void>;
  /** Send `text` and wait for its turn, and any waiting behind it, to end. */
  ask(text: string): Promise<void>;
}

/** Stand an assistant whose provider is loaded and whose key, unless `storage` holds none, is ready. */
export async function inPageStand(
  provider: ModelProvider,
  storage: KeyStorage = mapStorage({ key: goodKey, remembered: true })
): Promise<InPageStand> {
  const adapter = createTargetAdapter();
  const made: AuthoringWorkspace = createAuthoringWorkspace(adapter, "signaller");
  const brainId = made.brainDef.id();
  let isOpen = true;
  const workspace = (): AuthoringWorkspace => {
    if (!isOpen) throw new Error("no editor is open");
    return made;
  };
  const activity = createPersonActivity();
  const assistant = createInPageAssistant({
    loadProvider: () => Promise.resolve(provider),
    keyStorage: storage,
    manifest: adapter.manifest(),
    workspace,
    activity,
  });
  const loaded = new Promise<void>((resolve) => {
    const stop = assistant.access.subscribe(() => {
      stop();
      resolve();
    });
  });
  assistant.access.open();
  await loaded;

  const machine = new AssistantMachine({
    connect: assistant.connect,
    manifest: assistantToolManifest(adapter),
    clientBuild: __test__clientBuild,
    workspace,
    activity,
  });
  const until: InPageStand["until"] = (predicate) =>
    new Promise((resolve) => {
      const look = (): boolean => {
        if (!predicate(machine.getState())) return false;
        resolve();
        return true;
      };
      if (look()) return;
      const stop = machine.subscribe(() => {
        if (look()) stop();
      });
    });
  machine.setActiveBrain(brainId);
  machine.openSession(brainId);
  await until((state) => state.status === AssistantStatus.Ready);

  return {
    machine,
    assistant,
    activity,
    brainId,
    ruleId: ruleIdAt(made.brainDef, "0/0"),
    closeEditor: () => {
      isOpen = false;
    },
    whenTiles: () => readProject(made).pages[0]!.rules[0]!.when.map((tile) => tile.tileId),
    turns: () => recordFor(machine.getState().store, brainId).entries.filter((entry) => entry.kind === "assistant"),
    until,
    ask: async (text) => {
      machine.send(text);
      await until((state) => state.status === AssistantStatus.Ready);
    },
  };
}

/** A proposal placing `tileIds` on the WHEN side of the rule `ruleId` names. */
export function placing(ruleId: string, ...tileIds: string[]): ToolCall {
  return { id: "place", name: "propose_edit", input: { op: "placeTiles", ruleId, side: "when", tileIds } };
}
