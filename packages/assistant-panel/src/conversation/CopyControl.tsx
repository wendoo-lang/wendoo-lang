import { useEffect, useState } from "react";
import { HeaderButton } from "../SurfaceFrame";

/** Milliseconds the mark that the conversation went to the clipboard stands for. */
const copiedMarkMs = 1200;

/** The mark the copy control carries: two leaves standing one behind the other, and a tick once taken. */
function CopyGlyph({ copied }: { copied: boolean }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="h-4 w-4"
    >
      {copied ? (
        <path d="M3.5 8.5 6.5 11.5 12.5 4.5" />
      ) : (
        <>
          <rect x="6" y="6" width="7.5" height="8.5" rx="1.5" />
          <path d="M10.5 3.5v-1a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h1" />
        </>
      )}
    </svg>
  );
}

/**
 * The control that puts what `text` answers with on the clipboard, marking
 * itself taken for a moment once it lands. It is unavailable without `text`, and
 * copies nothing where the page reaches no clipboard.
 */
export function CopyControl({ text }: { text: (() => string) | undefined }) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const mark = setTimeout(() => setCopied(false), copiedMarkMs);
    return () => clearTimeout(mark);
  }, [copied]);

  const copy = (): void => {
    const clipboard = typeof navigator === "undefined" ? undefined : navigator.clipboard;
    if (text === undefined || clipboard === undefined) return;
    void clipboard
      .writeText(text())
      .then(() => setCopied(true))
      .catch(() => setCopied(false));
  };

  return (
    <HeaderButton
      data-assistant-export={copied ? "copied" : "ready"}
      disabled={text === undefined}
      onClick={copy}
      label="Copy this conversation"
    >
      <CopyGlyph copied={copied} />
    </HeaderButton>
  );
}
