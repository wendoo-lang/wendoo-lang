/**
 * What the panel stands in each state of a conversation: which controls there
 * are, whether they can be used, and what of a turn is drawn. The states come
 * from real turns over a real brain, and are read from server markup.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ProviderError, ProviderErrorCode } from "@wendoo/assistant-harness";
import type { ScriptedCall } from "@wendoo/assistant-harness/testing";
import { BrainCommandHistory } from "@wendoo/core/brain/model";
import { renderToStaticMarkup } from "react-dom/server";
import type { AssistantStand } from "../assistant/test-only-stand";
import {
  assistantStand,
  keyAccess,
  mapDevice,
  placing,
  serverAccess,
  shelvedLibrary,
  signalTile,
  signInElsewhere,
  writtenProvider,
  writtenServer,
  writtenSignIn,
} from "../assistant/test-only-stand";
import { brainPlacesOf } from "../conversation/brain-places";
import { ProviderList } from "../setup/ProviderList";
import type { AssistantPanelProps } from "./AssistantPanel";
import { AssistantPanel } from "./AssistantPanel";

const silent: ScriptedCall = { hangs: true };

async function playing(script: (stand: AssistantStand) => readonly ScriptedCall[]): Promise<AssistantStand> {
  const provider = writtenProvider();
  const stand = assistantStand(provider);
  provider.scripts.push(script(stand));
  return stand;
}

/** The panel over the stand's first brain, as its editor holds it. */
function draw({ assistant, brainId, workspace }: AssistantStand, more: Partial<AssistantPanelProps> = {}): string {
  const edited = {
    brainDef: workspace.brainDef,
    history: new BrainCommandHistory(),
    reveal: () => {},
    takeKeyboard: () => false,
  };
  const workspaces = {
    workspaceFor: () => workspace,
    setEditedBrain: () => {},
    notePersonInteraction: () => {},
    libraryOffers: undefined,
  };
  return renderToStaticMarkup(
    <AssistantPanel
      assistant={assistant}
      brainId={brainId}
      name="Signaller"
      renderGuide={(markdown) => <p data-guide>{markdown}</p>}
      brainPlaces={brainPlacesOf(edited, workspaces)}
      libraryOffers={{ entryFor: () => shelvedLibrary, install: () => Promise.resolve(true) }}
      {...more}
    />
  );
}

/** The opening tag marked `mark`, or `undefined` where the panel stands none. */
function tagOf(markup: string, mark: string): string | undefined {
  return new RegExp(`<[a-z]+[^>]*\\b${mark}(?=[ =>])[^>]*>`).exec(markup)?.[0];
}

/** Whether the control marked `mark` stands, and can be used. */
function isUsable(markup: string, mark: string): boolean {
  const tag = tagOf(markup, mark);
  return tag !== undefined && !/\sdisabled(=|>|\s)/.test(tag);
}

describe("a conversation with nothing in it", () => {
  test("has nothing to clear, to copy or to send", async () => {
    const markup = draw(await playing(() => []));

    assert.ok(tagOf(markup, "data-assistant-resting"));
    for (const control of ["data-assistant-start-over", "data-assistant-export", "data-assistant-send"])
      assert.equal(isUsable(markup, control), false, control);
    assert.ok(isUsable(markup, "data-assistant-switcher"));
  });
});

describe("the way to a provider", () => {
  test("stands in place of the conversation while none is in use, and the conversation once one is", async () => {
    const provider = writtenProvider();
    const stand = assistantStand([provider, writtenServer()], mapDevice().tab({ box: serverAccess() }));
    const { providers } = stand.assistant;
    const standing = (): boolean[] => {
      const markup = draw(stand);
      return [tagOf(markup, "data-assistant-choose-provider"), tagOf(markup, "data-assistant-switcher")].map(Boolean);
    };

    assert.deepEqual(standing(), [false, true]);
    providers.remove("box");
    assert.deepEqual(standing(), [true, false]);
  });

  test("lists each provider in the one group it belongs to, asking none of them anything", async () => {
    let asked = 0;
    const box = writtenServer(() => {
      asked++;
      return Promise.resolve([]);
    });
    const written = writtenProvider();
    const { providers } = assistantStand(
      [written, box],
      mapDevice().tab({ written: keyAccess(), box: serverAccess() })
    ).assistant;
    /** The ids of the providers in each group that stands, in order. */
    const groups = (): readonly (readonly [string, readonly string[]])[] => {
      const markup = renderToStaticMarkup(
        <ProviderList state={providers.getState()} onUse={() => {}} onOpen={() => {}} />
      );
      return markup
        .split('data-assistant-providers="')
        .slice(1)
        .map((group) => [
          group.slice(0, group.indexOf('"')),
          [...group.matchAll(/data-assistant-provider="([^"]+)"/g)].map(([, id]) => id!),
        ]);
    };

    assert.deepEqual(groups(), [["ready", ["written", "box"]]]);
    providers.noteUse("box", providers.standing("box").access!, ProviderErrorCode.Unreachable);
    assert.deepEqual(groups(), [
      ["ready", ["written"]],
      ["attention", ["box"]],
    ]);
    providers.remove("box");
    providers.remove("written");
    assert.deepEqual(groups(), [["add", ["written", "box"]]]);
    assert.deepEqual([asked, written.checked.length, box.checked.length], [0, 0, 0]);
  });
});

describe("a folded panel", () => {
  const appControl = <button type="button" data-app-control />;
  /** Whether what is marked `mark` stands in sight; `undefined` where it does not stand at all. */
  const isInSight = (markup: string, mark: string): boolean | undefined => {
    const tag = tagOf(markup, mark);
    return tag === undefined ? undefined : !/\shidden=""/.test(tag);
  };

  test("has its box alone in sight, the rest mounted behind it", async () => {
    const stand = await playing(() => [{ text: ["It waits."] }]);
    await stand.ask("what does it do?");
    const [open, folded] = [draw(stand), draw(stand, { isFolded: true })];
    const parts = ["data-put-away", "data-assistant-turns", "data-assistant-intent", "data-assistant-send"];

    assert.deepEqual(
      parts.map((mark) => isInSight(open, mark)),
      [true, true, true, true]
    );
    assert.deepEqual(
      parts.map((mark) => isInSight(folded, mark)),
      [false, false, true, true]
    );
  });

  test("has the app's control once: in the box before its button, and otherwise at the end of the header", async () => {
    const stand = await playing(() => []);
    /** The marks of the panel around the control, in the order they stand. */
    const order = (markup: string): string[] =>
      [...markup.matchAll(/data-(app-control|assistant-(?:export|turns|intent|send))(?=[ =>])/g)].map(
        ([, mark]) => mark!
      );

    assert.deepEqual(order(draw(stand, { appControl })), [
      "assistant-export",
      "app-control",
      "assistant-turns",
      "assistant-intent",
      "assistant-send",
    ]);
    assert.deepEqual(order(draw(stand, { appControl, isFolded: true })), [
      "assistant-export",
      "assistant-turns",
      "assistant-intent",
      "app-control",
      "assistant-send",
    ]);
    assert.equal(tagOf(draw(stand), "data-app-control"), undefined);
  });

  test("has one button to a provider in place of the box while none is in use, and no control of the app's", () => {
    const stand = assistantStand(writtenProvider(), mapDevice().tab());
    const [open, folded] = [draw(stand, { appControl }), draw(stand, { appControl, isFolded: true })];

    for (const markup of [open, folded]) assert.ok(isUsable(markup, "data-assistant-choose-provider"));
    assert.ok(tagOf(open, "data-app-control"));
    assert.equal(tagOf(folded, "data-app-control"), undefined);
    assert.equal(folded.slice(0, folded.indexOf('class="hidden"')).match(/<button/g)?.length, 1);
  });
});

test("a plain panel leaves the name out of its header", async () => {
  const stand = await playing(() => []);
  assert.ok(tagOf(draw(stand), "data-assistant-entity"));
  assert.equal(tagOf(draw(stand, { isPlain: true }), "data-assistant-entity"), undefined);
});

describe("a provider reached with a sign-in", () => {
  /** An assistant on the sign-in, signed out, with nothing else ready. */
  function onSignIn() {
    const hub = writtenSignIn();
    const stand = assistantStand([hub, writtenProvider()], mapDevice("hub").tab());
    return { hub, stand, providers: stand.assistant.providers };
  }

  test("has a held request stand with the way to sign in, to take it back and to another provider", () => {
    const { hub, providers, stand } = onSignIn();
    stand.say("wait for the signal");
    const standing = (): readonly (string | boolean | undefined)[] => {
      const markup = draw(stand);
      return [
        /data-assistant-held="([^"]*)"/.exec(markup)?.[1],
        ...["data-assistant-sign-in-begin", "data-assistant-sign-in-cancel", "data-assistant-held-choose"].map((mark) =>
          isUsable(markup, mark)
        ),
      ];
    };

    assert.deepEqual(standing(), ["", true, true, true]);
    const markup = draw(stand);
    assert.ok(isUsable(markup, "data-assistant-pending"));
    assert.equal(isUsable(markup, "data-assistant-send-now"), false, "there is no turn to go ahead of");
    assert.equal(tagOf(markup, "data-assistant-activity"), undefined, "no turn has begun");
    void providers.signIn("hub");
    assert.deepEqual(standing(), ["waiting", true, true, false]);
    hub.identity.leaveWindow();
    assert.deepEqual(standing(), ["left", true, true, true]);
  });

  test("is listed by how the sign-in stands", async () => {
    const { hub, providers } = onSignIn();
    const group = (): string | undefined => {
      const markup = renderToStaticMarkup(
        <ProviderList state={providers.getState()} onUse={() => {}} onOpen={() => {}} />
      );
      const before = markup.slice(0, markup.indexOf('data-assistant-provider="hub"'));
      return /.*data-assistant-providers="([^"]+)"/.exec(before)?.[1];
    };

    assert.equal(group(), "add");
    await signInElsewhere(hub);
    assert.equal(group(), "ready");
    hub.identity.expire();
    assert.equal(group(), "attention");
  });
});

describe("a turn at work", () => {
  test("stands its request, what it is at and Stop, and tells nothing of the edits that landed", async () => {
    const stand = await playing(({ ruleId }) => [{ toolCalls: [placing(ruleId, signalTile)] }, silent]);
    stand.say("wait for the signal");
    await stand.until(() => stand.turns()[0]!.landed.length === 1 && stand.turns()[0]!.activity === "thinking");
    stand.say("then ring");

    const markup = draw(stand);

    assert.ok(markup.includes("wait for the signal"));
    assert.match(tagOf(markup, "data-assistant-activity")!, /="thinking"/);
    assert.ok(isUsable(markup, "data-assistant-stop"));
    assert.equal(tagOf(markup, "data-assistant-send"), undefined);
    assert.equal(tagOf(markup, "data-assistant-changes"), undefined);
    assert.ok(isUsable(markup, "data-assistant-pending"));
    assert.ok(isUsable(markup, "data-assistant-start-over"));
    stand.assistant.stopAll();
    await stand.rests();
  });
});

describe("a finished turn", () => {
  test("stands its message, then the change list folded, then the libraries it offered", async () => {
    const offer = { id: "offer", name: "offer_libraries", input: { coordinates: [shelvedLibrary.coordinate] } };
    const stand = await playing(({ ruleId }) => [
      { toolCalls: [placing(ruleId, signalTile), offer] },
      { text: ["It waits."] },
    ]);
    await stand.ask("wait for the signal");

    const markup = draw(stand);

    const marks = ["data-assistant-message", "data-assistant-changes", "data-assistant-library="];
    const at = marks.map((mark) => markup.indexOf(mark));
    assert.ok(at[0]! > 0 && at[0]! < at[1]! && at[1]! < at[2]!, String(at));
    assert.doesNotMatch(tagOf(markup, "data-assistant-changes")!, /\sopen/);
    assert.equal(tagOf(markup, "data-assistant-activity"), undefined);
    assert.ok(isUsable(markup, "data-assistant-export"));
    assert.match(tagOf(markup, "data-assistant-export")!, /="ready"/);
  });

  test("that changed nothing stands no list", async () => {
    const stand = await playing(() => [{ text: ["It does nothing yet."] }]);
    await stand.ask("what does it do?");

    assert.equal(tagOf(draw(stand), "data-assistant-changes"), undefined);
  });

  test("lets a rule it changed be shown from its words and its row for as long as the rule stands", async () => {
    const stand = await playing(({ ruleId }) => [
      { toolCalls: [placing(ruleId, signalTile)] },
      { text: [`It waits [for the signal](rule:${ruleId}).`] },
    ]);
    await stand.ask("wait for the signal");
    const tappable = (): boolean[] => {
      const markup = draw(stand);
      assert.ok(tagOf(markup, "data-assistant-changed-rule"), "the row stands either way");
      return [
        tagOf(markup, "data-assistant-reference") !== undefined,
        /data-assistant-changed-rule[^>]*><button/.test(markup),
      ];
    };

    assert.deepEqual(tappable(), [true, true]);
    stand.workspace.brainDef.pages().get(0)!.children().clear();
    assert.deepEqual(tappable(), [false, false]);
  });
});

describe("a turn that failed", () => {
  const failing = { fails: new ProviderError(ProviderErrorCode.OutOfCredit, { detail: "vendor words" }) };

  test("says why with a way out, and has its request in the box in place of an offer to ask again", async () => {
    const stand = await playing(() => [failing]);
    await stand.ask("wait for the signal");

    const markup = draw(stand);

    assert.match(tagOf(markup, "data-assistant-ending")!, /="out-of-credit"/);
    assert.match(tagOf(markup, "data-assistant-remedy")!, /href="https:\/\/written\.test\/billing"/);
    assert.match(markup, /<textarea[^>]*>wait for the signal<\/textarea>/);
    assert.equal(tagOf(markup, "data-assistant-ask-again"), undefined);
    assert.equal(markup.includes("vendor words"), false);
  });

  test("offers to ask again where the box holds something else", async () => {
    const stand = await playing(() => [failing]);
    stand.say("wait for the signal");
    stand.conversation().setDraft("something else");
    await stand.rests();

    const markup = draw(stand);

    assert.match(markup, /<textarea[^>]*>something else<\/textarea>/);
    assert.ok(isUsable(markup, "data-assistant-ask-again"));
  });
});
