import { Plus, Trash2 } from "lucide-react";
import * as React from "react";

import { cn } from "../lib/utils";
import { Button } from "../ui/button";
import { CardButton, CardFrame, CardGrid, CardPicture, CardText } from "./card-frame";

/** Summary of a project shown as a card. */
export interface ProjectCardItem {
  id: string;
  title: string;
  /** When the project was last used, in milliseconds since the Unix epoch. */
  lastUsedAt: number;
  /** URL of a picture of it, 4 wide to 3 high. Without one, and without a `drawing`, its card has a block of color. */
  picture?: string;
  /** A drawing of it, in place of a picture. Fills a frame 4 wide to 3 high, and is decoration alone. */
  drawing?: React.ReactNode;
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
    <CardFrame data-project={project.id}>
      <span id={descId} className="sr-only">
        Last used {formatRelativeTime(project.lastUsedAt)}.{deletion && " Press Delete to delete."}
      </span>

      <div aria-hidden="true">
        <CardPicture
          src={project.picture}
          drawing={project.drawing}
          blankClassName={cn("bg-linear-to-br", cardGradient(project.id))}
        />
        <CardText title={project.title} className={deletion && "pointer-coarse:pr-8"}>
          {formatRelativeTime(project.lastUsedAt)}
        </CardText>
      </div>

      {!isConfirmingDelete && (
        <CardButton
          ref={openRef}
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
        // Over the picture, where the pointer brings it out. Under a finger it stays in sight, beside the title.
        <div className="pointer-events-none absolute inset-x-0 top-0 z-10 aspect-4/3">
          <button
            tabIndex={-1}
            type="button"
            className="pointer-events-auto absolute top-2.5 right-2.5 flex size-8 items-center justify-center rounded-lg bg-black/45 text-white outline-none transition-opacity hover:bg-black/65 focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-inset pointer-fine:opacity-0 pointer-fine:group-focus-within:opacity-100 pointer-fine:group-hover:opacity-100 pointer-coarse:top-full pointer-coarse:-right-3 pointer-coarse:bg-transparent pointer-coarse:text-muted-foreground"
            data-project-delete
            aria-label={`Delete ${project.title}`}
            onClick={deletion.onStart}
          >
            <Trash2 aria-hidden="true" className="size-4" />
          </button>
        </div>
      )}

      {deletion && isConfirmingDelete && (
        // biome-ignore lint/a11y/useSemanticElements: fieldset cannot be positioned absolute inside li
        <div
          role="group"
          aria-label={`Confirm deletion of ${project.title}`}
          className="absolute -inset-1 z-20 flex flex-col items-center justify-center gap-2 rounded-[1.25rem] border border-border bg-panel p-3 text-panel-foreground"
        >
          <p className="line-clamp-3 max-w-full text-center text-[0.9375rem] leading-snug font-medium wrap-break-word">
            Delete &ldquo;{project.title}&rdquo;?
          </p>
          <p className="text-center text-[0.8125rem] text-muted-foreground">This cannot be undone.</p>
          <div className="flex flex-wrap justify-center gap-2">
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
    </CardFrame>
  );
}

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
  creation?: {
    onCreate: () => void;
    buttonRef: React.Ref<HTMLButtonElement>;
    /** A line under the card's name, on what a new project holds. */
    note?: string;
  };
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
  const id = React.useId();
  const sorted = React.useMemo(() => lastUsedFirst(projects), [projects]);
  return (
    <CardGrid aria-labelledby={labelledBy} aria-describedby={describedBy}>
      {creation && (
        <CardFrame>
          <CardPicture src={undefined} blankClassName="grid place-items-center border-dashed bg-panel">
            <span className="grid size-14 place-items-center rounded-full bg-secondary text-secondary-foreground">
              <Plus className="size-7" />
            </span>
          </CardPicture>
          <CardText title="New Project">
            {creation.note !== undefined && <span id={`${id}-create-note`}>{creation.note}</span>}
          </CardText>
          <CardButton
            ref={creation.buttonRef}
            data-project-create
            aria-label="Create new project"
            aria-describedby={creation.note === undefined ? undefined : `${id}-create-note`}
            onClick={creation.onCreate}
          />
        </CardFrame>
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
    </CardGrid>
  );
}
