/**
 * How a value fits a target (`fitValueToTarget`, `@wendoo/core/brain/compiler`)
 * and the type checking that decides by it.
 *
 * A target is an argument's declared type or an assignment's target type. A
 * value fits it as it is when the value has no type, when its type is the
 * target's, or when the target takes every value (`takesEveryValue`: the `any`
 * type or the unknown type); else by the registered conversion that reaches
 * the target's type; else not at all, a value of the `any` type or of the
 * unknown type included: a host lets such a value into a typed target by
 * registering a conversion from its type. The unknown type has two
 * spellings, `CoreTypeNames.Unknown` and `CoreTypeIds.Unknown`, and
 * `isUnknownType` reads both. Operators do not decide by this function: an
 * operator over a value of the `any` type has no overload.
 *
 * "How a value fits a target" checks each row of the function on core types
 * and a struct, with core's conversions and, for the row of a registered
 * conversion from the `any` type, a conversion registered for that row alone.
 * "Type checking decides by the fit function" parses sides built from this
 * file's tiles and asserts their type diagnostics and whether type inference
 * records a conversion: `$any` a variable of the `any` type, `@any` an inline
 * sensor of the `any` type, `$unkName` and `$unkId` variables of the two
 * unknown spellings, `$number` and `$string` variables, `$Pos` a variable of
 * the struct `FitPos` and `.Pos.x` the accessor of its number field `x`, `1`
 * and `"s"` literals, `!num` an actuator taking an optional bare number and an
 * optional number word `power`, `!numOrStr` and `!strOrNum` actuators taking
 * one bare value of a choice of a number and a string, in the order their
 * names give, and `!numOrAny` one taking a bare value of a choice of a number
 * and an argument of the `any` type (`anon.any`), and `!unk` one taking the
 * optional words `unkNameWord` and `unkIdWord`, parameters of the two unknown
 * spellings. `+`, `not`, `=` are core's
 * operators. "A brain with a value of the any type in a typed target does not
 * build clean" links a whole brain.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { List } from "@wendoo/core";
import {
  type BrainServices,
  type IBrainTileDef,
  type ITileCatalog,
  mkOperatorTileId,
  TilePlacement,
} from "@wendoo/core/brain";
import { __test__appendTile, __test__createBrainServices } from "@wendoo/core/brain/__test__";
import {
  fitValueToTarget,
  isUnknownType,
  parseRule,
  runBrainLinkPipeline,
  TypeDiagCode,
  takesEveryValue,
  type ValueFit,
  whenResultConsumerEligible,
} from "@wendoo/core/brain/compiler";
import { BrainDef } from "@wendoo/core/brain/model";
import {
  BrainTileAccessorDef,
  BrainTileActuatorDef,
  BrainTileLiteralDef,
  BrainTileParameterDef,
  BrainTileSensorDef,
  BrainTileVariableDef,
} from "@wendoo/core/brain/tiles";
import {
  bag,
  CoreOpId,
  CoreParameterId,
  CoreTypeIds,
  CoreTypeNames,
  choice,
  type IConversionRegistry,
  isDeclaredArgSlot,
  mkActionDescriptor,
  mkCallDef,
  NIL_VALUE,
  optional,
  param,
  type TypeId,
  VOID_VALUE,
} from "@wendoo/core/runtime";

/** Registers the struct type `FitPos`, with one number field `x`, in `services` and returns its id. */
function addPosType(services: BrainServices): TypeId {
  return services.runtime.types.addStructType("FitPos", {
    atomId: 29101,
    fields: List.from([{ name: "x", typeId: CoreTypeIds.Number, fieldIndex: 0 }]),
  });
}

/** A conversion from `from` to `to`, registered in `conversions` with a host function that returns nil. */
function registerConversion(conversions: IConversionRegistry, id: number, from: TypeId, to: TypeId): void {
  conversions.register({ id, fromType: from, toType: to, cost: 1, fn: { exec: () => NIL_VALUE } });
}

describe("how a value fits a target", () => {
  let services: BrainServices;
  let pos: TypeId;
  const fit = (value: TypeId | undefined, target: TypeId): ValueFit | undefined =>
    fitValueToTarget(value, target, services.shared.conversions);

  before(() => {
    services = __test__createBrainServices();
    pos = addPosType(services);
  });

  test("a value of the target's type fits as it is", () => {
    assert.deepEqual(fit(CoreTypeIds.Number, CoreTypeIds.Number), { kind: "asIs" });
    assert.deepEqual(fit(pos, pos), { kind: "asIs" });
  });

  test("a target of the any type takes every value as it is", () => {
    for (const value of [CoreTypeIds.Number, CoreTypeIds.String, pos, CoreTypeIds.Nil]) {
      assert.deepEqual(fit(value, CoreTypeIds.Any), { kind: "asIs" }, value);
    }
  });

  test("a target of the unknown type, in either spelling, takes every value as it is", () => {
    for (const target of [CoreTypeNames.Unknown, CoreTypeIds.Unknown]) {
      assert.deepEqual(fit(CoreTypeIds.String, target), { kind: "asIs" }, target);
      assert.deepEqual(fit(pos, target), { kind: "asIs" }, target);
    }
  });

  test("a value of the any type does not fit a typed target that no conversion reaches", () => {
    // Taken as it is, the value could be of any type at run time, and the store or the call
    // that reads it as the target's type would fault.
    assert.equal(fit(CoreTypeIds.Any, CoreTypeIds.Number), undefined);
    assert.equal(fit(CoreTypeIds.Any, pos), undefined);
  });

  test("a value of the unknown type, in either spelling, does not fit a typed target", () => {
    for (const value of [CoreTypeNames.Unknown, CoreTypeIds.Unknown]) {
      assert.equal(fit(value, CoreTypeIds.Number), undefined, value);
      assert.equal(fit(value, pos), undefined, value);
    }
  });

  test("a value with no type fits as it is", () => {
    assert.deepEqual(fit(undefined, CoreTypeIds.Number), { kind: "asIs" });
  });

  test("a value a registered conversion turns into the target's type fits by that conversion", () => {
    const result = fit(CoreTypeIds.String, CoreTypeIds.Number);
    assert.equal(result?.kind, "converted");
    if (result?.kind !== "converted") return;
    assert.equal(result.path.get(0).fromType, CoreTypeIds.String, "the first step converts the value");
    assert.equal(
      result.path.get(result.path.size() - 1).toType,
      CoreTypeIds.Number,
      "the last step reaches the target"
    );
  });

  test("a value of the any type takes a registered conversion that reaches the target", () => {
    // A registered conversion from the `any` type is how a host lets such a value into a typed target.
    const own = __test__createBrainServices();
    registerConversion(own.shared.conversions, 29102, CoreTypeIds.Any, CoreTypeIds.Number);
    const result = fitValueToTarget(CoreTypeIds.Any, CoreTypeIds.Number, own.shared.conversions);
    assert.equal(result?.kind, "converted");
    if (result?.kind === "converted") assert.equal(result.path.get(0).fromType, CoreTypeIds.Any);
  });

  test("a value that neither is the target's type nor converts to it does not fit", () => {
    assert.equal(fit(pos, CoreTypeIds.Number), undefined);
    assert.equal(fit(CoreTypeIds.Number, pos), undefined);
  });

  test("a WHEN-result consumer takes the WHEN results that fit its required type as a target", () => {
    // `whenResultConsumerEligible` reads the fit function: a consumer requiring the `any` type takes every
    // result, and one requiring a number takes no result of the `any` type with no conversion registered.
    const consumer = (required: TypeId, key: string) =>
      new BrainTileActuatorDef(
        key,
        mkActionDescriptor(
          "actuator",
          services.runtime.functions.register(
            key === "fit-needs-any" ? 29120 : 29121,
            key,
            false,
            { exec: () => VOID_VALUE },
            mkCallDef(bag())
          )
        ),
        { consumesWhenResult: required }
      );
    const needsAny = consumer(CoreTypeIds.Any, "fit-needs-any");
    const needsNumber = consumer(CoreTypeIds.Number, "fit-needs-number");
    const conversions = services.shared.conversions;
    assert.ok(whenResultConsumerEligible(needsAny, CoreTypeIds.Number, conversions), "any takes a number");
    assert.ok(whenResultConsumerEligible(needsAny, pos, conversions), "any takes a struct");
    assert.ok(!whenResultConsumerEligible(needsAny, undefined, conversions), "no result is taken by none");
    assert.ok(whenResultConsumerEligible(needsNumber, CoreTypeIds.String, conversions), "a string converts");
    assert.ok(!whenResultConsumerEligible(needsNumber, CoreTypeIds.Any, conversions), "an any result does not fit");
    assert.ok(!whenResultConsumerEligible(needsNumber, pos, conversions), "a struct does not fit");
  });

  test("the unknown type is either of its two spellings", () => {
    assert.ok(isUnknownType(CoreTypeNames.Unknown));
    assert.ok(isUnknownType(CoreTypeIds.Unknown));
    assert.ok(!isUnknownType(CoreTypeIds.Any));
    assert.ok(!isUnknownType(CoreTypeIds.Number));
  });

  test("the targets that take every value are the any type and the unknown type", () => {
    assert.ok(takesEveryValue(CoreTypeIds.Any));
    assert.ok(takesEveryValue(CoreTypeNames.Unknown));
    assert.ok(takesEveryValue(CoreTypeIds.Unknown));
    assert.ok(!takesEveryValue(CoreTypeIds.Number));
    assert.ok(!takesEveryValue(pos));
  });
});

describe("type checking decides by the fit function", () => {
  let services: BrainServices;
  const tiles: Record<string, IBrainTileDef> = {};

  /** Registers this file's tiles (see the file header) in `world` and returns them by side token. */
  function registerTiles(world: BrainServices): Record<string, IBrainTileDef> {
    const catalog = world.edit.tiles;
    const fns = world.runtime.functions;
    const pos = addPosType(world);
    const out: Record<string, IBrainTileDef> = {
      $any: new BrainTileVariableDef("fit.any", "anything", CoreTypeIds.Any, "fit-var-any"),
      $unkName: new BrainTileVariableDef("fit.unkName", "unk name", CoreTypeNames.Unknown, "fit-var-unk-name"),
      $unkId: new BrainTileVariableDef("fit.unkId", "unk id", CoreTypeIds.Unknown, "fit-var-unk-id"),
      $number: new BrainTileVariableDef("fit.number", "count", CoreTypeIds.Number, "fit-var-number"),
      $string: new BrainTileVariableDef("fit.string", "text", CoreTypeIds.String, "fit-var-string"),
      $Pos: new BrainTileVariableDef("fit.pos", "spot", pos, "fit-var-pos"),
      ".Pos.x": new BrainTileAccessorDef(pos, "x", CoreTypeIds.Number),
      "1": new BrainTileLiteralDef(CoreTypeIds.Number, 1, {}, world),
      '"s"': new BrainTileLiteralDef(CoreTypeIds.String, "s", {}, world),
      power: new BrainTileParameterDef("fit.power", CoreTypeIds.Number),
      unkNameWord: new BrainTileParameterDef("fit.unkNameWord", CoreTypeNames.Unknown),
      unkIdWord: new BrainTileParameterDef("fit.unkIdWord", CoreTypeIds.Unknown),
    };
    out["@any"] = new BrainTileSensorDef(
      "fit-any-read",
      mkActionDescriptor(
        "sensor",
        fns.register(29110, "fit-any-read", false, { exec: () => NIL_VALUE }, mkCallDef(bag())),
        CoreTypeIds.Any
      ),
      { placement: TilePlacement.EitherSide | TilePlacement.Inline }
    );
    if (!catalog.has("tile.parameter->anon.any")) {
      catalog.registerTileDef(new BrainTileParameterDef("anon.any", CoreTypeIds.Any, { hidden: true }));
    }
    const bare = (paramId: string) => param(paramId, { anonymous: true });
    const actuator = (fnId: number, key: string, spec: ReturnType<typeof bag>) =>
      new BrainTileActuatorDef(
        key,
        mkActionDescriptor("actuator", fns.register(fnId, key, false, { exec: () => VOID_VALUE }, mkCallDef(spec)))
      );
    out["!num"] = actuator(
      29111,
      "fit-num",
      bag(optional(bare(CoreParameterId.AnonymousNumber)), optional(param("fit.power")))
    );
    out["!numOrStr"] = actuator(
      29112,
      "fit-num-or-str",
      bag(choice(bare(CoreParameterId.AnonymousNumber), bare(CoreParameterId.AnonymousString)))
    );
    out["!strOrNum"] = actuator(
      29113,
      "fit-str-or-num",
      bag(choice(bare(CoreParameterId.AnonymousString), bare(CoreParameterId.AnonymousNumber)))
    );
    out["!numOrAny"] = actuator(
      29114,
      "fit-num-or-any",
      bag(choice(bare(CoreParameterId.AnonymousNumber), bare("anon.any")))
    );
    out["!unk"] = actuator(29116, "fit-unk", bag(optional(param("fit.unkNameWord")), optional(param("fit.unkIdWord"))));
    for (const tile of Object.values(out)) catalog.registerTileDef(tile);
    const op = (id: string) => catalog.get(mkOperatorTileId(id))!;
    out["+"] = op(CoreOpId.Add);
    out.not = op(CoreOpId.Not);
    out["="] = op(CoreOpId.Assign);
    return out;
  }

  before(() => {
    services = __test__createBrainServices();
    Object.assign(tiles, registerTiles(services));
  });

  /**
   * Parses `side` (tokens separated by spaces) on the DO side of a rule with an
   * empty WHEN side, or on the WHEN side when `when` is set, in `world`.
   * Returns the type diagnostics by code name, whether type inference records
   * a conversion on any node, the parse diagnostic count, and for the side's
   * call the parameter tile id of the argument each bare value fills.
   */
  function check(
    side: string,
    opts: { when?: boolean; world?: BrainServices; tileSet?: Record<string, IBrainTileDef> } = {}
  ) {
    const world = opts.world ?? services;
    const byToken = opts.tileSet ?? tiles;
    const list = List.from(
      side.split(" ").map((token) => {
        const tile = byToken[token];
        if (!tile) throw new Error(`no tile for the side token ${token}`);
        return tile;
      })
    );
    const empty = List.empty<IBrainTileDef>();
    const result = parseRule(
      opts.when ? list : empty,
      opts.when ? empty : list,
      List.from<ITileCatalog>([world.edit.tiles]),
      world.shared.conversions,
      world.runtime.types,
      world.app.localizer,
      undefined,
      undefined,
      undefined,
      world.edit.operatorOverloads
    );
    let converted = false;
    result.typeInfo.typeEnv.forEach((info) => {
      if (info.conversion !== undefined) converted = true;
    });
    const fills: string[] = [];
    const root = (opts.when ? result.whenParseResult : result.doParseResult).exprs.get(0);
    if (root !== undefined && (root.kind === "actuator" || root.kind === "sensor")) {
      for (const anon of root.anons.toArray()) {
        const slot = root.tileDef.action.callDef.argSlots.get(anon.slotId);
        if (isDeclaredArgSlot(slot)) fills.push(slot.argSpec.tileId);
      }
    }
    return {
      typeDiags: result.typeInfo.diags.toArray().map((d) => TypeDiagCode[d.code]),
      converted,
      parseDiags: result.parseResult.diags.size(),
      fills,
    };
  }

  /** Asserts that `side` parses and type-checks with no diagnostic and no recorded conversion. */
  function assertCleanUnconverted(side: string): void {
    const result = check(side);
    assert.equal(result.parseDiags, 0, `${side}: no parse diagnostic`);
    assert.deepEqual(result.typeDiags, [], `${side}: no type diagnostic`);
    assert.equal(result.converted, false, `${side}: no conversion recorded`);
  }

  test("an assignment to a target of the any type takes every value with no diagnostic and no conversion", () => {
    for (const side of ["$any = 1", '$any = "s"', "$any = $Pos", "$any = $unkId", "$any = @any"]) {
      assertCleanUnconverted(side);
    }
  });

  /** Asserts that `side` parses clean and type checking reports one `DataTypeMismatch` and records no conversion. */
  function assertOneMismatch(side: string): void {
    const result = check(side);
    assert.equal(result.parseDiags, 0, `${side}: no parse diagnostic`);
    assert.deepEqual(result.typeDiags, ["DataTypeMismatch"], `${side}: one mismatch`);
    assert.equal(result.converted, false, `${side}: no conversion recorded`);
  }

  test("a value of the any type in a typed argument, bare or after a parameter word, is a mismatch", () => {
    for (const side of ["!num $any", "!num @any", "!num power $any", "!num power @any"]) {
      assertOneMismatch(side);
    }
  });

  test("a value of the any type assigned to a typed target is a mismatch", () => {
    for (const side of ["$number = $any", "$string = @any", "$Pos = $any", "$Pos .Pos.x = @any"]) {
      assertOneMismatch(side);
    }
  });

  test("a value of the any type takes a registered conversion from the any type to its target", () => {
    const world = __test__createBrainServices();
    const own = registerTiles(world);
    registerConversion(world.shared.conversions, 29115, CoreTypeIds.Any, CoreTypeIds.Number);
    for (const side of ["!num $any", "!num power @any", "$number = $any"]) {
      const result = check(side, { world, tileSet: own });
      assert.deepEqual(result.typeDiags, ["DataTypeConverted"], side);
      assert.ok(result.converted, `${side}: the conversion is recorded`);
    }
  });

  test("an operator over an operand of the any type has no overload", () => {
    // Operators do not decide by the fit function: no overload takes the `any` type.
    assert.deepEqual(check("$any + 1", { when: true }).typeDiags, ["NoOverloadForBinaryOp"]);
    assert.deepEqual(check("1 + @any", { when: true }).typeDiags, ["NoOverloadForBinaryOp"]);
    assert.deepEqual(check("not $any", { when: true }).typeDiags, ["NoOverloadForUnaryOp"]);
  });

  test("a bare value of the any type takes the first argument of a choice that holds no argument of the any type", () => {
    // No argument of the choice accepts the `any` type and no conversion reaches one, so the value is in the third
    // tier ("Typed Bare Values" of `docs/devs/call-spec-matching.md`): the first argument the grammar reaches.
    // The slot then judges it as any typed slot does.
    assert.deepEqual(check("!numOrStr $any").fills, ["tile.parameter->anon.number"]);
    assert.deepEqual(check("!strOrNum $any").fills, ["tile.parameter->anon.string"]);
    assertOneMismatch("!numOrStr $any");
    assertOneMismatch("!strOrNum $any");
  });

  test("a bare value of the any type takes the argument of the any type of a choice that holds one", () => {
    // The argument of the `any` type lies in every value's exact tier, a value of the `any` type included.
    assert.deepEqual(check("!numOrAny $any").fills, ["tile.parameter->anon.any"]);
    assertCleanUnconverted("!numOrAny $any");
  });

  test("a variable of either unknown spelling as an assignment target takes every value", () => {
    for (const unknown of ["$unkName", "$unkId"]) {
      assertCleanUnconverted(`${unknown} = $Pos`);
      assertCleanUnconverted(`${unknown} = 1`);
    }
  });

  test("a variable of either unknown spelling is a mismatch as a typed assigned value and as a typed argument value", () => {
    // Both spellings read alike (`isUnknownType`): the type-name spelling assigned to a number variable is
    // judged as the type-id spelling is.
    for (const unknown of ["$unkName", "$unkId"]) {
      assertOneMismatch(`$number = ${unknown}`);
      assertOneMismatch(`!num ${unknown}`);
      assertOneMismatch(`!num power ${unknown}`);
    }
  });

  test("a parameter of either unknown spelling takes every value as it is", () => {
    for (const word of ["unkNameWord", "unkIdWord"]) {
      assertCleanUnconverted(`!unk ${word} $Pos`);
      assertCleanUnconverted(`!unk ${word} "s"`);
      assertCleanUnconverted(`!unk ${word} $any`);
    }
  });

  test("an operator over a variable of either unknown spelling has no overload", () => {
    for (const unknown of ["$unkName", "$unkId"]) {
      assert.deepEqual(check(`${unknown} + 1`, { when: true }).typeDiags, ["NoOverloadForBinaryOp"], unknown);
    }
  });

  test("an accessor does not judge an object of either unknown spelling", () => {
    for (const unknown of ["$unkName", "$unkId"]) {
      assertCleanUnconverted(`${unknown} .Pos.x = 1`);
    }
  });
});

describe("a brain with a value of the any type in a typed target does not build clean", () => {
  test("$Pos = $any reports a mismatch in the build", () => {
    // A number held in `$any` and stored in `$Pos` would fault the next field read of `$Pos` in the VM; the
    // build reports the mismatch and drops the expression instead. `$any = $Pos`, the other direction, builds
    // with no diagnostic.
    const world = __test__createBrainServices();
    const pos = addPosType(world);
    const anyVar = new BrainTileVariableDef("fit-brain.any", "anything", CoreTypeIds.Any, "fit-brain-any");
    const posVar = new BrainTileVariableDef("fit-brain.pos", "spot", pos, "fit-brain-pos");
    const assign = world.edit.tiles.get(mkOperatorTileId(CoreOpId.Assign))!;
    const buildCodes = (doTiles: IBrainTileDef[]): number[] => {
      const brain = BrainDef.emptyBrainDef(world, "fit-brain");
      const rule = brain.pages().get(0).children().get(0)!;
      for (const tile of doTiles) __test__appendTile(rule.do(), tile);
      const result = runBrainLinkPipeline(
        brain,
        {
          catalogs: List.from<ITileCatalog>([world.edit.tiles]),
          actionResolver: world.runtime.actions,
          typeRegistry: world.runtime.types,
        },
        world.shared.conversions
      );
      return result.diagnostics.toArray().map((d) => d.code as number);
    };
    assert.deepEqual(buildCodes([posVar, assign, anyVar]), [TypeDiagCode.DataTypeMismatch], "$Pos = $any");
    assert.deepEqual(buildCodes([anyVar, assign, posVar]), [], "$any = $Pos");
  });
});
