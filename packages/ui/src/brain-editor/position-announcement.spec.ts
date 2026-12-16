/**
 * Pins how the offering's position row names the armed position: each kind of
 * position the picker can be armed at announces itself through its own catalog
 * entry, and every one of those entries is reached through the localizer with
 * the neighbouring tile's word carried as a named parameter.
 *
 * Structural assertions only. The localizer these renders run against answers
 * every lookup with a machine marker naming the entry it selected, so an
 * assertion names an entry with no English text in it. Announcement wording is
 * display prose and is never asserted.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import type { BrainServices } from "@wendoo/core/brain";
import { RuleSide } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import type { BrainRuleDef } from "@wendoo/core/brain/model";
import type { LocalizedValue, Localizer } from "@wendoo/core/localization";
import { createDefaultLocalizer } from "@wendoo/core/localization";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ArmedTargetMode, ArmedTileTarget } from "./ArmedTargetContext";
import type { StripEditPointBinding } from "./BrainCandidateStrip";
import { type BrainEditorConfig, BrainEditorProvider } from "./BrainEditorContext";
import type { CandidateStripState } from "./hooks/useCandidateStrip";
import { makeBrain, makeSensor, StripSurface } from "./test-only-rule-fixtures";

/** Context tag the offering files its own prose under. */
const kOfferingContext = "tile-offering";

/** Shape of every marker the spec's localizer answers with. */
const kMarkerPattern = /^\[\[\d+\]\]$/;

/** One lookup a render asked the localizer for, and the marker it answered with. */
interface TrCall {
  readonly source: string;
  readonly context?: string;
  readonly params?: Record<string, LocalizedValue>;
  /** The marker this lookup rendered as, which the markup carries verbatim. */
  readonly marker: string;
}

let services: BrainServices;

before(() => {
  services = __test__createBrainServices();
});

/** The marker each source and context pair has been answered with so far. */
const markers = new Map<string, string>();

/**
 * A localizer answering every lookup with a machine marker naming the entry it
 * selected: one marker per distinct source and context pair, stable across
 * every render of the spec, carrying none of the entry's text. Appends each
 * lookup to `calls`.
 */
function markerLocalizer(calls: TrCall[]): Localizer {
  const base = createDefaultLocalizer();
  return {
    locale: () => "marker",
    tr(source: string, params?: Record<string, LocalizedValue>, context?: string): string {
      const key = `${context ?? ""}|${source}`;
      let marker = markers.get(key);
      if (marker === undefined) {
        marker = `[[${markers.size}]]`;
        markers.set(key, marker);
      }
      calls.push({ source, context, params, marker });
      return marker;
    },
    list: (items, kind) => base.list(items, kind),
    compare: (a, b) => base.compare(a, b),
    foldForSearch: (text) => base.foldForSearch(text),
    sentenceCase: (text) => base.sentenceCase(text),
  };
}

/**
 * An open offering holding no candidates, which is all these renders need, with
 * `overrides` laid over it.
 */
function stripState(overrides: Partial<CandidateStripState> = {}): CandidateStripState {
  return {
    commands: [],
    runCommand: () => {},
    bestNext: [],
    sections: [],
    filter: "",
    panelStands: true,
    positionOffersTile: true,
    isUnknown: false,
    setFilter: () => {},
    commit: () => {},
    commitByKey: () => {},
    ...overrides,
  };
}

/** A position the picker is armed at: the side, the mode, and the tile index an insert or a replace names. */
interface ArmedPosition {
  readonly side: RuleSide;
  readonly mode: ArmedTargetMode;
  readonly tileIndex?: number;
}

/** The target the picker is armed with at `position` of `ruleDef`. */
function positionTarget(ruleDef: BrainRuleDef, position: ArmedPosition): ArmedTileTarget {
  return { ruleDef, ...position, onTileSelected: () => true };
}

/** The target a tap on the tile at `tileIndex` of the WHEN side arms in the tile row. */
function tileTarget(ruleDef: BrainRuleDef, tileIndex: number): ArmedTileTarget {
  return {
    ruleDef,
    side: RuleSide.When,
    mode: "replace",
    tileIndex,
    anchorTileIndex: tileIndex,
    onTileSelected: () => true,
  };
}

/** The pivot binding a target armed in the tile row stands the strip's position pivot on. */
const tileRowPivot: StripEditPointBinding = { position: "replace", arm: () => {}, menu: undefined };

/**
 * The offering panel rendered for `target` from `state`, with every lookup
 * appended to `calls`. `editPoint` stands the position pivot, which a target
 * armed in the tile row carries.
 */
function renderStrip(
  target: ArmedTileTarget,
  calls: TrCall[],
  editPoint?: StripEditPointBinding,
  state: CandidateStripState = stripState()
): string {
  const config: BrainEditorConfig = {
    dataTypeIcons: new Map(),
    dataTypeNames: new Map(),
    customLiteralTypes: [],
    localizer: markerLocalizer(calls),
  };
  return renderToStaticMarkup(
    createElement(
      BrainEditorProvider,
      { config },
      createElement(StripSurface, { state, target, onDismiss: () => {}, editPoint })
    )
  );
}

/** The text of the first element the position row holds, which is the row's announcement. */
function positionRowName(markup: string): string {
  const row = /data-strip-position-row=""[^>]*>([\s\S]*?)<\/div>/.exec(markup);
  assert.ok(row, "the panel renders its position row");
  const name = /<span[^>]*>([\s\S]*?)<\/span>/.exec(row[1]);
  assert.ok(name, "the row renders the position's name");
  return name[1];
}

/** The opening tag of the removal control, or undefined when the panel offers none. */
function removalTag(markup: string): string | undefined {
  return /<button[^>]*data-strip-delete=""[^>]*>/.exec(markup)?.[0];
}

/** The value of `attribute` on `tag`, or undefined when the tag does not carry it. */
function attributeOf(tag: string, attribute: string): string | undefined {
  return new RegExp(`\\s${attribute}="([^"]*)"`).exec(tag)?.[1];
}

/** The lookup of `calls` that rendered `marker`, which is the entry the markup shows. */
function lookupBehind(calls: readonly TrCall[], marker: string): TrCall {
  const call = calls.find((candidate) => candidate.marker === marker);
  assert.ok(call, "the rendered text is a catalog entry the localizer answered");
  return call;
}

/** The catalog entry the offering's position row announces `position` through. */
function announce(ruleDef: BrainRuleDef, position: ArmedPosition): TrCall {
  const calls: TrCall[] = [];
  const marker = positionRowName(renderStrip(positionTarget(ruleDef, position), calls));
  const call = lookupBehind(calls, marker);
  assert.equal(call.context, kOfferingContext, "the announcement is filed under the offering's context");
  return call;
}

describe("the armed position, as the offering's position row announces it", () => {
  test("each kind of position announces itself through its own entry", () => {
    const oneTile = makeBrain(services, [makeSensor(services, "position-name-see")], []);
    const empty = makeBrain(services, [], []);
    const announced = [
      announce(empty.ruleDef, { side: RuleSide.When, mode: "append" }).marker,
      announce(oneTile.ruleDef, { side: RuleSide.When, mode: "insert", tileIndex: 0 }).marker,
      announce(oneTile.ruleDef, { side: RuleSide.When, mode: "replace", tileIndex: 0 }).marker,
      announce(oneTile.ruleDef, { side: RuleSide.When, mode: "append" }).marker,
    ];
    for (const marker of announced) assert.match(marker, kMarkerPattern, "every position announces an entry");
    assert.equal(new Set(announced).size, announced.length, "and no two of them announce the same one");
  });

  test("an append to a side holding no tiles announces itself with no tile named", () => {
    const { ruleDef } = makeBrain(services, [], []);
    const call = announce(ruleDef, { side: RuleSide.When, mode: "append" });
    assert.equal(call.params, undefined, "the announcement names no tile, since the side holds none");
  });

  test("a position standing next to a tile carries that tile's word as a named parameter", () => {
    const { ruleDef } = makeBrain(services, [makeSensor(services, "position-name-word")], []);
    const positions: readonly ArmedPosition[] = [
      { side: RuleSide.When, mode: "insert", tileIndex: 0 },
      { side: RuleSide.When, mode: "replace", tileIndex: 0 },
      { side: RuleSide.When, mode: "append" },
    ];
    for (const position of positions) {
      const where = `${position.mode} at ${position.tileIndex}`;
      const params = announce(ruleDef, position).params;
      assert.ok(params, `${where} interpolates its parameters`);
      assert.deepEqual(Object.keys(params), ["word"], `${where} names the tile's word as its one parameter`);
    }
  });

  test("a side names itself against its own tiles, not the other side's", () => {
    const { ruleDef } = makeBrain(services, [makeSensor(services, "position-name-when")], []);
    const whenEnd = announce(ruleDef, { side: RuleSide.When, mode: "append" });
    const doOnly = announce(ruleDef, { side: RuleSide.Do, mode: "append" });
    assert.notEqual(whenEnd.marker, doOnly.marker, "an empty DO side reads unlike the WHEN side's end");
    assert.equal(doOnly.params, undefined, "the empty side names no tile");
  });
});

describe("the offering's other prose", () => {
  test("the removal control's name and tooltip are one entry, read together", () => {
    const { ruleDef } = makeBrain(services, [makeSensor(services, "position-name-removal")], []);
    const calls: TrCall[] = [];
    const tag = removalTag(renderStrip(tileTarget(ruleDef, 0), calls, tileRowPivot));
    assert.ok(tag, "the panel offers the removal");
    const name = attributeOf(tag, "aria-label");
    assert.ok(name, "the control carries an accessible name");
    assert.equal(attributeOf(tag, "title"), name, "and a tooltip reading the same entry");
    const call = lookupBehind(calls, name);
    assert.equal(call.context, kOfferingContext, "the name is filed under the offering's context");
    assert.deepEqual(Object.keys(call.params ?? {}), ["word"], "and names the tile it addresses by parameter");
  });

  test("the line saying the position offers no tile is read from the offering's context", () => {
    const { ruleDef } = makeBrain(services, [makeSensor(services, "position-name-empty")], []);
    const calls: TrCall[] = [];
    const markup = renderStrip(
      tileTarget(ruleDef, 0),
      calls,
      tileRowPivot,
      stripState({ panelStands: true, positionOffersTile: false })
    );
    const line = /<p[^>]*data-strip-empty=""[^>]*>([\s\S]*?)<\/p>/.exec(markup);
    assert.ok(line, "the panel shows the line");
    const call = lookupBehind(calls, line[1]);
    assert.equal(call.context, kOfferingContext, "the line is filed under the offering's context");
    assert.equal(call.params, undefined, "and names nothing by parameter");
  });

  test("the filter box is named through the localizer", () => {
    const { ruleDef } = makeBrain(services, [], []);
    const calls: TrCall[] = [];
    const target: ArmedTileTarget = { ruleDef, side: RuleSide.When, mode: "append", onTileSelected: () => true };
    const input = /<input[^>]*data-strip-filter=""[^>]*>/.exec(renderStrip(target, calls))?.[0];
    assert.ok(input, "the panel hosts the filter box");
    const name = attributeOf(input, "aria-label");
    assert.ok(name, "the box carries an accessible name");
    assert.equal(lookupBehind(calls, name).context, kOfferingContext, "read from the offering's context");
  });
});
