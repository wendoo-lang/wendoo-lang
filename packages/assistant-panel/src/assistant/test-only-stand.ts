/**
 * Stands a whole assistant for a spec: the real conversation and harness over a
 * real brain of the bridge's fake target, with a provider whose model calls are
 * written out. Nothing here reaches a network.
 *
 * The fake target senses a signal and acts by emitting. The brain opens with
 * one page holding one empty rule.
 */

import type { AuthoringWorkspace, LibraryShelfEntry } from "@wendoo/assistant-bridge";
import { createAuthoringWorkspace, readProject } from "@wendoo/assistant-bridge";
import { createTargetAdapter, FakeActionKeys, FakeTileIds, ruleIdAt } from "@wendoo/assistant-bridge/testing";
import type { ModelTransport, ToolCall } from "@wendoo/assistant-harness";
import type { ScriptedCall } from "@wendoo/assistant-harness/testing";
import { ScriptedTransport } from "@wendoo/assistant-harness/testing";
import type { ModelProvider, ProviderConnection } from "@wendoo/assistant-providers";
import type { TelemetryProps } from "@wendoo/core/telemetry";
import type { PersonActivity } from "../app/person-activity";
import { createPersonActivity } from "../app/person-activity";
import type { KeyNews, KeyStorage, StoredKey } from "../setup/provider-access";
import type { Assistant } from "./assistant";
import { createAssistant } from "./assistant";
import type { AssistantTurn, BrainConversation } from "./brain-conversation";

export const signalTile = `tile.sensor->${FakeActionKeys.Signal}`;
export const emitTile = `tile.actuator->${FakeActionKeys.Emit}`;
export const loudlyTile = `tile.modifier->${FakeTileIds.Loudly}`;

/** A library the shelf of every stand holds, not yet in the project. */
export const shelvedLibrary: LibraryShelfEntry = {
  coordinate: "example-org/lib-position",
  name: "Position",
  version: "1.0.0",
  installed: false,
};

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

/** Storage over maps, as one tab of a device has it. */
export interface MapStorage extends KeyStorage {
  /** The key the tab reads for the written provider. */
  held(): StoredKey | undefined;
}

/**
 * A device whose tabs share its remembered keys, while each keeps any other for
 * itself. A tab hears of another's change before the change returns. `stored` is
 * kept for the written provider as the tab opens, without the others hearing.
 */
export function mapDevice(): { tab(stored?: StoredKey): MapStorage } {
  const remembered = new Map<string, StoredKey>();
  const tabs: { readonly own: Map<string, StoredKey>; readonly listeners: Set<(news: KeyNews) => void> }[] = [];
  return {
    tab: (stored) => {
      const tab = { own: new Map<string, StoredKey>(), listeners: new Set<(news: KeyNews) => void>() };
      tabs.push(tab);
      const load = (id: string): StoredKey | undefined => tab.own.get(id) ?? remembered.get(id);
      const keep = (id: string, key: StoredKey): void => {
        (key.remembered ? remembered : tab.own).set(id, key);
      };
      const forget = (id: string): void => {
        tab.own.delete(id);
        remembered.delete(id);
      };
      const tell = (news: KeyNews): void => {
        for (const other of tabs.filter((each) => each !== tab)) {
          if (news.change === "cleared") other.own.delete(news.providerId);
          for (const listener of other.listeners) listener(news);
        }
      };
      if (stored) keep("written", stored);
      return {
        held: () => load("written"),
        load,
        save: (providerId, key) => {
          forget(providerId);
          keep(providerId, key);
          tell({ providerId, change: "saved" });
        },
        clear: (providerId) => {
          forget(providerId);
          tell({ providerId, change: "cleared" });
        },
        subscribe: (listener) => {
          tab.listeners.add(listener);
          return () => {
            tab.listeners.delete(listener);
          };
        },
      };
    },
  };
}

/** Storage of a device's one tab, holding `stored` for the written provider to begin with. */
export function mapStorage(stored?: StoredKey): MapStorage {
  return mapDevice().tab(stored);
}

/** One brain an editor holds, and the assistant's conversation about it. */
export interface BrainStand {
  readonly brainId: string;
  /** The empty rule the brain opens with. */
  readonly ruleId: string;
  readonly workspace: AuthoringWorkspace;
  /** The conversation standing now. */
  conversation(): BrainConversation;
  turns(): readonly AssistantTurn[];
  /** The WHEN tiles of the brain's first rule. */
  whenTiles(): string[];
  /** Type `text` and send it, waiting for nothing. */
  say(text: string): void;
  /** Send `text` and wait for its turn, and any waiting behind it, to end. */
  ask(text: string): Promise<void>;
  /** Resolves once no turn runs and none waits. */
  rests(): Promise<void>;
}

/** An assistant, and the brains its editor may hold. */
export interface AssistantStand extends BrainStand {
  readonly assistant: Assistant;
  readonly activity: PersonActivity;
  /** Every usage event reported so far. */
  readonly events: { readonly event: string; readonly props: TelemetryProps | undefined }[];
  /** A second brain of the same target. */
  readonly other: BrainStand;
  /** Take the brains away, as an editor closing does. */
  closeEditor(): void;
  /** Resolves once `holds` answers `true`, asked again after everything the assistant does. */
  until(holds: () => boolean): Promise<void>;
}

/** Stand an assistant whose provider is loaded and whose key, unless `storage` holds none, is ready. */
export async function assistantStand(
  provider: ModelProvider,
  storage: KeyStorage = mapStorage({ key: goodKey, remembered: true })
): Promise<AssistantStand> {
  const adapter = createTargetAdapter();
  const workspaces = ["signaller", "other"].map(
    (name): AuthoringWorkspace => ({ ...createAuthoringWorkspace(adapter, name), libraryShelf: () => [shelvedLibrary] })
  );
  let isOpen = true;
  const activity = createPersonActivity();
  const events: AssistantStand["events"] = [];
  const assistant = createAssistant({
    loadProvider: () => Promise.resolve(provider),
    keyStorage: storage,
    manifest: adapter.manifest(),
    workspace: (brainId) => {
      const held = workspaces.find(({ brainDef }) => brainDef.id() === brainId);
      if (!isOpen || !held) throw new Error("no editor is open");
      return held;
    },
    activity,
    telemetry: { track: (event, props) => events.push({ event, props }) },
  });
  assistant.access.open();
  await new Promise<void>((resolve) => {
    assistant.access.subscribe(resolve);
  });

  const until: AssistantStand["until"] = async (holds) => {
    while (!holds()) await new Promise((resolve) => setTimeout(resolve, 0));
  };
  const standOn = (workspace: AuthoringWorkspace): BrainStand => {
    const brainId = workspace.brainDef.id();
    const conversation = (): BrainConversation => assistant.conversation(brainId);
    const turns = (): readonly AssistantTurn[] => conversation().getState().turns;
    const say = (text: string): void => {
      conversation().setDraft(text);
      conversation().send();
    };
    const rests = (): Promise<void> =>
      until(() => conversation().getState().waiting.length === 0 && turns().every((turn) => turn.ending !== undefined));
    return {
      brainId,
      ruleId: ruleIdAt(workspace.brainDef, "0/0"),
      workspace,
      conversation,
      turns,
      whenTiles: () => readProject(workspace).pages[0]!.rules[0]!.when.map((tile) => tile.tileId),
      say,
      ask: (text) => {
        say(text);
        return rests();
      },
      rests,
    };
  };
  return {
    ...standOn(workspaces[0]!),
    other: standOn(workspaces[1]!),
    assistant,
    activity,
    events,
    closeEditor: () => {
      isOpen = false;
    },
    until,
  };
}

/** A proposal placing `tileIds` on the WHEN side of the rule `ruleId` names. */
export function placing(ruleId: string, ...tileIds: string[]): ToolCall {
  return { id: "place", name: "propose_edit", input: { op: "placeTiles", ruleId, side: "when", tileIds } };
}
