import type { TurnActivity } from "@wendoo/assistant-harness";
import { assistantBubbleClasses, PresenceDots } from "../conversation/bubbles";

/** What each activity reads as, to the person and to assistive technology alike. */
export const activityLabels: Readonly<Record<TurnActivity, string>> = {
  thinking: "thinking",
  reading: "reading",
  editing: "editing",
  checking: "checking",
  "waiting-to-retry": "the service is busy, trying again",
};

/** Says that the assistant is at work, and at what. Stands from the start of a turn to its end. */
export function ActivityIndicator({ activity }: { activity: TurnActivity }) {
  return (
    <div
      data-assistant-activity={activity}
      className={`${assistantBubbleClasses} flex items-center gap-2 text-muted-foreground text-xs`}
    >
      <PresenceDots />
      <span>{activityLabels[activity]}</span>
    </div>
  );
}

/**
 * Tells assistive technology what the running turn is at, each time that
 * changes. Keep it mounted whether or not a turn runs, or its first word goes
 * unheard.
 */
export function ActivityAnnouncer({ activity }: { activity: TurnActivity | undefined }) {
  return <output className="sr-only">{activity && activityLabels[activity]}</output>;
}
