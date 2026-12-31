import { type ReactNode, useEffect, useRef, useState } from "react";
import { cn } from "../lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import { kRuleChromeLayer } from "./editor-layers";
import { keyboardIsUnheld } from "./page-grid-selection";
import { kEditorPopupAttribute } from "./rule-elements";
import type { TileBadge } from "./tile-badges";

/** What every corner badge of a tile or a capsule wears, but for its corner and its colors. A finger is given some room above it, where no other badge stands. */
const kBadgeClasses = `absolute -top-1.5 ${kRuleChromeLayer} flex h-6 w-6 cursor-pointer items-center justify-center rounded-full border shadow-md pointer-events-auto pointer-coarse:before:absolute pointer-coarse:before:-inset-x-0.5 pointer-coarse:before:-top-3 pointer-coarse:before:-bottom-1`;

/** The classes of the badge at the top left corner of an action that may take time. */
export const kTimedBadgeClasses = `${kBadgeClasses} -left-1.5 bg-brain-timed border-brain-timed-ink text-brain-timed-ink`;

/**
 * The classes of a problem badge at the top right corner of a tile or a
 * capsule, by its kind: an "error" badge wears the destructive tokens and a
 * "warning" badge the warn tokens.
 */
export function problemBadgeClasses(kind: TileBadge["type"]): string {
  const look =
    kind === "error"
      ? "bg-destructive border-destructive text-destructive-foreground"
      : "bg-brain-warn border-brain-warn-edge text-brain-warn-ink";
  return `${kBadgeClasses} -right-1.5 ${look}`;
}

/** What a press on a badge does in place of showing the badge's message, and how it reads. */
export interface BadgeAction {
  readonly label: string;
  readonly run: () => void;
}

interface BrainBadgeProps {
  /** The badge's own shape and colour, which the call site owns. */
  readonly className: string;
  /** What the badge reports: its accessible name, and what its pop-up says. */
  readonly message: string;
  /** What a press does instead of holding the pop-up open. The accessible name then ends with its label. */
  readonly action?: BadgeAction | undefined;
  /** 0 while the cell that the badge stands on has the page's tab stop, so that Tab goes on from there to the badge, and -1 otherwise. */
  readonly tabIndex?: number | undefined;
  /** The glyph the badge carries. */
  readonly children: ReactNode;
}

/**
 * A corner badge on a rule's tile or capsule: a button carrying `message` as its
 * accessible name. The message shows in a small pop-up under it while the mouse
 * rests on the badge, and after a press until the next press or Escape. The
 * pop-up has the keyboard from the press on, and gives it back to what held it.
 *
 * Stand it beside the control it belongs to, never inside it.
 */
export function BrainBadge({ className, message, action, tabIndex, children }: BrainBadgeProps) {
  const [isHovered, setIsHovered] = useState(false);
  const [isPressed, setIsPressed] = useState(false);
  const popupRef = useRef<HTMLDivElement>(null);
  const holderRef = useRef<Element | null>(null);

  // A press finds the pop-up shown already where the mouse has rested on the badge.
  useEffect(() => {
    if (isPressed) popupRef.current?.focus({ preventScroll: true });
  }, [isPressed]);

  const press = () => {
    setIsHovered(false);
    if (action !== undefined) {
      action.run();
      return;
    }
    if (!isPressed) holderRef.current = document.activeElement;
    setIsPressed(!isPressed);
  };

  return (
    <Popover
      open={isHovered || isPressed}
      onOpenChange={(isOpen) => {
        if (isOpen) return;
        setIsHovered(false);
        setIsPressed(false);
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          data-brain-badge=""
          className={className}
          tabIndex={tabIndex}
          aria-label={action === undefined ? message : `${message} ${action.label}`}
          aria-haspopup={false}
          aria-expanded={action === undefined ? isPressed : undefined}
          onPointerEnter={(event) => {
            if (event.pointerType === "mouse") setIsHovered(true);
          }}
          onPointerLeave={() => setIsHovered(false)}
          // The keyboard stays with what holds it until the pop-up takes it.
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => {
            // The trigger's own toggle would close what the mouse has opened.
            event.preventDefault();
            press();
          }}
        >
          {children}
        </button>
      </PopoverTrigger>
      <PopoverContent
        ref={popupRef}
        {...{ [kEditorPopupAttribute]: "" }}
        data-brain-badge-popup=""
        role="note"
        side="bottom"
        align="start"
        alignOffset={-7}
        sideOffset={8}
        collisionPadding={8}
        className={cn(
          "w-57.5 rounded-xl rounded-tl-sm border-brain-pill-edge bg-brain-pill px-3.5 py-3 text-sm leading-normal font-medium text-brain-pill-ink shadow-xl",
          !isPressed && "pointer-events-none"
        )}
        onOpenAutoFocus={(event) => {
          if (!isPressed) event.preventDefault();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const { current: holder } = holderRef;
          holderRef.current = null;
          if (holder instanceof HTMLElement && holder.isConnected && keyboardIsUnheld()) {
            holder.focus({ preventScroll: true });
          }
        }}
      >
        {message}
      </PopoverContent>
    </Popover>
  );
}
