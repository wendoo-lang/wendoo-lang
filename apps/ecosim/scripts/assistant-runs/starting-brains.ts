import type {
  AuthoringWorkspace,
  EditOutcome,
  ProposeEditInput,
  TargetAdapter,
  TileRunEntry,
} from "@wendoo/assistant-bridge";
import { createAuthoringWorkspace, locateRules, proposeEdit } from "@wendoo/assistant-bridge";
import { createTargetAdapter } from "@/rehearsal/adapter";
import { shippedBrainBytes } from "@/rehearsal/content";
import { sourceRehearsalContent } from "@/rehearsal/source-content";
import { deserializeBrainFromArrayBuffer } from "@/services/brain-persistence";
import { tile } from "./tile-names";

/** One rule of a brain written out here. */
interface WrittenRule {
  readonly when?: readonly TileRunEntry[];
  readonly do: readonly TileRunEntry[];
}

/** A text tile holding `value`. */
const text = (value: string): TileRunEntry => ({ tileId: "tile.lit.factory->string", value });

const wander: WrittenRule = { do: [tile.move, tile.wander] };

/** Small brains, each a list of rules on one page. */
const writtenBrains = {
  wanderer: [wander],
  sprinter: [
    { when: [tile.see, tile.plant], do: [tile.move, tile.toward, tile.quickly, tile.quickly, tile.quickly] },
    { when: [tile.bump, tile.plant], do: [tile.eat] },
    wander,
  ],
  "missed-bite": [
    { when: [tile.see, tile.plant], do: [tile.move, tile.toward] },
    { when: [tile.bump, tile.carnivore], do: [tile.eat] },
    wander,
  ],
  chatterbox: [{ do: [tile.say, text("hi")] }, wander],
  skittish: [{ when: [tile.see, tile.carnivore], do: [tile.move, tile.awayFrom, tile.quickly] }, wander],
  backwards: [
    { when: [tile.see, tile.carnivore], do: [tile.move, tile.toward] },
    { when: [tile.see, tile.plant], do: [tile.move, tile.awayFrom] },
    { when: [tile.bump, tile.plant], do: [tile.eat] },
    wander,
  ],
  guard: [
    { when: [tile.see, tile.carnivore], do: [tile.shoot] },
    { when: [tile.see, tile.herbivore], do: [tile.turn, tile.toward] },
    { when: [tile.bump, tile.herbivore], do: [tile.say, text("hello")] },
  ],
} satisfies Record<string, readonly WrittenRule[]>;

/** The brains the app ships for its three kinds of creature. */
type ShippedBrainName = "carnivore" | "herbivore" | "plant";

/** The brain a request starts from: `empty`, one the app ships, or one written out in this file. */
export type StartingBrainName = "empty" | ShippedBrainName | keyof typeof writtenBrains;

/** Run one editor command on `draft`. Throws when the editor refuses it. */
function edit(draft: AuthoringWorkspace, command: ProposeEditInput): EditOutcome {
  const result = proposeEdit(draft, command);
  if (!result.ok) throw new Error(`a starting brain cannot be written: ${JSON.stringify({ command, result })}`);
  return result;
}

/** Write `rules` into `draft`, an empty brain, the first of them into its one blank rule. */
function write(draft: AuthoringWorkspace, rules: readonly WrittenRule[]): void {
  for (const [index, rule] of rules.entries()) {
    const ruleId =
      index === 0 ? locateRules(draft.brainDef)[0]!.ruleId : edit(draft, { op: "addRule", pageIndex: 0 }).rule!.ruleId;
    if (rule.when) edit(draft, { op: "placeTiles", ruleId, side: "when", tileIds: [...rule.when] });
    edit(draft, { op: "placeTiles", ruleId, side: "do", tileIds: [...rule.do] });
  }
}

/** Opens ecosim brains in Node, each in a workspace of its own as the page would hold it. */
export class BrainShelf {
  private readonly content = sourceRehearsalContent();
  readonly adapter: TargetAdapter = createTargetAdapter(this.content);

  /** A fresh workspace over the starting brain `name`, with nothing to undo. Throws when it does not load. */
  open(name: StartingBrainName): AuthoringWorkspace {
    const draft = createAuthoringWorkspace(this.adapter, "My Creature");
    if (name === "empty") return draft;
    if (name in writtenBrains) {
      write(draft, writtenBrains[name as keyof typeof writtenBrains]);
      return createAuthoringWorkspace(this.adapter, name, { brainJson: draft.brainDef.toJson() });
    }
    const bytes = shippedBrainBytes(this.content.shippedBrains, name);
    const shipped = deserializeBrainFromArrayBuffer(draft.environment, bytes, "ecosim-assistant-runs");
    if (!shipped) throw new Error(`the shipped ${name} brain did not load`);
    return createAuthoringWorkspace(this.adapter, name, { brainJson: shipped.toJson() });
  }
}
