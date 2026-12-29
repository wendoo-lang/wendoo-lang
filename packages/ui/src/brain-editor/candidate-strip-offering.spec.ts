/**
 * Pins that the offering panel stands for as long as a position is armed,
 * whether or not the position offers a tile: where it offers none, the panel
 * keeps its bar and shows a line saying no tile fits there. Pins with it that
 * the answer agrees with the offering the position would build, that nothing
 * stands while nothing is armed, that the panel references no element it does
 * not render, and the panel's place out of the rule card's flow.
 *
 * A host supplying no brain services cannot ask the oracle, so its offering
 * stands open; the probes that supply none rely on that.
 *
 * Structural assertions only: every value asserted here is a role, an id
 * reference, a state flag, or a candidate count. Labels, placeholders, and
 * announcement wording are display prose and are never asserted.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { List } from "@wendoo/core";
import type { BrainServices, ITileCatalog } from "@wendoo/core/brain";
import { mkOperatorTileId, RuleSide } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { buildInsertionContext, suggestTiles } from "@wendoo/core/brain/language-service";
import { BrainCommandHistory, type BrainPageDef, type BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainTileLiteralDef } from "@wendoo/core/brain/tiles";
import { CoreHostActions, CoreOpId, CoreTypeIds, mkSensorTileId } from "@wendoo/core/runtime";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { type ArmedTargetController, ArmedTargetProvider, type ArmedTileTarget } from "./ArmedTargetContext";
import { type BrainEditorConfig, BrainEditorProvider } from "./BrainEditorContext";
import { BrainRuleEditor } from "./BrainRuleEditor";
import {
  buildStripCandidates,
  type CandidateEntry,
  kBestNextBandKey,
  type StripCandidate,
  tileCandidateGroup,
  toCandidateEntries,
  visibleStripOptions,
} from "./candidate-strip-model";
import { armEditPoint, type EditPointPosition } from "./edit-point";
import { type CandidateStripState, useCandidateStrip } from "./hooks/useCandidateStrip";
import { makeActuator, makeBrain, makeSensor, removeShapers, StripSurface } from "./test-only-rule-fixtures";

let services: BrainServices;

const editorConfig: BrainEditorConfig = {
  dataTypeIcons: new Map(),
  dataTypeNames: new Map(),
  customLiteralTypes: [],
};

before(() => {
  services = __test__createBrainServices();
  // A complete WHEN side then offers nothing, as a complete DO side does.
  removeShapers(services);
});

/** The append target the add-tile button of `ruleDef`'s `side` arms. */
function appendTarget(ruleDef: BrainRuleDef, side: RuleSide): ArmedTileTarget {
  return { ruleDef, side, mode: "append", onTileSelected: () => true };
}

/** The target a tap on the tile at `tileIndex` of `side` arms in the tile row: an edit point at its replace position. */
function tileTarget(ruleDef: BrainRuleDef, side: RuleSide, tileIndex: number): ArmedTileTarget {
  return { ruleDef, side, mode: "replace", tileIndex, anchorTileIndex: tileIndex, onTileSelected: () => true };
}

/** The target the gap before the tile at `tileIndex` of `side` arms, which a removed tile leaves. */
function insertTarget(ruleDef: BrainRuleDef, side: RuleSide, tileIndex: number): ArmedTileTarget {
  return { ruleDef, side, mode: "insert", tileIndex, onTileSelected: () => true };
}

function renderCardWith(config: BrainEditorConfig, ruleDef: BrainRuleDef, target: ArmedTileTarget | null): string {
  const controller: ArmedTargetController = {
    target,
    arm: () => {},
    disarm: () => {},
    mode: null,
    reportMode: () => {},
  };
  return renderToStaticMarkup(
    createElement(
      BrainEditorProvider,
      { config },
      createElement(
        ArmedTargetProvider,
        { value: controller },
        createElement(BrainRuleEditor, {
          ruleDef,
          lineNumber: 1,
          ruleCount: 1,
          revision: "",
          commandHistory: new BrainCommandHistory(),
        })
      )
    )
  );
}

function renderRuleCard(ruleDef: BrainRuleDef, target: ArmedTileTarget | null): string {
  return renderCardWith(editorConfig, ruleDef, target);
}

/** The card as a host that supplies the oracle renders it, so the armed position is really asked. */
function renderAskedRuleCard(ruleDef: BrainRuleDef, target: ArmedTileTarget | null): string {
  return renderCardWith(
    { ...editorConfig, brainServices: services, tileCatalogs: [services.edit.tiles] },
    ruleDef,
    target
  );
}

/**
 * How many candidates the oracle offers at the position `target` arms, asked
 * over the side's whole tile list with the target's index as `positionIndex`
 * (none for an append).
 */
function candidateCountAt(target: ArmedTileTarget): number {
  const tileSet = target.side === RuleSide.When ? target.ruleDef.when() : target.ruleDef.do();
  const tiles = tileSet.tiles();
  const context = buildInsertionContext({
    side: target.side,
    positionIndex:
      target.mode === "insert" ? (target.tileIndex ?? 0) : target.mode === "replace" ? target.tileIndex : undefined,
    ruleDef: target.ruleDef,
    existingTiles: tiles,
  });
  const catalogs = List.from<ITileCatalog>([services.edit.tiles]).asReadonly();
  return buildStripCandidates(suggestTiles(context, catalogs, services), (tileDef) => tileDef.tileId).length;
}

/** The strip's DOM id in every direct render, so option ids are deterministic. */
const kStripId = "strip";

/** A candidate over a real core tile, keyed by its tile id as the strip's own candidates are. */
function candidate(tileId: string): StripCandidate {
  const tileDef = services.edit.tiles.get(tileId);
  assert.ok(tileDef, `core tile not registered: ${tileId}`);
  return {
    key: tileId,
    tileDef,
    label: tileId,
    group: tileCandidateGroup(tileDef),
    viaConversion: false,
  };
}

/** The chips a position offers in these probes. */
function offeredEntries(): CandidateEntry[] {
  return toCandidateEntries([
    candidate(mkSensorTileId(CoreHostActions.Timeout.key)),
    candidate(mkSensorTileId(CoreHostActions.OnPageEntered.key)),
  ]);
}

function stripState(overrides: Partial<CandidateStripState>): CandidateStripState {
  return {
    commands: [],
    runCommand: () => {},
    bestNext: [],
    sections: [],
    filter: "",
    positionOffersTile: true,
    isUnknown: false,
    setFilter: () => {},
    commit: () => {},
    commitByKey: () => {},
    ...overrides,
  };
}

function renderStrip(state: CandidateStripState, target: ArmedTileTarget | null): string {
  return renderToStaticMarkup(
    createElement(
      BrainEditorProvider,
      { config: editorConfig },
      createElement(StripSurface, { id: kStripId, state, target, onDismiss: () => {} })
    )
  );
}

/** How many times `pattern` occurs in `markup`. */
function countOf(markup: string, pattern: string): number {
  return markup.split(pattern).length - 1;
}

/** Every `id` attribute value in `markup`, in document order. */
function idsIn(markup: string): string[] {
  return [...markup.matchAll(/\sid="([^"]*)"/g)].map((match) => match[1]);
}

/** Every value of the attribute `name` in `markup`, in document order. */
function attributeValues(markup: string, name: string): string[] {
  return [...markup.matchAll(new RegExp(`\\s${name}="([^"]*)"`, "g"))].map((match) => match[1]);
}

/** The opening tag of the one element in `markup` carrying `role`. */
function tagWithRole(markup: string, role: string): string | undefined {
  return [...markup.matchAll(/<[a-z]+\s[^>]*>/g)]
    .map((match) => match[0])
    .find((tag) => tag.includes(`role="${role}"`));
}

/** The value of `attribute` on `tag`, or undefined when the tag does not carry it. */
function attributeOf(tag: string | undefined, attribute: string): string | undefined {
  return tag === undefined ? undefined : new RegExp(`\\s${attribute}="([^"]*)"`).exec(tag)?.[1];
}

/**
 * True when `markup` renders the strip's panel, which carries the strip's one
 * live region.
 */
function hasOfferingPanel(markup: string): boolean {
  return countOf(markup, 'aria-live="polite"') === 1;
}

/** True when the panel shows its line saying the armed position offers no tile. */
function saysNothingFits(markup: string): boolean {
  return countOf(markup, 'data-strip-empty=""') === 1;
}

/** Every id `markup` points at that no element of `markup` carries. */
function danglingReferences(markup: string): string[] {
  const ids = new Set(idsIn(markup));
  const dangling: string[] = [];
  for (const attribute of ["aria-controls", "aria-describedby", "aria-labelledby", "aria-activedescendant"]) {
    for (const value of attributeValues(markup, attribute)) {
      for (const reference of value.split(/\s+/).filter((token) => token.length > 0)) {
        if (!ids.has(reference)) dangling.push(`${attribute} -> ${reference}`);
      }
    }
  }
  return dangling;
}

describe("arming a position offers the tiles that fit it", () => {
  test("a position armed from the add-tile button renders the offering panel", () => {
    const { ruleDef } = makeBrain(services, [], []);
    const markup = renderRuleCard(ruleDef, appendTarget(ruleDef, RuleSide.When));
    assert.equal(countOf(markup, 'data-strip-filter=""'), 1);
    assert.ok(hasOfferingPanel(markup));
    assert.equal(countOf(markup, 'aria-expanded="true"'), 1, "the arming control reports the panel it opened");
    assert.deepEqual(danglingReferences(markup), []);
  });

  test("a position armed on a placed tile offers there, with its pivot", () => {
    const { ruleDef } = makeBrain(services, [makeSensor(services, "offering-hear")], []);
    const markup = renderRuleCard(ruleDef, tileTarget(ruleDef, RuleSide.When, 0));
    assert.equal(countOf(markup, 'data-strip-filter=""'), 1);
    assert.ok(hasOfferingPanel(markup));
    assert.equal(countOf(markup, "data-edit-point-pivot"), 1);
    assert.deepEqual(danglingReferences(markup), []);
  });

  test("a rule with no armed position renders no offering at all", () => {
    const { ruleDef } = makeBrain(
      services,
      [makeSensor(services, "offering-smell")],
      [makeActuator(services, "offering-move")]
    );
    const markup = renderRuleCard(ruleDef, null);
    assert.equal(countOf(markup, "data-strip-filter"), 0);
    assert.equal(countOf(markup, 'role="combobox"'), 0);
    assert.equal(hasOfferingPanel(markup), false);
    assert.equal(countOf(markup, 'aria-expanded="true"'), 0);
    assert.deepEqual(danglingReferences(markup), []);
  });
});

describe("the panel stands at every armed position, and says so where no tile fits", () => {
  /** A rule whose two sides each read as complete, so each side's end offers nothing. */
  function completeRule(name: string) {
    const brain = makeBrain(services, [makeSensor(services, `${name}-see`)], [makeActuator(services, `${name}-move`)]);
    brain.ruleDef.typecheck();
    return brain;
  }

  test("a position the oracle offers nothing at stands the panel, saying no tile fits", () => {
    const { ruleDef } = completeRule("dead-end");
    for (const side of [RuleSide.When, RuleSide.Do]) {
      const target = appendTarget(ruleDef, side);
      assert.equal(candidateCountAt(target), 0, "the position under test offers nothing");
      const markup = renderAskedRuleCard(ruleDef, target);
      assert.ok(hasOfferingPanel(markup));
      assert.ok(saysNothingFits(markup));
      assert.equal(countOf(markup, 'data-strip-filter=""'), 1, "the filter box stands with it");
    }
  });

  test("a position that offers opens one", () => {
    const { ruleDef } = completeRule("live-position");
    for (const target of [insertTarget(ruleDef, RuleSide.When, 0), tileTarget(ruleDef, RuleSide.When, 0)]) {
      assert.ok(candidateCountAt(target) > 0, "the position under test offers tiles");
      assert.ok(hasOfferingPanel(renderAskedRuleCard(ruleDef, target)));
    }
  });

  test("an interior gap answers over the tiles before it, not the whole side", () => {
    const { ruleDef } = makeBrain(
      services,
      [],
      [makeActuator(services, "interior-move"), makeActuator(services, "interior-turn")]
    );
    ruleDef.typecheck();
    const opening = insertTarget(ruleDef, RuleSide.Do, 0);
    const past = insertTarget(ruleDef, RuleSide.Do, 1);
    assert.ok(candidateCountAt(opening) > 0);
    assert.equal(candidateCountAt(past), 0);
    assert.equal(saysNothingFits(renderAskedRuleCard(ruleDef, opening)), false);
    assert.ok(saysNothingFits(renderAskedRuleCard(ruleDef, past)));
  });

  test("a placement that completes the side leaves the panel standing, saying no tile fits", () => {
    const { ruleDef } = makeBrain(services, [], []);
    const open = appendTarget(ruleDef, RuleSide.When);
    assert.equal(saysNothingFits(renderAskedRuleCard(ruleDef, open)), false);
    ruleDef.when().appendTile(makeSensor(services, "completing-see"));
    ruleDef.typecheck();
    const settled = appendTarget(ruleDef, RuleSide.When);
    assert.equal(candidateCountAt(settled), 0);
    const markup = renderAskedRuleCard(ruleDef, settled);
    assert.ok(hasOfferingPanel(markup));
    assert.ok(saysNothingFits(markup));
  });

  test("the line saying no tile fits agrees with the offering that position would build", () => {
    const { ruleDef } = completeRule("agreement");
    const empty = makeBrain(services, [], []);
    const targets = [
      appendTarget(ruleDef, RuleSide.When),
      appendTarget(ruleDef, RuleSide.Do),
      insertTarget(ruleDef, RuleSide.When, 0),
      insertTarget(ruleDef, RuleSide.Do, 0),
    ];
    for (const target of targets) {
      assert.equal(
        saysNothingFits(renderAskedRuleCard(ruleDef, target)),
        candidateCountAt(target) === 0,
        `${target.mode} ${target.side} ${target.tileIndex ?? "end"}`
      );
    }
    const opening = appendTarget(empty.ruleDef, RuleSide.When);
    assert.equal(saysNothingFits(renderAskedRuleCard(empty.ruleDef, opening)), candidateCountAt(opening) === 0);
  });

  test("a placed tile armed from the tile row stands the panel where its position offers tiles", () => {
    const { ruleDef } = completeRule("tile-row-agreement");
    for (const target of [tileTarget(ruleDef, RuleSide.When, 0), tileTarget(ruleDef, RuleSide.Do, 0)]) {
      assert.ok(candidateCountAt(target) > 0, `${target.side}: the position under test offers tiles`);
      assert.ok(hasOfferingPanel(renderAskedRuleCard(ruleDef, target)), `${target.side}`);
    }
  });
});

/**
 * The edit point's panel at a position offering no tile. The side under test
 * holds three number values in a row, so the tiles before its third value hold a
 * value followed by a second value: a problem no placed tile mends, which leaves
 * every position past the second value offering nothing. The positions before
 * that problem offer tiles, so the pivot moves between the two kinds.
 */
describe("an edit point's panel at a position offering no tile", () => {
  /** A rule whose WHEN side reads three number values in a row, typechecked. */
  function valuesInARow() {
    const brain = makeBrain(
      services,
      [1, 2, 3].map((value) => new BrainTileLiteralDef(CoreTypeIds.Number, value, {}, services)),
      []
    );
    brain.ruleDef.typecheck();
    return brain;
  }

  /** The target the pivot arms at `position` of the edit point opened on the tile at `anchorTileIndex`. */
  function editPointTarget(ruleDef: BrainRuleDef, anchorTileIndex: number, position: EditPointPosition) {
    const arming = armEditPoint(position, anchorTileIndex, ruleDef.when().tiles().size());
    const target: ArmedTileTarget = {
      ruleDef,
      side: RuleSide.When,
      mode: arming.mode,
      tileIndex: arming.mode === "append" ? undefined : arming.tileIndex,
      anchorTileIndex,
      onTileSelected: () => true,
    };
    return target;
  }

  /** The state the strip's own hook builds for `target`, asked of the real oracle. */
  function askedStripState(ruleDef: BrainRuleDef, target: ArmedTileTarget): CandidateStripState {
    const config: BrainEditorConfig = { ...editorConfig, brainServices: services, tileCatalogs: [services.edit.tiles] };
    let captured: CandidateStripState | undefined;
    function Probe() {
      captured = useCandidateStrip({
        ruleDef,
        target,
        catalogs: List.from<ITileCatalog>([services.edit.tiles]).asReadonly(),
        revision: "",
        onEditLiteral: () => {},
      });
      return null;
    }
    renderToStaticMarkup(
      createElement(
        BrainEditorProvider,
        { config },
        createElement(
          ArmedTargetProvider,
          { value: { target, arm: () => {}, disarm: () => {}, mode: null, reportMode: () => {} } },
          createElement(Probe)
        )
      )
    );
    assert.ok(captured, "the probe rendered the strip's hook");
    return captured;
  }

  /** How many chips the state offers, across the leading row and every section. */
  function offeredChipCount(state: CandidateStripState): number {
    return state.bestNext.length + state.sections.reduce((total, section) => total + section.entries.length, 0);
  }

  test("the fixture: every position past the second value offers nothing, and the second value's place offers tiles", () => {
    const { ruleDef } = valuesInARow();
    assert.equal(candidateCountAt(editPointTarget(ruleDef, 2, "replace")), 0);
    assert.equal(candidateCountAt(editPointTarget(ruleDef, 1, "after")), 0);
    assert.equal(candidateCountAt(appendTarget(ruleDef, RuleSide.When)), 0);
    assert.ok(candidateCountAt(editPointTarget(ruleDef, 1, "replace")) > 0);
  });

  test("the panel stands with its position row, the removal, the pivot and the empty line, and no chip", () => {
    const { ruleDef } = valuesInARow();
    const markup = renderAskedRuleCard(ruleDef, editPointTarget(ruleDef, 2, "replace"));
    assert.ok(hasOfferingPanel(markup), "the panel stands");
    assert.equal(countOf(markup, "data-strip-position-row="), 1);
    assert.equal(countOf(markup, 'data-strip-delete=""'), 1, "the removal of the tapped tile stands");
    assert.equal(countOf(markup, "data-edit-point-pivot="), 1);
    assert.equal(countOf(markup, 'data-strip-empty=""'), 1, "one line says no tile fits");
    assert.equal(countOf(markup, 'role="option"'), 0);
    assert.equal(countOf(markup, 'data-strip-filter=""'), 1, "the filter box stands");
    assert.deepEqual(danglingReferences(markup), []);
  });

  test("the filter box is described by the empty line, and reports nothing to browse", () => {
    const { ruleDef } = valuesInARow();
    const markup = renderAskedRuleCard(ruleDef, editPointTarget(ruleDef, 2, "replace"));
    const combobox = tagWithRole(markup, "combobox");
    const emptyLineId = attributeOf(/<p[^>]*data-strip-empty=""[^>]*>/.exec(markup)?.[0], "id");
    assert.ok(emptyLineId, "the empty line carries an id");
    assert.ok(attributeOf(combobox, "aria-describedby")?.split(" ").includes(emptyLineId));
    assert.equal(attributeOf(combobox, "aria-expanded"), "false");
  });

  test("a position of the same edit point that offers tiles shows them, and no empty line", () => {
    const { ruleDef } = valuesInARow();
    const markup = renderAskedRuleCard(ruleDef, editPointTarget(ruleDef, 1, "replace"));
    assert.ok(hasOfferingPanel(markup));
    assert.ok(countOf(markup, 'role="option"') > 0, "the chips stand");
    assert.equal(countOf(markup, 'data-strip-empty=""'), 0);
    assert.deepEqual(danglingReferences(markup), [], "the box is described by nothing the panel does not render");
  });

  test("each pivot position of one edit point shows chips where it offers tiles and the empty line where it offers none", () => {
    const { ruleDef } = valuesInARow();
    const positions: readonly [EditPointPosition, boolean][] = [
      ["after", false],
      ["replace", true],
      ["after", false],
    ];
    for (const [position, offers] of positions) {
      const markup = renderAskedRuleCard(ruleDef, editPointTarget(ruleDef, 1, position));
      assert.ok(hasOfferingPanel(markup), `${position}: the panel stands`);
      assert.equal(countOf(markup, "data-edit-point-pivot="), 1, `${position}: the pivot stands`);
      assert.equal(countOf(markup, 'role="option"') > 0, offers, `${position}: chips`);
      assert.equal(countOf(markup, 'data-strip-empty=""'), offers ? 0 : 1, `${position}: empty line`);
    }
  });

  test("the side's end stands the panel, reached through the pivot or from the add-tile button", () => {
    const { ruleDef } = valuesInARow();
    for (const target of [editPointTarget(ruleDef, 2, "after"), appendTarget(ruleDef, RuleSide.When)]) {
      const markup = renderAskedRuleCard(ruleDef, target);
      assert.ok(hasOfferingPanel(markup));
      assert.ok(saysNothingFits(markup));
    }
  });

  test("through the real picker, the state says whether the position offers a tile", () => {
    const { ruleDef } = valuesInARow();
    const replaced = askedStripState(ruleDef, editPointTarget(ruleDef, 2, "replace"));
    assert.equal(replaced.positionOffersTile, false);
    assert.equal(offeredChipCount(replaced), 0);

    const offering = askedStripState(ruleDef, editPointTarget(ruleDef, 1, "replace"));
    assert.equal(offering.positionOffersTile, true);
    assert.ok(offeredChipCount(offering) > 0);
  });

  test("through the real picker, a comparison leads arithmetic in the best-next row and not in its group", () => {
    const { ruleDef } = valuesInARow();
    const state = askedStripState(ruleDef, editPointTarget(ruleDef, 1, "replace"));
    const operators = state.sections.find((section) => section.group === "operator+controlFlow");
    const less = mkOperatorTileId(CoreOpId.LessThan);
    const add = mkOperatorTileId(CoreOpId.Add);
    const idsOf = (entries: readonly CandidateEntry[]) => entries.map((entry) => entry.candidate.tileDef.tileId);

    assert.ok(idsOf(state.bestNext).includes(less));
    assert.equal(idsOf(state.bestNext).includes(add), false);
    assert.deepEqual(
      idsOf(operators?.entries ?? []).filter((id) => id === less || id === add),
      [add, less]
    );
  });
});

describe("the offering while nothing is armed", () => {
  test("nothing is rendered, whatever the state offers", () => {
    assert.equal(renderStrip(stripState({ bestNext: offeredEntries() }), null), "");
  });

  test("an armed position offers every chip", () => {
    const { ruleDef } = makeBrain(services, [makeSensor(services, "offering-closed-reopen")], []);
    const target = appendTarget(ruleDef, RuleSide.When);
    const entries = offeredEntries();
    const armed = renderStrip(stripState({ bestNext: entries }), target);
    assert.deepEqual(
      [...armed.matchAll(/<button\s[^>]*role="option"[^>]*>/g)].map((match) => attributeOf(match[0], "id")),
      visibleStripOptions(kStripId, [{ key: kBestNextBandKey, entries }]).map((option) => option.optionId)
    );
  });
});

describe("the offering panel's place", () => {
  test("it fills the box it is rendered into, and positions what is laid over it", () => {
    const { ruleDef } = makeBrain(services, [makeSensor(services, "panel-place")], []);
    const markup = renderStrip(stripState({ bestNext: offeredEntries() }), appendTarget(ruleDef, RuleSide.When));
    const tokens = /<section[^>]*class="([^"]*)"/.exec(markup)?.[1].split(" ") ?? [];
    assert.ok(tokens.includes("relative"), "the panel is the box its own controls are placed against");
    assert.ok(!tokens.includes("absolute"), "and takes its place from whatever renders it");
  });

  test("the close button stands in the bar, after its other controls", () => {
    const { ruleDef } = makeBrain(services, [makeSensor(services, "panel-close")], []);
    const markup = renderStrip(stripState({ bestNext: offeredEntries() }), appendTarget(ruleDef, RuleSide.When));
    const order = ["data-strip-position-row", "data-strip-delete", "data-edit-point-pivot", "data-strip-search"].map(
      (marker) => markup.indexOf(marker)
    );
    const close = markup.indexOf("data-strip-close");
    assert.ok(order.every((at) => at >= 0 && at < close));
    assert.ok(close < markup.indexOf('data-strip-filter=""'), "ahead of what stands below the bar");
  });
});
