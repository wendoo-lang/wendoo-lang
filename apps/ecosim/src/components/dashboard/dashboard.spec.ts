/**
 * Presses the dashboard's controls and checks what each asks for. The sections
 * keep no state of their own, so each is called as a function, and the handlers
 * are read off the elements it returns.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Children, type FunctionComponent, isValidElement, type ReactElement, type ReactNode } from "react";
import type { ArchetypeScore } from "@/brain/score";
import { ArchetypeCard, type ArchetypeCardProps } from "./ArchetypeCard";
import { DevPanel } from "./DevPanel";
import { formatTime } from "./format-time";
import { LivelinessSection } from "./LivelinessSection";
import { PlaybackSection } from "./PlaybackSection";

interface ControlProps {
  onClick?: () => void;
  onValueChange?: (value: number[]) => void;
  onCheckedChange?: (checked: boolean) => void;
  value?: number[];
  disabled?: boolean;
  "aria-expanded"?: boolean;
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
const foldButton = (node: ReactNode) => only(node, (props) => props["aria-expanded"] !== undefined);

describe("playback", () => {
  const playback = (isPlaying: boolean, asked: unknown[], soundsMuted = false) =>
    PlaybackSection({
      isPlaying,
      soundsMuted,
      onMuteSounds: (muted) => asked.push(["muted", muted]),
      onTogglePlay: (playing) => asked.push(playing),
      timeSpeed: 1.5,
      onTimeSpeedChange: (speed) => asked.push(speed),
    });

  test("the button pauses a running simulation and resumes a paused one", () => {
    const asked: unknown[] = [];
    for (const isPlaying of [true, false]) {
      only(playback(isPlaying, asked), (props) => props["data-testid"] === "play-toggle").onClick?.();
    }
    assert.deepEqual(asked, [false, true]);
  });

  test("the speaker button mutes sounds that are on and turns muted ones on", () => {
    const asked: unknown[] = [];
    for (const soundsMuted of [false, true]) {
      only(playback(true, asked, soundsMuted), (props) => props["data-testid"] === "mute-toggle").onClick?.();
    }
    assert.deepEqual(asked, [
      ["muted", true],
      ["muted", false],
    ]);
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
      const shows = (testId: string) => drawn(section).some((props) => props["data-testid"] === testId);
      assert.ok(shows("liveliness-score"));
      assert.equal(shows("liveliness-details"), !isFolded);
      const button = foldButton(section);
      assert.equal(button["aria-expanded"], !isFolded);
      button.onClick?.();
    }
    assert.deepEqual(asked, ["fold", "fold"]);
  });
});

describe("the card of an archetype", () => {
  const score: ArchetypeScore = {
    aliveCount: 100,
    deaths: 3,
    totalLifespan: 0,
    longestLife: 0,
    totalSurvivalTime: 0,
    totalEnergy: 0,
    avgLifespan: 0,
  };

  /** The card with `props` over an unfolded one whose brain has no problems. */
  function card(props: Partial<ArchetypeCardProps>, asked: unknown[] = []): ReactNode {
    return ArchetypeCard({
      archetype: "herbivore",
      score,
      population: 14,
      onPopulationChange: (population) => asked.push(["population", population]),
      isFolded: false,
      onToggleFolded: () => asked.push("fold"),
      diagnostics: [],
      isDiagnosticsExpanded: false,
      onToggleDiagnostics: () => asked.push("problems"),
      canEditBrain: true,
      onEditBrain: () => asked.push("edit"),
      ...props,
    });
  }

  const editButton = (node: ReactNode) => only(node, ({ disabled }) => disabled !== undefined);
  const draws = (node: ReactNode, testId: string) => drawn(node).some((props) => props["data-testid"] === testId);
  const diagnostics = [{ code: 1008, location: "Page 1/Rule 1", message: "message" }];

  test("the slider stands at the population and sets it", () => {
    const asked: unknown[] = [];
    const { value, onValueChange } = slider(card({}, asked));
    assert.deepEqual(value, [14]);
    onValueChange?.([100]);
    assert.deepEqual(asked, [["population", 100]]);
  });

  test("the fold control says whether the card is unfolded, and asks for the other", () => {
    const asked: unknown[] = [];
    for (const isFolded of [false, true]) {
      const button = foldButton(card({ isFolded }, asked));
      assert.equal(button["aria-expanded"], !isFolded);
      button.onClick?.();
    }
    assert.deepEqual(asked, ["fold", "fold"]);
  });

  test("a folded card keeps the count, the problems and the way into the brain, without the slider", () => {
    const asked: unknown[] = [];
    const folded = card({ isFolded: true, diagnostics }, asked);
    assert.ok(draws(folded, "alive-count"));
    assert.ok(draws(folded, "brain-error-badge"));
    assert.ok(!drawn(folded).some(({ onValueChange }) => onValueChange));
    editButton(folded).onClick?.();
    assert.deepEqual(asked, ["edit"]);
  });

  test("the brain cannot be opened while it is not ready", () => {
    assert.equal(editButton(card({ canEditBrain: false })).disabled, true);
    assert.equal(editButton(card({ canEditBrain: true })).disabled, false);
  });

  test("the problems are listed when their badge is expanded, and there is no badge without any", () => {
    const asked: unknown[] = [];
    const closed = card({ diagnostics }, asked);
    assert.ok(!draws(closed, "brain-diagnostics"));
    only(closed, (props) => props["data-testid"] === "brain-error-badge").onClick?.();
    assert.deepEqual(asked, ["problems"]);
    assert.ok(draws(card({ diagnostics, isDiagnosticsExpanded: true }), "brain-diagnostics"));
    assert.ok(!draws(card({}), "brain-error-badge"));
  });

  test("a card is drawn before the world has given any scores", () => {
    assert.ok(draws(card({ score: undefined }), "alive-count"));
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
