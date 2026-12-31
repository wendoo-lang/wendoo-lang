import * as React from "react";

import { cn } from "../lib/utils";

/** The grid every list of cards stands in, so that the cards of all lists are one size. */
export function CardGrid(props: React.HTMLAttributes<HTMLUListElement>) {
  return <ul className="grid grid-cols-2 gap-x-3.5 gap-y-6 sm:gap-x-5 md:grid-cols-4" {...props} />;
}

/** One card of a home screen, as an item of its list. Its {@link CardPicture} and {@link CardText} come first, then its {@link CardButton}. */
export function CardFrame({ className, ...props }: React.LiHTMLAttributes<HTMLLIElement>) {
  return <li className={cn("group relative list-none", className)} {...props} />;
}

const PICTURE_CLASSES =
  "block aspect-4/3 w-full rounded-2xl border-2 border-border object-cover transition group-hover:border-ring sm:group-hover:-translate-y-0.5";

/**
 * The framed picture at the top of a card, 4 wide to 3 high: `drawing`, which
 * fills the frame, or else the image at `src`. Without either a block of the
 * same shape stands there, painted by `blankClassName` and holding `children`.
 * Decoration: screen readers, the pointer and the keyboard pass a drawing over.
 */
export function CardPicture({
  src,
  drawing,
  blankClassName,
  children,
}: {
  src: string | undefined;
  drawing?: React.ReactNode;
  blankClassName?: string;
  children?: React.ReactNode;
}) {
  if (drawing !== undefined) {
    return (
      <div aria-hidden="true" inert className={cn(PICTURE_CLASSES, "overflow-hidden")}>
        {drawing}
      </div>
    );
  }
  return src === undefined ? (
    <div aria-hidden="true" className={cn(PICTURE_CLASSES, blankClassName)}>
      {children}
    </div>
  ) : (
    <img src={src} alt="" className={PICTURE_CLASSES} />
  );
}

/**
 * The words under a card's picture: a title of one line, and up to three
 * smaller lines under it. Screen readers pass over the title, which the
 * {@link CardButton} says.
 */
export function CardText({
  title,
  className,
  children,
}: {
  title: string;
  className?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className={cn("mt-3 min-h-18", className)}>
      <div aria-hidden="true" className="truncate text-[1.0625rem] leading-snug font-semibold">
        {title}
      </div>
      <div className="mt-1 line-clamp-3 text-[0.9375rem] leading-snug text-muted-foreground">{children}</div>
    </div>
  );
}

/** The button that covers a whole {@link CardFrame}. Give it an `aria-label`: it holds no text of its own. */
export const CardButton = React.forwardRef<HTMLButtonElement, React.ButtonHTMLAttributes<HTMLButtonElement>>(
  (props, ref) => (
    <button
      ref={ref}
      type="button"
      className="absolute -inset-1 z-0 cursor-pointer rounded-[1.25rem] outline-none focus-visible:ring-2 focus-visible:ring-ring"
      {...props}
    />
  )
);
CardButton.displayName = "CardButton";
