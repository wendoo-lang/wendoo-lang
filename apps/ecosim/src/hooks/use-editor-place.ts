import { useEffect, useRef, useState } from "react";

/** A window that holds the side panel beside the world, and is not a low one to the brain editor. */
export const ROOM_OVER_WORLD_QUERY = "(width >= 48rem) and (height >= 560px)";

/**
 * Whether the window has room for the brain editor to stand over the world, with
 * the side panel in use beside it. Without, the editor is a dialog. `onChange` is
 * called as this changes, ahead of the render that shows it.
 */
export function useHasRoomOverWorld(onChange: () => void): boolean {
  const [hasRoom, setHasRoom] = useState(() => window.matchMedia(ROOM_OVER_WORLD_QUERY).matches);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  useEffect(() => {
    const query = window.matchMedia(ROOM_OVER_WORLD_QUERY);
    const note = () => {
      onChangeRef.current();
      setHasRoom(query.matches);
    };
    query.addEventListener("change", note);
    return () => query.removeEventListener("change", note);
  }, []);
  return hasRoom;
}

/** The zoom the brain editor first opens at, where 1 is a tile's own size. A finger needs that size. */
export function openingEditorZoom(): number {
  return window.matchMedia("(pointer: coarse)").matches ? 1 : 0.7;
}
