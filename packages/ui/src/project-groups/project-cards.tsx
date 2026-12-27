import { Plus, Trash2 } from "lucide-react";
import * as React from "react";

import { cn } from "../lib/utils";
import { Button } from "../ui/button";

/** Summary of a project shown as a card. */
export interface ProjectCardItem {
  id: string;
  title: string;
  /** When the project was last used, in milliseconds since the Unix epoch. */
  lastUsedAt: number;
}

const CARD_GRADIENTS = [
  "from-blue-500 to-indigo-600",
  "from-purple-500 to-pink-600",
  "from-emerald-500 to-teal-600",
  "from-orange-500 to-red-600",
  "from-yellow-400 to-orange-500",
  "from-sky-500 to-blue-600",
  "from-rose-500 to-pink-600",
  "from-violet-500 to-purple-600",
];

function hashId(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) {
    h = (h * 31 + id.charCodeAt(i)) >>> 0;
  }
  return h;
}

function cardGradient(id: string): string {
  return CARD_GRADIENTS[hashId(id) % CARD_GRADIENTS.length];
}

function formatRelativeTime(timestamp: number): string {
  const now = Date.now();
  const diff = now - timestamp;
  const seconds = Math.floor(diff / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);

  if (seconds < 60) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  if (hours < 24) return `${hours}h ago`;
  if (days === 1) return "yesterday";
  if (days < 30) return `${days}d ago`;
  return new Date(timestamp).toLocaleDateString();
}

interface ProjectCardProps {
  project: ProjectCardItem;
  /** What the card's button does, as its label begins. */
  action: string;
  onSelect: (id: string) => void;
  /** The way to delete the project from its card. Absent offers none. */
  deletion?: {
    isConfirming: boolean;
    onStart: () => void;
    onCancel: () => void;
    onConfirm: (id: string) => void;
  };
}

function ProjectCard({ project, action, onSelect, deletion }: ProjectCardProps) {
  const isConfirmingDelete = deletion?.isConfirming ?? false;
  const cancelRef = React.useRef<HTMLButtonElement>(null);
  const openRef = React.useRef<HTMLButtonElement>(null);
  const wasConfirmingRef = React.useRef(false);
  const descId = `project-desc-${project.id}`;

  React.useEffect(() => {
    if (isConfirmingDelete) {
      wasConfirmingRef.current = true;
      cancelRef.current?.focus();
    } else if (wasConfirmingRef.current) {
      wasConfirmingRef.current = false;
      openRef.current?.focus();
    }
  }, [isConfirmingDelete]);

  return (
    <li
      data-project={project.id}
      className="group relative list-none overflow-hidden rounded-lg border bg-card text-card-foreground shadow-sm transition-all sm:hover:scale-[1.02] sm:hover:shadow-md"
    >
      <span id={descId} className="sr-only">
        Last used {formatRelativeTime(project.lastUsedAt)}.{deletion && " Press Delete to delete."}
      </span>

      <div aria-hidden="true">
        <div className={cn("h-24 bg-linear-to-br", cardGradient(project.id))} />
        <div className="p-3">
          <div className="truncate text-sm font-medium">{project.title}</div>
          <div className="mt-2 text-[10px] text-muted-foreground">{formatRelativeTime(project.lastUsedAt)}</div>
        </div>
      </div>

      {!isConfirmingDelete && (
        <button
          ref={openRef}
          type="button"
          className="absolute inset-0 z-0 cursor-pointer rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          aria-label={`${action} ${project.title}`}
          aria-describedby={descId}
          onClick={() => onSelect(project.id)}
          onKeyDown={(e) => {
            if (deletion && (e.key === "Delete" || e.key === "Backspace")) {
              e.preventDefault();
              deletion.onStart();
            }
          }}
        />
      )}

      {deletion && !isConfirmingDelete && (
        <button
          tabIndex={-1}
          type="button"
          className="absolute right-2 top-2 z-10 flex h-7 w-7 items-center justify-center rounded bg-black/30 text-white outline-none transition-opacity hover:bg-black/50 focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-inset sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"
          data-project-delete
          aria-label={`Delete ${project.title}`}
          onClick={deletion.onStart}
        >
          <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
        </button>
      )}

      {deletion && isConfirmingDelete && (
        // biome-ignore lint/a11y/useSemanticElements: fieldset cannot be positioned absolute inside li
        <div
          role="group"
          aria-label={`Confirm deletion of ${project.title}`}
          className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-background/95 p-4"
        >
          <p className="text-center text-sm font-medium">Delete &ldquo;{project.title}&rdquo;?</p>
          <p className="text-center text-xs text-muted-foreground">This cannot be undone.</p>
          <div className="flex gap-2">
            <Button
              ref={cancelRef}
              variant="ghost"
              size="sm"
              aria-label={`Cancel deleting ${project.title}`}
              onClick={deletion.onCancel}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              aria-label={`Confirm delete ${project.title}`}
              onClick={() => deletion.onConfirm(project.id)}
            >
              Delete
            </Button>
          </div>
        </div>
      )}
    </li>
  );
}

const GRID_CLASSES = "grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 md:grid-cols-4";

function lastUsedFirst(projects: readonly ProjectCardItem[]): ProjectCardItem[] {
  return [...projects].sort((a, b) => b.lastUsedAt - a.lastUsedAt);
}

/** Props for {@link ProjectCards}. */
export interface ProjectCardsProps {
  projects: readonly ProjectCardItem[];
  /** The id of the element that names the list. */
  labelledBy: string;
  describedBy?: string;
  /** What choosing a card does, as its label begins. */
  action: string;
  onSelect: (id: string) => void;
  /** The way to create a project, as a card before the others. Absent stands none. */
  creation?: { onCreate: () => void; buttonRef: React.Ref<HTMLButtonElement> };
  /** The way to delete a project from its card, which asks first. Absent offers none. */
  deletion?: {
    /** The project whose card asks whether to delete it, or null when none does. */
    confirmingId: string | null;
    onConfirmingChange: (id: string | null) => void;
    onDelete: (id: string) => void;
  };
}

/** A grid of project cards, the one last used first. */
export function ProjectCards({
  projects,
  labelledBy,
  describedBy,
  action,
  onSelect,
  creation,
  deletion,
}: ProjectCardsProps) {
  const sorted = React.useMemo(() => lastUsedFirst(projects), [projects]);
  return (
    <ul className={GRID_CLASSES} aria-labelledby={labelledBy} aria-describedby={describedBy}>
      {creation && (
        <li className="list-none">
          <button
            ref={creation.buttonRef}
            type="button"
            data-project-create
            className="flex h-full min-h-36 w-full cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-muted-foreground/30 bg-card text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary sm:hover:scale-[1.02]"
            aria-label="Create new project"
            onClick={creation.onCreate}
          >
            <Plus aria-hidden="true" className="h-8 w-8" />
            <span className="text-sm font-medium">New Project</span>
          </button>
        </li>
      )}
      {sorted.map((project) => (
        <ProjectCard
          key={project.id}
          project={project}
          action={action}
          onSelect={onSelect}
          deletion={
            deletion && {
              isConfirming: deletion.confirmingId === project.id,
              onStart: () => deletion.onConfirmingChange(project.id),
              onCancel: () => deletion.onConfirmingChange(null),
              onConfirm: deletion.onDelete,
            }
          }
        />
      ))}
    </ul>
  );
}
