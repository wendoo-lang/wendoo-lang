import { Dict } from "../platform/dict";
import { EventEmitter } from "../platform/event-emitter";
import { List } from "../platform/list";
import {
  type BrainEvents,
  type BrainLinkEnvironment,
  type BrainPlace,
  BrainRuntime,
  fitVariableSnapshot,
  type IBrain,
  type PageMetadata,
  type TypeId,
  type VariableSnapshot,
  type VmEvents,
} from "../runtime";
import type { Program } from "../runtime/program";
import type { Value } from "../runtime/value";
import type { EventEmitterConsumer } from "../util";
import { BrainBuildError, runBrainLinkPipeline, summarizeBrainBuildDiagnostics } from "./compiler";
import type { IBrainDef, IBrainPageDef } from "./interfaces";
import { BrainPage } from "./page";
import type { BrainServices } from "./services";

/**
 * Live, running instance of a Wendoo brain. Compiles an {@link IBrainDef} through the compile,
 * link, and treeshake pipeline, constructs a {@link BrainRuntime} from the resulting program, and
 * delegates all runtime operations (think, variables, page lifecycle) to it.
 */
export class Brain implements IBrain {
  /** Runtime page instances */
  pages: List<BrainPage> = new List<BrainPage>();

  /** `BrainRuntime` instance constructed by {@link initialize}. */
  private runtime: BrainRuntime | undefined;

  /**
   * Variables taken over from the brain this one replaces, held from
   * {@link takeOverRun} until the first {@link initialize} that builds a
   * runtime. From then on the runtime holds the variables.
   */
  private inheritedVariables: VariableSnapshot | undefined;

  /** Where the replaced run stood, held until the first {@link startup} of a runtime that continues it. */
  private inheritedPlace: BrainPlace | undefined;

  /** Carries the events of every runtime this brain builds; its page bridge is the first listener. */
  private readonly emitter: EventEmitter<BrainEvents> = new EventEmitter<BrainEvents>();

  constructor(
    public readonly brainDef: IBrainDef,
    private readonly services: BrainServices,
    private readonly linkEnvironment?: BrainLinkEnvironment
  ) {
    // Create runtime page instances
    brainDef.pages().forEach((pageDef: IBrainPageDef) => {
      const page = new BrainPage(this, pageDef);
      this.pages.push(page);
    });
    this.emitter.on("page_activated", ({ pageIndex }) => {
      this.pages.at(pageIndex)?.activate();
    });
    this.emitter.on("page_deactivated", ({ pageIndex }) => {
      this.pages.at(pageIndex)?.deactivate();
    });
  }

  events(): EventEmitterConsumer<BrainEvents> {
    return this.emitter.consumer();
  }

  /**
   * Compile the brain, link its actions, and initialize the VM.
   * Must be called before think() can execute rules. Called again, it replaces
   * the running program: it stops the runtime it replaces, each variable the
   * new program declares keeps its value where the value fits its type, and the
   * next {@link startup} begins on the page the replaced runtime was on, where
   * the new program has it. When the build fails it throws a
   * {@link BrainBuildError}, and the runtime and its variables stay as they are.
   */
  initialize(contextData?: unknown, vmEvents?: VmEvents): void {
    const result = runBrainLinkPipeline(this.brainDef, this.getLinkEnvironment(), this.services.shared.conversions);
    if (!result.program) {
      throw new BrainBuildError(summarizeBrainBuildDiagnostics(result.diagnostics), result.diagnostics);
    }

    const { program, ruleIndex, pages: pageMetadata } = result.program;

    for (let pageIdx = 0; pageIdx < this.pages.size(); pageIdx++) {
      const page = this.pages.get(pageIdx)!;
      page.assignFuncIds(ruleIndex, pageIdx);
    }

    const hostServices = {
      runtime: this.services.runtime,
      shared: this.services.shared,
      app: this.services.app,
    };
    this.runtime?.stop();
    const previousPlace = this.placeToHandOver();
    const previousVariables = this.snapshotVariables();
    const carriedVariables =
      previousVariables &&
      fitVariableSnapshot(
        previousVariables,
        result.variableTypes ?? new Dict<string, TypeId>(),
        this.services.runtime.types
      );
    this.runtime = new BrainRuntime(
      program,
      pageMetadata,
      hostServices,
      contextData,
      carriedVariables,
      vmEvents,
      undefined,
      this.emitter
    );
    this.inheritedVariables = undefined;
    this.inheritedPlace = previousPlace;
  }

  /**
   * Check if the brain has been initialized and is ready to execute.
   */
  isInitialized(): boolean {
    return this.runtime !== undefined;
  }

  /**
   * Get the linked executable program (for debugging/inspection).
   */
  getProgram(): Program | undefined {
    return this.runtime?.getProgram();
  }

  getPages(): List<PageMetadata> {
    return this.runtime?.getPages() ?? List.empty<PageMetadata>();
  }

  /**
   * Get a variable value by its name. The brain looks up the slot id assigned
   * to the name (either by the loaded program or lazily by a previous host
   * write) and returns the slot's current value, or `undefined` if the name
   * has never been associated with a slot.
   *
   * @param varId - Variable name
   * @returns The variable's current value, or undefined if not found
   */
  getVariable<T extends Value>(varId: string): T | undefined {
    return this.runtime?.getVariable<T>(varId);
  }

  getVariableBySlot(slotId: number): Value {
    return this.runtime!.getVariableBySlot(slotId);
  }

  /**
   * Set a variable value by its name. If the name is not yet bound to a slot,
   * a new slot is allocated and `varSlotByName` is extended. Slots allocated
   * this way are not addressable from bytecode (no `LOAD_VAR_SLOT` operand can
   * target them) -- only host functions that use the name-keyed API can read
   * them back.
   *
   * @param varId - Variable name
   * @param value - The value to store
   */
  setVariable(varId: string, value: Value): void {
    this.runtime?.setVariable(varId, value);
  }

  /**
   * Clear a variable by its name. Resets the underlying slot to a fresh copy
   * of its type's starting value, or to holding no value when the type
   * declares none; the slot itself is retained so subsequent bytecode
   * operands remain valid (a slot holding no value reads as `NIL_VALUE`).
   *
   * @param varId - Variable name
   */
  clearVariable(varId: string): void {
    this.runtime?.clearVariable(varId);
  }

  /**
   * Reset every slot to a fresh copy of its type's starting value, or to
   * holding no value when the type declares none, while preserving the
   * program-derived slot layout (slot ids and `varSlotByName` mappings
   * remain stable).
   */
  clearVariables(): void {
    this.runtime?.clearVariables();
    this.inheritedVariables = undefined;
  }

  /**
   * Go on from where `brain` stopped: with the variables it holds, each where
   * the value fits the type this brain gives the variable of its name, and on
   * the page it was on, where this brain has it. Call after `brain` is stopped
   * and before the first {@link initialize}.
   */
  takeOverRun(brain: Brain): void {
    this.inheritedVariables = brain.snapshotVariables();
    this.inheritedPlace = brain.placeToHandOver();
  }

  private placeToHandOver(): BrainPlace | undefined {
    return this.runtime?.getStoppedPlace() ?? this.inheritedPlace;
  }

  private snapshotVariables(): VariableSnapshot | undefined {
    return this.runtime ? this.runtime.snapshotVariables() : this.inheritedVariables;
  }

  setEnabled(enabled: boolean): void {
    this.runtime?.setEnabled(enabled);
  }

  isEnabled(): boolean {
    return this.runtime?.isEnabled() ?? true;
  }

  interrupt(): void {
    this.runtime?.interrupt();
  }

  clearInterrupt(): void {
    this.runtime?.clearInterrupt();
  }

  isInterrupted(): boolean {
    return this.runtime?.isInterrupted() ?? false;
  }

  requestPageChange(pageIndex: number): void {
    this.runtime?.requestPageChange(pageIndex);
  }

  requestPageChangeByPageId(pageId: string): void {
    this.runtime?.requestPageChangeByPageId(pageId);
  }

  requestPageChangeByName(name: string): void {
    this.runtime?.requestPageChangeByName(name);
  }

  requestPageRestart(): void {
    this.runtime?.requestPageRestart();
  }

  getCurrentPageId(): string {
    return this.runtime?.getCurrentPageId() ?? "";
  }

  getPreviousPageId(): string {
    return this.runtime?.getPreviousPageId() ?? "";
  }

  startup(): void {
    if (!this.runtime) return;
    const place = this.inheritedPlace;
    this.inheritedPlace = undefined;
    this.runtime.startup(place);
  }

  shutdown(): void {
    this.stop();
    this.runtime?.shutdown();
    this.inheritedVariables = undefined;
    this.inheritedPlace = undefined;
  }

  /** Halt execution as {@link shutdown} does, and keep the brain variables. */
  stop(): void {
    this.runtime?.stop();
  }

  think(currentTime: number): void {
    this.runtime?.think(currentTime);
  }

  private getLinkEnvironment(): BrainLinkEnvironment {
    if (this.linkEnvironment) {
      return this.linkEnvironment;
    }

    return {
      catalogs: List.from([this.services.edit.tiles]),
      actionResolver: this.services.runtime.actions,
      typeRegistry: this.services.runtime.types,
    };
  }
}
