import { assistantBubbleClasses, noteControlClasses } from "../conversation/bubbles";
import type { ProviderStanding } from "../setup/providers";
import { signInActionText, signInStandingText } from "../setup/words";

/** What the person reads while a request waits for them to sign in. */
function heldText(standing: ProviderStanding): string {
  const { access, listed, trouble } = standing;
  const said = signInStandingText(standing);
  if (said !== undefined) return said;
  if (trouble === "needs-permission") return `Before I can start, ${listed.displayName} needs your permission.`;
  return access
    ? `Your ${listed.displayName} sign-in has expired. Sign in again and I will start.`
    : `Sign in with ${listed.displayName} and I will start.`;
}

/**
 * Stands under a request that is held until the person has signed in to the
 * provider of `standing`: the way to sign in, to take the request back, and to
 * another provider.
 */
export function HeldForSignIn({
  standing,
  onSignIn,
  onCancel,
  onChooseProvider,
}: {
  standing: ProviderStanding;
  /** Runs inside the click, so it may open a window. */
  onSignIn: () => void;
  /** End a sign-in that waits, and put the request back in the box. */
  onCancel: () => void;
  onChooseProvider: () => void;
}) {
  return (
    <div data-assistant-held={standing.signIn ?? ""} className="flex w-full flex-wrap items-center gap-2">
      <p className={`${assistantBubbleClasses} text-card-foreground text-sm`}>{heldText(standing)}</p>
      <button type="button" data-assistant-sign-in-begin onClick={onSignIn} className={noteControlClasses}>
        {standing.signIn === "waiting" ? "Start over" : signInActionText(standing)}
      </button>
      <button type="button" data-assistant-sign-in-cancel onClick={onCancel} className={noteControlClasses}>
        Cancel
      </button>
      {standing.signIn !== "waiting" && (
        <button type="button" data-assistant-held-choose onClick={onChooseProvider} className={noteControlClasses}>
          Use another provider
        </button>
      )}
    </div>
  );
}

/**
 * Tells assistive technology what a held request waits for, each time that
 * changes. Keep it mounted whether or not one is held, or its first word goes
 * unheard. `standing` is absent while none is.
 */
export function HeldAnnouncer({ standing }: { standing: ProviderStanding | undefined }) {
  return <output className="sr-only">{standing && heldText(standing)}</output>;
}
