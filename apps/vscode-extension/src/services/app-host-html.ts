import { FOLDER_HOST_MODE_FOLDER, FOLDER_HOST_MODE_GLOBAL, TELEMETRY_DISABLED_GLOBAL } from "@wendoo/bridge-protocol";

/** Inputs for {@link buildAppHostHtml}. */
export interface AppHostHtmlOptions {
  /** Text of the target app's built `index.html`. */
  readonly appIndexHtml: string;
  /** Webview-resource URI of the app's built directory. */
  readonly appBaseUri: string;
  /** The webview's content-security-policy source for local resources. */
  readonly cspSource: string;
  /** Nonce authorizing the injected bootstrap script. */
  readonly nonce: string;
  /** Whether the person allows telemetry in the host; false tells the app to report no usage events. */
  readonly telemetryEnabled: boolean;
}

/**
 * Build the webview document hosting the target app: the app's built
 * `index.html` with a content-security policy, a `<base>` resolving its
 * relative asset URLs against `appBaseUri`, and a nonce'd bootstrap script
 * injected at the start of `<head>` (prepended when there is no `<head>`).
 * The bootstrap redefines `window.parent` as a shim forwarding `postMessage`
 * to the VS Code webview API, sets the folder host-mode global, and sets the
 * telemetry-disabled global when `telemetryEnabled` is false. The policy
 * admits the bootstrap by nonce, the app's resources from `cspSource`, the
 * Umami script when `telemetryEnabled` is true, and `https:` fetches.
 */
export function buildAppHostHtml(options: AppHostHtmlOptions): string {
  const { appIndexHtml, appBaseUri, cspSource, nonce, telemetryEnabled } = options;
  const baseHref = appBaseUri.endsWith("/") ? appBaseUri : `${appBaseUri}/`;
  const csp = [
    "default-src 'none'",
    `img-src ${cspSource} blob: data:`,
    `style-src ${cspSource} 'unsafe-inline'`,
    `script-src 'nonce-${nonce}' ${cspSource}${telemetryEnabled ? " https://cloud.umami.is" : ""}`,
    `font-src ${cspSource}`,
    `connect-src ${cspSource} https:`,
  ].join("; ");
  const bootstrap =
    `"use strict";` +
    `const vscodeApi = acquireVsCodeApi();` +
    `Object.defineProperty(window, "parent", { value: { postMessage: (message) => vscodeApi.postMessage(message) } });` +
    `globalThis[${JSON.stringify(FOLDER_HOST_MODE_GLOBAL)}] = ${JSON.stringify(FOLDER_HOST_MODE_FOLDER)};` +
    (telemetryEnabled ? "" : `globalThis[${JSON.stringify(TELEMETRY_DISABLED_GLOBAL)}] = true;`);
  const injection =
    `<meta http-equiv="Content-Security-Policy" content="${csp}">` +
    `<base href="${escapeAttribute(baseHref)}">` +
    `<script nonce="${nonce}">${bootstrap}</script>`;
  const headOpen = appIndexHtml.match(/<head(?:\s[^>]*)?>/i);
  if (headOpen?.index !== undefined) {
    const at = headOpen.index + headOpen[0].length;
    return `${appIndexHtml.slice(0, at)}${injection}${appIndexHtml.slice(at)}`;
  }
  return `${injection}${appIndexHtml}`;
}

/** Build the webview document shown when the target app cannot be hosted, stating `message` to the user. */
export function buildAppLoadFailureHtml(message: string): string {
  return buildStaticPage(message);
}

/** Build the webview document shown while the app the tab will host is being prepared. */
export function buildAppLoadingHtml(): string {
  return buildStaticPage("Loading the Wendoo editor...");
}

function buildStaticPage(message: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'">
</head>
<body>
<p>${escapeText(message)}</p>
</body>
</html>`;
}

function escapeAttribute(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
}

function escapeText(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}
