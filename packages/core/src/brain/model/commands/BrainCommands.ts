import type { ReadonlyList } from "../../../platform/list";
import type { ITileCatalog } from "../../interfaces";
import type { BrainContent, BrainDef, BrainJson } from "../braindef";
import type { BrainCommand } from "./BrainCommand";

/**
 * Command to replace the entire content of a brain with the one `json` saved.
 *
 * The first execute reads `json`. Undo and every later execute swap that
 * content and the one that stood before, so the edits made on either side of
 * the replacement still hold the pages, rules and tiles the brain holds.
 */
export class ReplaceBrainCommand implements BrainCommand {
  /** The content that is not in the brain; undefined before the first execute. */
  private other?: BrainContent;

  constructor(
    private readonly brainDef: BrainDef,
    private readonly json: BrainJson,
    private readonly extraCatalogs?: ReadonlyList<ITileCatalog>
  ) {}

  execute(): void {
    const incoming = this.other ?? this.brainDef.contentFromJson(this.json, this.extraCatalogs);
    this.other = this.brainDef.swapContent(incoming);
  }

  undo(): void {
    if (this.other) this.other = this.brainDef.swapContent(this.other);
  }

  getDescription(): string {
    return "Paste brain";
  }
}
