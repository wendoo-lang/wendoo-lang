import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";
import { pinchedView, type RulesView, rulesLayerStyle } from "../editor-zoom";
import { followPinches } from "../pinch-input";

/** Options for {@link usePinchZoom}. */
export interface UsePinchZoomOptions {
  /** The area the rules scroll in, where a pinch is heard. */
  scrollerRef: RefObject<HTMLElement | null>;
  /** The column of the rules, standing at the top left of what scrolls and styled by {@link rulesLayerStyle}. */
  layerRef: RefObject<HTMLElement | null>;
  /** The room kept at the end of the column, `roomHeight` pixels of the screen high at every zoom. */
  roomRef: RefObject<HTMLElement | null>;
  roomHeight: number;
  zoom: number;
  /** Called with the zoom a pinch came to, as it ends. */
  onZoomChange: ((zoom: number) => void) | undefined;
  /** Called as a pinch begins. */
  onPinchStart: () => void;
}

/**
 * Lets a pinch zoom the rules. While it runs the elements are styled directly,
 * once a frame, and nothing is rendered; `zoom` is to change as it ends.
 *
 * @returns A ref to the zoom the rules are seen at, which a pinch under way
 * changes ahead of `zoom`.
 */
export function usePinchZoom(options: UsePinchZoomOptions): RefObject<number> {
  const { scrollerRef, layerRef, zoom } = options;
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const shownZoomRef = useRef(zoom);
  useLayoutEffect(() => {
    shownZoomRef.current = zoom;
  }, [zoom]);

  useEffect(() => {
    const scroller = scrollerRef.current;
    const layer = layerRef.current;
    if (scroller === null || layer === null) return;

    let began = { x: 0, y: 0 };
    let from: RulesView = { zoom: 1, left: 0, top: 0 };
    let next: RulesView | undefined;
    let frame = 0;
    const show = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      if (next === undefined) return;
      const { roomRef, roomHeight } = optionsRef.current;
      shownZoomRef.current = next.zoom;
      Object.assign(layer.style, rulesLayerStyle(next.zoom));
      if (roomRef.current !== null) roomRef.current.style.height = `${roomHeight / next.zoom}px`;
      scroller.scrollTo({ left: next.left, top: next.top, behavior: "instant" });
      next = undefined;
    };
    const inScroller = ({ x, y }: { x: number; y: number }) => {
      const box = scroller.getBoundingClientRect();
      return { x: x - box.left, y: y - box.top };
    };
    return followPinches(scroller, {
      begin: (middle) => {
        optionsRef.current.onPinchStart();
        show();
        began = inScroller(middle);
        from = { zoom: shownZoomRef.current, left: scroller.scrollLeft, top: scroller.scrollTop };
      },
      move: (middle, spread) => {
        next = pinchedView(from, began, inScroller(middle), spread);
        if (frame === 0) frame = requestAnimationFrame(show);
        return next.zoom / from.zoom;
      },
      end: () => {
        show();
        const { zoom: givenZoom, onZoomChange } = optionsRef.current;
        if (shownZoomRef.current !== givenZoom) onZoomChange?.(shownZoomRef.current);
      },
    });
  }, [scrollerRef, layerRef]);

  return shownZoomRef;
}
