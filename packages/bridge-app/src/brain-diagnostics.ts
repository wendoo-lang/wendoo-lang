import type { IBrainDef } from "@wendoo/core/app";
import type { IBrainActionTileDef, IBrainRuleDef, IBrainTileSet } from "@wendoo/core/brain";
import { type DiagCode, type DiagnosticSeverity, diagnosticSeverity, TypeDiagCode } from "@wendoo/core/brain/compiler";
import { BrainRuleDef } from "@wendoo/core/brain/model";
import type { ActionKey } from "@wendoo/core/runtime";
import type { TileCompileDiagnostics } from "./user-tile-registration.js";

/**
 * One brain diagnostic as the compiler emitted it: the stable code, the rule
 * location within the brain, and the compiler's message text verbatim.
 * Rendered on console-style surfaces only, where machine forms are the
 * expected content.
 */
export interface BrainDiagnosticEntry {
  /** Stable diagnostic code of the underlying parse or type diagnostic. */
  readonly code: number;
  /** Rule location within the brain: the page name followed by the rule chain. */
  readonly location: string;
  /** The compiler's diagnostic message, verbatim. */
  readonly message: string;
  /** How severe the problem is. In a rule, an `error` keeps the brain from being built and a `warning` does not. Absent where that is not known. */
  readonly severity?: DiagnosticSeverity;
  /** Id of the page the problem is on, the first of them where it is on several. Absent for one that is on no page. */
  readonly pageId?: string;
}

function collectRuleDiagnostics(rule: IBrainRuleDef, pageId: string, out: BrainDiagnosticEntry[]): void {
  if (rule instanceof BrainRuleDef) {
    const result = rule.when().typecheckResult();
    if (result) {
      const location = rule.getLocationPath();
      const add = ({ code, message }: { readonly code: DiagCode; readonly message: string }): void => {
        out.push({ code, location, message, severity: diagnosticSeverity(code), pageId });
      };
      result.whenParseResult.diags.forEach(add);
      result.doParseResult.diags.forEach(add);
      result.typeInfo.diags.forEach((diag) => {
        if (diag.code !== TypeDiagCode.DataTypeConverted) {
          add(diag);
        }
      });
    }
  }
  rule.children().forEach((child) => {
    collectRuleDiagnostics(child, pageId, out);
  });
}

/**
 * Collect a brain's error diagnostics from the typecheck results stored on its
 * rules, verbatim. Reads stored state only; the brain is not re-typechecked.
 * A rule that has never been typechecked contributes nothing, and
 * informational type-conversion diagnostics are excluded.
 *
 * @param brain - The brain to read.
 */
export function collectBrainErrorDiagnostics(brain: IBrainDef): readonly BrainDiagnosticEntry[] {
  const out: BrainDiagnosticEntry[] = [];
  brain.pages().forEach((page) => {
    page.children().forEach((rule) => {
      collectRuleDiagnostics(rule, page.pageId(), out);
    });
  });
  return out;
}

/**
 * Look up a user tile's compile diagnostics and defining source path by the
 * tile's {@link ActionKey}. Returns `undefined` when the tile compiled cleanly
 * or is absent from the latest compile. Supplied by the host, which holds the
 * latest workspace compile.
 */
export type TileCompileDiagnosticsLookup = (key: ActionKey) => TileCompileDiagnostics | undefined;

function composeTileLocation(path: string, diagnostic: TileCompileDiagnostics["diagnostics"][number]): string {
  if (diagnostic.line === undefined) {
    return path;
  }
  if (diagnostic.column === undefined) {
    return `${path}:${diagnostic.line}`;
  }
  return `${path}:${diagnostic.line}:${diagnostic.column}`;
}

/** Add the key of each action tile of `rule` that `pages` lacks, with the page it is on. */
function collectRuleTileKeys(rule: IBrainRuleDef, pageId: string, pages: Map<ActionKey, string>): void {
  const collectSide = (side: IBrainTileSet): void => {
    side.tiles().forEach((tile) => {
      if ("action" in tile) {
        const { key } = (tile as IBrainActionTileDef).action;
        if (!pages.has(key)) {
          pages.set(key, pageId);
        }
      }
    });
  };
  collectSide(rule.when());
  collectSide(rule.do());
  rule.children().forEach((child) => {
    collectRuleTileKeys(child, pageId, pages);
  });
}

/**
 * Collect compile diagnostics for the broken user tiles a brain uses, verbatim.
 * Traverses every rule's WHEN and DO tiles (recursing into child rules), and for
 * each DISTINCT action tile key resolves the tile's compile diagnostics through
 * `lookup`. A tile used in several rules contributes its diagnostics once. Each
 * emitted entry carries the compiler's `code` and `message` unchanged and a
 * `location` composed from the tile's source path and the diagnostic's
 * `line`/`column`, and the first page that uses the tile. A brain whose tiles all compiled cleanly yields an empty list.
 *
 * @param brain - The brain to traverse.
 * @param lookup - Resolves a tile key to its compile diagnostics and source path.
 */
export function collectBrainTileCompileDiagnostics(
  brain: IBrainDef,
  lookup: TileCompileDiagnosticsLookup
): readonly BrainDiagnosticEntry[] {
  const pages = new Map<ActionKey, string>();
  brain.pages().forEach((page) => {
    page.children().forEach((rule) => {
      collectRuleTileKeys(rule, page.pageId(), pages);
    });
  });

  const out: BrainDiagnosticEntry[] = [];
  pages.forEach((pageId, key) => {
    const tileDiagnostics = lookup(key);
    if (!tileDiagnostics) {
      return;
    }
    tileDiagnostics.diagnostics.forEach((diagnostic) => {
      out.push({
        code: diagnostic.code,
        location: composeTileLocation(tileDiagnostics.path, diagnostic),
        message: diagnostic.message,
        severity: diagnostic.severity,
        pageId,
      });
    });
  });
  return out;
}
