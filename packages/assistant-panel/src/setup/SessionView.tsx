import { Button } from "@wendoo/ui/ui/button";
import { useEffect, useId, useRef, useSyncExternalStore } from "react";
import { DeviceSwitch, linkClasses, ProblemNote } from "./fields";
import type { ProviderViewProps } from "./provider-view";
import type { ListedSession } from "./providers";
import { isReady } from "./providers";
import {
  hindranceText,
  providerPage,
  signedOutText,
  signInActionText,
  signInKeptText,
  signInStandingText,
  stoppedText,
} from "./words";

/**
 * The view of a provider reached with the app's sign-in `session`: its guide,
 * and the way to sign in, to sign in again or to give a permission that is
 * missing. Signed in, it is where the person stops using it for the assistant,
 * or signs out. Leaving it leaves a sign-in under way in its window.
 */
export function SessionView({
  onConnected,
  onDone,
  provider,
  providers,
  renderGuide,
  session,
  signOutHindrance,
  standing,
  use,
}: ProviderViewProps & {
  session: ListedSession;
  /** Why the person cannot sign out now, as they are to read it. Absent while they can. */
  signOutHindrance?: string | undefined;
}) {
  const { id, displayName } = standing.listed;
  const { inUse } = providers.getState();
  const hindranceId = useId();
  const isMounted = useRef(true);
  const revokePage = providerPage(provider, "revoke");

  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
      providers.dismissFailedSignIn(id);
    };
  }, [providers, id]);

  const signIn = async (): Promise<void> => {
    const result = await providers.signIn(id);
    if (result !== "signed-in" || !isMounted.current || !isReady(providers.standing(id))) return;
    if (use) providers.use(id);
    onConnected();
  };

  return (
    <>
      {/* On a tall column the guide scrolls and the controls stay in view under it; a short one scrolls as a whole. */}
      <div className="grow px-4 pb-4 lg:min-h-0 lg:overflow-y-auto">
        {standing.access && (
          <div className="mb-4 flex flex-col items-start gap-2 text-sm text-foreground">
            <p>{hindranceText(standing) ?? "You are signed in, and the assistant can use your account."}</p>
            {inUse?.listed.id === id && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-assistant-stop-using
                onClick={() => {
                  providers.stopUsing(id);
                  onDone(stoppedText(displayName));
                }}
              >
                Stop using it for the assistant
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-assistant-sign-out
              disabled={signOutHindrance !== undefined}
              aria-describedby={signOutHindrance === undefined ? undefined : hindranceId}
              onClick={() => {
                void session.signOut();
                onDone(signedOutText(displayName));
              }}
            >
              Sign out
            </Button>
            {signOutHindrance !== undefined && <p id={hindranceId}>{signOutHindrance}</p>}
            <p className="text-muted-foreground">
              Signing out signs you out of this app, not only of the assistant, and clears your conversations with it.
              {revokePage !== undefined && (
                <>
                  {" "}
                  <a href={revokePage} target="_blank" rel="noopener noreferrer" className={linkClasses}>
                    Remove this app's permission at {displayName}
                  </a>
                </>
              )}
            </p>
          </div>
        )}
        {renderGuide(provider.guide.body.en!)}
      </div>
      <div className="flex shrink-0 flex-col gap-3 border-t border-border px-4 py-3">
        <StaySignedInSwitch session={session} />
        {!isReady(standing) && (
          <SignInControls standing={standing} onSignIn={signIn} onCancel={() => providers.cancelSignIn()} />
        )}
      </div>
    </>
  );
}

/** Begins a sign-in, says how it stands, and ends the wait for it. */
function SignInControls({
  standing,
  onSignIn,
  onCancel,
}: Pick<ProviderViewProps, "standing"> & { onSignIn: () => void; onCancel: () => void }) {
  const isWaiting = standing.signIn === "waiting";
  const said = signInStandingText(standing);
  return (
    <div data-assistant-sign-in={standing.signIn ?? ""} className="flex flex-col gap-2">
      <output className="text-sm text-muted-foreground empty:hidden">{standing.signIn !== "failed" && said}</output>
      <ProblemNote>{standing.signIn === "failed" && said}</ProblemNote>
      <div className="flex gap-2">
        <Button type="button" data-assistant-sign-in-begin className="grow" onClick={onSignIn}>
          {isWaiting ? "Start over" : signInActionText(standing)}
        </Button>
        {isWaiting && (
          <Button type="button" variant="outline" data-assistant-sign-in-cancel onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </div>
  );
}

/** The "stay signed in" setting of `session`; nothing where the person is not offered it. */
function StaySignedInSwitch({ session: { access } }: { session: ListedSession }) {
  const setting = access.staySignedIn;
  const read = (): boolean => setting?.isOn() ?? false;
  const isOn = useSyncExternalStore(access.subscribe, read, read);
  if (!setting) return null;
  return (
    <DeviceSwitch
      label="Stay signed in on this device"
      note={signInKeptText(isOn)}
      isOn={isOn}
      onChange={(on) => setting.set(on)}
    />
  );
}
