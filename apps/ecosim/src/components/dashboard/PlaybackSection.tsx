import { Pause, Play } from "lucide-react";
import type { RefObject } from "react";
import type { SoundBlock } from "@/game/sound-output";
import { PanelSlider } from "./PanelSlider";
import { SwitchRow } from "./SwitchRow";

interface PlaybackSectionProps {
  isPlaying: boolean;
  onTogglePlay: (playing: boolean) => void;
  /** Whether the person has muted the sounds. */
  soundsMuted: boolean;
  /** Whether the browser keeps the sounds from being heard. */
  soundBlock: SoundBlock;
  /** Holds, from the start of a press on the sound switch to its click, whether the switch was on. Keep it between renders. */
  wasSoundOnRef: RefObject<boolean | undefined>;
  /** Asked only for a change of {@link soundsMuted}. */
  onMuteSounds: (muted: boolean) => void;
  timeSpeed: number;
  onTimeSpeedChange: (speed: number) => void;
}

/**
 * The button that pauses and resumes the simulation, the slider for how fast it
 * runs, and the switch for the sounds of its creatures. The switch is off while
 * they are muted or blocked, and a press that finds it off never mutes.
 */
export function PlaybackSection({
  isPlaying,
  onTogglePlay,
  soundsMuted,
  soundBlock,
  wasSoundOnRef,
  onMuteSounds,
  timeSpeed,
  onTimeSpeedChange,
}: PlaybackSectionProps) {
  const action = isPlaying ? "Pause" : "Play";
  const Icon = isPlaying ? Pause : Play;
  const isSoundOn = !soundsMuted && soundBlock === "none";
  const pressSound = () => {
    // The press may itself have lifted the block since it began.
    const wasOn = wasSoundOnRef.current ?? isSoundOn;
    wasSoundOnRef.current = undefined;
    if (wasOn) onMuteSounds(true);
    else if (soundsMuted) onMuteSounds(false);
  };
  return (
    <section aria-label="Playback" className="rounded-2xl bg-panel py-1.5 pr-3.5 pl-2">
      <div className="flex items-center gap-x-2">
        <button
          type="button"
          data-testid="play-toggle"
          onClick={() => onTogglePlay(!isPlaying)}
          aria-label={action}
          title={action}
          className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full bg-foreground text-background transition-colors hover:bg-foreground/85"
        >
          <Icon className="size-5 fill-current" aria-hidden="true" />
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-x-2">
            <span id="time-scale-label" className="text-sm font-medium">
              Time Scale
            </span>
            <span className="text-[0.9375rem] font-semibold tabular-nums">{timeSpeed.toFixed(1)}x</span>
          </div>
          <PanelSlider
            className="w-full"
            value={[timeSpeed]}
            onValueChange={([value]) => onTimeSpeedChange(value)}
            min={0}
            max={2}
            step={0.1}
            aria-labelledby="time-scale-label"
          />
        </div>
      </div>
      <div className="mt-1 pl-1.5">
        <SwitchRow
          id="sound-toggle"
          label="Sound"
          checked={isSoundOn}
          onCheckedChange={pressSound}
          onPressStart={() => {
            wasSoundOnRef.current = isSoundOn;
          }}
          isNudged={soundBlock === "missed" && !soundsMuted}
        />
      </div>
    </section>
  );
}
