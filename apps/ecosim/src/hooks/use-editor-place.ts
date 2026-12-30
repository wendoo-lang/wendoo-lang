import { useEffect, useRef, useState } from "react";

/**
 * What the window has room for:
 *
 * - `beside`: the side panel stands beside the world, and the brain editor over the world
 * - `folded`: the side panel is folded away, and the editor covers the world, which has the whole window
 * - `tight`: the side panel is folded away, and the editor is a dialog
 */
export type WindowRoom = "beside" | "folded" | "tight";

/** The windows of each room but `tight`, which every other window is. A `beside` window meets both. */
export const ROOM_QUERIES = {
  beside: "(width >= 70rem) and (height >= 560px)",
  folded: "(width >= 40rem) and (height >= 560px)",
} as const;

function readWindowRoom(): WindowRoom {
  if (window.matchMedia(ROOM_QUERIES.beside).matches) return "beside";
  return window.matchMedia(ROOM_QUERIES.folded).matches ? "folded" : "tight";
}

/**
 * What the window has room for now. `onChange` is called with the new room and the
 * one before it, ahead of the render that shows it.
 */
export function useWindowRoom(onChange: (room: WindowRoom, previous: WindowRoom) => void): WindowRoom {
  const [room, setRoom] = useState(readWindowRoom);
  const roomRef = useRef(room);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  useEffect(() => {
    const queries = Object.values(ROOM_QUERIES).map((query) => window.matchMedia(query));
    const note = () => {
      const next = readWindowRoom();
      const previous = roomRef.current;
      if (next === previous) return;
      roomRef.current = next;
      onChangeRef.current(next, previous);
      setRoom(next);
    };
    for (const query of queries) query.addEventListener("change", note);
    return () => {
      for (const query of queries) query.removeEventListener("change", note);
    };
  }, []);
  return room;
}

/** The zoom the brain editor first opens at, where 1 is a tile's own size. A finger needs that size. */
export function openingEditorZoom(): number {
  return window.matchMedia("(pointer: coarse)").matches ? 1 : 0.7;
}
