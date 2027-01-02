import type { ReactNode } from "react";
import { DocsLink } from "./DocsLink";

const CARD_CLASS =
  "w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md bg-card hover:bg-accent border border-border transition-colors text-left";

/** Props for {@link DocsEntryLink}. */
export interface DocsEntryLinkProps {
  /** Path of the entry's standalone docs page, e.g. "/docs/tiles/<tileId>". */
  href: string;
  /** Opens the entry's detail view inside the panel. */
  onOpen: () => void;
  children: ReactNode;
}

/** Card-shaped {@link DocsLink} for a docs panel entry. */
export function DocsEntryLink({ href, onOpen, children }: DocsEntryLinkProps) {
  return (
    <DocsLink href={href} onOpen={onOpen} className={CARD_CLASS}>
      {children}
    </DocsLink>
  );
}
