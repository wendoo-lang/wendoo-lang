import type { BrainDef, WendooEnvironment } from "@wendoo/core/app";
import { isBrainBuildError } from "@wendoo/core/brain";
import { DocsSidebar, DocsSidebarProvider, useDocsSidebar } from "@wendoo/docs";
import { type BrainEditorConfig, BrainEditorDialog, BrainEditorProvider, Button, Toaster, toast } from "@wendoo/ui";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { docsRegistry } from "./docs";
import type { Lamp } from "./lamp";
import { tilePresentation } from "./tile-presentation";

/** Supplies the editor's configuration. Must be rendered inside `DocsSidebarProvider`. */
function LampEditorProvider({ environment, children }: { environment: WendooEnvironment; children: ReactNode }) {
  const { openDocsForTile, isOpen, toggle, close } = useDocsSidebar();
  const config = useMemo<BrainEditorConfig>(
    () => ({
      ...tilePresentation,
      brainServices: environment.brainServices,
      tileCatalogs: environment.tileCatalogs(),
      customLiteralTypes: [],
      onTileDocs: openDocsForTile,
      docsIntegration: { isOpen, toggle, close },
    }),
    [environment, openDocsForTile, isOpen, toggle, close]
  );
  return <BrainEditorProvider config={config}>{children}</BrainEditorProvider>;
}

interface LampViewProps {
  environment: WendooEnvironment;
  brainDef: BrainDef;
  beforeTick?: () => void;
}

/** Runs `brainDef` against a lamp, one tick per animation frame, and shows the lamp. */
function LampView({ environment, brainDef, beforeTick }: LampViewProps) {
  const lamp = useRef<Lamp>({ isButtonPressed: false, isLit: false });
  const [isLit, setIsLit] = useState(false);

  useEffect(() => {
    const brain = createBrainOrReport();
    if (!brain) return;

    brain.startup();
    let frame = requestAnimationFrame(function tick(now) {
      beforeTick?.();
      lamp.current.isLit = false;
      brain.think(now);
      setIsLit(lamp.current.isLit);
      frame = requestAnimationFrame(tick);
    });
    return () => {
      cancelAnimationFrame(frame);
      brain.dispose();
    };

    function createBrainOrReport() {
      try {
        return environment.createBrain(brainDef, { context: lamp.current });
      } catch (error) {
        if (!isBrainBuildError(error)) throw error;
        toast.error("The brain has errors. Edit it to fix them.");
        return undefined;
      }
    }
  }, [environment, brainDef, beforeTick]);

  const press = () => {
    lamp.current.isButtonPressed = true;
  };
  const release = () => {
    lamp.current.isButtonPressed = false;
  };

  return (
    <div className="flex items-center gap-4">
      <div
        role="img"
        aria-label={isLit ? "The lamp is on" : "The lamp is off"}
        className={`size-16 rounded-full border-4 border-border ${isLit ? "bg-warning" : "bg-muted"}`}
      />
      <Button onPointerDown={press} onPointerUp={release} onPointerLeave={release}>
        Hold to press
      </Button>
    </div>
  );
}

export interface LampAppProps {
  /** An environment with `coreModule()` and `lampModule()` installed. */
  environment: WendooEnvironment;
  /** The brain shown at first. */
  initialBrain: BrainDef;
  /** Called with the edited brain each time the user confirms the editor. */
  onBrainChange: (brainDef: BrainDef) => void;
  /** Called before each tick, where no brain is executing. Pass a stable function: a new one restarts the brain. */
  beforeTick?: () => void;
  /** Extra controls. */
  children?: ReactNode;
}

/** The lamp, its brain editor and the documentation sidebar. */
export function LampApp({ environment, initialBrain, onBrainChange, beforeTick, children }: LampAppProps) {
  const [brainDef, setBrainDef] = useState(initialBrain);
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [appTiles] = environment.tileCatalogs();

  return (
    <DocsSidebarProvider
      registry={docsRegistry}
      tileCatalog={appTiles}
      brainServices={environment.brainServices}
      {...tilePresentation}
    >
      <LampEditorProvider environment={environment}>
        <main className="min-h-screen space-y-6 bg-background p-8 text-foreground">
          <LampView environment={environment} brainDef={brainDef} beforeTick={beforeTick} />
          <Button variant="secondary" onClick={() => setIsEditorOpen(true)}>
            Edit the brain
          </Button>
          {children}
        </main>
        <BrainEditorDialog
          isOpen={isEditorOpen}
          onOpenChange={setIsEditorOpen}
          srcBrainDef={brainDef}
          onSubmit={(edited) => {
            setBrainDef(edited);
            onBrainChange(edited);
            setIsEditorOpen(false);
          }}
        />
      </LampEditorProvider>
      <DocsSidebar />
      <Toaster />
    </DocsSidebarProvider>
  );
}
