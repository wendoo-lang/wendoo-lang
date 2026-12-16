/**
 * A call's argument values evaluate in placement order: bare values and
 * parameter values together, in the order their tiles are placed in the rule.
 * All values of one repeated slot evaluate together, at the position of the
 * slot's first value. A value the build drops stands, as nothing, at the
 * position of its tiles. A lone parameter word and a modifier place no value.
 * Evaluation stops at the first placed value that is nothing, bare or
 * parameter, and the call is suppressed. Each value is an inline host sensor
 * that appends its name to a shared log when it evaluates, so the log shows
 * the order. These tests run brains on the VM.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  coreModule,
  createHostActuator,
  createHostSensor,
  createWendooEnvironment,
  type ReadonlyList,
  type WendooEnvironment,
  type WendooModule,
} from "@wendoo/core";
import type { IBrainDef, IBrainTileDef } from "@wendoo/core/brain";
import { CoreControlFlowId, mkControlFlowTileId, mkOperatorTileId, mkVariableTileId } from "@wendoo/core/brain";
import { __test__appendTile } from "@wendoo/core/brain/__test__";
import { type BrainBuildDiagnostic, CompilationDiagCode, ParseDiagCode } from "@wendoo/core/brain/compiler";
import type { BrainPageDef, BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainDef } from "@wendoo/core/brain/model";
import {
  BrainTileLiteralDef,
  BrainTileModifierDef,
  BrainTileParameterDef,
  BrainTileVariableDef,
} from "@wendoo/core/brain/tiles";
import {
  type AsyncHandle,
  type BrainActionCallDef,
  type BrainActionCallSpec,
  bag,
  CoreOpId,
  CoreParameterId,
  CoreTypeIds,
  type ErrorValue,
  getPresenceSlotId,
  getSlotId,
  isListValue,
  mkCallDef,
  mkNumberValue,
  mkParameterTileId,
  mkStringValue,
  mod,
  NIL_VALUE,
  optional,
  param,
  repeated,
  TARGET_ACTION_ID_BASE,
  TARGET_FUNC_ID_BASE,
  TRUE_VALUE,
  type Value,
  VOID_VALUE,
} from "@wendoo/core/runtime";

const kSpeedParameterId = "argorder-speed";
const kTurnParameterId = "argorder-turn";
const kFlagParameterId = "argorder-flag";
const kItemParameterId = "argorder-item";
const kLabelParameterId = "argorder-label";
const kFastModifierId = "argorder-fast";

/** Host keys of the fixture's recording actions; each action logs its key when it runs. */
const Keys = {
  act: "argorder.act",
  defer: "argorder.defer",
  probe: "argorder.probe",
  gather: "argorder.gather",
  collect: "argorder.collect",
  mark: "argorder.mark",
  say: "argorder.say",
  sayAll: "argorder.sayAll",
  echo: "argorder.echo",
} as const;

/** Tiles, call definitions, and observations the fixture module contributes to a test environment. */
interface Fixture {
  readonly module: WendooModule;
  /**
   * Actuator taking an optional bare number, the number parameters `speed`
   * and `turn`, the number parameter `flag` declaring `optionalValue`, and the
   * modifier `fast`.
   */
  readonly act: IBrainTileDef;
  /** Asynchronous actuator taking the same arguments as `act`; settles its handle at once. */
  readonly defer: IBrainTileDef;
  /** Sensor reading true, taking the same arguments as `act`. */
  readonly probe: IBrainTileDef;
  /** Actuator gathering any number of bare numbers into one list, and taking the parameter `speed`. */
  readonly gather: IBrainTileDef;
  /** Actuator gathering the values of any number of `item` words into one list, and taking an optional bare number. */
  readonly collect: IBrainTileDef;
  /** Actuator taking no argument. */
  readonly mark: IBrainTileDef;
  /** Actuator taking an optional bare string and the string parameter `label`. */
  readonly say: IBrainTileDef;
  /** Actuator gathering any number of bare strings into one list, and taking the string parameter `label`. */
  readonly sayAll: IBrainTileDef;
  /** Inline sensor reading 1. */
  readonly a: IBrainTileDef;
  /** Inline sensor reading 2. */
  readonly b: IBrainTileDef;
  /** Inline sensor reading 3. */
  readonly c: IBrainTileDef;
  /** Inline sensor declared to read a number that reads nil. */
  readonly none: IBrainTileDef;
  /** Inline sensor taking one bare number and reading it back, recording each value it receives. */
  readonly echo: IBrainTileDef;
  readonly speed: IBrainTileDef;
  readonly turn: IBrainTileDef;
  readonly flag: IBrainTileDef;
  readonly item: IBrainTileDef;
  readonly label: IBrainTileDef;
  readonly fast: IBrainTileDef;
  /** Call definitions of `act`, `defer`, and `probe`, which share their slot layout. */
  readonly actCallDef: BrainActionCallDef;
  readonly gatherCallDef: BrainActionCallDef;
  readonly collectCallDef: BrainActionCallDef;
  readonly sayCallDef: BrainActionCallDef;
  readonly sayAllCallDef: BrainActionCallDef;
  /** Names of the value sensors and keys of the recording actions, in the order they ran. */
  readonly log: string[];
  /** Received argument buffers of every dispatch of the action with `key`, in dispatch order. */
  received(key: string): Value[][];
}

/** The arguments `act`, `defer`, and `probe` take. */
function actSpec(): BrainActionCallSpec {
  return bag(
    optional(param(CoreParameterId.AnonymousNumber, { name: "value", anonymous: true })),
    optional(param(kSpeedParameterId)),
    optional(param(kTurnParameterId)),
    optional(param(kFlagParameterId, { optionalValue: true })),
    optional(mod(kFastModifierId))
  );
}

/** A host module carrying the parameters, modifier, actions, and value sensors these tests place into rules. */
function createFixture(): Fixture {
  const log: string[] = [];
  const received = new Map<string, Value[][]>();
  let nextId = 0;

  const ids = () => {
    const offset = nextId++;
    return { actionId: TARGET_ACTION_ID_BASE + offset, fnId: TARGET_FUNC_ID_BASE + offset };
  };
  const note = (key: string, args: ReadonlyList<Value>): void => {
    log.push(key);
    const list = received.get(key) ?? [];
    list.push(args.toArray());
    received.set(key, list);
  };
  const exec = (key: string, result: Value) => ({
    exec: (_ctx: unknown, args: ReadonlyList<Value>): Value => {
      note(key, args);
      return result;
    },
  });
  const recorder = (key: string, callDef: BrainActionCallDef) =>
    createHostActuator({ key, ...ids(), callDef, fn: exec(key, VOID_VALUE) });
  const value = (name: string, read: Value) =>
    createHostSensor({
      key: `argorder.${name}`,
      ...ids(),
      callDef: mkCallDef(bag()),
      outputType: CoreTypeIds.Number,
      inline: true,
      fn: {
        exec: (): Value => {
          log.push(name);
          return read;
        },
      },
    });

  const speed = new BrainTileParameterDef(kSpeedParameterId, CoreTypeIds.Number);
  const turn = new BrainTileParameterDef(kTurnParameterId, CoreTypeIds.Number);
  const flag = new BrainTileParameterDef(kFlagParameterId, CoreTypeIds.Number);
  const item = new BrainTileParameterDef(kItemParameterId, CoreTypeIds.Number);
  const label = new BrainTileParameterDef(kLabelParameterId, CoreTypeIds.String);
  const fast = new BrainTileModifierDef(kFastModifierId);

  const actCallDef = mkCallDef(actSpec());
  const gatherCallDef = mkCallDef(
    bag(
      repeated(param(CoreParameterId.AnonymousNumber, { name: "value", anonymous: true }), { min: 0 }),
      optional(param(kSpeedParameterId))
    )
  );
  const collectCallDef = mkCallDef(
    bag(
      repeated(param(kItemParameterId), { min: 0 }),
      optional(param(CoreParameterId.AnonymousNumber, { name: "value", anonymous: true }))
    )
  );
  const sayCallDef = mkCallDef(
    bag(
      optional(param(CoreParameterId.AnonymousString, { name: "text", anonymous: true })),
      optional(param(kLabelParameterId))
    )
  );
  const sayAllCallDef = mkCallDef(
    bag(
      repeated(param(CoreParameterId.AnonymousString, { name: "text", anonymous: true }), { min: 0 }),
      optional(param(kLabelParameterId))
    )
  );

  const act = recorder(Keys.act, actCallDef);
  const defer = createHostActuator({
    key: Keys.defer,
    ...ids(),
    callDef: mkCallDef(actSpec()),
    isAsync: true,
    fn: {
      exec: (_ctx: unknown, args: ReadonlyList<Value>, handle: AsyncHandle): void => {
        note(Keys.defer, args);
        handle.resolve(VOID_VALUE);
      },
    },
  });
  const probe = createHostSensor({
    key: Keys.probe,
    ...ids(),
    callDef: mkCallDef(actSpec()),
    outputType: CoreTypeIds.Boolean,
    fn: exec(Keys.probe, TRUE_VALUE),
  });
  const gather = recorder(Keys.gather, gatherCallDef);
  const collect = recorder(Keys.collect, collectCallDef);
  const mark = recorder(Keys.mark, mkCallDef(bag()));
  const say = recorder(Keys.say, sayCallDef);
  const sayAll = recorder(Keys.sayAll, sayAllCallDef);
  const a = value("a", mkNumberValue(1));
  const b = value("b", mkNumberValue(2));
  const c = value("c", mkNumberValue(3));
  const none = value("none", NIL_VALUE);
  const echo = createHostSensor({
    key: Keys.echo,
    ...ids(),
    callDef: mkCallDef(bag(param(CoreParameterId.AnonymousNumber, { name: "value", anonymous: true }))),
    outputType: CoreTypeIds.Number,
    inline: true,
    fn: {
      exec: (_ctx: unknown, args: ReadonlyList<Value>): Value => {
        note(Keys.echo, args);
        return args.get(0);
      },
    },
  });

  const module: WendooModule = {
    id: "argument-order-spec-host",
    install(api): void {
      for (const tile of [speed, turn, flag, item, label, fast]) {
        api.registerTile(tile);
      }
      for (const actuator of [act, defer, gather, collect, mark, say, sayAll]) {
        api.registerHostActuator(actuator);
      }
      for (const sensor of [probe, a, b, c, none, echo]) {
        api.registerHostSensor(sensor);
      }
    },
  };

  return {
    module,
    act: act.tile,
    defer: defer.tile,
    probe: probe.tile,
    gather: gather.tile,
    collect: collect.tile,
    mark: mark.tile,
    say: say.tile,
    sayAll: sayAll.tile,
    a: a.tile,
    b: b.tile,
    c: c.tile,
    none: none.tile,
    echo: echo.tile,
    speed,
    turn,
    flag,
    item,
    label,
    fast,
    actCallDef,
    gatherCallDef,
    collectCallDef,
    sayCallDef,
    sayAllCallDef,
    log,
    received: (key) => received.get(key) ?? [],
  };
}

/** What a test authors against: the environment, an empty single-rule brain, the fixture, and the core open and close paren tiles. */
interface Authoring {
  readonly environment: WendooEnvironment;
  readonly brainDef: BrainDef;
  readonly rule: BrainRuleDef;
  readonly fixture: Fixture;
  readonly open: IBrainTileDef;
  readonly close: IBrainTileDef;
}

/** An environment carrying a fresh fixture, and an empty single-rule brain in it. */
function newBrain(): Authoring {
  const fixture = createFixture();
  const environment = createWendooEnvironment({ modules: [coreModule(), fixture.module] });
  const tiles = environment.brainServices.edit.tiles;
  const brainDef = BrainDef.emptyBrainDef(environment.brainServices, "Argument Order Brain");
  const page = brainDef.pages().get(0) as BrainPageDef;
  return {
    environment,
    brainDef,
    rule: page.children().get(0) as BrainRuleDef,
    fixture,
    open: tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!,
    close: tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!,
  };
}

/** Appends an empty rule to the first page of `brainDef`, and returns it. */
function appendRule(brainDef: BrainDef): BrainRuleDef {
  return (brainDef.pages().get(0) as BrainPageDef).appendNewRule();
}

/** Appends `tiles` to a rule side, in order. */
function append(side: ReturnType<BrainRuleDef["do"]>, ...tiles: IBrainTileDef[]): void {
  for (const tile of tiles) {
    __test__appendTile(side, tile);
  }
}

/** What a build-and-run of one brain observed. */
interface RunOutcome {
  /** Every diagnostic the build reported. */
  readonly diagnostics: BrainBuildDiagnostic[];
  /** Every fault the VM raised while the brain ran. */
  readonly faults: ErrorValue[];
}

/** Links `def`, then runs `thinks` thinks of it, collecting diagnostics and faults. */
function buildAndRun(environment: WendooEnvironment, def: IBrainDef, thinks = 1): RunOutcome {
  const build = environment.linkBrain(def);
  const faults: ErrorValue[] = [];
  const brain = environment.createBrain(def, {
    vmEvents: {
      onFiberFault: ({ err }) => {
        faults.push(err);
      },
    },
  });
  brain.startup();
  for (let i = 0; i < thinks; i++) {
    brain.think(16 * (i + 1));
  }
  return { diagnostics: build.diagnostics.toArray(), faults };
}

/** Asserts `outcome` built without an error and ran without a VM fault. */
function assertRanClean(outcome: RunOutcome): void {
  assert.deepEqual(
    outcome.diagnostics.filter((d) => d.severity === "error").map((d) => d.code),
    [],
    "the brain must build"
  );
  assert.deepEqual(
    outcome.faults.map((f) => f.code),
    [],
    `the brain must run without faulting: ${outcome.faults.map((f) => f.message).join(" | ")}`
  );
}

/** Asserts the action with `key` was dispatched once, and returns the buffer it received. */
function onlyCall(fixture: Fixture, key: string): Value[] {
  const calls = fixture.received(key);
  assert.equal(calls.length, 1, `${key} is dispatched once`);
  return calls[0]!;
}

/** The value of the tile with `tileId` in a buffer of a call to an action with `callDef`. */
function slot(args: Value[], callDef: BrainActionCallDef, tileId: string): Value | undefined {
  return args[getSlotId(callDef, tileId)];
}

/** The value of the bare slot in a buffer of a call to an action with `callDef`. */
function bareSlot(args: Value[], callDef: BrainActionCallDef): Value | undefined {
  return slot(args, callDef, mkParameterTileId(CoreParameterId.AnonymousNumber));
}

/** The value of the bare string slot in a buffer of a call to an action with `callDef`. */
function bareStringSlot(args: Value[], callDef: BrainActionCallDef): Value | undefined {
  return slot(args, callDef, mkParameterTileId(CoreParameterId.AnonymousString));
}

/** Number values of `values`, in order. */
function numbers(...values: number[]): Value[] {
  return values.map((v) => mkNumberValue(v));
}

/** The elements of `value`, which must be a list. */
function elements(value: Value | undefined): Value[] {
  assert.ok(isListValue(value), "the repeated slot holds a list");
  return value.v.toArray();
}

describe("bare and parameter values evaluate in placement order", () => {
  test("an actuator's parameter value placed before its bare value evaluates first", () => {
    const { environment, brainDef, rule, fixture } = newBrain();
    const f = fixture;
    append(rule.do(), f.act, f.speed, f.a, f.b);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(f.log, ["a", "b", Keys.act]);
    const args = onlyCall(f, Keys.act);
    assert.deepEqual(slot(args, f.actCallDef, f.speed.tileId), mkNumberValue(1));
    assert.deepEqual(bareSlot(args, f.actCallDef), mkNumberValue(2));
  });

  test("an actuator's bare value placed before its parameter value evaluates first", () => {
    const { environment, brainDef, rule, fixture } = newBrain();
    const f = fixture;
    append(rule.do(), f.act, f.a, f.speed, f.b);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(f.log, ["a", "b", Keys.act]);
    const args = onlyCall(f, Keys.act);
    assert.deepEqual(bareSlot(args, f.actCallDef), mkNumberValue(1));
    assert.deepEqual(slot(args, f.actCallDef, f.speed.tileId), mkNumberValue(2));
  });

  test("a sensor's parameter value placed before its bare value evaluates first", () => {
    const { environment, brainDef, rule, fixture } = newBrain();
    const f = fixture;
    append(rule.when(), f.probe, f.speed, f.a, f.b);
    append(rule.do(), f.mark);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(f.log, ["a", "b", Keys.probe, Keys.mark]);
    const args = onlyCall(f, Keys.probe);
    assert.deepEqual(slot(args, f.actCallDef, f.speed.tileId), mkNumberValue(1));
    assert.deepEqual(bareSlot(args, f.actCallDef), mkNumberValue(2));
  });

  test("a sensor's bare value placed before its parameter value evaluates first", () => {
    const { environment, brainDef, rule, fixture } = newBrain();
    const f = fixture;
    append(rule.when(), f.probe, f.a, f.speed, f.b);
    append(rule.do(), f.mark);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(f.log, ["a", "b", Keys.probe, Keys.mark]);
    const args = onlyCall(f, Keys.probe);
    assert.deepEqual(bareSlot(args, f.actCallDef), mkNumberValue(1));
    assert.deepEqual(slot(args, f.actCallDef, f.speed.tileId), mkNumberValue(2));
  });

  test("a parameter, a bare, and a parameter value evaluate in placement order, each in its own slot", () => {
    const { environment, brainDef, rule, fixture } = newBrain();
    const f = fixture;
    append(rule.do(), f.act, f.speed, f.a, f.b, f.turn, f.c);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(f.log, ["a", "b", "c", Keys.act]);
    const args = onlyCall(f, Keys.act);
    assert.deepEqual(slot(args, f.actCallDef, f.speed.tileId), mkNumberValue(1));
    assert.deepEqual(bareSlot(args, f.actCallDef), mkNumberValue(2));
    assert.deepEqual(slot(args, f.actCallDef, f.turn.tileId), mkNumberValue(3));
  });

  test("a sensor's parameter, bare, and parameter values evaluate in placement order, each in its own slot", () => {
    const { environment, brainDef, rule, fixture } = newBrain();
    const f = fixture;
    append(rule.when(), f.probe, f.turn, f.a, f.b, f.speed, f.c);
    append(rule.do(), f.mark);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(f.log, ["a", "b", "c", Keys.probe, Keys.mark]);
    const args = onlyCall(f, Keys.probe);
    assert.deepEqual(slot(args, f.actCallDef, f.turn.tileId), mkNumberValue(1));
    assert.deepEqual(bareSlot(args, f.actCallDef), mkNumberValue(2));
    assert.deepEqual(slot(args, f.actCallDef, f.speed.tileId), mkNumberValue(3));
  });

  test("an asynchronous actuator's parameter and bare values evaluate in placement order, either placed first", () => {
    /** A placement's name, its value tiles, and the values its parameter slot and its bare slot receive. */
    type PlacementCase = [string, (f: Fixture) => IBrainTileDef[], number, number];
    const cases: PlacementCase[] = [
      ["parameter first", (f) => [f.speed, f.a, f.b], 1, 2],
      ["bare first", (f) => [f.a, f.speed, f.b], 2, 1],
    ];
    for (const [name, place, speed, bare] of cases) {
      const { environment, brainDef, rule, fixture } = newBrain();
      const f = fixture;
      append(rule.do(), f.defer, ...place(f));

      const outcome = buildAndRun(environment, brainDef);

      assertRanClean(outcome);
      assert.deepEqual(f.log, ["a", "b", Keys.defer], `${name}: the values evaluate in placement order`);
      const args = onlyCall(f, Keys.defer);
      assert.deepEqual(slot(args, f.actCallDef, f.speed.tileId), mkNumberValue(speed), `${name}: the parameter value`);
      assert.deepEqual(bareSlot(args, f.actCallDef), mkNumberValue(bare), `${name}: the bare value`);
    }
  });
});

describe("a repeated slot's values evaluate together at the slot's first value", () => {
  test("a parameter value placed between two values of a repeated bare slot evaluates after both", () => {
    const { environment, brainDef, rule, fixture } = newBrain();
    const f = fixture;
    append(rule.do(), f.gather, f.a, f.speed, f.b, f.c);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(f.log, ["a", "c", "b", Keys.gather]);
    const args = onlyCall(f, Keys.gather);
    assert.deepEqual(elements(bareSlot(args, f.gatherCallDef)), numbers(1, 3));
    assert.deepEqual(slot(args, f.gatherCallDef, f.speed.tileId), mkNumberValue(2));
  });

  test("a repeated bare slot placed after a parameter value evaluates after it", () => {
    const { environment, brainDef, rule, fixture } = newBrain();
    const f = fixture;
    append(rule.do(), f.gather, f.speed, f.a, f.b, f.c);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(f.log, ["a", "b", "c", Keys.gather]);
    const args = onlyCall(f, Keys.gather);
    assert.deepEqual(slot(args, f.gatherCallDef, f.speed.tileId), mkNumberValue(1));
    assert.deepEqual(elements(bareSlot(args, f.gatherCallDef)), numbers(2, 3));
  });

  test("a bare value placed between two values of a repeated parameter evaluates after both", () => {
    const { environment, brainDef, rule, fixture } = newBrain();
    const f = fixture;
    append(rule.do(), f.collect, f.item, f.a, f.b, f.item, f.c);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(f.log, ["a", "c", "b", Keys.collect]);
    const args = onlyCall(f, Keys.collect);
    assert.deepEqual(elements(slot(args, f.collectCallDef, f.item.tileId)), numbers(1, 3));
    assert.deepEqual(bareSlot(args, f.collectCallDef), mkNumberValue(2));
  });
});

describe("a bare value that is nothing stops evaluation where it is placed", () => {
  test("the values placed before it evaluate, a parameter value included, and those after it do not", () => {
    const { environment, brainDef, rule, fixture } = newBrain();
    const f = fixture;
    append(rule.do(), f.act, f.speed, f.a, f.none, f.turn, f.b);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(f.log, ["a", "none"], "act is suppressed");
    assert.deepEqual(f.received(Keys.act), []);
  });

  test("a sensor's values placed before it evaluate, and those after it do not", () => {
    const { environment, brainDef, rule, fixture } = newBrain();
    const f = fixture;
    append(rule.when(), f.probe, f.speed, f.a, f.none, f.turn, f.b);
    append(rule.do(), f.mark);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(f.log, ["a", "none"], "probe reads nothing, so the rule does not fire");
    assert.deepEqual(f.received(Keys.probe), []);
  });

  test("a bare value that is nothing in a repeated slot placed after a parameter value stops evaluation within the slot", () => {
    const { environment, brainDef, rule, fixture } = newBrain();
    const f = fixture;
    append(rule.do(), f.gather, f.speed, f.a, f.b, f.none, f.c);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(f.log, ["a", "b", "none"], "gather is suppressed");
    assert.deepEqual(f.received(Keys.gather), []);
  });

  test("a bare value that is nothing in a repeated slot stops evaluation before a parameter value placed inside the slot", () => {
    const { environment, brainDef, rule, fixture } = newBrain();
    const f = fixture;
    append(rule.do(), f.gather, f.a, f.speed, f.b, f.none, f.c);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(f.log, ["a", "none"], "gather is suppressed");
    assert.deepEqual(f.received(Keys.gather), []);
  });

  test("a bare value that is nothing placed between two values of a repeated parameter stops evaluation after both", () => {
    const { environment, brainDef, rule, fixture } = newBrain();
    const f = fixture;
    append(rule.do(), f.collect, f.item, f.a, f.none, f.item, f.b);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(f.log, ["a", "b", "none"], "collect is suppressed");
    assert.deepEqual(f.received(Keys.collect), []);
  });

  test("a value the build drops in a repeated bare slot stops evaluation before a parameter value placed inside the slot", () => {
    const { environment, brainDef, rule, fixture, open, close } = newBrain();
    const f = fixture;
    append(rule.do(), f.gather, f.a, f.speed, f.b, open, close, f.c);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.ok(
      outcome.diagnostics.some((d) => d.code === CompilationDiagCode.UncompilableExpressionDropped),
      "the empty group is reported as a drop"
    );
    assert.deepEqual(f.log, ["a"], "gather is suppressed");
    assert.deepEqual(f.received(Keys.gather), []);
  });

  test("a bare value the build drops placed between two values of a repeated parameter stops evaluation after both", () => {
    const { environment, brainDef, rule, fixture, open, close } = newBrain();
    const f = fixture;
    append(rule.do(), f.collect, f.item, f.a, open, close, f.item, f.b);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.ok(
      outcome.diagnostics.some((d) => d.code === CompilationDiagCode.UncompilableExpressionDropped),
      "the empty group is reported as a drop"
    );
    assert.deepEqual(f.log, ["a", "b"], "collect is suppressed");
    assert.deepEqual(f.received(Keys.collect), []);
  });

  test("a bare value the build drops stands as nothing at the position of its tiles and suppresses the call", () => {
    const { environment, brainDef, rule, fixture, open, close } = newBrain();
    const f = fixture;
    append(rule.do(), f.act, f.speed, f.a, open, close, f.turn, f.b);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.ok(
      outcome.diagnostics.some((d) => d.code === CompilationDiagCode.UncompilableExpressionDropped),
      "the empty group is reported as a drop"
    );
    assert.deepEqual(f.log, ["a"], "act is suppressed");
    assert.deepEqual(f.received(Keys.act), []);
  });
});

describe("a parameter value that is nothing stops evaluation where it is placed", () => {
  test("placed before a bare value, it suppresses the call and the bare value does not evaluate", () => {
    const { environment, brainDef, rule, fixture } = newBrain();
    const f = fixture;
    append(rule.do(), f.act, f.speed, f.none, f.a);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(f.log, ["none"], "act is suppressed");
    assert.deepEqual(f.received(Keys.act), []);
  });

  test("placed after a bare value, it suppresses the call after the bare value evaluated", () => {
    const { environment, brainDef, rule, fixture } = newBrain();
    const f = fixture;
    append(rule.do(), f.act, f.a, f.speed, f.none);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(f.log, ["a", "none"], "act is suppressed");
    assert.deepEqual(f.received(Keys.act), []);
  });

  test("a sensor's values placed before it evaluate, and those after it do not", () => {
    const { environment, brainDef, rule, fixture } = newBrain();
    const f = fixture;
    append(rule.when(), f.probe, f.a, f.speed, f.none, f.turn, f.b);
    append(rule.do(), f.mark);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(f.log, ["a", "none"], "probe reads nothing, so the rule does not fire");
    assert.deepEqual(f.received(Keys.probe), []);
  });

  test("an element of a repeated parameter that is nothing suppresses the call after the elements before it evaluated", () => {
    const { environment, brainDef, rule, fixture } = newBrain();
    const f = fixture;
    append(rule.do(), f.collect, f.item, f.a, f.b, f.item, f.none, f.item, f.c);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(f.log, ["a", "none"], "collect is suppressed");
    assert.deepEqual(f.received(Keys.collect), []);
  });

  test("a parameter value the build drops stands as nothing at the position of its tiles and suppresses the call", () => {
    const { environment, brainDef, rule, fixture, open, close } = newBrain();
    const f = fixture;
    append(rule.do(), f.act, f.turn, f.a, f.speed, open, close, f.b);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.ok(
      outcome.diagnostics.some((d) => d.code === CompilationDiagCode.UncompilableExpressionDropped),
      "the empty group is reported as a drop"
    );
    assert.deepEqual(f.log, ["a"], "act is suppressed");
    assert.deepEqual(f.received(Keys.act), []);
  });

  test("an element of a repeated parameter the build drops suppresses the call after the elements before it evaluated", () => {
    const { environment, brainDef, rule, fixture, open, close } = newBrain();
    const f = fixture;
    append(rule.do(), f.collect, f.item, f.a, f.b, f.item, open, close);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.ok(
      outcome.diagnostics.some((d) => d.code === CompilationDiagCode.UncompilableExpressionDropped),
      "the empty group is reported as a drop"
    );
    assert.deepEqual(f.log, ["a"], "collect is suppressed");
    assert.deepEqual(f.received(Keys.collect), []);
  });

  test("a value that is nothing behind a parameter word declaring `optionalValue` suppresses the call", () => {
    const { environment, brainDef, rule, fixture } = newBrain();
    const f = fixture;
    append(rule.do(), f.act, f.speed, f.a, f.flag, f.none, f.b);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(f.log, ["a", "none"], "act is suppressed");
    assert.deepEqual(f.received(Keys.act), []);
  });
});

describe("a nested call that is suppressed places nothing", () => {
  test("a sensor's parameter value that is a grouped sensor call suppressed by its own bare value suppresses the sensor, and its rule does not fire", () => {
    const { environment, brainDef, rule, fixture, open, close } = newBrain();
    const f = fixture;
    append(rule.when(), f.probe, f.speed, open, f.echo, f.none, close);
    append(rule.do(), f.act);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(f.log, ["none"], "echo and probe are suppressed");
    assert.deepEqual(f.received(Keys.echo), []);
    assert.deepEqual(f.received(Keys.probe), []);
    assert.deepEqual(f.received(Keys.act), []);
  });

  test("a sensor's parameter value that is a grouped sensor call given a bare value runs both, and its rule fires", () => {
    const { environment, brainDef, rule, fixture, open, close } = newBrain();
    const f = fixture;
    append(rule.when(), f.probe, f.speed, open, f.echo, f.a, close);
    append(rule.do(), f.act);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(f.log, ["a", Keys.echo, Keys.probe, Keys.act]);
    assert.deepEqual(onlyCall(f, Keys.echo), [mkNumberValue(1)]);
    assert.deepEqual(slot(onlyCall(f, Keys.probe), f.actCallDef, f.speed.tileId), mkNumberValue(1));
  });
});

describe("a word that places no value takes no position", () => {
  test("a lone parameter word between two values leaves their order, and sets its presence slot", () => {
    const { environment, brainDef, rule, fixture } = newBrain();
    const f = fixture;
    append(rule.do(), f.act, f.speed, f.a, f.flag, f.turn, f.b, f.c);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(f.log, ["a", "b", "c", Keys.act]);
    const args = onlyCall(f, Keys.act);
    assert.deepEqual(slot(args, f.actCallDef, f.speed.tileId), mkNumberValue(1));
    assert.deepEqual(slot(args, f.actCallDef, f.turn.tileId), mkNumberValue(2));
    assert.deepEqual(bareSlot(args, f.actCallDef), mkNumberValue(3));
    assert.deepEqual(slot(args, f.actCallDef, f.flag.tileId), NIL_VALUE);
    assert.deepEqual(args[getPresenceSlotId(f.actCallDef, f.flag.tileId)], TRUE_VALUE);
  });

  test("the values around a modifier evaluate in placement order, and the modifier arrives as its count", () => {
    const { environment, brainDef, rule, fixture } = newBrain();
    const f = fixture;
    append(rule.do(), f.act, f.speed, f.a, f.fast, f.b);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(f.log, ["a", "b", Keys.act]);
    const args = onlyCall(f, Keys.act);
    assert.deepEqual(slot(args, f.actCallDef, f.speed.tileId), mkNumberValue(1));
    assert.deepEqual(bareSlot(args, f.actCallDef), mkNumberValue(2));
    assert.deepEqual(slot(args, f.actCallDef, f.fast.tileId), mkNumberValue(1));
  });
});

describe("each placed value converts into its own slot", () => {
  test("a parameter value and the bare value placed after it each convert to their own slot's type", () => {
    const { environment, brainDef, rule, fixture } = newBrain();
    const f = fixture;
    append(rule.do(), f.say, f.label, f.a, f.b);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(f.log, ["a", "b", Keys.say]);
    const args = onlyCall(f, Keys.say);
    assert.deepEqual(slot(args, f.sayCallDef, f.label.tileId), mkStringValue("1"));
    assert.deepEqual(bareStringSlot(args, f.sayCallDef), mkStringValue("2"));
  });

  test("a bare value and the parameter value placed after it each convert to their own slot's type", () => {
    const { environment, brainDef, rule, fixture } = newBrain();
    const f = fixture;
    append(rule.do(), f.say, f.a, f.label, f.b);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(f.log, ["a", "b", Keys.say]);
    const args = onlyCall(f, Keys.say);
    assert.deepEqual(bareStringSlot(args, f.sayCallDef), mkStringValue("1"));
    assert.deepEqual(slot(args, f.sayCallDef, f.label.tileId), mkStringValue("2"));
  });

  test("a repeated bare slot's values and the parameter value placed between them each convert to their own slot's type", () => {
    const { environment, brainDef, rule, fixture } = newBrain();
    const f = fixture;
    append(rule.do(), f.sayAll, f.a, f.label, f.b, f.c);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(f.log, ["a", "c", "b", Keys.sayAll]);
    const args = onlyCall(f, Keys.sayAll);
    assert.deepEqual(elements(bareStringSlot(args, f.sayAllCallDef)), [mkStringValue("1"), mkStringValue("3")]);
    assert.deepEqual(slot(args, f.sayAllCallDef, f.label.tileId), mkStringValue("2"));
  });
});

describe("a suppressed call leaves the brain running", () => {
  test("an actuator suppressed after two parameter values leaves the next rule running on every think", () => {
    const { environment, brainDef, rule, fixture } = newBrain();
    const f = fixture;
    append(rule.do(), f.act, f.speed, f.a, f.turn, f.b, f.none);
    append(appendRule(brainDef).do(), f.mark);

    const outcome = buildAndRun(environment, brainDef, 3);

    assertRanClean(outcome);
    const think = ["a", "b", "none", Keys.mark];
    assert.deepEqual(f.log, [...think, ...think, ...think]);
    assert.deepEqual(f.received(Keys.act), []);
  });

  test("a sensor suppressed after two parameter values leaves the next rule running on every think", () => {
    const { environment, brainDef, rule, fixture } = newBrain();
    const f = fixture;
    append(rule.when(), f.probe, f.turn, f.a, f.speed, f.b, f.none);
    append(rule.do(), f.act);
    append(appendRule(brainDef).do(), f.mark);

    const outcome = buildAndRun(environment, brainDef, 3);

    assertRanClean(outcome);
    const think = ["a", "b", "none", Keys.mark];
    assert.deepEqual(f.log, [...think, ...think, ...think], "probe reads nothing, so its rule does not fire");
    assert.deepEqual(f.received(Keys.probe), []);
    assert.deepEqual(f.received(Keys.act), []);
  });
});

describe("an assignment placed as an argument value", () => {
  test("the rule builds with the diagnostic at warning severity, and the assignment runs as the bare value", () => {
    const { environment, brainDef, rule, fixture } = newBrain();
    const f = fixture;
    const count = new BrainTileVariableDef(
      mkVariableTileId("argorder.count"),
      "count",
      CoreTypeIds.Number,
      "argorder.count"
    );
    brainDef.catalog().registerTileDef(count);
    const assign = environment.brainServices.edit.tiles.get(mkOperatorTileId(CoreOpId.Assign))!;
    const seven = new BrainTileLiteralDef(CoreTypeIds.Number, 7, {}, environment.brainServices);
    append(rule.do(), f.act, count, assign, seven);
    // The second rule reads the variable the first rule's bare value assigned.
    append(appendRule(brainDef).do(), f.act, f.speed, count);

    const build = environment.linkBrain(brainDef);
    assert.ok(build.program, "a warning does not block the program");
    assert.deepEqual(
      build.diagnostics.toArray().map((d) => [d.code, d.severity]),
      [[ParseDiagCode.AssignmentInArgumentValue, "warning"]]
    );

    assertRanClean(buildAndRun(environment, brainDef));
    const [first, second] = f.received(Keys.act);
    assert.deepEqual(bareSlot(first!, f.actCallDef), mkNumberValue(7));
    assert.deepEqual(slot(second!, f.actCallDef, f.speed.tileId), mkNumberValue(7));
  });
});
