/**
 * Presses the dashboard's controls and checks what each asks for. The sections
 * keep no state of their own, so each is called as a function, and the handlers
 * are read off the elements it returns.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Children, type FunctionComponent, isValidElement, type ReactElement, type ReactNode } from "react";
import type { Archetype } from "@/brain/actor";
import type { ArchetypeScore } from "@/brain/score";
import type { SoundBlock } from "@/game/sound-output";
import { DevPanel } from "./DevPanel";
import { EditBrainsSection } from "./EditBrainsSection";
import { formatTime } from "./format-time";
import { LivelinessSection } from "./LivelinessSection";
import { PlaybackSection } from "./PlaybackSection";
import { type FlagHold, PopulationsSection } from "./PopulationsSection";
import { countAfterKey, countAt, shareOf } from "./population-scale";

interface ControlProps {
  onClick?: () => void;
  onValueChange?: (value: number[]) => void;
  onCheckedChange?: (checked: boolean) => void;
  onPointerDown?: (event?: unknown) => void;
  onPointerMove?: (event: unknown) => void;
  onPointerUp?: (event: unknown) => void;
  onPointerCancel?: () => void;
  onKeyDown?: (event: { key: string; repeat: boolean; preventDefault(): void }) => void;
  value?: number[];
  disabled?: boolean;
  id?: string;
  role?: string;
  style?: { width?: string; left?: string };
  "aria-describedby"?: string;
  "aria-expanded"?: boolean;
  "aria-valuemax"?: number;
  "aria-valuenow"?: number;
  "data-nudged"?: boolean;
  "data-state"?: string;
  "data-testid"?: string;
  children?: ReactNode;
}

/** The props of every element `node` draws, with this folder's own components drawn in turn. */
function drawn(node: ReactNode): ControlProps[] {
  return Children.toArray(node).flatMap((child) => {
    if (!isValidElement(child)) return [];
    const { type, props } = child as ReactElement<ControlProps>;
    const inside = typeof type === "function" ? (type as FunctionComponent<ControlProps>)(props) : props.children;
    return [props, ...drawn(inside as ReactNode)];
  });
}

/** The one element of `node` that `matches`. */
function only(node: ReactNode, matches: (props: ControlProps) => boolean): ControlProps {
  // A component of this folder hands its props on, so the innermost match is the control itself.
  const found = drawn(node).filter(matches);
  assert.ok(found.length > 0, "the control is drawn");
  return found[found.length - 1];
}

const slider = (node: ReactNode) => only(node, ({ onValueChange }) => onValueChange !== undefined);
const byTestId = (node: ReactNode, testId: string) => only(node, (props) => props["data-testid"] === testId);
const draws = (node: ReactNode, testId: string) => drawn(node).some((props) => props["data-testid"] === testId);
const foldButton = (node: ReactNode) => only(node, (props) => props["aria-expanded"] !== undefined);

describe("playback", () => {
  const playback = (
    isPlaying: boolean,
    asked: unknown[],
    soundsMuted = false,
    soundBlock: SoundBlock = "none",
    wasSoundOnRef: { current: boolean | undefined } = { current: undefined }
  ) =>
    PlaybackSection({
      isPlaying,
      soundsMuted,
      soundBlock,
      wasSoundOnRef,
      onMuteSounds: (muted) => asked.push(["muted", muted]),
      onTogglePlay: (playing) => asked.push(playing),
      timeSpeed: 1.5,
      onTimeSpeedChange: (speed) => asked.push(speed),
    });

  test("the button pauses a running simulation and resumes a paused one", () => {
    const asked: unknown[] = [];
    for (const isPlaying of [true, false]) {
      byTestId(playback(isPlaying, asked), "play-toggle").onClick?.();
    }
    assert.deepEqual(asked, [false, true]);
  });

  const soundButton = (node: ReactNode) => byTestId(node, "sound-toggle");
  const click = (node: ReactNode) => soundButton(node).onClick?.();

  test("the speaker button mutes sounds that are on and turns muted ones on", () => {
    const asked: unknown[] = [];
    for (const soundsMuted of [false, true]) click(playback(true, asked, soundsMuted));
    assert.deepEqual(asked, [
      ["muted", true],
      ["muted", false],
    ]);
  });

  test("the speaker button is on only while the sounds are neither muted nor blocked", () => {
    for (const [soundsMuted, soundBlock, isOn] of [
      [false, "none", true],
      [true, "none", false],
      [false, "blocked", false],
      [false, "missed", false],
      [true, "blocked", false],
    ] as const) {
      assert.equal(
        soundButton(playback(true, [], soundsMuted, soundBlock))["data-state"],
        isOn ? "on" : "off",
        `${soundsMuted} ${soundBlock}`
      );
    }
  });

  const pressStarts: Record<string, (node: ReactNode) => void> = {
    "by pointer": (node) => soundButton(node).onPointerDown?.(),
    "by Space": (node) => soundButton(node).onKeyDown?.({ key: " ", repeat: false, preventDefault() {} }),
    "by Enter": (node) => soundButton(node).onKeyDown?.({ key: "Enter", repeat: false, preventDefault() {} }),
  };
  for (const [name, startPress] of Object.entries(pressStarts)) {
    test(`a press that finds the sound blocked never mutes it: ${name}`, () => {
      for (const soundsMuted of [false, true]) {
        // The start of the press is the gesture that lets audio run, so the click can come after the block is gone.
        for (const blockAtClick of ["none", "blocked"] as const) {
          const asked: unknown[] = [];
          const ref = { current: undefined };
          startPress(playback(true, asked, soundsMuted, "blocked", ref));
          click(playback(true, asked, soundsMuted, blockAtClick, ref));
          // Without a mute there is no choice to change: the block alone was in the way.
          assert.deepEqual(asked, soundsMuted ? [["muted", false]] : []);

          startPress(playback(true, asked, false, "none", ref));
          click(playback(true, asked, false, "none", ref));
          assert.deepEqual(asked[asked.length - 1], ["muted", true], "the next press mutes");
        }
      }
    });
  }

  test("Enter held down on the speaker button is one press", () => {
    const { onKeyDown } = soundButton(playback(true, []));
    const isClickPrevented = (repeat: boolean) => {
      let isPrevented = false;
      onKeyDown?.({ key: "Enter", repeat, preventDefault: () => (isPrevented = true) });
      return isPrevented;
    };
    assert.deepEqual([isClickPrevented(false), isClickPrevented(true)], [false, true]);
  });

  test("the speaker button is nudged once a sound was missed for the block, and never while muted", () => {
    for (const [soundsMuted, soundBlock, isNudged] of [
      [false, "none", false],
      [false, "blocked", false],
      [false, "missed", true],
      [true, "missed", false],
    ] as const) {
      const button = soundButton(playback(true, [], soundsMuted, soundBlock));
      assert.equal(button["data-nudged"] ?? false, isNudged, `${soundsMuted} ${soundBlock}`);
    }
  });

  test("the slider stands at the time scale and sets it", () => {
    const asked: unknown[] = [];
    const { value, onValueChange } = slider(playback(true, asked));
    assert.deepEqual(value, [1.5]);
    onValueChange?.([0.3]);
    assert.deepEqual(asked, [0.3]);
  });
});

describe("Liveliness", () => {
  test("folds down to its score, by its label", () => {
    const asked: unknown[] = [];
    for (const isFolded of [false, true]) {
      const section = LivelinessSection({
        snapshot: null,
        history: [],
        isFolded,
        onToggleFolded: () => asked.push("fold"),
      });
      assert.ok(draws(section, "liveliness-score"));
      assert.equal(draws(section, "liveliness-details"), !isFolded);
      const button = foldButton(section);
      assert.equal(button["aria-expanded"], !isFolded);
      button.onClick?.();
    }
    assert.deepEqual(asked, ["fold", "fold"]);
  });
});

describe("Edit Brains", () => {
  const editBrains = (props: { problemCount?: number; canEdit?: boolean; failed?: boolean }, asked: unknown[] = []) =>
    EditBrainsSection({
      problemCount: props.problemCount ?? 0,
      canEdit: props.canEdit ?? true,
      loadFailure: props.failed ? { message: "message" } : undefined,
      onEdit: () => asked.push("edit"),
    });

  test("asks for the editor, and cannot while brains cannot be opened", () => {
    const asked: unknown[] = [];
    const button = byTestId(editBrains({}, asked), "edit-brains");
    assert.equal(button.disabled, false);
    button.onClick?.();
    assert.deepEqual(asked, ["edit"]);
    assert.equal(byTestId(editBrains({ canEdit: false }), "edit-brains").disabled, true);
  });

  test("has a mark with the number of problems, and none without any", () => {
    assert.equal(byTestId(editBrains({ problemCount: 3 }), "problem-mark").children, 3);
    assert.ok(!draws(editBrains({}), "problem-mark"));
  });

  test("stands over a notice only where the brains failed to load", () => {
    assert.ok(draws(editBrains({ canEdit: false, failed: true }), "brain-load-failure"));
    assert.ok(!draws(editBrains({ canEdit: false }), "brain-load-failure"));
  });
});

/**
 * The scale is by square root over 0 to 100, so 25 stands at half of it and 1 at a
 * tenth. The bar in these cases is 200 px long and begins at 50, which puts the
 * flag of 25 at 150.
 */
describe("the populations", () => {
  const score = (aliveCount: number): ArchetypeScore => ({
    aliveCount,
    deaths: 0,
    totalLifespan: 0,
    totalSurvivalTime: 0,
    avgLifespan: 0,
  });

  /** The card with this many herbivores wanted and alive, and one of each other kind. */
  const populations = (
    wanted: number,
    alive: number,
    asked: unknown[] = [],
    holdRef: { current: FlagHold | undefined } = { current: undefined }
  ) =>
    PopulationsSection({
      snapshot: { carnivore: score(1), herbivore: score(alive), plant: score(1), ecosystemScore: 0, elapsed: 1 },
      wanted: { carnivore: 1, herbivore: wanted, plant: 1 },
      onWantedChange: (archetype: Archetype, count: number) => asked.push([archetype, count]),
      holdRef,
    });
  const herbivoreBar = (node: ReactNode) => byTestId(node, "herbivore-population");
  const widthOf = (bar: ReactNode, part: string) =>
    draws(bar, part) ? Number.parseFloat(byTestId(bar, part).style?.width ?? "") : undefined;

  test("a bar is solid up to the number alive, outlined on to the flag, and dimmer past it", () => {
    for (const [wanted, alive, solid, missing, surplus] of [
      [25, 4, 20, 50, undefined],
      [25, 25, 50, undefined, undefined],
      [4, 25, 20, undefined, 50],
      [0, 0, 0, undefined, undefined],
      [0, 25, 0, undefined, 50],
      [100, 0, 0, 100, undefined],
    ]) {
      const bar = herbivoreBar(populations(wanted as number, alive as number)).children;
      assert.deepEqual(
        [widthOf(bar, "alive"), widthOf(bar, "missing"), widthOf(bar, "surplus")],
        [solid, missing, surplus],
        `${wanted} wanted, ${alive} alive`
      );
      const flag = only(bar, ({ role }) => role === "slider");
      assert.equal(Number.parseFloat(flag.style?.left ?? ""), missing ?? solid, "the flag stands at the number wanted");
    }
  });

  test("the slider tells both numbers", () => {
    const bar = herbivoreBar(populations(25, 4)).children;
    const flag = only(bar, ({ role }) => role === "slider");
    assert.equal(flag["aria-valuenow"], 25);
    assert.equal(flag["aria-valuemax"], 100);
    const alive = only(bar, ({ id }) => id !== undefined && id === flag["aria-describedby"]);
    assert.ok([alive.children].flat().includes(4));
  });

  test("its keys set the number wanted, as those of a slider do", () => {
    for (const [key, from, to] of [
      ["ArrowRight", 25, 26],
      ["ArrowUp", 25, 26],
      ["ArrowLeft", 25, 24],
      ["ArrowDown", 25, 24],
      ["PageUp", 25, 35],
      ["PageDown", 25, 15],
      ["Home", 25, 0],
      ["End", 25, 100],
      ["ArrowRight", 100, 100],
      ["PageUp", 95, 100],
      ["ArrowLeft", 0, 0],
      ["PageDown", 5, 0],
      ["Tab", 25, undefined],
    ] as const) {
      assert.equal(countAfterKey(key, from), to, `${key} at ${from}`);
    }

    const asked: unknown[] = [];
    const flag = only(herbivoreBar(populations(25, 4, asked)).children, ({ role }) => role === "slider");
    flag.onKeyDown?.({ key: "ArrowRight", repeat: false, preventDefault() {} });
    flag.onKeyDown?.({ key: "Tab", repeat: false, preventDefault: () => assert.fail("Tab leaves the slider") });
    assert.deepEqual(asked, [["herbivore", 26]]);
  });

  test("the scale gives every number a place of its own, and takes one past its ends to the end", () => {
    for (let count = 0; count <= 100; count++) assert.equal(countAt(shareOf(count)), count);
    assert.deepEqual([shareOf(25), shareOf(100), shareOf(130), countAt(-0.2), countAt(1.2)], [0.5, 1, 1, 0, 100]);
  });

  /** A pointer event on the bar, `x` px from the left of the page. */
  const at = (x: number, pointerType = "mouse") => ({
    button: 0,
    clientX: x,
    pointerId: 1,
    pointerType,
    preventDefault() {},
    currentTarget: {
      getBoundingClientRect: () => ({ left: 50, width: 200 }),
      querySelector: () => null,
      setPointerCapture() {},
    },
  });

  test("a flag taken hold of beside its middle does not jump, and is dragged from there", () => {
    const asked: unknown[] = [];
    const ref = { current: undefined };
    const { onPointerDown, onPointerMove, onPointerUp } = herbivoreBar(populations(25, 4, asked, ref));
    onPointerMove?.(at(200));
    assert.deepEqual(asked, [], "a pointer that is not down drags nothing");
    onPointerDown?.(at(160));
    onPointerMove?.(at(160));
    assert.deepEqual(asked, []);
    // 10 px beside the flag, so 180 brings it to 170: 0.6 of the scale.
    onPointerMove?.(at(180));
    onPointerMove?.(at(900));
    onPointerUp?.(at(180));
    onPointerMove?.(at(100));
    assert.deepEqual(asked, [
      ["herbivore", 36],
      ["herbivore", 100],
      ["herbivore", 36],
    ]);
  });

  test("a press elsewhere on the bar brings the flag there", () => {
    const asked: unknown[] = [];
    herbivoreBar(populations(25, 4, asked)).onPointerDown?.(at(90));
    assert.deepEqual(asked, [["herbivore", 4]]);
  });

  // The browser takes a touch that scrolls the panel away with a cancel, after a move or two.
  test("a touch elsewhere on the bar brings the flag there once lifted, and not where it scrolls", () => {
    for (const isScroll of [false, true]) {
      const asked: unknown[] = [];
      const bar = herbivoreBar(populations(25, 4, asked));
      bar.onPointerDown?.(at(90, "touch"));
      bar.onPointerMove?.(at(93, "touch"));
      assert.deepEqual(asked, []);
      if (isScroll) bar.onPointerCancel?.();
      bar.onPointerUp?.(at(90, "touch"));
      assert.deepEqual(asked, isScroll ? [] : [["herbivore", 4]]);
    }
  });

  test("a touch that goes along the bar takes the flag with it", () => {
    const asked: unknown[] = [];
    const bar = herbivoreBar(populations(25, 4, asked));
    bar.onPointerDown?.(at(80, "touch"));
    bar.onPointerMove?.(at(110, "touch"));
    bar.onPointerMove?.(at(90, "touch"));
    assert.deepEqual(asked, [
      ["herbivore", 9],
      ["herbivore", 4],
    ]);
  });

  test("are drawn before the world has given any scores", () => {
    const card = PopulationsSection({
      snapshot: null,
      wanted: { carnivore: 2, herbivore: 5, plant: 5 },
      onWantedChange: () => {},
      holdRef: { current: undefined },
    });
    assert.equal(drawn(card).filter(({ role }) => role === "slider").length, 3);
  });
});

describe("the Dev Panel", () => {
  const panel = (isFolded: boolean, asked: unknown[]) =>
    DevPanel({
      isFolded,
      onToggleFolded: () => asked.push("fold"),
      debugEnabled: true,
      onToggleDebug: () => asked.push("debug"),
    });

  test("folds away its switch", () => {
    const asked: unknown[] = [];
    const folded = panel(true, asked);
    const button = foldButton(folded);
    assert.equal(button["aria-expanded"], false);
    button.onClick?.();
    assert.deepEqual(asked, ["fold"]);
    assert.ok(!drawn(folded).some(({ onCheckedChange }) => onCheckedChange));
  });

  test("the switch turns the debug drawing on or off", () => {
    const asked: unknown[] = [];
    only(panel(false, asked), ({ onCheckedChange }) => onCheckedChange !== undefined).onCheckedChange?.(false);
    assert.deepEqual(asked, ["debug"]);
  });
});

describe("formatTime", () => {
  test("writes minutes and whole seconds, past an hour too", () => {
    assert.deepEqual([0, 9.9, 64, 3600, 74_345].map(formatTime), ["0:00", "0:09", "1:04", "60:00", "1239:05"]);
  });
});
