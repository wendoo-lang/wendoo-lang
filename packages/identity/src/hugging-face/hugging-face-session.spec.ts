/**
 * A sign-in with Hugging Face over a written browser and a written hub: how it
 * is made, kept, renewed and ended, in one tab and in several of one device.
 * Every wait in here is for something the test itself lets happen. A page opened
 * while the device holds a sign-in starts with it, so a test that needs a tab
 * with a sign-in of its own opens that one first.
 */

import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";
import type { HuggingFaceSession } from "./hugging-face-session.js";
import { createHuggingFaceSession } from "./hugging-face-session.js";
import type { OpenedWindow, TestDevice, TestTab } from "./test-only-browser.js";
import { testDevice } from "./test-only-browser.js";
import type { HubPerson, TestHub } from "./test-only-hub.js";
import { testHub, tokenLastsSeconds } from "./test-only-hub.js";

const clientId = "made-up-client";
const storageKey = "app:hugging-face";
const ada: HubPerson = { sub: "id-ada", name: "Ada L", picture: "https://pictures.test/ada.png" };
const ben: HubPerson = { sub: "id-ben", name: "", preferred_username: "ben" };
const forever = new AbortController().signal;

let device: TestDevice;
let hub: TestHub;

beforeEach(() => {
  device = testDevice();
  hub = testHub(clientId);
});

/** A tab with the session its page created. */
interface Page {
  readonly tab: TestTab;
  readonly session: HuggingFaceSession;
}

/** Opens a page, in a new tab or in one that is loaded again. */
function openPage(entries?: Map<string, string>): Page {
  const tab = device.openTab(entries);
  const session = createHuggingFaceSession({
    clientId,
    redirectUri: "http://localhost/sign-in.html",
    scopes: ["openid", "profile", "inference-api"],
    storageKey,
    environment: { ...tab.environment, fetch: hub.fetch },
  });
  return { tab, session };
}

/** Leaves `page` and loads it again in the same tab. */
function reload({ tab }: Page): Page {
  return openPage(tab.entries);
}

function lastWindow({ tab }: Page): OpenedWindow {
  const opened = tab.windows.at(-1);
  assert.ok(opened, "a window was opened");
  return opened;
}

async function signIn(page: Page, person: HubPerson): Promise<void> {
  const result = page.session.signIn(forever);
  device.post(hub.approve(await lastWindow(page).arrival, person));
  assert.equal(await result, "signed-in");
}

async function openSignedIn(person: HubPerson, { stays }: { stays: boolean }): Promise<Page> {
  const page = openPage();
  page.session.staySignedIn.set(stays);
  await signIn(page, person);
  return page;
}

/** Lets time pass until every token the hub gave so far has to be renewed. */
function useUpTokens(): void {
  device.now += tokenLastsSeconds * 1000;
}

const userOf = ({ session }: Page): string | undefined => session.profile()?.userId;
const accessTokenOf = async ({ session }: Page): Promise<string | undefined> => (await session.token())?.accessToken;

/** Which stores hold a sign-in: the device's, and the tab's. */
const keptIn = ({ tab }: Page): boolean[] => [device.entries.has(storageKey), tab.entries.has(storageKey)];

describe("signing in", () => {
  test("opens the window inside the click, and gives the person and a token", async () => {
    const page = openPage();
    const result = page.session.signIn(forever);
    assert.equal(page.tab.windows.length, 1, "opened before anything was waited for");

    const address = await lastWindow(page).arrival;
    assert.equal(address.origin + address.pathname, "https://huggingface.co/oauth/authorize");
    assert.equal(address.searchParams.get("redirect_uri"), "http://localhost/sign-in.html");
    assert.equal(address.searchParams.get("scope"), "openid profile inference-api");
    device.post(hub.approve(address, ada));

    assert.equal(await result, "signed-in");
    assert.deepEqual(page.session.profile(), {
      providerId: "huggingface",
      userId: "id-ada",
      name: "Ada L",
      pictureUrl: "https://pictures.test/ada.png",
    });
    assert.equal(page.session.state(), "signed-in");
    assert.deepEqual(page.session.scopes(), ["openid", "profile", "inference-api"]);
    assert.ok(hub.knows(await accessTokenOf(page)));
  });

  test("names a person without a display name by their user name", async () => {
    const page = await openSignedIn(ben, { stays: false });
    assert.equal(page.session.profile()?.name, "ben");
  });

  test("fails where the browser blocks the window", async () => {
    const page = openPage();
    page.tab.blocksPopups = true;
    assert.equal(await page.session.signIn(forever), "failed");
  });

  for (const [error, expected] of [
    ["access_denied", "cancelled"],
    ["server_error", "failed"],
  ]) {
    test(`is ${expected} when the window comes back with ${error}`, async () => {
      const page = openPage();
      const result = page.session.signIn(forever);
      const state = (await lastWindow(page).arrival).searchParams.get("state") ?? "";
      device.post({ kind: "answer", state, error });
      assert.equal(await result, expected);
      assert.equal(page.session.state(), "signed-out");
    });
  }

  test("takes no answer but the one with the state it waits for", async () => {
    const page = openPage();
    const result = page.session.signIn(forever);
    const answer = hub.approve(await lastWindow(page).arrival, ada);
    device.post({ ...answer, state: "another" });
    device.post({ kind: "answer", state: "another", error: "access_denied" });
    assert.deepEqual(hub.tokenRequests, []);
    device.post(answer);
    assert.equal(await result, "signed-in");
  });

  test("fails, and keeps nothing, when the ID token carries another nonce", async () => {
    const page = openPage();
    const result = page.session.signIn(forever);
    device.post(hub.approve(await lastWindow(page).arrival, ada, { nonce: "another" }));
    assert.equal(await result, "failed");
    assert.equal(userOf(page), undefined);
    assert.deepEqual(hub.standing(), []);
  });

  test("fails when Hugging Face cannot be reached for the tokens", async () => {
    const page = openPage();
    hub.answerTokensWith("offline");
    const result = page.session.signIn(forever);
    device.post(hub.approve(await lastWindow(page).arrival, ada));
    assert.equal(await result, "failed");
  });

  test("asks for more scopes on top of those it was granted", async () => {
    const page = await openSignedIn(ada, { stays: false });
    const result = page.session.request(["manage-repos"], forever);
    device.post(hub.approve(await lastWindow(page).arrival, ada));
    assert.equal(await result, "signed-in");
    assert.deepEqual(page.session.scopes(), ["openid", "profile", "inference-api", "manage-repos"]);
  });
});

/**
 * Hugging Face passes a browser that is signed in there, and has approved the
 * app, straight through. `prompt=consent` asks it to show whose account it is.
 */
describe("a sign-in window", () => {
  const promptOf = async (page: Page): Promise<string | null> =>
    (await lastWindow(page).arrival).searchParams.get("prompt");

  test("asks for the approval at a first sign-in, and after a sign-out here or in another tab", async () => {
    const page = openPage();
    page.session.staySignedIn.set(true);
    await signIn(page, ada);
    assert.equal(await promptOf(page), "consent");
    const other = openPage();
    await page.session.signOut();
    for (const each of [page, other]) {
      void each.session.signIn(forever);
      assert.equal(await promptOf(each), "consent");
    }
  });

  test("asks for it in a new tab after the tab that was signed in is closed", async () => {
    await openSignedIn(ada, { stays: false });
    const later = openPage();
    void later.session.signIn(forever);
    assert.equal(await promptOf(later), "consent");
  });

  test("asks for it when it is opened for more scopes", async () => {
    const page = await openSignedIn(ada, { stays: false });
    void page.session.request(["manage-repos"], forever);
    assert.equal(await promptOf(page), "consent");
  });

  test("does not ask while the person of an expired sign-in is shown, and asks once they have signed out", async () => {
    const page = await openSignedIn(ada, { stays: false });
    useUpTokens();
    hub.endAll();
    await page.session.token();
    assert.equal(page.session.state(), "expired");
    void page.session.signIn(forever);
    assert.equal(await promptOf(page), null);
    void page.session.request(["manage-repos"], forever);
    assert.equal(await promptOf(page), null);

    await page.session.signOut();
    void page.session.signIn(forever);
    assert.equal(await promptOf(page), "consent");
  });

  test("goes by the sign-in the device holds, where another tab's sign-out has not been heard of yet", async () => {
    const page = await openSignedIn(ada, { stays: true });
    const other = openPage();
    useUpTokens();
    hub.endAll();
    await page.session.token();
    assert.equal(other.session.state(), "expired");
    await device.holdingBack(() => page.session.signOut());
    void other.session.signIn(forever);
    assert.equal(await promptOf(other), "consent");
  });
});

describe("an attempt that is over", () => {
  test("does not trade the code that comes after the wait was ended", async () => {
    const page = openPage();
    const wait = new AbortController();
    const result = page.session.signIn(wait.signal);
    const address = await lastWindow(page).arrival;
    wait.abort();
    assert.equal(await result, "cancelled");
    device.post(hub.approve(address, ada));
    assert.deepEqual(hub.tokenRequests, []);
    assert.equal(userOf(page), undefined);
  });

  test("sends no window to Hugging Face, and closes it, when it ends before the window has left", async () => {
    const page = openPage();
    const wait = new AbortController();
    const first = page.session.signIn(wait.signal);
    wait.abort();
    assert.equal(await first, "cancelled");
    await signIn(page, ada);
    assert.equal(page.tab.windows[0].address, undefined);
    assert.equal(page.tab.windows[0].isClosed, true);
  });

  /** Each way to end an attempt whose code is already being traded. */
  const endings: [string, (page: Page, wait: AbortController) => unknown][] = [
    ["the wait being ended", (_page, wait) => wait.abort()],
    ["a newer attempt", ({ session }) => void session.signIn(forever)],
    ["signing out", ({ session }) => session.signOut()],
  ];
  for (const [ending, end] of endings) {
    test(`gives back the tokens that arrive after ${ending}`, async () => {
      const page = openPage();
      const wait = new AbortController();
      const result = page.session.signIn(wait.signal);
      const unanswered = hub.leaveNextUnanswered();
      const answer = hub.approve(await lastWindow(page).arrival, ada);
      device.post(answer);
      await unanswered.reached;

      end(page, wait);
      assert.equal(await result, "cancelled", "without waiting for Hugging Face");
      assert.deepEqual(hub.standing(), ["id-ada"]);

      unanswered.answer();
      await untilNobodyStands();
      assert.equal(userOf(page), undefined);
      assert.deepEqual(keptIn(page), [false, false]);
    });
  }

  test("does not stop the newer attempt that replaced it", async () => {
    const page = openPage();
    const first = page.session.signIn(forever);
    const firstAddress = await lastWindow(page).arrival;
    const second = page.session.signIn(forever);
    assert.equal(await first, "cancelled");
    const secondAddress = await lastWindow(page).arrival;
    device.post(hub.approve(firstAddress, ben));
    device.post(hub.approve(secondAddress, ada));
    assert.equal(await second, "signed-in");
    assert.equal(userOf(page), "id-ada");
  });
});

describe("a sign-in window the person leaves", () => {
  const focusReturns = ({ tab }: Page): void => {
    for (const listener of [...tab.focusListeners]) listener();
  };

  test("shows nothing waiting after a grace, and can still be finished", async () => {
    const page = openPage();
    const shown: boolean[] = [];
    page.session.subscribe(() => shown.push(page.session.isWaiting()));
    const result = page.session.signIn(forever);
    const address = await lastWindow(page).arrival;
    device.pass(60_000);
    assert.equal(page.session.isWaiting(), true, "time alone says nothing");
    focusReturns(page);
    device.pass(1_400);
    assert.equal(page.session.isWaiting(), true);
    device.pass(100);
    assert.deepEqual(shown, [false]);
    assert.equal(lastWindow(page).isClosed, false);

    device.post(hub.approve(address, ada));
    assert.equal(await result, "signed-in");
    assert.equal(userOf(page), "id-ada");
  });

  for (const order of ["before", "after"] as const) {
    test(`waits on while a code is traded, however long, when the focus returns ${order} the answer`, async () => {
      const page = openPage();
      const result = page.session.signIn(forever);
      const answer = hub.approve(await lastWindow(page).arrival, ada);
      const unanswered = hub.leaveNextUnanswered();
      if (order === "before") focusReturns(page);
      device.post(answer);
      if (order === "after") focusReturns(page);
      await unanswered.reached;
      device.pass(20_000);
      assert.equal(page.session.isWaiting(), true);
      unanswered.answer();
      assert.equal(await result, "signed-in");
      assert.equal(page.session.isWaiting(), false);
    });
  }

  test("has no say in the attempt that replaced it", async () => {
    const page = openPage();
    void page.session.signIn(forever);
    focusReturns(page);
    void page.session.signIn(forever);
    device.pass(60_000);
    assert.equal(page.session.isWaiting(), true);
  });

  test("is listened for only while a sign-in waits", async () => {
    const page = openPage();
    assert.equal(page.tab.focusListeners.size, 0);
    const wait = new AbortController();
    const result = page.session.signIn(wait.signal);
    assert.equal(page.tab.focusListeners.size, 1);
    wait.abort();
    await result;
    assert.equal(page.tab.focusListeners.size, 0);
  });
});

/** Waits for the answers already on their way to be taken, until the hub knows no sign-in. */
async function untilNobodyStands(): Promise<void> {
  for (let turn = 0; turn < 20 && hub.standing().length > 0; turn += 1) await new Promise(setImmediate);
  assert.deepEqual(hub.standing(), []);
}

describe("a token with little time left", () => {
  test("is renewed once for all who ask, and lasts through a reload", async () => {
    const page = await openSignedIn(ada, { stays: false });
    const before = await accessTokenOf(page);
    useUpTokens();
    const [first, second] = await Promise.all([accessTokenOf(page), accessTokenOf(page)]);
    assert.notEqual(first, before);
    assert.equal(second, first);
    assert.deepEqual(hub.tokenRequests, ["authorization_code", "refresh_token"]);
    assert.equal(await accessTokenOf(reload(page)), first);
  });

  test("is renewed by one of the tabs that share it, and taken over by the others", async () => {
    const pages = [await openSignedIn(ada, { stays: true }), openPage()];
    useUpTokens();
    // Neither tab hears of the other, so the second can know only from the store.
    let tokens: (string | undefined)[] = [];
    await device.holdingBack(async () => {
      tokens = await Promise.all(pages.map(accessTokenOf));
    });
    assert.ok(hub.knows(tokens[0]));
    assert.equal(tokens[1], tokens[0]);
    assert.deepEqual(hub.tokenRequests, ["authorization_code", "refresh_token"]);
  });

  /** Each answer that says nothing of the refresh token, the last one holding a token in a body that cannot be read. */
  const unusable: [string, "offline" | (() => Response)][] = [
    ["no network", "offline"],
    ["a busy server", () => Response.json({ error: "busy" }, { status: 503 })],
    ["too many requests", () => Response.json({ error: "slow down" }, { status: 429 })],
    ["a page in place of an answer", () => new Response("<html>secret-page</html>", { status: 400 })],
    ["a broken answer", () => new Response('secret-token"', { status: 200 })],
  ];
  for (const [what, answer] of unusable) {
    test(`is rejected, not expired, on ${what}, and the next ask renews it`, async () => {
      const page = await openSignedIn(ada, { stays: false });
      useUpTokens();
      hub.answerTokensWith(answer);
      await assert.rejects(page.session.token(), (error: Error) => {
        assert.doesNotMatch(`${error.stack} ${error.cause}`, /secret-/, "no token is in the error");
        return true;
      });
      assert.equal(page.session.state(), "signed-in");
      hub.answerTokensWith();
      assert.ok(hub.knows(await accessTokenOf(page)));
    });
  }

  test("ends the sign-in, and leaves the person, when Hugging Face refuses to renew it", async () => {
    const page = await openSignedIn(ada, { stays: true });
    const other = openPage();
    useUpTokens();
    hub.endAll();
    assert.equal(await page.session.token(), undefined);
    for (const each of [page, other, reload(page)]) {
      assert.equal(each.session.state(), "expired");
      assert.equal(userOf(each), "id-ada");
      assert.equal(await each.session.token(), undefined);
    }
    assert.deepEqual(
      hub.tokenRequests,
      ["authorization_code", "refresh_token"],
      "a refused sign-in is not tried again"
    );
  });

  test("is not expired by a refusal of a sign-in another tab has replaced meanwhile", async () => {
    const page = await openSignedIn(ada, { stays: true });
    const other = openPage();
    useUpTokens();
    hub.endAll();
    const unanswered = hub.leaveNextUnanswered();
    const token = accessTokenOf(page);
    await unanswered.reached;
    await signIn(other, ada);
    unanswered.answer();
    assert.equal(await token, await accessTokenOf(other));
    assert.equal(page.session.state(), "signed-in");
  });

  test("brings the person in place of the first when the renewal finds someone else", async () => {
    const page = await openSignedIn(ada, { stays: true });
    const other = openPage();
    useUpTokens();
    hub.changePerson(ada, ben);
    assert.equal(await page.session.token(), undefined, "whoever asked did so for the first person");
    assert.equal(userOf(page), "id-ben");
    assert.equal(userOf(other), undefined);
  });
});

describe("signing out", () => {
  test("forgets the person here and at Hugging Face, without waiting for its answer", async () => {
    for (const stays of [true, false]) {
      const page = await openSignedIn(ada, { stays });
      const signedOut = page.session.signOut();
      assert.equal(userOf(page), undefined);
      await signedOut;
      assert.deepEqual(hub.standing(), []);
      assert.deepEqual(keptIn(page), [false, false]);
      assert.equal(page.session.staySignedIn.isOn(), false, "the next person starts from the app's own setting");
      assert.equal(reload(page).session.state(), "signed-out");
    }
  });

  test("reaches every tab of the person, each of which gives back what it held, and nobody else's", async () => {
    const page = await openSignedIn(ada, { stays: false });
    const apart = await openSignedIn(ada, { stays: false });
    const someoneElse = await openSignedIn(ben, { stays: false });
    const sharing = await openSignedIn(ada, { stays: true });
    await page.session.signOut();
    for (const each of [page, sharing, apart]) {
      assert.equal(userOf(each), undefined);
      assert.equal(reload(each).session.state(), "signed-out");
    }
    assert.equal(userOf(someoneElse), "id-ben");
    assert.deepEqual(hub.standing(), ["id-ben"]);
  });

  test("of another provider leaves this one alone, whatever the person's id there", async () => {
    const page = await openSignedIn(ada, { stays: false });
    device.post({ kind: "signed-out", providerId: "another", userId: "id-ada" });
    assert.equal(userOf(page), "id-ada");
  });

  for (const [where, stays] of [
    ["the same tab", false],
    ["another tab", true],
  ] as const) {
    test(`in ${where} during a renewal does not bring the sign-in back`, async () => {
      const page = await openSignedIn(ada, { stays });
      const other = stays ? openPage() : page;
      useUpTokens();
      const unanswered = hub.leaveNextUnanswered();
      const token = page.session.token();
      await unanswered.reached;
      // The renewing tab hears nothing of the sign-out before the renewal is over.
      const deliver = await device.holdingBack(async () => {
        await other.session.signOut();
        unanswered.answer();
        assert.equal(await token, undefined);
      });
      deliver();
      assert.equal(userOf(page), undefined);
      assert.deepEqual(keptIn(page), [false, false]);
      assert.deepEqual(hub.standing(), []);
    });
  }

  test("does not reach a later sign-in on the device by a message that comes late", async () => {
    const page = await openSignedIn(ada, { stays: true });
    const asleep = openPage();
    const deliver = await device.holdingBack(() => page.session.signOut());
    page.session.staySignedIn.set(true);
    await signIn(page, ada);
    deliver();
    assert.deepEqual(hub.standing(), ["id-ada"]);
    assert.equal(userOf(page), "id-ada");
    assert.ok(hub.knows(await accessTokenOf(asleep)));
  });
});

describe("a different person signing in after an expiry", () => {
  test("signs the first one out of every tab, and is signed in to this one alone", async () => {
    const apart = await openSignedIn(ada, { stays: false });
    const page = await openSignedIn(ada, { stays: true });
    const sharing = openPage();
    useUpTokens();
    hub.endAll();
    await page.session.token();
    const seen: (string | undefined)[] = [];
    page.session.subscribe(() => seen.push(userOf(page)));

    await signIn(page, ben);

    assert.deepEqual(seen, ["id-ben"], "one change, from the first person to the second");
    assert.equal(userOf(sharing), undefined);
    assert.equal(userOf(apart), undefined);
    assert.deepEqual(hub.standing(), ["id-ben"]);
    assert.equal(userOf(openPage()), "id-ben", "the setting the person saw as they signed in still holds");
  });
});

describe("staying signed in", () => {
  test("is off at first, and keeps the sign-in in the tab alone", async () => {
    const page = openPage();
    assert.equal(page.session.staySignedIn.isOn(), false);
    await signIn(page, ada);
    assert.deepEqual(keptIn(page), [false, true]);
    assert.equal(userOf(reload(page)), "id-ada");
    assert.equal(userOf(openPage()), undefined);
  });

  test("moves the sign-in to the other store, and out of the first", async () => {
    const page = await openSignedIn(ada, { stays: false });
    const token = await accessTokenOf(page);

    page.session.staySignedIn.set(true);
    assert.deepEqual(keptIn(page), [true, false]);
    const later = openPage();
    assert.equal(later.session.staySignedIn.isOn(), true);
    assert.equal(await accessTokenOf(later), token);

    page.session.staySignedIn.set(false);
    assert.deepEqual(keptIn(page), [false, true]);
    assert.equal(await accessTokenOf(reload(page)), token);
    assert.equal(userOf(later), undefined, "the sign-in is the one tab's own");
    assert.ok(hub.knows(token), "a tab that loses it so does not end it");
  });

  test("has the sign-in in at least one store at every step of the move", async () => {
    const page = await openSignedIn(ada, { stays: false });
    const { tab } = page;
    const removals: boolean[] = [];
    for (const [entries, others] of [
      [device.entries, tab.entries],
      [tab.entries, device.entries],
    ]) {
      const remove = entries.delete.bind(entries);
      entries.delete = (key) => {
        removals.push(others.has(key));
        return remove(key);
      };
    }
    page.session.staySignedIn.set(true);
    page.session.staySignedIn.set(false);
    assert.deepEqual(removals, [true, true]);
  });

  test("changed during a renewal keeps what the renewal brings in the new store", async () => {
    const page = await openSignedIn(ada, { stays: true });
    useUpTokens();
    const unanswered = hub.leaveNextUnanswered();
    const token = accessTokenOf(page);
    await unanswered.reached;
    page.session.staySignedIn.set(false);
    unanswered.answer();
    assert.ok(hub.knows(await token));
    assert.deepEqual(keptIn(page), [false, true]);
    assert.equal(await accessTokenOf(reload(page)), await token);
  });

  test("ends the sign-in of someone else that was kept on the device", async () => {
    const first = await openSignedIn(ben, { stays: true });
    const page = await openSignedIn(ada, { stays: false });
    page.session.staySignedIn.set(true);
    assert.equal(userOf(first), undefined);
    assert.equal(userOf(openPage()), "id-ada");
    assert.deepEqual(hub.standing(), ["id-ada"]);
  });
});

describe("what a store holds", () => {
  const kept = {
    profile: { providerId: "huggingface", userId: "id-ada", name: "Ada" },
    scopes: ["openid"],
    tokens: { accessToken: "a", refreshToken: "r", expiresAt: 0 },
  };
  const rubbish: [string, string][] = [
    ["no JSON", "{"],
    ["no object", "null"],
    ["no profile", JSON.stringify({ ...kept, profile: undefined })],
    ["a person with no id", JSON.stringify({ ...kept, profile: { ...kept.profile, userId: 7 } })],
    ["scopes that are no list", JSON.stringify({ ...kept, scopes: "openid" })],
    ["half the tokens", JSON.stringify({ ...kept, tokens: { accessToken: "a" } })],
  ];
  for (const [what, text] of rubbish) {
    test(`reads as signed out when it is ${what}, and is replaced by the next sign-in`, async () => {
      const page = openPage(new Map([[storageKey, text]]));
      assert.equal(page.session.state(), "signed-out");
      assert.equal(await page.session.token(), undefined);
      await signIn(page, ada);
      assert.equal(userOf(reload(page)), "id-ada");
    });
  }

  test("is not needed for a sign-in, which then lasts until the page is left", async () => {
    device.refusesStorage = true;
    const page = openPage();
    page.session.staySignedIn.set(true);
    await signIn(page, ada);
    useUpTokens();
    assert.ok(hub.knows(await accessTokenOf(page)));
    page.session.staySignedIn.set(false);
    assert.equal(userOf(page), "id-ada");
    assert.equal(reload(page).session.state(), "signed-out");
    await page.session.signOut();
    assert.equal(userOf(page), undefined);
  });
});

test("nothing the tabs tell each other holds a token", async () => {
  const page = await openSignedIn(ada, { stays: true });
  useUpTokens();
  await page.session.token();
  await page.session.signOut();
  const said = device.posted.filter(({ kind }) => kind !== "answer");
  assert.equal(said.length, 1);
  assert.doesNotMatch(JSON.stringify(said), /secret-/);
});
