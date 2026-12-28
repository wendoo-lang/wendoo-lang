import type * as React from "react";

import { cn } from "../lib/utils";

/** The grid every list of cards stands in, so that the cards of all lists are one size. */
export function CardGrid(props: React.ComponentProps<"ul">) {
  return <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 md:grid-cols-4" {...props} />;
}

/** The frame every card of a home screen stands in, as an item of its list. Its pictures and words come first, then its {@link CardButton}. */
export function CardFrame({ className, ...props }: React.ComponentProps<"li">) {
  return (
    <li
      className={cn(
        "group relative list-none overflow-hidden rounded-lg border bg-card text-card-foreground shadow-sm transition-all sm:hover:scale-[1.02] sm:hover:shadow-md",
        className
      )}
      {...props}
    />
  );
}

/**
 * The picture at the top of a card, as an image 4 wide to 3 high, whose top
 * and bottom are cut off on a narrow screen. Without `src` a block of the same
 * shape stands there, painted by `blankClassName`. Decoration: screen readers
 * pass it over.
 */
export function CardPicture({ src, blankClassName }: { src: string | undefined; blankClassName?: string }) {
  const shape = "block aspect-video w-full object-cover sm:aspect-4/3";
  return src === undefined ? (
    <div aria-hidden="true" className={cn(shape, blankClassName)} />
  ) : (
    <img src={src} alt="" className={shape} />
  );
}

/**
 * The words under a card's picture, in an area of one height for every card: a
 * title of one line, and up to three small lines under it. Screen readers pass
 * over the title, which the {@link CardButton} says.
 */
export function CardText({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="h-24 p-3">
      <div aria-hidden="true" className="truncate text-sm font-medium">
        {title}
      </div>
      <div className="mt-1 line-clamp-3 text-xs text-muted-foreground">{children}</div>
    </div>
  );
}

/** The button that covers a whole {@link CardFrame}. Give it an `aria-label`: it holds no text of its own. */
export function CardButton(props: React.ComponentProps<"button">) {
  return (
    <button
      type="button"
      className="absolute inset-0 z-0 cursor-pointer rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      {...props}
    />
  );
}
