/**
 * An `ActorRef` converts to text: the actor's kind in lower case and its id,
 * one space between them, as "herbivore 12". So `say me` shows the thinking
 * actor's text, `say it` the target's, `"Target: " plus it` joins the text to
 * the target's, and a text variable assigned an actor holds the actor's text.
 * An actor the engine has killed is nothing and is not converted. The
 * conversion costs more than the one to a number, so core's `changed`, which
 * reads a number, true/false or text by the cheapest conversion, reads an
 * actor as its id. These tests build brains in an environment
 * carrying the ecosim module, check their diagnostics' codes, and run them on
 * the VM as a fake actor whose `displayString` records what `say` shows.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { coreModule, createWendooEnvironment, type WendooEnvironment } from "@wendoo/core";
import type { IBrainTileDef } from "@wendoo/core/brain";
import { mkLiteralTileId, mkOperatorTileId } from "@wendoo/core/brain";
import { __test__appendTile } from "@wendoo/core/brain/__test__";
import { TypeDiagCode } from "@wendoo/core/brain/compiler";
import type { BrainPageDef, BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainDef } from "@wendoo/core/brain/model";
import { BrainTileLiteralDef, BrainTileVariableDef } from "@wendoo/core/brain/tiles";
import {
  CoreHostActions,
  CoreOpId,
  CoreTypeIds,
  type ErrorValue,
  mkActuatorTileId,
  mkSensorTileId,
  mkShaperTileId,
  mkStringValue,
  NIL_VALUE,
  type Value,
} from "@wendoo/core/runtime";
import { EcosimHostActions } from "./abi-ids";
import type { Actor, Archetype } from "./actor";
import { createEcosimModule } from "./index";
import { EcosimTypeIds, mkActorRefDirect } from "./type-system";

/** A fresh environment carrying the core and ecosim modules. */
function ecosimEnvironment(): WendooEnvironment {
  return createWendooEnvironment({ modules: [coreModule(), createEcosimModule()] });
}

/** A live actor of `archetype` with id `actorId`, recording each text `say` shows. */
function recordingActor(actorId: number, archetype: Archetype): Actor & { said: (string | undefined)[] } {
  const said: (string | undefined)[] = [];
  return {
    actorId,
    archetype,
    isDying: false,
    sprite: { x: 0, y: 0, rotation: 0 },
    said,
    displayString(text?: string): void {
      said.push(text);
    },
  } as unknown as Actor & { said: (string | undefined)[] };
}

/** A brain of one rule, its WHEN and DO tiles built against the environment and the brain's catalog. */
interface RuleSpec {
  readonly when?: (tiles: RuleTiles) => IBrainTileDef[];
  readonly do: (tiles: RuleTiles) => IBrainTileDef[];
}

/** The tiles a {@link RuleSpec} places. */
interface RuleTiles {
  /** The tile registered in the environment under `tileId`. */
  get(tileId: string): IBrainTileDef;
  /** A variable named `name` of type `typeId`, registered in the brain's catalog. */
  variable(name: string, typeId: string): IBrainTileDef;
  /** A text literal holding `text`, registered in the brain's catalog. */
  text(text: string): IBrainTileDef;
}

/** Builds the one-rule brain `spec` describes. */
function buildBrain(environment: WendooEnvironment, spec: RuleSpec): BrainDef {
  const brainDef = BrainDef.emptyBrainDef(environment.brainServices, "Actor Text Brain");
  const rule = (brainDef.pages().get(0) as BrainPageDef).children().get(0) as BrainRuleDef;
  const variables = new Map<string, IBrainTileDef>();
  const ruleTiles: RuleTiles = {
    get: (tileId) => environment.brainServices.edit.tiles.get(tileId)!,
    variable: (name, typeId) => {
      let tile = variables.get(name);
      if (!tile) {
        tile = new BrainTileVariableDef(`variable:textspec.${name}`, name, typeId, `textspec.${name}`);
        brainDef.catalog().registerTileDef(tile);
        variables.set(name, tile);
      }
      return tile;
    },
    text: (text) => {
      const tile = new BrainTileLiteralDef(CoreTypeIds.String, text, {}, environment.brainServices);
      brainDef.catalog().registerTileDef(tile);
      return tile;
    },
  };
  for (const tile of spec.when?.(ruleTiles) ?? []) {
    __test__appendTile(rule.when(), tile);
  }
  for (const tile of spec.do(ruleTiles)) {
    __test__appendTile(rule.do(), tile);
  }
  return brainDef;
}

/** The codes of the diagnostics linking `brainDef` reports that are problems: every one but an "info". */
function problemCodes(environment: WendooEnvironment, brainDef: BrainDef): number[] {
  return environment
    .linkBrain(brainDef)
    .diagnostics.toArray()
    .filter((d) => d.severity !== "info")
    .map((d) => d.code);
}

/** What one think of a brain observed. */
interface Think {
  readonly faults: ErrorValue[];
  /** Every text the thinking actor's `say` showed, in order. */
  readonly said: (string | undefined)[];
  /** The value the brain's variable `out` holds after the think. */
  readonly out: Value | undefined;
}

/**
 * Runs one think of `brainDef` as `self`, with `held` written into the
 * brain's variable `held` when given, and `target` in sight when given.
 */
function think(
  environment: WendooEnvironment,
  brainDef: BrainDef,
  self: Actor & { said: (string | undefined)[] },
  options: { held?: Actor; target?: Actor } = {}
): Think {
  const { held, target } = options;
  Object.assign(self, {
    engine: { getActorById: (actorId: number) => (actorId === target?.actorId ? target : undefined) },
    sightQueue: target ? [{ actor: target, distanceSq: 100 }] : [],
    debugTargetPositions: new Map(),
  });
  const faults: ErrorValue[] = [];
  const brain = environment.createBrain(brainDef, {
    context: self,
    vmEvents: {
      onFiberFault: ({ err }) => {
        faults.push(err);
      },
    },
  });
  brain.startup();
  if (held) brain.setVariable("held", mkActorRefDirect(held));
  brain.think(16);
  return { faults, said: self.said, out: brain.getVariable("out") };
}

/** Builds `DO [out = held]`, `out` a text variable, checks it builds with no problem, and runs it holding `held`. */
function assignToText(held: Actor): Think {
  const environment = ecosimEnvironment();
  const brainDef = buildBrain(environment, {
    do: (t) => [
      t.variable("out", CoreTypeIds.String),
      t.get(mkOperatorTileId(CoreOpId.Assign)),
      t.variable("held", EcosimTypeIds.ActorRef),
    ],
  });
  assert.deepEqual(problemCodes(environment, brainDef), []);
  return think(environment, brainDef, recordingActor(1, "carnivore"), { held });
}

describe("an ActorRef converts to text: its kind and its id", () => {
  const kinds: readonly [Archetype, number][] = [
    ["carnivore", 3],
    ["herbivore", 12],
    ["plant", 40],
  ];
  for (const [archetype, actorId] of kinds) {
    test(`a text variable assigned a ${archetype} holds "${archetype} ${actorId}"`, () => {
      const run = assignToText(recordingActor(actorId, archetype));

      assert.deepEqual(run.faults, []);
      assert.deepEqual(run.out, mkStringValue(`${archetype} ${actorId}`));
    });
  }

  test("a text variable assigned an actor the engine has killed holds nothing, the conversion not called", () => {
    // Nothing skips the conversion, so the variable holds nil rather than any text.
    const run = assignToText(Object.assign(recordingActor(12, "herbivore"), { isDying: true }));

    assert.deepEqual(run.faults, []);
    assert.deepEqual(run.out, NIL_VALUE);
  });
});

describe("say shows an actor as text", () => {
  test("DO [say me] builds with no problem and shows the thinking actor's text", () => {
    const environment = ecosimEnvironment();
    const brainDef = buildBrain(environment, {
      do: (t) => [
        t.get(mkActuatorTileId(EcosimHostActions.Say.key)),
        t.get(mkLiteralTileId(EcosimTypeIds.ActorRef, "me")),
      ],
    });

    assert.deepEqual(problemCodes(environment, brainDef), []);
    const run = think(environment, brainDef, recordingActor(12, "herbivore"));
    assert.deepEqual(run.faults, []);
    assert.deepEqual(run.said, ["herbivore 12"]);
  });

  test("WHEN [see] DO [say it] builds with no problem and shows the target's text", () => {
    const environment = ecosimEnvironment();
    const brainDef = buildBrain(environment, {
      when: (t) => [t.get(mkSensorTileId(EcosimHostActions.See.key))],
      do: (t) => [
        t.get(mkActuatorTileId(EcosimHostActions.Say.key)),
        t.get(mkLiteralTileId(EcosimTypeIds.ActorRef, "it")),
      ],
    });

    assert.deepEqual(problemCodes(environment, brainDef), []);
    const run = think(environment, brainDef, recordingActor(1, "carnivore"), {
      target: recordingActor(12, "herbivore"),
    });
    assert.deepEqual(run.faults, []);
    assert.deepEqual(run.said, ["herbivore 12"]);
  });

  test('WHEN [see] DO [say "Target: " plus it] shows the text joined to the target\'s text', () => {
    const environment = ecosimEnvironment();
    const brainDef = buildBrain(environment, {
      when: (t) => [t.get(mkSensorTileId(EcosimHostActions.See.key))],
      do: (t) => [
        t.get(mkActuatorTileId(EcosimHostActions.Say.key)),
        t.text("Target: "),
        t.get(mkOperatorTileId(CoreOpId.Add)),
        t.get(mkLiteralTileId(EcosimTypeIds.ActorRef, "it")),
      ],
    });

    assert.deepEqual(problemCodes(environment, brainDef), []);
    const run = think(environment, brainDef, recordingActor(1, "carnivore"), {
      target: recordingActor(12, "herbivore"),
    });
    assert.deepEqual(run.faults, []);
    assert.deepEqual(run.said, ["Target: herbivore 12"]);
  });
});

describe("the cheapest conversion of an ActorRef is the one to a number", () => {
  test("WHEN [held changed] DO [say held] reads the actor for changed as a number", () => {
    const environment = ecosimEnvironment();
    const brainDef = buildBrain(environment, {
      when: (t) => [t.variable("held", EcosimTypeIds.ActorRef), t.get(mkShaperTileId(CoreHostActions.Changed.key))],
      do: (t) => [t.get(mkActuatorTileId(EcosimHostActions.Say.key)), t.variable("held", EcosimTypeIds.ActorRef)],
    });

    const conversions = environment
      .linkBrain(brainDef)
      .diagnostics.toArray()
      .filter((d) => d.code === TypeDiagCode.DataTypeConverted)
      .map((d) => d.params?.expectedTypeIds?.toArray());
    // The first conversion is the WHEN side's operand of `changed`, the second
    // the DO side's argument of `say`.
    assert.deepEqual(conversions, [[CoreTypeIds.Number], [CoreTypeIds.String]]);
    assert.deepEqual(problemCodes(environment, brainDef), []);
  });
});
