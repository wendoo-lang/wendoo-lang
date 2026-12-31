import { useLayoutEffect } from "react";

/** Set on the editor to the width that a surface of the host's takes at the right edge of the window, as a CSS length. */
export const kSurfaceInsetVar = "--surface-inset";

/**
 * Lay `editor` over `area`, and keep it there as the area changes its size, the
 * window does, what the area stands in is scrolled, or a soft keyboard comes, goes
 * or has the page panned. Both edges a soft keyboard
 * moves are given up, and on the right as much as the documentation panel or the
 * width in {@link kSurfaceInsetVar} reaches into the area, whichever is more. An
 * area that moves without any of these is followed at the next of them. Does nothing
 * while either is null, and leaves `editor` without a place of its own afterwards.
 */
export function useAreaPlace(editor: HTMLElement | null, area: HTMLElement | null): void {
  useLayoutEffect(() => {
    if (editor === null || area === null) return;
    const { style } = editor;
    const place = () => {
      const { left, top, width, height } = area.getBoundingClientRect();
      style.left = `${left}px`;
      style.width = `clamp(0px, 100% - max(var(--docs-panel-inset, 0%), var(${kSurfaceInsetVar}, 0px)) - ${left}px, ${width}px)`;
      style.top = `max(${top}px, var(--viewport-pan, 0px))`;
      style.height = `max(0px, min(${top + height}px, 100% - var(--keyboard-inset, 0px)) - max(${top}px, var(--viewport-pan, 0px)))`;
    };
    const handleScroll = ({ target }: Event) => {
      if (target instanceof Node && target.contains(area)) place();
    };
    // A page that keeps to what is in sight has moved by the next frame.
    let frame = 0;
    const handleSightChange = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(place);
    };
    const viewport = window.visualViewport;
    place();
    const observer = new ResizeObserver(place);
    observer.observe(area);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", handleScroll, { capture: true, passive: true });
    viewport?.addEventListener("resize", handleSightChange);
    viewport?.addEventListener("scroll", handleSightChange);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      viewport?.removeEventListener("resize", handleSightChange);
      viewport?.removeEventListener("scroll", handleSightChange);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", handleScroll, { capture: true });
      for (const property of ["left", "top", "width", "height"]) style.removeProperty(property);
    };
  }, [editor, area]);
}
