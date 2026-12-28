import type { ReactNode } from "react";
import { useRef } from "react";
import type { ChangeList, PageChange, RuleChange, RuleChangeKind } from "../assistant/change-list";
import { useBrainPlaces } from "../conversation/brain-places";
import { FoldChevron } from "../conversation/FoldChevron";
import { RuleCard } from "../conversation/RuleCard";
import { showing } from "../conversation/references";
import { changeHeading, rulesGoneWords } from "./change-words";

/** What a row does where tapping it shows the thing it is about. */
const tappableClasses = "cursor-pointer rounded-lg transition-[filter] hover:brightness-110";

/** One row of the list: tappable where `onShow` shows what it is about, and the drawing alone where nothing stands to show. */
function Row({
  children,
  kind,
  onShow,
  ...marks
}: {
  children: ReactNode;
  kind: RuleChangeKind;
  onShow: (() => void) | undefined;
  "data-assistant-changed-rule"?: string;
  "data-assistant-changed-page"?: string;
}) {
  const drawn = (
    <>
      <span className="text-muted-foreground text-xs">{kind}</span>
      <span className={`max-w-full ${kind === "removed" ? "opacity-60" : ""}`}>{children}</span>
    </>
  );
  const layout = "flex w-full flex-col items-start justify-center gap-0.5 text-left pointer-coarse:min-h-11";
  return (
    <li {...marks} data-assistant-change={kind}>
      {onShow ? (
        <button type="button" onClick={onShow} className={`${layout} ${tappableClasses}`}>
          {drawn}
        </button>
      ) : (
        <div className={layout}>{drawn}</div>
      )}
    </li>
  );
}

function RuleRow({ change: { kind, rule } }: { change: RuleChange }) {
  const places = useBrainPlaces();
  return (
    <Row kind={kind} data-assistant-changed-rule={rule.ruleId} onShow={showing(places, "rule", rule.ruleId)}>
      <RuleCard rule={rule} line={places?.locateRule(rule.ruleId)?.line} />
    </Row>
  );
}

/** What changed on one page: the page itself where it came or went, then its rules. `isNamed` heads them with its name. */
function PageRows({ change: { kind, page, rules, rulesGone }, isNamed }: { change: PageChange; isNamed: boolean }) {
  const places = useBrainPlaces();
  return (
    <>
      {kind ? (
        <Row kind={kind} data-assistant-changed-page={page.pageId} onShow={showing(places, "page", page.pageId)}>
          <span className="text-card-foreground text-sm">
            the page <strong className="font-semibold">{page.name}</strong> {rulesGoneWords(rulesGone)}
          </span>
        </Row>
      ) : (
        isNamed && <li className="pt-1 text-muted-foreground text-xs">On {page.name}</li>
      )}
      {rules.map((change) => (
        <RuleRow key={change.rule.ruleId} change={change} />
      ))}
    </>
  );
}

/**
 * What a turn changed, folded to how many rules it added, changed and removed,
 * and opening to a row for each. A page is named where the rows are of more than
 * one. `onOpened` is called with the list once the person has opened it.
 */
export function ChangeListView({ changes, onOpened }: { changes: ChangeList; onOpened: (list: HTMLElement) => void }) {
  const list = useRef<HTMLDetailsElement>(null);
  return (
    <details
      ref={list}
      data-assistant-changes
      onToggle={() => {
        if (list.current?.open) onOpened(list.current);
      }}
      className="w-full rounded-[14px] border border-border bg-brain-ink/5 px-3 py-2"
    >
      <summary className="flex cursor-pointer list-none items-center gap-1 text-card-foreground text-sm pointer-coarse:min-h-11">
        {changeHeading(changes)}
        <FoldChevron />
      </summary>
      <ul className="mt-2 flex flex-col gap-2">
        {changes.pages.map((change) => (
          <PageRows key={change.page.pageId} change={change} isNamed={changes.pages.length > 1} />
        ))}
      </ul>
    </details>
  );
}
