import type { ProjectPageRef } from "@wendoo/assistant-bridge";
import type { RenderMarkdownReference } from "@wendoo/ui/markdown/SafeMarkdown";
import type { MarkdownSpan } from "@wendoo/ui/markdown/safe-markdown-tokens";
import { MarkdownReferenceForm, parseMarkdownBlocks } from "@wendoo/ui/markdown/safe-markdown-tokens";
import type { BrainPlaces } from "./brain-places";
import { ReferenceChip, ReferenceLink, TileChip } from "./TileChip";
import type { ReadTileLook } from "./tile-visuals";
import { unresolvedTileLook } from "./tile-visuals";

/** What a conversation has seen of the things it names, for the ones the document no longer holds. */
export interface SeenNames {
  /** The word each tile reads by, keyed by tile id. */
  readonly labels: ReadonlyMap<string, string>;
  /** Each page seen, keyed by its durable id. */
  readonly pages: ReadonlyMap<string, ProjectPageRef>;
  /** The number the editor showed for each rule when the rule was last read, keyed by its durable id. */
  readonly ruleLines: ReadonlyMap<string, number>;
}

/** What showing the rule or page `id` in the editor does; `undefined` where the host stands no document holding it. */
export function showing(
  places: BrainPlaces | undefined,
  form: MarkdownReferenceForm,
  id: string
): (() => void) | undefined {
  if (places === undefined) return undefined;
  if (form === MarkdownReferenceForm.Page) {
    return places.hasPage(id) ? () => places.reveal({ pageId: id }) : undefined;
  }
  const placed = places.locateRule(id);
  return placed && (() => places.reveal({ pageId: placed.pageId, ruleId: id }));
}

/**
 * Draws each thing the assistant names in its own words: a tile as its own chip,
 * a rule as a chip of its number, a page as a chip of its name, and words linked
 * to a rule or a page as those words. A rule is numbered from the document the
 * host stands where there is one, and from what the conversation itself has seen
 * where there is not. What the host can show is something the person can tap.
 * Answers `undefined` for a chip of something neither has ever seen, and for
 * linked words the host has nothing to show for.
 */
export function referenceRenderer(
  seen: SeenNames,
  look: ReadTileLook,
  places: BrainPlaces | undefined
): RenderMarkdownReference {
  return ({ form, id, words }) => {
    if (form === MarkdownReferenceForm.Tile) {
      const word = seen.labels.get(id);
      const found = look(id) ?? (word === undefined ? undefined : unresolvedTileLook(word));
      return found === undefined ? undefined : <TileChip tileId={id} look={found} />;
    }
    const show = showing(places, form, id);
    if (words !== undefined) {
      return show && <ReferenceLink form={form} id={id} words={words} onActivate={show} />;
    }
    if (form === MarkdownReferenceForm.Page) {
      const page = seen.pages.get(id);
      return page && <ReferenceChip form={form} id={id} label={page.name} onActivate={show} />;
    }
    const line = places?.locateRule(id)?.line ?? seen.ruleLines.get(id);
    return line === undefined ? undefined : (
      <ReferenceChip form={form} id={id} label={`rule ${line}`} onActivate={show} />
    );
  };
}

/** What `span` reads as in plain words, with what it names by the word it was last seen under. */
function spanWords(span: MarkdownSpan, seen: SeenNames): string {
  if (span.kind !== "reference") return span.text;
  if (span.words !== undefined) return span.words;
  if (span.form === MarkdownReferenceForm.Tile) return seen.labels.get(span.id) ?? "";
  if (span.form === MarkdownReferenceForm.Page) return seen.pages.get(span.id)?.name ?? "";
  const line = seen.ruleLines.get(span.id);
  return line === undefined ? "" : `rule ${line}`;
}

/** The assistant's `message` as one line of plain words. */
export function plainWords(message: string, seen: SeenNames): string {
  return parseMarkdownBlocks(message)
    .flatMap((block) => (block.kind === "list" ? block.items : [block.spans]))
    .map((spans) => spans.map((span) => spanWords(span, seen)).join(""))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}
