/** Max actors to spawn per archetype per tick to avoid frame spikes. */
export const MAX_SPAWNS_PER_TICK = 3;

/**
 * Namespace persisted brain JSON is qualified with when this app loads it.
 * Brains authored in the ecosim webapp carry unqualified refs, which the
 * loading project's namespace resolves.
 */
export const ECOSIM_RBX_NAMESPACE = "ecosim-rbx";
