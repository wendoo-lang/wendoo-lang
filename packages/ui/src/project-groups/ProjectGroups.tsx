import { Upload } from "lucide-react";
import * as React from "react";

import { cn } from "../lib/utils";
import { Button } from "../ui/button";
import type { ExampleCardItem } from "./example-cards";
import { ExampleCards } from "./example-cards";
import type { ProjectCardItem } from "./project-cards";
import { ProjectCards } from "./project-cards";

/** Projects kept apart from the person's own, each of which opens as a copy. */
export interface ProjectCopySource {
  title: string;
  /** Tells the person that choosing one of the projects makes a copy. */
  note: string;
  projects: readonly ProjectCardItem[];
  /** Called with the id of the project to copy and open. */
  onCopy: (id: string) => void;
}

/** Projects the app ships, each of which opens as a copy. */
export interface ProjectExamples {
  title: string;
  /** Tells the person that choosing one of the examples makes a copy. */
  note: string;
  /** The examples in the order their cards stand. */
  examples: readonly ExampleCardItem[];
  /** Called with the id of the example to copy and open. */
  onOpen: (id: string) => void;
}

/** Props for {@link ProjectGroups}. */
export interface ProjectGroupsProps {
  /** Heading over the projects the person works in. */
  title: string;
  /** A line under that heading. */
  note?: string;
  projects: readonly ProjectCardItem[];
  onOpen: (id: string) => void;
  /** Called after the person confirmed on the card. */
  onDelete: (id: string) => void;
  onCreate: () => void;
  onImport: () => void;
  /** The app's examples, under the person's own projects. */
  examples?: ProjectExamples;
  /** A last group under the others. It is shown only while it holds a project. */
  copySource?: ProjectCopySource;
  /** Whether a choice is being carried out. The groups then take no pointer and read as busy. */
  isBusy?: boolean;
}

/**
 * The projects of an app's home screen, as cards: the person's own with a card
 * that creates one, an import button and a deletion that asks first, and under
 * them the app's examples and the projects of a copy source. Both open as
 * copies and cannot be deleted here.
 */
export function ProjectGroups({
  title,
  note,
  projects,
  onOpen,
  onDelete,
  onCreate,
  onImport,
  examples,
  copySource,
  isBusy = false,
}: ProjectGroupsProps) {
  const [confirmingId, setConfirmingId] = React.useState<string | null>(null);
  const createRef = React.useRef<HTMLButtonElement>(null);
  /** The project the person deleted, until its card is gone. */
  const deletedIdRef = React.useRef<string | null>(null);
  const id = React.useId();

  React.useEffect(() => {
    if (deletedIdRef.current === null || projects.some((project) => project.id === deletedIdRef.current)) return;
    deletedIdRef.current = null;
    // The card that went had the keyboard.
    createRef.current?.focus();
  }, [projects]);

  return (
    <div aria-busy={isBusy} className={cn("transition-opacity", isBusy && "pointer-events-none opacity-60")}>
      <section
        aria-labelledby={`${id}-title`}
        onKeyDown={(e) => {
          if (e.key === "Escape") setConfirmingId(null);
        }}
      >
        <div className="flex items-center justify-between gap-3">
          <h2 id={`${id}-title`} className="text-base font-semibold">
            {title}
          </h2>
          <Button variant="outline" size="sm" data-project-import onClick={onImport}>
            <Upload aria-hidden="true" />
            Import
          </Button>
        </div>
        {note !== undefined && (
          <p id={`${id}-note`} className="mt-1 text-sm text-muted-foreground">
            {note}
          </p>
        )}
        <div className="mt-3">
          <ProjectCards
            projects={projects}
            labelledBy={`${id}-title`}
            describedBy={note === undefined ? undefined : `${id}-note`}
            action="Open"
            onSelect={onOpen}
            creation={{ onCreate, buttonRef: createRef }}
            deletion={{
              confirmingId,
              onConfirmingChange: setConfirmingId,
              onDelete: (projectId) => {
                setConfirmingId(null);
                deletedIdRef.current = projectId;
                onDelete(projectId);
              },
            }}
          />
        </div>
      </section>
      {examples && (
        <section data-project-examples aria-labelledby={`${id}-examples-title`} className="mt-8 border-t pt-6">
          <h2 id={`${id}-examples-title`} className="text-base font-semibold">
            {examples.title}
          </h2>
          <p id={`${id}-examples-note`} className="mt-1 mb-3 text-sm text-muted-foreground">
            {examples.note}
          </p>
          <ExampleCards
            examples={examples.examples}
            labelledBy={`${id}-examples-title`}
            describedBy={`${id}-examples-note`}
            onSelect={examples.onOpen}
          />
        </section>
      )}
      {copySource && copySource.projects.length > 0 && (
        <section data-project-copy-source aria-labelledby={`${id}-copy-title`} className="mt-8 border-t pt-6">
          <h2 id={`${id}-copy-title`} className="text-base font-semibold">
            {copySource.title}
          </h2>
          <p id={`${id}-copy-note`} className="mt-1 mb-3 text-sm text-muted-foreground">
            {copySource.note}
          </p>
          <ProjectCards
            projects={copySource.projects}
            labelledBy={`${id}-copy-title`}
            describedBy={`${id}-copy-note`}
            action="Open a copy of"
            onSelect={copySource.onCopy}
          />
        </section>
      )}
    </div>
  );
}
