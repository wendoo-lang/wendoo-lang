import { Pause, Play } from "lucide-react";
import { PanelSlider } from "./PanelSlider";
import { SoundButton, type SoundButtonProps } from "./SoundButton";

interface PlaybackSectionProps extends SoundButtonProps {
  isPlaying: boolean;
  onTogglePlay: (playing: boolean) => void;
  timeSpeed: number;
  onTimeSpeedChange: (speed: number) => void;
}

/**
 * Playback in one row: the button that pauses and resumes the simulation, the
 * slider for how fast it runs, and the button for the sounds of its creatures.
 */
export function PlaybackSection({
  isPlaying,
  onTogglePlay,
  timeSpeed,
  onTimeSpeedChange,
  ...sound
}: PlaybackSectionProps) {
  const action = isPlaying ? "Pause" : "Play";
  const Icon = isPlaying ? Pause : Play;
  return (
    <section aria-label="Playback" className="flex shrink-0 items-center gap-x-2 pl-1.5">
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
      <PanelSlider
        className="ml-1"
        title="Time Scale"
        value={[timeSpeed]}
        onValueChange={([value]) => onTimeSpeedChange(value)}
        min={0}
        max={2}
        step={0.1}
        aria-label="Time Scale"
      />
      <span className="min-w-[4ch] text-right text-[0.9375rem] font-semibold tabular-nums">
        {timeSpeed.toFixed(1)}x
      </span>
      <SoundButton {...sound} />
    </section>
  );
}
