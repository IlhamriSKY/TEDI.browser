// Browser - a browser pane on the engine TEDI itself runs on.
//
// A pane's page is a Tauri child webview, which is
// [wry](https://github.com/tauri-apps/wry): WebView2 on Windows, WKWebView on
// macOS, WebKitGTK on Linux. The host creates it and places it on the pane's own
// rectangle, so a browser pane is a pane: it sits in a split, moves to the
// canvas, scales with it, and lets a menu open over it.
//
// Nothing is downloaded, nothing is spawned, and nothing has to be kept alive.
// The previous version could not be any of that, because the page belonged to
// another process: it found or downloaded a second browser, adopted one of its
// windows into TEDI's, cut away the title bar that window insisted on drawing,
// and streamed frames wherever a foreign window could not go.
//
// WHAT ACTIVATION COSTS. Nothing but this file. No process starts and no network
// call is made until something asks for a browser - the first pane, or the first
// tool call.

import { ctx, setCtx, openPane } from "./runtime.js";
import { renderPane } from "./ui.js";
import { TOOLS, runTool } from "./tools.js";

/** @param {import("../tedi").ExtensionContext} context */
export async function activate(context) {
  setCtx(context);

  // The second argument carries `reuseKey`, which is this pane's identity: the
  // id of its webview, the key its remembered url is stored under, and what
  // `setExtensionTabState` needs to address THIS pane's header rather than every
  // browser pane at once.
  ctx.registerPanelRenderer("browser", (container, paneCtx) => renderPane(container, paneCtx));

  // Declared from `activate()` rather than the manifest so a tool is never
  // advertised without the handler that answers it - the host reads the registry
  // for both the in-app agent and the MCP surface, and a published-but-unbound
  // tool would fail at call time instead of simply not existing.
  ctx.contribute.aiTools(TOOLS);
  for (const tool of TOOLS) ctx.registerAiToolHandler(tool.name, runTool);

  ctx.registerCommandHandler("tedi.browser.open", () => void openPane());
}

export async function deactivate() {
  // Nothing to tear down. Each pane closes its own webview when it unmounts, and
  // unmounting is exactly what disabling this extension does to every pane it
  // owns. There is no process to stop, which is the point.
}
