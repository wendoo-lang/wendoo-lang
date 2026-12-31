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
  /**
   * Whether the person's group is left out while it holds no project and there
   * are `examples`. Import then stands with the examples. False when omitted.
   */
  hideWhenEmpty?: boolean;
  onOpen: (id: string) => void;
  /** Called after the person confirmed on the card. */
  onDelete: (id: string) => void;
  onCreate: () => void;
  /** A line on the card that creates a project, on what a new one holds. */
  createNote?: string;
  onImport: () => void;
  /** The app's examples, under the person's own projects. */
  examples?: ProjectExamples;
  /** A last group under the others. It is shown only while it holds a project. */
  copySource?: ProjectCopySource;
  /** Whether a choice is being carried out. The groups then take no pointer and read as busy. */
  isBusy?: boolean;
}

const HEADING_CLASSES = "text-2xl leading-tight font-semibold tracking-tight";
const NOTE_CLASSES = "mt-1.5 text-[0.9375rem] leading-normal text-muted-foreground";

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
  hideWhenEmpty = false,
  onOpen,
  onDelete,
  onCreate,
  createNote,
  onImport,
  examples,
  copySource,
  isBusy = false,
}: ProjectGroupsProps) {
  const [confirmingId, setConfirmingId] = React.useState<string | null>(null);
  const createRef = React.useRef<HTMLButtonElement>(null);
  const importRef = React.useRef<HTMLButtonElement>(null);
  const isOwnGroupHidden = hideWhenEmpty && projects.length === 0 && examples !== undefined;
  /** The project the person deleted, until its card is gone. */
  const deletedIdRef = React.useRef<string | null>(null);
  const id = React.useId();

  React.useEffect(() => {
    if (deletedIdRef.current === null || projects.some((project) => project.id === deletedIdRef.current)) return;
    deletedIdRef.current = null;
    // The card that went had the keyboard.
    (createRef.current ?? importRef.current)?.focus();
  }, [projects]);

  const importButton = (
    <Button
      ref={importRef}
      variant="outline"
      className="h-11 shrink-0 rounded-xl text-[0.9375rem] text-foreground"
      data-project-import
      onClick={onImport}
    >
      <Upload aria-hidden="true" />
      Import
    </Button>
  );

  const examplesHeading = examples && (
    <h2 id={`${id}-examples-title`} className={HEADING_CLASSES}>
      {examples.title}
    </h2>
  );

  return (
    <div aria-busy={isBusy} className={cn("transition-opacity", isBusy && "pointer-events-none opacity-60")}>
      {!isOwnGroupHidden && (
        <section
          aria-labelledby={`${id}-title`}
          onKeyDown={(e) => {
            if (e.key === "Escape") setConfirmingId(null);
          }}
        >
          <div className="flex items-center justify-between gap-4">
            <h2 id={`${id}-title`} className={HEADING_CLASSES}>
              {title}
            </h2>
            {importButton}
          </div>
          {note !== undefined && (
            <p id={`${id}-note`} className={cn(NOTE_CLASSES, "mt-0.5")}>
              {note}
            </p>
          )}
          <div className="mt-5">
            <ProjectCards
              projects={projects}
              labelledBy={`${id}-title`}
              describedBy={note === undefined ? undefined : `${id}-note`}
              action="Open"
              onSelect={onOpen}
              creation={{ onCreate, buttonRef: createRef, note: createNote }}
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
      )}
      {examples && (
        <section
          data-project-examples
          aria-labelledby={`${id}-examples-title`}
          className={isOwnGroupHidden ? undefined : "mt-12"}
        >
          {isOwnGroupHidden ? (
            <div className="flex items-center justify-between gap-4">
              {examplesHeading}
              {importButton}
            </div>
          ) : (
            examplesHeading
          )}
          <p id={`${id}-examples-note`} className={cn(NOTE_CLASSES, "mb-5")}>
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
        <section data-project-copy-source aria-labelledby={`${id}-copy-title`} className="mt-12">
          <h2 id={`${id}-copy-title`} className={HEADING_CLASSES}>
            {copySource.title}
          </h2>
          <p id={`${id}-copy-note`} className={cn(NOTE_CLASSES, "mb-5")}>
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
