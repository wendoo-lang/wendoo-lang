/**
 * How a rehearsal renders the values a brain dispatches: two values that differ
 * read differently, a value a literal tile bakes reads by the word that tile
 * reads by, a literal the document's own catalog holds names its value as an
 * environment literal does, and every rendering stays inside the bound a trace
 * summary allows it.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { StructValue, Value, WendooModule, WendooModuleApi } from "@wendoo/core/app";
import {
  BrainTileLiteralDef,
  CoreTypeIds,
  List,
  mkClosedStructValue,
  mkListValue,
  mkNativeStructValue,
  mkNumberValue,
  mkTypeId,
  NativeType,
} from "@wendoo/core/app";
import type { BrainServices, ITileCatalog } from "@wendoo/core/brain";
import { BrainDef } from "@wendoo/core/brain/model";
import {
  bag,
  CoreParameterId,
  mkBufferValueFromHex,
  mkCallDef,
  mkShaperCallDef,
  mod,
  NIL_VALUE,
  param,
  setAddedField,
  TARGET_TYPE_ATOM_BASE,
} from "@wendoo/core/runtime";
import { createRehearsalEnvironment, createSeededRng } from "./environment.js";
import type { NumberText } from "./value-text.js";
import { createValueLabeler, renderArgs, renderValue } from "./value-text.js";

/** Longest rendering the trace summary allows one value. */
const maxLength = 48;

/** Struct type the fixture's values carry: a step count and a byte pattern. */
const kToneTypeId = mkTypeId(NativeType.Struct, "Tone");

/** List-of-tone type the fixture's container values carry. */
const kToneListTypeId = mkTypeId(NativeType.List, "List<struct:<Tone>>");

/** The host object one fixture literal tile is backed by. */
const kLiveSource = { source: "live" };

/** A second host object, backed by no tile. */
const kOtherSource = { source: "other" };

/** A tone of `steps` steps carrying `pattern` as its bytes. */
function tone(steps: number, pattern: string): Value {
  return mkClosedStructValue(kToneTypeId, List.from<Value>([mkNumberValue(steps), mkBufferValueFromHex(pattern)]));
}

/** `value` with the added field `name` holding `added`. */
function withAdded(value: Value, name: string, added: Value): Value {
  setAddedField(value as StructValue, name, added);
  return value;
}

/** Numbers render as their plain decimal form, the host's own precision. */
const numberText: NumberText = (value) => String(value);

/**
 * A module registering the tone struct type and three literal tiles over it:
 * two baking tone contents, one baking a host object.
 */
function toneModule(): WendooModule {
  return {
    id: "wendoo.assistant-bridge.tone",
    install(api: WendooModuleApi): void {
      api.defineType({
        coreType: NativeType.Struct,
        typeId: kToneTypeId,
        name: "Tone",
        atomId: TARGET_TYPE_ATOM_BASE,
        fields: List.from([
          { name: "steps", typeId: CoreTypeIds.Number, fieldIndex: 0 },
          { name: "pattern", typeId: CoreTypeIds.Buffer, fieldIndex: 1 },
        ]),
      });
      const tiles: readonly [string, Value][] = [
        ["high", tone(2, "00ff")],
        ["low", tone(2, "ff00")],
        ["live", mkNativeStructValue(kToneTypeId, kLiveSource)],
      ];
      for (const [valueLabel, value] of tiles) {
        api.registerTile(
          new BrainTileLiteralDef(kToneTypeId, value, { valueLabel, persist: false }, api.brainServices)
        );
      }
    },
  };
}

/** Render `value` against the catalogs the tone module installs. */
function rendered(value: Value): string {
  const environment = createRehearsalEnvironment({ modules: [toneModule()], rng: createSeededRng(1) });
  const labelOf = createValueLabeler(() => environment.tileCatalogs(), numberText, environment.appServices.localizer);
  return renderValue(value, numberText, labelOf);
}

/** Identity a document literal of these fixtures is minted under. */
const kDrawnLiteralId = "0123456789abcdef";

/** Render `value` against the tone module's catalogs followed by a document catalog `mint` has filled. */
function renderedWithDocument(value: Value, mint: (services: BrainServices, catalog: ITileCatalog) => void): string {
  const environment = createRehearsalEnvironment({ modules: [toneModule()], rng: createSeededRng(1) });
  const brainDef = BrainDef.emptyBrainDef(environment.brainServices, "document brain");
  mint(environment.brainServices, brainDef.catalog());
  const labelOf = createValueLabeler(
    () => [...environment.tileCatalogs(), brainDef.catalog()],
    numberText,
    environment.appServices.localizer
  );
  return renderValue(value, numberText, labelOf);
}

/** A list of `count` tones, the one at `oddIndex` carrying a different pattern. */
function tones(count: number, oddIndex: number): Value {
  const items: Value[] = [];
  for (let i = 0; i < count; i++) items.push(tone(10 + i, i === oddIndex ? "abcd" : "0f0f"));
  return mkListValue(kToneListTypeId, List.from(items));
}

describe("rendering a dispatched value", () => {
  test("names a struct by the label of the literal tile baking its contents", () => {
    assert.equal(rendered(tone(2, "00ff")), "high");
  });

  test("tells apart two structs of one type differing only in their bytes", () => {
    assert.equal(rendered(tone(2, "00ff")), "high");
    assert.equal(rendered(tone(2, "ff00")), "low");
  });

  test("tells apart two structs no literal tile bakes", () => {
    const first = rendered(tone(9, "1111"));
    const second = rendered(tone(9, "2222"));

    assert.notEqual(first, second);
    assert.ok(first.startsWith(`${kToneTypeId}(9,`), first);
  });

  test("names a native-backed struct by the tile baking that same host object", () => {
    assert.equal(rendered(mkNativeStructValue(kToneTypeId, kLiveSource)), "live");
  });

  test("marks a native-backed struct no tile bakes as opaque rather than naming it", () => {
    assert.equal(rendered(mkNativeStructValue(kToneTypeId, kOtherSource)), `${kToneTypeId}(opaque)`);
  });

  test("tells apart two structs that differ only by an added field, its name or its value", () => {
    const texts = [
      tone(2, "00ff"),
      withAdded(tone(2, "00ff"), "tag", mkNumberValue(7)),
      withAdded(tone(2, "00ff"), "tag", mkNumberValue(8)),
      withAdded(tone(2, "00ff"), "mark", mkNumberValue(7)),
      withAdded(tone(2, "00ff"), "tag", NIL_VALUE),
    ].map(rendered);

    assert.equal(new Set(texts).size, texts.length, texts.join(" | "));
    for (const text of texts) assert.ok(text.length <= maxLength, text);
  });

  test("spells out a struct a literal tile names once it has an added field", () => {
    const steps = mkClosedStructValue(kToneTypeId, List.from<Value>([mkNumberValue(3)]));
    const catalogs = (services: BrainServices, catalog: ITileCatalog) => {
      const literal = mkClosedStructValue(kToneTypeId, List.from<Value>([mkNumberValue(3)]));
      catalog.registerTileDef(
        new BrainTileLiteralDef(kToneTypeId, literal, { uniqueId: kDrawnLiteralId, displayName: "rock" }, services)
      );
    };
    assert.equal(renderedWithDocument(steps, catalogs), "rock");
    assert.equal(
      renderedWithDocument(withAdded(steps, "tag", mkNumberValue(7)), catalogs),
      `${kToneTypeId}(3){"tag":7}`
    );
  });

  test("renders an added field as its name and value when they fit", () => {
    const bare = mkClosedStructValue(kToneTypeId, List.empty<Value>());
    assert.equal(rendered(withAdded(bare, "tag", mkNumberValue(7))), `${kToneTypeId}(){"tag":7}`);
  });

  test("shows an added field of a native-backed struct after its host object's name, or after the opaque mark", () => {
    const live = withAdded(mkNativeStructValue(kToneTypeId, kLiveSource), "tag", mkNumberValue(7));
    assert.equal(rendered(live), 'live{"tag":7}');

    const other = withAdded(mkNativeStructValue(kToneTypeId, kOtherSource), "tag", mkNumberValue(7));
    assert.equal(rendered(other), `${kToneTypeId}(opaque){"tag":7}`);
  });

  test("shows the identity of a list's elements", () => {
    assert.equal(
      rendered(mkListValue(kToneListTypeId, List.from<Value>([tone(2, "00ff")]))),
      `${kToneListTypeId}[high]`
    );
  });

  test("keeps a container too large to spell out inside the bound, and still distinct", () => {
    const first = rendered(tones(12, 3));
    const second = rendered(tones(12, 4));

    assert.ok(first.length <= maxLength, first);
    assert.ok(second.length <= maxLength, second);
    assert.notEqual(first, second);
  });

  test("renders one value the same way every time", () => {
    assert.equal(rendered(tones(12, 3)), rendered(tones(12, 3)));
  });
});

describe("rendering a value that reaches itself", () => {
  const holder = (...slots: Value[]) => mkClosedStructValue(kToneTypeId, List.from<Value>(slots)) as StructValue;

  /** A tone holding a tone whose one slot holds itself. */
  function innerLoop(): Value {
    const inner = holder(NIL_VALUE);
    inner.v?.set(0, inner);
    return holder(inner);
  }

  /** A tone holding a tone whose one slot holds the outer one. */
  function outerLoop(): Value {
    const inner = holder(NIL_VALUE);
    const outer = holder(inner);
    inner.v?.set(0, outer);
    return outer;
  }

  /** A tone whose added field holds it, backed by a host object when `live`. */
  function addedLoop(live: boolean): Value {
    const value = live ? mkNativeStructValue(kToneTypeId, kOtherSource) : holder();
    return withAdded(value, "self", value);
  }

  /** A tone whose one slot holds a list holding it. */
  function listLoop(): Value {
    const value = holder(NIL_VALUE);
    value.v?.set(0, mkListValue(kToneListTypeId, List.from<Value>([value])));
    return value;
  }

  test("ends inside the bound, the same way every time, and tells apart where the loops close", () => {
    const builders = [
      () => withAdded(holder(), "self", NIL_VALUE),
      innerLoop,
      outerLoop,
      () => addedLoop(false),
      () => addedLoop(true),
      listLoop,
    ];
    const texts = builders.map((build) => rendered(build()));
    assert.deepEqual(
      builders.map((build) => rendered(build())),
      texts
    );
    assert.equal(new Set(texts).size, texts.length, texts.join(" | "));
    for (const text of texts) assert.ok(text.length <= maxLength, text);
  });

  test("tells apart a struct held twice from one that holds itself", () => {
    const shared = holder(mkNumberValue(1));
    const twice = holder(shared, shared);
    const looped = holder(shared, NIL_VALUE);
    looped.v?.set(1, looped);
    assert.notEqual(rendered(twice), rendered(looped));
  });

  test("tells apart what a reference points at when the contents render as a digest", () => {
    /** Five numbered tones in one, the last one holding the tone at `target`. */
    const pointingAt = (target: number): Value => {
      const parts = Array.from({ length: 5 }, (_, i) => holder(mkNumberValue(i)));
      parts[4].v?.push(parts[target]);
      return holder(...parts);
    };
    const texts = [0, 1, 4].map((target) => rendered(pointingAt(target)));
    assert.equal(new Set(texts).size, texts.length, texts.join(" | "));
    for (const text of texts) {
      assert.ok(text.length <= maxLength, text);
      assert.ok(text.includes("#"), text);
    }
  });

  test("ends inside the bound for twelve structs that each hold every other one, labeled or not", () => {
    const structs = Array.from({ length: 12 }, () => holder());
    for (const value of structs) {
      for (const other of structs) {
        if (other !== value) value.v?.push(other);
      }
    }
    assert.ok(renderValue(structs[0], numberText, () => undefined).length <= maxLength);
    assert.ok(rendered(structs[0]).length <= maxLength);
  });

  test("names a struct by the tile baking equal contents, whether its parts are one struct or two equal ones", () => {
    const part = () => holder(mkNumberValue(1));
    const shared = part();
    for (const baked of [holder(shared, shared), holder(part(), part())]) {
      for (const dispatched of [holder(shared, shared), holder(part(), part())]) {
        const text = renderedWithDocument(dispatched, (services, catalog) => {
          catalog.registerTileDef(
            new BrainTileLiteralDef(kToneTypeId, baked, { uniqueId: kDrawnLiteralId, displayName: "rock" }, services)
          );
        });
        assert.equal(text, "rock");
      }
    }
  });

  test("shows the label again where a struct a tile names is met again", () => {
    const high = tone(2, "00ff");
    const text = rendered(mkListValue(kToneListTypeId, List.from<Value>([high, high])));
    assert.equal(text.split("high").length - 1, 2, text);
    assert.notEqual(text, rendered(mkListValue(kToneListTypeId, List.from<Value>([high, tone(2, "00ff")]))));
  });
});

describe("rendering a value the document's own catalog bakes", () => {
  test("names it by the word its literal reads by, not by the literal's minted identity", () => {
    const drawn = tone(7, "0f0f");

    const text = renderedWithDocument(drawn, (services, catalog) => {
      catalog.registerTileDef(
        new BrainTileLiteralDef(kToneTypeId, drawn, { uniqueId: kDrawnLiteralId, displayName: "rock" }, services)
      );
    });

    assert.equal(text, "rock");
  });

  test("leaves a value no catalog bakes reading as its contents", () => {
    const drawn = tone(7, "0f0f");

    const text = renderedWithDocument(tone(8, "0f0f"), (services, catalog) => {
      catalog.registerTileDef(
        new BrainTileLiteralDef(kToneTypeId, drawn, { uniqueId: kDrawnLiteralId, displayName: "rock" }, services)
      );
    });

    assert.ok(text.startsWith(`${kToneTypeId}(8,`), text);
    assert.ok(!text.includes("rock"), text);
  });

  test("lets the environment's tile name a value the document bakes a second literal of", () => {
    const shared = tone(2, "00ff");

    const text = renderedWithDocument(shared, (services, catalog) => {
      catalog.registerTileDef(
        new BrainTileLiteralDef(kToneTypeId, shared, { uniqueId: kDrawnLiteralId, displayName: "rock" }, services)
      );
    });

    assert.equal(text, "high");
  });
});

describe("the arguments of a call whose parameter declares optionalValue", () => {
  /** The call definition of an action taking a bare number, `speed` (declaring `optionalValue` when asked), and `fast`. */
  function callDefOf(optionalValue: true | undefined) {
    return mkCallDef(
      bag(
        param(CoreParameterId.AnonymousNumber, { anonymous: true }),
        param("ov-render.speed", { optionalValue }),
        mod("ov-render.fast")
      )
    );
  }

  test("render exactly as the same call's arguments without it", () => {
    const nameOf = (tileId: string) => tileId;
    const declared = [mkNumberValue(3), mkNumberValue(5), mkNumberValue(1)];
    const plain = renderArgs(callDefOf(undefined).argSlots, List.from(declared), nameOf, numberText, () => undefined);
    const optionalValue = renderArgs(
      callDefOf(true).argSlots,
      List.from([...declared, NIL_VALUE]),
      nameOf,
      numberText,
      () => undefined
    );

    assert.deepEqual(optionalValue, plain);
    assert.equal(plain.length, 3);
  });
});

describe("the arguments of a shaper call", () => {
  /** A shaper's call spec: a bare number and a `fast` modifier, after the signal slot its call definition adds. */
  const callSpec = bag(param(CoreParameterId.AnonymousNumber, { anonymous: true }), mod("shaper-render.fast"));

  test("render the signal first, then the declared arguments as the same spec's call renders them", () => {
    const nameOf = (tileId: string) => tileId;
    const declared = [mkNumberValue(3), mkNumberValue(1)];
    const plain = renderArgs(mkCallDef(callSpec).argSlots, List.from(declared), nameOf, numberText, () => undefined);
    const shaped = (signal: Value) =>
      renderArgs(mkShaperCallDef(callSpec).argSlots, List.from([signal, ...declared]), nameOf, numberText, () => {
        return undefined;
      });

    assert.deepEqual(shaped(mkNumberValue(42)).slice(1), plain);
    assert.equal(shaped(mkNumberValue(42)).length, plain.length + 1);
    assert.ok(shaped(mkNumberValue(42))[0].includes(renderValue(mkNumberValue(42), numberText, () => undefined)));
    assert.notEqual(shaped(mkNumberValue(42))[0], shaped(mkNumberValue(7))[0]);
  });
});
