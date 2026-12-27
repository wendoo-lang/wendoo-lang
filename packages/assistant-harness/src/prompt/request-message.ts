import type { CatalogTile, CatalogView, ProjectView } from "@wendoo/assistant-bridge";
import { CatalogScope, catalogDigest, catalogTilesInScope } from "@wendoo/assistant-bridge";
import type { TurnEnding } from "../conversation/turn-events.js";
import type { TextBlock, UserMessage } from "../transport/model-transport.js";

/** What opens a turn. */
export type ConversationRequest =
  /** The person's words. Must not be blank. */
  | { readonly kind: "text"; readonly text: string }
  /** The person added a library the assistant offered, by `<owner>/<repo>` coordinate, and said nothing. */
  | { readonly kind: "library-added"; readonly coordinate: string };

/** The tiles a model has been told the target offers: each one's catalog line, by tile id. */
export type StatedTiles = ReadonlyMap<string, string>;

/** What the message of one request is written from. */
export interface RequestFacts {
  readonly request: ConversationRequest;
  /** The brain as it stands. */
  readonly project: ProjectView;
  readonly catalog: CatalogView;
  /** The target's tiles as the conversation last stated them. */
  readonly stated: StatedTiles;
  /** How the turn before this one ended; absent for the first. */
  readonly previousEnding?: TurnEnding;
}

/** What the model is told of a turn that ended before its final message. */
const endingNotes: Readonly<Record<Exclude<TurnEnding["kind"], "finished">, string>> = {
  stopped: "the person stopped it",
  "person-took-over": "the person changed the brain while you worked; build on what they changed",
  "gave-up": "it was going nowhere",
  failed: "the service failed",
};

/** The catalog lines of `tiles` by tile id, without the tiles the editor hides. */
export function tileLines(tiles: readonly CatalogTile[]): StatedTiles {
  const listed = tiles.filter((tile) => !tile.hidden);
  return new Map(listed.map((tile) => [tile.tileId, catalogDigest([tile]).text]));
}

/** What changed from `stated` to `current`, or `undefined` when nothing did. */
function catalogNotice(stated: StatedTiles, current: StatedTiles): string | undefined {
  const added = [...current].filter(([tileId, line]) => stated.get(tileId) !== line).map(([, line]) => line);
  const gone = [...stated.keys()].filter((tileId) => !current.has(tileId));
  if (added.length === 0 && gone.length === 0) return undefined;
  return [
    "[catalog] The tiles available have changed since they were last listed.",
    ...(added.length > 0 ? ["New, or described differently now:", ...added] : []),
    ...(gone.length > 0 ? ["No longer available:", ...gone] : []),
  ].join("\n");
}

/** The request itself, as the last block of its message. */
function requestText(request: ConversationRequest): string {
  if (request.kind === "text") return request.text;
  return (
    `[added] The person added the library ${request.coordinate} to the project and said nothing else. ` +
    "Carry on with what it brought."
  );
}

/**
 * Write the message that opens a turn: how the last turn ended when it was cut
 * short, which of the target's tiles changed, the brain as it stands with the
 * tiles of its own, and last the request.
 */
export function requestMessage(facts: RequestFacts): UserMessage {
  const { previousEnding } = facts;
  const own = catalogDigest(catalogTilesInScope(facts.catalog, CatalogScope.Document)).text;
  const texts = [
    previousEnding && previousEnding.kind !== "finished"
      ? `[ended] Your last turn ended before its final message: ${endingNotes[previousEnding.kind]}.`
      : undefined,
    catalogNotice(facts.stated, tileLines(catalogTilesInScope(facts.catalog, CatalogScope.Environment))),
    `[brain] The brain as it stands now, as read_project reports it:\n${JSON.stringify(facts.project)}`,
    own ? `[own-tiles] The tiles that belong to this brain, its pages, variables and values:\n${own}` : undefined,
    requestText(facts.request),
  ];
  return {
    role: "user",
    content: texts.filter((text) => text !== undefined).map((text): TextBlock => ({ type: "text", text })),
  };
}
