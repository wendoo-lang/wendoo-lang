import type { AppEnvironmentHost } from "@wendoo/bridge-app";
import { Button } from "@wendoo/ui";
import { useSyncExternalStore } from "react";

/** Connects the open project to VS Code, and shows the join code to enter there. */
export function BridgePanel({ host }: { host: AppEnvironmentHost }) {
  const status = useSyncExternalStore(host.subscribeToBridgeStatus, host.getBridgeStatusSnapshot);
  const joinCode = useSyncExternalStore(host.subscribeToBridgeJoinCode, host.getBridgeJoinCodeSnapshot);

  return (
    <section className="space-y-2" aria-label="VS Code">
      {status === "disconnected" ? (
        <Button variant="secondary" onClick={() => host.connectBridge()}>
          Connect to VS Code
        </Button>
      ) : (
        <Button variant="secondary" onClick={() => host.disconnectBridge()}>
          Disconnect from VS Code
        </Button>
      )}
      <p>Bridge: {status}</p>
      {joinCode && <p>Join code: {joinCode}</p>}
    </section>
  );
}
