import type { CurrentIdentity, IdentityProvider } from "@wendoo/identity";
import type { SignInAttempt } from "@wendoo/ui";

/** Begins sign-ins for one screen of the app, and knows how the last one stands. */
export interface SignInControl {
  /** The ways to sign in, in the order the person sees them. */
  readonly providers: readonly IdentityProvider[];
  /**
   * The sign-in that waits, or the last one while its failure is to be shown. One
   * whose window the person seems to have left is not shown, and can still sign
   * them in or fail. The same object until it changes.
   */
  attempt(): SignInAttempt | undefined;
  /** Sign in with the provider `id`, in place of an attempt that waits. Call it directly from a click. */
  begin(id: string): void;
  /** End the wait. */
  cancel(): void;
  /** Stop showing a failure. */
  dismissFailure(): void;
  subscribe(listener: () => void): () => void;
}

/** Creates the control that signs in to `identity` with one of `providers`. */
export function createSignInControl(identity: CurrentIdentity, providers: readonly IdentityProvider[]): SignInControl {
  const listeners = new Set<() => void>();
  let attempt: SignInAttempt | undefined;
  let wait: AbortController | undefined;

  const show = (next: SignInAttempt | undefined): void => {
    if (next === attempt) return;
    attempt = next;
    for (const listener of [...listeners]) listener();
  };

  return {
    providers,
    attempt: () => attempt,
    begin: (id) => {
      const provider = providers.find((each) => each.id === id);
      if (!provider) return;
      wait?.abort();
      const began = new AbortController();
      wait = began;
      show({ choiceId: id, state: "waiting" });
      const result = identity.signInWith(provider, began.signal);
      const unsubscribe = provider.subscribe(() => {
        if (wait === began && !provider.isWaiting()) show(undefined);
      });
      void result.then((result) => {
        unsubscribe();
        if (wait !== began) return;
        wait = undefined;
        show(result === "failed" ? { choiceId: id, state: "failed" } : undefined);
      });
    },
    cancel: () => wait?.abort(),
    dismissFailure: () => {
      if (attempt?.state === "failed") show(undefined);
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
