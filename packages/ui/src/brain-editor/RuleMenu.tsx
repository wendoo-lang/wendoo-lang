import { type ReactNode, useRef, useSyncExternalStore } from "react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../ui/dropdown-menu";
import { useTr } from "./BrainEditorContext";
import type { RuleOperation } from "./page-grid-model";
import { hasRuleInClipboard, onClipboardChanged } from "./rule-clipboard";
import { kEditorPopupAttribute } from "./rule-elements";

/** Context tag the rule bar's own prose is looked up under. */
export const kRuleBarPhraseContext = "rule-bar";

/** The entries of a rule's menu, in order. */
const kEntries: readonly { readonly operation: RuleOperation; readonly label: string }[] = [
  { operation: "insert-above", label: "New rule above" },
  { operation: "insert-below", label: "New rule below" },
  { operation: "copy", label: "Copy" },
  { operation: "cut", label: "Cut" },
  { operation: "paste-above", label: "Paste above" },
  { operation: "paste-below", label: "Paste below" },
];

/** The entries a rule's menu holds: the pastes only while a rule is on the clipboard. */
export function ruleMenuOperations(clipboardHoldsRule: boolean): RuleOperation[] {
  return kEntries
    .map((entry) => entry.operation)
    .filter((operation) => clipboardHoldsRule || !(operation === "paste-above" || operation === "paste-below"));
}

interface RuleMenuProps {
  /** The element the menu opens from. */
  children: ReactNode;
  /** Whether the menu is open; left out where a press on `children` opens it. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** True while only Copy can run. */
  isBusy: boolean;
  onOperate: (operation: RuleOperation) => void;
  /** Called in place of the keyboard going back to `children`, once the menu has closed on no choice or on Copy. */
  onCloseFocus?: () => void;
}

/**
 * The menu of the marked rule. A choice other than Copy leaves the keyboard to
 * whatever the operation marked or armed.
 */
export function RuleMenu({ children, open, onOpenChange, isBusy, onOperate, onCloseFocus }: RuleMenuProps) {
  const tr = useTr();
  const clipboardHoldsRule = useSyncExternalStore(onClipboardChanged, hasRuleInClipboard, hasRuleInClipboard);
  const keyboardIsPlaced = useRef(false);
  const offered = ruleMenuOperations(clipboardHoldsRule);
  return (
    // The open menu takes no pointer events from the rest of the page, so the rules keep scrolling under it.
    <DropdownMenu modal={false} open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent
        {...{ [kEditorPopupAttribute]: "" }}
        align="start"
        onCloseAutoFocus={(event) => {
          if (!keyboardIsPlaced.current && onCloseFocus === undefined) return;
          event.preventDefault();
          if (!keyboardIsPlaced.current) onCloseFocus?.();
          keyboardIsPlaced.current = false;
        }}
      >
        {kEntries
          .filter((entry) => offered.includes(entry.operation))
          .map(({ operation, label }) => (
            <DropdownMenuItem
              key={operation}
              data-rule-operation={operation}
              disabled={isBusy && operation !== "copy"}
              onSelect={() => {
                keyboardIsPlaced.current = operation !== "copy";
                onOperate(operation);
              }}
            >
              {tr(label, undefined, kRuleBarPhraseContext)}
            </DropdownMenuItem>
          ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
