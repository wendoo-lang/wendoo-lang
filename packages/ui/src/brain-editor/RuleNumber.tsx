import type { BrainRuleDef } from "@wendoo/core/brain/model";
import { type KeyboardEvent, type MouseEvent, type PointerEvent, type TouchEvent, useEffect, useRef } from "react";
import { usePageGrid } from "./PageGridContext";
import { kPageGridCellAttribute, pageGridCellKey } from "./page-grid-model";
import { useRuleDragController } from "./RuleDragContext";
import { kLitAttribute } from "./rule-elements";
import { kPillChromeClasses, kPillTransitionClasses } from "./rule-pill";

/** How long a finger rests on a rule's number before the rule's menu opens, in milliseconds. */
const kLongPressMs = 500;

/** The white line around the marked rule's number, with a gap of the rule's ground between. It takes no room. */
const kMarkedLineClasses = "outline-3 outline-offset-3 outline-brain-armed";

interface RuleNumberProps {
  ruleDef: BrainRuleDef;
  lineNumber: number;
  /** How many rules the page reads in all, which the number names this rule's place among. */
  ruleCount: number;
  /** Whether the rule is the marked one. */
  isMarked: boolean;
  /** Whether the page's selection rests on the number. */
  isSelected: boolean;
}

/**
 * The round handle at the head of a rule, which shows its number. A tap marks
 * the rule or lets the marked one go, a drag moves the rule by hand, and a
 * right-click or a long press that does not move opens the rule's menu. On the
 * marked rule the white line stands around it, clear of it by a gap.
 */
export function RuleNumber({ ruleDef, lineNumber, ruleCount, isMarked, isSelected }: RuleNumberProps) {
  const pageGrid = usePageGrid();
  const ruleId = ruleDef.ruleId();
  const dragController = useRuleDragController();
  const isDragging = dragController.draggingRuleId === ruleId;
  const longPressRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Whether the press under way became a drag or opened the menu, and is no tap.
  const pressHasActedRef = useRef(false);

  const endLongPress = () => clearTimeout(longPressRef.current);
  useEffect(() => () => clearTimeout(longPressRef.current), []);

  const openMenu = (x: number, y: number) => {
    endLongPress();
    dragController.abandonPress();
    pressHasActedRef.current = true;
    pageGrid?.openRuleMenu(ruleId, { x, y });
  };

  const handlePointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    pressHasActedRef.current = false;
    const { clientX, clientY, pointerType } = event;
    const isTracked = dragController.beginDrag(ruleDef, event, () => {
      endLongPress();
      pressHasActedRef.current = true;
    });
    if (isTracked && pointerType !== "mouse") {
      longPressRef.current = setTimeout(() => openMenu(clientX, clientY), kLongPressMs);
    }
  };

  // A finger lifted off a press that has acted presses nothing: the mouse events
  // the browser would send after it move the keyboard, which closes the menu.
  const handleTouchEnd = (event: TouchEvent<HTMLButtonElement>) => {
    if (pressHasActedRef.current) event.preventDefault();
  };

  const handleContextMenu = (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    if (dragController.draggingRuleId === null) openMenu(event.clientX, event.clientY);
  };

  const handleClick = () => {
    if (!pressHasActedRef.current) pageGrid?.markRule(isMarked ? undefined : ruleId);
  };

  // The keys of a marked rule are read by the page, which this press rises to.
  // Enter and Space do not click the number, whose tap lets the rule go.
  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    if (!isMarked && !event.metaKey && !event.ctrlKey && !event.repeat) pageGrid?.markRule(ruleId);
  };

  return (
    <button
      type="button"
      // The ::after widens what a finger can hit to 44px.
      className={`relative mb-7.5 h-9 w-9 touch-none rounded-full select-none [-webkit-touch-callout:none] after:absolute after:-inset-1.5 ${kPillChromeClasses} ${isMarked ? kMarkedLineClasses : ""} hover:scale-105 ${kPillTransitionClasses} font-semibold text-lg ${isDragging ? "cursor-grabbing" : "cursor-grab"}`}
      data-rule-handle={ruleId}
      aria-label={`Rule ${lineNumber} of ${ruleCount}`}
      aria-pressed={isMarked}
      {...(isMarked && { [kLitAttribute]: "" })}
      onPointerDown={handlePointerDown}
      onPointerUp={endLongPress}
      onPointerCancel={endLongPress}
      onTouchEnd={handleTouchEnd}
      onContextMenu={handleContextMenu}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      {...(pageGrid !== undefined && {
        [kPageGridCellAttribute]: pageGridCellKey({ kind: "handle", ruleId }),
        tabIndex: isSelected ? 0 : -1,
      })}
    >
      {lineNumber}
    </button>
  );
}
