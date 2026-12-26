import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/**
 * One line of the spending file. A call writes `reserved`, the most it can
 * cost, before it is made, and `cost` once it is over. A call with no `cost`
 * line was cut short with its process and counts at what it reserved.
 */
type SpendingLine =
  | { readonly id: string; readonly at: string; readonly run: string; readonly reserved: number }
  | { readonly id: string; readonly at: string; readonly cost: number };

/** Money set aside for one model call. */
export interface Reservation {
  /** Replace what was set aside by what the call cost. Only the first call of it counts. */
  settle(cost: number): void;
}

/**
 * Dollars spent by every invocation so far, from the spending file at `path`; 0
 * when there is none. Throws for a file with a line it cannot read, so that
 * money is never forgotten.
 */
export function readSpent(path: string): number {
  if (!existsSync(path)) return 0;
  const byCall = new Map<string, number>();
  for (const [index, text] of readFileSync(path, "utf8").split("\n").entries()) {
    if (text === "") continue;
    let line: SpendingLine | undefined;
    try {
      line = JSON.parse(text) as SpendingLine;
    } catch {}
    const amount = line && ("cost" in line ? line.cost : line.reserved);
    if (!line?.id || typeof amount !== "number" || !(amount >= 0)) {
      throw new Error(`line ${index + 1} of ${path} cannot be read; correct it before spending more`);
    }
    byCall.set(line.id, amount);
  }
  return [...byCall.values()].reduce((sum, amount) => sum + amount, 0);
}

/**
 * The money all invocations share under one total limit. The file it keeps is
 * the memory: every reservation and cost is in it before this object acts on
 * it. One process at a time holds the file; call {@link Spending.release} at
 * the end.
 */
export class Spending {
  private settled: number;
  private readonly open = new Map<string, number>();
  private readonly waiting = new Set<() => void>();
  private isClosed = false;

  /** Takes the file at `path` for this process. Throws when another has it, or it cannot be read. */
  constructor(
    private readonly path: string,
    readonly limit: number
  ) {
    mkdirSync(dirname(path), { recursive: true });
    try {
      writeFileSync(this.lockPath, `${process.pid}\n`, { flag: "wx" });
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== "EEXIST") throw cause;
      const holder = readFileSync(this.lockPath, "utf8").trim();
      throw new Error(`process ${holder} is spending already. If it is gone, delete ${this.lockPath} and start again`);
    }
    try {
      this.settled = readSpent(path);
    } catch (cause) {
      this.release();
      throw cause;
    }
  }

  /** Dollars spent for good, over all invocations. */
  get spent(): number {
    return this.settled;
  }

  /** Whether no further call may start. */
  get closed(): boolean {
    return this.isClosed;
  }

  /** Whether `most` could still fit once every open reservation settles at nothing. */
  couldFit(most: number): boolean {
    return !this.isClosed && this.settled + most <= this.limit;
  }

  /** Set `most` dollars aside for a call of `run`, or return `undefined` when they do not fit now. */
  reserve(most: number, run: string): Reservation | undefined {
    const reserved = [...this.open.values()].reduce((sum, amount) => sum + amount, 0);
    if (!this.couldFit(most + reserved)) return undefined;
    const id = randomUUID();
    this.write({ id, at: new Date().toISOString(), run, reserved: most });
    this.open.set(id, most);
    return { settle: (cost) => this.settle(id, cost) };
  }

  /** Resolves when a reservation next settles, or this closes. */
  changed(): Promise<void> {
    return new Promise((resolve) => this.waiting.add(resolve));
  }

  /** Let no further call start. The ones under way settle as usual. */
  close(): void {
    this.isClosed = true;
    this.wake();
  }

  /** Close, and give the file up. */
  release(): void {
    this.close();
    rmSync(this.lockPath);
  }

  private get lockPath(): string {
    return `${this.path}.lock`;
  }

  private settle(id: string, cost: number): void {
    if (!this.open.has(id)) return;
    this.write({ id, at: new Date().toISOString(), cost });
    this.open.delete(id);
    this.settled += cost;
    this.wake();
  }

  private write(line: SpendingLine): void {
    appendFileSync(this.path, `${JSON.stringify(line)}\n`);
  }

  private wake(): void {
    for (const resolve of this.waiting) resolve();
    this.waiting.clear();
  }
}
