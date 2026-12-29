/**
 * When the speakers can play, and when they say that the browser blocks them.
 * The audio context here is a stand-in with a browser's rule for starting: it
 * runs only with leave, which the page has from the start or from a gesture.
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, mock, test } from "node:test";
import { openSpeakers, type SoundBlock, type Speakers, START_PATIENCE_MS } from "./sound-output";

let hasLeave: boolean;
let contexts: FakeContext[];

class FakeContext extends EventTarget {
  state = "suspended";
  currentTime = 0;
  constructor() {
    super();
    contexts.push(this);
  }
  /** Take `state` and tell of it a moment later, as a browser does. */
  become(state: string): void {
    setTimeout(() => {
      if (this.state === state) return;
      this.state = state;
      this.dispatchEvent(new Event("statechange"));
    }, 1);
  }
  async resume(): Promise<void> {
    if (hasLeave) this.become("running");
  }
  async suspend(): Promise<void> {
    this.become("suspended");
  }
  async close(): Promise<void> {
    this.become("closed");
  }
}

class FakeNode {
  gain = { value: 1, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {} };
  connect(next: unknown): unknown {
    return next;
  }
}

/** A window or document that counts who listens to it. */
class Page extends EventTarget {
  hidden = false;
  listening = 0;
  override addEventListener(...args: Parameters<EventTarget["addEventListener"]>): void {
    this.listening++;
    super.addEventListener(...args);
  }
  override removeEventListener(...args: Parameters<EventTarget["removeEventListener"]>): void {
    this.listening--;
    super.removeEventListener(...args);
  }
}

const page = globalThis as unknown as { window: Page; document: Page; AudioContext: unknown };
let speakers: Speakers;
let told: SoundBlock[];

function open(): void {
  speakers = openSpeakers();
  speakers.subscribe(() => told.push(speakers.block));
}

/** Let `ms` pass one by one, so that a timer set by another starts from the moment that one ran. */
function wait(ms: number): void {
  for (let i = 0; i < ms; i++) mock.timers.tick(1);
}

/** Click on the page, which gives the browser's leave. */
function gesture(): void {
  hasLeave = true;
  page.window.dispatchEvent(new Event("click"));
  wait(1);
}

beforeEach(() => {
  mock.timers.enable({ apis: ["setTimeout"] });
  hasLeave = false;
  contexts = [];
  told = [];
  Object.assign(globalThis, {
    window: new Page(),
    document: new Page(),
    AudioContext: FakeContext,
    GainNode: FakeNode,
    BiquadFilterNode: FakeNode,
    DynamicsCompressorNode: FakeNode,
  });
});

afterEach(() => {
  speakers.close();
  mock.timers.reset();
});

describe("the speakers", () => {
  test("play from the start where the browser allows it, and never say they are blocked", () => {
    hasLeave = true;
    open();
    wait(1);
    assert.equal(speakers.canPlay, true);
    wait(START_PATIENCE_MS);
    assert.deepEqual(told, []);
  });

  test("say they are blocked once audio has had its time to start, and not before", () => {
    open();
    wait(START_PATIENCE_MS - 1);
    assert.equal(speakers.block, "none");
    wait(1);
    assert.equal(speakers.block, "blocked");
    assert.equal(speakers.canPlay, false);
    gesture();
    assert.equal(speakers.canPlay, true);
    assert.deepEqual(told, ["blocked", "none"]);
  });

  test("tell of missed sounds once for each time they are blocked", () => {
    open();
    // Missed before the block is known, it counts when it is.
    speakers.noteMissed();
    wait(START_PATIENCE_MS);
    speakers.noteMissed();
    speakers.noteMissed();
    gesture();
    contexts[0]!.become("interrupted");
    wait(1 + START_PATIENCE_MS);
    speakers.noteMissed();
    speakers.noteMissed();
    assert.deepEqual(told, ["missed", "none", "blocked", "missed"]);
  });

  test("are not called blocked while they are held, and are when they do not go on after", () => {
    hasLeave = true;
    open();
    wait(1);
    speakers.setHeld(true);
    wait(2 * START_PATIENCE_MS);
    assert.equal(contexts[0]!.state, "suspended");
    speakers.setHeld(false);
    wait(START_PATIENCE_MS);
    assert.equal(speakers.canPlay, true);
    assert.deepEqual(told, []);

    speakers.setHeld(true);
    wait(START_PATIENCE_MS);
    hasLeave = false;
    speakers.setHeld(false);
    wait(START_PATIENCE_MS);
    assert.deepEqual(told, ["blocked"]);
  });

  test("find out whether they are blocked in a world that stands still from the start", () => {
    open();
    speakers.setHeld(true);
    wait(START_PATIENCE_MS);
    assert.equal(speakers.block, "blocked");
    gesture();
    assert.equal(speakers.block, "none");
    wait(1);
    assert.equal(contexts[0]!.state, "suspended");
  });

  test("wait for a hidden page to be shown", () => {
    page.document.hidden = true;
    open();
    wait(2 * START_PATIENCE_MS);
    assert.equal(speakers.block, "none");
    page.document.hidden = false;
    page.document.dispatchEvent(new Event("visibilitychange"));
    wait(START_PATIENCE_MS);
    assert.equal(speakers.block, "blocked");
  });

  test("never say they are blocked where there is no audio", () => {
    class Refused {
      constructor() {
        throw new Error("no audio");
      }
    }
    for (const audio of [undefined, Refused]) {
      page.AudioContext = audio;
      open();
      wait(START_PATIENCE_MS);
      speakers.noteMissed();
      gesture();
      assert.equal(speakers.block, "none");
      assert.equal(speakers.canPlay, false);
      speakers.close();
    }
  });

  test("leave nothing behind that listens or tells once closed", () => {
    open();
    speakers.close();
    assert.equal(page.window.listening, 0);
    assert.equal(page.document.listening, 0);
    wait(START_PATIENCE_MS);
    assert.equal(contexts[0]!.state, "closed");
    assert.deepEqual(told, []);
  });
});
