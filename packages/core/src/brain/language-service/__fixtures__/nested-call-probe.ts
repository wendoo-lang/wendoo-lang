/**
 * The nested-call probe module: host types, conversions and calls that stand
 * in one another's argument values, for the specs that hold the tile
 * picker to no silence and to the parse there, and for the direct specs of a
 * call whose result waits for a reader while a value inside its argument is
 * open. Spec files import this module by relative path; no build compiles it.
 *
 * Install it beside core's module: `nestedCallProbe.module()`. It defines two
 * host structs, `Outer` (fields `n` a number, `flag` a boolean, `inner` an
 * `Inner`) and `Inner` (fields `m` a number, `s` a string), each with an
 * accessor tile per field, so an accessor chain is two deep; and the
 * conversions boolean -> `Inner` and `Inner` -> `Outer`, so a core type
 * reaches a host type. Notation: `anon(T)` an anonymous bare value of type
 * `T`, `p(word)` a parameter with a value, `m(word)` a modifier.
 *
 * Actuators (DO side):
 *   takeOuter     anon(Outer)
 *   takeNumber    anon(number), optional p(amount)       amount: number
 *   takeInner     anon(Inner), optional m(fast)
 *   takeText      anon(string)
 *   takeFlag      anon(boolean)
 *   takeAnything  anon(any)
 *   mix           optional anon(number), optional p(outer), optional
 *                 p(toggle), optional p(anything), optional m(fast)
 *                 outer: Outer, toggle: boolean, anything: any
 *   pair          seq(p(outer), p(amount))
 * Inline sensors (either side, inside expressions):
 *   someOuter     -> Outer, no argument
 *   someNumber    -> number, no argument
 *   someFlag      -> boolean, no argument
 *   someAnything  -> any, no argument
 *   outerOf       -> Outer, optional anon(number), optional m(fast)
 *   outerFrom     -> Outer, anon(number) required; it declares no word
 *   numberOf      -> number, optional anon(Outer), optional m(slow)
 *   sizeOfInner   -> number, anon(Inner) required; a boolean reaches it by conversion
 *   flagOf        -> boolean, optional anon(number)
 *   outerWordFirst       -> Outer, seq(optional m(fast), anon(number)): after
 *                           its number no word ends it
 *   outerMaybeWordFirst  -> Outer, optional seq(m(slow), anon(number)): `slow`
 *                           leaves it waiting for its number
 *   outerWordLast        -> Outer, seq(anon(number), m(fast)): its word comes
 *                           only after its number
 *   outerNumberMaybeFast -> Outer, anon(number) required, optional m(fast):
 *                           `fast` ends it only after its number
 *   outerAmountNumberSlow -> Outer, seq(p(amount), anon(number), m(slow)):
 *                           three tiles before the word that ends it
 *   outerMaybeFastAmount -> Outer, seq(optional m(fast), p(amount)): no word
 *                           ends it
 *   outerNumberFastOrText -> Outer, choice(seq(anon(number), m(fast)),
 *                           seq(anon(string))): only the number's option
 *                           ends in a word
 *   outerAmountToggleSlow -> Outer, seq(p(amount), p(toggle), m(slow)): four
 *                           tiles before the word that ends it
 *   outerFastAndSlow     -> Outer, m(fast) and m(slow) both required: the
 *                           second word ends it
 *   outerFastThenSlow    -> Outer, seq(m(fast), m(slow)): `slow` ends it only
 *                           after `fast`
 *   outerMaybeFastSlowAmount -> Outer, optional m(fast), optional
 *                           seq(m(slow), p(amount)): complete alone; `slow`
 *                           starts a sequence that ends on a value
 * Of the sensors from `outerWordFirst` on, `outerMaybeWordFirst` and
 * `outerMaybeFastSlowAmount` are complete with no argument, and no word is the
 * last tile of `outerWordFirst` or `outerMaybeFastAmount`. A word ends
 * `outerWordLast`, `outerNumberMaybeFast`, `outerAmountNumberSlow`,
 * `outerNumberFastOrText` and `outerAmountToggleSlow` only after a value, and
 * `outerFastAndSlow` and `outerFastThenSlow` only after another word. Where
 * its result waits for a reader, the tile picker offers `outerWordFirst`,
 * `outerMaybeFastAmount` and each of the seven a word ends only after another
 * tile only as the whole content of a group, whose closed form an accessor
 * reads, and the word `slow` of `outerMaybeFastSlowAmount` only in a group
 * (the limit of invariant 22 of `tile-suggestions.instructions.md`).
 * Statement sensors (WHEN side, at its head):
 *   checkInner    -> boolean, anon(Inner)
 *   watch         -> boolean, optional anon(number), optional p(outer)
 *   find          -> Outer, optional anon(number)
 *
 * Value tiles: a literal and a variable of `Outer` and of `Inner`, a variable
 * of the `any` type, a number literal, a string literal and a number variable.
 * Every action key, word and value label starts with `nest.`.
 */

import type { WendooModule, WendooModuleApi } from "@wendoo/core";
import { coreModule, createHostActuator, createHostSensor, createWendooEnvironment, Dict, List } from "@wendoo/core";
import type { BrainServices, IBrainTileDef, ITileCatalog } from "@wendoo/core/brain";
import { mkVariableTileId, RuleSide } from "@wendoo/core/brain";
import { BrainTileLiteralDef, BrainTileVariableDef } from "@wendoo/core/brain/tiles";
import {
  type BrainActionCallSpec,
  bag,
  CoreTypeIds,
  choice,
  FALSE_VALUE,
  mkCallDef,
  mkClosedStructValueByName,
  mkNumberValue,
  mkStringValue,
  mkTypeId,
  mod,
  NativeType,
  NIL_VALUE,
  optional,
  param,
  type StructTypeDef,
  seq,
  TARGET_ACTION_ID_BASE,
  TARGET_FUNC_ID_BASE,
  TARGET_TYPE_ATOM_BASE,
  TRUE_VALUE,
  type TypeId,
  type Value,
  VOID_VALUE,
} from "@wendoo/core/runtime";

/** The prefix of every probe action key, word id and value label. */
const kPrefix = "nest.";

/** The id the module installs under. */
const kModuleId = "nested-call-probe";

/** The fields of each probe struct, as name and type name. */
const kStructs: Record<string, readonly (readonly [string, string])[]> = {
  Inner: [
    ["m", "number"],
    ["s", "string"],
  ],
  Outer: [
    ["n", "number"],
    ["flag", "boolean"],
    ["inner", "Inner"],
  ],
};

/** The type id of `name`: a core type (`number`, `string`, `boolean`, `any`) or a probe struct. */
function typeIdOf(name: string): TypeId {
  switch (name) {
    case "number":
      return CoreTypeIds.Number;
    case "string":
      return CoreTypeIds.String;
    case "boolean":
      return CoreTypeIds.Boolean;
    case "any":
      return CoreTypeIds.Any;
    default:
      return mkTypeId(NativeType.Struct, name);
  }
}

/** `m(word)`, `p(word)` and `anon(T)` of the header's notation, over the probe's words and types. */
const m = (word: string) => mod(`${kPrefix}${word}`);
const p = (word: string) => param(`${kPrefix}${word}`);
const anon = (type: string) =>
  type === "any" ? param(`${kPrefix}value`, { anonymous: true }) : param(`anon.${type}`, { anonymous: true });

/** One probe action: its key after the prefix, its kind, its call spec and, for a sensor, its result. */
type ProbeAction =
  | { key: string; kind: "actuator"; spec: BrainActionCallSpec }
  | { key: string; kind: "sensor"; spec: BrainActionCallSpec; result: string; inline: boolean };

/** The probe actions, as the header lists them. */
const kActions: readonly ProbeAction[] = [
  { key: "takeOuter", kind: "actuator", spec: bag(anon("Outer")) },
  { key: "takeNumber", kind: "actuator", spec: bag(anon("number"), optional(p("amount"))) },
  { key: "takeInner", kind: "actuator", spec: bag(anon("Inner"), optional(m("fast"))) },
  { key: "takeText", kind: "actuator", spec: bag(anon("string")) },
  { key: "takeFlag", kind: "actuator", spec: bag(anon("boolean")) },
  { key: "takeAnything", kind: "actuator", spec: bag(anon("any")) },
  {
    key: "mix",
    kind: "actuator",
    spec: bag(
      optional(anon("number")),
      optional(p("outer")),
      optional(p("toggle")),
      optional(p("anything")),
      optional(m("fast"))
    ),
  },
  { key: "pair", kind: "actuator", spec: bag(seq(p("outer"), p("amount"))) },
  { key: "someOuter", kind: "sensor", spec: bag(), result: "Outer", inline: true },
  { key: "someNumber", kind: "sensor", spec: bag(), result: "number", inline: true },
  { key: "someFlag", kind: "sensor", spec: bag(), result: "boolean", inline: true },
  { key: "someAnything", kind: "sensor", spec: bag(), result: "any", inline: true },
  {
    key: "outerOf",
    kind: "sensor",
    spec: bag(optional(anon("number")), optional(m("fast"))),
    result: "Outer",
    inline: true,
  },
  { key: "outerFrom", kind: "sensor", spec: bag(anon("number")), result: "Outer", inline: true },
  {
    key: "numberOf",
    kind: "sensor",
    spec: bag(optional(anon("Outer")), optional(m("slow"))),
    result: "number",
    inline: true,
  },
  { key: "sizeOfInner", kind: "sensor", spec: bag(anon("Inner")), result: "number", inline: true },
  { key: "flagOf", kind: "sensor", spec: bag(optional(anon("number"))), result: "boolean", inline: true },
  {
    key: "outerWordFirst",
    kind: "sensor",
    spec: bag(seq(optional(m("fast")), anon("number"))),
    result: "Outer",
    inline: true,
  },
  {
    key: "outerMaybeWordFirst",
    kind: "sensor",
    spec: bag(optional(seq(m("slow"), anon("number")))),
    result: "Outer",
    inline: true,
  },
  { key: "outerWordLast", kind: "sensor", spec: bag(seq(anon("number"), m("fast"))), result: "Outer", inline: true },
  {
    key: "outerNumberMaybeFast",
    kind: "sensor",
    spec: bag(anon("number"), optional(m("fast"))),
    result: "Outer",
    inline: true,
  },
  {
    key: "outerAmountNumberSlow",
    kind: "sensor",
    spec: bag(seq(p("amount"), anon("number"), m("slow"))),
    result: "Outer",
    inline: true,
  },
  {
    key: "outerMaybeFastAmount",
    kind: "sensor",
    spec: bag(seq(optional(m("fast")), p("amount"))),
    result: "Outer",
    inline: true,
  },
  {
    key: "outerNumberFastOrText",
    kind: "sensor",
    spec: bag(choice(seq(anon("number"), m("fast")), seq(anon("string")))),
    result: "Outer",
    inline: true,
  },
  {
    key: "outerAmountToggleSlow",
    kind: "sensor",
    spec: bag(seq(p("amount"), p("toggle"), m("slow"))),
    result: "Outer",
    inline: true,
  },
  { key: "outerFastAndSlow", kind: "sensor", spec: bag(m("fast"), m("slow")), result: "Outer", inline: true },
  { key: "outerFastThenSlow", kind: "sensor", spec: bag(seq(m("fast"), m("slow"))), result: "Outer", inline: true },
  {
    key: "outerMaybeFastSlowAmount",
    kind: "sensor",
    spec: bag(optional(m("fast")), optional(seq(m("slow"), p("amount")))),
    result: "Outer",
    inline: true,
  },
  { key: "checkInner", kind: "sensor", spec: bag(anon("Inner")), result: "boolean", inline: false },
  {
    key: "watch",
    kind: "sensor",
    spec: bag(optional(anon("number")), optional(p("outer"))),
    result: "boolean",
    inline: false,
  },
  { key: "find", kind: "sensor", spec: bag(optional(anon("number"))), result: "Outer", inline: false },
];

/** A value of type `name`: a struct holds a value in each field, nil for a struct field. */
function valueOf(api: WendooModuleApi, name: string): Value {
  switch (name) {
    case "number":
      return mkNumberValue(1);
    case "string":
      return mkStringValue("s");
    case "boolean":
      return TRUE_VALUE;
    default: {
      const def = api.brainServices.runtime.types.get(typeIdOf(name)) as StructTypeDef;
      const fields = new Dict<string, Value>();
      for (const [field, type] of kStructs[name]) {
        fields.set(field, type in kStructs ? NIL_VALUE : valueOf(api, type));
      }
      return mkClosedStructValueByName(def, fields);
    }
  }
}

/** The tile id of the probe variable of type `name`. */
const variableTileId = (name: string): string => mkVariableTileId(`${kPrefix}var.${name}`);

/** The nested-call probe module; see the file header for what it registers. */
function nestedCallProbeModule(): WendooModule {
  return {
    id: kModuleId,
    install(api: WendooModuleApi): void {
      let atom = TARGET_TYPE_ATOM_BASE + 600;
      for (const name of ["Inner", "Outer"]) {
        api.defineType({
          coreType: NativeType.Struct,
          typeId: typeIdOf(name),
          name,
          atomId: atom++,
          nominal: true,
          fields: List.from(
            kStructs[name].map(([field, type], fieldIndex) => ({ name: field, typeId: typeIdOf(type), fieldIndex }))
          ),
          accessors: true,
        });
      }
      api.registerModifiers([
        { id: `${kPrefix}fast`, label: "fast" },
        { id: `${kPrefix}slow`, label: "slow" },
      ]);
      api.registerParameters([
        { id: `${kPrefix}amount`, dataType: CoreTypeIds.Number, label: "amount" },
        { id: `${kPrefix}outer`, dataType: typeIdOf("Outer"), label: "outer" },
        { id: `${kPrefix}toggle`, dataType: CoreTypeIds.Boolean, label: "toggle" },
        { id: `${kPrefix}anything`, dataType: CoreTypeIds.Any, label: "anything" },
        { id: `${kPrefix}value`, dataType: CoreTypeIds.Any, label: "value", hidden: true },
        { id: "anon.Outer", dataType: typeIdOf("Outer"), hidden: true },
        { id: "anon.Inner", dataType: typeIdOf("Inner"), hidden: true },
      ]);

      const literals: readonly (readonly [string, unknown])[] = [
        ["Outer", valueOf(api, "Outer")],
        ["Inner", valueOf(api, "Inner")],
        ["number", 1],
        ["string", "s"],
      ];
      for (const [name, payload] of literals) {
        api.registerTile(
          new BrainTileLiteralDef(
            typeIdOf(name),
            payload,
            { valueLabel: `${kPrefix}${name.toLowerCase()}`, persist: false },
            api.brainServices
          )
        );
      }
      for (const name of ["Outer", "Inner", "any", "number"]) {
        api.registerTile(
          new BrainTileVariableDef(variableTileId(name), `${kPrefix}${name}`, typeIdOf(name), `${kPrefix}var.${name}`)
        );
      }

      api.registerConversion({
        id: TARGET_FUNC_ID_BASE + 1200,
        fromType: typeIdOf("Inner"),
        toType: typeIdOf("Outer"),
        cost: 1,
        fn: { exec: () => valueOf(api, "Outer") },
      });
      api.registerConversion({
        id: TARGET_FUNC_ID_BASE + 1201,
        fromType: CoreTypeIds.Boolean,
        toType: typeIdOf("Inner"),
        cost: 1,
        fn: { exec: () => valueOf(api, "Inner") },
      });

      let offset = 0;
      for (const action of kActions) {
        const key = `${kPrefix}${action.key}`;
        const callDef = mkCallDef(action.spec);
        const ids = { actionId: TARGET_ACTION_ID_BASE + 1200 + offset, fnId: TARGET_FUNC_ID_BASE + 1202 + offset };
        offset++;
        if (action.kind === "actuator") {
          api.registerHostActuator(createHostActuator({ key, ...ids, callDef, fn: { exec: () => VOID_VALUE } }));
          continue;
        }
        const result =
          action.result === "boolean"
            ? FALSE_VALUE
            : action.result === "number" || action.result === "any"
              ? mkNumberValue(0)
              : valueOf(api, action.result);
        api.registerHostSensor(
          createHostSensor({
            key,
            ...ids,
            callDef,
            fn: { exec: () => result },
            outputType: typeIdOf(action.result),
            inline: action.inline,
          })
        );
      }
    },
  };
}

/** The core tiles a walk over the probe follows by id: both parentheses, the boolean literal `true`, the nil literal. */
const kOpenParenId = "tile.cf->open-paren";
const kCloseParenId = "tile.cf->close-paren";
const kTrueId = "tile.literal->boolean:<boolean>->true";
const kNilId = "tile.literal->nil:<nil>->nil";

/**
 * Whether a walk over the probe follows `tile`: every probe tile (its
 * actions, words, literals and variables), every operator, both parentheses,
 * the accessors of the probe structs, the boolean literal `true` and the nil
 * literal; never a factory tile.
 */
function isFollowed(tile: IBrainTileDef): boolean {
  if (tile.kind === "factory") return false;
  if (tile.kind === "operator") return true;
  if (tile.kind === "controlFlow") return tile.tileId === kOpenParenId || tile.tileId === kCloseParenId;
  if (tile.kind === "accessor") return tile.tileId.includes("<Outer>") || tile.tileId.includes("<Inner>");
  if (tile.kind === "literal") {
    return tile.tileId.includes(kPrefix) || tile.tileId === kTrueId || tile.tileId === kNilId;
  }
  return tile.tileId.includes(kPrefix);
}

/** An environment of core's module and the probe module: its services and its one catalog, alone and as a list. */
interface ProbeEnvironment {
  readonly services: BrainServices;
  readonly catalog: ITileCatalog;
  readonly catalogs: List<ITileCatalog>;
}

/** Creates an environment of core's module and the probe module. */
function createProbeEnvironment(): ProbeEnvironment {
  const services = createWendooEnvironment({ modules: [coreModule(), nestedCallProbeModule()] }).brainServices;
  const catalog = services.edit.tiles;
  return { services, catalog, catalogs: List.from([catalog]) };
}

/** The most tiles a walk over the probe places after its head. */
const kWalkDepth = 3;

/**
 * Walks the tile picker's own offers over the probe in `env`. From every probe
 * actuator on a DO side and every probe sensor on a WHEN side, `ask` is called
 * once for each distinct side reached and returns the tiles the picker offers
 * after it; each followed tile among them (`isFollowed`) is placed after the
 * side and walked on, while fewer than three tiles follow the head. The sides
 * asked are the positions of the walk.
 */
function walkOffers(
  env: ProbeEnvironment,
  ask: (tiles: readonly IBrainTileDef[], side: RuleSide) => readonly IBrainTileDef[]
): void {
  const visited = new Set<string>();
  const visit = (tiles: readonly IBrainTileDef[], side: RuleSide, left: number): void => {
    const key = `${side} | ${tiles.map((tile) => tile.tileId).join(" ")}`;
    if (visited.has(key)) return;
    visited.add(key);
    const offered = ask(tiles, side);
    if (left === 0) return;
    for (const tile of offered) {
      if (isFollowed(tile)) visit([...tiles, tile], side, left - 1);
    }
  };
  for (const head of env.catalog.getAll().toArray()) {
    if (!head.tileId.includes(kPrefix)) continue;
    if (head.kind === "actuator") visit([head], RuleSide.Do, kWalkDepth);
    else if (head.kind === "sensor") visit([head], RuleSide.When, kWalkDepth);
  }
}

/** The nested-call probe: the module, its environment, the walk over it, and the tile ids its specs name. */
export const nestedCallProbe = {
  module: nestedCallProbeModule,
  prefix: kPrefix,
  typeIdOf,
  createEnvironment: createProbeEnvironment,
  walkOffers,
  /** The tile id of the probe actuator `key`. */
  actuatorId: (key: string): string => `tile.actuator->${kPrefix}${key}`,
  /** The tile id of the probe sensor `key`. */
  sensorId: (key: string): string => `tile.sensor->${kPrefix}${key}`,
  /** The tile id of the probe modifier `word`. */
  modifierId: (word: string): string => `tile.modifier->${kPrefix}${word}`,
  /** The tile id of the probe parameter `word`. */
  parameterId: (word: string): string => `tile.parameter->${kPrefix}${word}`,
  /** The tile id of the accessor of field `field` of the probe struct `struct`. */
  accessorId: (struct: string, field: string): string => `tile.accessor->struct:<${struct}>->${field}`,
  /** The tile id of the probe literal of type `name` (`Outer`, `Inner`, `number`, `string`). */
  literalId: (name: string): string =>
    `tile.literal->${name === "number" || name === "string" ? name : "struct"}:<${name}>->${kPrefix}${name.toLowerCase()}`,
  openParenId: kOpenParenId,
  closeParenId: kCloseParenId,
  trueId: kTrueId,
};
