/**
 * A shaper a host registers through `createHostShaper` and
 * `WendooModuleApi.registerHostShaper` (`docs/specs/shapers.md`, "Declaring a
 * shaper" and "What binds a registered shaper"). Every shaper this file uses
 * is registered that way, on a `createWendooEnvironment` beside `coreModule`;
 * nothing reaches the brain services to register one by hand. The host-facing
 * names come from `@wendoo/core/app`, the barrel an app imports.
 *
 * The host module (`hostModule`) reads `input[now]`, the number staged for the
 * think being run, where `null` reads as nothing:
 * - sensors: `num` (Number, the staged number), `flag` (Boolean, whether the
 *   staged number is other than 0), `word` (String, the staged number as text),
 *   `blob` (Buffer, a type no conversion turns into a number; it reads nothing);
 * - actuators: `rec` logs `rec=<the WHEN result>`; `set` takes an optional
 *   bare number and logs `set=<its value>`;
 * - the parameter word `hostBy` (Number) and the modifier `hostStrict`;
 * - shapers, bit to bit: `flip` (the bit inverted), `probe` (an optional bare
 *   number, `hostBy` and `hostStrict`; logs `probe(<slots>)` and hands its bit
 *   on), `slowFlip` (asynchronous; settles with the bit inverted when `settle`
 *   runs), `hostSustained` (core's `sustained` written as a host would, over
 *   core's duration argument and conversion);
 * - bit to Number: `tens`, 10 for a true bit and 0 for a false one; `keep` and
 *   `fresh`, each the number of calls at its call site so far, `fresh` clearing
 *   its count in its page-entered hook and `keep` clearing it never;
 * - Number to Number: `twice` (`inputType` Number, twice the value), `probeV`
 *   (the same slots as `probe`; logs `probeV(<slots>)` and hands the value
 *   on), `slowTwice` (asynchronous; settles with twice the value when `settle`
 *   runs);
 * - kinds to Number: `len` (`inputKinds` String, the length of the text read);
 * - shapers declaring a Number WHEN result (`consumesWhenResult`): `peek`, bit
 *   to bit, logs `peek=<the WHEN result it reads>` and hands its bit on;
 *   `plusResult`, Number to Number, the value plus the WHEN result.
 *
 * The ids are the host's own, from the target's ranges, as a sensor's are.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  type AsyncHandle,
  BitSet,
  bag,
  CoreParameterId,
  CoreTypeIds,
  clearCallSiteState,
  coreModule,
  createHostActuator,
  createHostSensor,
  createHostShaper,
  createWendooEnvironment,
  type ExecutionContext,
  FALSE_VALUE,
  getCallSiteState,
  getWhenResult,
  List,
  mkActuatorTileId,
  mkCallDef,
  mkModifierTileId,
  mkNumberValue,
  mkParameterTileId,
  mkSensorTileId,
  mkShaperCallDef,
  mkShaperTileId,
  mkStringValue,
  mod,
  NativeType,
  NIL_VALUE,
  optional,
  param,
  type ReadonlyList,
  type ShaperSignature,
  setCallSiteState,
  TilePlacement,
  TRUE_VALUE,
  timingDurationArg,
  timingDurationMs,
  type Value,
  VOID_VALUE,
  type WendooEnvironment,
  type WendooModule,
  type WendooModuleApi,
} from "@wendoo/core/app";
import { type IBrainTileDef, RuleSide } from "@wendoo/core/brain";
import { __test__appendTile } from "@wendoo/core/brain/__test__";
import { ParseDiagCode, TypeDiagCode } from "@wendoo/core/brain/compiler";
import { buildInsertionContext, suggestTiles } from "@wendoo/core/brain/language-service";
import { BrainDef, type BrainPageDef, type BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainTileLiteralDef, BrainTileShaperDef } from "@wendoo/core/brain/tiles";

const kHostBy = "host-shaper.by";
const kHostStrict = "host-shaper.strict";

/** A rule to build: its WHEN and DO tiles, by the names the host module gives them. */
interface RuleSpec {
  readonly when: readonly string[];
  readonly do?: readonly string[];
  readonly children?: readonly RuleSpec[];
}

/** How a run is staged: the number staged per think, and the thinks before which the page changes or restarts. */
interface RunStaging {
  readonly input: readonly (number | null)[];
  readonly pageAt?: Readonly<Record<number, number>>;
  readonly restartAt?: readonly number[];
  /** The time, in milliseconds, of each think; absent, the thinks are 16 ms apart from 16 on. */
  readonly times?: readonly number[];
}

/** The environment under test, its staging and the log its tiles write to. */
interface HostShaperHarness {
  readonly environment: WendooEnvironment;
  /** The tiles by name: the host module's, core's `sustained`, and number literals spelled as numbers. */
  tile(name: string): IBrainTileDef;
  /** Build `pages` and run them as `staging` says; one entry per think, its log joined by commas, or `.` when empty. */
  run(pages: readonly (readonly RuleSpec[])[], staging: RunStaging): string[];
  /** Build `pages` and return the codes of the build's diagnostics, less `DataTypeConverted`; empty when it builds clean. */
  buildCodes(pages: readonly (readonly RuleSpec[])[]): number[];
}

function show(v: Value | undefined): string {
  if (v === undefined || v.t === NativeType.Nil) return "nil";
  if (v.t === NativeType.Boolean || v.t === NativeType.Number || v.t === NativeType.String) return String(v.v);
  return `t${v.t}`;
}

function numberOf(v: Value): number {
  return v.t === NativeType.Number ? v.v : Number.NaN;
}

function bitOf(v: Value): boolean {
  return v.t === NativeType.Boolean && v.v;
}

function createHarness(): HostShaperHarness {
  let input: readonly (number | null)[] = [];
  let now = 0;
  let log: string[] = [];
  let pending: (() => void)[] = [];
  let nextActionId = 5000;
  let nextFnId = 6000;
  const ids = () => ({ actionId: nextActionId++, fnId: nextFnId++ });
  const staged = (read: (n: number) => Value) => (): Value => {
    const v = input[now];
    return v === null || v === undefined ? NIL_VALUE : read(v);
  };
  const bareNumber = () => optional(param(CoreParameterId.AnonymousNumber, { anonymous: true }));
  const slotsOf = (args: ReadonlyList<Value>): string => {
    const slots: string[] = [];
    for (let i = 0; i < args.size(); i++) slots.push(show(args.get(i)));
    return slots.join(",");
  };
  const bitToBit: ShaperSignature = { reads: "bit", produces: "bit" };
  const bitToNumber: ShaperSignature = { reads: "bit", produces: "value", outputType: CoreTypeIds.Number };
  const numberToNumber: ShaperSignature = {
    reads: "value",
    inputType: CoreTypeIds.Number,
    produces: "value",
    outputType: CoreTypeIds.Number,
  };
  const countCalls = (ctx: ExecutionContext): Value => {
    const count = (getCallSiteState<number>(ctx) ?? 0) + 1;
    setCallSiteState(ctx, count);
    return mkNumberValue(count);
  };
  const kSustainedSeconds = 1;
  const sustainedDuration = timingDurationArg(kSustainedSeconds);

  const hostModule: WendooModule = {
    id: "host-shaper-module",
    install(api: WendooModuleApi): void {
      const sensor = (key: string, outputType: string, exec: () => Value) =>
        api.registerHostSensor(
          createHostSensor({ key, ...ids(), callDef: mkCallDef(bag()), outputType, fn: { exec } })
        );
      sensor("num", CoreTypeIds.Number, staged(mkNumberValue));
      sensor(
        "flag",
        CoreTypeIds.Boolean,
        staged((n) => (n !== 0 ? TRUE_VALUE : FALSE_VALUE))
      );
      sensor(
        "word",
        CoreTypeIds.String,
        staged((n) => mkStringValue(String(n)))
      );
      sensor("blob", CoreTypeIds.Buffer, () => NIL_VALUE);
      api.registerHostActuator(
        createHostActuator({
          key: "rec",
          ...ids(),
          callDef: mkCallDef(bag()),
          fn: {
            exec: (ctx) => {
              log.push(`rec=${show(getWhenResult(ctx))}`);
              return VOID_VALUE;
            },
          },
        })
      );
      api.registerHostActuator(
        createHostActuator({
          key: "set",
          ...ids(),
          callDef: mkCallDef(bag(bareNumber())),
          fn: {
            exec: (_ctx, args) => {
              log.push(`set=${show(args.get(0))}`);
              return VOID_VALUE;
            },
          },
        })
      );
      api.registerParameters([{ id: kHostBy, dataType: CoreTypeIds.Number }]);
      api.registerModifiers([{ id: kHostStrict, label: "strict" }]);

      const probeSpec = () => bag(bareNumber(), optional(param(kHostBy)), optional(mod(kHostStrict)));
      const shapers = [
        createHostShaper({
          key: "flip",
          ...ids(),
          callDef: mkShaperCallDef(bag()),
          signature: bitToBit,
          fn: { exec: (_ctx, args) => (bitOf(args.get(0)) ? FALSE_VALUE : TRUE_VALUE) },
        }),
        createHostShaper({
          key: "probe",
          ...ids(),
          callDef: mkShaperCallDef(probeSpec()),
          signature: bitToBit,
          fn: {
            exec: (_ctx, args) => {
              log.push(`probe(${slotsOf(args)})`);
              return args.get(0);
            },
          },
        }),
        createHostShaper({
          key: "slowFlip",
          ...ids(),
          callDef: mkShaperCallDef(bag()),
          signature: bitToBit,
          isAsync: true,
          fn: {
            exec: (_ctx, args, handle: AsyncHandle) => {
              const flipped = bitOf(args.get(0)) ? FALSE_VALUE : TRUE_VALUE;
              pending.push(() => handle.resolve(flipped));
            },
          },
        }),
        createHostShaper({
          key: "hostSustained",
          ...ids(),
          callDef: mkShaperCallDef(bag(optional(sustainedDuration))),
          signature: bitToBit,
          fn: {
            onPageEntered: clearCallSiteState,
            exec: (ctx, args) => {
              if (!bitOf(args.get(0))) {
                clearCallSiteState(ctx);
                return FALSE_VALUE;
              }
              const since = getCallSiteState<number>(ctx) ?? ctx.time;
              setCallSiteState(ctx, since);
              const duration = timingDurationMs(ctx.services.app.numerics, args.get(1), kSustainedSeconds);
              if (duration === undefined) return FALSE_VALUE;
              return ctx.time - since >= duration ? TRUE_VALUE : FALSE_VALUE;
            },
          },
        }),
        createHostShaper({
          key: "tens",
          ...ids(),
          callDef: mkShaperCallDef(bag()),
          signature: bitToNumber,
          fn: { exec: (_ctx, args) => mkNumberValue(bitOf(args.get(0)) ? 10 : 0) },
        }),
        createHostShaper({
          key: "keep",
          ...ids(),
          callDef: mkShaperCallDef(bag()),
          signature: bitToNumber,
          fn: { exec: countCalls },
        }),
        createHostShaper({
          key: "fresh",
          ...ids(),
          callDef: mkShaperCallDef(bag()),
          signature: bitToNumber,
          fn: { onPageEntered: clearCallSiteState, exec: countCalls },
        }),
        createHostShaper({
          key: "twice",
          ...ids(),
          callDef: mkShaperCallDef(bag()),
          signature: numberToNumber,
          fn: { exec: (_ctx, args) => mkNumberValue(2 * numberOf(args.get(0))) },
        }),
        createHostShaper({
          key: "probeV",
          ...ids(),
          callDef: mkShaperCallDef(probeSpec()),
          signature: numberToNumber,
          fn: {
            exec: (_ctx, args) => {
              log.push(`probeV(${slotsOf(args)})`);
              return args.get(0);
            },
          },
        }),
        createHostShaper({
          key: "slowTwice",
          ...ids(),
          callDef: mkShaperCallDef(bag()),
          signature: numberToNumber,
          isAsync: true,
          fn: {
            exec: (_ctx, args, handle: AsyncHandle) => {
              const doubled = mkNumberValue(2 * numberOf(args.get(0)));
              pending.push(() => handle.resolve(doubled));
            },
          },
        }),
        createHostShaper({
          key: "len",
          ...ids(),
          callDef: mkShaperCallDef(bag()),
          signature: {
            reads: "value",
            inputKinds: List.from([NativeType.String]),
            produces: "value",
            outputType: CoreTypeIds.Number,
          },
          fn: {
            exec: (_ctx, args) => {
              const text = args.get(0);
              return text.t === NativeType.String ? mkNumberValue(text.v.length) : NIL_VALUE;
            },
          },
        }),
        createHostShaper({
          key: "peek",
          ...ids(),
          callDef: mkShaperCallDef(bag()),
          signature: bitToBit,
          consumesWhenResult: CoreTypeIds.Number,
          fn: {
            exec: (ctx, args) => {
              log.push(`peek=${show(getWhenResult(ctx))}`);
              return args.get(0);
            },
          },
        }),
        createHostShaper({
          key: "plusResult",
          ...ids(),
          callDef: mkShaperCallDef(bag()),
          signature: numberToNumber,
          consumesWhenResult: CoreTypeIds.Number,
          fn: { exec: (ctx, args) => mkNumberValue(numberOf(args.get(0)) + numberOf(getWhenResult(ctx))) },
        }),
      ];
      for (const shaper of shapers) api.registerHostShaper(shaper);
    },
  };

  const environment = createWendooEnvironment({ modules: [coreModule(), hostModule] });
  const services = environment.brainServices;
  const catalog = services.edit.tiles;
  const named: Record<string, string> = {
    num: mkSensorTileId("num"),
    flag: mkSensorTileId("flag"),
    word: mkSensorTileId("word"),
    blob: mkSensorTileId("blob"),
    rec: mkActuatorTileId("rec"),
    set: mkActuatorTileId("set"),
    hostBy: mkParameterTileId(kHostBy),
    hostStrict: mkModifierTileId(kHostStrict),
  };
  const tile = (name: string): IBrainTileDef => {
    if (/^[0-9.]+$/.test(name)) return new BrainTileLiteralDef(CoreTypeIds.Number, Number(name), {}, services);
    const found = catalog.get(named[name] ?? mkShaperTileId(name));
    assert.ok(found, `tile ${name}`);
    return found;
  };

  const fill = (rule: BrainRuleDef, spec: RuleSpec): void => {
    for (const name of spec.when) __test__appendTile(rule.when(), tile(name));
    for (const name of spec.do ?? []) __test__appendTile(rule.do(), tile(name));
    for (const child of spec.children ?? []) fill(rule.appendNewRule(), child);
  };
  const brainOf = (pages: readonly (readonly RuleSpec[])[]): BrainDef => {
    const brainDef = BrainDef.emptyBrainDef(services);
    while (brainDef.pages().size() < pages.length) brainDef.appendNewPage();
    pages.forEach((rules, p) => {
      const page = brainDef.pages().get(p) as BrainPageDef;
      rules.forEach((spec, r) => {
        fill((r === 0 ? page.children().get(0) : page.appendNewRule()) as BrainRuleDef, spec);
      });
    });
    return brainDef;
  };

  const buildCodes = (pages: readonly (readonly RuleSpec[])[]): number[] =>
    environment
      .linkBrain(brainOf(pages))
      .diagnostics.toArray()
      .map((diag) => diag.code)
      .filter((code) => code !== TypeDiagCode.DataTypeConverted);

  const run = (pages: readonly (readonly RuleSpec[])[], staging: RunStaging): string[] => {
    const brainDef = brainOf(pages);
    const built = environment.linkBrain(brainDef);
    assert.ok(built.program, `the brain builds: ${built.diagnostics.toArray().map((d) => d.code)}`);
    const brain = environment.createBrain(brainDef);
    input = staging.input;
    pending = [];
    brain.startup();
    const out: string[] = [];
    for (now = 0; now < staging.input.length; now++) {
      log = [];
      const page = staging.pageAt?.[now];
      if (page !== undefined) brain.requestPageChange(page);
      if (staging.restartAt?.includes(now)) brain.requestPageRestart();
      brain.think(staging.times?.[now] ?? 16 * (now + 1));
      out.push(log.length === 0 ? "." : log.join(","));
      for (const settle of pending.splice(0)) settle();
    }
    brain.dispose();
    return out;
  };

  return { environment, tile, run, buildCodes };
}

/** One rule on one page. */
function rule(when: string, doSide = "rec"): readonly (readonly RuleSpec[])[] {
  const split = (spelled: string) => (spelled === "" ? [] : spelled.split(" "));
  return [[{ when: split(when), do: split(doSide) }]];
}

describe("a host-registered shaper runs in a built brain", () => {
  test("bit to bit: the rule fires on the bit the body returns", () => {
    const h = createHarness();
    // `flip` turns flag's true into false and its false into true. DO reads the signal's value only
    // when the signal's bit was true, so it reads nothing here.
    assert.deepEqual(h.run(rule("flag flip"), { input: [1, 0, 2] }), [".", "rec=nil", "."]);
  });

  test("bit to value: the rule fires on the value's truth and DO reads the value", () => {
    const h = createHarness();
    assert.deepEqual(h.run(rule("flag tens"), { input: [1, 0] }), ["rec=10", "."]);
  });

  test("value to value with an input type: the value reaches WHEN and an argument on DO", () => {
    const h = createHarness();
    assert.deepEqual(h.run(rule("num twice"), { input: [3, 0] }), ["rec=6", "."]);
    assert.deepEqual(h.run(rule("", "set num twice"), { input: [4] }), ["set=8"]);
  });

  test("value to value with input kinds: a listed kind is read as it is, another by a registered conversion", () => {
    const h = createHarness();
    assert.deepEqual(h.run(rule("word len"), { input: [123] }), ["rec=3"]);
    // `num` is a Number; `len` lists only the String kind, so core's Number-to-String conversion reads it.
    assert.deepEqual(h.run(rule("num len"), { input: [12345] }), ["rec=5"]);
  });
});

describe("the body's arguments", () => {
  test("element 0 is the bit for a bit reader; a bare value, a parameter and a modifier follow in their slots", () => {
    const h = createHarness();
    // Slots: the signal's bit, the bare number, `hostBy`'s value, the `hostStrict` count.
    assert.deepEqual(h.run(rule("flag probe 4 hostBy 5 hostStrict"), { input: [7] }), ["probe(true,4,5,1),rec=true"]);
    assert.deepEqual(h.run(rule("flag probe"), { input: [0] }), ["probe(false,nil,nil,nil)"]);
  });

  test("element 0 is the value for a value reader; an omitted slot is nil", () => {
    const h = createHarness();
    assert.deepEqual(h.run(rule("num probeV hostBy 5"), { input: [7] }), ["probeV(7,nil,5,nil),rec=7"]);
  });
});

describe("an asynchronous host shaper", () => {
  test("a bit shaper parks its rule, which goes on with the settled bit", () => {
    const h = createHarness();
    // `slowFlip` settles after each think with the bit inverted: false on think 0 and true on think 2.
    assert.deepEqual(h.run(rule("flag slowFlip"), { input: [1, 1, 0, 0] }), [".", ".", ".", "rec=nil"]);
  });

  test("a value shaper parks its rule, which goes on with the settled value", () => {
    const h = createHarness();
    assert.deepEqual(h.run(rule("num slowTwice"), { input: [5, 9, 6, 9] }), [".", "rec=10", ".", "rec=12"]);
  });
});

describe("a host shaper's state is its body's own", () => {
  // Page 0 holds both counters; page 1 holds nothing. Thinks 0-1 run page 0,
  // think 2 runs page 1, thinks 3-4 run page 0 again, and think 5 follows a
  // restart of page 0.
  const pages: readonly (readonly RuleSpec[])[] = [[{ when: ["flag", "keep"] }, { when: ["flag", "fresh"] }], []];
  const staging: RunStaging = { input: [1, 1, 1, 1, 1, 1], pageAt: { 2: 1, 3: 0 }, restartAt: [5] };

  /** The count a counter's call site gives on each think, read through a recording DO. */
  function counts(counter: "keep" | "fresh"): string[] {
    const h = createHarness();
    const own = pages.map((rules) => rules.filter((r) => r.when.includes(counter)).map((r) => ({ ...r, do: ["rec"] })));
    return h.run(own, staging);
  }

  test("a shaper that never clears its state keeps it when its page is left and entered again", () => {
    assert.deepEqual(counts("keep"), ["rec=1", "rec=2", ".", "rec=3", "rec=4", "rec=5"]);
  });

  test("a shaper that clears its state on page entry starts over on entry from another page, not on a restart", () => {
    assert.deepEqual(counts("fresh"), ["rec=1", "rec=2", ".", "rec=1", "rec=2", "rec=3"]);
  });
});

describe("the host shaper definition", () => {
  test("the tile id follows from the key and the placement from what the shaper produces", () => {
    const h = createHarness();
    const flip = h.tile("flip");
    const twice = h.tile("twice");
    assert.equal(flip.kind, "shaper");
    assert.equal(flip.tileId, mkShaperTileId("flip"));
    assert.equal(flip.placement, TilePlacement.WhenSide);
    assert.equal(twice.tileId, mkShaperTileId("twice"));
    assert.equal(twice.placement, TilePlacement.EitherSide);
  });

  test("canRepeat is false by default and true when declared", () => {
    const base = { actionId: 5100, fnId: 6100, callDef: mkShaperCallDef(bag()), fn: { exec: () => TRUE_VALUE } };
    const plain = createHostShaper({ key: "plain", ...base, signature: { reads: "bit", produces: "bit" } });
    const again = createHostShaper({
      key: "again",
      ...base,
      signature: { reads: "bit", produces: "bit" },
      canRepeat: true,
    });
    assert.ok(plain.tile instanceof BrainTileShaperDef);
    assert.ok(again.tile instanceof BrainTileShaperDef);
    assert.equal(plain.tile.canRepeat, false);
    assert.equal(again.tile.canRepeat, true);
  });

  test("consumesWhenResult reaches the tile when declared, and the tile requires none when it is not", () => {
    const base = { actionId: 5110, fnId: 6110, callDef: mkShaperCallDef(bag()), fn: { exec: () => TRUE_VALUE } };
    const plain = createHostShaper({ key: "plainNeed", ...base, signature: { reads: "bit", produces: "bit" } });
    const needing = createHostShaper({
      key: "needing",
      ...base,
      signature: { reads: "bit", produces: "bit" },
      consumesWhenResult: CoreTypeIds.Number,
    });
    assert.equal(plain.tile.consumesWhenResult(), undefined);
    assert.equal(needing.tile.consumesWhenResult(), CoreTypeIds.Number);
  });

  test("the options take no capabilities, outputs, head-only class or placement", () => {
    // The pin is the type check of this file: each `@ts-expect-error` fails it if the option type
    // accepts the property below it. At run time each call only builds a definition, and
    // `createHostShaper` ignores a property its options do not name.
    const signature: ShaperSignature = { reads: "bit", produces: "bit" };
    const exec = () => TRUE_VALUE;
    createHostShaper({
      key: "x1",
      actionId: 5300,
      fnId: 6300,
      callDef: mkShaperCallDef(bag()),
      signature,
      fn: { exec },
      // @ts-expect-error capabilities
      capabilities: new BitSet(),
    });
    createHostShaper({
      key: "x3",
      actionId: 5302,
      fnId: 6302,
      callDef: mkShaperCallDef(bag()),
      signature,
      fn: { exec },
      // @ts-expect-error outputs
      outputs: [],
    });
    createHostShaper({
      key: "x4",
      actionId: 5303,
      fnId: 6303,
      callDef: mkShaperCallDef(bag()),
      signature,
      fn: { exec },
      // @ts-expect-error headOnly
      headOnly: true,
    });
    createHostShaper({
      key: "x5",
      actionId: 5304,
      fnId: 6304,
      callDef: mkShaperCallDef(bag()),
      signature,
      fn: { exec },
      // @ts-expect-error placement
      placement: TilePlacement.WhenSide,
    });
  });
});

describe("a host shaper declaring the WHEN result it requires", () => {
  // `peek` and `plusResult` each require a Number WHEN result. A tile on a WHEN
  // side reads the WHEN result of the rule above, so a root rule's WHEN side
  // has none; a DO side reads its own rule's. `blob`'s Buffer converts to no
  // number, so a WHEN result of it is one neither shaper can read.
  const refused = [ParseDiagCode.TileWhenResultUnavailable];

  test("on a root rule's WHEN side it is refused, in the trailing chain and in a value position", () => {
    const h = createHarness();
    assert.deepEqual(h.buildCodes([[{ when: ["flag", "peek"] }]]), refused);
    assert.deepEqual(h.buildCodes([[{ when: ["num", "plusResult"] }]]), refused);
  });

  test("on the WHEN side of a child of a rule whose WHEN result is a number it builds", () => {
    const h = createHarness();
    assert.deepEqual(h.buildCodes([[{ when: ["num"], children: [{ when: ["flag", "peek"], do: ["rec"] }] }]]), []);
    assert.deepEqual(h.buildCodes([[{ when: ["num"], children: [{ when: ["num", "plusResult"], do: ["rec"] }] }]]), []);
  });

  test("on a DO side under a number WHEN, a value shaper builds", () => {
    const h = createHarness();
    assert.deepEqual(h.buildCodes([[{ when: ["num"], do: ["set", "num", "plusResult"] }]]), []);
  });

  test("under a WHEN result that does not convert to a number, or on a child of such a rule, it is refused", () => {
    const h = createHarness();
    assert.deepEqual(h.buildCodes([[{ when: ["blob"], do: ["set", "num", "plusResult"] }]]), refused);
    assert.deepEqual(
      h.buildCodes([[{ when: ["blob"], children: [{ when: ["flag", "peek"], do: ["rec"] }] }]]),
      refused
    );
    assert.deepEqual(
      h.buildCodes([[{ when: ["blob"], children: [{ when: ["num", "plusResult"], do: ["rec"] }] }]]),
      refused
    );
  });

  test("in a child rule's trailing chain it reads the parent's WHEN result of each think", () => {
    const h = createHarness();
    // The parent's WHEN result is `num`, the number staged for the think; the
    // child's `flag` is true for each of them, so `peek` runs on every think.
    const pages = [[{ when: ["num"], children: [{ when: ["flag", "peek"] }] }]];
    assert.deepEqual(h.run(pages, { input: [3, 5, 8] }), ["peek=3", "peek=5", "peek=8"]);
  });
});

describe("refusals", () => {
  /** An environment whose one host module runs `install` after core's. */
  const withModule = (install: (api: WendooModuleApi) => void) =>
    createWendooEnvironment({ modules: [coreModule(), { id: "refused-module", install }] });
  const bitShaper = (actionId: number, fnId: number) =>
    createHostShaper({
      key: "refused",
      actionId,
      fnId,
      callDef: mkShaperCallDef(bag()),
      signature: { reads: "bit", produces: "bit" },
      fn: { exec: () => TRUE_VALUE },
    });

  test("registerHostShaper throws for a definition that is not a shaper's", () => {
    const sensor = createHostSensor({
      key: "refused",
      actionId: 5200,
      fnId: 6200,
      callDef: mkCallDef(bag()),
      outputType: CoreTypeIds.Boolean,
      fn: { exec: () => TRUE_VALUE },
    });
    assert.throws(() => withModule((api) => api.registerHostShaper(sensor)));
  });

  test("createHostShaper throws for a call definition without the signal slot", () => {
    assert.throws(() =>
      createHostShaper({
        key: "refused",
        actionId: 5200,
        fnId: 6200,
        callDef: mkCallDef(bag()),
        signature: { reads: "bit", produces: "bit" },
        fn: { exec: () => TRUE_VALUE },
      })
    );
  });

  test("an id below the target's range is refused, as a sensor's is", () => {
    const sensor = (actionId: number, fnId: number) =>
      createHostSensor({
        key: "refused",
        actionId,
        fnId,
        callDef: mkCallDef(bag()),
        outputType: CoreTypeIds.Boolean,
        fn: { exec: () => TRUE_VALUE },
      });
    assert.throws(() => withModule((api) => api.registerHostSensor(sensor(7, 6200))));
    assert.throws(() => withModule((api) => api.registerHostShaper(bitShaper(7, 6200))));
    assert.throws(() => withModule((api) => api.registerHostSensor(sensor(5200, 7))));
    assert.throws(() => withModule((api) => api.registerHostShaper(bitShaper(5200, 7))));
    // The same definitions with ids in the target's range register.
    const environment = withModule((api) => api.registerHostShaper(bitShaper(5200, 6200)));
    assert.ok(environment.brainServices.edit.tiles.get(mkShaperTileId("refused")));
  });
});

describe("the tile picker offers a registered shaper", () => {
  function offeredIds(h: HostShaperHarness, spelled: string): string[] {
    const offer = suggestTiles(
      buildInsertionContext({ side: RuleSide.When, existingTiles: List.from(spelled.split(" ").map(h.tile)) }),
      List.from(h.environment.tileCatalogs()),
      h.environment.brainServices
    );
    return [...offer.exact.toArray(), ...offer.withConversion.toArray()].map((s) => s.tileDef.tileId);
  }

  test("a bit-to-bit shaper after a complete WHEN signal", () => {
    const h = createHarness();
    assert.ok(offeredIds(h, "flag").includes(mkShaperTileId("flip")));
  });

  test("a value shaper after an operand of its input type", () => {
    const h = createHarness();
    assert.ok(offeredIds(h, "num").includes(mkShaperTileId("twice")));
  });
});

describe("a host shaper over core's duration argument and conversion", () => {
  // The bit is true from think 0 to think 5, false on think 6, and true again
  // after; the times straddle 100 ms and 1000 ms after each run began.
  const staging: RunStaging = {
    input: [1, 1, 1, 1, 1, 1, 0, 1, 1, 1],
    times: [0, 50, 99, 100, 999, 1000, 1010, 1020, 1120, 2020],
  };

  test("it agrees with core's sustained on the same staged times, with a duration and without", () => {
    const h = createHarness();
    for (const duration of [" 0.1", ""]) {
      const core = h.run(rule(`flag sustained${duration}`), staging);
      const host = h.run(rule(`flag hostSustained${duration}`), staging);
      assert.deepEqual(host, core, `duration "${duration}"`);
    }
    assert.deepEqual(h.run(rule("flag sustained 0.1"), staging), [
      ".",
      ".",
      ".",
      "rec=true",
      "rec=true",
      "rec=true",
      ".",
      ".",
      "rec=true",
      "rec=true",
    ]);
  });
});
