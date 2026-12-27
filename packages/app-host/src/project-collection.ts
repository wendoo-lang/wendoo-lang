/** The stable id of the project collection an app opens when it names no other. */
export const DEFAULT_PROJECT_COLLECTION_ID = "default";

/**
 * The id of the project collection that belongs to one person: `userId` is the
 * permanent id that the sign-in provider `providerId` knows them by.
 */
export function profileProjectCollectionId(providerId: string, userId: string): string {
  return `profile:${providerId}:${userId}`;
}

/** A group of projects stored under one app namespace. */
export interface ProjectCollection {
  /** Stable storage key for this project collection. */
  projectCollectionId: string;
  /** Unix epoch timestamp in milliseconds for record creation. */
  createdAt: number;
}
