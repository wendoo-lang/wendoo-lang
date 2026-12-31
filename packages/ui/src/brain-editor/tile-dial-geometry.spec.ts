/**
 * Pins the tile dial's geometry as relations that hold at every size: what
 * stands clear of what, where a turn may come to rest, and that the track and
 * the list agree. The size rule itself is `docs/specs/dial-picker.md`
 * ("Sizes"); the measurements it starts from are tuned by eye and not pinned.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  angleAt,
  clampTurn,
  type DialLayout,
  type DialList,
  dialLayout,
  dialList,
  firstWholeTile,
  flickedTurn,
  kLeastRoomAboveDial,
  kMostFlickTiles,
  kRoomAboveDial,
  partsInView,
  pointAt,
  settledTurn,
  tilePlace,
  trackAngle,
  trackPosition,
  turnShowing,
  turnToPart,
} from "./tile-dial-geometry";

const kWidths = [320, 360, 390, 430, 431, 500, 600, 700, 800, 899, 900, 920, 1000, 1280, 1920];
const kHeights = [160, 352, 367, 400, 548, 600, 760, 1100];
const kSizes = kWidths.flatMap((width) =>
  kHeights.flatMap((height) =>
    [false, true].map((isLow) => ({ width, height, isLow, layout: dialLayout(width, height, isLow) }))
  )
);

/** The rules areas of phones held sideways, without and with a host's bar under the rules. */
const kSideways = [
  [844, 390],
  [844, 346],
  [932, 430],
  [932, 386],
  [667, 375],
  [667, 331],
] as const;

/** Suggestions and five groups, one of them a single tile, which overflow every view. */
const kParts = [6, 14, 1, 10, 3, 5];

const kDegree = Math.PI / 180;

function near(actual: number, expected: number, message?: string): void {
  assert.ok(Math.abs(actual - expected) < 1e-6, message ?? `${actual} is not ${expected}`);
}

/** The four corners of tile `index` as it stands at `turn`. */
function corners(layout: DialLayout, list: DialList, turn: number, index: number): [number, number][] {
  const { x, y, lean } = tilePlace(layout, list, turn, index);
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([across, down]) => {
    const right = (across * layout.tileWidth) / 2;
    const below = (down * layout.tileHeight) / 2;
    return [x + right * Math.cos(lean) - below * Math.sin(lean), y + right * Math.sin(lean) + below * Math.cos(lean)];
  });
}

/** Whether a line along a side of `one` or `other` keeps the two rectangles apart. */
function standApart(one: [number, number][], other: [number, number][]): boolean {
  const reach = (rectangle: [number, number][], [x, y]: [number, number]) => {
    const along = rectangle.map(([left, top]) => left * x + top * y);
    return [Math.min(...along), Math.max(...along)];
  };
  return [one, other].some((rectangle) =>
    [0, 1].some((side) => {
      const axis: [number, number] = [
        rectangle[side + 1][0] - rectangle[side][0],
        rectangle[side + 1][1] - rectangle[side][1],
      ];
      const [from, to] = reach(one, axis);
      const [otherFrom, otherTo] = reach(other, axis);
      return to < otherFrom || otherTo < from;
    })
  );
}

function wholeTiles(layout: DialLayout, list: DialList, turn: number): number[] {
  return list.positions.flatMap((_, index) => (tilePlace(layout, list, turn, index).opacity === 1 ? [index] : []));
}

describe("the size of the dial", () => {
  test("no two tiles overlap, and every whole tile stands inside the rules area", () => {
    for (const { width, height, layout } of kSizes) {
      const list = dialList(layout, [30]);
      const whole = wholeTiles(layout, list, 0);
      assert.equal(whole.length, layout.tilesInView);
      for (const index of whole) {
        const tile = corners(layout, list, 0, index);
        if (whole.includes(index + 1)) {
          assert.ok(standApart(tile, corners(layout, list, 0, index + 1)), `tile ${index} at ${width}x${height}`);
        }
        assert.ok(tile.every(([x, y]) => x >= 0 && x <= width && y >= 0 && y <= layout.height));
      }
    }
  });

  test("a whole tile leans at most 12 degrees on a phone and in a low editor, and 21 anywhere", () => {
    for (const { width, isLow, layout } of kSizes) {
      const limit = (width <= 430 || isLow ? 12 : 21) * kDegree;
      const list = dialList(layout, kParts);
      for (const stop of list.stops) {
        for (const index of wholeTiles(layout, list, stop)) {
          assert.ok(Math.abs(tilePlace(layout, list, stop, index).lean) <= limit + 1e-6);
        }
      }
    }
  });

  test("a phone shows six tiles and a wide area ten", () => {
    for (const width of [360, 390, 430]) assert.equal(dialLayout(width, 760).tilesInView, 6);
    for (const width of [900, 1280, 1920]) assert.equal(dialLayout(width, 760).tilesInView, 10);
  });

  test("two rules and the bar stay clear above the dial in an area 548 px high", () => {
    for (const width of kWidths) assert.ok(dialLayout(width, 548).height <= 548 - kRoomAboveDial);
  });

  test("one rule and the bar stay clear above the dial from an area 352 px high on, which a phone held sideways has", () => {
    for (const width of kWidths) {
      for (const height of [352, 367, 382, 422]) {
        assert.ok(dialLayout(width, height).height <= height - kLeastRoomAboveDial, `${width}x${height}`);
      }
    }
  });

  test("a pixel of width or height never makes a tile jump in size", () => {
    for (const { width, height, isLow, layout } of kSizes) {
      const { tileWidth } = layout;
      assert.ok(Math.abs(dialLayout(width + 1, height, isLow).tileWidth - tileWidth) < 0.6);
      assert.ok(Math.abs(dialLayout(width, height + 1, isLow).tileWidth - tileWidth) < 0.8);
    }
  });

  test("a low editor has the same dial on a phone held upright", () => {
    for (const width of [320, 390, 430]) {
      for (const height of kHeights) assert.deepEqual(dialLayout(width, height, true), dialLayout(width, height));
    }
  });

  test("the flatter arc of a low editor takes no more height, and has no smaller tiles and no fewer", () => {
    for (const [width, height] of kSideways) {
      const steep = dialLayout(width, height);
      const flat = dialLayout(width, height, true);
      assert.ok(flat.height <= steep.height, `${width}x${height}`);
      assert.ok(flat.tileWidth >= steep.tileWidth);
      assert.equal(flat.tilesInView, steep.tilesInView);
    }
  });
});

describe("turning", () => {
  for (const width of [320, 390, 700, 920]) {
    const layout = dialLayout(width, 760);
    const list = dialList(layout, kParts);
    const lastStop = list.stops[list.stops.length - 1];

    test(`a turn holds at both ends, and the last tile is whole at the last stop (${width} px)`, () => {
      assert.equal(clampTurn(list, -3), 0);
      assert.equal(clampTurn(list, list.length + 3), lastStop);
      assert.ok(wholeTiles(layout, list, lastStop).includes(list.positions.length - 1));
    });

    test(`the dial settles with a whole tile at its start (${width} px)`, () => {
      for (const turn of [0, 0.4, 2.6, 5.9, 11.5, 19.7, list.length]) {
        const settled = settledTurn(list, turn);
        assert.equal(list.positions[firstWholeTile(list, settled) ?? -1], settled);
      }
    });

    test(`a flick settles in the way it went, a limited number of tiles on (${width} px)`, () => {
      for (const turn of [3.2, 8, 12.9]) {
        const on = flickedTurn(list, turn, 100);
        const back = flickedTurn(list, turn, -100);
        assert.ok(on > turn && on - turn <= kMostFlickTiles);
        assert.ok(back < turn && turn - back <= kMostFlickTiles);
        assert.ok(list.stops.includes(on) && list.stops.includes(back));
      }
    });

    test(`a tile asked for is brought into view, and one in view moves nothing (${width} px)`, () => {
      for (const from of [0, list.stops[7], lastStop]) {
        for (const index of [0, 5, 6, 19, 20, 21, 38]) {
          const turn = turnShowing(list, from, index);
          assert.ok(list.stops.includes(turn));
          assert.ok(wholeTiles(layout, list, turn).includes(index));
          if (wholeTiles(layout, list, from).includes(index)) assert.equal(turn, from);
        }
      }
    });

    test(`a part asked for shows its first tile, at the start where the list goes on far enough (${width} px)`, () => {
      list.parts.forEach(({ firstIndex, from }, part) => {
        const turn = turnToPart(list, part);
        assert.ok(wholeTiles(layout, list, turn).includes(firstIndex));
        assert.ok(partsInView(list, turn).includes(part));
        if (from <= lastStop) assert.equal(firstWholeTile(list, turn), firstIndex);
      });
    });

    test(`the track and the list agree both ways (${width} px)`, () => {
      for (const position of [-0.5, 0, 6.28, 20, list.length + 0.5]) {
        near(trackPosition(layout, list, trackAngle(layout, list, position)), position);
      }
      near(trackAngle(layout, list, -0.5), -layout.trackReach);
      near(trackAngle(layout, list, list.length + 0.5), layout.trackReach);
    });
  }

  test("a point on the arc is read back as its angle", () => {
    const layout = dialLayout(920, 760);
    for (const angle of [-0.3, 0, 0.2]) {
      const [x, y] = pointAt(layout, angle, layout.radius);
      near(angleAt(layout, x, y), angle);
    }
  });
});

describe("a list that fits whole", () => {
  const layout = dialLayout(920, 760);
  const list = dialList(layout, [3, 2]);

  test("stands centered, shows every part, and does not turn", () => {
    assert.ok(list.fits);
    assert.deepEqual(list.stops, [0]);
    near(tilePlace(layout, list, 0, 0).lean, -tilePlace(layout, list, 0, 4).lean);
    assert.deepEqual(wholeTiles(layout, list, 0), [0, 1, 2, 3, 4]);
    assert.deepEqual(partsInView(list, 0), [0, 1]);
  });

  test("an empty list has no first tile and one place to stand", () => {
    const empty = dialList(layout, []);
    assert.equal(firstWholeTile(empty, 0), undefined);
    assert.deepEqual(empty.stops, [0]);
    assert.deepEqual(partsInView(empty, 0), []);
  });
});
