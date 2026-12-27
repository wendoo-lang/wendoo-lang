import type { IBrainTileDef, ITileCatalog, RuleSide, RuleTriggerMode } from "@wendoo/core/brain";
import { isDisplayFormat, isVariableFactoryTileId, mkPageTileId } from "@wendoo/core/brain";
import { ParseDiagCode } from "@wendoo/core/brain/compiler";
import type { BrainCommand, BrainDef, BrainPageDef, BrainRuleDef, RuleLocation } from "@wendoo/core/brain/model";
import {
  AddPageCommand,
  AddRuleCommand,
  AddTileCommand,
  DeleteRuleCommand,
  IndentRuleCommand,
  InsertRuleCommand,
  InsertTileCommand,
  kMaxBrainPageCount,
  kMaxBrainRuleDepth,
  MoveRuleCommand,
  RemovePageCommand,
  RemoveTileCommand,
  ReplaceTileCommand,
  SetRuleTriggerCommand,
} from "@wendoo/core/brain/model";
import type { BrainTileFactoryDef } from "@wendoo/core/brain/tiles";
import { manufactureLiteralTile, manufactureVariableTile } from "@wendoo/core/brain/tiles";
import { CoreTypeIds } from "@wendoo/core/runtime";
import type { SerializedDiagParams, ToolDiagnostic } from "./diagnostics.js";
import { diagnosticName, toToolDiagnostic } from "./diagnostics.js";
import type { ProjectPageRef, ProjectRule } from "./read-project.js";
import { readRule, rulePlaces } from "./read-project.js";
import { refusalDetail } from "./refusal-detail.js";
import { decideProposal, rejectionParams } from "./rejection-policy.js";
import type { ProposeEditBatchInput, ProposeEditInput, RuleTriggerName, TileRunEntry } from "./tool-schemas.js";
import { batchPageTileIndex, batchRuleIndex } from "./tool-schemas.js";
import type { AuthoringWorkspace, LandedEdit, LandedTiles } from "./workspace.js";
import {
  findPage,
  findPageById,
  findRule,
  findTile,
  ruleIdsByPath,
  rulesNamingTile,
  tileCatalogsOf,
  toRuleSide,
} from "./workspace.js";

/**
 * What one command of a proposal left in, or took out of, the document.
 *
 * A command that added or changed a rule reports it under {@link rule}, read
 * back once the whole proposal stands in the document. A command that removed
 * something reports it as it stood the moment before it went, a rule without its
 * place on the page, and says which kind of thing it was under {@link removed}.
 */
export interface EditOutcome {
  /** The rule the command left standing, or the rule it removed. Absent for a command that removed a page. */
  readonly rule?: ProjectRule;
  /** The page `addPage` minted, or the page `deletePage` removed. Absent for every other command. */
  readonly page?: ProjectPageRef;
  /**
   * The page the rule under {@link EditOutcome.rule} stands on, read as the
   * command left it, or as it stood the moment before a removed rule went.
   * `pageIndex` is that page's position at that moment. Absent for a command
   * that removed a page, and for a rule the document holds on no page.
   */
  readonly onPage?: ProjectPageRef;
  /** What the command took out of the document; absent for a command that added or changed. */
  readonly removed?: "rule" | "page";
}

/** An edit that landed in the document. */
export interface ProposalAccepted extends EditOutcome {
  readonly ok: true;
  /** Command-history depth after the edit; every entry is undoable. */
  readonly historyDepth: number;
}

/** A batch of edits that landed in the document together. */
export interface BatchAccepted {
  readonly ok: true;
  /** What the batch's commands left behind, one per command and in that order. */
  readonly results: readonly EditOutcome[];
  /** Command-history depth after the batch, which the batch raised by one. */
  readonly historyDepth: number;
}

/** An edit the bridge refused, leaving the document untouched. */
export interface ProposalRejected {
  readonly ok: false;
  /** Stable diagnostic code that rejected the edit. */
  readonly code: number;
  /** Core's name for the code, which says what the problem is. */
  readonly name: string;
  /**
   * Machine-readable values that place and describe the refusal: what the
   * rejecting diagnostic reports, the durable id of the rule under `ruleId`,
   * and the `side` and `tileId` a companion diagnostic pins for the same
   * failure when one does.
   */
  readonly params: SerializedDiagParams;
}

/** An edit that never reached validation because the request named something absent. */
export interface ProposalUnresolved {
  readonly ok: false;
  /** What the request ran into. */
  readonly error:
    | "unknown_rule"
    | "unknown_page"
    | "unknown_tile"
    | "position_out_of_range"
    /** A factory tile named without the input it mints from, or with an input it makes no tile of. */
    | "invalid_mint_input"
    /** A mint whose `displayFormat` is outside the format grammar; names the format. */
    | "invalid_display_format"
    /** A mint of a literal with an identity of its own, without the name it has to read by; names the factory tile. */
    | "unnamed_literal"
    /** A parent rule the document cannot nest the new or moved rule under, with what the moved one carries. */
    | "rule_nesting_too_deep"
    /** A move beside or under the moved rule itself or a rule nested under it; names the target. */
    | "target_moves_along"
    /** A move to a rule of another page; names the target. */
    | "target_on_other_page"
    /** A `#N` naming no command of the batch that creates a rule before this one runs. */
    | "unknown_batch_reference"
    /** A document already holding as many pages as a brain may have. */
    | "page_limit_reached"
    /** The only page a brain has left, which cannot be removed. */
    | "last_page"
    /** A page other rules still switch to; {@link referencedBy} names them. */
    | "page_still_referenced";
  /** The rule id, page id, page index, tile id, position, display format, or limit the request ran into. */
  readonly named: string;
  /** Durable ids of the rules still naming what the request asked to remove. */
  readonly referencedBy?: readonly string[];
  /** What is wrong with the mint input, by property, for `invalid_mint_input`. */
  readonly detail?: string;
  /** Every reference the command could have named instead, for `unknown_batch_reference`. */
  readonly available?: readonly string[];
  /** Index in the batch of the command that named it; absent outside a batch. */
  readonly commandIndex?: number;
}

/** Result of one editor command proposed on its own through `proposeEdit`. */
export type ProposalResult = ProposalAccepted | ProposalRejected | ProposalUnresolved;

/** Result of one `propose_edit` call, whether it carries one command or several. */
export type BatchResult = BatchAccepted | ProposalRejected | ProposalUnresolved;

/** Milliseconds an accepted batch waits between replaying one command and the next. */
export const batchReplayStepMs = 120;

/** The operation that places a run of tiles as one transaction. */
type PlaceTilesInput = Extract<ProposeEditInput, { op: "placeTiles" }>;

/** The operation that nests a new rule under an existing one. */
type AddChildRuleInput = Extract<ProposeEditInput, { op: "addChildRule" }>;

/** The operation that puts a rule somewhere else on its page. */
type MoveRuleInput = Extract<ProposeEditInput, { op: "moveRule" }>;

/** A rule under the id every tool addresses it by. */
interface RuleRef {
  readonly ruleId: string;
  readonly rule: BrainRuleDef;
}

/**
 * Nests a new empty rule under `parent` as its last child. The first execute
 * makes the rule and names it through {@link NestRuleCommand.nestedRule}; every
 * later execute nests that same rule again, so its id survives an undo/redo
 * round trip. A document that cannot hold another level under `parent` leaves
 * nothing behind and names no rule. Undoing takes the rule back out.
 */
class NestRuleCommand implements BrainCommand {
  private insert_?: InsertRuleCommand;
  private indent_?: IndentRuleCommand;
  private nested_?: BrainRuleDef;

  constructor(private readonly parent: BrainRuleDef) {}

  execute(): void {
    if (this.insert_ && this.indent_) {
      this.insert_.execute();
      this.indent_.execute();
      return;
    }

    const insert = new InsertRuleCommand(this.parent, "after");
    insert.execute();
    const inserted = insert.insertedRule();
    if (!inserted) return;

    const indent = new IndentRuleCommand(inserted);
    indent.execute();
    if (inserted.ancestor() !== this.parent) {
      indent.undo();
      insert.undo();
      return;
    }

    this.insert_ = insert;
    this.indent_ = indent;
    this.nested_ = inserted;
  }

  undo(): void {
    this.indent_?.undo();
    this.insert_?.undo();
  }

  /** The rule this command nests, or undefined when the document cannot hold it. */
  nestedRule(): BrainRuleDef | undefined {
    return this.nested_;
  }

  getDescription(): string {
    return "Add child rule";
  }
}

/**
 * Gives `trigger` to the rule `resolve` names, which the commands running
 * before this one leave standing. The rule is resolved on the first execute and
 * kept, so undo and every later execute address that same rule; a `resolve`
 * naming none leaves the document untouched.
 */
class SetNewRuleTriggerCommand implements BrainCommand {
  private applied_?: SetRuleTriggerCommand;

  constructor(
    private readonly resolve: () => BrainRuleDef | undefined,
    private readonly trigger: RuleTriggerMode
  ) {}

  execute(): void {
    if (!this.applied_) {
      const rule = this.resolve();
      if (!rule) return;
      this.applied_ = new SetRuleTriggerCommand(rule, this.trigger);
    }
    this.applied_.execute();
  }

  undo(): void {
    this.applied_?.undo();
  }

  getDescription(): string {
    return "Set rule trigger";
  }
}

/**
 * Appends a page and gives it `name` when one is asked for. The first execute
 * makes the page and names it, and names it through {@link MakePageCommand.page};
 * every later execute puts that same page back, so its id, its name, and the
 * rule it opens with survive an undo/redo round trip. A brain that cannot hold
 * another page leaves nothing behind and names no page. Undoing takes the page
 * back out.
 */
class MakePageCommand implements BrainCommand {
  private readonly add_: AddPageCommand;
  private page_?: BrainPageDef;

  constructor(
    private readonly brainDef: BrainDef,
    private readonly name?: string
  ) {
    this.add_ = new AddPageCommand(brainDef);
  }

  execute(): void {
    const before = this.brainDef.pages().size();
    this.add_.execute();
    if (this.page_ !== undefined) return;
    const pages = this.brainDef.pages();
    if (pages.size() !== before + 1) return;
    const page = pages.get(pages.size() - 1) as BrainPageDef;
    if (this.name !== undefined) page.setName(this.name);
    this.page_ = page;
  }

  undo(): void {
    this.add_.undo();
  }

  /** The page this command makes, or undefined when the brain cannot hold another. */
  page(): BrainPageDef | undefined {
    return this.page_;
  }

  getDescription(): string {
    return this.name === undefined ? "Add page" : `Add page "${this.name}"`;
  }
}

/** A place among the rules of one page, by the durable ids of what holds it. */
interface RulePlace {
  readonly pageId: string;
  /** The rule whose children the place is among; absent for a place on the page itself. */
  readonly parentRuleId?: string;
  /** Index among the rules there, counted without the rule that is moving. */
  readonly index: number;
}

/**
 * Moves the rule `ruleId` names from one place on its page to another, with
 * every rule nested under it. The rule and its parents are looked up by id on
 * every execute and undo, because undoing a deletion brings a rule back as
 * another object under the same id. Does nothing when an id names nothing.
 */
class MoveRuleByIdCommand implements BrainCommand {
  constructor(
    private readonly brainDef: BrainDef,
    private readonly ruleId: string,
    private readonly from: RulePlace,
    private readonly to: RulePlace
  ) {}

  execute(): void {
    this.move_()?.execute();
  }

  undo(): void {
    this.move_()?.undo();
  }

  getDescription(): string {
    return "Move rule";
  }

  /** The editor's own move between the two places, over the objects the document holds now. */
  private move_(): MoveRuleCommand | undefined {
    const rule = findRule(this.brainDef, this.ruleId)?.rule;
    const from = this.location_(this.from);
    const to = this.location_(this.to);
    return rule && from && to ? new MoveRuleCommand(rule, from, to) : undefined;
  }

  private location_({ pageId, parentRuleId, index }: RulePlace): RuleLocation | undefined {
    if (parentRuleId === undefined) {
      const pageDef = findPageById(this.brainDef, pageId)?.page;
      return pageDef && { pageDef, index };
    }
    const parentRule = findRule(this.brainDef, parentRuleId)?.rule;
    return parentRule && { parentRule, index };
  }
}

/** What one edit left behind, read once its commands have run. */
interface EditLanding {
  /** The rule the edit is judged on and reports. Absent for an edit that took its subject out of the document. */
  readonly judged?: RuleRef;
  /** What the edit reports beyond {@link judged}, captured as the edit ran. */
  readonly outcome: EditOutcome;
  /** Where the editor should look now. Absent for an edit with no place to show. */
  readonly landed?: LandedEdit;
}

/** The editor commands one proposed edit runs, and what they leave behind. */
interface BuiltEdit {
  /** Commands to execute in the order given. */
  readonly commands: readonly BrainCommand[];
  /** What the edit left behind, read after its commands have run. */
  readonly land: () => EditLanding | undefined;
  /** What to report when the commands ran but left nothing behind. */
  readonly absent?: ProposalUnresolved;
  /** How the history entry reads when the edit runs more than one command. */
  readonly historyLabel?: string;
}

/**
 * The page `rule` stands on, at the position that page holds right now, or
 * `undefined` when the document holds `rule` on no page.
 */
function pageOf(brainDef: BrainDef, rule: BrainRuleDef): ProjectPageRef | undefined {
  const page = rule.page();
  if (!page) return undefined;
  return { pageId: page.pageId(), pageIndex: brainDef.pages().indexOf(page), name: page.name() };
}

/**
 * The landing of an edit that leaves `located` standing and shows it where it
 * is, with the `tiles` the edit placed on it or the gap it left there. An edit
 * that places tiles runs one command per tile, in the order the tiles stand.
 */
function ruleLanding(brainDef: BrainDef, located: RuleRef, tiles?: LandedTiles): EditLanding {
  const onPage = pageOf(brainDef, located.rule);
  return {
    judged: located,
    outcome: onPage === undefined ? {} : { onPage },
    ...(onPage === undefined
      ? {}
      : { landed: { pageId: onPage.pageId, ruleId: located.ruleId, ...(tiles === undefined ? {} : { tiles }) } }),
  };
}

/** The command that puts `tile` at `position` on `side` of `rule`, which currently holds `tileCount` tiles. */
function placementCommand(
  rule: BrainRuleDef,
  side: RuleSide,
  position: number,
  tileCount: number,
  tile: IBrainTileDef
): BrainCommand {
  return position === tileCount
    ? new AddTileCommand(rule, side, tile)
    : new InsertTileCommand(rule, side, position, tile);
}

/**
 * The commands giving the rule `resolve` names the mode `trigger` asks for, and
 * none for a rule left in the `when` mode every new rule already carries.
 */
function triggerCommands(
  resolve: () => BrainRuleDef | undefined,
  trigger: RuleTriggerName | undefined
): BrainCommand[] {
  if (trigger === undefined || trigger === "when") return [];
  return [new SetNewRuleTriggerCommand(resolve, trigger)];
}

/** The operations that name no rule of the document at all. */
type RulelessInput = Extract<ProposeEditInput, { op: "addRule" | "addPage" | "deletePage" }>;

/** True for an operation that names no rule of the document at all. */
function namesNoRule(input: ProposeEditInput): input is RulelessInput {
  return input.op === "addRule" || input.op === "addPage" || input.op === "deletePage";
}

/** The rule an operation runs against, as the operation names it. */
function subjectRuleId(input: Exclude<ProposeEditInput, RulelessInput>): string {
  return input.op === "addChildRule" ? input.parentRuleId : input.ruleId;
}

/**
 * The rule `named` names: the document's own rule under a durable id, or the
 * rule the batch's earlier command at `#N` made, as `made` records it. Reports
 * `unknown_batch_reference` for an index no earlier command of the batch
 * created a rule at. Outside a batch `made` is absent, and only durable ids
 * name a rule.
 */
function resolveRule(
  workspace: AuthoringWorkspace,
  named: string,
  made?: ReadonlyMap<number, RuleRef>
): RuleRef | ProposalUnresolved {
  const index = made && batchRuleIndex(named);
  if (made === undefined || index === undefined) {
    return findRule(workspace.brainDef, named) ?? { ok: false, error: "unknown_rule", named };
  }
  const available = [...made.keys()].map((at) => `#${at}`);
  return made.get(index) ?? { ok: false, error: "unknown_batch_reference", named, available };
}

/** The rule an edit runs against, or `undefined` for an edit that makes its own or names none. */
function editTarget(
  workspace: AuthoringWorkspace,
  input: ProposeEditInput,
  made?: ReadonlyMap<number, RuleRef>
): RuleRef | ProposalUnresolved | undefined {
  return namesNoRule(input) ? undefined : resolveRule(workspace, subjectRuleId(input), made);
}

/**
 * The rules an edit to `located` is judged on: the rule itself, and for a move
 * also every rule nested under it, which reads what the rules above it provide.
 */
function subjectRules(input: ProposeEditInput, located: RuleRef): RuleRef[] {
  return input.op === "moveRule" ? family(located.rule) : [located];
}

/** `rule` and every rule nested under it, parents ahead of their children. */
function family(rule: BrainRuleDef): RuleRef[] {
  const children = rule.children().toArray() as BrainRuleDef[];
  return [{ ruleId: rule.ruleId(), rule }, ...children.flatMap(family)];
}

/**
 * Turn one proposed edit into the editor commands that apply it, resolving
 * every tile it names and minting the tiles a factory entry describes. `target`
 * is the rule the edit runs against, absent for an edit that makes its own.
 * `made` and `madePages` hold the rules and pages the earlier commands of a
 * batch created, by command index. Reports what the edit named that the
 * document cannot supply.
 */
function buildEdit(
  workspace: AuthoringWorkspace,
  input: ProposeEditInput,
  target: RuleRef | undefined,
  made?: ReadonlyMap<number, RuleRef>,
  madePages?: ReadonlyMap<number, string>
): BuiltEdit | ProposalUnresolved {
  if (input.op === "addRule") {
    const page = findPage(workspace.brainDef, input.pageIndex);
    if (!page) return { ok: false, error: "unknown_page", named: String(input.pageIndex) };
    const appended = () => {
      const rules = page.children();
      return rules.get(rules.size() - 1) as BrainRuleDef;
    };
    return {
      commands: [new AddRuleCommand(page), ...triggerCommands(appended, input.trigger)],
      land: () => {
        const rule = appended();
        return ruleLanding(workspace.brainDef, { ruleId: rule.ruleId(), rule });
      },
      historyLabel: "Add rule",
    };
  }

  if (input.op === "addPage") return addPageEdit(workspace, input.name);
  if (input.op === "deletePage") return deletePageEdit(workspace, input.pageId);

  const located = target as RuleRef;
  if (input.op === "addChildRule") return nestedEdit(workspace, located, input);
  if (input.op === "deleteRule") return deleteRuleEdit(workspace, located);
  if (input.op === "moveRule") return moveRuleEdit(workspace, located, input, made);
  if (input.op === "setRuleTrigger") {
    return {
      commands: [new SetRuleTriggerCommand(located.rule, input.trigger)],
      land: () => ruleLanding(workspace.brainDef, located),
    };
  }

  const side = toRuleSide(input.side);
  const tileCount = located.rule.side(side).tiles().size();
  const landAt = (tileIndex: number, count: number) => () =>
    ruleLanding(workspace.brainDef, located, { side, tileIndex, count });

  if (input.op === "deleteTile") {
    if (input.position >= tileCount)
      return { ok: false, error: "position_out_of_range", named: String(input.position) };
    return {
      commands: [new RemoveTileCommand(located.rule, side, input.position)],
      land: landAt(input.position, 0),
    };
  }

  if (input.op === "placeTiles") return tileRunEdit(workspace, input, located, side, tileCount, madePages);

  const tile = resolveRunEntry(workspace, input.tileId, madePages);
  if ("ok" in tile) return tile;

  if (input.op === "replaceTile") {
    if (input.position >= tileCount)
      return { ok: false, error: "position_out_of_range", named: String(input.position) };
    return {
      commands: [new ReplaceTileCommand(located.rule, side, input.position, tile)],
      land: landAt(input.position, 1),
    };
  }

  const position = input.position ?? tileCount;
  if (position > tileCount) return { ok: false, error: "position_out_of_range", named: String(position) };
  return {
    commands: [placementCommand(located.rule, side, position, tileCount, tile)],
    land: landAt(position, 1),
  };
}

/**
 * The edit that appends a page. The page arrives holding one empty rule, and
 * that rule is what the edit is judged on, reports, and shows, so a batch can
 * name it as `#N` and fill the new page in the same run.
 */
function addPageEdit(workspace: AuthoringWorkspace, name?: string): BuiltEdit | ProposalUnresolved {
  const brainDef = workspace.brainDef;
  const atLimit: ProposalUnresolved = { ok: false, error: "page_limit_reached", named: String(kMaxBrainPageCount) };
  if (brainDef.pages().size() >= kMaxBrainPageCount) return atLimit;

  const command = new MakePageCommand(brainDef, name);
  return {
    commands: [command],
    land: () => {
      const page = command.page();
      const opening = page?.children().get(0) as BrainRuleDef | undefined;
      if (!page || !opening) return undefined;
      const minted: ProjectPageRef = {
        pageId: page.pageId(),
        pageIndex: brainDef.pages().indexOf(page),
        name: page.name(),
      };
      return {
        judged: { ruleId: opening.ruleId(), rule: opening },
        outcome: { page: minted, onPage: minted },
        landed: { pageId: page.pageId(), ruleId: opening.ruleId() },
      };
    },
    absent: atLimit,
  };
}

/**
 * The edit that removes `located` and every rule nested under it. The rule is
 * read before it goes, so the edit reports what came out, without the place it
 * no longer has, and the editor is shown the page it stood on.
 */
function deleteRuleEdit(workspace: AuthoringWorkspace, located: RuleRef): BuiltEdit {
  const rule = readRule(located.rule, workspace.environment.appServices.localizer, new Map());
  const onPage = pageOf(workspace.brainDef, located.rule);
  return {
    commands: [new DeleteRuleCommand(located.rule)],
    land: () => ({
      outcome: { rule, removed: "rule", ...(onPage === undefined ? {} : { onPage }) },
      ...(onPage === undefined ? {} : { landed: { pageId: onPage.pageId, ruleId: located.ruleId } }),
    }),
  };
}

/** Where `rule` stands now, or `undefined` when the document does not hold it. */
function placeOf(rule: BrainRuleDef): RulePlace | undefined {
  const page = rule.page();
  if (!page) return undefined;
  const parent = rule.ancestor();
  const index = (parent ?? page).children().indexOf(rule);
  if (index < 0) return undefined;
  return { pageId: page.pageId(), index, ...(parent ? { parentRuleId: parent.ruleId() } : {}) };
}

/**
 * The edit that puts `located`, with every rule nested under it, before, after
 * or under the rule `input` names as its target. A move to where the rule
 * already stands runs like any other. Reports a target the rule cannot go to
 * (see {@link ProposalUnresolved.error}).
 */
function moveRuleEdit(
  workspace: AuthoringWorkspace,
  located: RuleRef,
  input: MoveRuleInput,
  made?: ReadonlyMap<number, RuleRef>
): BuiltEdit | ProposalUnresolved {
  const target = resolveRule(workspace, input.targetRuleId, made);
  if ("ok" in target) return target;
  const refused = (error: ProposalUnresolved["error"]): ProposalUnresolved => ({
    ok: false,
    error,
    named: input.targetRuleId,
  });

  if (family(located.rule).some(({ ruleId }) => ruleId === target.ruleId)) return refused("target_moves_along");
  const from = placeOf(located.rule);
  const beside = placeOf(target.rule);
  if (!from) return { ok: false, error: "unknown_rule", named: input.ruleId };
  if (!beside) return refused("unknown_rule");
  if (from.pageId !== beside.pageId) return refused("target_on_other_page");
  const depth = target.rule.myDepth() + (input.place === "under" ? 1 : 0);
  if (depth + located.rule.maxDepth() > kMaxBrainRuleDepth) return refused("rule_nesting_too_deep");

  const parentRuleId = input.place === "under" ? target.ruleId : beside.parentRuleId;
  const index =
    input.place === "under" ? target.rule.children().size() : beside.index + (input.place === "after" ? 1 : 0);
  // Taking the rule out of the list it goes back into shifts everything behind it up one.
  const shift = from.parentRuleId === parentRuleId && from.index < index ? 1 : 0;
  const to: RulePlace = { pageId: from.pageId, parentRuleId, index: index - shift };
  return {
    commands: [new MoveRuleByIdCommand(workspace.brainDef, located.ruleId, from, to)],
    land: () => ruleLanding(workspace.brainDef, located),
  };
}

/** Durable ids of `page`'s rules and of every rule nested under them. */
function ruleIdsOn(page: BrainPageDef): Set<string> {
  const rules = page.children().toArray() as BrainRuleDef[];
  return new Set(rules.flatMap(family).map(({ ruleId }) => ruleId));
}

/**
 * The edit that removes the page `pageId` names and every rule on it. Reports
 * `last_page` for the only page a brain has left, and `page_still_referenced`,
 * naming them, when rules elsewhere in the document switch to this page. The
 * editor is shown a page the document still holds.
 */
function deletePageEdit(workspace: AuthoringWorkspace, pageId: string): BuiltEdit | ProposalUnresolved {
  const brainDef = workspace.brainDef;
  const located = findPageById(brainDef, pageId);
  if (!located) return { ok: false, error: "unknown_page", named: pageId };
  if (brainDef.pages().size() <= 1) return { ok: false, error: "last_page", named: pageId };

  const goingWithIt = ruleIdsOn(located.page);
  const referencedBy = rulesNamingTile(brainDef, mkPageTileId(pageId)).filter((ruleId) => !goingWithIt.has(ruleId));
  if (referencedBy.length > 0) return { ok: false, error: "page_still_referenced", named: pageId, referencedBy };

  const removed: ProjectPageRef = { pageId, pageIndex: located.pageIndex, name: located.page.name() };
  return {
    commands: [new RemovePageCommand(brainDef, located.pageIndex)],
    land: () => {
      const pages = brainDef.pages();
      const surviving = pages.get(Math.min(located.pageIndex, pages.size() - 1)) as BrainPageDef | undefined;
      return {
        outcome: { page: removed, removed: "page" },
        ...(surviving === undefined ? {} : { landed: { pageId: surviving.pageId() } }),
      };
    },
  };
}

/** The edit that nests a new rule under `parent`. */
function nestedEdit(workspace: AuthoringWorkspace, parent: RuleRef, input: AddChildRuleInput): BuiltEdit {
  const command = new NestRuleCommand(parent.rule);
  return {
    commands: [command, ...triggerCommands(() => command.nestedRule(), input.trigger)],
    land: () => {
      const nested = command.nestedRule();
      return nested ? ruleLanding(workspace.brainDef, { ruleId: nested.ruleId(), rule: nested }) : undefined;
    },
    absent: { ok: false, error: "rule_nesting_too_deep", named: input.parentRuleId },
    historyLabel: "Add child rule",
  };
}

/**
 * The edit that places a run of tiles from `position` in the order given. Every
 * entry resolves before any command is built, so a run naming a tile the
 * document cannot supply builds nothing.
 */
function tileRunEdit(
  workspace: AuthoringWorkspace,
  input: PlaceTilesInput,
  located: RuleRef,
  side: RuleSide,
  tileCount: number,
  madePages?: ReadonlyMap<number, string>
): BuiltEdit | ProposalUnresolved {
  const position = input.position ?? tileCount;
  if (position > tileCount) return { ok: false, error: "position_out_of_range", named: String(position) };

  const tiles: IBrainTileDef[] = [];
  for (const entry of input.tileIds) {
    const tile = resolveRunEntry(workspace, entry, madePages);
    if ("ok" in tile) return tile;
    tiles.push(tile);
  }

  // Each tile lands past the ones before it, so the run reads in the order given.
  const commands = tiles.map((tile, index) =>
    placementCommand(located.rule, side, position + index, tileCount + index, tile)
  );
  return {
    commands,
    land: () => ruleLanding(workspace.brainDef, located, { side, tileIndex: position, count: tiles.length }),
    historyLabel: commands.length === 1 ? "Place tile" : `Place ${commands.length} tiles`,
  };
}

/** A run entry in its object form: the tile it names, plus any mint input. */
type TileMint = Exclude<TileRunEntry, string>;

/**
 * The tile one entry of a run names. An entry naming a factory tile mints the
 * tile its input describes and registers it in the document's catalog, reusing
 * an equivalent tile the catalog already holds. An entry of the form `#N.page`
 * names the page tile of the page `madePages` records the batch's command at
 * index N as having made. Returns `invalid_mint_input` when the entry names a
 * factory without the input that factory mints from, the code the literal mint
 * refused the entry under (see {@link ProposalUnresolved.error}), and
 * `unknown_batch_reference` for a `#N.page` naming no command of the batch that
 * makes a page before this one runs.
 */
export function resolveRunEntry(
  workspace: AuthoringWorkspace,
  entry: TileRunEntry,
  madePages?: ReadonlyMap<number, string>
): IBrainTileDef | ProposalUnresolved {
  const mint: TileMint = typeof entry === "string" ? { tileId: entry } : entry;
  const madeIndex = batchPageTileIndex(mint.tileId);
  if (madeIndex !== undefined) {
    const pageId = madePages?.get(madeIndex);
    if (pageId === undefined) {
      const available = [...(madePages?.keys() ?? [])].map((index) => `#${index}.page`);
      return { ok: false, error: "unknown_batch_reference", named: mint.tileId, available };
    }
    const pageTile = findTile(tileCatalogsOf(workspace.catalogs), mkPageTileId(pageId));
    if (!pageTile) return { ok: false, error: "unknown_tile", named: mkPageTileId(pageId) };
    return pageTile;
  }
  const tile = findTile(tileCatalogsOf(workspace.catalogs), mint.tileId);
  if (!tile) return { ok: false, error: "unknown_tile", named: mint.tileId };
  if (tile.kind !== "factory") return tile;

  const factoryTileDef = tile as BrainTileFactoryDef;
  const catalog = workspace.brainDef.catalog();
  if (!isVariableFactoryTileId(mint.tileId)) return mintLiteral(factoryTileDef, catalog, mint);
  const variable = manufactureVariableTile(factoryTileDef, catalog, mint.name ?? "");
  return variable ?? invalidMint(mint, "name", "invalid_type", ["missing", "expected string"]);
}

/** The refusal of `mint` for what its `property` holds, or does not. */
function invalidMint(
  mint: TileMint,
  property: "name" | "value",
  code: string,
  facts: readonly string[]
): ProposalUnresolved {
  return { ok: false, error: "invalid_mint_input", named: mint.tileId, detail: refusalDetail(property, code, facts) };
}

/** The JavaScript type of the value a literal of each plain type holds. */
const literalValueTypes: ReadonlyMap<string, string> = new Map([
  [CoreTypeIds.Number, "number"],
  [CoreTypeIds.String, "string"],
  [CoreTypeIds.Boolean, "boolean"],
]);

/**
 * The literal `factoryTileDef` mints from `mint`, registered in `catalog` under
 * the name the entry gives it. Returns `invalid_mint_input` when the entry
 * carries no value, a value of another type than the literal holds, or one the
 * factory makes no tile of, `invalid_display_format` for a
 * format outside the grammar, and `unnamed_literal` for a literal minted with an
 * identity of its own but no name, which would read by its raw identity.
 */
function mintLiteral(
  factoryTileDef: BrainTileFactoryDef,
  catalog: ITileCatalog,
  mint: TileMint
): IBrainTileDef | ProposalUnresolved {
  const type = literalValueTypes.get(factoryTileDef.producedDataType);
  const expected = type === undefined ? [] : [`expected ${type}`];
  if (mint.value === undefined) return invalidMint(mint, "value", "invalid_type", ["missing", ...expected]);
  if (type !== undefined && typeof mint.value !== type) return invalidMint(mint, "value", "invalid_type", expected);
  if (mint.displayFormat !== undefined && !isDisplayFormat(mint.displayFormat)) {
    return { ok: false, error: "invalid_display_format", named: mint.displayFormat };
  }
  const minted = manufactureLiteralTile(factoryTileDef, catalog, mint.value, mint.displayFormat, mint.name);
  if (!minted) return invalidMint(mint, "value", "invalid_value", []);
  if (minted.uniqueId !== undefined && minted.displayName === undefined) {
    return { ok: false, error: "unnamed_literal", named: mint.tileId };
  }
  return minted;
}

/** Tile ids `catalog` holds right now. */
function catalogTileIds(catalog: ITileCatalog): Set<string> {
  const tileIds = new Set<string>();
  catalog.getAll().forEach((tileDef) => {
    tileIds.add(tileDef.tileId);
  });
  return tileIds;
}

/** Drop every tile `catalog` has gained since it held exactly `before`. */
function dropTilesRegisteredSince(catalog: ITileCatalog, before: ReadonlySet<string>): void {
  for (const tileId of catalogTileIds(catalog)) {
    if (!before.has(tileId)) catalog.delete(tileId);
  }
}

/**
 * A diagnostic as the proposal policy judges it: the diagnostic a tool returns,
 * and the weight it counts with (see `newDiagnostics`).
 */
interface JudgedDiagnostic {
  readonly diagnostic: ToolDiagnostic;
  readonly weight: number;
}

/**
 * The parse codes a side's or a group's surplus carries: the code its first
 * tile has after an expression or an actuator's call. By the parser's rules a
 * diagnostic of one of these codes whose span covers more than one tile is a
 * surplus, and only such a diagnostic covers more than one.
 */
const kSurplusCodes: ReadonlySet<number> = new Set<number>([
  ParseDiagCode.UnexpectedExpressionAfterExpression,
  ParseDiagCode.UnexpectedActionCallAfterExpression,
  ParseDiagCode.UnexpectedTokenKindInExpression,
  ParseDiagCode.UnexpectedOperatorInExpression,
  ParseDiagCode.UnexpectedControlFlowInExpression,
  ParseDiagCode.ShaperWithoutSignal,
  ParseDiagCode.ShaperOutsideChain,
  ParseDiagCode.ValueShaperAfterChain,
]);

/** `diagnostic` judged with weight 1. */
const once = (diagnostic: ToolDiagnostic): JudgedDiagnostic => ({ diagnostic, weight: 1 });

/**
 * Every parse and type diagnostic `rule`'s own typecheck reported, for the whole
 * rule, each addressed to the rule that reported it. A parse diagnostic of a
 * surplus code weighs one per tile its span covers, at least one, so a surplus
 * that grows by a tile weighs more; every other diagnostic weighs one.
 */
function ruleDiagnostics(rule: BrainRuleDef): JudgedDiagnostic[] {
  // Both sides hold the same whole-rule typecheck result.
  const result = rule.when().typecheckResult();
  if (!result) return [];
  const noRuleIds = new Map<string, string>();
  const ruleId = rule.ruleId();
  const diagnostics: JudgedDiagnostic[] = [];
  const addressed = (diagnostic: ToolDiagnostic): ToolDiagnostic => ({
    code: diagnostic.code,
    params: { ...diagnostic.params, ruleId },
  });
  result.parseResult.diags.forEach((diag) => {
    const width = kSurplusCodes.has(diag.code) ? diag.span.to - diag.span.from : 1;
    diagnostics.push({
      diagnostic: addressed(toToolDiagnostic(diag.code, diag.params, noRuleIds)),
      weight: Math.max(1, width),
    });
  });
  result.typeInfo.diags.forEach((diag) => {
    diagnostics.push(once(addressed(toToolDiagnostic(diag.code, diag.params, noRuleIds))));
  });
  return diagnostics;
}

/**
 * Whole-brain build diagnostics that bear on an edit: every error, plus any
 * other diagnostic naming one of the rules in `ruleIds`. Pass an empty set for
 * an edit whose rule the document does not hold yet.
 */
function buildDiagnostics(workspace: AuthoringWorkspace, ruleIds: ReadonlySet<string>): JudgedDiagnostic[] {
  const build = workspace.environment.linkBrain(workspace.brainDef);
  const byPath = ruleIdsByPath(workspace.brainDef);
  const diagnostics: JudgedDiagnostic[] = [];
  build.diagnostics.forEach((diag) => {
    const diagnostic = toToolDiagnostic(diag.code, diag.params, byPath);
    const named = diagnostic.params?.ruleId;
    if (diag.severity === "error" || (typeof named === "string" && ruleIds.has(named))) {
      diagnostics.push(once(diagnostic));
    }
  });
  return diagnostics;
}

/**
 * Every diagnostic the document reports that bears on an edit to `rules`: each
 * of those rules' own typecheck, and the whole-brain build.
 */
function proposalDiagnostics(workspace: AuthoringWorkspace, rules: readonly RuleRef[]): JudgedDiagnostic[] {
  const diagnostics: JudgedDiagnostic[] = [];
  const ruleIds = new Set<string>();
  for (const { ruleId, rule } of rules) {
    rule.typecheck();
    ruleIds.add(ruleId);
    diagnostics.push(...ruleDiagnostics(rule));
  }
  return [...diagnostics, ...buildDiagnostics(workspace, ruleIds)];
}

/** The key a diagnostic is counted under: its code, and the durable id of the rule it names. */
function diagnosticKey(diagnostic: ToolDiagnostic): string {
  const ruleId = diagnostic.params?.ruleId;
  return `${diagnostic.code}@${typeof ruleId === "string" ? ruleId : ""}`;
}

/** The summed weight of the diagnostics of each key `diagnostics` holds. */
function countByKey(diagnostics: readonly JudgedDiagnostic[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const { diagnostic, weight } of diagnostics) {
    const key = diagnosticKey(diagnostic);
    counts.set(key, (counts.get(key) ?? 0) + weight);
  }
  return counts;
}

/**
 * The rejection-relevant diagnostics an edit introduced: those whose
 * `(code, ruleId)` key the document reports with more weight after the edit
 * than before it (a surplus weighs its tiles, see `ruleDiagnostics`). A
 * diagnostic already standing in the document, in any rule and at any
 * severity, is not one of these, so an edit that leaves the document no worse
 * carries none, and neither does one that only removes diagnostics.
 */
function newDiagnostics(before: readonly JudgedDiagnostic[], after: readonly JudgedDiagnostic[]): ToolDiagnostic[] {
  const beforeCounts = countByKey(before);
  const seen = new Map<string, number>();
  const introduced: ToolDiagnostic[] = [];
  for (const { diagnostic, weight } of after) {
    const key = diagnosticKey(diagnostic);
    const reached = (seen.get(key) ?? 0) + weight;
    seen.set(key, reached);
    if (reached > (beforeCounts.get(key) ?? 0)) introduced.push(diagnostic);
  }
  return introduced;
}

/** The refusal the proposal policy produces for `rules` as they stand, or undefined when it accepts them. */
function refusalFor(
  workspace: AuthoringWorkspace,
  rules: readonly RuleRef[],
  before: readonly JudgedDiagnostic[]
): ProposalRejected | undefined {
  const introduced = newDiagnostics(before, proposalDiagnostics(workspace, rules));
  const decision = decideProposal(introduced);
  if (decision.verdict === "accept") return undefined;
  const rejection = decision.rejectedBy!;
  return {
    ok: false,
    code: rejection.code,
    name: diagnosticName(rejection.code),
    params: rejectionParams(rejection, introduced, rules[0]?.ruleId ?? ""),
  };
}

/** Tell `workspace`'s watcher where an edit has just come to rest. */
function reportLanded(workspace: AuthoringWorkspace, landed: LandedEdit | undefined): void {
  if (landed === undefined) return;
  workspace.onEditLanded?.(landed);
}

/** Where the `nth` command, counted from zero, of the edit that came to rest at `landed` leaves the document. */
function stepLanded(landed: LandedEdit | undefined, nth: number): LandedEdit | undefined {
  if (landed?.tiles === undefined || landed.tiles.count === 0) return landed;
  return { ...landed, tiles: { ...landed.tiles, tileIndex: landed.tiles.tileIndex + nth, count: 1 } };
}

/** What an accepted landing reports back, reading its rule as the document holds it now. */
function outcomeOf(workspace: AuthoringWorkspace, landing: EditLanding): EditOutcome {
  if (!landing.judged) return landing.outcome;
  const localizer = workspace.environment.appServices.localizer;
  return { ...landing.outcome, rule: readRule(landing.judged.rule, localizer, rulePlaces(workspace.brainDef)) };
}

/** How an applied edit is kept or taken back once the policy has judged it. */
interface EditTransaction {
  /** Leave the applied commands in the document and in the history. */
  readonly keep: () => void;
  /** Take the applied commands back out, leaving no history entry. */
  readonly takeBack: () => void;
}

/**
 * Judge the edit now standing in the document against the proposal policy,
 * keeping it or taking it back through `transaction`. Validation reads the end
 * state, so a sequence of commands is judged once, by what it leaves behind,
 * and only against the diagnostics the edit introduced over `before`. `judged`
 * holds the rules the edit is judged on, the one it reports first; an edit that
 * removed its subject passes none and is judged on the whole document alone.
 */
function decideApplied(
  workspace: AuthoringWorkspace,
  landing: EditLanding,
  judged: readonly RuleRef[],
  before: readonly JudgedDiagnostic[],
  transaction: EditTransaction
): ProposalResult {
  const refusal = refusalFor(workspace, judged, before);
  if (refusal) {
    transaction.takeBack();
    return refusal;
  }

  transaction.keep();
  reportLanded(workspace, landing.landed);
  return {
    ok: true,
    ...outcomeOf(workspace, landing),
    historyDepth: workspace.history.undoDepth(),
  };
}

/**
 * Run one proposed edit through the editor's own command and validation path.
 * An accepted edit stays in the document as an undoable history entry; a
 * rejected edit is undone before returning, so the document rests exactly as it
 * did before the call. A tile the edit minted is registered in the document's
 * catalog as it resolves and is dropped again if the edit does not land.
 * `placeTiles` applies its whole run as one transaction and one history entry.
 */
export function proposeEdit(workspace: AuthoringWorkspace, input: ProposeEditInput): ProposalResult {
  const target = editTarget(workspace, input);
  if (target && "ok" in target) return target;

  // A rule the edit has yet to make cannot be named by any diagnostic.
  const before = proposalDiagnostics(workspace, target ? subjectRules(input, target) : []);

  const catalog = workspace.brainDef.catalog();
  const registeredBefore = catalogTileIds(catalog);
  const built = buildEdit(workspace, input, target);
  if ("ok" in built) {
    dropTilesRegisteredSince(catalog, registeredBefore);
    return built;
  }

  const runs = built.commands.length > 1 || input.op === "placeTiles";
  if (runs) workspace.history.beginBatch(built.historyLabel ?? "Edit");
  for (const command of built.commands) workspace.history.executeCommand(command);

  const takeBack = () => {
    if (runs) workspace.history.abortBatch();
    else workspace.history.undo();
    dropTilesRegisteredSince(catalog, registeredBefore);
  };

  const landing = built.land();
  if (!landing) {
    takeBack();
    return built.absent as ProposalUnresolved;
  }

  const judged = landing.judged ? subjectRules(input, landing.judged) : [];
  return decideApplied(workspace, landing, judged, before, {
    keep: () => {
      if (runs) workspace.history.endBatch();
    },
    takeBack,
  });
}

/** Resolve once `ms` milliseconds have passed. */
function pause(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** Every rule the batch's commands run against that the document already holds, with those a move takes along. */
function standingRules(workspace: AuthoringWorkspace, input: ProposeEditBatchInput): RuleRef[] {
  const rules: RuleRef[] = [];
  const seen = new Set<string>();
  for (const command of input.commands) {
    if (namesNoRule(command)) continue;
    const located = findRule(workspace.brainDef, subjectRuleId(command));
    if (!located) continue;
    for (const subject of subjectRules(command, located)) {
      if (seen.has(subject.ruleId)) continue;
      seen.add(subject.ruleId);
      rules.push(subject);
    }
  }
  return rules;
}

/**
 * The rules a batch is judged on: those it named and those its commands left
 * standing, each once. A rule the batch took out of the document is not among
 * them, however it was named.
 */
function judgedRules(
  workspace: AuthoringWorkspace,
  standing: readonly RuleRef[],
  landings: readonly EditLanding[]
): RuleRef[] {
  const judged: RuleRef[] = [];
  const seen = new Set<string>();
  const add = (located: RuleRef): void => {
    if (seen.has(located.ruleId)) return;
    if (!findRule(workspace.brainDef, located.ruleId)) return;
    seen.add(located.ruleId);
    judged.push(located);
  };
  for (const located of standing) add(located);
  for (const landing of landings) {
    if (landing.judged) add(landing.judged);
  }
  return judged;
}

/**
 * Apply a batch of proposed edits as one thing. The commands run in the order
 * given, states in the middle are not judged, and the policy reads only the
 * state the whole run leaves. A batch that is refused leaves the document, the
 * history, and the catalog exactly as they stood; a batch that is accepted
 * replays its commands into the document one at a time, {@link batchReplayStepMs}
 * apart, and closes as a single undoable history entry, so the call returns once
 * the document holds the state that was judged.
 *
 * Reports the index of the command that named something the document cannot
 * supply.
 */
export async function proposeEditBatch(
  workspace: AuthoringWorkspace,
  input: ProposeEditBatchInput
): Promise<BatchResult> {
  const catalog = workspace.brainDef.catalog();
  const registeredBefore = catalogTileIds(catalog);
  const standing = standingRules(workspace, input);
  const before = proposalDiagnostics(workspace, standing);

  // Each editor command, under the index of the batch command that built it and
  // its place among the commands that one built, so the replay can say where the
  // step it just took came to rest.
  const applied: { readonly command: BrainCommand; readonly at: number; readonly nth: number }[] = [];
  const landings: EditLanding[] = [];
  const made = new Map<number, RuleRef>();
  const madePages = new Map<number, string>();
  // How the history entry of a lone command reads.
  let label = "Edit";
  const undoApplied = () => {
    for (let i = applied.length - 1; i >= 0; i--) applied[i]?.command.undo();
  };
  const rollBack = () => {
    undoApplied();
    dropTilesRegisteredSince(catalog, registeredBefore);
  };

  for (const [index, command] of input.commands.entries()) {
    const target = editTarget(workspace, command, made);
    if (target && "ok" in target) {
      rollBack();
      return { ...target, commandIndex: index };
    }

    const built = buildEdit(workspace, command, target, made, madePages);
    if ("ok" in built) {
      rollBack();
      return { ...built, commandIndex: index };
    }
    label = built.historyLabel ?? built.commands[0]?.getDescription() ?? label;

    for (const [nth, editorCommand] of built.commands.entries()) {
      editorCommand.execute();
      applied.push({ command: editorCommand, at: index, nth });
    }

    const landing = built.land();
    if (!landing) {
      rollBack();
      return { ...(built.absent as ProposalUnresolved), commandIndex: index };
    }
    if (landing.judged && (command.op === "addRule" || command.op === "addChildRule" || command.op === "addPage")) {
      made.set(index, landing.judged);
    }
    if (landing.outcome.page && command.op === "addPage") madePages.set(index, landing.outcome.page.pageId);
    landings.push(landing);
  }

  const refusal = refusalFor(workspace, judgedRules(workspace, standing, landings), before);
  // Every command comes back out either way: a refused batch leaves nothing
  // behind, and an accepted one is replayed a command at a time.
  undoApplied();
  if (refusal) {
    dropTilesRegisteredSince(catalog, registeredBefore);
    return refusal;
  }

  workspace.history.beginBatch(input.commands.length === 1 ? label : `Apply ${input.commands.length} edits`);
  for (const [index, step] of applied.entries()) {
    if (index > 0) await pause(batchReplayStepMs);
    workspace.history.executeCommand(step.command);
    reportLanded(workspace, stepLanded(landings[step.at]?.landed, step.nth));
  }
  workspace.history.endBatch();

  return {
    ok: true,
    results: landings.map((landing) => outcomeOf(workspace, landing)),
    historyDepth: workspace.history.undoDepth(),
  };
}
