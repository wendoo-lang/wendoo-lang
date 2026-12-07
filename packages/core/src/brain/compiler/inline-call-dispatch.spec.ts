/**
 * An inline call with arguments compiles to the ordinary sensor call: its
 * function receives the dispatch buffer a statement-level call with the same
 * argument tiles receives, its result feeds the operator or the call it stands
 * in, a call nested in its argument value runs before it, its argument values
 * type-check and convert into their slots, and a placed argument value that
 * is nothing suppresses it as it suppresses any call. Each host action records
 * the buffer it receives and appends its key to a shared log when it runs.
 * These tests run brains on the VM.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  coreModule,
  createHostActuator,
  createHostSensor,
  createWendooEnvironment,
  List,
  type ReadonlyList,
  type WendooEnvironment,
  type WendooModule,
} from "@wendoo/core";
import type { IBrainDef, IBrainTileDef } from "@wendoo/core/brain";
import { CoreControlFlowId, mkControlFlowTileId, mkOperatorTileId, mkVariableTileId } from "@wendoo/core/brain";
import { __test__appendTile } from "@wendoo/core/brain/__test__";
import { type BrainBuildDiagnostic, TypeDiagCode } from "@wendoo/core/brain/compiler";
import type { BrainPageDef, BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainDef } from "@wendoo/core/brain/model";
import {
  BrainTileLiteralDef,
  BrainTileModifierDef,
  BrainTileParameterDef,
  BrainTileVariableDef,
} from "@wendoo/core/brain/tiles";
import {
  type BrainActionCallDef,
  type BrainActionCallSpec,
  bag,
  CoreOpId,
  CoreParameterId,
  CoreTypeIds,
  type ErrorValue,
  getPresenceSlotId,
  getSlotId,
  isNumberValue,
  mkCallDef,
  mkNumberValue,
  mkParameterTileId,
  mod,
  NIL_VALUE,
  optional,
  param,
  TARGET_ACTION_ID_BASE,
  TARGET_FUNC_ID_BASE,
  TRUE_VALUE,
  type Value,
  VOID_VALUE,
} from "@wendoo/core/runtime";

const kPeriodParameterId = "inlinedispatch-period";
const kFlagParameterId = "inlinedispatch-flag";
const kSpeedParameterId = "inlinedispatch-speed";
const kFastModifierId = "inlinedispatch-fast";

/** Host keys of the fixture's recording actions; each action logs its key when it runs. */
const Keys = {
  wave: "inlinedispatch.wave",
  waveStatement: "inlinedispatch.wave-statement",
  jitter: "inlinedispatch.jitter",
  act: "inlinedispatch.act",
  mark: "inlinedispatch.mark",
} as const;

/** Tiles, call definitions, and observations the fixture module contributes to a test environment. */
interface Fixture {
  readonly module: WendooModule;
  /**
   * Inline Number sensor taking an optional bare number, the number parameter
   * `period`, the number parameter `flag` declaring `optionalValue`, and the
   * modifier `fast`. Reads the sum of its bare value and its `period` value,
   * each counting as 0 when absent.
   */
  readonly wave: IBrainTileDef;
  /** Statement-level sensor with a call definition built from `wave`'s spec and the reading of `wave`. */
  readonly waveStatement: IBrainTileDef;
  /** Inline Number sensor taking an optional bare number; reads ten times it, or 0 without one. */
  readonly jitter: IBrainTileDef;
  /** Inline sensor declared to read a number that reads nil. */
  readonly none: IBrainTileDef;
  /** Actuator taking an optional bare number and the number parameter `speed`. */
  readonly act: IBrainTileDef;
  /** Actuator taking no argument. */
  readonly mark: IBrainTileDef;
  readonly period: IBrainTileDef;
  readonly flag: IBrainTileDef;
  readonly speed: IBrainTileDef;
  readonly fast: IBrainTileDef;
  /** Variable of a struct type from which no conversion reaches Number. */
  readonly spot: IBrainTileDef;
  /** Call definition of `wave`; `waveStatement`'s is built from the same spec, so its slot ids match. */
  readonly waveCallDef: BrainActionCallDef;
  readonly jitterCallDef: BrainActionCallDef;
  readonly actCallDef: BrainActionCallDef;
  /** Keys of the recording actions and the name of `none`, in the order they ran. */
  readonly log: string[];
  /** Received argument buffers of every dispatch of the action with `key`, in dispatch order. */
  received(key: string): Value[][];
}

/** The arguments `wave` and `waveStatement` take. */
function waveSpec(): BrainActionCallSpec {
  return bag(
    optional(param(CoreParameterId.AnonymousNumber, { name: "value", anonymous: true })),
    optional(param(kPeriodParameterId)),
    optional(param(kFlagParameterId, { optionalValue: true })),
    optional(mod(kFastModifierId))
  );
}

/** The number `value` holds, or 0 when it holds none. */
function numberOr0(value: Value | undefined): number {
  return isNumberValue(value) ? value.v : 0;
}

/**
 * Builds the whole fixture: a host module carrying the parameters, modifier,
 * actions, and value sensors these tests place into rules, with those tiles,
 * their call definitions, and the run log and received buffers.
 */
function createFixture(): Fixture {
  const log: string[] = [];
  const received = new Map<string, Value[][]>();
  let nextId = 0;

  const ids = () => {
    const offset = nextId++;
    return { actionId: TARGET_ACTION_ID_BASE + offset, fnId: TARGET_FUNC_ID_BASE + offset };
  };
  const note = (key: string, args: ReadonlyList<Value>): Value[] => {
    log.push(key);
    const buffer = args.toArray();
    const list = received.get(key) ?? [];
    list.push(buffer);
    received.set(key, list);
    return buffer;
  };

  const period = new BrainTileParameterDef(kPeriodParameterId, CoreTypeIds.Number);
  const flag = new BrainTileParameterDef(kFlagParameterId, CoreTypeIds.Number);
  const speed = new BrainTileParameterDef(kSpeedParameterId, CoreTypeIds.Number);
  const fast = new BrainTileModifierDef(kFastModifierId);

  const waveCallDef = mkCallDef(waveSpec());
  const jitterCallDef = mkCallDef(
    bag(optional(param(CoreParameterId.AnonymousNumber, { name: "value", anonymous: true })))
  );
  const actCallDef = mkCallDef(
    bag(
      optional(param(CoreParameterId.AnonymousNumber, { name: "value", anonymous: true })),
      optional(param(kSpeedParameterId))
    )
  );

  const waveReading = (key: string) => ({
    exec: (_ctx: unknown, args: ReadonlyList<Value>): Value => {
      const buffer = note(key, args);
      const bare = buffer[getSlotId(waveCallDef, mkParameterTileId(CoreParameterId.AnonymousNumber))];
      const periodValue = buffer[getSlotId(waveCallDef, period.tileId)];
      return mkNumberValue(numberOr0(bare) + numberOr0(periodValue));
    },
  });
  const wave = createHostSensor({
    key: Keys.wave,
    ...ids(),
    callDef: waveCallDef,
    outputType: CoreTypeIds.Number,
    inline: true,
    fn: waveReading(Keys.wave),
  });
  const waveStatement = createHostSensor({
    key: Keys.waveStatement,
    ...ids(),
    callDef: mkCallDef(waveSpec()),
    outputType: CoreTypeIds.Number,
    fn: waveReading(Keys.waveStatement),
  });
  const jitter = createHostSensor({
    key: Keys.jitter,
    ...ids(),
    callDef: jitterCallDef,
    outputType: CoreTypeIds.Number,
    inline: true,
    fn: {
      exec: (_ctx: unknown, args: ReadonlyList<Value>): Value => {
        const buffer = note(Keys.jitter, args);
        return mkNumberValue(10 * numberOr0(buffer[0]));
      },
    },
  });
  const none = createHostSensor({
    key: "inlinedispatch.none",
    ...ids(),
    callDef: mkCallDef(bag()),
    outputType: CoreTypeIds.Number,
    inline: true,
    fn: {
      exec: (): Value => {
        log.push("none");
        return NIL_VALUE;
      },
    },
  });
  const recorder = (key: string, callDef: BrainActionCallDef) =>
    createHostActuator({
      key,
      ...ids(),
      callDef,
      fn: {
        exec: (_ctx: unknown, args: ReadonlyList<Value>): Value => {
          note(key, args);
          return VOID_VALUE;
        },
      },
    });
  const act = recorder(Keys.act, actCallDef);
  const mark = recorder(Keys.mark, mkCallDef(bag()));

  let spot: BrainTileVariableDef | undefined;
  const module: WendooModule = {
    id: "inline-call-dispatch-spec-host",
    install(api): void {
      const spotTypeId = api.brainServices.runtime.types.addStructType("InlineDispatchSpot", {
        atomId: 40750,
        fields: List.from([{ name: "x", typeId: CoreTypeIds.Number, fieldIndex: 0 }]),
      });
      spot = new BrainTileVariableDef(
        mkVariableTileId("inlinedispatch-spot"),
        "spot",
        spotTypeId,
        "inlinedispatch-spot"
      );
      for (const tile of [period, flag, speed, fast, spot]) {
        api.registerTile(tile);
      }
      for (const actuator of [act, mark]) {
        api.registerHostActuator(actuator);
      }
      for (const sensor of [wave, waveStatement, jitter, none]) {
        api.registerHostSensor(sensor);
      }
    },
  };

  return {
    module,
    wave: wave.tile,
    waveStatement: waveStatement.tile,
    jitter: jitter.tile,
    none: none.tile,
    act: act.tile,
    mark: mark.tile,
    period,
    flag,
    speed,
    fast,
    get spot(): IBrainTileDef {
      assert.ok(spot, "the fixture module is installed");
      return spot;
    },
    waveCallDef,
    jitterCallDef,
    actCallDef,
    log,
    received: (key) => received.get(key) ?? [],
  };
}

/** What a test authors against: the environment, an empty single-rule brain, the fixture, and tile builders. */
interface Authoring {
  readonly environment: WendooEnvironment;
  readonly brainDef: BrainDef;
  readonly rule: BrainRuleDef;
  readonly fixture: Fixture;
  /** A Number literal tile reading `value`. */
  num(value: number): IBrainTileDef;
  /** A Boolean literal tile reading `value`. */
  bool(value: boolean): IBrainTileDef;
  /** The core operator tile with `opId`. */
  op(opId: string): IBrainTileDef;
  /** The core control flow tile with `cfId`. */
  cf(cfId: string): IBrainTileDef;
}

/** An environment carrying a fresh fixture, and an empty single-rule brain in it. */
function newBrain(): Authoring {
  const fixture = createFixture();
  const environment = createWendooEnvironment({ modules: [coreModule(), fixture.module] });
  const services = environment.brainServices;
  const brainDef = BrainDef.emptyBrainDef(services, "Inline Call Dispatch Brain");
  const page = brainDef.pages().get(0) as BrainPageDef;
  return {
    environment,
    brainDef,
    rule: page.children().get(0) as BrainRuleDef,
    fixture,
    num: (value) => new BrainTileLiteralDef(CoreTypeIds.Number, value, {}, services),
    bool: (value) => new BrainTileLiteralDef(CoreTypeIds.Boolean, value, {}, services),
    op: (opId) => {
      const tile = services.edit.tiles.get(mkOperatorTileId(opId));
      assert.ok(tile, `operator tile ${opId} is registered`);
      return tile;
    },
    cf: (cfId) => {
      const tile = services.edit.tiles.get(mkControlFlowTileId(cfId));
      assert.ok(tile, `control flow tile ${cfId} is registered`);
      return tile;
    },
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

/** Links `def`, then runs one think of it, collecting diagnostics and faults. */
function buildAndRun(environment: WendooEnvironment, def: IBrainDef): RunOutcome {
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
  brain.think(16);
  return { diagnostics: build.diagnostics.toArray(), faults };
}

/** Asserts `outcome` built without an error or a warning and ran without a VM fault. */
function assertRanClean(outcome: RunOutcome): void {
  assert.deepEqual(
    outcome.diagnostics.filter((d) => d.severity !== "info").map((d) => d.code),
    [],
    "the brain must build without an error or a warning"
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

/** The value of the bare number slot in a buffer of a call to an action with `callDef`. */
function bareSlot(args: Value[], callDef: BrainActionCallDef): Value | undefined {
  return slot(args, callDef, mkParameterTileId(CoreParameterId.AnonymousNumber));
}

/** Each type diagnostic of `diagnostics` as its code, severity, and the type ids it names. */
function typeDiagnostics(diagnostics: BrainBuildDiagnostic[]) {
  return diagnostics
    .filter((d) => d.code === TypeDiagCode.DataTypeMismatch || d.code === TypeDiagCode.DataTypeConverted)
    .map((d) => ({
      code: d.code,
      severity: d.severity,
      expected: d.params?.expectedTypeIds?.toArray(),
      actual: d.params?.actualTypeIds?.toArray(),
    }));
}

describe("an inline call dispatches the buffer a statement-level call dispatches", () => {
  const combinations: { name: string; args: (a: Authoring) => IBrainTileDef[] }[] = [
    { name: "no argument", args: () => [] },
    { name: "a parameter with its value", args: (a) => [a.fixture.period, a.num(2)] },
    { name: "a bare value", args: (a) => [a.num(3)] },
    { name: "a modifier", args: (a) => [a.fixture.fast] },
    { name: "a lone word of a parameter declaring optionalValue", args: (a) => [a.fixture.flag] },
    { name: "a parameter declaring optionalValue with its value", args: (a) => [a.fixture.flag, a.num(4)] },
    {
      name: "a bare value, a parameter with its value, and a modifier",
      args: (a) => [a.num(3), a.fixture.period, a.num(2), a.fixture.fast],
    },
    {
      name: "a modifier, a lone optionalValue word, and a parameter with its value",
      args: (a) => [a.fixture.fast, a.fixture.flag, a.fixture.period, a.num(5)],
    },
  ];

  for (const combination of combinations) {
    test(`at the head of a WHEN side, with ${combination.name}`, () => {
      const authoring = newBrain();
      const { environment, brainDef, rule, fixture: f } = authoring;
      append(rule.when(), f.wave, ...combination.args(authoring));
      append(rule.do(), f.mark);
      const statementRule = appendRule(brainDef);
      append(statementRule.when(), f.waveStatement, ...combination.args(authoring));
      append(statementRule.do(), f.mark);

      const outcome = buildAndRun(environment, brainDef);

      assertRanClean(outcome);
      assert.deepEqual(onlyCall(f, Keys.wave), onlyCall(f, Keys.waveStatement));
    });
  }

  test("a lone word of a parameter declaring optionalValue sets its presence slot and leaves its value slot nil", () => {
    const { environment, brainDef, rule, fixture: f } = newBrain();
    append(rule.when(), f.wave, f.flag);
    append(rule.do(), f.mark);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    const args = onlyCall(f, Keys.wave);
    assert.deepEqual(slot(args, f.waveCallDef, f.flag.tileId), NIL_VALUE);
    assert.deepEqual(args[getPresenceSlotId(f.waveCallDef, f.flag.tileId)], TRUE_VALUE);
  });
});

describe("an inline call's result feeds the expression it stands in", () => {
  test("as a comparison operand, the call receives its arguments and the comparison reads its result", () => {
    const { environment, brainDef, rule, fixture: f, num, op } = newBrain();
    // WHEN wave period 2 > 1 DO act 1
    append(rule.when(), f.wave, f.period, num(2), op(CoreOpId.GreaterThan), num(1));
    append(rule.do(), f.act, num(1));
    // WHEN wave period 1 > 1.5 DO act 2
    const failing = appendRule(brainDef);
    append(failing.when(), f.wave, f.period, num(1), op(CoreOpId.GreaterThan), num(1.5));
    append(failing.do(), f.act, num(2));

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    const waveCalls = f.received(Keys.wave);
    assert.equal(waveCalls.length, 2, "both rules dispatch wave");
    assert.deepEqual(slot(waveCalls[0]!, f.waveCallDef, f.period.tileId), mkNumberValue(2));
    assert.deepEqual(slot(waveCalls[1]!, f.waveCallDef, f.period.tileId), mkNumberValue(1));
    assert.deepEqual(bareSlot(onlyCall(f, Keys.act), f.actCallDef), mkNumberValue(1), "only 2 > 1 fires its rule");
  });

  test("as an actuator's parameter value, the call runs first and its result fills the parameter", () => {
    const { environment, brainDef, rule, fixture: f, num } = newBrain();
    append(rule.do(), f.act, f.speed, f.wave, f.period, num(2));

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(f.log, [Keys.wave, Keys.act]);
    assert.deepEqual(slot(onlyCall(f, Keys.wave), f.waveCallDef, f.period.tileId), mkNumberValue(2));
    const actArgs = onlyCall(f, Keys.act);
    assert.deepEqual(slot(actArgs, f.actCallDef, f.speed.tileId), mkNumberValue(2));
    assert.deepEqual(bareSlot(actArgs, f.actCallDef), NIL_VALUE);
  });

  test("under a prefix operator, the call receives its arguments and the operator applies to its result", () => {
    const { environment, brainDef, rule, fixture: f, num, op } = newBrain();
    // DO act NEG wave period 2
    append(rule.do(), f.act, op(CoreOpId.Negate), f.wave, f.period, num(2));

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(f.log, [Keys.wave, Keys.act]);
    assert.deepEqual(slot(onlyCall(f, Keys.wave), f.waveCallDef, f.period.tileId), mkNumberValue(2));
    assert.deepEqual(bareSlot(onlyCall(f, Keys.act), f.actCallDef), mkNumberValue(-2));
  });

  test("inside parentheses, the call receives its arguments and the operator after the group applies to its result", () => {
    const { environment, brainDef, rule, fixture: f, num, op, cf } = newBrain();
    // DO act ( wave period 2 ) * 3
    append(
      rule.do(),
      f.act,
      cf(CoreControlFlowId.OpenParen),
      f.wave,
      f.period,
      num(2),
      cf(CoreControlFlowId.CloseParen),
      op(CoreOpId.Multiply),
      num(3)
    );

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(f.log, [Keys.wave, Keys.act]);
    assert.deepEqual(slot(onlyCall(f, Keys.wave), f.waveCallDef, f.period.tileId), mkNumberValue(2));
    assert.deepEqual(bareSlot(onlyCall(f, Keys.act), f.actCallDef), mkNumberValue(6));
  });

  test("at two call sites in one expression, each call receives its own arguments, left operand first", () => {
    const { environment, brainDef, rule, fixture: f, num, op } = newBrain();
    // WHEN wave period 20 > jitter 1 DO act 1
    append(rule.when(), f.wave, f.period, num(20), op(CoreOpId.GreaterThan), f.jitter, num(1));
    append(rule.do(), f.act, num(1));

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(f.log, [Keys.wave, Keys.jitter, Keys.act]);
    assert.deepEqual(slot(onlyCall(f, Keys.wave), f.waveCallDef, f.period.tileId), mkNumberValue(20));
    assert.deepEqual(onlyCall(f, Keys.jitter), [mkNumberValue(1)]);
    assert.deepEqual(bareSlot(onlyCall(f, Keys.act), f.actCallDef), mkNumberValue(1), "20 > 10 fires the rule");
  });

  test("as an actuator's bare value, the call runs first and its result fills the bare slot", () => {
    const { environment, brainDef, rule, fixture: f, num } = newBrain();
    append(rule.do(), f.act, f.wave, f.period, num(2));

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(f.log, [Keys.wave, Keys.act]);
    assert.deepEqual(slot(onlyCall(f, Keys.wave), f.waveCallDef, f.period.tileId), mkNumberValue(2));
    const actArgs = onlyCall(f, Keys.act);
    assert.deepEqual(bareSlot(actArgs, f.actCallDef), mkNumberValue(2));
    assert.deepEqual(slot(actArgs, f.actCallDef, f.speed.tileId), NIL_VALUE);
  });
});

describe("an inline call nested in an argument value", () => {
  test("in a statement-level sensor's parameter value, the inline call takes its own bare value and modifier and runs first", () => {
    const { environment, brainDef, rule, fixture: f, num } = newBrain();
    // WHEN wave-statement period wave 3 fast DO mark
    append(rule.when(), f.waveStatement, f.period, f.wave, num(3), f.fast);
    append(rule.do(), f.mark);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(f.log, [Keys.wave, Keys.waveStatement, Keys.mark]);
    const inner = onlyCall(f, Keys.wave);
    assert.deepEqual(bareSlot(inner, f.waveCallDef), mkNumberValue(3));
    assert.deepEqual(slot(inner, f.waveCallDef, f.fast.tileId), mkNumberValue(1));
    const outer = onlyCall(f, Keys.waveStatement);
    assert.deepEqual(slot(outer, f.waveCallDef, f.period.tileId), mkNumberValue(3));
    assert.deepEqual(slot(outer, f.waveCallDef, f.fast.tileId), NIL_VALUE);
  });

  test("in an inline call's parameter value, the inner call runs first and the comparison reads the outer result", () => {
    const { environment, brainDef, rule, fixture: f, num, op } = newBrain();
    // WHEN wave period jitter 4 > 39 DO mark
    append(rule.when(), f.wave, f.period, f.jitter, num(4), op(CoreOpId.GreaterThan), num(39));
    append(rule.do(), f.mark);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(f.log, [Keys.jitter, Keys.wave, Keys.mark]);
    assert.deepEqual(onlyCall(f, Keys.jitter), [mkNumberValue(4)]);
    assert.deepEqual(slot(onlyCall(f, Keys.wave), f.waveCallDef, f.period.tileId), mkNumberValue(40));
  });
});

describe("an inline call's argument values type-check as a statement-level call's argument values do", () => {
  test("a value of a type no conversion reaches reports the diagnostic the statement-level call reports", () => {
    const inline = newBrain();
    append(inline.rule.when(), inline.fixture.wave, inline.fixture.period, inline.fixture.spot);
    append(inline.rule.do(), inline.fixture.mark);
    const statement = newBrain();
    append(statement.rule.when(), statement.fixture.waveStatement, statement.fixture.period, statement.fixture.spot);
    append(statement.rule.do(), statement.fixture.mark);

    const inlineDiagnostics = typeDiagnostics(inline.environment.linkBrain(inline.brainDef).diagnostics.toArray());
    const statementDiagnostics = typeDiagnostics(
      statement.environment.linkBrain(statement.brainDef).diagnostics.toArray()
    );

    assert.deepEqual(
      inlineDiagnostics.map((d) => d.code),
      [TypeDiagCode.DataTypeMismatch]
    );
    assert.deepEqual(inlineDiagnostics, statementDiagnostics);
  });

  test("a value a conversion reaches is converted into the slot's type", () => {
    const { environment, brainDef, rule, fixture: f, bool } = newBrain();
    append(rule.when(), f.wave, f.period, bool(true));
    append(rule.do(), f.mark);
    const statementRule = appendRule(brainDef);
    append(statementRule.when(), f.waveStatement, f.period, bool(true));
    append(statementRule.do(), f.mark);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    const converted = typeDiagnostics(outcome.diagnostics);
    assert.deepEqual(
      converted.map((d) => d.code),
      [TypeDiagCode.DataTypeConverted, TypeDiagCode.DataTypeConverted]
    );
    assert.deepEqual(converted[0], converted[1]);
    const inlineArgs = onlyCall(f, Keys.wave);
    assert.deepEqual(slot(inlineArgs, f.waveCallDef, f.period.tileId), mkNumberValue(1));
    assert.deepEqual(inlineArgs, onlyCall(f, Keys.waveStatement));
  });
});

describe("absent values reach an inline call as they reach any call", () => {
  test("a placed argument value that is nothing suppresses the inline call and the actuator its result would fill", () => {
    const { environment, brainDef, rule, fixture: f } = newBrain();
    append(rule.do(), f.act, f.speed, f.wave, f.period, f.none);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(f.log, ["none"], "wave and act are suppressed");
    assert.deepEqual(f.received(Keys.wave), []);
    assert.deepEqual(f.received(Keys.act), []);
  });

  test("an inline call with an empty optional slot runs, and its result fills the actuator's parameter", () => {
    const { environment, brainDef, rule, fixture: f } = newBrain();
    append(rule.do(), f.act, f.speed, f.jitter);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(f.log, [Keys.jitter, Keys.act]);
    assert.deepEqual(onlyCall(f, Keys.jitter), [NIL_VALUE]);
    assert.deepEqual(slot(onlyCall(f, Keys.act), f.actCallDef, f.speed.tileId), mkNumberValue(0));
  });
});
