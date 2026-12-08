/**
 * The tiers of "Typed Bare Values" (`docs/devs/call-spec-matching.md`) and
 * what type checking does with a value in the slot the parser gives it.
 *
 * Among the anonymous arguments of a choice -- those inside its options at
 * any depth, an argument whose tile id names no type or names `any`
 * accepting every type -- a bare value is held to the best of three tiers:
 * the arguments that accept its type (exact); else those whose type a
 * registered conversion reaches from its type (converted); else every
 * anonymous argument (any). An argument's type is the one its name resolves
 * to in the type registry. It fills only the first argument of its tier the
 * ordered grammar reaches, in a first match and in a continuation alike. For
 * nested choices the outermost decides the tier, and a value with no type is
 * in the last tier. Type checking never moves a
 * value: the nil literal and a value in a slot of the `any` type are valid as
 * they are, a value of the slot's type is valid, a converted one records the
 * conversion, and any other value is a mismatch naming the types of the
 * anonymous arguments of the outermost choice holding the slot (each once, no
 * named parameter's), or the slot's own type outside every choice.
 *
 * The environment is core's with the usage corpus's types: core converts
 * among number, string and boolean in every direction, and no conversion
 * reaches any type from `Seat`, `Piece` or `Spot`, nor reaches them. The
 * suite adds a variable of the list of numbers, its constructed type, and the
 * name `SeatAlias`, which the registry resolves to `Seat`.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { coreModule, createWendooEnvironment, List } from "@wendoo/core";
import {
  type BrainServices,
  CoreControlFlowId,
  type IBrainTileDef,
  mkControlFlowTileId,
  mkVariableTileId,
} from "@wendoo/core/brain";
import { parseBrainTiles, parseRule, TypeDiagCode } from "@wendoo/core/brain/compiler";
import { __test__usageCorpus as corpus } from "@wendoo/core/brain/compiler/__test__";
import {
  BrainTileActuatorDef,
  type BrainTileLiteralDef,
  BrainTileModifierDef,
  BrainTileParameterDef,
  BrainTileVariableDef,
} from "@wendoo/core/brain/tiles";
import {
  type BrainActionCallSpec,
  bag,
  CoreTypeIds,
  choice,
  isDeclaredArgSlot,
  mkActionDescriptor,
  mkCallDef,
  mod,
  optional,
  param,
  repeated,
  seq,
  VOID_VALUE,
} from "@wendoo/core/runtime";

/** An anonymous argument whose tile id spells the type named `type`. */
const anonOf = (type: string) => param(`anon.${type}`, { anonymous: true });

/** The name of the constructed type of a list of numbers, and a name the registry aliases to `Seat`. */
const kNumberListName = "List<number:<number>>";
const kSeatAlias = "SeatAlias";

/** The name of a type id between its angle brackets (`struct:<Seat>` -> `Seat`). */
const typeName = (typeId: string): string => typeId.slice(typeId.indexOf("<") + 1, typeId.lastIndexOf(">"));

describe("the tiers of a bare value in a choice, and type checking in place", () => {
  let services: BrainServices;
  let nextFnId = 9900;

  before(() => {
    services = createWendooEnvironment({ modules: [coreModule(), corpus.module()] }).brainServices;
    const catalog = services.edit.tiles;
    if (!catalog.has("tile.parameter->anon.any")) {
      catalog.registerTileDef(new BrainTileParameterDef("anon.any", CoreTypeIds.Any, { hidden: true }));
    }
    catalog.registerTileDef(new BrainTileParameterDef("tiers.anything", CoreTypeIds.Any));
    catalog.registerTileDef(new BrainTileParameterDef("tiers.duration", CoreTypeIds.Number));
    catalog.registerTileDef(new BrainTileModifierDef("tiers.slowly"));
    const numberList = services.runtime.types.instantiate("List", List.from([CoreTypeIds.Number]));
    assert.equal(services.runtime.types.resolveByName(kNumberListName), numberList);
    catalog.registerTileDef(new BrainTileParameterDef(`anon.${kNumberListName}`, numberList, { hidden: true }));
    catalog.registerTileDef(
      new BrainTileVariableDef(mkVariableTileId("tiers.numbers"), "tiers.numbers", numberList, "tiers.numbers")
    );
    services.runtime.types.addTypeNameAlias(kSeatAlias, corpus.typeIdOf("Seat"));
    catalog.registerTileDef(new BrainTileParameterDef(`anon.${kSeatAlias}`, corpus.typeIdOf("Seat"), { hidden: true }));
  });

  /** Registers an actuator with `spec` and returns its tile. */
  function action(spec: BrainActionCallSpec): BrainTileActuatorDef {
    const name = `tiers-${nextFnId}`;
    const fn = services.runtime.functions.register(
      nextFnId++,
      name,
      false,
      { exec: () => VOID_VALUE },
      mkCallDef(spec)
    );
    const tile = new BrainTileActuatorDef(name, mkActionDescriptor("actuator", fn));
    services.edit.tiles.registerTileDef(tile);
    return tile;
  }

  /**
   * The tile of one token: a literal of number, string or boolean, nil, a
   * corpus variable, the list variable `$numbers`, a parenthesis, the
   * `anything` or `duration` parameter word, or the `slowly` modifier.
   */
  function valueTile(token: string): IBrainTileDef {
    const catalog = services.edit.tiles;
    if (token === "1") return corpus.valueTile(catalog, "number", "literal");
    if (token === '"s"') return corpus.valueTile(catalog, "string", "literal");
    if (token === "yes") return corpus.valueTile(catalog, "boolean", "literal");
    if (token === "(") return catalog.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
    if (token === ")") return catalog.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!;
    if (token === "nil") {
      return catalog
        .getAll()
        .toArray()
        .find((t) => t.kind === "literal" && (t as BrainTileLiteralDef).valueType === CoreTypeIds.Nil)!;
    }
    if (token === "anything") return catalog.get("tile.parameter->tiers.anything")!;
    if (token === "duration") return catalog.get("tile.parameter->tiers.duration")!;
    if (token === "slowly") return catalog.get("tile.modifier->tiers.slowly")!;
    if (token === "$numbers") return catalog.get(mkVariableTileId("tiers.numbers"))!;
    if (token.startsWith("$")) return services.edit.tiles.get(corpus.variableTileId(token.slice(1)))!;
    throw new Error(`no tile for ${token}`);
  }

  /** The anonymous argument each bare value of the call fills, by its tile id, in placement order. */
  function anonsOf(call: unknown): string[] {
    const expr = call as {
      tileDef: BrainTileActuatorDef;
      anons: List<{ at: number; slotId: number }>;
    };
    const slots = expr.tileDef.action.callDef.argSlots;
    return expr.anons
      .toArray()
      .sort((a, b) => a.at - b.at)
      .map((a) => {
        const slot = slots.get(a.slotId);
        return isDeclaredArgSlot(slot) ? slot.argSpec.tileId.replace("tile.parameter->", "") : "";
      });
  }

  /**
   * Parses `DO tile ...values` alone and as a compiled rule: the arguments
   * the parser places the bare values in, alone (`atParse`) and in the rule
   * type checking has checked (`placed`), the parse diagnostics by code, and
   * the type diagnostics as
   * `<code name>` or `<code name>>T|U` with the types they expect.
   */
  function run(tile: BrainTileActuatorDef, values: readonly string[]) {
    const tiles = [tile, ...values.map(valueTile)];
    const parsed = parseBrainTiles(
      List.from(tiles),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );
    const result = parseRule(
      List.empty<IBrainTileDef>(),
      List.from(tiles),
      List.from([services.edit.tiles]),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );
    const types = result.typeInfo.diags.toArray().map((d) => {
      const expected = (d.params as { expectedTypeIds?: List<string> } | undefined)?.expectedTypeIds;
      const name = TypeDiagCode[d.code] ?? String(d.code);
      return expected === undefined ? name : `${name}>${expected.toArray().map(typeName).join("|")}`;
    });
    return {
      atParse: anonsOf(parsed.exprs.get(0)),
      placed: anonsOf(result.doParseResult.exprs.get(0)),
      parseDiags: result.parseResult.diags.toArray().map((d) => d.code as number),
      types,
    };
  }

  test("exact: a value takes the argument of its type, though another the grammar reaches first converts it", () => {
    const tile = action(choice(anonOf("number"), anonOf("string")));
    const r = run(tile, ['"s"']);
    assert.deepEqual(r.atParse, ["anon.string"]);
    assert.deepEqual(r.placed, ["anon.string"]);
    assert.deepEqual(r.types, []);
  });

  test("converted: with no argument of its type, a value takes the argument a conversion reaches, not the first one", () => {
    const tile = action(choice(anonOf("Seat"), anonOf("number")));
    const r = run(tile, ["yes"]);
    assert.deepEqual(
      r.atParse,
      ["anon.number"],
      "the Seat argument, reached by no conversion, is no argument of its tier"
    );
    assert.deepEqual(r.placed, ["anon.number"]);
    assert.deepEqual(r.types, ["DataTypeConverted>number"]);
  });

  test("converted: of two arguments a conversion reaches, the value takes the first the grammar reaches", () => {
    const numberFirst = run(action(choice(anonOf("Seat"), anonOf("number"), anonOf("string"))), ["yes"]);
    assert.deepEqual(numberFirst.atParse, ["anon.number"]);
    assert.deepEqual(numberFirst.types, ["DataTypeConverted>number"]);
    const stringFirst = run(action(choice(anonOf("Seat"), anonOf("string"), anonOf("number"))), ["yes"]);
    assert.deepEqual(stringFirst.atParse, ["anon.string"]);
    assert.deepEqual(stringFirst.types, ["DataTypeConverted>string"]);
  });

  test("converted: a second value whose only argument of its tier is filled is turned away", () => {
    const tile = action(choice(bag(optional(anonOf("number")), optional(anonOf("Seat")))));
    const r = run(tile, ["1", "yes"]);
    assert.deepEqual(r.atParse, ["anon.number"]);
    assert.ok(r.parseDiags.length > 0, "the boolean is turned away");
    assert.deepEqual(r.types, []);
  });

  /**
   * A value's tier does not depend on what stands before it: every attempt of
   * the choice over its options holds each bare value to its tier, so a value
   * of the converted or the any-argument tier after another tile of the
   * option is placed as it is when it comes first.
   */
  describe("wherever the value stands", () => {
    test("converted: after a value of the exact tier, a value fills the free argument a conversion reaches", () => {
      const tile = action(choice(bag(optional(anonOf("string")), optional(anonOf("number")))));
      const r = run(tile, ['"s"', "yes"]);
      assert.deepEqual(r.atParse, ["anon.string", "anon.number"]);
      assert.deepEqual(r.placed, ["anon.string", "anon.number"]);
      assert.deepEqual(r.parseDiags, []);
      assert.deepEqual(r.types, ["DataTypeConverted>number"]);
    });

    test("converted: after a modifier of the option, a value fills the argument a conversion reaches", () => {
      const tile = action(
        choice(bag(optional(mod("tiers.slowly")), optional(anonOf("Seat")), optional(anonOf("number"))))
      );
      const r = run(tile, ["slowly", "yes"]);
      assert.deepEqual(r.atParse, ["anon.number"]);
      assert.deepEqual(r.parseDiags, []);
      assert.deepEqual(r.types, ["DataTypeConverted>number"]);
    });

    test("converted: after a parameter with its value, a bare value fills the argument a conversion reaches", () => {
      const tile = action(
        choice(bag(optional(param("tiers.duration")), optional(anonOf("Seat")), optional(anonOf("string"))))
      );
      const r = run(tile, ["duration", "1", "yes"]);
      assert.deepEqual(r.atParse, ["anon.string"], "the parameter's value is its own, and the boolean is bare");
      assert.deepEqual(r.parseDiags, []);
      assert.deepEqual(r.types, ["DataTypeConverted>string"]);
    });

    test("any argument: after a value of the exact tier, a value of the last tier fills the first free argument", () => {
      const tile = action(choice(bag(optional(anonOf("Seat")), optional(anonOf("Piece")))));
      const r = run(tile, ["$Seat", "yes"]);
      assert.deepEqual(
        r.atParse,
        ["anon.Seat", "anon.Piece"],
        "the Seat argument is filled, so the boolean fills Piece"
      );
      assert.deepEqual(r.parseDiags, []);
      assert.deepEqual(r.types, ["DataTypeMismatch>Seat|Piece"]);
    });

    test("nested choices: after a value the inner choice takes, a converted value fills the outer argument", () => {
      const tile = action(choice(bag(optional(choice(anonOf("Seat"), anonOf("Piece"))), optional(anonOf("number")))));
      const r = run(tile, ["$Piece", '"s"']);
      assert.deepEqual(r.atParse, ["anon.Piece", "anon.number"]);
      assert.deepEqual(r.parseDiags, []);
      assert.deepEqual(r.types, ["DataTypeConverted>number"]);
    });

    test("nested choices: after a value of the exact tier, a value of the last tier fills the inner choice", () => {
      // The outermost choice decides the tier: a boolean reaches none of
      // `Seat`, `Piece` and `Spot`, so every argument is in its tier, and the
      // inner choice, the first item still free, takes it in its first option.
      const tile = action(choice(bag(optional(anonOf("Spot")), optional(choice(anonOf("Seat"), anonOf("Piece"))))));
      const r = run(tile, ["$Spot", "yes"]);
      assert.deepEqual(r.atParse, ["anon.Spot", "anon.Seat"]);
      assert.deepEqual(r.parseDiags, []);
      assert.deepEqual(r.types, ["DataTypeMismatch>Spot|Seat|Piece"]);
    });

    test("a value of the converted tier before a value of the exact tier fills the argument that value needs", () => {
      // The parser does not go back to leave the string argument to the
      // string: the boolean takes it, the first argument of its tier, and the
      // string, whose tier is that argument alone, is turned away.
      const tile = action(choice(bag(optional(anonOf("string")), optional(anonOf("number")))));
      const r = run(tile, ["yes", '"s"']);
      assert.deepEqual(r.atParse, ["anon.string"]);
      assert.ok(r.parseDiags.length > 0, "the string is turned away");
      assert.deepEqual(r.types, ["DataTypeConverted>string"]);
    });
  });

  /**
   * An anonymous argument is in a value's exact tier when the type its name
   * resolves to in the type registry is the value's type: the comparison is of
   * types, not of the spelling of names, so a constructed type and a type
   * alias name their type as any other name does.
   */
  describe("the exact tier compares resolved types", () => {
    test("a value of a constructed type takes the argument whose name resolves to that type", () => {
      const tile = action(choice(anonOf("number"), anonOf(kNumberListName)));
      const r = run(tile, ["$numbers"]);
      assert.deepEqual(r.atParse, [`anon.${kNumberListName}`]);
      assert.deepEqual(r.parseDiags, []);
      assert.deepEqual(r.types, []);
    });

    test("a value takes the argument whose name is an alias of its type", () => {
      const tile = action(choice(anonOf("number"), anonOf(kSeatAlias)));
      const r = run(tile, ["$Seat"]);
      assert.deepEqual(r.atParse, [`anon.${kSeatAlias}`]);
      assert.deepEqual(r.parseDiags, []);
      assert.deepEqual(r.types, []);
    });
  });

  /**
   * A continuation of a bag item follows the option its first match took, and
   * a bare value it takes is held to its tier among the anonymous arguments of
   * the outermost choice holding the continued item, as in a first match. The
   * modifier `slowly` stands between the first match and the continuation.
   */
  describe("a continued value is held to its tier", () => {
    test("a value of the exact tier of the option not taken is turned away by the continuation", () => {
      const tile = action(
        bag(choice(repeated(anonOf("number"), { max: 3 }), anonOf("Seat")), optional(mod("tiers.slowly")))
      );
      const direct = run(tile, ["1", "$Seat"]);
      assert.deepEqual(direct.atParse, ["anon.number"]);
      assert.ok(direct.parseDiags.length > 0, "the Seat is turned away after the first match");
      const continued = run(tile, ["1", "slowly", "$Seat"]);
      assert.deepEqual(continued.atParse, ["anon.number"], "the Seat's tier is the Seat argument alone");
      assert.ok(continued.parseDiags.length > 0, "the Seat is turned away after the modifier");
      assert.deepEqual(continued.types, []);
    });

    test("a choice inside the continued repeat does not decide the tier", () => {
      // The outermost choice holds the Piece argument, so a Piece's tier is
      // that argument alone, which the continued option does not hold.
      const tile = action(
        bag(
          choice(repeated(choice(anonOf("number"), anonOf("Seat")), { max: 3 }), anonOf("Piece")),
          optional(mod("tiers.slowly"))
        )
      );
      const r = run(tile, ["1", "slowly", "$Piece"]);
      assert.deepEqual(r.atParse, ["anon.number"]);
      assert.ok(r.parseDiags.length > 0, "the Piece is turned away");
      assert.deepEqual(r.types, []);
    });

    test("a value of the converted tier is placed by the continuation in the argument a conversion reaches", () => {
      const tile = action(
        bag(choice(repeated(anonOf("number"), { max: 3 }), anonOf("Seat")), optional(mod("tiers.slowly")))
      );
      const r = run(tile, ["1", "slowly", "yes"]);
      assert.deepEqual(r.atParse, ["anon.number", "anon.number"]);
      assert.deepEqual(r.parseDiags, []);
      assert.deepEqual(r.types, ["DataTypeConverted>number"]);
    });

    test("a value of the exact tier of the other option is turned away, though a conversion reaches the continued one", () => {
      // A string converts to a number, but the string repeat takes its type,
      // so its tier is that repeat alone.
      const tile = action(
        bag(choice(repeated(anonOf("number")), repeated(anonOf("string"))), optional(mod("tiers.slowly")))
      );
      const r = run(tile, ["1", "slowly", '"s"']);
      assert.deepEqual(r.atParse, ["anon.number"]);
      assert.ok(r.parseDiags.length > 0, "the string is turned away");
      assert.deepEqual(r.types, []);
    });
  });

  test("any argument: a value no argument takes and no conversion reaches fills the first, and is a mismatch naming every one", () => {
    const tile = action(choice(anonOf("Seat"), anonOf("Piece")));
    const r = run(tile, ["yes"]);
    assert.deepEqual(r.atParse, ["anon.Seat"]);
    assert.deepEqual(r.placed, ["anon.Seat"]);
    assert.deepEqual(r.types, ["DataTypeMismatch>Seat|Piece"]);
  });

  test("nested choices: the outermost decides the tier, so a value takes an exact argument outside the inner choice", () => {
    // The inner choice alone offers the number the string argument by
    // conversion; the outermost choice holds the number argument.
    const tile = action(choice(bag(optional(choice(anonOf("Seat"), anonOf("string"))), optional(anonOf("number")))));
    const r = run(tile, ["1"]);
    assert.deepEqual(r.atParse, ["anon.number"]);
    assert.deepEqual(r.types, []);
  });

  test("nested choices: the outermost decides the tier, so a value takes a converted argument outside the inner choice", () => {
    // The inner choice alone has neither tier for a string and would give it
    // its first argument; the outermost choice's number argument is reached by
    // a conversion.
    const tile = action(choice(bag(optional(choice(anonOf("Seat"), anonOf("Piece"))), optional(anonOf("number")))));
    const r = run(tile, ['"s"']);
    assert.deepEqual(r.atParse, ["anon.number"]);
    assert.deepEqual(r.types, ["DataTypeConverted>number"]);
  });

  test("a value with no type is in the last tier: it fills the first argument, and type checking adds no diagnostic", () => {
    // The empty group's value is an error node: it has the failed type, which
    // the argument's slot does not judge, so type checking reports nothing
    // beyond the parse diagnostics.
    const tile = action(choice(anonOf("Seat"), anonOf("number")));
    const r = run(tile, ["(", ")"]);
    assert.deepEqual(r.atParse, ["anon.Seat"], "an empty group, no expression, has no type");
    assert.ok(r.parseDiags.length > 0, "the group reports that it holds no expression");
    assert.deepEqual(r.types, []);
  });

  test("the nil literal stays in the argument the parser gives it, with no diagnostic", () => {
    // No argument takes nil and no conversion reaches one from it, so it is
    // in the last tier and fills the first argument.
    const tile = action(choice(anonOf("Seat"), anonOf("number")));
    const r = run(tile, ["nil"]);
    assert.deepEqual(r.atParse, ["anon.Seat"]);
    assert.deepEqual(r.placed, ["anon.Seat"]);
    assert.deepEqual(r.types, []);
  });

  test("a mismatch names the anonymous arguments of the outermost choice, each type once, and no named parameter", () => {
    const tile = action(
      choice(
        bag(
          optional(anonOf("Seat")),
          optional(param("tiers.duration")),
          optional(choice(anonOf("Piece"), seq(anonOf("Seat"))))
        )
      )
    );
    const r = run(tile, ["yes"]);
    assert.deepEqual(r.atParse, ["anon.Seat"]);
    assert.deepEqual(r.types, ["DataTypeMismatch>Seat|Piece"]);
  });

  test("outside every choice a value fills the argument whatever its type, and a mismatch names that argument's type", () => {
    const tile = action(bag(optional(anonOf("Seat")), optional(anonOf("Piece"))));
    const r = run(tile, ["yes"]);
    assert.deepEqual(r.atParse, ["anon.Seat"]);
    assert.deepEqual(r.types, ["DataTypeMismatch>Seat"]);
  });

  test("an anonymous argument of the `any` type in a choice takes a value of every type, with no diagnostic", () => {
    const tile = action(choice(anonOf("number"), anonOf("any")));
    for (const value of ['"s"', "$Spot", "yes"]) {
      const r = run(tile, [value]);
      assert.deepEqual(r.atParse, ["anon.any"], value);
      assert.deepEqual(r.placed, ["anon.any"], value);
      assert.deepEqual(r.types, [], value);
    }
    assert.deepEqual(run(tile, ["1"]).placed, ["anon.number"], "a number takes the number argument, reached first");
  });

  test("an anonymous argument of the `any` type outside every choice takes a value with no diagnostic", () => {
    const r = run(action(bag(optional(anonOf("any")))), ["$Spot"]);
    assert.deepEqual(r.placed, ["anon.any"]);
    assert.deepEqual(r.types, []);
  });

  test("a named parameter of the `any` type takes a value of every type, with no diagnostic and no conversion", () => {
    const tile = action(bag(optional(param("tiers.anything"))));
    for (const value of ["1", '"s"', "$Spot"]) {
      const r = run(tile, ["anything", value]);
      assert.deepEqual(r.parseDiags, [], value);
      assert.deepEqual(r.types, [], value);
    }
  });
});
