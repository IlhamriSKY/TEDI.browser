// Browser - a browser pane on the engine TEDI itself runs on.
//
// A pane's page is a child webview the host builds with
// [wry](https://github.com/tauri-apps/wry), on WebView2, with no bridge into TEDI.
// The host creates it and places it on the pane's own rectangle, so a browser pane is a pane: it sits in a split, moves to the
// canvas, scales with it, and lets a menu open over it.
//
// Nothing is downloaded, nothing is spawned, and nothing has to be kept alive.
// The previous version could not be any of that, because the page belonged to
// another process: it found or downloaded a second browser, adopted one of its
// windows into TEDI's, cut away the title bar that window insisted on drawing,
// and streamed frames wherever a foreign window could not go.
//
// WHAT ACTIVATION COSTS. Nothing but this file. No process starts and no network
// call is made until a pane first comes up: that is what creates a webview, and
// what asks the blocker for its lists.

import { ctx, setCtx, openPane, panes } from "./runtime.js";
import { sendBlockerRules } from "./extensions-ui.js";
import { isMounted, renderPane } from "./ui.js";
import { TOOLS, runTool } from "./tools.js";
import { registerMentions } from "./mention.js";
import { watchLook } from "./look.js";
import { startLiveReload } from "./live.js";

/** @type {(() => void) | undefined} */
let stopLook;
/** @type {(() => void) | undefined} */
let stopLive;

/** @param {import("../tedi").ExtensionContext} context */
/** How long a webview from before this activation gets to find its pane again. */
const ORPHAN_GRACE_MS = 5000;

/**
 * A webview belongs to the host and outlives the page that placed it, so after a reload
 * of the app (the error screen offers one) it hangs over the window with nothing left
 * to move, hide or close it. Hidden now, and closed unless its pane mounts again.
 */
async function reapOrphans() {
  const open = /** @type {{ pane_id: string }[]} */ (
    await ctx.invoke("browser_list").catch(() => [])
  );
  const orphans = () => open.map((p) => p.pane_id).filter((id) => !isMounted(id));
  for (const paneId of orphans()) {
    void ctx.invoke("browser_action", { paneId, action: "hide" }).catch(() => {});
  }
  setTimeout(() => {
    for (const paneId of orphans()) void ctx.invoke("browser_close", { paneId }).catch(() => {});
  }, ORPHAN_GRACE_MS);
}

export async function activate(context) {
  setCtx(context);
  void reapOrphans();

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
  registerMentions();
  stopLook = watchLook();
  stopLive = startLiveReload();

  // Sends nothing until a pane has asked once: `browser_blocker` is what loads lists,
  // and a setting changed with no pane open will be read when one opens anyway.
  ctx.settings.onChange("adBlock", () => {
    if (panes.size) void sendBlockerRules();
  });
}

export async function deactivate() {
  stopLook?.();
  stopLive?.();
  // Nothing to tear down. Each pane closes its own webview when it unmounts, and
  // unmounting is exactly what disabling this extension does to every pane it
  // owns. There is no process to stop, which is the point.
}
