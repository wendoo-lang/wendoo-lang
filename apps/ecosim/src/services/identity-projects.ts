import { DEFAULT_PROJECT_COLLECTION_ID, profileProjectCollectionId } from "@wendoo/app-host";
import type { Profile } from "@wendoo/identity";

/** The id of the project collection a person works in: their own, or the shared one while nobody is signed in. */
export function projectCollectionIdOf(profile: Profile | undefined): string {
  return profile ? profileProjectCollectionId(profile.providerId, profile.userId) : DEFAULT_PROJECT_COLLECTION_ID;
}
