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
import type { ModelProvider, ProviderConnection, ServerAccess } from "@wendoo/assistant-providers";
import { huggingFaceAccess } from "@wendoo/assistant-providers/hugging-face/access";
import type { TelemetryProps } from "@wendoo/core/telemetry";
import type { FakeIdentity } from "@wendoo/identity/testing";
import { createFakeIdentity } from "@wendoo/identity/testing";
import type { PersonActivity } from "../app/person-activity";
import { createPersonActivity } from "../app/person-activity";
import type { ProviderNews, ProviderStorage, StoredAccess } from "../setup/provider-storage";
import type { ListedProvider, ListedSession } from "../setup/providers";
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

/** A key every written provider takes the form of. */
export const goodKey = "written-key-1";

/** `key` as access an app keeps, remembered on the device unless said otherwise. */
export function keyAccess(key = goodKey, remembered = true): StoredAccess {
  return { connection: { kind: "key", key }, remembered };
}

/** The model `model` of a server of the person's, as access an app keeps on the device. */
export function serverAccess(model = "small"): StoredAccess {
  return { connection: { kind: "server", address: "http://box.test:1234", model }, remembered: true };
}

/** A provider whose model calls are played from scripts. */
export interface WrittenProvider extends ModelProvider {
  /** What each transport plays, in the order they are made. A script stands here before the turn that makes its transport. */
  readonly scripts: (readonly ScriptedCall[])[];
  /** The transports made, in order, with the connection each was made for. */
  readonly made: { readonly connection: ProviderConnection; readonly transport: ScriptedTransport }[];
  /** The connections checked, in order. */
  readonly checked: ProviderConnection[];
}

/** Build a {@link WrittenProvider}, reached with a key unless given another access. `check` accepts everything unless one is given. */
export function writtenProvider(
  check: ModelProvider["check"] = () => Promise.resolve(),
  {
    id = "written",
    access = { kind: "key", looksValid: (key) => key.startsWith("written-key-") },
    ...more
  }: Partial<Pick<ModelProvider, "id" | "access" | "silenceMs">> = {}
): WrittenProvider {
  const scripts: WrittenProvider["scripts"] = [];
  const made: WrittenProvider["made"] = [];
  const checked: WrittenProvider["checked"] = [];
  return {
    id,
    displayName: "Written",
    guide: {
      body: { en: "Ask for a key." },
      links: [
        { purpose: "billing", url: "https://written.test/billing" },
        { purpose: "revoke", url: "https://written.test/keys" },
      ],
    },
    access,
    ...more,
    check: (connection, signal) => {
      checked.push(connection);
      return check(connection, signal);
    },
    createTransport: (connection): ModelTransport => {
      const transport = new ScriptedTransport(scripts[made.length] ?? []);
      made.push({ connection, transport });
      return transport;
    },
    scripts,
    made,
    checked,
  };
}

/** A {@link WrittenProvider} of the id `box`, reached as a server of the person's own that has `models`. */
export function writtenServer(
  models: ServerAccess["models"] = () => Promise.resolve([{ id: "small", callsTools: true }]),
  check?: ModelProvider["check"]
): WrittenProvider {
  return writtenProvider(check, { id: "box", access: { kind: "server", suggestedAddresses: [], models } });
}

/** A {@link WrittenProvider} of the id `hub`, reached with the sign-in `identity`, which starts signed out. */
export interface WrittenSignIn extends WrittenProvider {
  readonly identity: FakeIdentity;
  readonly session: ListedSession;
}

export function writtenSignIn(): WrittenSignIn {
  const identity = createFakeIdentity();
  const access = huggingFaceAccess(identity);
  return {
    ...writtenProvider(undefined, { id: "hub", access }),
    identity,
    session: { access, signOut: identity.signOut },
  };
}

/** A sign-in begun outside the assistant, as from the app's profile chip. */
export function signInElsewhere({ identity }: WrittenSignIn, userId = "ada"): Promise<unknown> {
  identity.answerWith({ userId, name: userId });
  return identity.request(["inference-api"], new AbortController().signal);
}

/** `provider` as an app lists it. */
export function listing(provider: ModelProvider & { readonly session?: ListedSession }): ListedProvider {
  return {
    id: provider.id,
    displayName: provider.displayName,
    cost: "own-account",
    ...(provider.session ? { session: provider.session } : {}),
    load: () => Promise.resolve(provider),
  };
}

/** Storage over maps, as one tab of a device has it. */
export interface MapStorage extends ProviderStorage {
  /** The access the tab reads for the written provider. */
  held(): StoredAccess | undefined;
}

/**
 * A device whose tabs share the choice of a provider and the access it
 * remembers, while each keeps any other access for itself. A tab hears of
 * another's change before the change returns.
 */
export interface MapDevice {
  /** Open a tab. `stored` is kept as it opens, by provider id, without the others hearing. */
  tab(stored?: Readonly<Record<string, StoredAccess>>): MapStorage;
}

export function mapDevice(choice?: string | null): MapDevice {
  const remembered = new Map<string, StoredAccess>();
  let chosen = choice;
  const told = new Set<string>();
  const tabs: { readonly own: Map<string, StoredAccess>; readonly listeners: Set<(news: ProviderNews) => void> }[] = [];
  return {
    tab: (stored = {}) => {
      const tab = { own: new Map<string, StoredAccess>(), listeners: new Set<(news: ProviderNews) => void>() };
      tabs.push(tab);
      const load = (id: string): StoredAccess | undefined => tab.own.get(id) ?? remembered.get(id);
      const keep = (id: string, access: StoredAccess): void => {
        (access.remembered ? remembered : tab.own).set(id, access);
      };
      const forget = (id: string): void => {
        tab.own.delete(id);
        remembered.delete(id);
      };
      const tell = (news: ProviderNews): void => {
        for (const other of tabs.filter((each) => each !== tab)) {
          if (news.change === "cleared") other.own.delete(news.providerId);
          for (const listener of other.listeners) listener(news);
        }
      };
      for (const [id, access] of Object.entries(stored)) keep(id, access);
      return {
        held: () => load("written"),
        load,
        save: (providerId, access) => {
          forget(providerId);
          keep(providerId, access);
          tell({ providerId, change: "saved" });
        },
        clear: (providerId) => {
          forget(providerId);
          tell({ providerId, change: "cleared" });
        },
        loadChoice: () => chosen,
        saveChoice: (providerId) => {
          chosen = providerId;
          tell({ providerId, change: "chosen" });
        },
        clearChoice: (providerId) => {
          if (chosen === providerId) chosen = null;
          tell({ providerId, change: "stopped" });
        },
        wasSpendingTold: (providerId) => told.has(providerId),
        noteSpendingTold: (providerId) => told.add(providerId),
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

/** Storage of a device's one tab, holding `written` for the written provider to begin with. */
export function mapStorage(written?: StoredAccess): MapStorage {
  return mapDevice().tab(written ? { written } : {});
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

/** Stand an assistant over `providers`, one of which is ready to use unless `storage` holds access to none. */
export function assistantStand(
  providers: ModelProvider | readonly ModelProvider[],
  storage: ProviderStorage = mapStorage(keyAccess())
): AssistantStand {
  const adapter = createTargetAdapter();
  const workspaces = ["signaller", "other"].map(
    (name): AuthoringWorkspace => ({ ...createAuthoringWorkspace(adapter, name), libraryShelf: () => [shelvedLibrary] })
  );
  let isOpen = true;
  const activity = createPersonActivity();
  const events: AssistantStand["events"] = [];
  const assistant = createAssistant({
    providers: [providers].flat().map(listing),
    storage,
    manifest: adapter.manifest(),
    workspace: (brainId) => {
      const held = workspaces.find(({ brainDef }) => brainDef.id() === brainId);
      if (!isOpen || !held) throw new Error("no editor is open");
      return held;
    },
    activity,
    telemetry: { track: (event, props) => events.push({ event, props }) },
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
