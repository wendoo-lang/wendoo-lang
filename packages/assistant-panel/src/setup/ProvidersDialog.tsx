import { Button } from "@wendoo/ui/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@wendoo/ui/ui/dialog";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { KeyView } from "./KeyView";
import { LoadAgain } from "./LoadAgain";
import { ProviderList } from "./ProviderList";
import type { ProviderViewProps } from "./provider-view";
import type { Providers } from "./providers";
import { isReady, keptAccess } from "./providers";
import { ServerView } from "./ServerView";
import { SessionView } from "./SessionView";
import { connectedText, removedText } from "./words";

/** What an app or the panel gives the dialog. */
export interface ProvidersDialogProps {
  providers: Providers;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  /** Id of the provider whose view the dialog opens at. Absent opens it at the list. */
  opensAt?: string | undefined;
  /**
   * Whether it was opened to give the assistant something to run on: what is set
   * up in it then goes in use and closes it, as does choosing a provider while
   * none is in use.
   */
  forUse: boolean;
  /** Why the person cannot sign out of the app now, as they are to read it. Absent while they can. */
  signOutHindrance?: string | undefined;
  /** Draws a provider's guide: trusted markdown with links and nested lists. */
  renderGuide: (markdown: string) => ReactNode;
  /** Take the keyboard as the dialog goes away. */
  onReturnKeyboard: () => void;
}

/**
 * Where the person gives, changes and removes their access to each provider,
 * and chooses the one in use. A modal of its own, over whatever opened it. What
 * is done in it takes effect at once.
 */
export function ProvidersDialog({ isOpen, onOpenChange, onReturnKeyboard, ...body }: ProvidersDialogProps) {
  const leaveView = useRef<(() => boolean) | undefined>(undefined);
  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent
        data-assistant-providers-dialog
        className="flex max-h-[calc(100dvh-var(--keyboard-inset,0px)-var(--viewport-pan,0px)-1rem)] flex-col gap-0 overflow-hidden rounded-2xl p-0 sm:max-w-xl"
        onEscapeKeyDown={(event) => {
          if (leaveView.current?.()) event.preventDefault();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onReturnKeyboard();
        }}
      >
        <DialogBody {...body} leaveView={leaveView} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

/** What stands in the dialog while it is open: the list, or the view of one provider. */
function DialogBody({
  providers,
  opensAt,
  forUse,
  signOutHindrance,
  renderGuide,
  leaveView,
  onClose,
}: Pick<ProvidersDialogProps, "providers" | "opensAt" | "forUse" | "signOutHindrance" | "renderGuide"> & {
  /** Set to what goes back to the list from a view that was opened there, answering whether it did. */
  leaveView: { current: (() => boolean) | undefined };
  onClose: () => void;
}) {
  const state = useSyncExternalStore(providers.subscribe, providers.getState, providers.getState);
  const [viewed, setViewed] = useState(opensAt);
  const [said, setSaid] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const drawn = useRef(viewed);
  const standing = viewed === undefined ? undefined : providers.standing(viewed);
  const name = standing?.listed.displayName ?? "";
  /** Whether connecting in the view gives the assistant what the dialog was opened for. */
  const isInUseUnready = standing !== undefined && standing === state.inUse && !isReady(standing);
  const isAnswer = forUse && (!standing?.access || !state.inUse || (standing.listed.session && isInUseUnready));

  useEffect(() => {
    if (viewed !== undefined) void providers.load(viewed);
  }, [providers, viewed]);

  // What held the keyboard went away with the view before.
  useLayoutEffect(() => {
    if (drawn.current === viewed) return;
    drawn.current = viewed;
    heading.current?.focus();
  }, [viewed]);

  const open = (id: string | undefined, done = ""): void => {
    setViewed(id);
    setSaid(done);
  };

  useEffect(() => {
    leaveView.current = () => {
      if (viewed === undefined || viewed === opensAt) return false;
      setViewed(undefined);
      return true;
    };
    return () => {
      leaveView.current = undefined;
    };
  }, [leaveView, opensAt, viewed]);

  return (
    <>
      <div className="flex shrink-0 items-center gap-3 border-b border-border py-3 pr-12 pl-4">
        {standing && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-assistant-providers-back
            onClick={() => open(undefined)}
          >
            Back
          </Button>
        )}
        <div className="min-w-0">
          <DialogTitle ref={heading} tabIndex={-1} className="outline-none">
            {standing ? name : "Assistant providers"}
          </DialogTitle>
          <DialogDescription className={standing ? "sr-only" : "mt-1.5"}>
            {standing
              ? `${standing.isShared ? "Shared" : "Your"} access to ${name}. What you do here takes effect at once.`
              : "What the assistant runs on. A change takes effect at once, from the assistant's next turn."}
          </DialogDescription>
        </div>
      </div>
      <output className="sr-only">{said}</output>
      {standing ? (
        // A view holds what was typed for the access it opened on, and begins again when that comes, goes or
        // changes hands. The view of a sign-in stands through it, to follow the sign-in begun there.
        <div
          key={
            standing.listed.session
              ? standing.listed.id
              : JSON.stringify([
                  standing.listed.id,
                  keptAccess(standing) !== undefined,
                  standing.isShared,
                  providers.signedInAs(),
                ])
          }
          data-assistant-provider-view={standing.listed.id}
          className="flex min-h-0 grow flex-col overflow-y-auto pt-4 lg:overflow-hidden"
        >
          {standing.provider && (
            <ProviderView
              providers={providers}
              standing={standing}
              provider={standing.provider}
              use={isAnswer === true}
              signOutHindrance={signOutHindrance}
              renderGuide={renderGuide}
              onConnected={() => (isAnswer ? onClose() : open(undefined, connectedText(name)))}
              onRemoved={() =>
                open(undefined, removedText(name, providers.standing(standing.listed.id).access !== undefined))
              }
              onDone={(done) => open(undefined, done)}
            />
          )}
          {!standing.provider && (
            <div className="px-4 pb-4 text-sm">
              {standing.didNotLoad ? (
                <LoadAgain onLoadAgain={() => void providers.load(standing.listed.id)} />
              ) : (
                <p className="text-muted-foreground">Loading...</p>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="min-h-0 overflow-y-auto">
          <ProviderList
            state={state}
            onOpen={(id) => open(id)}
            onUse={(id) => {
              providers.use(id);
              if (forUse && !state.inUse) onClose();
            }}
          />
        </div>
      )}
    </>
  );
}

/** The view of one provider, by how it is reached. */
function ProviderView({
  signOutHindrance,
  ...props
}: ProviderViewProps & Pick<ProvidersDialogProps, "signOutHindrance">) {
  const { access } = props.provider;
  switch (access.kind) {
    case "key":
      return <KeyView {...props} />;
    case "server":
      return <ServerView {...props} server={access} />;
    case "session":
      return (
        props.standing.listed.session && (
          <SessionView {...props} session={props.standing.listed.session} signOutHindrance={signOutHindrance} />
        )
      );
  }
}
