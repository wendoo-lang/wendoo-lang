import type { AppEnvironmentHost } from "@wendoo/bridge-app";
import { logger } from "@wendoo/core/app";
import type { Archetype } from "@/brain/actor";
import { defaultDesiredCounts } from "@/brain/world-definition";
import { DESIRED_COUNTS_KEY, parseDesiredCounts } from "./project-io";

const SAVE_DELAY_MS = 200;

/**
 * The population counts of the open project. A change is saved after a short
 * delay, or at {@link flush}, which also runs when the project is about to
 * close. Call {@link reload} once another project has opened.
 */
export class DesiredCounts {
  private readonly host: Pick<AppEnvironmentHost, "projectManager" | "onProjectUnloading">;
  private readonly reloadedListeners = new Set<() => void>();
  private counts: Record<Archetype, number> = defaultDesiredCounts();
  /** The project the counts were loaded from. */
  private projectId: string | undefined;
  /** Runs while a change waits to be saved. */
  private saveTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(host: Pick<AppEnvironmentHost, "projectManager" | "onProjectUnloading">) {
    this.host = host;
    host.onProjectUnloading(() => void this.flush());
  }

  /** The current count of every archetype, saved or not. */
  get(): Record<Archetype, number> {
    return this.counts;
  }

  /** Set one archetype's count, rounded and held to 0 through 100. */
  set(archetype: Archetype, count: number): void {
    const clamped = Math.max(0, Math.min(100, Math.round(count)));
    this.counts = { ...this.counts, [archetype]: clamped };
    this.discardPending();
    this.saveTimer = setTimeout(() => void this.flush(), SAVE_DELAY_MS);
  }

  /**
   * Save a pending change. It is dropped when the project the counts were
   * loaded from is no longer open. Resolves when the write settles; a failed
   * write is logged and does not reject.
   */
  async flush(): Promise<void> {
    const hasPending = this.saveTimer !== undefined;
    this.discardPending();
    const { projectManager } = this.host;
    if (!hasPending || projectManager.activeProject?.manifest.id !== this.projectId) {
      return;
    }
    try {
      await projectManager.saveAppData(DESIRED_COUNTS_KEY, JSON.stringify(this.counts));
    } catch (error) {
      logger.error("[ecosim] saving the population counts failed", error);
    }
  }

  /** Replace the counts with the open project's stored ones, dropping a pending change, and notify listeners. */
  async reload(): Promise<void> {
    this.discardPending();
    const { projectManager } = this.host;
    const projectId = projectManager.activeProject?.manifest.id;
    let raw: string | undefined;
    try {
      raw = await projectManager.loadAppData(DESIRED_COUNTS_KEY);
    } catch {
      // unreadable data -- fall back to defaults
    }
    this.counts = parseDesiredCounts(raw);
    this.projectId = projectId;
    for (const listener of this.reloadedListeners) {
      listener();
    }
  }

  /** Subscribe to {@link reload}. Returns an unsubscribe function. */
  onReloaded(listener: () => void): () => void {
    this.reloadedListeners.add(listener);
    return () => {
      this.reloadedListeners.delete(listener);
    };
  }

  private discardPending(): void {
    clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
  }
}
