import type { IdentityProvider, Profile, SignInResult } from "../contract/identity-provider.js";

/** Who the app shows as signed in: one person, or nobody. */
export interface CurrentIdentity {
  /** The same object until the identity changes. */
  profile(): Profile | undefined;
  /** Sign in with `provider` and make it the identity. Call it directly from a click. */
  signInWith(provider: IdentityProvider, signal: AbortSignal): Promise<SignInResult>;
  /** Sign out of every provider. */
  signOut(): Promise<void>;
  /** Called when `profile()` changes. Returns the function that ends the subscription. */
  subscribe(listener: () => void): () => void;
}

/**
 * Creates the app's one identity over all of its identity `providers`. While
 * nobody is the identity, a provider that gains a profile becomes it, and when
 * that provider loses its profile, nobody is. At the start it is the first
 * provider that has a profile.
 */
export function createCurrentIdentity(providers: readonly IdentityProvider[]): CurrentIdentity {
  const listeners = new Set<() => void>();
  const signedIn = new Set(providers.filter((provider) => provider.profile() !== undefined));
  let chosen = providers.find((provider) => signedIn.has(provider));
  let shown = chosen?.profile();

  const tellOfChange = (): void => {
    const profile = chosen?.profile();
    if (profile === shown) return;
    shown = profile;
    for (const listener of [...listeners]) listener();
  };

  for (const provider of providers) {
    provider.subscribe(() => {
      const hasProfile = provider.profile() !== undefined;
      const hasGained = hasProfile && !signedIn.has(provider);
      if (hasProfile) signedIn.add(provider);
      else signedIn.delete(provider);
      if (chosen === provider && !hasProfile) chosen = undefined;
      else if (chosen === undefined && hasGained) chosen = provider;
      tellOfChange();
    });
  }

  return {
    profile: () => shown,
    signInWith: async (provider, signal) => {
      const result = await provider.signIn(signal);
      if (result === "signed-in" && provider.profile() !== undefined) {
        chosen = provider;
        tellOfChange();
      }
      return result;
    },
    signOut: async () => {
      await Promise.all(providers.map((provider) => provider.signOut()));
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
