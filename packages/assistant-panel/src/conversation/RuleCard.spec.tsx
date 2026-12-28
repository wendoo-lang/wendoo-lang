/**
 * Pins how a rule is drawn: a band per side opened by that side's capsule, what
 * its trigger mode stands, its number, and how its tiles read with and without
 * the brain they belong to.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { IBrainTileDef, ITileCatalog } from "@wendoo/core/brain";
import { RuleTriggerMode } from "@wendoo/core/brain";
import { renderToStaticMarkup } from "react-dom/server";
import type { DrawnRule } from "./drawn-rule";
import { RuleCard } from "./RuleCard";
import type { BrainSurface } from "./tile-visuals";
import { BrainSurfaceProvider } from "./tile-visuals";

const seeTile = { tileId: "tile.sensor.see", label: "see" };
const moveTile = { tileId: "tile.actuator.move", label: "move" };

/** A rule holding no tiles, changed by `change`. */
function rule(change: Partial<DrawnRule> = {}): DrawnRule {
  return { ruleId: "rule-1", depth: 0, trigger: RuleTriggerMode.When, when: [], do: [], ...change };
}

function draw(drawn: DrawnRule, { line, surface }: { line?: number; surface?: BrainSurface } = {}): string {
  return renderToStaticMarkup(
    <BrainSurfaceProvider value={surface}>
      <RuleCard rule={drawn} line={line} />
    </BrainSurfaceProvider>
  );
}

/** Every value `attribute` was drawn with, in order. */
function valuesOf(markup: string, attribute: string): (string | undefined)[] {
  return [...markup.matchAll(new RegExp(`${attribute}="([^"]*)"`, "g"))].map(([, value]) => value);
}

describe("the bands of a rule", () => {
  test("hold each side's tiles, and leave out a side with none", () => {
    const both = draw(rule({ when: [seeTile], do: [moveTile] }));

    assert.deepEqual(valuesOf(both, "data-assistant-side"), ["when", "do"]);
    assert.deepEqual(valuesOf(both, "data-assistant-tile"), [seeTile.tileId, moveTile.tileId]);
    assert.deepEqual(valuesOf(draw(rule({ do: [moveTile] })), "data-assistant-side"), ["do"]);
  });

  test("stand the trigger's capsule for a rule armed by its mode alone, and none for a bare when rule", () => {
    const sides = [RuleTriggerMode.When, RuleTriggerMode.Otherwise, RuleTriggerMode.Then].map((trigger) =>
      valuesOf(draw(rule({ trigger })), "data-assistant-side")
    );

    assert.deepEqual(sides, [[], ["when"], ["when"]]);
  });

  test("give a rule armed by its mode alone a reading, where a bare when rule has none", () => {
    const [bareWhen] = valuesOf(draw(rule()), "aria-label");
    const [bareThen] = valuesOf(draw(rule({ trigger: RuleTriggerMode.Then })), "aria-label");

    assert.equal(bareWhen, "");
    assert.ok(bareThen);
  });
});

describe("where a rule stands", () => {
  test("is drawn as its number where one is given, and as how far in it is nested", () => {
    const numbered = draw(rule({ depth: 1 }), { line: 7 });

    assert.match(numbered, /bg-brain-pill[^>]*>7</);
    assert.deepEqual(valuesOf(numbered, "data-assistant-rule-depth"), ["1"]);
    assert.doesNotMatch(draw(rule()), /bg-brain-pill/);
  });
});

describe("a tile of a rule", () => {
  const definition = {
    tileId: moveTile.tileId,
    kind: "actuator",
    metadata: { label: "go", iconUrl: "/icons/move.svg", colorDef: { when: "#AA94EB", do: "#93A6EB" } },
  } as unknown as IBrainTileDef;
  const surface: BrainSurface = {
    tileCatalogs: [
      { get: (id: string) => (id === moveTile.tileId ? definition : undefined) } as unknown as ITileCatalog,
    ],
  };

  test("reads by the word it was given where no brain defines it", () => {
    const markup = draw(rule({ do: [moveTile] }));

    assert.match(markup, new RegExp(`data-assistant-tile-word[^>]*>${moveTile.label}<`));
    assert.doesNotMatch(markup, /<img/);
  });

  test("reads by its own label, icon and the hue of the side it stands on where one does", () => {
    const markup = draw(rule({ do: [moveTile] }), { surface });

    assert.match(markup, /data-assistant-tile-word[^>]*>go</);
    assert.match(markup, /<img src="\/icons\/move.svg"/);
    assert.match(markup, /border-color:#93A6EB/);
  });
});
