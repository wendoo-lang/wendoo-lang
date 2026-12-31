/**
 * The tile dial's geometry: pure functions from the room there is, and from how
 * many tiles each part of the list holds, to where everything stands. The size
 * rule is stated in `docs/specs/dial-picker.md` ("Sizes").
 *
 * Two measures run through it. A POSITION is a place along the list, in tiles,
 * with the first tile at 0 and a little room between two parts. A TURN is the
 * position standing at the start of the view. Angles are in radians, 0 at the
 * top of the arc and growing to the right; lengths are in CSS pixels, from the
 * dial's top left corner.
 */

const kDegree = Math.PI / 180;

/** The row of group names below the arc. */
export const kDialNameRowHeight = 46;

/** What a short rules area keeps above the dial: the picker's bar, and two rules. */
export const kRoomAboveDial = 52 + 2 * 138;

/** What a low rules area keeps above the dial: the picker's bar, and one rule with the room it is shown with. */
export const kLeastRoomAboveDial = 52 + 142;

const kSmallestTileWidth = 50;
const kLargestTileWidth = 86;
/** How much taller than wide a tile is. */
const kTileExtraHeight = 12;
/** The room between two tiles at their closest corners, and the most that opens up where the width allows. */
const kTileGap = 3;
const kWidestTileGap = 7;
/** The band past the tiles, on either side of them. */
const kBandPadding = 9;
/** From the band's inner edge to the middle of the track. */
const kTrackInset = 9;
/** What stays clear beside the edge tiles, for the ring one may wear. */
const kSideMargin = 4;
const kTopMargin = 2;
/** The most the edge tile leans in a low editor. */
const kLowEditorLean = 12 * kDegree;
/** The least an arc made flatter for a low rules area has its edge tile lean. */
const kFlattestLean = 4 * kDegree;
/** The room between two parts of the list, in tiles. */
const kPartGap = 0.28;
/** The share of the tiles' arc the track covers. */
const kTrackShare = 0.94;
/** How far past the view a tile has faded out altogether, in tiles. */
const kFadeLength = 0.8;
/** How far past the view a tile's part still counts as in view, in tiles. */
const kInViewSlack = 0.4;
/** The farthest a flick carries the dial on, in tiles. */
export const kMostFlickTiles = 2.5;
/** How long a flick's speed is carried on for, in milliseconds. */
const kFlickCarry = 190;
/** Absorbs rounding where two positions are compared. */
const kEpsilon = 1e-6;

/** Where the dial stands and how large its tiles are, for one size of rules area. */
export interface DialLayout {
  readonly tileWidth: number;
  readonly tileHeight: number;
  /** How many whole tiles of one part are in view at once. */
  readonly tilesInView: number;
  /** How far the view reaches from its first whole tile to its last, in tiles. */
  readonly viewLength: number;
  /** The circle the middles of the tiles stand on. */
  readonly radius: number;
  readonly centerX: number;
  readonly centerY: number;
  /** The angle from one tile to the next. */
  readonly pitch: number;
  /** The most a whole tile in view leans. */
  readonly maxLean: number;
  /** The radii of the band of tiles. */
  readonly bandOuterRadius: number;
  readonly bandInnerRadius: number;
  readonly trackRadius: number;
  /** Half the angle the track covers. */
  readonly trackReach: number;
  /** The dial's height, the row of group names included. */
  readonly height: number;
}

/**
 * The dial for a rules area `areaWidth` wide and `areaHeight` high: the largest
 * tile, within its limits, that lets the tiles wanted at this width stand side
 * by side and leaves {@link kRoomAboveDial} above the dial. Where even the
 * smallest tile does not leave {@link kLeastRoomAboveDial}, the arc is flatter.
 * In an editor that `isLow` the edge tile leans no more than on a phone, and the
 * tiles are larger by the height that frees.
 */
export function dialLayout(areaWidth: number, areaHeight: number, isLow = false): DialLayout {
  // From a phone's width to a desktop's, both the tiles wanted and their lean grow.
  const wide = Math.min(1, Math.max(0, (areaWidth - 430) / (900 - 430)));
  const wanted = 6 + 4 * wide;
  const fullLean = (12 + 9 * wide) * kDegree;
  // A phone has no width to spare; a desktop's view keeps its last tile whole where two parts meet in it.
  const partRoom = kPartGap * wide;

  const layoutFor = (tileWidth: number, maxLean: number): DialLayout & { readonly holdsWanted: boolean } => {
    const widestPitch = (2 * maxLean) / (wanted - 1 + partRoom);
    const tileHeight = tileWidth + kTileExtraHeight;
    // A tile stands square to the arc, so its inner corners are the closest to its neighbors'.
    const radiusHolding = (gap: number) => (tileWidth + gap) / (2 * Math.tan(widestPitch / 2)) + tileHeight / 2;
    const edgeReach = (tileWidth * Math.cos(maxLean) + tileHeight * Math.sin(maxLean)) / 2;
    const radiusOfArea = (areaWidth / 2 - kSideMargin - edgeReach) / Math.sin(maxLean);
    const radius = Math.min(radiusOfArea, radiusHolding(kWidestTileGap));
    const pitch = Math.max(widestPitch, 2 * Math.atan((tileWidth + kTileGap) / 2 / (radius - tileHeight / 2)));

    const tilesInView = Math.floor((2 * maxLean) / pitch - partRoom + 1 + kEpsilon);
    const bandOuterRadius = radius + tileHeight / 2 + kBandPadding;
    const bandInnerRadius = radius - tileHeight / 2 - kBandPadding;
    const trackRadius = bandInnerRadius - kTrackInset;
    const trackReach = maxLean * kTrackShare;
    const centerY = kTopMargin + bandOuterRadius;
    const lowestCorner =
      centerY - (radius - tileHeight / 2) * Math.cos(maxLean) + (tileWidth / 2) * Math.sin(maxLean) + kBandPadding;
    const trackEnd = centerY - trackRadius * Math.cos(trackReach) + kTileExtraHeight;
    return {
      tileWidth,
      tileHeight,
      tilesInView,
      viewLength: tilesInView - 1 + partRoom,
      radius,
      centerX: areaWidth / 2,
      centerY,
      pitch,
      maxLean,
      bandOuterRadius,
      bandInnerRadius,
      trackRadius,
      trackReach,
      height: Math.max(lowestCorner, trackEnd) + kDialNameRowHeight,
      holdsWanted: radiusOfArea >= radiusHolding(kTileGap),
    };
  };
  /** The largest tile with which the wanted ones stand side by side in a dial no higher than `mostHeight`, or the smallest there is. */
  const largestTile = (maxLean: number, mostHeight: number): number => {
    const fits = (tileWidth: number) => {
      const layout = layoutFor(tileWidth, maxLean);
      return layout.holdsWanted && layout.height <= mostHeight;
    };
    if (fits(kLargestTileWidth)) return kLargestTileWidth;
    // Both conditions only get easier as the tile gets smaller, so halving finds the largest.
    let fitting = kSmallestTileWidth;
    let tooLarge = kLargestTileWidth;
    while (tooLarge - fitting > 0.01) {
      const middle = (fitting + tooLarge) / 2;
      if (fits(middle)) fitting = middle;
      else tooLarge = middle;
    }
    return fitting;
  };

  const tileWidth = largestTile(fullLean, areaHeight - kRoomAboveDial);
  const leavesLeast = (lean: number) => layoutFor(tileWidth, lean).height <= areaHeight - kLeastRoomAboveDial;
  let maxLean = fullLean;
  if (!leavesLeast(fullLean)) {
    // The flatter the arc, the lower the dial.
    maxLean = kFlattestLean;
    let tooCurved = fullLean;
    while (tooCurved - maxLean > 0.01 * kDegree) {
      const middle = (maxLean + tooCurved) / 2;
      if (leavesLeast(middle)) maxLean = middle;
      else tooCurved = middle;
    }
  }
  const layout = layoutFor(tileWidth, maxLean);
  if (!isLow || maxLean <= kLowEditorLean) return layout;
  return layoutFor(largestTile(kLowEditorLean, layout.height), kLowEditorLean);
}

/** One part of the list, as positions of its first and last tile. */
export interface DialPartSpan {
  /** Index in the whole list of the part's first tile. */
  readonly firstIndex: number;
  readonly from: number;
  readonly to: number;
}

/** The list a dial turns through, laid out against the view of one {@link DialLayout}. */
export interface DialList {
  /** The position of every tile, in list order. */
  readonly positions: readonly number[];
  readonly parts: readonly DialPartSpan[];
  /** The position of the last tile. */
  readonly length: number;
  /** How far the view reaches from the turn, to the last whole tile. */
  readonly view: number;
  /** Whether every tile is in view at once. The tiles are then centered, and nothing turns. */
  readonly fits: boolean;
  /** The turns the dial comes to rest at, in order: each has a whole tile at the start of the view. */
  readonly stops: readonly number[];
}

/** Lay out parts of `partSizes` tiles each, none of them empty, for `layout`. */
export function dialList(layout: DialLayout, partSizes: readonly number[]): DialList {
  const positions: number[] = [];
  const parts: DialPartSpan[] = [];
  let next = 0;
  for (const size of partSizes) {
    parts.push({ firstIndex: positions.length, from: next, to: next + size - 1 });
    for (let tile = 0; tile < size; tile++) positions.push(next + tile);
    next += size + kPartGap;
  }
  const length = positions[positions.length - 1] ?? 0;
  const view = layout.viewLength;
  const lastStop = positions.findIndex((position) => length - position <= view + kEpsilon);
  return {
    positions,
    parts,
    length,
    view,
    fits: length <= view + kEpsilon,
    stops: lastStop <= 0 ? [0] : positions.slice(0, lastStop + 1),
  };
}

/** `turn` held between the first and the last stop. */
export function clampTurn(list: DialList, turn: number): number {
  return Math.min(Math.max(turn, 0), list.stops[list.stops.length - 1]);
}

function nearestStop(stops: readonly number[], turn: number): number {
  return stops.reduce((best, stop) => (Math.abs(stop - turn) < Math.abs(best - turn) ? stop : best));
}

/** The stop nearest `turn`. */
export function settledTurn(list: DialList, turn: number): number {
  return nearestStop(list.stops, turn);
}

/** The stop a dial let go at `turn` comes to rest at, moving at `speed` tiles a millisecond. */
export function flickedTurn(list: DialList, turn: number, speed: number): number {
  const reachable = list.stops.filter((stop) => Math.abs(stop - turn) <= kMostFlickTiles);
  return nearestStop(reachable, turn + speed * kFlickCarry);
}

/** The turn that has tile `index` whole in view: `turn` itself, or the nearest stop that does. */
export function turnShowing(list: DialList, turn: number, index: number): number {
  const position = list.positions[index];
  if (list.fits || (position >= turn - kEpsilon && position <= turn + list.view + kEpsilon)) return turn;
  if (position < turn) return clampTurn(list, position);
  return list.stops.find((stop) => position - stop <= list.view + kEpsilon) ?? turn;
}

/** The turn that has the first tile of part `part` at the start of the view, or as near it as the list's end allows. */
export function turnToPart(list: DialList, part: number): number {
  return clampTurn(list, list.parts[part].from);
}

/** The index of the first whole tile in view at `turn`, or undefined in an empty list. */
export function firstWholeTile(list: DialList, turn: number): number | undefined {
  const index = list.positions.findIndex((position) => list.fits || position >= turn - kEpsilon);
  return index === -1 ? undefined : index;
}

/** The angle `position` stands at while the dial is at `turn`. */
export function dialAngle(layout: DialLayout, list: DialList, turn: number, position: number): number {
  const middle = list.fits ? list.length / 2 : turn + list.view / 2;
  return (position - middle) * layout.pitch;
}

/** How far `position` stands past the nearer end of the view, in tiles; 0 inside it. */
function pastView(list: DialList, turn: number, position: number): number {
  return list.fits ? 0 : Math.max(0, turn - position, position - turn - list.view);
}

/** Where one tile stands. */
export interface TilePlace {
  /** The middle of the tile. */
  readonly x: number;
  readonly y: number;
  /** How far the tile leans, which is also its angle on the arc. */
  readonly lean: number;
  /** 1 for a whole tile in view, falling to 0 as it leaves. */
  readonly opacity: number;
}

/**
 * Where tile `index` stands at `turn`. A tile that has faded out waits just past
 * the end of the view it left by, so a turn moves only the tiles near the view.
 */
export function tilePlace(layout: DialLayout, list: DialList, turn: number, index: number): TilePlace {
  const position = list.positions[index];
  const past = pastView(list, turn, position);
  const held = past < kFadeLength ? position : position < turn ? turn - kFadeLength : turn + list.view + kFadeLength;
  const lean = dialAngle(layout, list, turn, held);
  const [x, y] = pointAt(layout, lean, layout.radius);
  return { x, y, lean, opacity: past <= kEpsilon ? 1 : Math.max(0, 1 - past / kFadeLength) };
}

/** The indexes of the parts with a tile in view at `turn`. */
export function partsInView(list: DialList, turn: number): number[] {
  return list.parts.flatMap(({ from, to }, part) => {
    const shows = list.fits || (to >= turn - kInViewSlack && from <= turn + list.view + kInViewSlack);
    return shows ? [part] : [];
  });
}

/** The angle on the track that stands for `position`; a tile covers half a step to either side of its own. */
export function trackAngle(layout: DialLayout, list: DialList, position: number): number {
  return layout.trackReach * ((2 * (position + 0.5)) / (list.length + 1) - 1);
}

/** The position the angle `angle` on the track stands for: the inverse of {@link trackAngle}. */
export function trackPosition(layout: DialLayout, list: DialList, angle: number): number {
  return ((angle / layout.trackReach + 1) / 2) * (list.length + 1) - 0.5;
}

/** The point at `angle` on the circle of `radius` around the dial's center. */
export function pointAt(layout: DialLayout, angle: number, radius: number): readonly [x: number, y: number] {
  return [layout.centerX + radius * Math.sin(angle), layout.centerY - radius * Math.cos(angle)];
}

/** The angle, around the dial's center, of the point `x`, `y`. */
export function angleAt(layout: DialLayout, x: number, y: number): number {
  return Math.atan2(x - layout.centerX, layout.centerY - y);
}

/** The SVG path of the arc from `from` to `to`, less than half a turn, on the circle of `radius`. */
export function arcPath(layout: DialLayout, from: number, to: number, radius: number): string {
  const [startX, startY] = pointAt(layout, from, radius);
  const [endX, endY] = pointAt(layout, to, radius);
  return `M${startX} ${startY}A${radius} ${radius} 0 0 1 ${endX} ${endY}`;
}
