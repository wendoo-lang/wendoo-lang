import { parseExtensionReference } from "@wendoo/app-host";
import type { ExtensionTransactionToasts, LibraryUninstallImpact } from "@wendoo/bridge-app";
import { presentExtensionTransaction, runGuardedLibraryUninstall } from "@wendoo/bridge-app";
import type { ExtensionUpdateOffer } from "@wendoo/ui";
import { ExtensionBrowserDialog } from "@wendoo/ui";
import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { ARCHETYPE_LABELS } from "@/components/archetype-labels";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { UninstallImpactMessage } from "@/components/UninstallImpactMessage";
import { useEcosimEnvironment } from "@/contexts/ecosim-environment";
import { ecosimEmbeddedExtensions } from "@/services/ecosim-embedded-extensions";
import {
  buildEcosimCatalogOffers,
  buildEcosimExtensionEntries,
  checkSimExtensionUpdates,
  ecosimCatalogCoordinateOrder,
  ecosimLibraryDisplayName,
  installEcosimExtension,
  installEcosimReference,
  uninstallEcosimExtension,
} from "@/services/ecosim-extension-browser";
import { collectSimLibraryUninstallImpact } from "@/services/library-uninstall-guard";

/** An uninstall waiting on the in-use confirmation dialog. */
interface PendingUninstall {
  /** The library's display name; titles the dialog. */
  name: string;
  /** The computed in-use impact the dialog lists. */
  impact: LibraryUninstallImpact;
  /** Resolves the confirmation: true removes anyway, false cancels. */
  resolve: (confirmed: boolean) => void;
}

function failedToast(prefix: string): ExtensionTransactionToasts["failed"] {
  return ({ code, message }) => {
    toast.error(`${prefix} ${code !== undefined ? `${code}: ` : ""}${message}`);
  };
}

const installToasts: ExtensionTransactionToasts = {
  failed: failedToast("Could not install library."),
  confirmed: (name) => toast.success(`Installed ${name}`),
};

const uninstallToasts: ExtensionTransactionToasts = {
  failed: failedToast("Could not remove library."),
  confirmed: (name) => toast.success(`Removed ${name}`),
};

const refreshToasts: ExtensionTransactionToasts = {
  failed: failedToast("Could not load libraries."),
  confirmed: () => undefined,
};

interface LibrariesDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  /** Take the keyboard as the dialog goes away. */
  onReturnKeyboard: () => void;
}

/** The open project's libraries: adding, updating and removing them. Asks before one that is in use goes. */
export function LibrariesDialog({ isOpen, onOpenChange, onReturnKeyboard }: LibrariesDialogProps) {
  const store = useEcosimEnvironment();
  const [pendingUninstall, setPendingUninstall] = useState<PendingUninstall | null>(null);
  const subscribeToActiveProject = useCallback(
    (listener: () => void) => store.projectManager.onActiveProjectChange(listener),
    [store]
  );
  const extensions = useSyncExternalStore(subscribeToActiveProject, () => store.activeProjectManifest?.extensions);
  const catalogOffers = useMemo(() => buildEcosimCatalogOffers(extensions, ecosimEmbeddedExtensions), [extensions]);
  const extensionEntries = useMemo(
    () =>
      buildEcosimExtensionEntries(
        extensions,
        ecosimEmbeddedExtensions,
        store.host.installedExtensionContent,
        store.host.extensionFetchFailures
      ),
    [extensions, store]
  );

  const handleInstallExtension = async (coordinate: string) => {
    const result = await installEcosimExtension(
      store.host,
      store.activeProjectManifest?.extensions,
      coordinate,
      ecosimEmbeddedExtensions
    );
    if (!result.action.ok) {
      toast.error(`Could not install library (${result.action.code})`);
      return;
    }
    presentExtensionTransaction({
      report: result.report,
      flavor: "install",
      libraryName: ecosimLibraryDisplayName(store.host.installedLibraries, coordinate),
      toasts: installToasts,
    });
  };

  const handleInstallExtensionReference = async (input: string) => {
    const result = await installEcosimReference(
      store.host,
      store.activeProjectManifest?.extensions,
      ecosimEmbeddedExtensions,
      input
    );
    if (!result.ok) {
      toast.error(`Could not add library. ${result.code}: ${result.message}`);
      return;
    }
    if (!result.action.ok) {
      toast.error(`Could not add library (${result.action.code})`);
      return;
    }
    const parsed = parseExtensionReference(result.reference);
    const coordinate =
      parsed === undefined
        ? result.reference
        : parsed.transport === "gh"
          ? `${parsed.owner}/${parsed.repo}`
          : parsed.coordinate;
    presentExtensionTransaction({
      report: result.report,
      flavor: "install",
      libraryName: ecosimLibraryDisplayName(store.host.installedLibraries, coordinate),
      toasts: installToasts,
    });
  };

  const handleUninstallExtension = async (coordinate: string) => {
    const extensionsMap = store.activeProjectManifest?.extensions;
    const name = ecosimLibraryDisplayName(store.host.installedLibraries, coordinate);
    const impact = collectSimLibraryUninstallImpact(
      store.host,
      extensionsMap,
      coordinate,
      ecosimEmbeddedExtensions,
      store.host.installedExtensionContent,
      (key) => ARCHETYPE_LABELS[key] ?? key
    );
    await runGuardedLibraryUninstall({
      impact,
      confirmRemoval: () =>
        new Promise<boolean>((resolve) => {
          setPendingUninstall({ name, impact, resolve });
        }),
      uninstall: async () => {
        const result = await uninstallEcosimExtension(
          store.host,
          extensionsMap,
          coordinate,
          ecosimEmbeddedExtensions,
          store.host.installedExtensionContent
        );
        if (!result.action.ok) {
          toast.error(`Could not remove library (${result.action.code})`);
          return;
        }
        presentExtensionTransaction({
          report: result.report,
          flavor: "uninstall",
          libraryName: name,
          toasts: uninstallToasts,
        });
      },
    });
  };

  const handleApplyUpdates = async (updates: readonly ExtensionUpdateOffer[]) => {
    const report = await store.host.applyExtensionUpdates(updates);
    presentExtensionTransaction({ report, flavor: "refresh", toasts: refreshToasts });
    return report.committed;
  };

  const handleRetryExtension = async () => {
    presentExtensionTransaction({
      report: await store.host.updateProjectExtensions(store.activeProjectManifest?.extensions ?? {}),
      flavor: "refresh",
      toasts: refreshToasts,
    });
  };

  return (
    <>
      {pendingUninstall !== null && (
        <ConfirmDialog
          title={pendingUninstall.name}
          message={<UninstallImpactMessage impact={pendingUninstall.impact} />}
          confirmLabel="Remove anyway"
          destructive
          onConfirm={async () => pendingUninstall.resolve(true)}
          onClose={() => {
            pendingUninstall.resolve(false);
            setPendingUninstall(null);
          }}
        />
      )}

      <ExtensionBrowserDialog
        open={isOpen}
        onOpenChange={onOpenChange}
        onReturnKeyboard={onReturnKeyboard}
        entries={extensionEntries}
        onInstall={handleInstallExtension}
        onUninstall={handleUninstallExtension}
        onCheckUpdates={(coordinates) => checkSimExtensionUpdates(store.host, coordinates)}
        onApplyUpdates={handleApplyUpdates}
        onRetry={handleRetryExtension}
        onOpenRepo={(url) => window.open(url, "_blank", "noopener")}
        onInstallReference={handleInstallExtensionReference}
        catalogOffers={catalogOffers}
        catalogCoordinates={ecosimCatalogCoordinateOrder}
      />
    </>
  );
}
