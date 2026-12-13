/**
 * The tile picker after a value its tier turned away: where the open-end
 * parse of the tiles before the position ends in a surplus holding a bare
 * value an anonymous argument's tier turned away (`ErrorExpr.turnedAway`,
 * "Open-End Parsing" of `docs/devs/call-spec-matching.md`), `suggestTiles`
 * reads that value as an open value waiting for a reader. Where the position
 * ends the whole held value, it offers the accessors of the value's type and
 * the infix operators it offers over that type, each when a value of the type
 * it gives (for an accessor, or of a type a further accessor gives), starting
 * where the held value starts, is taken by an open call into an argument that
 * takes it; the closing parenthesis of a group that holds exactly the value,
 * where a reader reads the closed group; and the argument tiles of a call that
 * is the value, as `suggestArgumentsBeforeReader` gives them. Nothing else; nothing at all
 * where the position ends inside the held value, where no reader exists, or
 * where the tiles hold a problem the typing rule shows.
 *
 * A struct is offered where a value starts because such a reader exists, by
 * the same trial at the same start, so after every struct offered for a
 * reader and turned away, that reader is offered.
 *
 * The sides are on the usage corpus (`__test__usageCorpus`), with the probe
 * sensors `test` and `bare` (`probeModule`): `place` takes a
 * `Glyph`, `Piece` or `Plan` in one choice and a number; `score` a number and
 * a `Seat`; `nearest` is a sensor of `Piece` taking a `Glyph`, `Piece` or
 * `Plan`. `Piece` has the fields `at` (an `Offset`), `size` (a number) and
 * `owner` (a `Seat`); `Seat` has `rank` (a number) and `tag` (a string).
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { coreModule, createHostSensor, createWendooEnvironment, List, type WendooModule } from "@wendoo/core";
import {
  type BrainServices,
  CoreControlFlowId,
  type IBrainActionTileDef,
  type IBrainTileDef,
  mkControlFlowTileId,
  mkOperatorTileId,
  RuleSide,
  TilePlacement,
} from "@wendoo/core/brain";
import { parseBrainTiles, parseBrainTilesOpenEnd } from "@wendoo/core/brain/compiler";
import { __test__usageCorpus as corpus, __test__grammar as grammar } from "@wendoo/core/brain/compiler/__test__";
import { buildInsertionContext, suggestTiles } from "@wendoo/core/brain/language-service";
import { BrainTileSensorDef } from "@wendoo/core/brain/tiles";
import {
  bag,
  CoreOpId,
  CoreTypeIds,
  choice,
  FALSE_VALUE,
  mkActionDescriptor,
  mkCallDef,
  mkNumberValue,
  mod,
  optional,
  param,
  TARGET_ACTION_ID_BASE,
  TARGET_FUNC_ID_BASE,
  VOID_VALUE,
} from "@wendoo/core/runtime";

const kAccessor = (struct: string, field: string) => `tile.accessor->struct:<${struct}>->${field}`;

/**
 * Two inline sensors registered as the usage corpus registers its own:
 * `probe.test`, a boolean taking a number or an `Offset` in one choice, and
 * `probe.bare`, a number taking the modifier `probe.raw`.
 */
function probeModule(): WendooModule {
  return {
    id: "turned-away-probe",
    install(api) {
      const anonOf = (type: string) => param(`anon.${type}`, { anonymous: true });
      api.registerModifiers([{ id: "probe.raw", label: "raw" }]);
      api.registerHostSensor(
        createHostSensor({
          key: "probe.test",
          actionId: TARGET_ACTION_ID_BASE + 900,
          fnId: TARGET_FUNC_ID_BASE + 900,
          callDef: mkCallDef(bag(optional(choice(anonOf("number"), anonOf("Offset"))))),
          fn: { exec: () => FALSE_VALUE },
          outputType: CoreTypeIds.Boolean,
          inline: true,
        })
      );
      api.registerHostSensor(
        createHostSensor({
          key: "probe.bare",
          actionId: TARGET_ACTION_ID_BASE + 901,
          fnId: TARGET_FUNC_ID_BASE + 901,
          callDef: mkCallDef(bag(optional(mod("probe.raw")))),
          fn: { exec: () => mkNumberValue(0) },
          outputType: CoreTypeIds.Number,
          inline: true,
        })
      );
    },
  };
}
const kCloseParen = mkControlFlowTileId(CoreControlFlowId.CloseParen);

describe("the tile picker after a value its tier turned away", () => {
  let services: BrainServices;
  let tile: (name: string) => IBrainTileDef;
  let placeSensor: IBrainActionTileDef;
  let inner: IBrainActionTileDef;
  let outer: IBrainActionTileDef;
  let holder: IBrainActionTileDef;
  let reader: IBrainActionTileDef;

  before(() => {
    services = createWendooEnvironment({ modules: [coreModule(), corpus.module(), probeModule()] }).brainServices;
    const catalog = services.edit.tiles;
    const harness = grammar.createHarness(services, { firstFnId: 54000 });
    const anon = (type: string) => param(`anon.${type}`, { anonymous: true });
    const place = catalog.get("tile.actuator->corpus.place") as IBrainActionTileDef;
    placeSensor = harness.mkSensor(place.action.callDef.callSpec, true);
    // `outer` holds a number, a `Seat` and a `Glyph`; `inner`, a call of a
    // `Glyph`, holds a number, a `Seat` and a `Plan`; each tells its values apart by type.
    outer = harness.mkSensor(
      choice(bag(optional(anon("number")), optional(anon("Seat")), optional(anon("Glyph")))),
      true
    );
    const innerSpec = choice(bag(optional(anon("number")), optional(anon("Seat")), optional(anon("Plan"))));
    const innerFn = services.runtime.functions.register(
      54900,
      "turned-away-inner",
      false,
      { exec: () => VOID_VALUE },
      mkCallDef(innerSpec)
    );
    inner = new BrainTileSensorDef(
      "turned-away-inner",
      mkActionDescriptor("sensor", innerFn, corpus.typeIdOf("Glyph")),
      { placement: TilePlacement.EitherSide | TilePlacement.Inline }
    );
    // A call that holds a number and a `Seat`, told apart by type.
    holder = harness.mkSensor(choice(bag(optional(anon("number")), optional(anon("Seat")))), true);
    // A call whose `speed` word takes a number and that holds a `Seat` or a `Glyph` in one choice.
    reader = harness.mkSensor(
      bag(optional(param("corpus.speed")), optional(choice(anon("Seat"), anon("Glyph")))),
      true
    );
    tile = (name) => {
      if (name === "(") return catalog.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
      if (name === ")") return catalog.get(kCloseParen)!;
      if (name === "place-sensor") return placeSensor;
      if (name === "inner") return inner;
      if (name === "outer") return outer;
      if (name === "holder") return holder;
      if (name === "reader") return reader;
      if (name === "speed") return catalog.get("tile.parameter->corpus.speed")!;
      if (name === "1") return corpus.valueTile(catalog, "number", "literal");
      if (name.startsWith("$")) return corpus.valueTile(catalog, name.slice(1), "variable");
      if (name.startsWith(".")) {
        const [, struct, field] = name.split(".");
        return catalog.get(kAccessor(struct, field))!;
      }
      if (name === "-") return catalog.get(mkOperatorTileId(CoreOpId.Negate))!;
      if (name === "test" || name === "bare") return catalog.get(`tile.sensor->probe.${name}`)!;
      const found = catalog.get(`tile.actuator->corpus.${name}`) ?? catalog.get(`tile.sensor->corpus.${name}`);
      assert.ok(found, name);
      return found;
    };
  });

  /** The tile ids the picker offers after `names` on `side`, sorted. */
  const offers = (names: string[], side: RuleSide = RuleSide.Do): string[] => {
    const context = buildInsertionContext({ side, existingTiles: List.from(names.map(tile)) });
    const offer = suggestTiles(context, List.from([services.edit.tiles]), services);
    return [...offer.exact.toArray(), ...offer.withConversion.toArray()].map((s) => s.tileDef.tileId).sort();
  };

  /** Whether the default parse of `names` shows no problem. */
  const parsesClean = (names: string[]): boolean =>
    parseBrainTiles(
      List.from(names.map(tile)),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    ).diags.size() === 0;

  /** Whether the open-end parse of `names` ends in a surplus holding a value its tier turned away. */
  const holdsTurnedAwayValue = (names: string[]): boolean => {
    const exprs = parseBrainTilesOpenEnd(
      List.from(names.map(tile)),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    ).exprs;
    const surplus = exprs.size() > 1 ? exprs.get(1) : undefined;
    return surplus?.kind === "errorExpr" && surplus.turnedAway === true;
  };

  const pieceReaders = [kAccessor("Piece", "at"), kAccessor("Piece", "owner"), kAccessor("Piece", "size")];

  test("a struct offered for its accessor and turned away is followed by its accessors", () => {
    assert.ok(offers(["place", "$Glyph"]).includes(corpus.variableTileId("Piece")));
    // `size` is the number `place` takes; `at` an Offset whose fields are
    // numbers; `owner` a Seat, whose `rank` is a number.
    assert.deepEqual(offers(["place", "$Glyph", "$Piece"]), pieceReaders);
    assert.equal(parsesClean(["place", "$Glyph", "$Piece", ".Piece.size"]), true);
  });

  test("a value two readers deep: the accessor's struct is turned away and its own reader is offered", () => {
    // `score $Seat $Piece` holds `$Piece` in its number argument; `owner`
    // makes a `Seat`, which the filled `Seat` argument turns away.
    assert.ok(offers(["score", "$Seat", "$Piece"]).includes(kAccessor("Piece", "owner")));
    assert.ok(offers(["score", "$Seat", "$Piece", ".Piece.owner"]).includes(kAccessor("Seat", "rank")));
    assert.equal(parsesClean(["score", "$Seat", "$Piece", ".Piece.owner", ".Seat.rank"]), true);
  });

  test("on a WHEN side in a group, the value the group's call turns away is followed by its accessors", () => {
    const side = ["(", "place-sensor", "$Glyph"];
    assert.ok(offers(side, RuleSide.When).includes(corpus.variableTileId("Piece")));
    assert.deepEqual(offers([...side, "$Piece"], RuleSide.When), pieceReaders);
  });

  test("a value in a group of its own is followed by its accessors and the closing parenthesis", () => {
    assert.deepEqual(offers(["place", "$Glyph", "(", "$Piece"]), [kCloseParen, ...pieceReaders].sort());
    assert.deepEqual(offers(["place", "$Glyph", "(", "$Piece", ")"]), pieceReaders);
  });

  test("a value that is a call is followed by the accessors of its result", () => {
    // `suggestArgumentsBeforeReader` asks `nearest`'s words by their trials;
    // each trial holds the surplus the turned-away `Piece` makes, so no
    // word is offered.
    assert.deepEqual(offers(["place", "$Glyph", "nearest"]), pieceReaders);
  });

  test("nothing is offered after a turned-away value no reader mends, or with a closed value rejected before it", () => {
    // A second number: `place`'s number argument is filled and no operator
    // reads a number to a type another argument takes.
    assert.deepEqual(offers(["place", "1", "1"]), []);
    // `$Phase` stands closed in the struct argument, which does not take it.
    assert.deepEqual(offers(["place", "$Phase", "$Plan"]), []);
  });

  // Where the append position ends inside the held value, not after the whole
  // of it, no reader reads the held value there and nothing is offered.
  test("nothing is offered where the held value ends in a prefix operator's operand", () => {
    // The held value is `- $number`; `score`'s only free argument, a `Seat`,
    // takes no value an operator over numbers gives.
    assert.equal(holdsTurnedAwayValue(["score", "$number", "-", "$number"]), true);
    assert.deepEqual(offers(["score", "$number", "-", "$number"]), []);
  });

  test("nothing is offered where the held value is a call that ends in a call standing in its argument", () => {
    assert.equal(holdsTurnedAwayValue(["place", "$number", "test", "bare"]), true);
    assert.deepEqual(offers(["place", "$number", "test", "bare"]), []);
  });

  test("nothing is offered where the held value is a call whose argument misses its operand", () => {
    assert.equal(holdsTurnedAwayValue(["place", "$string", "test", "-"]), true);
    assert.deepEqual(offers(["place", "$string", "test", "-"]), []);
  });

  test("nothing is offered after a turned-away struct where the tiles before it hold another problem", () => {
    // The empty group stands in `place`'s struct argument and holds an error
    // node; `$Glyph` is turned away and `width` would make the number `place`
    // takes, but the trial of a number there shows the error node.
    const side = ["place", "(", ")", "$Glyph"];
    assert.equal(holdsTurnedAwayValue(side), true);
    assert.deepEqual(offers(side), []);
    // With a struct in that argument instead, `width` is offered.
    assert.deepEqual(offers(["place", "$Piece", "$Glyph"]), [kAccessor("Glyph", "width")]);
  });

  test("nothing is offered after a value that a later tile closed", () => {
    assert.deepEqual(offers(["place", "$Glyph", "$Piece", "1"]), []);
  });

  test("nested: the call around the inner call takes the reader of the value both turn away", () => {
    // `place nearest $Glyph`: `nearest` took `$Glyph`; `$Piece` goes to no
    // call, and `size` makes the number `place` takes.
    assert.ok(offers(["place", "nearest", "$Glyph"]).includes(corpus.variableTileId("Piece")));
    assert.deepEqual(offers(["place", "nearest", "$Glyph", "$Piece"]), pieceReaders);
    assert.equal(parsesClean(["place", "nearest", "$Glyph", "$Piece", ".Piece.size"]), true);
  });

  test("the inner call turns a struct away and the call around it takes its reader's value", () => {
    // `outer` holds `$Seat` and `inner` (a Glyph); `inner` holds `1` and
    // `$Seat`. A second `Seat` lies in the tier of the filled `Seat`
    // argument of each, and `rank`'s number in that of `inner`'s filled
    // number argument: `inner` turns both away, and `outer`, whose number
    // argument is free, turns the `Seat` away and takes the number.
    const side = ["(", "outer", "$Seat", "inner", "1", "$Seat"];
    assert.ok(offers(side, RuleSide.When).includes(corpus.variableTileId("Seat")));
    assert.equal(holdsTurnedAwayValue([...side, "$Seat"]), true);
    assert.ok(offers([...side, "$Seat"], RuleSide.When).includes(kAccessor("Seat", "rank")));
    assert.equal(holdsTurnedAwayValue([...side, "$Seat", ".Seat.rank"]), false);
    assert.ok(offers([...side, "$Seat", ".Seat.rank"], RuleSide.When).includes(kCloseParen));
  });

  test("a value standing in an argument of one call is offered the accessor whose value the call around it takes", () => {
    // `holder` holds `$Seat`; `$Piece` stands in its number argument, which
    // does not take it. `owner` makes a `Seat`, which `holder`'s filled
    // `Seat` argument turns away and `reader`, around it, takes.
    const side = ["(", "reader", "speed", "holder", "$Seat", "$Piece"];
    assert.equal(holdsTurnedAwayValue(side), false);
    assert.ok(offers(side, RuleSide.When).includes(kAccessor("Piece", "owner")));
    assert.ok(offers([...side, ".Piece.owner"], RuleSide.When).includes(kCloseParen));
  });
});
