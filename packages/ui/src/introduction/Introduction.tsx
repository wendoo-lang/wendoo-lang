import { Fragment, type ReactNode, useId } from "react";

/** A way on from an {@link Introduction}: an action of the app, or a page that opens in a new tab. */
export type IntroductionLink = { readonly label: string } & (
  | { readonly onSelect: () => void }
  | { readonly href: string }
);

/** Props for {@link Introduction}. */
export interface IntroductionProps {
  headline: string;
  paragraphs: readonly string[];
  links: readonly IntroductionLink[];
  /** What stands beside the text, such as a rule of the app. It is left out at phone width. */
  picture?: ReactNode;
}

const LINK_CLASSES =
  "inline-flex cursor-pointer items-center rounded-sm text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring";

/** What an app's home screen says of the app: a headline and a few lines, with links under them and a picture beside. */
export function Introduction({ headline, paragraphs, links, picture }: IntroductionProps) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="flex flex-wrap items-center justify-between gap-x-8 gap-y-4">
      <div className="min-w-0 flex-1 basis-80 text-sm text-muted-foreground">
        <h2 id={titleId} className="text-lg font-semibold tracking-tight text-foreground">
          {headline}
        </h2>
        {paragraphs.map((paragraph) => (
          <p key={paragraph} className="mt-1.5 max-w-prose">
            {paragraph}
          </p>
        ))}
        <div className="mt-2 flex flex-wrap items-center gap-x-3">
          {links.map((link, index) => (
            <Fragment key={link.label}>
              {index > 0 && (
                <span aria-hidden="true" className="text-border">
                  |
                </span>
              )}
              {"href" in link ? (
                <a href={link.href} target="_blank" rel="noopener noreferrer" className={LINK_CLASSES}>
                  {link.label}
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              ) : (
                <button type="button" onClick={link.onSelect} className={LINK_CLASSES}>
                  {link.label}
                </button>
              )}
            </Fragment>
          ))}
        </div>
      </div>
      {picture && <div className="hidden max-w-full shrink-0 sm:block">{picture}</div>}
    </section>
  );
}
