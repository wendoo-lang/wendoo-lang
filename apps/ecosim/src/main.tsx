import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App.tsx";
import DocsPage from "./DocsPage.tsx";
import "./globals.css";

import { LogLevel, logger } from "@wendoo/core/app";
import { setCanonicalUrl } from "@wendoo/docs";
import { enableClipboardLogging } from "@wendoo/ui";
import { createUmamiTelemetryProvider, trackAccountActs, trackFirstInteraction } from "./analytics";
import { EcosimEnvironmentProvider } from "./contexts/ecosim-environment";
import { EcosimEnvironmentStore } from "./services/ecosim-environment-store";
import { pageIdentity } from "./services/page-identity";
import { SITE_URL } from "./site";

enableClipboardLogging(true);
logger.level = LogLevel.DEBUG;

const telemetry = createUmamiTelemetryProvider();
trackFirstInteraction(telemetry);
if (pageIdentity) trackAccountActs(telemetry, pageIdentity);

// React 19 dev mode calls performance.measure() on every render/commit and
// never clears the entries, leaking PerformanceMeasure objects indefinitely.
// Periodically flush them to prevent multi-million-object accumulation during
// long dev sessions. Has no effect in production builds.
if (import.meta.env.DEV) {
  setInterval(() => performance.clearMeasures(), 10_000);
}

(async () => {
  let disposed = false;
  const ecosimStore = await EcosimEnvironmentStore.create({ telemetry, identity: pageIdentity?.current });
  const disposeSimStore = () => {
    if (disposed) {
      return;
    }
    disposed = true;
    ecosimStore.dispose();
  };
  window.addEventListener("pagehide", disposeSimStore, { once: true });
  // A write begun as the page hides may not finish. One begun here, ahead of a reload or a way out, has time to.
  window.addEventListener("beforeunload", () => void ecosimStore.flushPendingSaves());
  // Going hidden commits the pending project saves and the picture of the open project; the store stays alive.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      void ecosimStore.flushPendingSaves();
      void ecosimStore.saveProjectPicture();
    }
  });
  import.meta.hot?.dispose(disposeSimStore);

  const isDocsPage = window.location.pathname.startsWith("/docs");
  if (!isDocsPage) {
    setCanonicalUrl(`${SITE_URL}/`);
    await ecosimStore.initialize();
  }

  const root = document.getElementById("root");
  if (!root) throw new Error("Failed to find the root element");

  ReactDOM.createRoot(root).render(
    <React.StrictMode>
      <EcosimEnvironmentProvider value={ecosimStore}>{isDocsPage ? <DocsPage /> : <App />}</EcosimEnvironmentProvider>
    </React.StrictMode>
  );
})();
