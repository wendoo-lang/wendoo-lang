# @wendoo/assistant-bridge

The open integration contract an Assistant harness drives a Wendoo target
through: the tool surface, its validation and diagnostics, the catalog digest,
the trace summarizer, and the target adapter interface. No prompts, no model
orchestration, no keys -- a harness supplies those.

## Entry points

- `@wendoo/assistant-bridge` -- the tool contract (definitions,
  executors, name/JSON dispatch, the proposal rejection policy), catalog
  serialization, the facts of a target (`TargetFacts`) with the pairing of tile
  documentation (`pairTileDocs`), the trace summarizer, and the `TargetAdapter`
  interface with its contract version and conformance check.
- `@wendoo/assistant-bridge/kit` -- the rehearsal adapter kit: the
  shared implementation of everything target-invariant in a rehearsal adapter.
  Uses no Node builtin.
- `@wendoo/assistant-bridge/kit/node` -- the conformance suite a target runs
  against its own adapter, and the readers of its identity and its tile
  documentation. Node only.
- `@wendoo/assistant-bridge/relay` -- serves the tool calls of a remote service
  over the `@wendoo/assistant-relay` messages.
- `@wendoo/assistant-bridge/testing` -- a fake target adapter over the
  kit, for exercising the tools and the suite without a target. Node only.

## Describing a target

`TargetFacts` is what the tools and a prompt need of a target: its manifest, its
modules and its tile documentation. `createAuthoringWorkspace` builds a workspace
from the last two, and every tool but `simulate` runs on the workspace alone.

`simulate` rehearses a brain in the target's world, so it also takes a
`TargetAdapter`, which is the facts and a way to run that world. Give one to
`executeToolCall` or `serveToolCalls` to serve `simulate` calls; without it they
are refused with `serving_failed`.

## Implementing a rehearsal adapter

A target supplies its modules, its tile documentation, its subjects, and a
world driver -- create a world from a scenario, step it, say whether the
participant under study is still there, tear it down -- and hands them to
`createRehearsalAdapter`. The kit owns the seeded environment, brain
substitution, gate and dispatch observation, the run loop, and run packaging.

The adapter's artifact reports the package it was built from and the contract
version it was built against; a loader cross-checks both, so a stale artifact
fails to load instead of misbehaving. Inject the package name at build time
from the target's own `package.json`.

The kit's API is provisional. It is settled against two world shapes and is
expected to move as a third arrives.
