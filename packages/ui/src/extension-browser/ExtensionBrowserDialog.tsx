import { ArrowRight, Loader2, MoreHorizontal } from "lucide-react";
import * as React from "react";

import { cn } from "../lib/utils";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../ui/dropdown-menu";
import { Input } from "../ui/input";
import {
  type CheckedExtensionUpdate,
  checkedExtensionUpdates,
  DEFAULT_EXTENSION_THUMBNAIL,
  type ExtensionBrowserEntry,
  type ExtensionBrowserItem,
  type ExtensionCardActionKind,
  type ExtensionCardCallbacks,
  type ExtensionCatalogOffer,
  type ExtensionUpdateCheckResult,
  type ExtensionUpdateOffer,
  type ExtensionUpdateStatus,
  type ExtensionUpdateTotals,
  extensionBrowserItemCoordinate,
  extensionBrowserShowsCheckAllUpdates,
  extensionBrowserShowsNoMatch,
  extensionCardMenuItems,
  extensionCardShowsInstall,
  extensionCardShowsRetry,
  extensionUpdateOfferLabel,
  extensionUpdateTotals,
  filterExtensionEntries,
  filterExtensionOffers,
  orderExtensionBrowserItems,
  runExtensionCardAction,
  standingExtensionUpdates,
  updatableExtensionCoordinates,
} from "./extension-browser-model";

/**
 * A single extension card: thumbnail, title, version, an installed indicator,
 * broken-state and identity-mismatch annotations, what the last update check
 * found, and state-dependent affordances.
 */
function ExtensionCard({
  entry,
  updateStatus,
  updating,
  locked,
  onInstall,
  onUninstall,
  onCheckUpdate,
  onUpdate,
  onRetry,
  onOpenRepo,
}: {
  entry: ExtensionBrowserEntry;
  updateStatus?: ExtensionUpdateStatus;
  updating: boolean;
  locked: boolean;
} & ExtensionCardCallbacks) {
  const showInstall = extensionCardShowsInstall(entry);
  const showRetry = extensionCardShowsRetry(entry);
  // A single in-flight action, not one flag per button: install, update, retry,
  // and the kebab actions (uninstall, check-update) all share one card, so only
  // one may run at a time and every other trigger disables while it does.
  const [pendingAction, setPendingAction] = React.useState<ExtensionCardActionKind | null>(null);
  const callbacks: ExtensionCardCallbacks = {
    onInstall,
    onUninstall,
    onCheckUpdate,
    onUpdate,
    onRetry,
    onOpenRepo,
  };
  const menuItems = extensionCardMenuItems(entry).filter(
    (item) =>
      (item.action !== "check-update" || onCheckUpdate !== undefined) &&
      (item.action !== "open-repo" || onOpenRepo !== undefined)
  );

  const updatePending = updating || pendingAction === "update";
  const offeredUpdate = updateStatus?.kind === "available" ? updateStatus.update : undefined;
  const showUpdate = onUpdate !== undefined && (offeredUpdate !== undefined || updatePending);
  const disabled = locked || updatePending || pendingAction !== null;
  const kebabPending = pendingAction === "uninstall" || pendingAction === "check-update";

  const runCardAction = async (action: Exclude<ExtensionCardActionKind, "open-repo">) => {
    setPendingAction(action);
    try {
      await runExtensionCardAction(entry, action, callbacks);
    } catch (err) {
      console.error(`Failed to ${action} ${entry.coordinate}:`, err);
    } finally {
      setPendingAction(null);
    }
  };

  const handleInstall = () => runCardAction("install");
  const handleUpdate = () => runCardAction("update");
  const handleRetry = () => runCardAction("retry");

  const handleMenuAction = (action: (typeof menuItems)[number]["action"]) => {
    if (action === "open-repo") {
      runExtensionCardAction(entry, action, callbacks).catch((err: unknown) => {
        console.error(`Failed to open-repo ${entry.coordinate}:`, err);
      });
      return;
    }
    void runCardAction(action);
  };

  return (
    <li className="flex items-center gap-3 rounded-lg border bg-card p-3 text-card-foreground">
      <img
        src={entry.thumbnailUrl ?? DEFAULT_EXTENSION_THUMBNAIL}
        alt=""
        className="h-12 w-12 shrink-0 rounded-md border bg-muted object-cover"
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-sm font-medium">{entry.name}</span>
          {entry.installed && (
            <span className="shrink-0 rounded border border-success/40 bg-success/15 px-1.5 py-0.5 text-[10px] text-success">
              Installed
            </span>
          )}
        </div>
        <div
          aria-live="polite"
          className="flex flex-wrap items-center gap-x-1.5 text-xs leading-6 text-muted-foreground"
        >
          <span>v{entry.version}</span>
          {offeredUpdate !== undefined && (
            <span className="inline-flex items-center gap-1 font-medium text-brain-accent" data-testid="offered-update">
              <ArrowRight className="h-3 w-3" aria-hidden="true" />
              <span className="sr-only">Update available:</span>
              {extensionUpdateOfferLabel(offeredUpdate)}
            </span>
          )}
          {updateStatus?.kind === "current" && <span data-testid="update-current">Up to date</span>}
          {updateStatus?.kind === "failed" && (
            <p className="w-full leading-4 text-warning" data-testid="update-check-failure">
              Could not check for updates. {updateStatus.code !== undefined ? `${updateStatus.code}: ` : ""}
              {updateStatus.message}
            </p>
          )}
        </div>
        {entry.description !== undefined && (
          <p className="mt-0.5 truncate text-xs text-muted-foreground">{entry.description}</p>
        )}
        {entry.broken !== undefined && (
          <p className="mt-0.5 text-xs text-destructive">
            {entry.broken.code !== undefined ? `${entry.broken.code}: ` : ""}
            {entry.broken.message}
          </p>
        )}
        {entry.identityMismatch !== undefined && (
          <p className="mt-0.5 text-xs text-warning">Publishes as {entry.identityMismatch.declaredIdentity}</p>
        )}
      </div>
      {showInstall && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-16"
          disabled={disabled}
          aria-busy={pendingAction === "install"}
          onClick={handleInstall}
        >
          {pendingAction === "install" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : "Add"}
        </Button>
      )}
      {showUpdate && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-20"
          data-testid="update-button"
          disabled={disabled}
          aria-busy={updatePending}
          onClick={handleUpdate}
        >
          {updatePending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : "Update"}
        </Button>
      )}
      {showRetry && onRetry !== undefined && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-20"
          disabled={disabled}
          aria-busy={pendingAction === "retry"}
          onClick={handleRetry}
        >
          {pendingAction === "retry" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : "Retry"}
        </Button>
      )}
      {menuItems.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-8 w-8 p-0"
              aria-label={`${entry.name} actions`}
              disabled={disabled}
              aria-busy={kebabPending}
            >
              {kebabPending ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
              )}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {menuItems.map((item) => (
              <DropdownMenuItem key={item.action} onClick={() => handleMenuAction(item.action)}>
                {item.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </li>
  );
}

/** A catalog offer card: display metadata from the catalog document and an Add affordance. */
function ExtensionOfferCard({
  offer,
  locked,
  onInstallReference,
}: {
  offer: ExtensionCatalogOffer;
  locked: boolean;
  onInstallReference?: (reference: string) => Promise<void>;
}) {
  const [installPending, setInstallPending] = React.useState(false);

  const handleInstall = async () => {
    if (onInstallReference === undefined) {
      return;
    }
    setInstallPending(true);
    try {
      await onInstallReference(offer.ref);
    } catch (err) {
      console.error(`Failed to install ${offer.coordinate}:`, err);
    } finally {
      setInstallPending(false);
    }
  };

  return (
    <li className="flex items-center gap-3 rounded-lg border bg-card p-3 text-card-foreground">
      <img
        src={offer.thumbnailUrl ?? DEFAULT_EXTENSION_THUMBNAIL}
        alt=""
        className="h-12 w-12 shrink-0 rounded-md border bg-muted object-cover"
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-sm font-medium">{offer.name}</span>
        </div>
        <span className="text-xs text-muted-foreground">v{offer.version}</span>
        <p className="mt-0.5 truncate text-xs text-muted-foreground">{offer.description}</p>
      </div>
      {onInstallReference !== undefined && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-16"
          disabled={locked || installPending}
          aria-busy={installPending}
          onClick={handleInstall}
        >
          {installPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : "Add"}
        </Button>
      )}
    </li>
  );
}

/** Props for {@link ExtensionBrowserList}. */
export interface ExtensionBrowserListProps extends ExtensionCardCallbacks {
  /** The items to render, already filtered and ordered by the caller. */
  items: readonly ExtensionBrowserItem[];
  /** Called with an offer's pinned reference when its Add affordance is triggered. */
  onInstallReference?: (reference: string) => Promise<void>;
  /** What the last update check found, keyed by coordinate; a card with none shows no update state. */
  updateStatuses?: ReadonlyMap<string, ExtensionUpdateStatus>;
  /** Coordinates whose update is being installed; their cards show it in progress. */
  updatingCoordinates?: ReadonlySet<string>;
  /** True disables every card's affordances, such as while another change to the project's libraries runs. */
  locked?: boolean;
}

/**
 * The flat list of library cards, rendered without a surrounding modal: one
 * card per item, entry cards and catalog offer cards alike, in the caller's
 * order.
 */
export function ExtensionBrowserList({
  items,
  onInstall,
  onUninstall,
  onCheckUpdate,
  onUpdate,
  onRetry,
  onOpenRepo,
  onInstallReference,
  updateStatuses,
  updatingCoordinates,
  locked = false,
}: ExtensionBrowserListProps) {
  return (
    <ul aria-label="Libraries" className="flex flex-col gap-2">
      {items.map((item) =>
        item.kind === "entry" ? (
          <ExtensionCard
            key={extensionBrowserItemCoordinate(item)}
            entry={item.entry}
            updateStatus={updateStatuses?.get(item.entry.coordinate)}
            updating={updatingCoordinates?.has(item.entry.coordinate) ?? false}
            locked={locked}
            onInstall={onInstall}
            onUninstall={onUninstall}
            onCheckUpdate={onCheckUpdate}
            onUpdate={onUpdate}
            onRetry={onRetry}
            onOpenRepo={onOpenRepo}
          />
        ) : (
          <ExtensionOfferCard
            key={extensionBrowserItemCoordinate(item)}
            offer={item.offer}
            locked={locked}
            onInstallReference={onInstallReference}
          />
        )
      )}
    </ul>
  );
}

/** Props for {@link ExtensionReferenceInstallRow}. */
export interface ExtensionReferenceInstallRowProps {
  /** Called with the entered reference string when the Add affordance is triggered. The row awaits the returned promise to show install-in-progress. */
  onInstallReference: (reference: string) => Promise<void>;
  /** True disables adding, such as while another change to the project's libraries runs. */
  locked?: boolean;
}

/**
 * Input row for adding a remote extension from pasted text: a reference
 * (`gh:<owner>/<repo>@<pin>` or `gh:<owner>/<repo>#<branch>`), an
 * `<owner>/<repo>` coordinate, or a GitHub repository URL. Submits the
 * entered text through `onInstallReference` and clears the field.
 */
export function ExtensionReferenceInstallRow({
  onInstallReference,
  locked = false,
}: ExtensionReferenceInstallRowProps) {
  const [reference, setReference] = React.useState("");
  const [installPending, setInstallPending] = React.useState(false);

  const submit = async () => {
    const trimmed = reference.trim();
    if (locked || installPending || trimmed.length === 0) {
      return;
    }
    setReference("");
    setInstallPending(true);
    try {
      await onInstallReference(trimmed);
    } catch (err) {
      console.error(`Failed to install ${trimmed}:`, err);
    } finally {
      setInstallPending(false);
    }
  };

  return (
    <div className="flex items-center gap-2">
      <Input
        type="text"
        placeholder="Paste GitHub URL"
        aria-label="Add from GitHub"
        value={reference}
        onChange={(event) => setReference(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            void submit();
          }
        }}
        className="flex-1"
      />
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="w-16"
        disabled={locked || installPending || reference.trim().length === 0}
        aria-busy={installPending}
        onClick={submit}
      >
        {installPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : "Add"}
      </Button>
    </div>
  );
}

/** Props for {@link ExtensionBrowserUpdateBar}. */
export interface ExtensionBrowserUpdateBarProps {
  /** Totals from the last check of every dependency; absent when none has run. */
  totals?: ExtensionUpdateTotals;
  /** True while a check of every dependency runs. */
  checkPending: boolean;
  /** True while Update All installs. */
  updateAllPending: boolean;
  /** True disables both affordances, such as while another change to the project's libraries runs. */
  locked: boolean;
  /** Checks every updatable dependency. */
  onCheckAll: () => void;
  /** Installs every offered update. The affordance appears when present and at least two updates are offered. */
  onUpdateAll?: () => void;
}

/** The totals as one line of text; empty when there is nothing to report. */
function updateTotalsText({ available, failed, unchecked }: ExtensionUpdateTotals): string {
  const parts: string[] = [];
  if (available > 0) {
    parts.push(available === 1 ? "1 update available" : `${available} updates available`);
  }
  if (failed > 0) {
    parts.push(failed === 1 ? "1 check failed" : `${failed} checks failed`);
  }
  if (parts.length === 0 && unchecked === 0) {
    return "Libraries are up to date";
  }
  return parts.join(", ");
}

/**
 * The row that checks every dependency for updates, reports the totals, and
 * offers to install all the updates found.
 */
export function ExtensionBrowserUpdateBar({
  totals,
  checkPending,
  updateAllPending,
  locked,
  onCheckAll,
  onUpdateAll,
}: ExtensionBrowserUpdateBarProps) {
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-testid="check-all-updates-button"
        disabled={locked || checkPending}
        aria-busy={checkPending}
        onClick={onCheckAll}
      >
        {checkPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
        Check for Updates
      </Button>
      <p aria-live="polite" className="min-w-0 flex-1 text-xs text-muted-foreground" data-testid="update-totals">
        {totals !== undefined && !checkPending ? updateTotalsText(totals) : ""}
      </p>
      {onUpdateAll !== undefined && (updateAllPending || (totals !== undefined && totals.available >= 2)) && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-24"
          data-testid="update-all-button"
          disabled={locked || checkPending || updateAllPending}
          aria-busy={updateAllPending}
          onClick={onUpdateAll}
        >
          {updateAllPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : "Update All"}
        </Button>
      )}
    </div>
  );
}

/** Props for {@link ExtensionBrowserDialog}. */
export interface ExtensionBrowserDialogProps extends Omit<ExtensionCardCallbacks, "onCheckUpdate" | "onUpdate"> {
  /** Whether the dialog is open. */
  open: boolean;
  /** Called when the dialog requests an open-state change. */
  onOpenChange: (open: boolean) => void;
  /** Take the keyboard as the dialog goes away. Absent, nothing takes it. */
  onReturnKeyboard?: () => void;
  /** The extensions to browse. */
  entries: readonly ExtensionBrowserEntry[];
  /**
   * Install a remote extension from a reference string. The Add-from-GitHub
   * row and the catalog section appear only when present.
   */
  onInstallReference?: (reference: string) => Promise<void>;
  /**
   * Checks the named dependencies for updates and resolves with what it found;
   * the dialog shows the result on their cards. The check affordances appear
   * only when present.
   */
  onCheckUpdates?: (coordinates: readonly string[]) => Promise<ExtensionUpdateCheckResult>;
  /**
   * Installs the given updates, as {@link onCheckUpdates} returned them, in one
   * transaction. Resolves true when they were installed and false when the
   * install was refused, which the host reports. The update affordances appear
   * only when present.
   */
  onApplyUpdates?: (updates: readonly ExtensionUpdateOffer[]) => Promise<boolean>;
  /** Catalog offers to render as installable cards in the list. */
  catalogOffers?: readonly ExtensionCatalogOffer[];
  /**
   * The catalog document's coordinates in document order; anchors every
   * catalog-listed card's position in the list regardless of install status.
   */
  catalogCoordinates?: readonly string[];
}

const NONE_CHECKED: ReadonlyMap<string, CheckedExtensionUpdate> = new Map();
const NONE_UPDATING: ReadonlySet<string> = new Set();

/**
 * Modal that presents a searchable flat list of extension cards, an optional
 * add-by-reference row, and an optional catalog section. An installed add-on
 * offers Uninstall; an updatable dependency offers Check for Update, and Update
 * once a check finds one; a broken dependency shows its reason with a Retry
 * affordance; a not-installed add-on offers an inline Add. Check results last
 * until the dialog closes. While one change to the project's libraries runs,
 * every affordance that would start another is disabled.
 */
export function ExtensionBrowserDialog({
  open,
  onOpenChange,
  onReturnKeyboard,
  entries,
  onInstall,
  onUninstall,
  onRetry,
  onOpenRepo,
  onInstallReference,
  onCheckUpdates,
  onApplyUpdates,
  catalogOffers,
  catalogCoordinates,
}: ExtensionBrowserDialogProps) {
  const [filter, setFilter] = React.useState("");
  const [checkedUpdates, setCheckedUpdates] = React.useState<ReadonlyMap<string, CheckedExtensionUpdate>>(NONE_CHECKED);
  const [checkedAll, setCheckedAll] = React.useState(false);
  const [checkAllPending, setCheckAllPending] = React.useState(false);
  const [changePending, setChangePending] = React.useState(false);
  const [updatingCoordinates, setUpdatingCoordinates] = React.useState<ReadonlySet<string>>(NONE_UPDATING);
  const [updateAllPending, setUpdateAllPending] = React.useState(false);
  // Counts openings, so a check or an install that outlives the one it started
  // in leaves the next one's results alone.
  const openingRef = React.useRef(0);
  const entriesRef = React.useRef(entries);

  React.useEffect(() => {
    entriesRef.current = entries;
  }, [entries]);

  React.useEffect(() => {
    if (open) {
      openingRef.current += 1;
      setFilter("");
      setCheckedUpdates(NONE_CHECKED);
      setCheckedAll(false);
    }
  }, [open]);

  const searchActive = filter.trim().length > 0;
  const items = React.useMemo(() => {
    const filteredEntries = filterExtensionEntries(entries, filter);
    const filteredOffers = onInstallReference !== undefined ? filterExtensionOffers(catalogOffers ?? [], filter) : [];
    return orderExtensionBrowserItems(filteredEntries, filteredOffers, catalogCoordinates ?? []);
  }, [entries, catalogOffers, catalogCoordinates, onInstallReference, filter]);
  const showNoMatch = extensionBrowserShowsNoMatch(items.length, searchActive);
  const showCheckAllUpdates = extensionBrowserShowsCheckAllUpdates(entries);

  const standingUpdates = React.useMemo(
    () => standingExtensionUpdates(checkedUpdates, entries),
    [checkedUpdates, entries]
  );
  const totals = checkedAll ? extensionUpdateTotals(entries, standingUpdates) : undefined;

  const recordChecked = (opening: number, checked: ReadonlyMap<string, CheckedExtensionUpdate>) => {
    if (openingRef.current === opening) {
      setCheckedUpdates((previous) => new Map([...previous, ...checked]));
    }
  };

  const checkUpdates = async (check: NonNullable<typeof onCheckUpdates>, coordinates: readonly string[]) => {
    const opening = openingRef.current;
    const checkedEntries = entries;
    setCheckedUpdates((previous) => new Map([...previous].filter(([coordinate]) => !coordinates.includes(coordinate))));
    let result: ExtensionUpdateCheckResult;
    try {
      result = await check(coordinates);
    } catch (err) {
      console.error("Failed to check for updates:", err);
      const message = err instanceof Error ? err.message : String(err);
      result = {
        updates: [],
        current: [],
        failures: coordinates.map((coordinate) => ({ coordinate, error: { message } })),
      };
    }
    recordChecked(opening, checkedExtensionUpdates(result, checkedEntries));
  };

  const handleCheckAll = async (check: NonNullable<typeof onCheckUpdates>) => {
    const opening = openingRef.current;
    setCheckAllPending(true);
    try {
      await checkUpdates(check, updatableExtensionCoordinates(entries));
    } finally {
      setCheckAllPending(false);
    }
    if (openingRef.current === opening) {
      setCheckedAll(true);
    }
  };

  const runChange = async (change: () => Promise<void>) => {
    setChangePending(true);
    try {
      await change();
    } finally {
      setChangePending(false);
    }
  };

  const applyUpdates = (apply: NonNullable<typeof onApplyUpdates>, updates: readonly ExtensionUpdateOffer[]) =>
    runChange(async () => {
      const opening = openingRef.current;
      const coordinates = updates.map((update) => update.coordinate);
      setUpdatingCoordinates(new Set(coordinates));
      try {
        if (await apply(updates)) {
          const installed = { updates: [], current: coordinates, failures: [] };
          recordChecked(opening, checkedExtensionUpdates(installed, entriesRef.current));
        }
      } finally {
        setUpdatingCoordinates(NONE_UPDATING);
      }
    });

  const handleUpdate = async (apply: NonNullable<typeof onApplyUpdates>, coordinate: string) => {
    const status = standingUpdates.get(coordinate);
    if (status?.kind === "available") {
      await applyUpdates(apply, [status.update]);
    }
  };

  const handleUpdateAll = async (apply: NonNullable<typeof onApplyUpdates>) => {
    const updates = [...standingUpdates.values()].flatMap((status) =>
      status.kind === "available" ? [status.update] : []
    );
    setUpdateAllPending(true);
    try {
      await applyUpdates(apply, updates);
    } catch (err) {
      console.error("Failed to update libraries:", err);
    } finally {
      setUpdateAllPending(false);
    }
  };

  const handleInstallReference =
    onInstallReference !== undefined
      ? (reference: string) => runChange(() => onInstallReference(reference))
      : undefined;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={cn(
          "flex flex-col left-0 top-(--viewport-pan,0px) h-[calc(100dvh-var(--keyboard-inset,0px)-var(--viewport-pan,0px))] max-w-full translate-x-0 translate-y-0 gap-0 rounded-none p-0 max-sm:pt-[env(safe-area-inset-top)] max-sm:pb-[env(safe-area-inset-bottom)]",
          "sm:left-[50%] sm:top-[calc(50%-var(--keyboard-inset,0px)*0.5+var(--viewport-pan,0px)*0.5)] sm:h-150 sm:max-h-[calc(100dvh-var(--keyboard-inset,0px)-var(--viewport-pan,0px)-2rem)] sm:w-[calc(100vw-2rem)] sm:max-w-lg sm:translate-x-[-50%] sm:translate-y-[-50%] sm:rounded-lg"
        )}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onReturnKeyboard?.();
        }}
      >
        <DialogHeader className="shrink-0 space-y-0.5 border-b px-4 py-3 sm:px-6 sm:py-4">
          <DialogTitle>Libraries</DialogTitle>
          <DialogDescription>Add or remove libraries for this project.</DialogDescription>
          <Input
            type="text"
            placeholder="Search libraries..."
            aria-label="Search libraries"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            className="mt-2 w-full"
          />
        </DialogHeader>
        <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-4 sm:p-6">
          {handleInstallReference !== undefined && (
            <ExtensionReferenceInstallRow onInstallReference={handleInstallReference} locked={changePending} />
          )}
          {onCheckUpdates !== undefined && showCheckAllUpdates && (
            <ExtensionBrowserUpdateBar
              totals={totals}
              checkPending={checkAllPending}
              updateAllPending={updateAllPending}
              locked={changePending}
              onCheckAll={() => void handleCheckAll(onCheckUpdates)}
              onUpdateAll={onApplyUpdates !== undefined ? () => void handleUpdateAll(onApplyUpdates) : undefined}
            />
          )}
          {items.length > 0 && (
            <ExtensionBrowserList
              items={items}
              updateStatuses={standingUpdates}
              updatingCoordinates={updatingCoordinates}
              locked={changePending}
              onInstall={(coordinate) => runChange(() => onInstall(coordinate))}
              onUninstall={(coordinate) => runChange(() => onUninstall(coordinate))}
              onCheckUpdate={
                onCheckUpdates !== undefined ? (coordinate) => checkUpdates(onCheckUpdates, [coordinate]) : undefined
              }
              onUpdate={
                onApplyUpdates !== undefined ? (coordinate) => handleUpdate(onApplyUpdates, coordinate) : undefined
              }
              onRetry={onRetry !== undefined ? (coordinate) => runChange(() => onRetry(coordinate)) : undefined}
              onOpenRepo={onOpenRepo}
              onInstallReference={handleInstallReference}
            />
          )}
          {showNoMatch && (
            <p className="py-8 text-center text-sm text-muted-foreground">No libraries match your search.</p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
