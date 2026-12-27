import { ProfileChip, type ProfileChipProps } from "@wendoo/ui";
import { useMemo, useSyncExternalStore } from "react";
import type { AppIdentity } from "@/services/identity";

/** The profile chip over the app's identity. */
export function ProfileMenu({
  identity,
  disabled,
  align,
}: { identity: AppIdentity } & Pick<ProfileChipProps, "disabled" | "align">) {
  const { current, huggingFace, signInControl } = identity;
  const { staySignedIn } = huggingFace;
  const person = useSyncExternalStore(current.subscribe, current.profile);
  const isStaying = useSyncExternalStore(huggingFace.subscribe, staySignedIn.isOn);
  const attempt = useSyncExternalStore(signInControl.subscribe, signInControl.attempt);
  const choices = useMemo(
    () => signInControl.providers.map(({ id, displayName }) => ({ id, name: displayName })),
    [signInControl]
  );
  return (
    <ProfileChip
      person={person}
      personNote="Your projects stay on this computer."
      choices={choices}
      attempt={attempt}
      staySignedIn={isStaying}
      disabled={disabled}
      align={align}
      onSignIn={signInControl.begin}
      onCancel={signInControl.cancel}
      onSignOut={() => void current.signOut()}
      onStaySignedInChange={staySignedIn.set}
      onFailureSeen={signInControl.dismissFailure}
    />
  );
}
