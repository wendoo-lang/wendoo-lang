import { DismissableLayer } from "@radix-ui/react-dismissable-layer";
import { FocusGuards } from "@radix-ui/react-focus-guards";
import { FocusScope } from "@radix-ui/react-focus-scope";
import { hideOthers } from "aria-hidden";
import * as React from "react";
import { RemoveScroll } from "react-remove-scroll";
import { cn } from "../lib/utils";
import {
  DialogPortal,
  KeyboardInsetPublisher,
  kDialogContentClasses,
  kDialogOverlayClasses,
  useInsetSurfaceRef,
} from "./dialog";

/** What holds the page behind a {@link DialogSurface} back. */
export interface DialogSurfaceHold {
  /** Whether the rest of the page is out of reach of the pointer, the keyboard and a screen reader. */
  readonly isModal: boolean;
  /** Whether a dimming backdrop stands behind the surface. */
  readonly hasBackdrop: boolean;
  /** Whether Tab goes from the last control of the surface to its first, and back. */
  readonly keepsTab: boolean;
}

interface DialogSurfaceProps extends Omit<React.HTMLAttributes<HTMLDivElement>, "className"> {
  isOpen: boolean;
  hold: DialogSurfaceHold;
  /** Laid over the look of a dialog, or in place of it with `isBare`. */
  className?: string;
  /** True for a surface with no look, place or motion but what `className` gives it. */
  isBare?: boolean;
  /** Called as the surface comes and is about to take the keyboard; prevent the default to place it yourself. */
  onOpenAutoFocus?: (event: Event) => void;
  /** Called as the surface has gone; prevent the default to place the keyboard yourself. */
  onCloseAutoFocus?: (event: Event) => void;
  /** Called on Escape while nothing opened later takes it. The surface does nothing of its own on the key. */
  onEscapeKeyDown?: (event: KeyboardEvent) => void;
}

/**
 * The content of a `Dialog` that can turn modal and back while it stands, with
 * what it holds kept as it is. Render it inside a `Dialog`, and name and describe
 * it with `aria-labelledby` and `aria-describedby`. It never closes by itself.
 * It carries the published insets, as `DialogContent` does.
 */
export const DialogSurface = React.forwardRef<HTMLDivElement, DialogSurfaceProps>(
  ({ isOpen, hold, isBare = false, className, style, children, ...props }, ref) => {
    const surfaceRef = React.useRef<HTMLDivElement>(null);
    return (
      <DialogPortal>
        <SurfaceBackdrop isOpen={isOpen} hold={hold} surfaceRef={surfaceRef} />
        <SurfaceContent
          ref={ref}
          surfaceRef={surfaceRef}
          isOpen={isOpen}
          hold={hold}
          className={isBare ? className : cn(kDialogContentClasses, className)}
          style={style}
          {...props}
        >
          {children}
        </SurfaceContent>
      </DialogPortal>
    );
  }
);
DialogSurface.displayName = "DialogSurface";

interface SurfacePartProps {
  isOpen: boolean;
  hold: DialogSurfaceHold;
  /** Set to the element of the surface. */
  surfaceRef: React.RefObject<HTMLDivElement | null>;
}

/** The backdrop, which keeps the page from scrolling while the surface is modal. It stands hidden where there is none. */
const SurfaceBackdrop = React.forwardRef<HTMLElement, SurfacePartProps>(({ isOpen, hold, surfaceRef }, ref) => (
  <RemoveScroll
    ref={ref}
    enabled={hold.isModal}
    allowPinchZoom
    shards={[surfaceRef]}
    {...{ "data-state": isOpen ? "open" : "closed", "aria-hidden": true, hidden: !hold.hasBackdrop }}
    className={cn(kDialogOverlayClasses, !hold.hasBackdrop && "hidden")}
    style={{ pointerEvents: "auto" }}
  >
    {null}
  </RemoveScroll>
));
SurfaceBackdrop.displayName = "SurfaceBackdrop";

const SurfaceContent = React.forwardRef<HTMLDivElement, SurfacePartProps & DialogSurfaceProps>(
  (
    { isOpen, hold, surfaceRef, onOpenAutoFocus, onCloseAutoFocus, onEscapeKeyDown, style, children, ...props },
    ref
  ) => {
    const { isModal, keepsTab } = hold;
    const insetSurfaceRef = useInsetSurfaceRef(ref);
    const setSurface = React.useCallback(
      (node: HTMLDivElement) => {
        surfaceRef.current = node;
        const release = insetSurfaceRef(node);
        return () => {
          surfaceRef.current = null;
          if (typeof release === "function") release();
        };
      },
      [insetSurfaceRef, surfaceRef]
    );

    // A menu or a dialog opened from the surface stands after it and stays in reach.
    React.useEffect(() => {
      const surface = surfaceRef.current;
      if (!isModal || surface === null) return;
      const openedLater = [...document.body.children].filter(
        (element) => (surface.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
      );
      return hideOthers([surface, ...openedLater]);
    }, [isModal, surfaceRef]);

    // Coming in is for the opening alone, and turning from bare to a dialog is none.
    const [openedAs] = React.useState(hold);
    const hasTurned = React.useRef(false);
    if (openedAs.hasBackdrop !== hold.hasBackdrop) hasTurned.current = true;

    return (
      <>
        {isModal && <FocusGuards />}
        <FocusScope
          asChild
          loop={keepsTab}
          trapped={isModal && isOpen}
          onMountAutoFocus={onOpenAutoFocus}
          onUnmountAutoFocus={onCloseAutoFocus}
        >
          <DismissableLayer
            ref={setSurface}
            role="dialog"
            data-state={isOpen ? "open" : "closed"}
            disableOutsidePointerEvents={isModal && isOpen}
            onEscapeKeyDown={onEscapeKeyDown}
            style={{ ...style, ...(hasTurned.current && isOpen && { animationName: "none" }) }}
            {...props}
          >
            <KeyboardInsetPublisher />
            {children}
          </DismissableLayer>
        </FocusScope>
      </>
    );
  }
);
SurfaceContent.displayName = "SurfaceContent";
