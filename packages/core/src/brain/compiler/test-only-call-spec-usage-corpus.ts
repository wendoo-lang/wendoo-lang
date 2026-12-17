/*
 * TEST-ONLY. The call-spec usage corpus: a module that registers, beside
 * core's own module, real actions whose call specs reproduce every way the
 * targets built on this language use call specs, with the value types, literal
 * tiles, variables, accessors, conversion, sensors and words those actions
 * need. Spec files of any package import it from
 * `@wendoo/core/brain/compiler/__test__` as `__test__usageCorpus`:
 *
 *   const environment = createWendooEnvironment({
 *     modules: [coreModule(), __test__usageCorpus.module()],
 *   });
 *
 * The corpus holds one action per distinct usage shape, and a few actions more
 * where a usage is the sharing of words between actions. Every root is a
 * `bag`; each shape is written with the core builders exactly as its usage
 * writes it, the one-option `optional(choice(bag(...)))` wrappers included.
 * Notation in the comments: `anon(T)` an anonymous bare value of type `T`,
 * `p(word)` a parameter with a value, `m(word)` a modifier.
 *
 * The value types: `number`, `string`, `boolean`, core's `buffer`, the structs
 * `Spot`, `Offset`, `Piece`, `Seat`, `Glyph`, `Plan`, `Flash`, `Chime` and
 * `Melody` (each with an accessor tile per field), the enum `Phase`, and `any`
 * (the untyped repeated value of `collect`). Each type but `any` has one
 * literal tile and one variable tile in the catalog. A registered conversion
 * turns a `Spot` into a `buffer`, so the `Spot` that `stick` reads can be sent
 * through the four-type choice of `send`.
 *
 * Every sensor is inline but `scan` and `nearest`, which are head-only:
 * `scan` writes outputs other tiles of its rule read, and `nearest` gives the
 * corpus a head-only sensor that takes arguments.
 *
 * The specs that use the corpus write sides in one notation, which this file
 * reads (`tileOfToken`, `sideTiles`).
 */

import { Dict } from "../../platform/dict";
import { List } from "../../platform/list";
import { TARGET_ACTION_ID_BASE, TARGET_FUNC_ID_BASE, TARGET_TYPE_ATOM_BASE } from "../../runtime/abi-ids";
import { bag, choice, conditional, mod, optional, param, repeated, seq } from "../../runtime/call-spec";
import { CoreTypeIds, mkTypeId } from "../../runtime/core-types";
import {
  type ActionOutputSpec,
  type BrainActionCallArgSpec,
  type BrainActionCallSpec,
  mkCallDef,
} from "../../runtime/function-defs";
import { CoreOpId } from "../../runtime/operator-defs";
import { mkOutputTileId } from "../../runtime/tile-ids";
import { NativeType, type StructTypeDef, type TypeId } from "../../runtime/type-defs";
import {
  FALSE_VALUE,
  mkBufferValueFromHex,
  mkClosedStructValueByName,
  mkListValue,
  mkNativeStructValue,
  mkNumberValue,
  mkStringValue,
  NIL_VALUE,
  TRUE_VALUE,
  type Value,
  VOID_VALUE,
} from "../../runtime/value";
import { createHostActuator, createHostSensor, type WendooModule, type WendooModuleApi } from "../../wendoo";
import {
  CoreControlFlowId,
  type IBrainTileDef,
  type ITileCatalog,
  mkAccessorTileId,
  mkControlFlowTileId,
  mkLiteralTileId,
  mkOperatorTileId,
  mkVariableTileId,
} from "../interfaces";
import { BrainTileLiteralDef } from "../tiles/literals";
import { buildDescriptorOutputTiles } from "../tiles/outputs";
import { BrainTileVariableDef } from "../tiles/variables";

/** Module id the corpus installs under. */
const kModuleId = "wendoo.test.usage-corpus";

/** The prefix of every corpus word, parameter, action and variable id. */
const kPrefix = "corpus.";

/** The struct types of the corpus, by name, with their fields (`number` unless a type name is given). */
const kStructs: Record<string, readonly (readonly [field: string, type?: string])[]> = {
  Spot: [["x"], ["y"]],
  Offset: [["dx"], ["dy"]],
  Seat: [["rank"], ["tag", "string"]],
  Piece: [["at", "Offset"], ["size"], ["owner", "Seat"]],
  Glyph: [["width"]],
  Plan: [["stage"]],
  Flash: [["strength"]],
  Chime: [["tone"]],
  Melody: [["length"]],
};

/** The symbol keys of the enum `Phase`, in ordinal order. */
const kPhaseKeys = ["dawn", "noon", "dusk"] as const;

/** Every value type name of the corpus that a tile can hold, in the order the comparison draws values. */
const kValueTypes = [
  "number",
  "string",
  "boolean",
  "buffer",
  "Spot",
  "Offset",
  "Piece",
  "Seat",
  "Glyph",
  "Plan",
  "Flash",
  "Chime",
  "Melody",
  "Phase",
] as const;

/** The type id of the value type named `name` (a core type, a corpus struct, or `Phase`). */
function typeIdOf(name: string): TypeId {
  switch (name) {
    case "number":
      return CoreTypeIds.Number;
    case "string":
      return CoreTypeIds.String;
    case "boolean":
      return CoreTypeIds.Boolean;
    case "buffer":
      return CoreTypeIds.Buffer;
    case "any":
      return CoreTypeIds.Any;
    case "Phase":
      return mkTypeId(NativeType.Enum, "Phase");
    default:
      return mkTypeId(NativeType.Struct, name);
  }
}

// ---- Leaves ----

/** A modifier word of the corpus. */
const m = (word: string): BrainActionCallArgSpec => mod(`${kPrefix}${word}`);
/** A parameter word of the corpus, with the leaf options given. */
const p = (word: string, opts: Omit<BrainActionCallArgSpec, "type" | "tileId"> = {}): BrainActionCallArgSpec =>
  param(`${kPrefix}${word}`, opts);
/** An anonymous bare value of the type named `type`, its tile id spelling the type (`anon.Spot`). */
const anon = (type: string, opts: Omit<BrainActionCallArgSpec, "type" | "tileId"> = {}): BrainActionCallArgSpec =>
  param(`anon.${type}`, { ...opts, anonymous: true });
/** The untyped anonymous value: its tile id names no type, and its parameter tile holds `any`. */
const anonAny = (opts: Omit<BrainActionCallArgSpec, "type" | "tileId"> = {}): BrainActionCallArgSpec =>
  param(`${kPrefix}value`, { ...opts, anonymous: true });
/** `spec` carrying the name `name`. */
const named = <T extends BrainActionCallSpec>(name: string, spec: T): T => ({ ...spec, name });
/** The repeated rate words: one to three of `slowly`, or one to three of `quickly`. */
const rateRepeats = (): BrainActionCallSpec[] => [
  repeated(m("slowly"), { min: 1, max: 3 }),
  repeated(m("quickly"), { min: 1, max: 3 }),
];

// ---- The actions ----

/** One corpus action: its key suffix, kind, call spec, and for a sensor its result and class. */
type CorpusAction = {
  readonly key: string;
  readonly kind: "sensor" | "actuator";
  readonly spec: BrainActionCallSpec;
  readonly outputType?: string;
  readonly headOnly?: boolean;
  readonly writableResult?: boolean;
  readonly outputs?: readonly { name: string; type: string; writableResult?: boolean }[];
};

/** Every action of the corpus, in registration order; `api` supplies the types its defaults are built on. */
function corpusActions(api: WendooModuleApi): CorpusAction[] {
  const types = api.brainServices.runtime.types;
  const spot = types.get(typeIdOf("Spot")) as StructTypeDef;
  const numberList = types.instantiate("List", List.from([CoreTypeIds.Number]));
  const wide = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth"];
  return [
    // A wide choice of eight modifiers on a sensor.
    { key: "tilt", kind: "sensor", outputType: "number", spec: bag(optional(choice(...wide.map(m)))) },
    // A wide choice of six modifiers on a sensor, sharing words with the eight-wide one.
    { key: "shake", kind: "sensor", outputType: "number", spec: bag(optional(choice(...wide.slice(0, 6).map(m)))) },
    // Ranged parameters: two that drop an out-of-range call and one that clamps.
    {
      key: "plot",
      kind: "actuator",
      spec: bag(
        optional(p("across", { range: { min: 0, max: 4, onExceed: "drop" } })),
        optional(p("along", { range: { min: 0, max: 4, onExceed: "drop" } })),
        optional(p("bright", { range: { min: 0, max: 255, onExceed: "clamp" } }))
      ),
    },
    // A repeated named picture value, a duration with a unit, and two flags.
    {
      key: "show",
      kind: "actuator",
      spec: bag(
        optional(repeated(anon("Glyph", { name: "image" }), { min: 0 })),
        optional(p("duration", { unit: "ms" })),
        optional(m("immediately")),
        optional(m("background"))
      ),
    },
    // A named text value whose absence lets the action choose it, and two flags.
    {
      key: "write",
      kind: "actuator",
      spec: bag(
        optional(anon("string", { name: "text", derived: true })),
        optional(m("immediately")),
        optional(m("background"))
      ),
    },
    // A tone: a bare number, two parameters with units, a choice of four words, two flags.
    {
      key: "beep",
      kind: "actuator",
      spec: bag(
        optional(anon("number")),
        optional(p("duration", { unit: "ms" })),
        optional(p("volume", { unit: "percent" })),
        optional(choice(m("rise"), m("fall"), m("hold"), m("pulse"))),
        optional(m("immediately")),
        optional(m("background"))
      ),
    },
    // One value of four types: number, string, boolean or buffer.
    {
      key: "send",
      kind: "actuator",
      spec: bag(optional(choice(anon("number"), anon("string"), anon("boolean"), anon("buffer")))),
    },
    // One optional bare number.
    { key: "nudge", kind: "actuator", spec: bag(optional(anon("number"))) },
    // No argument, built with the builder.
    { key: "reset", kind: "actuator", spec: bag() },
    // No argument, written as an object literal.
    { key: "halt", kind: "actuator", spec: { type: "bag", items: [] } },
    // Rate and direction: a choice of repeated rate words, a choice of two direction words.
    {
      key: "roll",
      kind: "actuator",
      spec: bag(optional(choice(...rateRepeats())), optional(choice(m("forward"), m("backward")))),
    },
    // The rate-and-direction shape on a second actuator, sharing every word.
    {
      key: "pace",
      kind: "actuator",
      spec: bag(optional(choice(...rateRepeats())), optional(choice(m("forward"), m("backward")))),
    },
    // The rate words shared by a third actuator, with direction words of its own.
    {
      key: "lift",
      kind: "actuator",
      spec: bag(optional(choice(...rateRepeats())), optional(choice(m("raise"), m("lower")))),
    },
    // A sensor sharing the direction words.
    {
      key: "leaning",
      kind: "sensor",
      outputType: "boolean",
      spec: bag(optional(choice(m("forward"), m("backward")))),
    },
    // A choice of three words on two sensors sharing them.
    {
      key: "heard",
      kind: "sensor",
      outputType: "boolean",
      spec: bag(optional(choice(m("low"), m("middle"), m("high")))),
    },
    {
      key: "felt",
      kind: "sensor",
      outputType: "boolean",
      spec: bag(optional(choice(m("low"), m("middle"), m("high")))),
    },
    // Four optional modifiers.
    {
      key: "mark",
      kind: "actuator",
      spec: bag(optional(m("brisk")), optional(m("calm")), optional(m("quiet")), optional(m("steady"))),
    },
    // A required struct value.
    { key: "aim", kind: "actuator", spec: bag(anon("Spot")) },
    // A sensor reading a struct, with optional modifiers of its own.
    {
      key: "stick",
      kind: "sensor",
      outputType: "Spot",
      spec: bag(optional(m("raw")), optional(m("smoothed"))),
    },
    // Four direction words and a bare struct value, on a sensor reading a struct.
    {
      key: "steer",
      kind: "sensor",
      outputType: "Offset",
      spec: bag(
        optional(m("up")),
        optional(m("down")),
        optional(m("left")),
        optional(m("right")),
        optional(anon("Seat"))
      ),
    },
    // Movement: conditionals on modifier slots, one anonymous type in three unnamed
    // slots, a choice mixing repeated modifiers with a parameter.
    {
      key: "glide",
      kind: "actuator",
      spec: bag(
        conditional(
          "toward",
          optional(choice(anon("Offset", { derived: true }), anon("Piece", { derived: true }))),
          conditional("away", optional(choice(anon("Offset", { derived: true }), anon("Piece", { derived: true }))))
        ),
        optional(anon("Offset", { derived: true })),
        optional(
          choice(...rateRepeats(), p("speed", { range: { min: 0, onExceed: "clamp" }, unit: "cells per second" }))
        ),
        optional(m("up")),
        optional(m("down")),
        optional(m("left")),
        optional(m("right")),
        optional(named("toward", m("toward"))),
        optional(named("away", m("away"))),
        optional(m("wander"))
      ),
    },
    // A choice of three struct values and two choices of position words, on a head-only
    // sensor reading a struct.
    {
      key: "nearest",
      kind: "sensor",
      outputType: "Piece",
      headOnly: true,
      spec: bag(
        optional(choice(anon("Glyph"), anon("Piece"), anon("Plan"))),
        optional(choice(m("above"), m("below"))),
        optional(choice(m("left"), m("right")))
      ),
    },
    // A one-option choice around a bag: every anonymous value inside is told apart by type.
    {
      key: "place",
      kind: "actuator",
      spec: bag(
        optional(
          choice(
            bag(
              optional(choice(anon("Glyph"), anon("Piece"), anon("Plan"))),
              optional(anon("number", { range: { min: 0, max: 10, onExceed: "clamp" }, unit: "cells" })),
              optional(choice(m("above"), m("below"))),
              optional(choice(m("left"), m("right")))
            )
          )
        )
      ),
    },
    // A one-option choice around a bag of a number and a struct.
    {
      key: "score",
      kind: "actuator",
      spec: bag(optional(choice(bag(optional(anon("number")), optional(anon("Seat")))))),
    },
    // A one-option choice around a bag of two words and three struct values.
    {
      key: "finish",
      kind: "actuator",
      spec: bag(
        optional(
          choice(
            bag(
              optional(choice(m("win"), m("lose"))),
              optional(anon("Seat")),
              optional(anon("Flash")),
              optional(anon("Chime"))
            )
          )
        )
      ),
    },
    // A one-option choice around a bag of two struct values and a ranged duration.
    {
      key: "burst",
      kind: "actuator",
      spec: bag(
        optional(
          choice(
            bag(
              optional(anon("Piece")),
              optional(anon("Flash")),
              optional(p("duration", { range: { min: 0, onExceed: "clamp" }, unit: "ms" }))
            )
          )
        )
      ),
    },
    // A one-option choice around a bag of a text value and a duration.
    {
      key: "caption",
      kind: "actuator",
      spec: bag(optional(choice(bag(optional(anon("string", { derived: true })), optional(p("duration")))))),
    },
    // A one-option choice around a bag of a text value and a choice of three words.
    {
      key: "banner",
      kind: "actuator",
      spec: bag(
        optional(
          choice(bag(optional(anon("string", { derived: true })), optional(choice(m("top"), m("center"), m("full")))))
        )
      ),
    },
    // A one-option choice around a bag of one text value.
    {
      key: "title",
      kind: "actuator",
      spec: bag(optional(choice(bag(optional(anon("string", { derived: true })))))),
    },
    // A one-option choice around a bag of a choice of two struct values and a choice of two words.
    {
      key: "play",
      kind: "actuator",
      spec: bag(
        optional(
          choice(bag(optional(choice(anon("Chime"), anon("Melody"))), optional(choice(m("background"), m("looping")))))
        )
      ),
    },
    // A one-option choice around a bag of seven items.
    {
      key: "sweep",
      kind: "actuator",
      spec: bag(
        optional(
          choice(
            bag(
              optional(anon("number", { range: { min: 0, max: 20000, onExceed: "clamp" }, unit: "hertz" })),
              optional(p("to")),
              optional(p("duration")),
              optional(p("volume", { range: { min: 0, max: 1, onExceed: "clamp" } })),
              optional(choice(m("sine"), m("square"), m("saw"), m("triangle"), m("noise"))),
              optional(choice(m("linear"), m("curve"), m("step"))),
              optional(choice(m("background"), m("looping")))
            )
          )
        )
      ),
    },
    // A sensor with no argument reading a struct with a writable result.
    { key: "self", kind: "sensor", outputType: "Piece", writableResult: true, spec: bag() },
    // A sensor taking an optional bare number, read with a struct's accessor as its value.
    { key: "within", kind: "sensor", outputType: "boolean", spec: bag(optional(anon("number"))) },
    // A head-only sensor reading a struct with two struct outputs, one writable.
    {
      key: "scan",
      kind: "sensor",
      outputType: "Piece",
      headOnly: true,
      spec: bag(),
      outputs: [
        { name: "found", type: "Piece" },
        { name: "gap", type: "Offset", writableResult: true },
      ],
    },
    // A named seq, a named choice, a conditional item with an else whose `then` is
    // a parameter declared not required, and a range on a string parameter.
    {
      key: "recite",
      kind: "actuator",
      spec: bag(
        named(
          "words",
          seq(p("text", { required: true }), optional(p("pitch", { range: { min: 0, max: 12, onExceed: "wrap" } })))
        ),
        optional(named("volume", choice(m("loudly"), m("softly")))),
        conditional(
          "volume",
          p("echo", { required: false, default: mkNumberValue(2) }),
          repeated(m("again"), { min: 0 })
        ),
        optional(p("label", { range: { max: 20, onExceed: "clamp" } }))
      ),
    },
    // One parameter tile filling two named slots of a seq.
    {
      key: "travel",
      kind: "actuator",
      spec: bag(seq(p("place", { name: "from" }), p("place", { name: "to" }))),
    },
    // Eight optional parameters, one per kind of declared default.
    {
      key: "configure",
      kind: "actuator",
      spec: bag(
        optional(p("amount", { default: mkNumberValue(3), range: { min: 0, max: 9, onExceed: "clamp" } })),
        optional(p("note", { default: mkStringValue("none") })),
        optional(p("enabled", { default: TRUE_VALUE })),
        optional(p("fallback", { default: NIL_VALUE })),
        optional(p("phase", { default: { t: NativeType.Enum, typeId: typeIdOf("Phase"), v: "noon" } as Value })),
        optional(p("origin", { default: mkClosedStructValueByName(spot, spotFields(0, 0)) })),
        optional(p("items", { default: mkListValue(numberList, List.from([mkNumberValue(1)])) })),
        optional(p("target", { default: mkNativeStructValue(typeIdOf("Piece"), {}) }))
      ),
    },
    // A required bare value at the top level, of each of three types.
    { key: "take-number", kind: "actuator", spec: bag(anon("number", { name: "value" })) },
    { key: "take-text", kind: "actuator", spec: bag(anon("string", { name: "value" })) },
    { key: "take-flag", kind: "actuator", spec: bag(anon("boolean", { name: "value" })) },
    // A required bare number and a parameter with a default outside every optional.
    {
      key: "wait",
      kind: "actuator",
      spec: bag(anon("number", { name: "value" }), p("ticks", { name: "ticks", default: mkNumberValue(1) })),
    },
    // Any number of untyped bare values.
    { key: "collect", kind: "actuator", spec: bag(repeated(anonAny({ name: "value" }), { min: 0 })) },
    // An optional parameter, one or more of a modifier, and a parameter declared not required.
    {
      key: "chant",
      kind: "actuator",
      spec: bag(
        optional(p("times")),
        repeated(m("loudly"), { min: 1 }),
        p("pitch", { name: "pitch", required: false, default: mkNumberValue(4) })
      ),
    },
    // A conditional naming a choice, its branches a seq and a bag.
    {
      key: "dash",
      kind: "actuator",
      spec: bag(
        optional(anon("number", { derived: true })),
        optional(
          named(
            "speed",
            choice(
              repeated(m("slowly"), { min: 1, max: 3 }),
              p("speed", { range: { min: 0, onExceed: "clamp" }, unit: "cells per second" })
            )
          )
        ),
        conditional("speed", seq(m("far")), bag(m("near")))
      ),
    },
  ];
}

// ---- Values ----

/** The fields of a `Spot` at `x`, `y`. */
const spotFields = (x: number, y: number): Dict<string, Value> =>
  new Dict<string, Value>([
    ["x", mkNumberValue(x)],
    ["y", mkNumberValue(y)],
  ]);

/** The literal value of type `name` the corpus's literal tile of that type holds. */
function literalValue(api: WendooModuleApi, name: string): Value {
  switch (name) {
    case "number":
      return mkNumberValue(1);
    case "string":
      return mkStringValue("s");
    case "boolean":
      return TRUE_VALUE;
    case "buffer":
      return mkBufferValueFromHex("00ff");
    case "Phase":
      return { t: NativeType.Enum, typeId: typeIdOf("Phase"), v: "noon" } as Value;
    default: {
      const def = api.brainServices.runtime.types.get(typeIdOf(name)) as StructTypeDef;
      const fields = new Dict<string, Value>();
      for (const [field, type] of kStructs[name]) {
        if (type === undefined) fields.set(field, mkNumberValue(1));
        else if (type === "string") fields.set(field, mkStringValue("s"));
        else fields.set(field, NIL_VALUE);
      }
      return mkClosedStructValueByName(def, fields);
    }
  }
}

/** The raw value a literal tile of core type `name` is built from, else `value` itself. */
function literalPayload(name: string, value: Value): unknown {
  if (name === "number" || name === "string" || name === "boolean") return (value as { v: unknown }).v;
  return value;
}

/** The tile id of the corpus variable of type `name`. */
const variableTileId = (name: string): string => mkVariableTileId(`${kPrefix}var.${name}`);

// ---- The module ----

/**
 * The corpus module. Install it beside core's module; it defines the corpus
 * types, registers the words, the anonymous parameter tiles, the literal and
 * variable tiles, the conversion `Spot` -> `buffer` and every corpus action.
 */
function usageCorpusModule(): WendooModule {
  return {
    id: kModuleId,
    install(api: WendooModuleApi): void {
      let atom = TARGET_TYPE_ATOM_BASE + 200;
      const structOrder = ["Spot", "Offset", "Seat", "Piece", "Glyph", "Plan", "Flash", "Chime", "Melody"];
      for (const name of structOrder) {
        api.defineType({
          coreType: NativeType.Struct,
          typeId: typeIdOf(name),
          name,
          atomId: atom++,
          nominal: true,
          fields: List.from(
            kStructs[name].map(([field, type], fieldIndex) => ({
              name: field,
              typeId: typeIdOf(type ?? "number"),
              fieldIndex,
            }))
          ),
          accessors: true,
        });
      }
      api.defineType({
        coreType: NativeType.Enum,
        typeId: typeIdOf("Phase"),
        name: "Phase",
        atomId: atom++,
        symbols: List.from(kPhaseKeys.map((key) => ({ key, label: key, value: key }))),
        defaultKey: kPhaseKeys[0],
      });

      const types = api.brainServices.runtime.types;
      const actions = corpusActions(api);
      const modifiers = new Set<string>();
      const parameters = new Map<string, string>([
        ["across", "number"],
        ["along", "number"],
        ["bright", "number"],
        ["duration", "number"],
        ["volume", "number"],
        ["speed", "number"],
        ["text", "string"],
        ["pitch", "number"],
        ["echo", "number"],
        ["label", "string"],
        ["place", "Spot"],
        ["to", "number"],
        ["times", "number"],
        ["ticks", "number"],
        ["amount", "number"],
        ["note", "string"],
        ["enabled", "boolean"],
        ["fallback", "any"],
        ["phase", "Phase"],
        ["origin", "Spot"],
        ["target", "Piece"],
      ]);
      const visit = (spec: BrainActionCallSpec): void => {
        if (spec.type === "arg") {
          const id = spec.tileId.slice(spec.tileId.indexOf("->") + 2);
          if (spec.tileId.startsWith("tile.modifier->")) modifiers.add(id);
          return;
        }
        if (spec.type === "seq" || spec.type === "bag") spec.items.forEach(visit);
        else if (spec.type === "choice") spec.options.forEach(visit);
        else if (spec.type === "optional" || spec.type === "repeat") visit(spec.item);
        else {
          visit(spec.then);
          if (spec.else) visit(spec.else);
        }
      };
      for (const action of actions) visit(action.spec);
      api.registerModifiers([...modifiers].map((id) => ({ id, label: id.slice(kPrefix.length) })));
      api.registerParameters([
        ...[...parameters].map(([word, type]) => ({
          id: `${kPrefix}${word}`,
          dataType: typeIdOf(type),
          label: word,
        })),
        { id: `${kPrefix}items`, dataType: types.instantiate("List", List.from([CoreTypeIds.Number])), label: "items" },
        { id: `${kPrefix}value`, dataType: CoreTypeIds.Any, label: "value", hidden: true },
        ...["buffer", ...structOrder].map((type) => ({ id: `anon.${type}`, dataType: typeIdOf(type), hidden: true })),
      ]);

      for (const name of kValueTypes) {
        const value = literalValue(api, name);
        api.registerTile(
          new BrainTileLiteralDef(
            typeIdOf(name),
            literalPayload(name, value),
            { valueLabel: `${kPrefix}${name.toLowerCase()}`, persist: false },
            api.brainServices
          )
        );
        api.registerTile(
          new BrainTileVariableDef(variableTileId(name), `${kPrefix}${name}`, typeIdOf(name), `${kPrefix}var.${name}`)
        );
      }

      api.registerConversion({
        id: TARGET_FUNC_ID_BASE + 400,
        fromType: typeIdOf("Spot"),
        toType: CoreTypeIds.Buffer,
        cost: 1,
        fn: { exec: () => mkBufferValueFromHex("0000") },
      });

      let offset = 0;
      for (const action of actions) {
        const key = `${kPrefix}${action.key}`;
        const callDef = mkCallDef(action.spec);
        const ids = { actionId: TARGET_ACTION_ID_BASE + 400 + offset, fnId: TARGET_FUNC_ID_BASE + 401 + offset };
        offset++;
        if (action.kind === "actuator") {
          api.registerHostActuator(createHostActuator({ key, ...ids, callDef, fn: { exec: () => VOID_VALUE } }));
          continue;
        }
        const outputType = action.outputType ?? "number";
        const result =
          outputType === "boolean"
            ? FALSE_VALUE
            : outputType === "number"
              ? mkNumberValue(0)
              : literalValue(api, outputType);
        const outputs: ActionOutputSpec[] | undefined = action.outputs?.map((output) => ({
          name: output.name,
          type: typeIdOf(output.type),
          writableResult: output.writableResult,
        }));
        const sensor = createHostSensor({
          key,
          ...ids,
          callDef,
          fn: { exec: () => result },
          outputType: typeIdOf(outputType),
          outputs,
          headOnly: action.headOnly,
          writableResult: action.writableResult,
        });
        api.registerHostSensor(sensor);
        for (const tile of buildDescriptorOutputTiles(outputs ?? [])) api.registerTile(tile);
      }
    },
  };
}

/**
 * The literal or variable tile of the corpus value type `name` in `catalog`.
 * Throws when the catalog holds none, as it does when the corpus module is not
 * installed.
 */
function valueTile(catalog: ITileCatalog, name: string, kind: "literal" | "variable"): IBrainTileDef {
  const tile =
    kind === "variable"
      ? catalog.get(variableTileId(name))
      : catalog
          .getAll()
          .toArray()
          .find(
            (t) =>
              t.kind === "literal" &&
              (t as BrainTileLiteralDef).valueType === typeIdOf(name) &&
              t.tileId.includes(`${kPrefix}${name.toLowerCase()}`)
          );
  if (!tile) throw new Error(`the catalog holds no corpus ${kind} of type ${name}`);
  return tile;
}

// ---- Side notation ----

/** The core operators of the side notation, by token. */
const kOperatorTokens: Record<string, string> = {
  "+": CoreOpId.Add,
  "-": CoreOpId.Subtract,
  "*": CoreOpId.Multiply,
  "/": CoreOpId.Divide,
  "<": CoreOpId.LessThan,
  ">": CoreOpId.GreaterThan,
  "==": CoreOpId.EqualTo,
  "!=": CoreOpId.NotEqualTo,
  and: CoreOpId.And,
  or: CoreOpId.Or,
  not: CoreOpId.Not,
  neg: CoreOpId.Negate,
  "=": CoreOpId.Assign,
};

/** The struct type of each output tile of `scan`, by the output's name. */
const kScanOutputs: Record<string, string> = { found: "Piece", gap: "Offset" };

/**
 * The tile of one token of the side notation in `catalog`. A word is its corpus
 * word (`toward`); `1`, `"s"` and `yes` are the corpus literals of number,
 * string and boolean, and `nil` core's nil literal; `#T` is the corpus literal
 * of type `T` and `$T` its variable; `@key` is the sensor `corpus.<key>`,
 * `!key` the actuator and `~key` the shaper; `&key` is core's sensor or shaper
 * of action key `key` (`&sensor.timeout`, `&on-page-entered`, `&once`), or
 * core's parameter `key` (`&above`);
 * `^name` is the output tile `name` of `scan`; `.T.field` is the accessor of
 * `field` on struct `T`; `+ - * / < > == != and or not neg =` are core's
 * operators (`neg` negation, `=` assignment), and `(` and `)` the parentheses.
 * A module installed beside the corpus that registers a word, a variable or an
 * action under the corpus's ids is read the same way. Throws for a token the
 * catalog holds no tile for.
 */
function tileOfToken(catalog: ITileCatalog, token: string): IBrainTileDef {
  const found = ((): IBrainTileDef | undefined => {
    if (token === "1") return valueTile(catalog, "number", "literal");
    if (token === '"s"') return valueTile(catalog, "string", "literal");
    if (token === "yes") return valueTile(catalog, "boolean", "literal");
    if (token === "nil") return catalog.get(mkLiteralTileId(CoreTypeIds.Nil, "nil"));
    if (kOperatorTokens[token] !== undefined) return catalog.get(mkOperatorTileId(kOperatorTokens[token]));
    if (token.startsWith("#")) return valueTile(catalog, token.slice(1), "literal");
    if (token.startsWith("$")) return catalog.get(variableTileId(token.slice(1)));
    if (token.startsWith("@")) return catalog.get(`tile.sensor->${kPrefix}${token.slice(1)}`);
    if (token.startsWith("!")) return catalog.get(`tile.actuator->${kPrefix}${token.slice(1)}`);
    if (token.startsWith("~")) return catalog.get(`tile.shaper->${kPrefix}${token.slice(1)}`);
    if (token.startsWith("&")) {
      const key = token.slice(1);
      return (
        catalog.get(`tile.sensor->${key}`) ??
        catalog.get(`tile.shaper->${key}`) ??
        catalog.get(`tile.parameter->${key}`)
      );
    }
    if (token.startsWith("^")) {
      const type = kScanOutputs[token.slice(1)];
      return type !== undefined ? catalog.get(mkOutputTileId(typeIdOf(type), token.slice(1))) : undefined;
    }
    if (token.startsWith(".")) {
      const [, type, field] = token.split(".");
      return catalog.get(mkAccessorTileId(typeIdOf(type), field));
    }
    if (token === "(") return catalog.get(mkControlFlowTileId(CoreControlFlowId.OpenParen));
    if (token === ")") return catalog.get(mkControlFlowTileId(CoreControlFlowId.CloseParen));
    return catalog.get(`tile.modifier->${kPrefix}${token}`) ?? catalog.get(`tile.parameter->${kPrefix}${token}`);
  })();
  if (!found) throw new Error(`no tile for the side token ${token}`);
  return found;
}

/** The tiles of `side` in `catalog`, tokens of the side notation (see `tileOfToken`) separated by spaces. */
function sideTiles(catalog: ITileCatalog, side: string): IBrainTileDef[] {
  const tokens = side.trim();
  return tokens === "" ? [] : tokens.split(/\s+/).map((token) => tileOfToken(catalog, token));
}

/** TEST-ONLY. The call-spec usage corpus; see the file header for what it registers. */
export const __test__usageCorpus = {
  /** The corpus module, to install beside core's module. */
  module: usageCorpusModule,
  /** The id the module installs under. */
  moduleId: kModuleId,
  /** The prefix of every corpus action key (`corpus.glide`), word and parameter id. */
  prefix: kPrefix,
  /** Every value type name a corpus tile holds, in the order the comparison draws values. */
  valueTypes: kValueTypes,
  /** The type id of a corpus value type name, `any` included. */
  typeIdOf,
  /** The literal or variable tile of a value type in a catalog the module installed into. */
  valueTile,
  /** The tile id of the corpus variable of a value type. */
  variableTileId,
  /** The tile of one token of the side notation in a catalog the module installed into. */
  tileOfToken,
  /** The tiles of a side written in the side notation, tokens separated by spaces. */
  sideTiles,
};
