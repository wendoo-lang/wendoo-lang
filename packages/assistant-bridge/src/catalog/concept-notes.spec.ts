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

  test("serves the note of every core concept page carrying one whole, under its page's title", () => {
    const served = new Map(coreConceptNotes().map((entry) => [entry.conceptId, entry]));
    const carrying: string[] = [];
    for (const meta of coreConceptDocs) {
      const section = assistantSectionFromMarkdown(conceptContent[meta.contentKey] ?? "");
      if (section === undefined) continue;
      carrying.push(meta.id);
      assert.ok(section.length <= CATALOG_TEXT_LIMITS.conceptNote, `${meta.id}: ${section.length} characters`);
      assert.equal(served.get(meta.id)?.note, section, meta.id);
      assert.equal(served.get(meta.id)?.title, meta.title, meta.id);
    }
    assert.ok(carrying.length > 0, "some core concept page carries a note");
    assert.deepEqual([...served.keys()], carrying);
  });
});
