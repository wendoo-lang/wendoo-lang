import type { RuleSide } from "@wendoo/core/brain";
import { Plus } from "lucide-react";
import {
  type MouseEvent,
  memo,
  type PointerEvent,
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useBrainEditorConfig } from "./BrainEditorContext";
import { kDialBandFills, kPickerWellFill } from "./brain-desk";
import type { TileOfferingSection } from "./hooks/useTileOffering";
import { kLitAttribute } from "./rule-elements";
import { TileCornerIcon, TileValueFrame, tileFace } from "./TileFace";
import {
  angleAt,
  arcPath,
  clampTurn,
  type DialLayout,
  type DialList,
  dialAngle,
  dialList,
  firstWholeTile,
  flickedTurn,
  kDialNameRowHeight,
  partsInView,
  settledTurn,
  tilePlace,
  trackAngle,
  trackPosition,
  turnShowing,
  turnToPart,
} from "./tile-dial-geometry";
import {
  type CandidateEntry,
  candidateAccessibleName,
  type TileCandidate,
  tileCandidateGroupNames,
} from "./tile-offering-model";

/** One part of the dial's list: the suggestions, or a group of tiles. */
export interface DialPart {
  readonly key: string;
  /** Names the part in the row below the arc, and to a screen reader. The matches of a search have none. */
  readonly name?: string;
  readonly entries: readonly CandidateEntry[];
  /** Whether the part stands on the lighter stretch of the dial. Only the first part may. */
  readonly isSuggestions?: boolean;
}

const kSuggestionsPartName = "Suggested";

/**
 * The parts of the dial's list for an offering: the suggestions, then every
 * group that holds a tile. The suggestions are left out where `layout` has every
 * offered tile in view at once. Memoize the result: a {@link TileDial} given new
 * parts returns to the start of the list.
 */
export function dialParts(
  suggestions: readonly CandidateEntry[],
  sections: readonly Pick<TileOfferingSection, "key" | "group" | "entries">[],
  layout: DialLayout
): DialPart[] {
  const groups = sections
    .filter((section) => section.entries.length > 0)
    .map(({ key, group, entries }) => ({ key, name: tileCandidateGroupNames[group], entries }));
  const { fits } = dialList(
    layout,
    groups.map((group) => group.entries.length)
  );
  if (fits || suggestions.length === 0) return groups;
  return [{ key: "suggestions", name: kSuggestionsPartName, entries: suggestions, isSuggestions: true }, ...groups];
}

/** DOM id of the option at `index` in the list of the dial `dialId`. */
export function dialOptionId(dialId: string, index: number): string {
  return `${dialId}-option-${index}`;
}

/** What a keyboard driver asks of a {@link TileDial}. Indexes count the tiles of all parts in list order. */
export interface TileDialHandle {
  /** The index of the first whole tile in view, or undefined where the dial holds none. */
  firstWholeTile(): number | undefined;
  /** Turn the dial so that part `part` starts at the left. */
  turnToPart(part: number): void;
}

interface TileDialProps {
  ref?: Ref<TileDialHandle>;
  /** DOM id of the listbox. */
  id: string;
  /** From `dialLayout`, for the rules area the dial stands in. */
  layout: DialLayout;
  /** From {@link dialParts}. */
  parts: readonly DialPart[];
  /** The armed side, which every tile takes its color for. */
  side: RuleSide;
  /** The id of the tile a choice would replace, marked wherever the dial offers it. */
  markedTileId?: string;
  /** The index of the tile the keyboard ring stands on. A tile newly ringed is turned into view. */
  ringedIndex?: number;
  /** Shown in place of the tiles where there are none. */
  emptyLine?: ReactNode;
  /** Stands at the left end of the row of group names. */
  beforeNames?: ReactNode;
  /** Stands at the right end of the row of group names. */
  afterNames?: ReactNode;
  /** Stands in place of the group names and of what is at either end of them. */
  inPlaceOfNames?: ReactNode;
  /**
   * Called with the tile the user taps, or activates by assistive technology,
   * which may be one out of view. Keep its identity stable: every tile renders
   * again when it changes.
   */
  onChoose: (candidate: TileCandidate) => void;
  /** Called when the user turns the dial by any means but the keyboard, which drops the keyboard ring. */
  onTurnedByHand: () => void;
}

/** How far a press moves before it turns the dial rather than choosing a tile, in CSS pixels. */
const kDragThreshold = 7;
/** How soon after a drag a click still belongs to it, in milliseconds. */
const kDragClickWindow = 250;
/** How long a finger rests before it lets go without a flick, in milliseconds. */
const kFlickRest = 60;
/** How long the wheel is still before the dial settles, in milliseconds. */
const kWheelRest = 140;
/** The smallest a label is set. A word still too wide then breaks across lines. */
const kSmallestLabelSize = 6;
const kLabelLineHeight = 1.08;
/** The smallest scale a value is drawn at. A value still too long is cut with an ellipsis. */
const kSmallestValueScale = 0.42;
/** How far to either side of the top the lighter stretch may reach: past every frame's edge. */
const kShelfReach = 1.5;
/** How far below the crown of the arc its ground is darkest, in CSS pixels. */
const kBandFadeDepth = 190;
/** How far above the arc its shadow is cast, and how softly, in CSS pixels. */
const kShadowRise = 6;
const kShadowBlur = 14;
/** The strength of a blurred edge, from inside the shadow to outside it, at even steps. */
const kShadowFalloff = [1, 0.92, 0.75, 0.5, 0.25, 0.08, 0];
const kTrackAttribute = "data-dial-track";

const kGripFill = "color-mix(in srgb, var(--color-brain-ink) 88%, var(--color-brain-panel))";

/** The larger of a wheel's two directions, since a dial turns by either. */
function wheelDistance(event: WheelEvent): number {
  return Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
}

/**
 * The size a label is set in on a tile: the standard size there, or smaller
 * where the longest word is too wide or the wrapped lines leave the art too
 * little room. The label font gives every character the same width.
 */
function labelFontSize(label: string, tileWidth: number, tileHeight: number): number {
  const words = label.split(/\s+/).map((word) => word.length);
  for (let size = Math.min(12.5, Math.max(10.5, 5 + tileWidth * 0.0872)); size > kSmallestLabelSize; size -= 0.25) {
    const lineLength = Math.floor((tileWidth - 7) / (size * 0.585));
    let lines = 1;
    let filled = -1;
    for (const word of words) {
      if (filled + 1 + word > lineLength) {
        lines++;
        filled = word;
      } else filled += 1 + word;
    }
    if (Math.max(...words) <= lineLength && lines * size * kLabelLineHeight <= tileHeight * 0.52) return size;
  }
  return kSmallestLabelSize;
}

interface DialTileProps {
  candidate: TileCandidate;
  side: RuleSide;
  optionId: string;
  index: number;
  tileWidth: number;
  tileHeight: number;
  isMarked: boolean;
  isRinged: boolean;
  bind: (index: number, element: HTMLElement | null) => void;
  onChoose: (candidate: TileCandidate, index: number) => void;
}

/** One tile of the dial. The dial itself places it, through `bind`. */
const DialTile = memo(function DialTile({
  candidate,
  side,
  optionId,
  index,
  tileWidth,
  tileHeight,
  isMarked,
  isRinged,
  bind,
  onChoose,
}: DialTileProps) {
  const editorConfig = useBrainEditorConfig();
  const { tileDef } = candidate;
  const face = tileFace(editorConfig, tileDef, side, isMarked);
  const isNewVariable = candidate.making?.kind === "variable";
  const label = isNewVariable ? candidate.label : face.label;
  // What a placed tile draws at its own size, brought down to this one's.
  const artScale = Math.min(0.83, tileHeight / 96);
  const place = useCallback((element: HTMLElement | null) => bind(index, element), [bind, index]);
  const valueFrame = useRef<HTMLDivElement>(null);
  // A value too long for the tile is drawn smaller. It is measured again once the font it is set in has loaded.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the tile and its width decide whether the value fits
  useLayoutEffect(() => {
    const fit = () => {
      const frame = valueFrame.current;
      if (frame === null) return;
      frame.style.zoom = String(artScale);
      const share = frame.clientWidth / frame.scrollWidth;
      if (share < 1) frame.style.zoom = String(Math.max(kSmallestValueScale, artScale * share * 0.97));
    };
    fit();
    if (face.showsValue) document.fonts.ready.then(fit);
  }, [tileDef, tileWidth, artScale]);
  return (
    <button
      ref={place}
      type="button"
      role="option"
      id={optionId}
      aria-selected={isRinged}
      aria-current={isMarked || undefined}
      {...(isMarked && { [kLitAttribute]: "" })}
      aria-label={candidateAccessibleName(candidate, editorConfig.libraries)}
      tabIndex={-1}
      data-via-conversion={candidate.viaConversion || undefined}
      onClick={() => onChoose(candidate, index)}
      style={{
        ...face.surface,
        borderStyle: candidate.viaConversion ? "dashed" : "solid",
        width: tileWidth,
        height: tileHeight,
      }}
      className={`absolute top-0 left-0 flex cursor-pointer flex-col items-center rounded-lg border-2 px-px pt-1 pb-0.75 shadow-sm select-none hover:brightness-110 ${isNewVariable ? "" : "overflow-hidden"}`}
    >
      <TileCornerIcon face={face} style={{ zoom: tileWidth / 96 }} />
      {face.showsValue ? (
        <span className="flex min-h-0 w-full flex-1 items-center justify-center">
          <TileValueFrame ref={valueFrame} tileDef={tileDef} face={face} style={{ maxWidth: "100%" }} />
        </span>
      ) : (
        <img
          src={face.iconUrl}
          alt=""
          draggable={false}
          aria-hidden="true"
          className={`pointer-events-none min-h-0 w-full object-contain ${face.isFactory ? "my-auto h-[38%] shrink" : "flex-1"}`}
        />
      )}
      <span
        className="w-full shrink-0 text-center font-mono font-semibold tracking-[-0.02em] wrap-anywhere"
        style={{
          color: face.labelInk,
          fontSize: labelFontSize(label, tileWidth, tileHeight),
          lineHeight: kLabelLineHeight,
        }}
      >
        {label}
      </span>
      {isNewVariable && (
        // It reaches 4 px past the tile's side, which is the room an edge tile has on a phone.
        <span
          data-new-variable=""
          className="pointer-events-none absolute -top-2 -right-1.5 flex h-4.5 w-4.5 items-center justify-center rounded-full bg-white text-slate-900 shadow-sm forced-colors:border"
          aria-hidden="true"
        >
          <Plus className="h-3 w-3" strokeWidth={3.5} />
        </span>
      )}
    </button>
  );
});

/** A press on the dial that may become a turn. */
interface Hold {
  readonly pointerId: number;
  /** Whether it is the track that is held, rather than the band of tiles. */
  readonly onTrack: boolean;
  readonly startX: number;
  readonly startY: number;
  readonly startAngle: number;
  readonly startTurn: number;
  isTurning: boolean;
  /** Tiles a millisecond, smoothed over the last moves. */
  speed: number;
  lastMoveAt: number;
}

/**
 * The tile picker's dial: a shallow arc of tiles that the user turns to move
 * through the list, its track and grip, and the row of group names below. A tap
 * on a tile reports it through `onChoose`; a drag never does. The parent owns
 * the keyboard: it holds the ring in `ringedIndex` and drives the dial through
 * {@link TileDialHandle}. It is drawn `layout.height` high and lets presses
 * above its arc through to what it stands over. The design is
 * `docs/specs/dial-picker.md`.
 */
export function TileDial({
  ref,
  id,
  layout,
  parts,
  side,
  markedTileId,
  ringedIndex,
  emptyLine,
  beforeNames,
  afterNames,
  inPlaceOfNames,
  onChoose,
  onTurnedByHand,
}: TileDialProps) {
  const list = useMemo(
    () =>
      dialList(
        layout,
        parts.map((part) => part.entries.length)
      ),
    [layout, parts]
  );

  const rootRef = useRef<HTMLDivElement>(null);
  const namesRef = useRef<HTMLDivElement>(null);
  const shelfRef = useRef<SVGPathElement>(null);
  const gripRef = useRef<SVGPathElement>(null);
  const gripMarksRef = useRef<SVGGElement>(null);
  const tiles = useRef<(HTMLElement | null)[]>([]);
  const bindTile = useCallback((index: number, element: HTMLElement | null) => {
    tiles.current[index] = element;
  }, []);

  /** Where the dial stands, and where it stands once the glide under way ends. */
  const turn = useRef(0);
  const restingTurn = useRef(0);
  const glideFrame = useRef(0);
  const wheelRest = useRef<ReturnType<typeof setTimeout>>(undefined);
  const hold = useRef<Hold | null>(null);
  const draggedAt = useRef(Number.NEGATIVE_INFINITY);

  const [shownParts, setShownParts] = useState<readonly number[]>([]);

  /** Stand the dial at `next`, moving its elements directly. */
  const moveTo = useCallback(
    (next: number) => {
      turn.current = clampTurn(list, next);
      for (let index = 0; index < list.positions.length; index++) {
        const element = tiles.current[index];
        if (element) placeTile(element, layout, list, turn.current, index);
      }
      const first = parts[0]?.isSuggestions ? list.parts[0] : undefined;
      const shelfEnd = first && dialAngle(layout, list, turn.current, first.to + 0.62);
      shelfRef.current?.setAttribute(
        "d",
        shelfEnd === undefined || shelfEnd < -kShelfReach
          ? ""
          : arcPath(layout, -kShelfReach, Math.min(shelfEnd, kShelfReach), layout.radius)
      );
      const gripFrom = trackAngle(layout, list, turn.current - 0.5);
      const gripTo = trackAngle(layout, list, turn.current + list.view + 0.5);
      gripRef.current?.setAttribute("d", arcPath(layout, gripFrom, gripTo, layout.trackRadius));
      gripMarksRef.current?.setAttribute(
        "transform",
        `rotate(${((gripFrom + gripTo) * 90) / Math.PI} ${layout.centerX} ${layout.centerY})`
      );
      const shown = partsInView(list, turn.current);
      setShownParts((current) => (current.join() === shown.join() ? current : shown));
    },
    [layout, list, parts]
  );

  /** Hold the dial where it stands, giving up a glide and a settling still to come. */
  const stopGlide = useCallback(() => {
    clearTimeout(wheelRest.current);
    cancelAnimationFrame(glideFrame.current);
    restingTurn.current = turn.current;
  }, []);

  /** Turn smoothly to `target`. */
  const glideTo = useCallback(
    (target: number) => {
      stopGlide();
      restingTurn.current = target;
      const from = turn.current;
      if (from === target) return;
      const startedAt = performance.now();
      const duration = Math.min(420, 180 + Math.abs(target - from) * 45);
      const step = (now: number) => {
        const progress = Math.min(1, Math.max(0, (now - startedAt) / duration));
        moveTo(progress === 1 ? target : from + (target - from) * (1 - (1 - progress) ** 3));
        if (progress < 1) glideFrame.current = requestAnimationFrame(step);
      };
      glideFrame.current = requestAnimationFrame(step);
    },
    [moveTo, stopGlide]
  );

  // New parts stand at their start; a new layout keeps its place in the list.
  const standingParts = useRef<readonly DialPart[] | null>(null);
  useLayoutEffect(() => {
    stopGlide();
    const isNew = standingParts.current !== parts;
    standingParts.current = parts;
    if (isNew) hold.current = null;
    moveTo(isNew ? 0 : settledTurn(list, turn.current));
    restingTurn.current = turn.current;
    return stopGlide;
  }, [parts, list, moveTo, stopGlide]);

  useEffect(() => {
    if (ringedIndex === undefined || ringedIndex >= list.positions.length) return;
    const target = turnShowing(list, restingTurn.current, ringedIndex);
    if (target !== restingTurn.current) glideTo(target);
  }, [ringedIndex, list, glideTo]);

  useImperativeHandle(
    ref,
    () => ({
      firstWholeTile: () => firstWholeTile(list, restingTurn.current),
      turnToPart: (part) => glideTo(turnToPart(list, part)),
    }),
    [list, glideTo]
  );

  // A tile activated out of view shows itself as it is chosen.
  const chooseTile = useCallback(
    (candidate: TileCandidate, index: number) => {
      glideTo(turnShowing(list, restingTurn.current, index));
      onChoose(candidate);
    },
    [list, glideTo, onChoose]
  );

  const pointerAngle = (event: PointerEvent) => {
    const box = event.currentTarget.getBoundingClientRect();
    return angleAt(layout, event.clientX - box.left, event.clientY - box.top);
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !event.isPrimary || list.fits) return;
    const onTrack = (event.target as Element).hasAttribute(kTrackAttribute);
    const startAngle = pointerAngle(event);
    stopGlide();
    let startTurn = turn.current;
    if (onTrack) {
      event.currentTarget.setPointerCapture(event.pointerId);
      onTurnedByHand();
      const pressed = trackPosition(layout, list, startAngle);
      if (pressed < startTurn - 0.5 || pressed > startTurn + list.view + 0.5) {
        startTurn = clampTurn(list, pressed - list.view / 2);
        glideTo(startTurn);
      }
    }
    hold.current = {
      pointerId: event.pointerId,
      onTrack,
      startX: event.clientX,
      startY: event.clientY,
      startAngle,
      startTurn,
      isTurning: onTrack,
      speed: 0,
      lastMoveAt: event.timeStamp,
    };
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const held = hold.current;
    if (held === null || event.pointerId !== held.pointerId) return;
    // The button came up where the dial could not hear it.
    if (event.buttons === 0) {
      release(event, false);
      return;
    }
    if (!held.isTurning) {
      if (Math.hypot(event.clientX - held.startX, event.clientY - held.startY) < kDragThreshold) return;
      held.isTurning = true;
      event.currentTarget.setPointerCapture(event.pointerId);
      onTurnedByHand();
    }
    stopGlide();
    const angle = pointerAngle(event);
    const before = turn.current;
    moveTo(
      held.onTrack
        ? held.startTurn + trackPosition(layout, list, angle) - trackPosition(layout, list, held.startAngle)
        : held.startTurn - (angle - held.startAngle) / layout.pitch
    );
    const elapsed = Math.max(1, event.timeStamp - held.lastMoveAt);
    held.speed = 0.6 * held.speed + (0.4 * (turn.current - before)) / elapsed;
    held.lastMoveAt = event.timeStamp;
  };

  const release = (event: PointerEvent<HTMLDivElement>, mayFlick: boolean) => {
    const held = hold.current;
    if (held === null || event.pointerId !== held.pointerId) return;
    hold.current = null;
    if (!held.isTurning) {
      // A press that stopped a glide without turning the dial lets it settle.
      glideTo(settledTurn(list, turn.current));
      return;
    }
    draggedAt.current = event.timeStamp;
    const flicks = mayFlick && !held.onTrack && event.timeStamp - held.lastMoveAt <= kFlickRest;
    if (flicks) glideTo(flickedTurn(list, turn.current, held.speed));
    else glideTo(settledTurn(list, held.onTrack ? restingTurn.current : turn.current));
  };

  const handleClickCapture = (event: MouseEvent) => {
    if (event.timeStamp - draggedAt.current < kDragClickWindow) event.stopPropagation();
  };

  // React listens for the wheel passively, and a passive listener cannot keep
  // the page behind the dial from scrolling.
  useEffect(() => {
    const root = rootRef.current;
    if (root === null) return;
    const handleWheel = (event: WheelEvent) => {
      // A pinch on a trackpad arrives as a wheel with Ctrl held.
      if (event.ctrlKey) return;
      event.preventDefault();
      const names = namesRef.current;
      if (names?.contains(event.target as Node) && names.scrollWidth > names.clientWidth) {
        names.scrollLeft += wheelDistance(event);
        return;
      }
      if (list.fits) return;
      stopGlide();
      onTurnedByHand();
      moveTo(turn.current + wheelDistance(event) / (layout.pitch * layout.radius));
      wheelRest.current = setTimeout(() => glideTo(settledTurn(list, turn.current)), kWheelRest);
    };
    root.addEventListener("wheel", handleWheel, { passive: false });
    return () => root.removeEventListener("wheel", handleWheel);
  }, [layout, list, moveTo, stopGlide, glideTo, onTurnedByHand]);

  const showsNames = inPlaceOfNames === undefined;

  // The names follow the dial only as the parts in view change, and stand anew after a search.
  // biome-ignore lint/correctness/useExhaustiveDependencies: showsNames is an intentional trigger signal
  useLayoutEffect(() => {
    const names = namesRef.current;
    const first = names?.children[shownParts[0]] as HTMLElement | undefined;
    const last = names?.children[shownParts[shownParts.length - 1]] as HTMLElement | undefined;
    if (!names || !first || !last) return;
    names.scrollLeft = (first.offsetLeft + last.offsetLeft + last.offsetWidth - names.clientWidth) / 2;
  }, [shownParts, showsNames]);

  // What overflows changes with the width of the row and of each name. An
  // observer also reports the sizes it starts from, before they are painted.
  // biome-ignore lint/correctness/useExhaustiveDependencies: parts and showsNames decide which names stand
  useLayoutEffect(() => {
    const names = namesRef.current;
    if (names === null) return;
    const observer = new ResizeObserver(() => fadeOverflowingEnds(names));
    for (const element of [names, ...names.children]) observer.observe(element);
    return () => observer.disconnect();
  }, [parts, showsNames]);

  const bandGradientId = useId();
  const { centerX, centerY, trackRadius } = layout;
  const crownY = centerY - layout.bandOuterRadius;
  return (
    <div ref={rootRef} data-tile-dial="" className="pointer-events-none relative" style={{ height: layout.height }}>
      <DialShadow layout={layout} />
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a pointer turns the arc; the keyboard's way is the listbox inside it */}
      <div
        className="absolute inset-0 touch-none overflow-clip"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(event) => release(event, true)}
        onPointerCancel={(event) => release(event, false)}
        onClickCapture={handleClickCapture}
        // A press leaves the keyboard with whatever holds it.
        onMouseDown={(event) => event.preventDefault()}
      >
        <svg className="absolute inset-0 h-full w-full" fill="none" aria-hidden="true">
          <linearGradient
            id={bandGradientId}
            gradientUnits="userSpaceOnUse"
            x1={0}
            x2={0}
            y1={crownY}
            y2={crownY + kBandFadeDepth}
          >
            <stop offset={0} stopColor={kDialBandFills.crown} />
            <stop offset={0.55} stopColor={kDialBandFills.middle} />
            <stop offset={1} stopColor={kDialBandFills.shoulder} />
          </linearGradient>
          <circle
            cx={centerX}
            cy={centerY}
            r={layout.bandOuterRadius - 1}
            strokeWidth={2}
            fill={`url(#${bandGradientId})`}
            className={`pointer-events-auto stroke-brain-accent/75 ${list.fits ? "" : "cursor-grab active:cursor-grabbing"}`}
          />
          <path ref={shelfRef} strokeWidth={layout.tileHeight + 14} className="stroke-brain-accent/20" />
          <circle
            cx={centerX}
            cy={centerY}
            r={layout.bandInnerRadius}
            fill={kPickerWellFill}
            className="pointer-events-auto"
          />
          {list.parts.map((part, index) => (
            <path
              key={parts[index].key}
              d={arcPath(
                layout,
                trackAngle(layout, list, part.from - 0.5),
                trackAngle(layout, list, part.to + 0.5),
                trackRadius
              )}
              strokeWidth={6}
              className="stroke-brain-accent/40"
            />
          ))}
          {!list.fits && (
            <>
              <path ref={gripRef} strokeWidth={16} strokeLinecap="round" stroke={kGripFill} />
              <g ref={gripMarksRef} strokeWidth={2} className="stroke-brain-panel">
                {[-5, 0, 5].map((offset) => (
                  <path key={offset} d={`M${centerX + offset} ${centerY - trackRadius - 4}v8`} />
                ))}
              </g>
              <path
                {...{ [kTrackAttribute]: "" }}
                d={arcPath(layout, -layout.trackReach, layout.trackReach, trackRadius)}
                strokeWidth={40}
                stroke="transparent"
                className="cursor-ew-resize [pointer-events:stroke]"
              />
            </>
          )}
        </svg>
        <div
          role="listbox"
          id={id}
          tabIndex={0}
          aria-label="Tiles"
          aria-activedescendant={ringedIndex === undefined ? undefined : dialOptionId(id, ringedIndex)}
          className="outline-none"
        >
          {parts.map((part, partIndex) => (
            // biome-ignore lint/a11y/useSemanticElements: a listbox owns option groups by role; a fieldset would add form semantics
            <div key={part.key} role="group" aria-label={part.name}>
              {part.entries.map(({ candidate }, entryIndex) => {
                const index = list.parts[partIndex].firstIndex + entryIndex;
                return (
                  <DialTile
                    key={candidate.key}
                    candidate={candidate}
                    side={side}
                    index={index}
                    optionId={dialOptionId(id, index)}
                    tileWidth={layout.tileWidth}
                    tileHeight={layout.tileHeight}
                    isMarked={candidate.tileDef.tileId === markedTileId}
                    isRinged={index === ringedIndex}
                    bind={bindTile}
                    onChoose={chooseTile}
                  />
                );
              })}
            </div>
          ))}
        </div>
        {parts.length === 0 && (
          <div
            className="absolute inset-x-0 text-center text-sm text-brain-ink/70"
            style={{ top: layout.tileHeight / 2 }}
          >
            {emptyLine}
          </div>
        )}
      </div>
      <div
        className="pointer-events-auto absolute inset-x-0 bottom-0"
        style={{ height: kDialNameRowHeight, background: kPickerWellFill }}
      >
        {inPlaceOfNames ?? (
          // The two ends are equally wide where there is room, which centers the names in the row.
          <div className="mx-auto grid max-w-215 grid-cols-[1fr_minmax(0,auto)_1fr] items-center">
            <div>{beforeNames}</div>
            <div
              ref={namesRef}
              className="relative flex min-w-0 touch-pan-x justify-center-safe gap-0.5 overflow-x-auto overscroll-x-contain [scrollbar-width:none]!"
              onScroll={(event) => fadeOverflowingEnds(event.currentTarget)}
            >
              {parts.map((part, index) => (
                <button
                  key={part.key}
                  type="button"
                  data-in-view={shownParts.includes(index) || undefined}
                  onClick={() => {
                    if (list.fits) return;
                    onTurnedByHand();
                    glideTo(turnToPart(list, index));
                  }}
                  className="min-h-11 shrink-0 cursor-pointer rounded-lg px-2 text-sm whitespace-nowrap text-brain-ink/60 -outline-offset-2 hover:text-brain-ink data-in-view:font-medium data-in-view:text-brain-ink"
                >
                  {part.name}
                </button>
              ))}
            </div>
            <div className="justify-self-end">{afterNames}</div>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * The shadow the arc of a {@link TileDial} casts up over the rules. It reaches
 * above the dial's box, and is drawn apart from what turns.
 */
function DialShadow({ layout }: { layout: DialLayout }) {
  const gradientId = useId();
  const reach = kShadowRise + kShadowBlur;
  const radius = layout.bandOuterRadius + kShadowBlur;
  const circle = { cx: layout.centerX, cy: layout.centerY - kShadowRise + reach, r: radius };
  return (
    <svg
      className="absolute inset-x-0 bottom-0 w-full forced-colors:hidden"
      style={{ height: layout.height + reach }}
      aria-hidden="true"
    >
      <radialGradient id={gradientId} gradientUnits="userSpaceOnUse" {...circle}>
        {kShadowFalloff.map((strength, step) => (
          <stop
            key={strength}
            offset={1 - (2 * kShadowBlur * (1 - step / (kShadowFalloff.length - 1))) / radius}
            stopColor="var(--color-brain-desk-shade)"
            stopOpacity={strength}
          />
        ))}
      </radialGradient>
      <circle {...circle} fill={`url(#${gradientId})`} />
    </svg>
  );
}

/** Stand the tile `element` where tile `index` belongs at `turn`. A tile out of view takes no press. */
function placeTile(element: HTMLElement, layout: DialLayout, list: DialList, turn: number, index: number): void {
  const { x, y, lean, opacity } = tilePlace(layout, list, turn, index);
  const left = x - layout.tileWidth / 2;
  const top = y - layout.tileHeight / 2;
  const transform = `translate(${left.toFixed(2)}px, ${top.toFixed(2)}px) rotate(${lean.toFixed(4)}rad)`;
  const place = `${transform} ${opacity}`;
  if (element.dataset.place === place) return;
  element.dataset.place = place;
  element.style.transform = transform;
  element.style.opacity = String(opacity);
  element.style.pointerEvents = opacity > 0.5 ? "auto" : "none";
}

/** Fade each end of `scroller` that has more to scroll to. */
function fadeOverflowingEnds(scroller: HTMLElement): void {
  const before = scroller.scrollLeft > 2 ? "transparent, #000 34px" : "#000, #000";
  const after =
    scroller.scrollLeft < scroller.scrollWidth - scroller.clientWidth - 2
      ? "#000 calc(100% - 34px), transparent"
      : "#000";
  scroller.style.maskImage = `linear-gradient(90deg, ${before}, ${after})`;
}
