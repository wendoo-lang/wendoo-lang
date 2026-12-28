import { Pause, Play } from "lucide-react";
import { type RefObject, useEffect, useRef, useState } from "react";
import { useEcosimEnvironment } from "@/contexts/ecosim-environment";
import { type HomeWorld, startHomeWorld } from "@/game/home/home-world";

interface LiveWorldProps {
  /** Whether the rest of the page has what it shows. The world starts after that has been painted, and then stays. */
  isPageReady: boolean;
  /** The element the creatures keep to the right of, where it stands beside the world. */
  clearOfRef: RefObject<HTMLElement | null>;
}

/**
 * The calm world of the home screen, over the whole of the positioned element
 * around it, with a button that pauses it. The world is created with this
 * component and destroyed with it. Where it cannot start, nothing shows.
 */
export function LiveWorld({ isPageReady, clearOfRef }: LiveWorldProps) {
  const store = useEcosimEnvironment();
  const parentRef = useRef<HTMLDivElement>(null);
  const worldRef = useRef<HomeWorld | null>(null);
  const [isDue, setIsDue] = useState(false);
  const [isShown, setIsShown] = useState(false);
  const [isPaused, setIsPaused] = useState(() => store.getHomeWorldPaused());

  useEffect(() => {
    if (!isPageReady || isDue) return;
    let afterPaint: ReturnType<typeof setTimeout> | undefined;
    const frame = requestAnimationFrame(() => {
      afterPaint = setTimeout(() => setIsDue(true), 0);
    });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(afterPaint);
    };
  }, [isPageReady, isDue]);

  useEffect(() => {
    const [parent, clearOf] = [parentRef.current, clearOfRef.current];
    if (!isDue || !parent || !clearOf) return;
    try {
      const world = startHomeWorld({ parent, clearOf }, store.getHomeWorldPaused(), () => setIsShown(true));
      worldRef.current = world;
      return () => {
        worldRef.current = null;
        world.destroy();
        setIsShown(false);
      };
    } catch (error) {
      console.warn("The world of the home screen could not start:", error);
    }
  }, [isDue, clearOfRef, store]);

  const togglePaused = () => {
    store.updateHomeWorldPaused(!isPaused);
    worldRef.current?.setPaused(!isPaused);
    setIsPaused(!isPaused);
  };

  const action = isPaused ? "Play animation" : "Pause animation";
  const Icon = isPaused ? Play : Pause;
  return (
    <>
      <div
        ref={parentRef}
        role="img"
        aria-label="Herbivores and a carnivore drifting among plants"
        aria-hidden={!isShown}
        className={`pointer-events-none absolute inset-0 overflow-hidden transition-opacity duration-700 ${isShown ? "" : "opacity-0"}`}
      />
      {isShown && (
        <button
          type="button"
          onClick={togglePaused}
          aria-label={action}
          title={action}
          className="absolute right-3 bottom-3 z-10 flex size-9 cursor-pointer items-center justify-center rounded-full bg-background/35 text-foreground/80 transition-colors hover:bg-background/60 hover:text-foreground"
        >
          <Icon className="size-4 fill-current" aria-hidden="true" />
        </button>
      )}
    </>
  );
}
