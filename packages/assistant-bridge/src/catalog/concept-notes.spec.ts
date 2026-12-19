import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { CoreConceptDocMeta } from "@wendoo/core/docs";
import { coreConceptDocs } from "@wendoo/core/docs";
import { conceptContent } from "@wendoo/core/docs/en";
import { assistantSectionFromMarkdown } from "../tools/tile-descriptions.js";
import { conceptNotes, coreConceptNotes } from "./concept-notes.js";
import { CATALOG_TEXT_LIMITS, TRUNCATION_MARKER } from "./sanitize.js";

/** A concept page registered under `id`, its content keyed by the same id. */
function concept(id: string): CoreConceptDocMeta {
  return { id, title: `${id}-title`, tags: [], contentKey: id };
}

/** Markdown of a page holding `section` in an assistant fence after its prose. */
function pageWithSection(section: string): string {
  return `# Page\n\nProse of the page.\n\n\`\`\`assistant\n${section}\n\`\`\`\n`;
}

describe("the concept notes read from concept pages", () => {
  test("reads the section of each page carrying one, in the order the pages are registered", () => {
    const notes = conceptNotes([concept("a"), concept("b"), concept("c"), concept("d")], {
      a: pageWithSection("A-NOTE"),
      b: "# Page\n\nProse with no section.\n",
      c: pageWithSection("C-NOTE-1\n- C-NOTE-2"),
    });

    assert.deepEqual(notes, [
      { conceptId: "a", title: "a-title", note: "A-NOTE" },
      { conceptId: "c", title: "c-title", note: "C-NOTE-1\n- C-NOTE-2" },
    ]);
  });

  test("cuts a section longer than its limit to exactly the limit, marked", () => {
    const [note] = conceptNotes([concept("a")], {
      a: pageWithSection("x".repeat(CATALOG_TEXT_LIMITS.conceptNote + 100)),
    });

    assert.equal(note?.note.length, CATALOG_TEXT_LIMITS.conceptNote);
    assert.ok(note?.note.endsWith(TRUNCATION_MARKER), note?.note);
  });

  test("serves the shaper pages' notes whole, each from its own page", () => {
    const served = new Map(coreConceptNotes().map((entry) => [entry.conceptId, entry]));
    for (const id of ["shapers", "combining-shapers"]) {
      const meta = coreConceptDocs.find((entry) => entry.id === id);
      assert.ok(meta, `core registers the ${id} page`);
      const section = assistantSectionFromMarkdown(conceptContent[meta.contentKey] ?? "");
      assert.ok(section !== undefined, `${id} carries an assistant section`);
      assert.ok(section.length <= CATALOG_TEXT_LIMITS.conceptNote, `${id}: ${section.length} characters`);
      assert.equal(served.get(id)?.note, section);
      assert.equal(served.get(id)?.title, meta.title);
    }
  });
});
