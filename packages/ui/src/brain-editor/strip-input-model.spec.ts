/**
 * Pins the candidate strip's input model as traces: a sequence of tokens goes
 * in, and the effects the model asks for come out in order, leaving a state the
 * next token reads.
 *
 * The traces run against a scripted stand-in for the editor that applies the
 * effects a following token can read -- placements, removals, the accordion,
 * the filter box shown -- and records every effect. Its rule is a real one, and
 * its offering is resolved by the same predicates the strip resolves it with,
 * so a chip is highlighted here exactly where it is in the editor. Tokens,
 * effects, stable option ids, and tile labels are asserted; no display prose
 * is.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import type { BrainServices, IBrainTileDef } from "@wendoo/core/brain";
import {
  CoreLiteralFactoryId,
  CoreVariableFactoryId,
  mkLiteralFactoryTileId,
  mkVariableFactoryTileId,
  RuleSide,
} from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import type { BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainTileSensorDef } from "@wendoo/core/brain/tiles";
import { createDefaultLocalizer, type Localizer } from "@wendoo/core/localization";
import { bag, CoreTypeIds, mkActionDescriptor, mkCallDef, NIL_VALUE } from "@wendoo/core/runtime";
import {
  type CandidateEntry,
  decideStripFocusTarget,
  highlightedStripOption,
  kBestNextBandKey,
  leadStripCandidate,
  leadStripCursor,
  resolveStripOffering,
  type StripCandidate,
  type StripCellGeometry,
  type StripCursor,
  type StripFocusTarget,
  type StripOption,
  type StripOptionBand,
  stripOptionId,
  tileDefersToCreateDialog,
  toCandidateEntries,
  visibleStripOptions,
} from "./candidate-strip-model";
import type { PlacedTile } from "./edit-point";
import { deriveEditorMode, type EditorMode } from "./editor-mode";
import { kBestNextCandidateCount } from "./hooks/useCandidateStrip";
import {
  consumesKey,
  reduceStripInput,
  type StripInputEffect,
  type StripInputFacts,
  type StripInputState,
  type StripInputToken,
  stripHeadingToken,
  stripTokenForKey,
  stripTrayToken,
} from "./strip-input-model";
import { makeBrain } from "./test-only-rule-fixtures";

let services: BrainServices;
let localizer: Localizer;
let nextFnId = 5120;

/** Identity of the strip the traces build option ids against. */
const kStripId = "strip-trace";

/** Band key of the accordion section the browsing traces open. */
const kSectionBandKey = "sensor";

/** Band key of the second accordion section, which the grid traces cross into. */
const kSecondSectionBandKey = "literal";

before(() => {
  services = __test__createBrainServices();
  localizer = createDefaultLocalizer();
});

/** Folds text for search the way the strip's localizer folds it. */
function foldText(text: string): string {
  return localizer.foldForSearch(text);
}

function makeSensorTile(sensorId: string): IBrainTileDef {
  const fnId = nextFnId;
  nextFnId += 1;
  const fnEntry = services.runtime.functions.register(
    fnId,
    `${sensorId}#${fnId}`,
    false,
    { exec: () => NIL_VALUE },
    mkCallDef(bag())
  );
  return new BrainTileSensorDef(sensorId, mkActionDescriptor("sensor", fnEntry, CoreTypeIds.Boolean), {
    metadata: { label: sensorId },
  });
}

/** `count` tiles standing in for tiles a side already holds, named after that side. */
function fillerTiles(count: number, side: string): IBrainTileDef[] {
  const tiles: IBrainTileDef[] = [];
  for (let index = 0; index < count; index++) {
    tiles.push(makeSensorTile(`strip-trace-filler-${side}-${nextFnId}`));
  }
  return tiles;
}

/** One offered candidate over a real tile, keyed and labelled as the strip's own candidates are. */
function candidateOf(tileDef: IBrainTileDef, label: string): StripCandidate {
  return { key: tileDef.tileId, tileDef, label, group: "sensor", viaConversion: false };
}

/** The core factory candidate registered under `tileId`, labelled `label`. */
function factoryCandidate(tileId: string, label: string): StripCandidate {
  const tileDef = services.edit.tiles.get(tileId);
  assert.ok(tileDef, `core factory ${tileId} not registered`);
  return candidateOf(tileDef, label);
}

/** The core number-literal factory candidate, whose chip opens the create dialog. */
function numberFactoryCandidate(): StripCandidate {
  return factoryCandidate(mkLiteralFactoryTileId(CoreLiteralFactoryId.Number), "number");
}

/** The core text-literal factory candidate, whose chip opens the create dialog. */
function textFactoryCandidate(): StripCandidate {
  return factoryCandidate(mkLiteralFactoryTileId(CoreLiteralFactoryId.String), "text");
}

/** The core number-variable factory candidate, whose chip opens the create dialog. */
function variableFactoryCandidate(): StripCandidate {
  return factoryCandidate(mkVariableFactoryTileId(CoreVariableFactoryId.Number), "number variable");
}

/** What one trace step reads and what the offering holds while it reads it. */
interface StripTraceOptions {
  /** The side the strip is armed on, which a placement appends to. */
  readonly armedSide?: RuleSide;
  /** The candidates offered for one filter text, before the filter narrows them. */
  readonly offeringFor?: (filter: string, trace: StripTrace) => readonly StripCandidate[];
  /** Every accordion band in display order, whether open or closed. */
  readonly bandSequence?: readonly StripOptionBand[];
  /**
   * True when the offering's leading candidates are drawn as the best-next row
   * ahead of `bandSequence`, rebuilt for each filter text, so the trace carries
   * the chip the strip highlights before any arrow key moves the cursor.
   */
  readonly drawsBestNext?: boolean;
  /**
   * How many best-next chips the synthetic layout puts on one row before the
   * rest wrap onto the next, as the rendered row wraps them. The whole row when
   * omitted.
   */
  readonly bestNextPerRow?: number;
  /** How many tiles each side starts with. */
  readonly whenTiles?: number;
  readonly doTiles?: number;
}

/**
 * A scripted editor the model's effects are applied to, so each token reads what
 * the ones before it did. A placement appends the chosen tile to the armed side
 * of a real rule, and a removal takes the named tile out of it.
 */
class StripTrace {
  state: StripInputState = { filter: "", cursor: undefined, highlightMode: "typing" };
  /** Every effect the trace has asked for, in order. */
  readonly log: StripInputEffect[] = [];
  /** True once the strip has closed. */
  closed = false;
  /** The rule the strip is armed on, whose tiles the placements land in. */
  readonly ruleDef: BrainRuleDef;
  /** The side the strip is armed on. */
  readonly armedSide: RuleSide;
  private openSectionKey: string | null = null;
  /** Whether the tray's filter box stands shown, which text given to it opens. */
  private trayFilterShown = false;
  private readonly offeringFor: (filter: string, trace: StripTrace) => readonly StripCandidate[];
  private readonly bandSequence: readonly StripOptionBand[];
  private readonly drawsBestNext: boolean;
  private readonly bestNextPerRow: number | undefined;

  constructor(options: StripTraceOptions = {}) {
    this.armedSide = options.armedSide ?? RuleSide.When;
    this.ruleDef = makeBrain(
      services,
      fillerTiles(options.whenTiles ?? 0, "when"),
      fillerTiles(options.doTiles ?? 0, "do")
    ).ruleDef;
    this.offeringFor = options.offeringFor ?? (() => []);
    this.bandSequence = options.bandSequence ?? [];
    this.drawsBestNext = options.drawsBestNext === true;
    this.bestNextPerRow = options.bestNextPerRow;
  }

  /** The offering the filter text leaves, in the order the chips are drawn. */
  visibleCandidates(): readonly StripCandidate[] {
    const offered = this.offeringFor(this.state.filter, this);
    return resolveStripOffering(offered, this.state.filter, foldText).visible;
  }

  /** Every band in display order: the derived best-next row, then the fixed sequence. */
  private bands(): readonly StripOptionBand[] {
    if (!this.drawsBestNext) return this.bandSequence;
    const leading = toCandidateEntries(this.visibleCandidates().slice(0, kBestNextCandidateCount));
    return [{ key: kBestNextBandKey, entries: leading }, ...this.bandSequence];
  }

  /** The bands whose chips are rendered: the best-next row, plus the one open section. */
  openBands(): readonly StripOptionBand[] {
    return this.bands().filter((band) => band.key === kBestNextBandKey || band.key === this.openSectionKey);
  }

  /** Every rendered chip, in the order the highlight walks them. */
  options(): readonly StripOption[] {
    return visibleStripOptions(kStripId, this.openBands());
  }

  /** Where DOM focus belongs while the highlight rests where it does. */
  focusTarget(): StripFocusTarget {
    return decideStripFocusTarget(this.options(), this.state.cursor, this.state.highlightMode);
  }

  /** The chip drawn as highlighted, which is the chip Enter places. */
  highlightedOption(): StripOption | undefined {
    return highlightedStripOption(this.options(), this.state.cursor, this.leadCandidateKey());
  }

  /** The candidate the offering leads with, whose chip is highlighted before any arrow key. */
  leadCandidateKey(): string | undefined {
    return leadStripCandidate(this.visibleCandidates())?.key;
  }

  /** The cell the offering draws the highlight on while the cursor stands on none. */
  leadCursor(): StripCursor | undefined {
    return leadStripCursor(this.options(), this.leadCandidateKey());
  }

  /** The context this arming stands the keyboard in, derived as the strip derives it. */
  mode(): EditorMode {
    return deriveEditorMode({ arming: { boxIsShown: this.trayFilterShown } });
  }

  /** The tiles of `side`, by the id each one was registered under. */
  tileIds(side: RuleSide): string[] {
    return this.ruleDef
      .side(side)
      .tiles()
      .toArray()
      .map((tileDef) => tileDef.tileId);
  }

  /** Type `word` a character at a time, as the filter box reports its own content. */
  typeWord(word: string): void {
    for (let length = 1; length <= word.length; length++) {
      this.press({ kind: "text", text: word.slice(0, length) });
    }
  }

  /** Feed one token through the model, apply what it asks for, and return the effects of this press. */
  press(token: StripInputToken): readonly StripInputEffect[] {
    const outcome = reduceStripInput(this.state, token, this.facts());
    this.state = outcome.state;
    for (const effect of outcome.effects) {
      this.log.push(effect);
      this.apply(effect);
    }
    return outcome.effects;
  }

  /** The facts of the moment, read the way the strip reads them. */
  facts(): StripInputFacts {
    const visible = this.visibleCandidates();
    const activeOption = this.highlightedOption();
    return {
      highlightedCandidate: visible.find((candidate) => candidate.key === activeOption?.candidateKey),
      highlightedCommand: undefined,
      leadCursor: this.leadCursor(),
      options: this.options(),
      cellGeometry: this.layOutGrid(),
    };
  }

  /**
   * Synthetic layout for the offering's grid: the best-next chips wrapped
   * `bestNextPerRow` to a row, then each section's heading on a row of its own,
   * followed by the chips it heads while that section is open. A heading spans
   * the panel, so its center sits to the right of the chips beside it.
   */
  private layOutGrid(): StripCellGeometry[] {
    const cells: StripCellGeometry[] = [];
    let row = 0;
    const addChips = (bandKey: string, entries: readonly CandidateEntry[], perRow: number) => {
      for (const [index, entry] of entries.entries()) {
        const column = index % perRow;
        if (index > 0 && column === 0) row += 1;
        cells.push({
          cursor: { kind: "chip", optionId: stripOptionId(kStripId, bandKey, entry.candidate.key) },
          left: column * 100,
          width: 90,
          top: row * 40,
        });
      }
      row += 1;
    };
    for (const band of this.bands()) {
      if (band.entries.length === 0) continue;
      if (band.key === kBestNextBandKey) {
        addChips(band.key, band.entries, this.bestNextPerRow ?? band.entries.length);
        continue;
      }
      cells.push({ cursor: { kind: "heading", sectionKey: band.key }, left: 0, width: 400, top: row * 40 });
      row += 1;
      if (band.key === this.openSectionKey) addChips(band.key, band.entries, band.entries.length);
    }
    return cells;
  }

  /** Carry out one effect. */
  private apply(effect: StripInputEffect): void {
    switch (effect.kind) {
      case "place-tile":
        // The trace stands no create dialog, so a deferring candidate places nothing.
        if (tileDefersToCreateDialog(effect.candidate.tileDef)) return;
        this.ruleDef.side(this.armedSide).appendTile(effect.candidate.tileDef);
        return;
      case "delete-tile":
        this.ruleDef.side(effect.tile.side).removeTileAtIndex(effect.tile.tileIndex);
        return;
      // Text given to the box shows it, as the strip's own driver shows it.
      case "set-filter":
        if (effect.text.length > 0) this.trayFilterShown = true;
        return;
      case "open-section":
        this.openSectionKey = effect.sectionKey;
        return;
      case "close-section":
        if (this.openSectionKey === effect.sectionKey) this.openSectionKey = null;
        return;
      case "close-strip":
        this.closed = true;
        return;
      default:
        return;
    }
  }
}

const consumeKey: StripInputEffect = { kind: "consume-key" };
const typingFocus: StripInputEffect = { kind: "move-focus", target: { kind: "input" }, keepScroll: false };
const settledFocus: StripInputEffect = { kind: "move-focus", target: { kind: "input" }, keepScroll: true };
const clearHighlight: StripInputEffect = { kind: "highlight", cursor: undefined, mode: "typing" };

/** The cursor standing on the chip `optionId`. */
function chipAt(optionId: string): StripCursor {
  return { kind: "chip", optionId };
}

/** The cursor standing on the accordion heading of `sectionKey`. */
function headingAt(sectionKey: string): StripCursor {
  return { kind: "heading", sectionKey };
}

/** The effects every placement asks for. */
function placementEffects(candidate: StripCandidate): readonly StripInputEffect[] {
  return [
    consumeKey,
    { kind: "place-tile", candidate },
    { kind: "announce-placement", label: candidate.label },
    clearHighlight,
    settledFocus,
  ];
}

/** Every place-tile effect of `log`, in order, by the candidate key it placed. */
function placedKeys(log: readonly StripInputEffect[]): string[] {
  return log.filter((effect) => effect.kind === "place-tile").map((effect) => effect.candidate.key);
}

describe("typing into the filter box", () => {
  /**
   * An offering that holds every chip a typed character could reach: an
   * operator reached through its symbol, a grouping bracket, a sensor, and the
   * factories that create numbers, texts and variables.
   */
  function fullOffering(): StripCandidate[] {
    return [
      candidateOf(makeSensorTile("strip-trace-type-plus"), "plus"),
      candidateOf(makeSensorTile("strip-trace-type-paren"), "("),
      candidateOf(makeSensorTile("strip-trace-type-see"), "see"),
      numberFactoryCandidate(),
      textFactoryCandidate(),
      variableFactoryCandidate(),
    ];
  }

  test("Space, a comma, a period, a quote, a bracket, a plus and a digit are text of the filter", () => {
    for (const typed of [" ", ",", ".", '"', "(", "+", "7", "see ", "see,", "1.", "(see", "1+3"]) {
      const offering = fullOffering();
      const trace = new StripTrace({ offeringFor: () => offering, drawsBestNext: true });
      assert.ok(trace.leadCandidateKey(), "the offering leads with a chip a commit would place");

      trace.typeWord(typed);

      assert.equal(trace.state.filter, typed, JSON.stringify(typed));
      assert.deepEqual(placedKeys(trace.log), [], `${JSON.stringify(typed)} places nothing`);
      assert.ok(
        trace.log.every((effect) => effect.kind === "set-filter" || effect.kind === "highlight"),
        `${JSON.stringify(typed)} only edits the text`
      );
      assert.equal(trace.closed, false);
    }
  });

  test("the keys that type or edit the text are the box's own, so no token stands for them", () => {
    for (const key of [" ", ",", ".", '"', "(", "+", "7", "$", "a", "Home", "End", "Delete"]) {
      assert.equal(stripTokenForKey(key, "filter", false), undefined, JSON.stringify(key));
    }
  });

  test("typed digits, a $name and an unknown word offer no chip, so Enter places nothing", () => {
    for (const typed of ["42", "$speedy", "zzqx"]) {
      const offering = fullOffering();
      const trace = new StripTrace({ offeringFor: () => offering, drawsBestNext: true });
      trace.typeWord(typed);

      assert.equal(trace.leadCandidateKey(), undefined, `${typed} leads with no chip`);
      assert.equal(trace.highlightedOption(), undefined, `${typed} highlights nothing`);
      assert.deepEqual(trace.press({ kind: "enter", from: "filter" }), [], `${typed}: Enter does nothing`);
      assert.deepEqual(placedKeys(trace.log), []);
    }
  });

  test("backspace on a band's chips edits the filter text and hands the keyboard back", () => {
    const see = candidateOf(makeSensorTile("strip-trace-band-see"), "see");
    const trace = new StripTrace({ offeringFor: () => [see] });
    trace.typeWord("se");

    assert.deepEqual(trace.press({ kind: "backspace", from: "band" }), [
      typingFocus,
      consumeKey,
      { kind: "set-filter", text: "s" },
      clearHighlight,
    ]);
    assert.equal(trace.state.filter, "s");
  });

  test("backspace in the box is the box's own edit", () => {
    const trace = new StripTrace();
    trace.typeWord("se");
    assert.deepEqual(trace.press({ kind: "backspace", from: "filter" }), []);
  });
});

describe("the insertion chord in the box", () => {
  test("Cmd/Ctrl+Enter is no token on the box or a band, so it places nothing with a chip highlighted", () => {
    const see = candidateOf(makeSensorTile("strip-trace-chord-see"), "see");
    const trace = new StripTrace({ offeringFor: () => [see], drawsBestNext: true });
    assert.ok(trace.highlightedOption(), "a chip stands highlighted");

    for (const surface of ["filter", "band"] as const) {
      assert.equal(stripTokenForKey("Enter", surface, true), undefined, `${surface}: the chord is no token`);
      assert.deepEqual(stripTokenForKey("Enter", surface, false), { kind: "enter", from: surface });
    }
  });
});

describe("taking out the tile the position stands on", () => {
  test("Delete in the tray removes the tile and arms the gap it left", () => {
    const trace = new StripTrace({ whenTiles: 2 });
    const remaining = trace.tileIds(RuleSide.When)[0];
    const tile: PlacedTile = { side: RuleSide.When, tileIndex: 1 };
    const token = stripTrayToken("Delete", "tray-armed", tile, "");
    assert.ok(token, "Delete in the tray names the tile the position stands on");

    assert.deepEqual(trace.press(token), [
      consumeKey,
      { kind: "delete-tile", tile },
      { kind: "arm-gap", gap: { side: RuleSide.When, tileIndex: 1 } },
    ]);
    assert.deepEqual(trace.tileIds(RuleSide.When), [remaining]);
  });

  test("the removal reads the same whether or not the position offers a tile", () => {
    const outcomes = [[], [candidateOf(makeSensorTile("strip-trace-removal-offer"), "offer")]].map((offering) => {
      const trace = new StripTrace({ whenTiles: 1, offeringFor: () => offering });
      const pressed = trace.press({ kind: "delete-tile", tile: { side: RuleSide.When, tileIndex: 0 } });
      return { pressed, tileCount: trace.tileIds(RuleSide.When).length };
    });
    assert.deepEqual(outcomes[1], outcomes[0]);
    assert.equal(outcomes[0].tileCount, 0);
  });

  test("Backspace and Escape read the same whether or not the position offers a tile", () => {
    const outcomes = [[], [candidateOf(makeSensorTile("strip-trace-escape-offer"), "offer")]].map((offering) => {
      const trace = new StripTrace({ whenTiles: 1, offeringFor: () => offering });
      const backspace = trace.press({ kind: "backspace", from: "filter" });
      const escaped = trace.press({ kind: "escape" });
      return { backspace, escaped, closed: trace.closed, tileCount: trace.tileIds(RuleSide.When).length };
    });
    assert.deepEqual(outcomes[1], outcomes[0]);
    assert.deepEqual(outcomes[1].escaped, [consumeKey, { kind: "close-strip" }]);
    assert.equal(outcomes[1].closed, true, "Escape closes the strip");
  });
});

describe("a candidate that opens a create dialog", () => {
  /** A trace whose filter text has narrowed the offering to the core text literal factory. */
  function factoryTrace(): { trace: StripTrace; factory: StripCandidate } {
    const factory = textFactoryCandidate();
    const trace = new StripTrace({ whenTiles: 2, offeringFor: () => [factory], drawsBestNext: true });
    trace.typeWord("text");
    return { trace, factory };
  }

  test("Enter asks for the dialog alone, leaving the rule as it stands", () => {
    const { trace, factory } = factoryTrace();

    assert.deepEqual(trace.press({ kind: "enter", from: "filter" }), [
      consumeKey,
      { kind: "place-tile", candidate: factory },
      clearHighlight,
    ]);
    assert.equal(trace.tileIds(RuleSide.When).length, 2);
    assert.equal(trace.state.filter, "");
  });

  test("a tap on its chip asks for the dialog on the same terms", () => {
    const { trace, factory } = factoryTrace();

    assert.deepEqual(trace.press({ kind: "candidate-tapped", candidate: factory }), [
      consumeKey,
      { kind: "place-tile", candidate: factory },
      clearHighlight,
    ]);
    assert.equal(trace.tileIds(RuleSide.When).length, 2);
  });
});

describe("stepping the armed rule", () => {
  const stepDown: StripInputToken = { kind: "move-rule", direction: "down" };

  test("asks for the step and nothing else, and the strip carries on", () => {
    const trace = new StripTrace({ whenTiles: 1 });
    const before = trace.state;

    assert.deepEqual(trace.press(stepDown), [consumeKey, { kind: "move-rule", direction: "down" }]);
    assert.equal(trace.closed, false);
    assert.deepEqual(trace.state, before);
  });

  test("leaves the filter text and the offering's cursor where they stand", () => {
    const see = candidateOf(makeSensorTile("move-trace-see"), "see");
    const seed = candidateOf(makeSensorTile("move-trace-seed"), "seed");
    const trace = new StripTrace({
      offeringFor: () => [see, seed],
      whenTiles: 1,
      drawsBestNext: true,
      bestNextPerRow: 1,
    });
    trace.typeWord("se");
    trace.press({ kind: "arrow", direction: "down", from: "filter" });
    const cursor = trace.state.cursor;
    assert.ok(cursor !== undefined);

    trace.press({ kind: "move-rule", direction: "indent" });

    assert.equal(trace.state.filter, "se");
    assert.deepEqual(trace.state.cursor, cursor);
    assert.equal(trace.closed, false);
    assert.equal(trace.tileIds(RuleSide.When).length, 1);
  });
});

describe("browsing the offering as one grid", () => {
  /** A best-next row of two chips, wrapped one to a row, over a closed section holding a third. */
  function browsingTrace(): { trace: StripTrace; best: StripCandidate[]; sectioned: StripCandidate } {
    const first = candidateOf(makeSensorTile("strip-trace-browse-one"), "one");
    const second = candidateOf(makeSensorTile("strip-trace-browse-two"), "two");
    const sectioned = candidateOf(makeSensorTile("strip-trace-browse-three"), "three");
    const trace = new StripTrace({
      offeringFor: () => [first, second, sectioned],
      bandSequence: [
        { key: kBestNextBandKey, entries: toCandidateEntries([first, second]) },
        { key: kSectionBandKey, entries: toCandidateEntries([sectioned]) },
      ],
      bestNextPerRow: 1,
    });
    return { trace, best: [first, second], sectioned };
  }

  /**
   * A best-next row of two chips, wrapped one to a row, over two closed
   * sections, each holding one of its own.
   */
  function twoSectionTrace(): {
    trace: StripTrace;
    best: StripCandidate[];
    first: StripCandidate;
    second: StripCandidate;
  } {
    const lead = candidateOf(makeSensorTile("strip-trace-grid-lead"), "lead");
    const trailing = candidateOf(makeSensorTile("strip-trace-grid-trailing"), "trailing");
    const first = candidateOf(makeSensorTile("strip-trace-grid-first"), "first");
    const second = candidateOf(makeSensorTile("strip-trace-grid-second"), "second");
    const trace = new StripTrace({
      offeringFor: () => [lead, trailing, first, second],
      bandSequence: [
        { key: kBestNextBandKey, entries: toCandidateEntries([lead, trailing]) },
        { key: kSectionBandKey, entries: toCandidateEntries([first]) },
        { key: kSecondSectionBandKey, entries: toCandidateEntries([second]) },
      ],
      bestNextPerRow: 1,
    });
    return { trace, best: [lead, trailing], first, second };
  }

  /** The cursor standing on the chip that `candidate` renders as in the band `bandKey`. */
  function chipOf(bandKey: string, candidate: StripCandidate): StripCursor {
    return chipAt(stripOptionId(kStripId, bandKey, candidate.key));
  }

  /** The keys of the bands whose chips the offering draws. */
  function openBandKeys(trace: StripTrace): string[] {
    return trace.openBands().map((band) => band.key);
  }

  /** Open the section `sectionKey` from the heading the cursor stands on, and step into its chips. */
  function enterSection(trace: StripTrace, sectionKey: string): void {
    trace.press({ kind: "heading-arrow", direction: "right", sectionKey });
    trace.press({ kind: "heading-arrow", direction: "down", sectionKey });
  }

  /**
   * Walk down from the box onto the first section's heading: the first step off
   * the lead's row, the second off the best-next row under it.
   */
  function walkToFirstHeading(trace: StripTrace): void {
    trace.press({ kind: "arrow", direction: "down", from: "filter" });
    trace.press({ kind: "arrow", direction: "down", from: "filter" });
  }

  /** Walk down from the box into the first section's chips, opening that section on the way. */
  function browseFirstSection(trace: StripTrace): void {
    walkToFirstHeading(trace);
    enterSection(trace, kSectionBandKey);
  }

  test("down from a closed heading steps to the next heading, opening nothing on the way", () => {
    const { trace } = twoSectionTrace();
    walkToFirstHeading(trace);
    assert.deepEqual(trace.state.cursor, headingAt(kSectionBandKey));

    assert.deepEqual(trace.press({ kind: "heading-arrow", direction: "down", sectionKey: kSectionBandKey }), [
      { kind: "highlight", cursor: headingAt(kSecondSectionBandKey), mode: "browsing" },
      consumeKey,
    ]);
    assert.deepEqual(trace.state.cursor, headingAt(kSecondSectionBandKey));
    assert.deepEqual(openBandKeys(trace), [kBestNextBandKey], "no section was opened on the way");
  });

  test("right opens the section its heading names, and down then steps into its chips", () => {
    const { trace, sectioned } = browsingTrace();
    walkToFirstHeading(trace);

    assert.deepEqual(trace.press({ kind: "heading-arrow", direction: "right", sectionKey: kSectionBandKey }), [
      consumeKey,
      { kind: "open-section", sectionKey: kSectionBandKey },
    ]);
    assert.deepEqual(openBandKeys(trace), [kBestNextBandKey, kSectionBandKey]);
    assert.deepEqual(trace.state.cursor, headingAt(kSectionBandKey), "opening a section moves the cursor nowhere");

    assert.deepEqual(trace.press({ kind: "heading-arrow", direction: "down", sectionKey: kSectionBandKey }), [
      { kind: "highlight", cursor: chipOf(kSectionBandKey, sectioned), mode: "browsing" },
      consumeKey,
    ]);
    assert.deepEqual(trace.state.cursor, chipOf(kSectionBandKey, sectioned));
    assert.equal(trace.state.highlightMode, "browsing");
    assert.deepEqual(trace.focusTarget(), { kind: "band", bandKey: kSectionBandKey });
  });

  test("left closes the section its heading names, taking its chips out of the grid", () => {
    const { trace } = browsingTrace();
    walkToFirstHeading(trace);
    trace.press({ kind: "heading-arrow", direction: "right", sectionKey: kSectionBandKey });

    assert.deepEqual(trace.press({ kind: "heading-arrow", direction: "left", sectionKey: kSectionBandKey }), [
      consumeKey,
      { kind: "close-section", sectionKey: kSectionBandKey },
    ]);
    assert.deepEqual(openBandKeys(trace), [kBestNextBandKey]);
    assert.deepEqual(trace.state.cursor, headingAt(kSectionBandKey), "closing a section moves the cursor nowhere");

    assert.deepEqual(
      trace.press({ kind: "heading-arrow", direction: "down", sectionKey: kSectionBandKey }),
      [consumeKey],
      "the closed section draws no row below its heading"
    );
  });

  test("left on a closed heading leaves the section open elsewhere as it stands", () => {
    const { trace } = twoSectionTrace();
    walkToFirstHeading(trace);
    enterSection(trace, kSectionBandKey);
    trace.press({ kind: "arrow", direction: "down", from: "band" });
    assert.deepEqual(trace.state.cursor, headingAt(kSecondSectionBandKey));

    trace.press({ kind: "heading-arrow", direction: "left", sectionKey: kSecondSectionBandKey });

    assert.deepEqual(openBandKeys(trace), [kBestNextBandKey, kSectionBandKey]);
  });

  test("stepping down off a group's chips lands on the next group's heading, which opens into its own", () => {
    const { trace, first, second } = twoSectionTrace();
    walkToFirstHeading(trace);
    enterSection(trace, kSectionBandKey);
    assert.deepEqual(trace.state.cursor, chipOf(kSectionBandKey, first));

    assert.deepEqual(trace.press({ kind: "arrow", direction: "down", from: "band" }), [
      { kind: "highlight", cursor: headingAt(kSecondSectionBandKey), mode: "browsing" },
      consumeKey,
    ]);
    assert.deepEqual(trace.focusTarget(), { kind: "heading", sectionKey: kSecondSectionBandKey });

    enterSection(trace, kSecondSectionBandKey);
    assert.deepEqual(trace.state.cursor, chipOf(kSecondSectionBandKey, second));
    assert.deepEqual(trace.focusTarget(), { kind: "band", bandKey: kSecondSectionBandKey });
  });

  test("stepping up from a section's chips lands on that section's own heading", () => {
    const { trace } = browsingTrace();
    browseFirstSection(trace);

    assert.deepEqual(trace.press({ kind: "arrow", direction: "up", from: "band" }), [
      { kind: "highlight", cursor: headingAt(kSectionBandKey), mode: "browsing" },
      consumeKey,
    ]);
    assert.deepEqual(trace.focusTarget(), { kind: "heading", sectionKey: kSectionBandKey });
  });

  test("a cursor stepping onto a heading from the box takes the keyboard onto that heading", () => {
    const { trace } = browsingTrace();
    trace.press({ kind: "arrow", direction: "down", from: "filter" });
    assert.deepEqual(trace.focusTarget(), { kind: "input" });

    trace.press({ kind: "arrow", direction: "down", from: "filter" });
    assert.deepEqual(trace.state.cursor, headingAt(kSectionBandKey));
    assert.equal(trace.state.highlightMode, "browsing");
    assert.deepEqual(trace.focusTarget(), { kind: "heading", sectionKey: kSectionBandKey });
  });

  test("Enter on a browsed chip places it and hands the keyboard back to the filter box", () => {
    const { trace, sectioned } = browsingTrace();
    browseFirstSection(trace);

    assert.deepEqual(trace.press({ kind: "enter", from: "band" }), placementEffects(sectioned));
    assert.deepEqual(trace.focusTarget(), { kind: "input" });
  });

  test("a character typed while browsing a band hands the keyboard back without placing anything", () => {
    const { trace } = browsingTrace();
    browseFirstSection(trace);
    const cursor = trace.state.cursor;

    assert.deepEqual(trace.press({ kind: "printable" }), [typingFocus, { kind: "highlight", cursor, mode: "typing" }]);
    assert.deepEqual(placedKeys(trace.log), []);
    assert.deepEqual(trace.focusTarget(), { kind: "input" });
  });

  test("a character typed on a heading releases the cursor with the keyboard it was holding", () => {
    const { trace } = browsingTrace();
    trace.press({ kind: "arrow", direction: "down", from: "filter" });
    trace.press({ kind: "arrow", direction: "down", from: "filter" });
    assert.deepEqual(trace.state.cursor, headingAt(kSectionBandKey));

    assert.deepEqual(trace.press({ kind: "printable" }), [typingFocus, clearHighlight]);
    assert.equal(trace.state.cursor, undefined);
    assert.deepEqual(trace.focusTarget(), { kind: "input" });
  });

  test("Backspace on a heading edits the filter text and hands the keyboard back", () => {
    const { trace } = browsingTrace();
    trace.typeWord("on");
    trace.press({ kind: "arrow", direction: "down", from: "filter" });
    trace.press({ kind: "arrow", direction: "down", from: "filter" });
    assert.deepEqual(trace.state.cursor, headingAt(kSectionBandKey));

    assert.deepEqual(trace.press({ kind: "backspace", from: "heading" }), [
      typingFocus,
      consumeKey,
      { kind: "set-filter", text: "o" },
      clearHighlight,
    ]);
    assert.equal(trace.state.filter, "o");
    assert.equal(trace.state.cursor, undefined);
  });

  test("one vertical arrow steps the highlight off the chip the offering leads with", () => {
    const { trace, best } = browsingTrace();
    assert.equal(trace.state.cursor, undefined, "the offering stands the cursor on no cell");
    assert.deepEqual(trace.leadCursor(), chipOf(kBestNextBandKey, best[0]), "and highlights the lead's chip");

    assert.deepEqual(trace.press({ kind: "arrow", direction: "down", from: "filter" }), [
      { kind: "highlight", cursor: chipOf(kBestNextBandKey, best[1]), mode: "typing" },
      typingFocus,
      consumeKey,
    ]);
    assert.deepEqual(trace.state.cursor, chipOf(kBestNextBandKey, best[1]), "one press moves the highlight");
  });

  test("Enter places the highlighted chip both before the first vertical arrow and after it", () => {
    const { trace, best } = browsingTrace();
    assert.deepEqual(trace.press({ kind: "enter", from: "filter" }), placementEffects(best[0]), "the lead's chip");

    const stepped = browsingTrace();
    stepped.trace.press({ kind: "arrow", direction: "down", from: "filter" });
    assert.deepEqual(
      stepped.trace.press({ kind: "enter", from: "filter" }),
      placementEffects(stepped.best[1]),
      "the chip stepped to"
    );
  });

  test("the vertical arrows steer the offering from either surface", () => {
    for (const from of ["filter", "band"] as const) {
      for (const direction of ["down", "up"] as const) {
        const { trace } = browsingTrace();
        // Up steers from inside the offering, which a step down enters.
        if (direction === "up") trace.press({ kind: "arrow", direction: "down", from: "filter" });
        const pressed = trace.press({ kind: "arrow", direction, from });
        assert.ok(pressed.length > 0, `${direction} from ${from} steers the offering`);
      }
    }
  });

  test("stepping up from the top row hands the keyboard back to the box", () => {
    const { trace, best } = browsingTrace();
    trace.press({ kind: "arrow", direction: "down", from: "filter" });
    trace.press({ kind: "arrow", direction: "up", from: "filter" });
    assert.deepEqual(trace.state.cursor, chipOf(kBestNextBandKey, best[0]), "the cursor stands on the top row");

    assert.deepEqual(trace.press({ kind: "arrow", direction: "up", from: "filter" }), [
      consumeKey,
      clearHighlight,
      typingFocus,
    ]);
    assert.equal(trace.state.cursor, undefined);
    assert.equal(trace.state.highlightMode, "typing");
    assert.deepEqual(trace.focusTarget(), { kind: "input" });
    assert.deepEqual(placedKeys(trace.log), []);
  });

  test("stepping up walks every row of the grid and leaves the offering from the first", () => {
    const { trace, best } = browsingTrace();
    browseFirstSection(trace);

    trace.press({ kind: "arrow", direction: "up", from: "band" });
    assert.deepEqual(trace.state.cursor, headingAt(kSectionBandKey));

    trace.press({ kind: "heading-arrow", direction: "up", sectionKey: kSectionBandKey });
    assert.deepEqual(trace.state.cursor, chipOf(kBestNextBandKey, best[1]));

    trace.press({ kind: "arrow", direction: "up", from: "band" });
    assert.deepEqual(trace.state.cursor, chipOf(kBestNextBandKey, best[0]));

    trace.press({ kind: "arrow", direction: "up", from: "band" });
    assert.equal(trace.state.cursor, undefined);
    assert.deepEqual(trace.focusTarget(), { kind: "input" });
  });

  test("the bottom row of the grid has no row below it, and the key stops there", () => {
    const { trace, sectioned } = browsingTrace();
    browseFirstSection(trace);

    assert.deepEqual(trace.press({ kind: "arrow", direction: "down", from: "band" }), [consumeKey]);
    assert.deepEqual(trace.state.cursor, chipOf(kSectionBandKey, sectioned));
    assert.deepEqual(trace.focusTarget(), { kind: "band", bandKey: kSectionBandKey });
  });

  test("the last chip has none after it, and the key stops there", () => {
    const { trace, sectioned } = browsingTrace();
    browseFirstSection(trace);
    assert.deepEqual(trace.state.cursor, chipOf(kSectionBandKey, sectioned));

    assert.deepEqual(trace.press({ kind: "arrow", direction: "right", from: "band" }), [consumeKey]);
    assert.deepEqual(trace.state.cursor, chipOf(kSectionBandKey, sectioned));
  });

  test("the first chip has none before it, and the key stops there", () => {
    const { trace, best } = browsingTrace();
    trace.press({ kind: "arrow", direction: "down", from: "filter" });
    trace.press({ kind: "arrow", direction: "up", from: "filter" });
    assert.deepEqual(trace.state.cursor, chipOf(kBestNextBandKey, best[0]));

    assert.deepEqual(trace.press({ kind: "arrow", direction: "left", from: "filter" }), [consumeKey]);
    assert.deepEqual(trace.state.cursor, chipOf(kBestNextBandKey, best[0]));
  });

  test("arrowing up from a lead standing on the grid's first row reaches no cell", () => {
    const { trace, best } = twoSectionTrace();
    assert.deepEqual(trace.leadCursor(), chipOf(kBestNextBandKey, best[0]), "the lead stands on the first row");

    assert.deepEqual(trace.press({ kind: "arrow", direction: "up", from: "filter" }), []);
    assert.equal(trace.state.cursor, undefined);
    assert.deepEqual(trace.focusTarget(), { kind: "input" });
  });

  test("the grid is entered a row past the lead again after leaving it, and walks down to a stop", () => {
    const { trace, best, first, second } = twoSectionTrace();
    trace.press({ kind: "arrow", direction: "down", from: "filter" });
    assert.deepEqual(trace.state.cursor, chipOf(kBestNextBandKey, best[1]));

    trace.press({ kind: "arrow", direction: "up", from: "filter" });
    assert.deepEqual(trace.state.cursor, chipOf(kBestNextBandKey, best[0]), "the lead's own row");
    trace.press({ kind: "arrow", direction: "up", from: "filter" });
    assert.equal(trace.state.cursor, undefined, "the offering is left for the box");

    trace.press({ kind: "arrow", direction: "down", from: "filter" });
    assert.deepEqual(trace.state.cursor, chipOf(kBestNextBandKey, best[1]), "re-entry steps from the lead again");

    trace.press({ kind: "arrow", direction: "down", from: "filter" });
    assert.deepEqual(trace.state.cursor, headingAt(kSectionBandKey));

    enterSection(trace, kSectionBandKey);
    assert.deepEqual(trace.state.cursor, chipOf(kSectionBandKey, first));

    trace.press({ kind: "arrow", direction: "down", from: "band" });
    assert.deepEqual(trace.state.cursor, headingAt(kSecondSectionBandKey));

    enterSection(trace, kSecondSectionBandKey);
    assert.deepEqual(trace.state.cursor, chipOf(kSecondSectionBandKey, second));

    assert.deepEqual(trace.press({ kind: "arrow", direction: "down", from: "band" }), [consumeKey]);
    assert.deepEqual(trace.state.cursor, chipOf(kSecondSectionBandKey, second), "the last row stands where it is");
  });

  test("the walk back up leaves the offering from the first row instead of reaching the last", () => {
    const { trace, first } = twoSectionTrace();
    walkToFirstHeading(trace);
    enterSection(trace, kSectionBandKey);
    assert.deepEqual(trace.state.cursor, chipOf(kSectionBandKey, first));

    trace.press({ kind: "arrow", direction: "up", from: "band" });
    assert.deepEqual(trace.state.cursor, headingAt(kSectionBandKey));

    trace.press({ kind: "heading-arrow", direction: "up", sectionKey: kSectionBandKey });
    assert.ok(trace.state.cursor, "the row above the heading is the best-next row");

    trace.press({ kind: "arrow", direction: "up", from: "band" });
    trace.press({ kind: "arrow", direction: "up", from: "band" });
    assert.equal(trace.state.cursor, undefined, "the first row leaves the offering");
    assert.deepEqual(trace.focusTarget(), { kind: "input" });

    assert.deepEqual(
      trace.press({ kind: "arrow", direction: "up", from: "filter" }),
      [],
      "and up again reaches nothing"
    );
    assert.equal(trace.state.cursor, undefined);
  });

  test("the filter text survives the trip into the offering and back", () => {
    const { trace } = browsingTrace();
    trace.typeWord("on");

    trace.press({ kind: "arrow", direction: "down", from: "filter" });
    assert.ok(trace.state.cursor, "the cursor stands on a chip");
    trace.press({ kind: "arrow", direction: "up", from: "filter" });
    trace.press({ kind: "arrow", direction: "up", from: "filter" });

    assert.equal(trace.state.filter, "on");
    assert.equal(trace.state.cursor, undefined);
  });

  test("the keyboard leaving the band releases the chip it was browsing", () => {
    const { trace } = browsingTrace();
    browseFirstSection(trace);
    assert.ok(trace.state.cursor, "the cursor stands on a chip");

    assert.deepEqual(trace.press({ kind: "focus-lost", leftStrip: false }), [clearHighlight]);
    assert.equal(trace.state.cursor, undefined);
    assert.equal(trace.state.highlightMode, "typing");
    assert.deepEqual(trace.focusTarget(), { kind: "input" });
  });

  test("the keyboard leaving a heading releases the cursor standing on it", () => {
    const { trace } = browsingTrace();
    trace.press({ kind: "arrow", direction: "down", from: "filter" });
    trace.press({ kind: "arrow", direction: "down", from: "filter" });
    assert.deepEqual(trace.state.cursor, headingAt(kSectionBandKey));

    assert.deepEqual(trace.press({ kind: "focus-lost", leftStrip: false }), [clearHighlight]);
    assert.equal(trace.state.cursor, undefined);
    assert.deepEqual(trace.focusTarget(), { kind: "input" });
  });

  test("the horizontal arrows walk the chips while the keyboard is in the band, and from the lead once it has left", () => {
    const { trace, best } = browsingTrace();
    browseFirstSection(trace);
    assert.deepEqual(trace.focusTarget(), { kind: "band", bandKey: kSectionBandKey });

    trace.press({ kind: "arrow", direction: "left", from: "band" });
    assert.deepEqual(trace.state.cursor, chipOf(kBestNextBandKey, best[1]));

    trace.press({ kind: "focus-lost", leftStrip: false });

    assert.deepEqual(trace.press({ kind: "arrow", direction: "right", from: "filter" }), [
      { kind: "highlight", cursor: chipOf(kBestNextBandKey, best[1]), mode: "typing" },
      typingFocus,
      consumeKey,
    ]);
  });

  test("the keyboard leaving with the cursor nowhere asks for nothing", () => {
    const { trace } = browsingTrace();

    assert.deepEqual(trace.press({ kind: "focus-lost", leftStrip: false }), []);
    assert.equal(trace.state.cursor, undefined);
  });

  test("a cursor the box itself held is released when the keyboard leaves the box", () => {
    const { trace } = browsingTrace();
    trace.typeWord("on");
    trace.press({ kind: "arrow", direction: "down", from: "filter" });
    assert.ok(trace.state.cursor, "the cursor stands on a chip with the keyboard still in the box");

    assert.deepEqual(trace.press({ kind: "focus-lost", leftStrip: false }), [clearHighlight]);
    assert.equal(trace.state.cursor, undefined);
    assert.equal(trace.state.filter, "on", "the filter text stands");
    assert.deepEqual(placedKeys(trace.log), [], "and nothing was placed");
  });

  test("they walk the chips again once the cursor stands on one", () => {
    const { trace, best } = browsingTrace();
    trace.press({ kind: "arrow", direction: "down", from: "filter" });
    trace.press({ kind: "arrow", direction: "up", from: "filter" });
    assert.deepEqual(trace.state.cursor, chipOf(kBestNextBandKey, best[0]));

    assert.deepEqual(trace.press({ kind: "arrow", direction: "right", from: "filter" }), [
      { kind: "highlight", cursor: chipOf(kBestNextBandKey, best[1]), mode: "typing" },
      typingFocus,
      consumeKey,
    ]);
  });

  describe("the keyboard leaving the strip", () => {
    test("releases the chip it was browsing and closes the offering behind it", () => {
      const { trace } = browsingTrace();
      browseFirstSection(trace);
      assert.ok(trace.state.cursor, "the cursor stands on a chip");

      assert.deepEqual(trace.press({ kind: "focus-lost", leftStrip: true }), [clearHighlight, { kind: "close-strip" }]);
      assert.equal(trace.state.cursor, undefined);
      assert.equal(trace.closed, true);
    });

    test("closes the offering from a place holding no cursor at all", () => {
      const { trace } = browsingTrace();

      assert.deepEqual(trace.press({ kind: "focus-lost", leftStrip: true }), [{ kind: "close-strip" }]);
      assert.equal(trace.closed, true);
    });

    test("leaves nothing placed and the filter text standing", () => {
      const { trace } = browsingTrace();
      trace.typeWord("on");

      trace.press({ kind: "focus-lost", leftStrip: true });
      assert.equal(trace.state.filter, "on");
      assert.deepEqual(placedKeys(trace.log), []);
    });

    test("a move within the strip releases the cursor and leaves the offering open", () => {
      const { trace } = browsingTrace();
      browseFirstSection(trace);

      assert.deepEqual(trace.press({ kind: "focus-lost", leftStrip: false }), [clearHighlight]);
      assert.equal(trace.closed, false);
      assert.deepEqual(trace.focusTarget(), { kind: "input" });
    });
  });
});

describe("walking the best-next row's chips", () => {
  /**
   * A strip armed over two chips drawn on one row, the way the strip draws its
   * best-next row.
   */
  function trayTrace(): { trace: StripTrace; chips: StripCandidate[] } {
    const first = candidateOf(makeSensorTile(`strip-tray-walk-one-${nextFnId}`), "one");
    const second = candidateOf(makeSensorTile(`strip-tray-walk-two-${nextFnId}`), "two");
    const trace = new StripTrace({
      whenTiles: 1,
      drawsBestNext: true,
      offeringFor: () => [first, second],
    });
    return { trace, chips: [first, second] };
  }

  /** The cursor standing on the chip `candidate` renders as in the best-next row. */
  function bestChip(candidate: StripCandidate): StripCursor {
    return chipAt(stripOptionId(kStripId, kBestNextBandKey, candidate.key));
  }

  test("the arming opens with the highlight on the lead and the cursor nowhere", () => {
    const { trace, chips } = trayTrace();

    assert.equal(trace.mode(), "tray-armed");
    assert.equal(trace.state.cursor, undefined);
    assert.deepEqual(trace.leadCursor(), bestChip(chips[0]));
  });

  test("one horizontal arrow steps the highlight off the chip the offering leads with", () => {
    const { trace, chips } = trayTrace();

    assert.deepEqual(trace.press({ kind: "arrow", direction: "right", from: "filter" }), [
      { kind: "highlight", cursor: bestChip(chips[1]), mode: "typing" },
      typingFocus,
      consumeKey,
    ]);
    assert.deepEqual(trace.state.cursor, bestChip(chips[1]), "one press moves the highlight");
  });

  test("the arrow back walks to the chip the lead stood on", () => {
    const { trace, chips } = trayTrace();
    trace.press({ kind: "arrow", direction: "right", from: "filter" });

    assert.deepEqual(trace.press({ kind: "arrow", direction: "left", from: "filter" }), [
      { kind: "highlight", cursor: bestChip(chips[0]), mode: "typing" },
      typingFocus,
      consumeKey,
    ]);
    assert.deepEqual(trace.state.cursor, bestChip(chips[0]));
  });

  test("the lead has no chip before it, and the key reaches none", () => {
    const { trace, chips } = trayTrace();

    assert.deepEqual(trace.press({ kind: "arrow", direction: "left", from: "filter" }), []);
    assert.equal(trace.state.cursor, undefined);
    assert.deepEqual(trace.leadCursor(), bestChip(chips[0]), "the highlight stands where it was");
  });

  test("the last chip has none after it, and the key stops there", () => {
    const { trace, chips } = trayTrace();
    trace.press({ kind: "arrow", direction: "right", from: "filter" });

    assert.deepEqual(trace.press({ kind: "arrow", direction: "right", from: "filter" }), [consumeKey]);
    assert.deepEqual(trace.state.cursor, bestChip(chips[1]));
  });

  test("the arrows step from the lead once the tray's box stands open too", () => {
    const { trace, chips } = trayTrace();
    trace.typeWord("o");
    assert.equal(trace.mode(), "tray-filtering", "text given to the box shows it");
    assert.deepEqual(trace.leadCursor(), bestChip(chips[0]));

    assert.deepEqual(trace.press({ kind: "arrow", direction: "right", from: "filter" }), [
      { kind: "highlight", cursor: bestChip(chips[1]), mode: "typing" },
      typingFocus,
      consumeKey,
    ]);
    assert.deepEqual(trace.state.cursor, bestChip(chips[1]));
  });

  test("Enter places the highlighted chip both before the first horizontal arrow and after it", () => {
    const { trace, chips } = trayTrace();
    assert.deepEqual(trace.press({ kind: "enter", from: "filter" }), placementEffects(chips[0]), "the lead's chip");
    assert.deepEqual(trace.tileIds(RuleSide.When).slice(-1), [chips[0].key]);

    const stepped = trayTrace();
    stepped.trace.press({ kind: "arrow", direction: "right", from: "filter" });
    assert.deepEqual(
      stepped.trace.press({ kind: "enter", from: "filter" }),
      placementEffects(stepped.chips[1]),
      "the chip stepped to"
    );
    assert.deepEqual(stepped.trace.tileIds(RuleSide.When).slice(-1), [stepped.chips[1].key]);
  });

  test("the vertical arrows step from the lead too, onto the row below it", () => {
    const first = candidateOf(makeSensorTile(`strip-tray-rows-one-${nextFnId}`), "one");
    const second = candidateOf(makeSensorTile(`strip-tray-rows-two-${nextFnId}`), "two");
    const trace = new StripTrace({
      whenTiles: 1,
      drawsBestNext: true,
      bestNextPerRow: 1,
      offeringFor: () => [first, second],
    });

    trace.press({ kind: "arrow", direction: "down", from: "filter" });
    assert.deepEqual(trace.state.cursor, bestChip(second));
  });
});

describe("the token vocabulary", () => {
  test("the filter box's structural keys map to their own tokens", () => {
    assert.deepEqual(stripTokenForKey("Enter", "filter", false), { kind: "enter", from: "filter" });
    assert.deepEqual(stripTokenForKey("Backspace", "filter", false), { kind: "backspace", from: "filter" });
    assert.deepEqual(stripTokenForKey("Escape", "filter", false), { kind: "escape" });
    assert.deepEqual(stripTokenForKey("ArrowDown", "filter", false), {
      kind: "arrow",
      direction: "down",
      from: "filter",
    });
    assert.equal(stripTokenForKey("a", "filter", false), undefined);
  });

  test("the command modifier leaves every key but the arrows and Enter reading as it does without it", () => {
    assert.equal(stripTokenForKey("Enter", "close", true), undefined);
    assert.equal(stripTokenForKey(".", "filter", true), undefined);
    assert.equal(stripTokenForKey(" ", "filter", true), undefined);
    assert.deepEqual(stripTokenForKey("Backspace", "filter", true), { kind: "backspace", from: "filter" });
    assert.deepEqual(stripTokenForKey("Escape", "filter", true), { kind: "escape" });
  });

  test("the command modifier turns the arrows into the rule's own steps, on every surface", () => {
    for (const surface of ["filter", "band", "close"] as const) {
      for (const [key, direction] of [
        ["ArrowUp", "up"],
        ["ArrowDown", "down"],
        ["ArrowLeft", "outdent"],
        ["ArrowRight", "indent"],
      ] as const) {
        assert.deepEqual(stripTokenForKey(key, surface, true), { kind: "move-rule", direction }, `${surface} ${key}`);
      }
      assert.deepEqual(stripTokenForKey("ArrowDown", surface, false), {
        kind: "arrow",
        direction: "down",
        from: surface,
      });
    }
  });

  test("a band hands every character typed on it to the filter box", () => {
    assert.deepEqual(stripTokenForKey(",", "band", false), { kind: "printable" });
    assert.deepEqual(stripTokenForKey(".", "band", false), { kind: "printable" });
    assert.deepEqual(stripTokenForKey(" ", "band", false), { kind: "printable" });
    assert.deepEqual(stripTokenForKey('"', "band", false), { kind: "printable" });
    assert.deepEqual(stripTokenForKey("Backspace", "band", false), { kind: "backspace", from: "band" });
    assert.equal(stripTokenForKey("F2", "band", false), undefined);
  });

  test("Tab belongs to the browser's focus order on every surface, so no state of the box claims it", () => {
    for (const surface of ["filter", "band", "close"] as const) {
      assert.equal(stripTokenForKey("Tab", surface, false), undefined, surface);
    }
  });

  test("the close button steers only the rows of chips", () => {
    assert.deepEqual(stripTokenForKey("ArrowUp", "close", false), { kind: "arrow", direction: "up", from: "close" });
    assert.equal(stripTokenForKey("Enter", "close", false), undefined);
    assert.equal(stripTokenForKey(" ", "close", false), undefined);
  });

  test("Home, End and Delete map to no token on any surface", () => {
    for (const surface of ["filter", "band", "close"] as const) {
      for (const key of ["Home", "End", "Delete"]) {
        assert.equal(stripTokenForKey(key, surface, false), undefined, `${surface} ${key}`);
      }
    }
  });

  test("an accordion heading answers every arrow, and leaves Enter to the button", () => {
    for (const [key, direction] of [
      ["ArrowDown", "down"],
      ["ArrowUp", "up"],
      ["ArrowRight", "right"],
      ["ArrowLeft", "left"],
    ] as const) {
      assert.deepEqual(stripHeadingToken(key, kSectionBandKey), {
        kind: "heading-arrow",
        direction,
        sectionKey: kSectionBandKey,
      });
    }
    assert.equal(stripHeadingToken("Enter", kSectionBandKey), undefined);
  });
});

describe("the chip the offering leads with", () => {
  /** A trace drawing its offering as the best-next row, the way the strip draws it. */
  function ledTrace(candidates: readonly StripCandidate[]): StripTrace {
    return new StripTrace({ whenTiles: 1, drawsBestNext: true, offeringFor: () => candidates });
  }

  /** The candidate key of the chip drawn as highlighted, or undefined when none is. */
  function highlightedKey(trace: StripTrace): string | undefined {
    return trace.highlightedOption()?.candidateKey;
  }

  test("the offering's first chip is highlighted with nothing typed, and Enter places it", () => {
    const see = candidateOf(makeSensorTile("strip-lead-see"), "see");
    const plant = candidateOf(makeSensorTile("strip-lead-plant"), "plant");
    const trace = ledTrace([see, plant]);

    assert.equal(highlightedKey(trace), see.key);
    assert.equal(trace.state.cursor, undefined, "the highlight rests without the cursor standing anywhere");

    assert.deepEqual(trace.press({ kind: "enter", from: "filter" }), placementEffects(see));
    assert.deepEqual(trace.tileIds(RuleSide.When).slice(-1), [see.key]);
  });

  test("the highlight follows the filter to the first match as the text narrows it", () => {
    const seek = candidateOf(makeSensorTile("strip-lead-seek"), "seek");
    const seed = candidateOf(makeSensorTile("strip-lead-seed"), "seed");
    const trace = ledTrace([seek, seed]);

    assert.equal(highlightedKey(trace), seek.key);
    trace.typeWord("se");
    assert.equal(highlightedKey(trace), seek.key, "the prefix leaves both, so the first match leads");
    trace.typeWord("seed");
    assert.equal(highlightedKey(trace), seed.key, "the narrowed offering leads with its own first match");

    assert.deepEqual(trace.press({ kind: "enter", from: "filter" }), placementEffects(seed));
  });

  test("a typed word matching nothing highlights no chip, and Enter does nothing", () => {
    const trace = ledTrace([variableFactoryCandidate()]);
    trace.typeWord("speedy");

    assert.equal(trace.options().length, 0, "the offering holds no chip");
    assert.equal(highlightedKey(trace), undefined);

    assert.deepEqual(trace.press({ kind: "enter", from: "filter" }), []);
    assert.equal(trace.tileIds(RuleSide.When).length, 1, "nothing was placed");
    assert.equal(trace.closed, false, "and the strip stands open");
  });
});

describe("escape", () => {
  test("clears the filter text before it closes the strip", () => {
    const trace = new StripTrace();
    trace.typeWord("se");

    assert.deepEqual(trace.press({ kind: "escape" }), [consumeKey, { kind: "set-filter", text: "" }, clearHighlight]);
    assert.equal(trace.closed, false);

    assert.deepEqual(trace.press({ kind: "escape" }), [consumeKey, { kind: "close-strip" }]);
    assert.equal(trace.closed, true);
  });
});
