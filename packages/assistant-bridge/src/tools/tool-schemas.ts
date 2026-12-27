import { CoreLiteralFactoryId, mkLiteralFactoryTileId } from "@wendoo/core/brain";
import { z } from "zod";
import { stableJson } from "./stable-json.js";

/**
 * The rule side a tile sits on, in the spelling the model reads and writes.
 * Maps to core's numeric `RuleSide` at the bridge boundary.
 */
const ruleSideSchema = z.enum(["when", "do"]);

/** {@link ruleSideSchema} as a type. */
export type RuleSideName = z.infer<typeof ruleSideSchema>;

/**
 * The trigger mode a rule carries, in the spelling the model reads and writes,
 * matching core's `RuleTriggerMode`. Carried on every operation that makes a
 * rule or changes one's mode.
 */
const ruleTriggerSchema = z
  .enum(["when", "otherwise", "then"])
  .describe(
    '"when" is WHEN and the default, "otherwise" ELSE, "then" THEN. The first rule at a level takes only "when".'
  );

/** {@link ruleTriggerSchema} as a type. */
export type RuleTriggerName = z.infer<typeof ruleTriggerSchema>;

/** The id a tool names a rule by: the rule's own durable id. */
const ruleIdSchema = z.string().describe("The rule's ruleId, never its line.");

/** The id an editor command names a rule by: a durable id, or `#N` for the rule an earlier command of its call made. */
const commandRuleIdSchema = z.string().describe('The rule\'s ruleId, never its line, or "#N".');

/**
 * Commands one `propose_edit` call may carry. A call over this is refused by
 * the tool's own schema, before any command runs.
 */
export const maxBatchCommands = 24;

/**
 * Tiles one `placeTiles` run may carry. A run over this is refused by the
 * tool's own schema, before any tile is placed.
 */
export const maxPlacedTiles = 12;

/** The form a batch command names a rule an earlier command in the same batch created. */
const batchRulePattern = /^#(\d+)$/;

/** The form a batch command names the page tile of a page an earlier command in the same batch created. */
const batchPageTilePattern = /^#(\d+)\.page$/;

/**
 * The index of the batch command that creates the rule `ruleId` names. Returns
 * `undefined` for a durable rule id.
 */
export function batchRuleIndex(ruleId: string): number | undefined {
  const matched = batchRulePattern.exec(ruleId);
  return matched ? Number(matched[1]) : undefined;
}

/**
 * The index of the batch command whose page `tileId` names the page tile of.
 * Returns `undefined` for any other tile id.
 */
export function batchPageTileIndex(tileId: string): number | undefined {
  const matched = batchPageTilePattern.exec(tileId);
  return matched ? Number(matched[1]) : undefined;
}

/** Input of `read_project`: the whole document, with nothing to select. */
const readProjectInputSchema = z.object({});

/** Input of `read_catalog`. */
const readCatalogInputSchema = z.object({
  filter: z.string().optional().describe("Text to find in a tile's id, label, kind or description, in any case."),
});

/**
 * Libraries one `offer_libraries` call may present. A call naming more is
 * refused by the tool's own schema, before any card is presented.
 */
export const maxOfferedLibraries = 3;

/** Input of `offer_libraries`. */
const offerLibrariesInputSchema = z.object({
  coordinates: z
    .array(z.string().min(1))
    .min(1)
    .max(maxOfferedLibraries)
    .describe(
      "The <owner>/<repo> coordinates, exactly as read_libraries gives them, in the order the cards should stand."
    ),
});

/** Input of `read_libraries`. */
const readLibrariesInputSchema = z.object({
  filter: z.string().optional().describe("Text to find in a library's coordinate, name or description, in any case."),
});

/** Input of `suggest_tiles`: one question about a position, discriminated by `mode`. */
const suggestTilesInputSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("insert"),
    ruleId: ruleIdSchema,
    side: ruleSideSchema,
    position: z.number().int().min(0).optional().describe("Index to insert at; the end of the side when left out."),
  }),
  z.object({
    mode: z.literal("replace"),
    ruleId: ruleIdSchema,
    side: ruleSideSchema,
    position: z.number().int().min(0).describe("Index of the tile to replace."),
  }),
]);

/**
 * One tile an edit names: a tile id on its own, or a factory tile id together
 * with the input it mints its tile from -- `value`, and optionally
 * `displayFormat` and `name`, for a literal factory; `name` for a variable
 * factory. Every `propose_edit` operation that names a tile takes this shape.
 * Inside a batch, the tile id `"#N.page"` names the page tile of the page the
 * batch's own command at index N creates.
 */
export const tileRunEntrySchema = z.union([
  z.string(),
  z.object({
    tileId: z.string(),
    value: z.union([z.string(), z.number(), z.boolean()]).optional(),
    displayFormat: z.string().optional(),
    name: z.string().optional(),
  }),
]);

/** One tile an edit names: a tile id, or a factory tile with its mint input. */
export type TileRunEntry = z.infer<typeof tileRunEntrySchema>;

/** The tile a command places, as both commands that place a single one describe it. */
const commandTileSchema = tileRunEntrySchema.describe("A tile id, or for a factory tile an object with what it mints.");

/** The editor commands `propose_edit` applies, one per `op`. */
const editCommandBranches = [
  z.object({
    op: z.literal("addRule"),
    pageIndex: z.number().int().min(0).describe("The page's pageIndex. The rule goes last on it."),
    trigger: ruleTriggerSchema.optional(),
  }),
  z.object({
    op: z.literal("addChildRule"),
    parentRuleId: commandRuleIdSchema.describe('The rule it goes under, as its last child: a ruleId or "#N".'),
    trigger: ruleTriggerSchema.optional(),
  }),
  z.object({
    op: z.literal("setRuleTrigger"),
    ruleId: commandRuleIdSchema,
    trigger: ruleTriggerSchema,
  }),
  z.object({
    op: z.literal("moveRule"),
    ruleId: commandRuleIdSchema,
    place: z
      .enum(["before", "after", "under"])
      .describe('Where it goes, seen from targetRuleId; "under" makes it that rule\'s last child.'),
    targetRuleId: commandRuleIdSchema.describe('Another rule of the same page: a ruleId or "#N".'),
  }),
  z.object({
    op: z.literal("placeTile"),
    ruleId: commandRuleIdSchema,
    side: ruleSideSchema,
    tileId: commandTileSchema,
    position: z.number().int().min(0).optional().describe("Index to insert at; the end of the side when left out."),
  }),
  z.object({
    op: z.literal("placeTiles"),
    ruleId: commandRuleIdSchema,
    side: ruleSideSchema,
    tileIds: z
      .array(tileRunEntrySchema)
      .min(1)
      .max(maxPlacedTiles)
      .describe("The tiles in order, each written as tileId takes one."),
    position: z
      .number()
      .int()
      .min(0)
      .optional()
      .describe("Index to insert the first tile at; the end of the side when left out."),
  }),
  z.object({
    op: z.literal("replaceTile"),
    ruleId: commandRuleIdSchema,
    side: ruleSideSchema,
    position: z.number().int().min(0).describe("Index of the tile to replace."),
    tileId: commandTileSchema,
  }),
  z.object({
    op: z.literal("deleteTile"),
    ruleId: commandRuleIdSchema,
    side: ruleSideSchema,
    position: z.number().int().min(0).describe("Index of the tile to remove."),
  }),
  z.object({
    op: z.literal("addPage"),
    name: z.string().min(1).optional().describe("A name the person would recognize the page by."),
  }),
  z.object({
    op: z.literal("deleteRule"),
    ruleId: commandRuleIdSchema,
  }),
  z.object({
    op: z.literal("deletePage"),
    pageId: z.string().describe("The page's pageId."),
  }),
] as const;

/** One editor command of `propose_edit`, discriminated by `op`. */
const editCommandSchema = z.discriminatedUnion("op", editCommandBranches);

/** Every `op` that names one editor command. */
const editCommandOps: ReadonlySet<unknown> = new Set(editCommandBranches.map((branch) => branch.shape.op.value));

/** `value` as an object with named properties, or `undefined` for anything else. */
function asRecord(value: unknown): Readonly<Record<string, unknown>> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  return value as Readonly<Record<string, unknown>>;
}

/** The factory that mints a number. */
const numberFactoryTileId = mkLiteralFactoryTileId(CoreLiteralFactoryId.Number);

/** A decimal number written out plainly, such as `30` or `-0.5`. */
const plainNumberPattern = /^-?\d+(\.\d+)?$/;

/** `entry` with the number a number factory mints from read out of a string that spells one. */
function tileAsRead(entry: unknown): unknown {
  const mint = asRecord(entry);
  if (mint?.tileId !== numberFactoryTileId) return entry;
  if (typeof mint.value !== "string" || !plainNumberPattern.test(mint.value)) return entry;
  return { ...mint, value: Number(mint.value) };
}

/** Whether two tile entries name the same tile with the same mint input. */
function sameTile(one: unknown, other: unknown): boolean {
  const [a, b] = [one, other].map((entry) => (typeof entry === "string" ? { tileId: entry } : asRecord(entry)));
  if (!a || !b) return false;
  return ["tileId", "value", "displayFormat", "name"].every((key) => a[key] === b[key]);
}

/**
 * `command` with the tiles it places under the property its `op` takes: a list
 * of one and a single tile stand for each other, and `placeTile` with a longer
 * list is `placeTiles`. `refuse` is given the property to blame when `tileId`
 * and `tileIds` name different tiles. Any other command comes back as sent.
 */
function commandAsRead(
  command: Readonly<Record<string, unknown>>,
  refuse: (keys: string[]) => void
): Readonly<Record<string, unknown>> {
  const { op, tileId: sentTile, tileIds: sentTiles, ...rest } = command;
  if (op !== "placeTile" && op !== "placeTiles" && op !== "replaceTile") return command;
  const tileId = sentTile === null || sentTile === "" ? undefined : tileAsRead(sentTile);
  const tileIds = Array.isArray(sentTiles) ? sentTiles.map(tileAsRead) : undefined;

  if (tileId !== undefined && tileIds !== undefined && tileIds.length > 0) {
    if (tileIds.length > 1 || !sameTile(tileId, tileIds[0])) refuse([op === "placeTiles" ? "tileId" : "tileIds"]);
  }
  if (op === "placeTiles") {
    if (tileIds) return { op, ...rest, tileIds };
    return sentTiles === undefined && tileId !== undefined ? { op, ...rest, tileIds: [tileId] } : command;
  }
  if (tileId !== undefined) return { op, ...rest, tileId };
  if (tileIds?.length === 1) return { op, ...rest, tileId: tileIds[0] };
  return op === "placeTile" && tileIds && tileIds.length > 1 ? { op: "placeTiles", ...rest, tileIds } : command;
}

/** Whether `commands` holds nothing, or just `command` once more, both as they are read. */
function addsNothing(commands: unknown, command: Readonly<Record<string, unknown>>): boolean {
  if (commands === null) return true;
  if (!Array.isArray(commands) || commands.length > 1) return false;
  if (commands.length === 0) return true;
  const [own, listed] = [command, asRecord(commands[0])].map((held) =>
    editCommandSchema.safeParse(held && commandAsRead(held, () => {}))
  );
  return own!.success && listed!.success && stableJson(own!.data) === stableJson(listed!.data);
}

/**
 * `sent` in the form {@link proposalSchema} takes: a command sent on its own as
 * a list of one, and every command read by {@link commandAsRead}. A list may
 * come with the `op` "batch"; any other `op` beside it is refused, unless it is
 * that of a command and the list holds nothing but that command. A command
 * inside the list carries no `commands` of its own except on the same terms.
 */
function proposalAsRead(sent: unknown, ctx: z.RefinementCtx): unknown {
  const read = (held: unknown, path: (string | number)[]): unknown => {
    const command = asRecord(held);
    if (!command || !editCommandOps.has(command.op)) return held;
    const refuse = (keys: string[]): void => {
      ctx.addIssue({ code: "unrecognized_keys", keys, path, input: command });
    };
    const { commands, ...own } = command;
    if (commands !== undefined && !addsNothing(commands, own)) refuse(["commands"]);
    return commandAsRead(own, refuse);
  };
  const call = asRecord(sent);
  if (!call) return sent;
  const isList = call.op === "batch" || (call.op === undefined && "commands" in call);
  if (!isList) {
    if ("commands" in call && !editCommandOps.has(call.op)) {
      ctx.addIssue({ code: "unrecognized_keys", keys: ["op"], path: [], input: call });
      return call;
    }
    return { commands: [read(call, [])] };
  }
  const { commands } = call;
  return { commands: Array.isArray(commands) ? commands.map((held, at) => read(held, ["commands", at])) : commands };
}

/** The commands of one proposal, in the one shape the model is offered. */
const proposalSchema = z.object({
  commands: z
    .array(editCommandSchema)
    .min(1)
    .max(maxBatchCommands)
    .describe('Run in order. "#N" names the rule that the command at index N, counted from 0, made.'),
});

/**
 * Input of `propose_edit`. Parsing it is what turns a call as the model wrote
 * it into the proposal every reader works from: the list of its commands, where
 * a command sent on its own is a list of one, and a tile stands under the
 * property its command takes. Read a call's input through this schema before
 * pairing its commands with their outcomes.
 */
const proposeEditInputSchema = z.preprocess(proposalAsRead, proposalSchema);

/** Input of `compile`: the whole brain, with nothing to select. */
const compileInputSchema = z.object({});

/**
 * One scripted percept of a `simulate` scenario: a value of `kind`, delivered
 * before think `at`. The kind is checked against the target's registered kinds
 * when the call runs, never here. It parses to the `ScenarioInput` shape a
 * target adapter reads.
 */
export const scenarioInputSchema = z.object({
  kind: z.string().min(1).describe("What to deliver, from the input kinds this target reads."),
  at: z.number().int().min(0).describe("Zero-based think this input is applied before."),
  value: z
    .union([z.number(), z.boolean(), z.string()])
    .describe("What the kind is set to; a level holds until another entry of the same kind changes it."),
});

/** Input of `simulate`: a scenario to stage and how many thinks to run. */
const simulateInputSchema = z.object({
  scenario: z
    .object({
      seed: z.number().int().describe("Seed for every random choice the run makes."),
      subject: z.string().describe("Population role the brain under study drives, from the scenario catalog."),
      inputs: z.array(scenarioInputSchema).optional().describe("Percepts to script into the run; omit to script none."),
    })
    .describe("Staged world description; the run is a bounded, deterministic rehearsal."),
  thinks: z
    .number()
    .int()
    .min(1)
    .max(5000)
    .describe(
      "Number of fixed-step thinks to run; an action that takes time to play out needs many of them to finish, so size the run to what the brain does."
    ),
});

/** Every tool input schema, keyed by tool name. */
export const toolInputSchemas = {
  compile: compileInputSchema,
  offer_libraries: offerLibrariesInputSchema,
  propose_edit: proposeEditInputSchema,
  read_catalog: readCatalogInputSchema,
  read_libraries: readLibrariesInputSchema,
  read_project: readProjectInputSchema,
  simulate: simulateInputSchema,
  suggest_tiles: suggestTilesInputSchema,
} as const;

/** Name of one bridge tool. */
export type ToolName = keyof typeof toolInputSchemas;

/** Parsed input of the tool named `N`. */
export type ToolInput<N extends ToolName> = z.infer<(typeof toolInputSchemas)[N]>;

/** One editor command of a parsed `propose_edit` input, discriminated by `op`. */
export type ProposeEditInput = z.infer<typeof editCommandSchema>;

/** Parsed input of `propose_edit`: an ordered run of editor commands. */
export type ProposeEditBatchInput = ToolInput<"propose_edit">;

/** What each tool does and what a caller has to know to use it. */
const toolDescriptions: Record<ToolName, string> = {
  compile: "Build the whole brain and return its diagnostics.",
  offer_libraries:
    "Show the person a card to add each of these libraries from. A coordinate comes back `listed`, and its card stands at the end of your message, or `unknown`, with no card and a code saying why.",
  propose_edit: `Change the brain. This is the only way to. The commands run in order as one edit: only the brain they leave is judged, all of them land or none do, and one undo takes them all back.

An edit is refused when it leaves a problem the brain did not have before. The answer then holds the diagnostic \`code\` and what it is about. A command that cannot run at all is refused with an \`error\`, what it \`named\`, and its \`commandIndex\`. A refused edit changes nothing, so send all its commands again, corrected.

Put in one call what only works together. An expression has to be finished: place an operator, an opening parenthesis, \`not\` or a parameter in the same call as the tiles that complete it.

A factory tile mints the tile that is placed. Write it as an object: \`tileId\` and \`value\` for a literal, \`tileId\` and \`name\` for a variable. A literal may take a \`name\` to read by, and must when its value is not readable in itself, such as a drawing. A number may take a \`displayFormat\`: default, percent, percent:N, fixed:N, thousands, time_seconds, time_seconds:N, time_ms or time_ms:N, where N is the number of decimals.

addPage puts a page last, with one empty rule on it. "#N" names that rule, and "#N.page" is the page's own tile, to place after switch-page.

deleteRule and moveRule take the rules nested under theirs along. Move a rule instead of deleting it and building it again: it keeps its ruleId.

Before deletePage, change every other rule that switches to that page; the same call will do. The pages after it move down one pageIndex. A brain keeps at least one page.`,
  read_catalog:
    "List the tiles this brain can use: what each does, its arguments, and where it may stand. `environment` holds the tiles this world installs, `document` the pages, variables and literals this brain made. A group with no match is left out.",
  read_libraries:
    "List the libraries the person can add to this project: what each adds, and whether it is installed. The tiles of an installed one are in read_catalog. Those of any other cannot be read until the person adds it.",
  read_project:
    "Read the brain as it stands: its pages, their rules, and the tiles on each side of a rule. Call it when the brain may have changed since you last saw it.",
  simulate:
    "Run the compiled brain in a bounded rehearsal and return what happened: which rules fired, what their WHEN evaluated to, which actions ran, and how the state of the thing changed. Call before claiming the brain does something. A call reported as pending had not finished when the run ended: run more thinks before concluding anything from what did not appear.",
  suggest_tiles:
    "List the tiles that fit at one position of a rule side. Only the tiles before the position are read. `insert` asks for a tile to put in there, `replace` for one to put in place of the tile there. Call it when you are not certain that a tile fits. A tile offered may leave the expression unfinished, or the tiles behind it wrong: complete or change those in the same propose_edit call.",
};

/** JSON Schema draft the tool definitions are emitted in. */
const jsonSchemaTarget = "draft-2020-12" as const;

/** One bridge tool as the model is offered it. */
export interface ToolDefinition {
  readonly name: ToolName;
  readonly description: string;
  /** JSON Schema of the tool's input, with no additional properties permitted. */
  readonly inputSchema: Readonly<Record<string, unknown>>;
}

/** One object branch of a union input schema. */
interface SchemaBranch {
  readonly properties?: Record<string, unknown>;
  readonly required?: readonly string[];
}

/** The property every branch fixes to a constant, which selects the branch. */
function discriminatorOf(branches: readonly SchemaBranch[]): string | undefined {
  const first = branches[0]?.properties ?? {};
  return Object.keys(first).find((name) =>
    branches.every((branch) => typeof (branch.properties?.[name] as { const?: unknown })?.const === "string")
  );
}

/** The properties `branch` takes besides `discriminator`, in schema order, those it can do without marked `?`. */
function takenProperties(branch: SchemaBranch, discriminator: string): string[] {
  return branchProperties(branch, discriminator).map((name) => (branch.required?.includes(name) ? name : `${name}?`));
}

/** Property names `branch` accepts besides `discriminator`, in schema order. */
function branchProperties(branch: SchemaBranch, discriminator: string): string[] {
  return Object.keys(branch.properties ?? {}).filter((name) => name !== discriminator);
}

/** The discriminator value `branch` fixes. */
function branchValue(branch: SchemaBranch, discriminator: string): string {
  return (branch.properties?.[discriminator] as { const: string }).const;
}

/**
 * How `property` reads across every branch that both names and describes it: the
 * shared wording when they agree, and one `value: wording` clause per branch
 * when they differ, so a property meaning different things under different
 * discriminator values says so. `undefined` when no branch describes it.
 */
function mergedDescription(
  branches: readonly SchemaBranch[],
  discriminator: string,
  property: string
): string | undefined {
  const described = branches.flatMap((branch) => {
    const { description } = (branch.properties?.[property] as { description?: string } | undefined) ?? {};
    return description === undefined ? [] : [{ value: branchValue(branch, discriminator), description }];
  });
  if (described.length === 0) return undefined;
  const wordings = new Set(described.map((entry) => entry.description));
  if (wordings.size === 1) return described[0]!.description;
  return described.map((entry) => `${entry.value}: ${entry.description}`).join(" ");
}

/**
 * Flatten a union of object branches into one object schema: the discriminator
 * becomes an enum whose description names the properties each value takes, with
 * a question mark after one that may be left out, and every other property is
 * merged in, left optional, and described across every branch that names it.
 */
function flattenUnion(branches: readonly SchemaBranch[], discriminator: string): Record<string, unknown> {
  const properties: Record<string, unknown> = {
    [discriminator]: {
      type: "string",
      enum: branches.map((branch) => branchValue(branch, discriminator)),
      description: branches
        .map(
          (branch) => `${branchValue(branch, discriminator)} takes ${takenProperties(branch, discriminator).join(", ")}`
        )
        .join("; "),
    },
  };
  for (const branch of branches) {
    for (const name of branchProperties(branch, discriminator)) {
      if (name in properties) continue;
      const shape = branch.properties?.[name] as Record<string, unknown>;
      const description = mergedDescription(branches, discriminator, name);
      properties[name] = flattenedShape(description === undefined ? shape : { ...shape, description });
    }
  }
  return { type: "object", properties, required: [discriminator], additionalProperties: false };
}

/**
 * `shape` with every union of object branches it holds advertised flattened,
 * at its top, in its properties and as an array's items. A shape holding no
 * such union comes back unchanged.
 */
function flattenedShape(shape: Record<string, unknown>): Record<string, unknown> {
  const { oneOf, ...rest } = shape as { oneOf?: SchemaBranch[] };
  const discriminator = oneOf && discriminatorOf(oneOf);
  if (discriminator) return { ...rest, ...flattenUnion(oneOf, discriminator) };
  const { items, properties } = shape as {
    items?: Record<string, unknown>;
    properties?: Record<string, Record<string, unknown>>;
  };
  return {
    ...shape,
    ...(items ? { items: flattenedShape(items) } : {}),
    ...(properties
      ? { properties: Object.fromEntries(Object.entries(properties).map(([key, held]) => [key, flattenedShape(held)])) }
      : {}),
  };
}

/**
 * The JSON Schema of one tool's input, as an object schema with no union at its
 * top level. A discriminated union is advertised flattened; the tool's own
 * schema still validates the union when the call runs. The draft and the bound
 * of a safe integer are left unsaid.
 */
function inputSchemaOf(name: ToolName): Readonly<Record<string, unknown>> {
  const { $schema: _draft, ...schema } = z.toJSONSchema(toolInputSchemas[name], {
    target: jsonSchemaTarget,
    override: ({ jsonSchema }) => {
      if (jsonSchema.maximum === Number.MAX_SAFE_INTEGER) delete jsonSchema.maximum;
      if (jsonSchema.minimum === Number.MIN_SAFE_INTEGER) delete jsonSchema.minimum;
    },
  });
  return flattenedShape(schema);
}

/**
 * Every bridge tool, in ascending name order. The order and the emitted
 * schemas are byte-stable across a session.
 */
export const toolDefinitions: readonly ToolDefinition[] = (Object.keys(toolInputSchemas) as ToolName[])
  .sort()
  .map((name) => ({
    name,
    description: toolDescriptions[name],
    inputSchema: inputSchemaOf(name),
  }));
