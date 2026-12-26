import type { RefObject } from "react";
import { useCallback, useEffect, useRef } from "react";

/** Pixels of slack at the foot of a conversation that still count as being at the bottom. */
const bottomSlackPx = 24;

/** The scrolling element a conversation is drawn in, and what keeps its newest line in view. */
export interface FollowingScroll {
  readonly scroller: RefObject<HTMLDivElement | null>;
  /** Read where the person has scrolled to. Hand it to the scroller's `onScroll`. */
  readonly noteScroll: () => void;
  /** Go to the bottom at the next render, wherever the person has scrolled to. */
  readonly follow: () => void;
}

/**
 * Keeps the foot of a scroller in view at every render of the caller and every
 * change of the scroller's size, unless the person has scrolled up, which holds
 * it where they left it until they scroll back down. Call `noteScroll` as well
 * where something else moves what the scroller holds, such as a fold being
 * opened.
 */
export function useFollowingScroll(): FollowingScroll {
  const scroller = useRef<HTMLDivElement>(null);
  const isFollowing = useRef(true);

  const settle = useCallback(() => {
    const element = scroller.current;
    if (element && isFollowing.current) element.scrollTop = element.scrollHeight;
  }, []);
  useEffect(settle);
  // Without a render of the caller too: a phone's keyboard, or the panel being
  // closed and opened, changes the view alone.
  useEffect(() => {
    if (!scroller.current) return;
    const resizes = new ResizeObserver(settle);
    resizes.observe(scroller.current);
    return () => resizes.disconnect();
  }, [settle]);

  const noteScroll = useCallback(() => {
    const element = scroller.current;
    if (!element) return;
    isFollowing.current = element.scrollHeight - element.scrollTop - element.clientHeight <= bottomSlackPx;
  }, []);
  const follow = useCallback(() => {
    isFollowing.current = true;
  }, []);
  return { scroller, noteScroll, follow };
}
