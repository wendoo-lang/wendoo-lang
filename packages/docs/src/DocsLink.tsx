import type { HTMLAttributes } from "react";
import { useDocsSidebar } from "./DocsSidebarContext";

/** Props for {@link DocsLink}. Any other HTML attribute goes on the rendered element. */
export interface DocsLinkProps extends Omit<HTMLAttributes<HTMLElement>, "onClick" | "onKeyDown"> {
  /** Path of the standalone docs page the link leads to, or undefined when there is none. */
  href: string | undefined;
  /** Shows the link's destination inside the panel. */
  onOpen: () => void;
}

/**
 * A control that leads to another docs page. A plain click calls `onOpen`.
 * With an `href`, and while the provider's `showDocsPageLinks` is true, it is
 * an anchor and modified clicks (ctrl/cmd/shift) follow it; otherwise it is a
 * button with no navigation surface. An anchor with the `tab` role also opens
 * on Space, as a button does.
 */
export function DocsLink({ href, onOpen, ...rest }: DocsLinkProps) {
  const { showDocsPageLinks } = useDocsSidebar();

  if (!showDocsPageLinks || href === undefined) {
    return <button {...rest} type="button" onClick={onOpen} />;
  }

  return (
    <a
      {...rest}
      href={href}
      onClick={(e) => {
        if (!e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0) {
          e.preventDefault();
          onOpen();
        }
      }}
      onKeyDown={(e) => {
        if (rest.role === "tab" && e.key === " ") {
          e.preventDefault();
          onOpen();
        }
      }}
    />
  );
}
