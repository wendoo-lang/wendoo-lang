import { useDocsSidebar } from "@wendoo/docs";
import { CircleHelp } from "lucide-react";
import { useSyncExternalStore } from "react";
import { BridgeConnectionStatus } from "@/components/BridgeConnectionStatus";
import { CompileDiagnosticsConsole } from "@/components/CompileDiagnosticsConsole";
import { useEcosimEnvironment } from "@/contexts/ecosim-environment";
import { clearBindingToken } from "@/services/binding-token-persistence";
import { SwitchRow } from "./SwitchRow";

/** The Dev Panel's VS Code bridge: its switch, its connection, the way to the docs, and the build issues. */
export function VsCodeBridgeControls() {
  const store = useEcosimEnvironment();
  const bridgeEnabled = useSyncExternalStore(
    store.subscribeToUiPreferences,
    () => store.getUiPreferences().bridgeEnabled
  );
  const status = useSyncExternalStore(store.subscribeToBridgeStatus, store.getBridgeStatusSnapshot);
  const joinCode = useSyncExternalStore(store.subscribeToBridgeJoinCode, store.getBridgeJoinCodeSnapshot);
  const paired = useSyncExternalStore(store.subscribeToBridgePaired, store.getBridgePairedSnapshot);
  const errorCode = useSyncExternalStore(store.subscribeToBridgeErrorCode, store.getBridgeErrorCodeSnapshot);
  const compileDiagnostics = useSyncExternalStore(
    store.subscribeToCompileDiagnostics,
    store.getCompileDiagnosticsSnapshot
  );
  const { open: openDocs, navigateToEntry } = useDocsSidebar();
  const openBridgeDocs = () => {
    openDocs();
    navigateToEntry("concepts", "vscode");
  };

  return (
    <>
      <SwitchRow
        id="bridge-toggle"
        label="VS Code Bridge"
        checked={bridgeEnabled}
        onCheckedChange={(checked) => {
          store.updateUiPreferences({ bridgeEnabled: checked });
          store.track(checked ? "vscode-bridge.enabled" : "vscode-bridge.disabled");
          if (!checked) {
            store.endBridge();
            clearBindingToken();
          }
        }}
      >
        <button
          type="button"
          className="flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          aria-label="VS Code Bridge Help"
          onClick={openBridgeDocs}
        >
          <CircleHelp className="size-4" aria-hidden="true" />
        </button>
      </SwitchRow>
      <BridgeConnectionStatus
        status={status}
        paired={paired}
        errorCode={errorCode}
        joinCode={joinCode}
        onReconnect={() => {
          store.connectBridge();
        }}
      />
      <button
        type="button"
        className="block min-h-9 pointer-coarse:min-h-11 cursor-pointer text-left text-[0.8125rem] text-muted-foreground underline underline-offset-2 transition-colors hover:text-foreground"
        onClick={openBridgeDocs}
      >
        How to connect VS Code
      </button>
      {compileDiagnostics.length > 0 && (
        <div className="space-y-1">
          <span className="text-sm font-medium">Build issues</span>
          <CompileDiagnosticsConsole diagnostics={compileDiagnostics} />
        </div>
      )}
    </>
  );
}
