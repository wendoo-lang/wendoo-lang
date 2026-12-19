/**
 * The picker scenarios' tileset and rule reader: rules written as a person
 * writes them, built into a brain and judged by the compiler and by the tile
 * picker, tile by tile (`tile-suggestions-scenarios.spec.ts`). Spec files
 * import this module by relative path; no build compiles it.
 *
 * The tileset is core's module, the usage corpus (`__test__usageCorpus` of
 * `@wendoo/core/brain/compiler/__test__`; its file header lists its types, and
 * `corpusActions` its actions) and the scenario module below, which adds what
 * the corpus does not have and an author can register. Its words, variables and
 * actions use the corpus's ids, so the corpus's side notation reads them
 * (`__test__usageCorpus.sideTiles`): a word is its word, `@key` a sensor,
 * `&key` core's sensor, shaper or parameter of that key (`&sensor.timeout`,
 * `&once`, `&above`), `!key` an actuator, `$T` the variable of type `T`, `#T`
 * its literal, `1`, `"s"`, `yes` and `nil` literals, `.T.field` an accessor,
 * `^found` and `^gap` the outputs of `@scan`, and core's operators and
 * parentheses by token (`+ - * / < > == != and or not neg =`). Notation of the
 * specs below: `anon(T)` an anonymous bare value of type `T`, `p(word)` a
 * parameter with a value, `m(word)` a modifier.
 *
 * The scenario module:
 *   Crew      a struct, fields `lead` a `Piece` and `count` a number, an
 *             accessor each: a text is three accessors away
 *             (`$Crew .Crew.lead .Piece.owner .Seat.tag`)
 *   $Crew     a variable of `Crew`; `$any` a variable of the `any` type
 * Inline sensors:
 *   distance  -> number, anon(Spot), optional m(rounded): a required struct
 *             and a word
 *   random    -> number, optional p(from), optional p(to): two optional
 *             parameters, both numbers
 *   jitter    -> number, optional anon(number), optional m(rounded)
 *   locate    -> Spot, optional anon(number), optional m(raw)
 *   pick      -> Piece, choice(seq(optional anon(number), m(earliest)),
 *             anon(Seat)): a seq ending in a required word, or a struct
 *   owner-of  -> Seat, anon(Piece): a required struct giving a struct
 *   near      -> boolean, optional anon(Piece), optional p(reach)
 *   tally     -> number, optional choice(bag(optional choice(anon(Glyph),
 *             anon(Piece)), optional anon(number))): a holder telling its
 *             values apart by type
 * Head-only sensors:
 *   pressed   -> boolean, no argument
 *   level     -> number, no argument
 * Actuators:
 *   hop       optional p(strength) declaring `optionalValue`, optional
 *             m(forward)
 *   stow      optional choice(bag(optional anon(Piece), optional anon(Seat),
 *             optional anon(number))): a holder of two structs and a number,
 *             which turns a second value of a filled type away
 * Core's bit shapers are `&once`, `&invert`, `&latch` and `&toggle`, which
 * take nothing, and `&nth`, `&sustained`, `&linger` and `&cooldown`, which each
 * take an optional anon(number). The module's own bit shapers, each handing
 * its bit on (`~key`):
 *   every     optional anon(number), optional m(rounded): a bare value and a
 *             word
 *   steady    optional p(reach): a parameter
 *   sift      optional choice(bag(optional anon(Seat), optional
 *             anon(number))): a holder telling its values apart by type
 * Value shapers (`~key`), what each reads -> what it produces, beside core's
 * `&count` (bit -> number, no argument: it reads any operand), `&threshold`
 * (number -> boolean, optional p(&above) and p(&below), both numbers),
 * `&mapped` (number -> number, optional p(&from), p(&input-to), and after it
 * optional p(&as) and p(&output-to), all numbers), `&changed` (a number,
 * boolean, string or enum value -> boolean, optional p(&by), a number),
 * `&smoothed` (number -> number, optional anon(number)) and `&ramp` (bit ->
 * number, optional anon(number): it reads any operand):
 *   smoothed  number -> number, optional anon(number)
 *   capped    number -> number, anon(number): a required value
 *   beyond    number -> boolean, optional p(reach)
 *   seat-of   Piece -> Seat, no argument: a struct read and produced
 *   piece-at  number -> Piece, seq(anon(number), m(earliest)): a word ends it
 *             only after a value
 *   shout     string -> string, no argument: a number or a boolean before it
 *             converts to the string it reads
 *   eased     number -> number, optional anon(number), and it can repeat
 *             (`canRepeat`): the picker offers it in a run that holds it
 * A host's overloads of core operators: `Offset + Offset` and `Spot - Spot`
 * give an `Offset`, `Piece == Piece` a boolean.
 *
 * A rule is one line, `WHEN <side> DO <side>`, `OTHERWISE` or `THEN` in place
 * of `WHEN` for those triggers; a rule indented under another is its child.
 */

import assert from "node:assert/strict";
import type { WendooModule, WendooModuleApi } from "@wendoo/core";
import {
  coreModule,
  createHostActuator,
  createHostSensor,
  createWendooEnvironment,
  List,
  type ReadonlyList,
} from "@wendoo/core";
import {
  type BrainServices,
  type IBrainRuleDef,
  type IBrainTileDef,
  type ITileCatalog,
  mkVariableTileId,
  RuleSide,
  RuleTriggerMode,
} from "@wendoo/core/brain";
import { __test__appendTile } from "@wendoo/core/brain/__test__";
import { CompilationDiagCode, ParseDiagCode, runBrainLinkPipeline, TypeDiagCode } from "@wendoo/core/brain/compiler";
import { __test__usageCorpus as corpus } from "@wendoo/core/brain/compiler/__test__";
import { buildInsertionContext, suggestTiles } from "@wendoo/core/brain/language-service";
import { BrainDef, type BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainTileShaperDef, BrainTileVariableDef } from "@wendoo/core/brain/tiles";
import {
  type BrainActionCallSpec,
  bag,
  CoreOpId,
  CoreTypeIds,
  choice,
  type ExecutionContext,
  mkCallDef,
  mkShaperActionDescriptor,
  mkShaperCallDef,
  mod,
  NativeType,
  NIL_VALUE,
  optional,
  param,
  type ShaperSignature,
  seq,
  TARGET_ACTION_ID_BASE,
  TARGET_FUNC_ID_BASE,
  TARGET_TYPE_ATOM_BASE,
  type Value,
  VOID_VALUE,
} from "@wendoo/core/runtime";

const kPrefix = corpus.prefix;

/** A modifier word by its id under the corpus prefix, the scenario module's or the corpus's. */
const m = (word: string): BrainActionCallSpec => mod(`${kPrefix}${word}`);
/**
 * A parameter word by its id under the corpus prefix, the scenario module's or
 * the corpus's, with the leaf options given.
 */
const p = (word: string, opts: { optionalValue?: true } = {}): BrainActionCallSpec => param(`${kPrefix}${word}`, opts);
/** An anonymous bare value of the type named `type`. */
const anon = (type: string): BrainActionCallSpec => param(`anon.${type}`, { anonymous: true });

/** One action of the scenario module: its key, call spec, and for a sensor its result type and class. */
type ScenarioAction = readonly [key: string, spec: BrainActionCallSpec, result?: string, headOnly?: true];

/** The actions of the scenario module, as the header lists them. */
const kActions: readonly ScenarioAction[] = [
  ["distance", bag(anon("Spot"), optional(m("rounded"))), "number"],
  ["random", bag(optional(p("from")), optional(p("to"))), "number"],
  ["jitter", bag(optional(anon("number")), optional(m("rounded"))), "number"],
  ["locate", bag(optional(anon("number")), optional(m("raw"))), "Spot"],
  ["pick", bag(choice(seq(optional(anon("number")), m("earliest")), anon("Seat"))), "Piece"],
  ["owner-of", bag(anon("Piece")), "Seat"],
  ["near", bag(optional(anon("Piece")), optional(p("reach"))), "boolean"],
  [
    "tally",
    bag(optional(choice(bag(optional(choice(anon("Glyph"), anon("Piece"))), optional(anon("number")))))),
    "number",
  ],
  ["pressed", bag(), "boolean", true],
  ["level", bag(), "number", true],
  ["hop", bag(optional(p("strength", { optionalValue: true })), optional(m("forward")))],
  ["stow", bag(optional(choice(bag(optional(anon("Piece")), optional(anon("Seat")), optional(anon("number"))))))],
];

/** The bit shapers of the scenario module, as the header lists them: key and call spec. */
const kShapers: readonly (readonly [key: string, spec: BrainActionCallSpec])[] = [
  ["every", bag(optional(anon("number")), optional(m("rounded")))],
  ["steady", bag(optional(p("reach")))],
  ["sift", bag(optional(choice(bag(optional(anon("Seat")), optional(anon("number"))))))],
];

/**
 * The value shapers of the scenario module, as the header lists them: key,
 * call spec, the type it reads, the type it produces and, for one that can
 * repeat, `true`.
 */
const kValueShapers: readonly (readonly [
  key: string,
  spec: BrainActionCallSpec,
  reads: string,
  produces: string,
  canRepeat?: boolean,
])[] = [
  ["smoothed", bag(optional(anon("number"))), "number", "number"],
  ["capped", bag(anon("number")), "number", "number"],
  ["beyond", bag(optional(p("reach"))), "number", "boolean"],
  ["seat-of", bag(), "Piece", "Seat"],
  ["piece-at", bag(seq(anon("number"), m("earliest"))), "number", "Piece"],
  ["shout", bag(), "string", "string"],
  ["eased", bag(optional(anon("number"))), "number", "number", true],
];

/** The signature of a value shaper reading `reads` and producing `produces`, by type name. */
function valueShaperSignature(reads: string, produces: string): ShaperSignature {
  return {
    reads: "value",
    inputType: corpus.typeIdOf(reads),
    produces: "value",
    outputType: corpus.typeIdOf(produces),
  };
}

/** The host's overloads of core operators: operator, left, right and result type names. */
const kOverloads: readonly (readonly [string, string, string, string])[] = [
  [CoreOpId.Add, "Offset", "Offset", "Offset"],
  [CoreOpId.Subtract, "Spot", "Spot", "Offset"],
  [CoreOpId.EqualTo, "Piece", "Piece", "boolean"],
];

/** The scenario module; install it after core's module and the usage corpus's. */
function scenarioModule(): WendooModule {
  return {
    id: "wendoo.test.picker-scenarios",
    install(api: WendooModuleApi): void {
      api.defineType({
        coreType: NativeType.Struct,
        typeId: corpus.typeIdOf("Crew"),
        name: "Crew",
        atomId: TARGET_TYPE_ATOM_BASE + 400,
        nominal: true,
        fields: List.from([
          { name: "lead", typeId: corpus.typeIdOf("Piece"), fieldIndex: 0 },
          { name: "count", typeId: CoreTypeIds.Number, fieldIndex: 1 },
        ]),
        accessors: true,
      });
      for (const name of ["Crew", "any"]) {
        const id = `${kPrefix}var.${name}`;
        api.registerTile(
          new BrainTileVariableDef(mkVariableTileId(id), `${kPrefix}${name}`, corpus.typeIdOf(name), id)
        );
      }
      api.registerModifiers(["rounded", "earliest"].map((word) => ({ id: `${kPrefix}${word}`, label: word })));
      api.registerParameters(
        ["strength", "from", "reach"].map((word) => ({
          id: `${kPrefix}${word}`,
          dataType: CoreTypeIds.Number,
          label: word,
        }))
      );
      kActions.forEach(([key, spec, result, headOnly], k) => {
        const ids = {
          key: `${kPrefix}${key}`,
          actionId: TARGET_ACTION_ID_BASE + 600 + k,
          fnId: TARGET_FUNC_ID_BASE + 800 + k,
          callDef: mkCallDef(spec),
        };
        if (result === undefined) {
          api.registerHostActuator(createHostActuator({ ...ids, fn: { exec: () => VOID_VALUE } }));
          return;
        }
        api.registerHostSensor(
          createHostSensor({ ...ids, fn: { exec: () => NIL_VALUE }, outputType: corpus.typeIdOf(result), headOnly })
        );
      });
      const shapers = [
        ...kShapers.map(([key, spec]) => [key, spec, { reads: "bit", produces: "bit" }, false] as const),
        ...kValueShapers.map(
          ([key, spec, reads, produces, canRepeat]) =>
            [key, spec, valueShaperSignature(reads, produces), canRepeat === true] as const
        ),
      ];
      shapers.forEach(([key, spec, signature, canRepeat], k) => {
        const exec = (_ctx: ExecutionContext, args: ReadonlyList<Value>): Value => args.get(0);
        const callDef = mkShaperCallDef(spec);
        const fnEntry = {
          id: TARGET_FUNC_ID_BASE + 850 + k,
          name: `${kPrefix}${key}`,
          callDef,
          isAsync: false as const,
        };
        const descriptor = mkShaperActionDescriptor({ ...fnEntry, fn: { exec } }, signature);
        const services = api.brainServices;
        services.runtime.functions.register(fnEntry.id, fnEntry.name, false, { exec }, callDef);
        services.runtime.actions.register({
          binding: "host",
          id: TARGET_ACTION_ID_BASE + 650 + k,
          descriptor,
          execSync: exec,
        });
        api.registerTile(new BrainTileShaperDef(`${kPrefix}${key}`, descriptor, { canRepeat }));
      });
      kOverloads.forEach(([op, left, right, result], k) => {
        api.brainServices.edit.operatorOverloads.binary(
          op,
          corpus.typeIdOf(left),
          corpus.typeIdOf(right),
          corpus.typeIdOf(result),
          TARGET_FUNC_ID_BASE + 900 + k,
          { exec: () => NIL_VALUE },
          false
        );
      });
    },
  };
}

/** The scenario environment: its services, catalog, and the catalogs the picker reads. */
export interface ScenarioEnvironment {
  readonly services: BrainServices;
  readonly catalog: ITileCatalog;
  readonly catalogs: List<ITileCatalog>;
}

/** Creates the scenario environment: core's module, the usage corpus and the scenario module. */
function createScenarioEnvironment(): ScenarioEnvironment {
  const environment = createWendooEnvironment({ modules: [coreModule(), corpus.module(), scenarioModule()] });
  const services = environment.brainServices;
  return { services, catalog: services.edit.tiles, catalogs: List.from([services.edit.tiles]) };
}

/** A rule as written: its trigger, its two sides in the side notation, and its child rules. */
export interface ScenarioRule {
  readonly trigger: RuleTriggerMode;
  readonly when: string;
  readonly do: string;
  readonly children: ScenarioRule[];
}

/** The triggers by the word that starts a rule. */
const kTriggers: Record<string, RuleTriggerMode> = {
  WHEN: RuleTriggerMode.When,
  OTHERWISE: RuleTriggerMode.Otherwise,
  THEN: RuleTriggerMode.Then,
};

/** Reads `text`, one rule a line (see the file header), into its top-level rules. */
function readRules(text: string): ScenarioRule[] {
  const top: ScenarioRule[] = [];
  const open: { depth: number; rule: ScenarioRule }[] = [];
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    const depth = line.length - line.trimStart().length;
    const parts = line.trim().match(/^(WHEN|OTHERWISE|THEN)\b(.*?)(?:\bDO\b(.*))?$/);
    assert.ok(parts, `a rule line: ${line}`);
    const rule: ScenarioRule = {
      trigger: kTriggers[parts[1]],
      when: parts[2].trim(),
      do: (parts[3] ?? "").trim(),
      children: [],
    };
    while (open.length > 0 && open[open.length - 1].depth >= depth) open.pop();
    (open.length > 0 ? open[open.length - 1].rule.children : top).push(rule);
    open.push({ depth, rule });
  }
  return top;
}

/** One side of a built rule: the rule, which side, its tokens and tiles. */
export interface BuiltSide {
  readonly rule: IBrainRuleDef;
  readonly side: RuleSide;
  readonly tokens: readonly string[];
  readonly tiles: readonly IBrainTileDef[];
}

/** A brain built from rules as written, and every side of every rule, parents before children. */
export interface BuiltBrain {
  readonly brain: BrainDef;
  readonly sides: readonly BuiltSide[];
}

/** Builds the rules `text` holds into a brain of one page (see `readRules`). */
function buildBrain(env: ScenarioEnvironment, text: string): BuiltBrain {
  const brain = BrainDef.emptyBrainDef(env.services, "scenario");
  const page = brain.pages().get(0);
  const sides: BuiltSide[] = [];
  const fill = (def: BrainRuleDef, rule: ScenarioRule): void => {
    def.setTrigger(rule.trigger);
    for (const [side, written, tileSet] of [
      [RuleSide.When, rule.when, def.when()],
      [RuleSide.Do, rule.do, def.do()],
    ] as const) {
      const tiles = corpus.sideTiles(env.catalog, written);
      for (const tile of tiles) __test__appendTile(tileSet, tile);
      sides.push({ rule: def, side, tokens: written === "" ? [] : written.split(/\s+/), tiles });
    }
    for (const child of rule.children) fill(def.appendNewRule(), child);
  };
  readRules(text).forEach((rule, i) => {
    fill((i === 0 ? page.children().get(0) : page.appendNewRule()) as BrainRuleDef, rule);
  });
  return { brain, sides };
}

/** The name of a parse, type or compilation diagnostic code. */
function codeName(code: number): string {
  return ParseDiagCode[code] ?? TypeDiagCode[code] ?? CompilationDiagCode[code] ?? String(code);
}

/** The tile ids the picker offers at index `at` of `side`, asked as the editor asks (`buildInsertionContext`). */
function offersAt(env: ScenarioEnvironment, side: BuiltSide, at: number): string[] {
  const context = buildInsertionContext({
    side: side.side,
    existingTiles: List.from(side.tiles),
    positionIndex: at,
    ruleDef: side.rule,
  });
  const offer = suggestTiles(context, env.catalogs, env.services);
  return [...offer.exact.toArray(), ...offer.withConversion.toArray()].map((s) => s.tileDef.tileId);
}

/**
 * What the compiler makes of the rules `text` holds: each diagnostic of the
 * build of the whole brain by its code's name but `DataTypeConverted`, and
 * `no program` where the build gives none.
 */
function buildProblems(env: ScenarioEnvironment, text: string): string[] {
  const built = runBrainLinkPipeline(
    buildBrain(env, text).brain,
    { catalogs: env.catalogs, actionResolver: env.services.runtime.actions, typeRegistry: env.services.runtime.types },
    env.services.shared.conversions
  );
  const problems = built.diagnostics
    .toArray()
    .filter((diag) => diag.code !== TypeDiagCode.DataTypeConverted)
    .map((diag) => codeName(diag.code));
  if (built.program === undefined) problems.push("no program");
  return problems;
}

/**
 * What the compiler and the picker make of the rules `text` holds:
 * `problems`, as `buildProblems` gives them; `missing`, each tile of each side
 * the picker does not offer at its index, as `<side>: <tokens before it> >> <token>`.
 */
function judgeRules(env: ScenarioEnvironment, text: string): { problems: string[]; missing: string[] } {
  const missing: string[] = [];
  for (const side of buildBrain(env, text).sides) {
    for (let at = 0; at < side.tiles.length; at++) {
      if (offersAt(env, side, at).includes(side.tiles[at].tileId)) continue;
      const name = side.side === RuleSide.When ? "WHEN" : "DO";
      missing.push(`${name}: ${side.tokens.slice(0, at).join(" ")} >> ${side.tokens[at]}`);
    }
  }
  return { problems: buildProblems(env, text), missing };
}

/** The picker scenarios' tileset, rule reader and judgement (see the file header). */
export const pickerScenarios = {
  createEnvironment: createScenarioEnvironment,
  readRules,
  buildBrain,
  offersAt,
  buildProblems,
  judgeRules,
  codeName,
};
