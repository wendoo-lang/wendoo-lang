import { useEffect } from "react";
import { toast } from "sonner";
import { watchForLeaving } from "@/services/identity";
import { pageIdentity } from "@/services/page-identity";

/** Long enough to read the notice and go to the provider's site from it. */
const noticeStandsMs = 30_000;

/**
 * Tell the person that they are signed out, wherever that was done, and that the
 * browser is still signed in at the provider. Use it once. The notice goes when
 * somebody signs in.
 */
export function useSignOutNotice(): void {
  useEffect(() => {
    if (!pageIdentity) return;
    const { current, signInControl } = pageIdentity;
    let notice: string | number | undefined;
    const stopWatching = watchForLeaving(current, (left) => {
      const provider = signInControl.providers.find(({ id }) => id === left.providerId);
      if (current.profile() || !provider) return;
      const { displayName, website } = provider;
      notice = toast.info("You are signed out", {
        description: `This browser is still signed in to ${displayName}. On a shared computer, sign out there too.`,
        duration: noticeStandsMs,
        closeButton: true,
        action: { label: `Open ${displayName}`, onClick: () => window.open(website, "_blank", "noopener") },
      });
    });
    const unsubscribe = current.subscribe(() => {
      if (notice === undefined || !current.profile()) return;
      toast.dismiss(notice);
      notice = undefined;
    });
    return () => {
      stopWatching();
      unsubscribe();
    };
  }, []);
}
