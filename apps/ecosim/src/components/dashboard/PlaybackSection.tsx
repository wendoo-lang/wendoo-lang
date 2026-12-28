import { Pause, Play } from "lucide-react";
import { PanelSlider } from "./PanelSlider";

interface PlaybackSectionProps {
  isPlaying: boolean;
  onTogglePlay: (playing: boolean) => void;
  timeSpeed: number;
  onTimeSpeedChange: (speed: number) => void;
}

/** The button that pauses and resumes the simulation, and the slider for how fast it runs. */
export function PlaybackSection({ isPlaying, onTogglePlay, timeSpeed, onTimeSpeedChange }: PlaybackSectionProps) {
  const action = isPlaying ? "Pause" : "Play";
  const Icon = isPlaying ? Pause : Play;
  return (
    <section
      aria-label="Playback"
      className="flex flex-wrap items-center gap-x-2.5 rounded-2xl bg-panel py-1.5 pr-3.5 pl-2"
    >
      <button
        type="button"
        onClick={() => onTogglePlay(!isPlaying)}
        aria-label={action}
        title={action}
        className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full bg-foreground text-background transition-colors hover:bg-foreground/85"
      >
        <Icon className="size-5 fill-current" aria-hidden="true" />
      </button>
      <span id="time-scale-label" className="text-sm font-medium">
        Time Scale
      </span>
      <PanelSlider
        value={[timeSpeed]}
        onValueChange={([value]) => onTimeSpeedChange(value)}
        min={0}
        max={2}
        step={0.1}
        aria-labelledby="time-scale-label"
      />
      <span className="min-w-[4ch] text-right text-[0.9375rem] font-semibold tabular-nums">
        {timeSpeed.toFixed(1)}x
      </span>
    </section>
  );
}
