/** The stable id of the project collection an app opens when it names no other. */
export const DEFAULT_PROJECT_COLLECTION_ID = "default";

/** A group of projects stored under one app namespace. */
export interface ProjectCollection {
  /** Stable storage key for this project collection. */
  projectCollectionId: string;
  /** Unix epoch timestamp in milliseconds for record creation. */
  createdAt: number;
}
