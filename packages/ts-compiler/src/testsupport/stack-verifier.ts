import { normalizeHostCallArgBuffers, stackEffect } from "../compiler/emit.js";
import type { IrNode } from "../compiler/ir.js";

/**
 * What a {@link StackProblem} reports:
 * - `underflow`: the node takes more values than the stack holds.
 * - `join`: two paths reach the node with different stack heights.
 * - `set-out-of-reach`: a `StackSetRel` writes below the bottom of the stack.
 * - `return-leaves-values`: a `Return` leaves values below the one it returns.
 * - `statement-not-at-zero`: a statement starts with values on the stack.
 * - `runs-off-end`: a path reaches the end of the function without a `Return`.
 */
export type StackProblemKind =
  | "underflow"
  | "join"
  | "set-out-of-reach"
  | "return-leaves-values"
  | "statement-not-at-zero"
  | "runs-off-end";

/** One inconsistency in the stack heights of a lowered function. */
export interface StackProblem {
  kind: StackProblemKind;
  /** Index of the node in the IR as it is emitted; the number of nodes for `runs-off-end`. */
  index: number;
  /** Kind of that node; undefined for `runs-off-end`. */
  nodeKind: IrNode["kind"] | undefined;
  /** Source line of that node, where it has a span. */
  line: number | undefined;
  /** Stack height on the path that found the problem, before the node. */
  height: number;
  /** For `join`: the height another path reached the node with. */
  otherHeight?: number;
}

/** One line that says what `problem` is and where. */
export function describeProblem(problem: StackProblem): string {
  const where = problem.nodeKind === undefined ? "end of function" : `node ${problem.index} (${problem.nodeKind})`;
  const line = problem.line === undefined ? "" : `, line ${problem.line}`;
  const other = problem.otherHeight === undefined ? "" : `, another path has ${problem.otherHeight}`;
  return `${problem.kind} at ${where}${line}: stack height ${problem.height}${other}`;
}

/**
 * Check the stack heights of one lowered function, which starts with an empty
 * stack. The IR is checked as it is emitted, with the argument buffers of host
 * calls built. Every node a path from the first node reaches is checked once;
 * a node no path reaches is not. Returns the problems found, none for
 * consistent IR. Throws where `normalizeHostCallArgBuffers` does.
 */
export function verifyStack(ir: readonly IrNode[]): StackProblem[] {
  const nodes = normalizeHostCallArgBuffers(ir);
  const problems: StackProblem[] = [];
  const labelIndex = new Map<number, number>();
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]!.node;
    if (node.kind === "Label") labelIndex.set(node.labelId, i);
  }

  const report = (kind: StackProblemKind, index: number, height: number, otherHeight?: number): void => {
    const node = nodes[index]?.node;
    problems.push({
      kind,
      index,
      nodeKind: node?.kind,
      line: node?.span?.startLine,
      height,
      ...(otherHeight === undefined ? {} : { otherHeight }),
    });
  };

  // heightBefore[i] is the stack height before node i on the first path that reached it.
  const heightBefore: (number | undefined)[] = new Array(nodes.length + 1).fill(undefined);
  const arrive = (index: number, height: number): boolean => {
    const known = heightBefore[index];
    if (known === undefined) {
      heightBefore[index] = height;
      return true;
    }
    if (known !== height) report("join", index, height, known);
    return false;
  };

  const pending: number[] = [];
  if (arrive(0, 0)) pending.push(0);
  while (pending.length > 0) {
    let index = pending.pop()!;
    let height = heightBefore[index]!;
    for (;;) {
      if (index === nodes.length) {
        report("runs-off-end", index, height);
        break;
      }
      const node = nodes[index]!.node;
      if (node.isStatementBoundary && node.kind !== "Await" && height !== 0) {
        report("statement-not-at-zero", index, height);
      }
      const effect = stackEffect(node);
      if (height < effect.pops) {
        report("underflow", index, height);
        break;
      }
      if (node.kind === "StackSetRel" && node.d > height - 2) {
        report("set-out-of-reach", index, height);
      }
      height += effect.pushes - effect.pops;
      if (node.kind === "Return") {
        if (height !== 0) report("return-leaves-values", index, height + 1);
        break;
      }
      if (node.kind === "Jump" || node.kind === "JumpIfFalse" || node.kind === "JumpIfTrue") {
        const target = labelIndex.get(node.labelId);
        if (target !== undefined && arrive(target, height)) pending.push(target);
        if (node.kind === "Jump") break;
      }
      index++;
      if (!arrive(index, height)) break;
    }
  }
  return problems;
}
