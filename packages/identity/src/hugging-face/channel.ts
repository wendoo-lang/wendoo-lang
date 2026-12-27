/** The channel the pages of one origin tell each other of sign-ins on. */
export function openSignInChannel(): BroadcastChannel {
  return new BroadcastChannel("wendoo-identity");
}
