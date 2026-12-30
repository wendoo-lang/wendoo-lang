import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  type LucideIcon,
  MoreHorizontal,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { type KeyboardEvent, useLayoutEffect, useRef } from "react";
import { BarButton, kBarShadow } from "./BarButton";
import { useTr } from "./BrainEditorContext";
import { kPickerWellFill } from "./brain-desk";
import {
  decideMarkedRuleKey,
  type MarkedRuleKeyEffect,
  type RuleMoveDirection,
  type RuleOperation,
} from "./page-grid-model";
import { kRuleBarPhraseContext, RuleMenu } from "./RuleMenu";
import { kRuleBarAttribute } from "./rule-elements";
import { dropBar } from "./rule-glide";

/** The height of the rule bar with the space below its controls, in CSS pixels. */
export const kRuleBarHeight = 60;

/** The four arrows, from left to right. */
const kArrows: readonly { readonly direction: RuleMoveDirection; readonly icon: LucideIcon; readonly name: string }[] =
  [
    { direction: "up", icon: ArrowUp, name: "Move rule {number} up" },
    { direction: "down", icon: ArrowDown, name: "Move rule {number} down" },
    { direction: "outdent", icon: ArrowLeft, name: "Bring rule {number} out" },
    { direction: "indent", icon: ArrowRight, name: "Tuck rule {number} under the rule above" },
  ];

export interface RuleBarProps {
  /** The number of the marked rule. */
  lineNumber: number;
  /** The steps the rule can take right now. */
  directions: readonly RuleMoveDirection[];
  /** True while a tool is part way through an edit, when nothing here changes the page. */
  isBusy: boolean;
  /** How far above its place the bar starts out, in CSS pixels, as it takes over from the picker's bar. */
  dropHeight?: number;
  onStep: (direction: RuleMoveDirection) => void;
  onOperate: (operation: RuleOperation) => void;
  onClose: () => void;
  /** Carries out a key pressed on one of the bar's controls that is the marked rule's own. */
  onKeyEffect: (effect: MarkedRuleKeyEffect) => void;
}

/**
 * The bar that acts on the marked rule, docked at the bottom of the rules in the
 * picker's place: Delete, the four steps, New rule above where the bar is wide
 * enough for it, the rule's menu and Close. A control with nothing to do keeps the
 * keyboard and says that it is disabled. The keys of the marked rule work here as
 * on its number, but for Enter and Space, which press the control.
 */
export function RuleBar(props: RuleBarProps) {
  const { lineNumber, directions, isBusy, dropHeight = 0, onStep, onOperate, onClose, onKeyEffect } = props;
  const translate = useTr();
  const tr = (source: string) => translate(source, { number: lineNumber }, kRuleBarPhraseContext);
  const barRef = useRef<HTMLElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the bar drops once, as it appears
  useLayoutEffect(() => {
    if (barRef.current) dropBar(barRef.current, dropHeight);
  }, []);

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    // The open menu serves its own keys.
    if (!event.currentTarget.contains(event.target as Element)) return;
    const effect = decideMarkedRuleKey(
      { key: event.key, withCommand: event.metaKey || event.ctrlKey, isRepeat: event.repeat },
      "bar"
    );
    if (effect === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    onKeyEffect(effect);
  };

  return (
    <section
      ref={barRef}
      {...{ [kRuleBarAttribute]: "" }}
      aria-label={tr("Rule bar")}
      className="brain-dock-fade @container pointer-events-none flex items-start justify-center gap-1 px-1 pt-1 sm:gap-2.5"
      style={{ height: kRuleBarHeight }}
      onKeyDown={handleKeyDown}
    >
      <BarButton
        icon={Trash2}
        name={tr("Delete rule {number}")}
        tone="destructive"
        data-rule-operation="delete"
        aria-disabled={isBusy}
        onClick={() => {
          if (!isBusy) onOperate("delete");
        }}
      />
      <div
        className="pointer-events-auto flex min-w-0 max-w-57 flex-1 items-stretch overflow-hidden rounded-full border-2 border-brain-accent/40"
        style={{ background: kPickerWellFill, boxShadow: kBarShadow }}
      >
        {kArrows.map(({ direction, icon: Icon, name }) => {
          const isOffered = directions.includes(direction);
          return (
            <button
              key={direction}
              type="button"
              aria-label={tr(name)}
              title={tr(name)}
              aria-disabled={!isOffered}
              data-rule-step={direction}
              onClick={() => {
                if (isOffered) onStep(direction);
              }}
              className={`inline-flex min-h-10 min-w-0 flex-1 items-center justify-center rounded-full text-brain-ink/80 transition-colors -outline-offset-2 ${
                isOffered ? "cursor-pointer hover:bg-brain-ink/10 hover:text-brain-ink" : "cursor-default opacity-40"
              }`}
            >
              <Icon className="h-5 w-5" aria-hidden="true" />
            </button>
          );
        })}
      </div>
      {/* Laid out from the width, inside the bar's padding, at which every control is 44 px wide: with the
          narrow gap of a small window, and with the wide gap. */}
      <div className="hidden max-sm:@min-[23.25rem]:flex @min-[24.75rem]:flex">
        <BarButton
          icon={Plus}
          name={tr("Add a rule above rule {number}")}
          data-rule-operation="insert-above"
          aria-disabled={isBusy}
          onClick={() => {
            if (!isBusy) onOperate("insert-above");
          }}
        />
      </div>
      <RuleMenu isBusy={isBusy} onOperate={onOperate}>
        <BarButton icon={MoreHorizontal} name={tr("Actions for rule {number}")} data-rule-menu="" />
      </RuleMenu>
      <BarButton icon={X} name={tr("Let go of rule {number}")} data-rule-bar-close="" onClick={onClose} />
    </section>
  );
}
