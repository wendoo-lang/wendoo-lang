import { type CoreConceptDocMeta, coreConceptDocs } from "@wendoo/core/docs";
import { conceptContent } from "@wendoo/core/docs/en";
import { assistantSectionFromMarkdown } from "../tools/tile-descriptions.js";
import { CATALOG_TEXT_LIMITS, sanitizeCatalogText } from "./sanitize.js";

/** The assistant section of one concept page, as the grammar legend serves it. */
export interface ConceptNote {
  /** The page's registered id. */
  readonly conceptId: string;
  /** The page's registered title, which names the note to the model. */
  readonly title: string;
  /** The page's assistant section, cut to the `conceptNote` limit of {@link CATALOG_TEXT_LIMITS}. */
  readonly note: string;
}

/**
 * The assistant section of each page in `concepts` whose markdown in `content`
 * carries one, read as a tile page's is read by
 * {@link assistantSectionFromMarkdown}, in `concepts` order. A page whose
 * markdown is missing or carries no section is left out.
 *
 * @param content Concept page markdown keyed by each page's `contentKey`.
 */
export function conceptNotes(
  concepts: readonly CoreConceptDocMeta[],
  content: Readonly<Record<string, string>>
): ConceptNote[] {
  const notes: ConceptNote[] = [];
  for (const concept of concepts) {
    const markdown = content[concept.contentKey];
    const section = markdown === undefined ? undefined : assistantSectionFromMarkdown(markdown);
    if (section === undefined) continue;
    const note = sanitizeCatalogText(section, CATALOG_TEXT_LIMITS.conceptNote);
    notes.push({ conceptId: concept.id, title: concept.title, note });
  }
  return notes;
}

/** The {@link conceptNotes} of core's concept pages, in English and manifest order. */
export function coreConceptNotes(): ConceptNote[] {
  return conceptNotes(coreConceptDocs, conceptContent);
}
