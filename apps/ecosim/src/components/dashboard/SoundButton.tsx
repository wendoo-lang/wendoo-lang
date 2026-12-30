import { Volume2, VolumeX } from "lucide-react";
import type { KeyboardEvent, RefObject } from "react";
import type { SoundBlock } from "@/game/sound-output";

export interface SoundButtonProps {
  /** Whether the person has muted the sounds. */
  soundsMuted: boolean;
  /** Whether the browser keeps the sounds from being heard. */
  soundBlock: SoundBlock;
  /** Holds, from the start of a press to its click, whether the button was on. Keep it between renders. */
  wasSoundOnRef: RefObject<boolean | undefined>;
  /** Asked only for a change of {@link soundsMuted}. */
  onMuteSounds: (muted: boolean) => void;
}

/**
 * The speaker button. It is off while the sounds are muted or blocked, a press
 * that finds it off never mutes, and it glows once when a sound was missed. It is
 * named for what a press does.
 */
export function SoundButton({ soundsMuted, soundBlock, wasSoundOnRef, onMuteSounds }: SoundButtonProps) {
  const isSoundOn = !soundsMuted && soundBlock === "none";
  const isNudged = soundBlock === "missed" && !soundsMuted;
  const startPress = () => {
    wasSoundOnRef.current = isSoundOn;
  };
  const startKeyPress = (event: KeyboardEvent) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    if (!event.repeat) startPress();
    // Each repeat of a held Enter would click again.
    else if (event.key === "Enter") event.preventDefault();
  };
  const press = () => {
    // The press may itself have lifted the block since it began.
    const wasOn = wasSoundOnRef.current ?? isSoundOn;
    wasSoundOnRef.current = undefined;
    if (wasOn) onMuteSounds(true);
    else if (soundsMuted) onMuteSounds(false);
  };
  const action = isSoundOn ? "Mute sounds" : "Turn sounds on";
  const Icon = isSoundOn ? Volume2 : VolumeX;
  return (
    <button
      type="button"
      data-testid="sound-toggle"
      data-state={isSoundOn ? "on" : "off"}
      data-nudged={isNudged || undefined}
      aria-label={action}
      title={action}
      onPointerDown={startPress}
      onKeyDown={startKeyPress}
      onClick={press}
      className="flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-foreground transition-colors hover:bg-panel data-[state=off]:text-muted-foreground motion-safe:data-nudged:animate-nudge"
    >
      <Icon className="size-5" aria-hidden="true" />
    </button>
  );
}
