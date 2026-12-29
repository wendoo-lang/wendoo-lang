import { Pause, Play, Volume2, VolumeX } from "lucide-react";
import { PanelSlider } from "./PanelSlider";

interface PlaybackSectionProps {
  isPlaying: boolean;
  onTogglePlay: (playing: boolean) => void;
  soundsMuted: boolean;
  onMuteSounds: (muted: boolean) => void;
  timeSpeed: number;
  onTimeSpeedChange: (speed: number) => void;
}

/**
 * The button that pauses and resumes the simulation, the one that mutes the
 * sounds of its creatures, and the slider for how fast it runs.
 */
export function PlaybackSection({
  isPlaying,
  onTogglePlay,
  soundsMuted,
  onMuteSounds,
  timeSpeed,
  onTimeSpeedChange,
}: PlaybackSectionProps) {
  const action = isPlaying ? "Pause" : "Play";
  const Icon = isPlaying ? Pause : Play;
  const soundAction = soundsMuted ? "Unmute sounds" : "Mute sounds";
  const SoundIcon = soundsMuted ? VolumeX : Volume2;
  return (
    <section aria-label="Playback" className="flex items-center gap-x-1 rounded-2xl bg-panel py-1.5 pr-3.5 pl-2">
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
      <button
        type="button"
        data-testid="mute-toggle"
        onClick={() => onMuteSounds(!soundsMuted)}
        aria-label={soundAction}
        title={soundAction}
        className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full text-foreground transition-colors hover:bg-foreground/10"
      >
        <SoundIcon className={`size-5 ${soundsMuted ? "text-muted-foreground" : ""}`} aria-hidden="true" />
      </button>
      <div className="ml-1 min-w-0 flex-1">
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
    </section>
  );
}
