import { SidePanelTitleContext } from "@wendoo/ui";
import { type ReactNode, useContext, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

/** What moving an element in the document loses, taken down before the move. */
interface Kept {
  /** What holds the keyboard, with the caret where it is a text box. Absent once the move is over. */
  focused?: { readonly element: HTMLElement; readonly caret?: readonly [number, number] } | undefined;
  readonly scrolled: readonly { readonly element: Element; readonly top: number; readonly isAtEnd: boolean }[];
}

/** How far from its end a scroller still counts as being there, in CSS pixels. */
const END_SLACK = 24;

function takeDown(holder: HTMLElement): Kept {
  const active = document.activeElement;
  return {
    focused:
      active instanceof HTMLElement && holder.contains(active)
        ? {
            element: active,
            ...(active instanceof HTMLTextAreaElement && { caret: [active.selectionStart, active.selectionEnd] }),
          }
        : undefined,
    scrolled: [...holder.querySelectorAll("*")]
      .filter(({ scrollTop }) => scrollTop > 0)
      .map((element) => ({
        element,
        top: element.scrollTop,
        isAtEnd: element.scrollHeight - element.scrollTop - element.clientHeight <= END_SLACK,
      })),
  };
}

function putBack({ focused, scrolled }: Kept): void {
  for (const { element, top, isAtEnd } of scrolled) element.scrollTop = isAtEnd ? element.scrollHeight : top;
  focused?.element.focus({ preventScroll: true });
  if (focused?.caret && focused.element instanceof HTMLTextAreaElement) {
    focused.element.setSelectionRange(...focused.caret);
  }
}

interface MovablePlaceProps {
  holder: HTMLElement;
  keptRef: { current: Kept | undefined };
  onTitle: (title: HTMLElement | undefined) => void;
}

/** A place `holder` stands in while this is mounted. */
function MovablePlace({ holder, keptRef, onTitle }: MovablePlaceProps) {
  const placeRef = useRef<HTMLDivElement>(null);
  const title = useContext(SidePanelTitleContext);
  useLayoutEffect(() => {
    placeRef.current?.append(holder);
    if (keptRef.current) putBack(keptRef.current);
    keptRef.current = undefined;
    return () => {
      const kept = takeDown(holder);
      keptRef.current = kept;
      // The keyboard goes on in a place that comes in the same change, and in no later one.
      queueMicrotask(() => {
        kept.focused = undefined;
      });
    };
  }, [holder, keptRef]);
  useLayoutEffect(() => onTitle(title), [onTitle, title]);
  return <div ref={placeRef} className="h-full min-h-0 grow" />;
}

/**
 * The assistant's panel, `content`, for two places of which one stands at a time.
 * Render `panel` once, where it stays, and `place` in the one or the other: the
 * panel moves there with its text, its scroll position and the keyboard, and is not
 * mounted anew. In the brain editor it uses the title row it finds around `place`.
 */
export function useMovableAssistant(content: ReactNode): { readonly panel: ReactNode; readonly place: ReactNode } {
  const [holder] = useState(() => {
    const element = document.createElement("div");
    element.className = "h-full";
    return element;
  });
  const keptRef = useRef<Kept | undefined>(undefined);
  const [title, setTitle] = useState<HTMLElement | undefined>();
  const place = useMemo(() => <MovablePlace holder={holder} keptRef={keptRef} onTitle={setTitle} />, [holder]);
  return {
    panel: createPortal(
      <SidePanelTitleContext.Provider value={title}>{content}</SidePanelTitleContext.Provider>,
      holder
    ),
    place,
  };
}
