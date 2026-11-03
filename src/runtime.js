// Shared context and the pane registry.
//
// The host hands `ctx` to `activate()` once. Every other module needs it, and
// threading it through eight call chains would be noise, so it lives here and is
// set exactly once.
//
// WHAT IS NO LONGER HERE, and it is most of what used to be: a resolved engine
// path, a spawned process handle, an open CDP socket, a table of CDP targets, an
// idle-shutdown timer. All of those existed because the browser was another
// process that had to be found, started, connected to and eventually killed. The
// engine is now the webview runtime the app itself is drawn with, so there is
// nothing to start and nothing to stop - a pane's webview lives exactly as long
// as the pane.

/** @type {import("../tedi").ExtensionContext} */
export let ctx;

/** @param {import("../tedi").ExtensionContext} value */
export function setCtx(value) {
  ctx = value;
}

/** Where the last url of every pane is remembered, so a pane restored with the
 *  workspace comes back on the page it was left on. Keyed by pane id. */
const URLS_KEY = "paneUrls";

/**
 * Whether `url` is a web page: something a webview may be created on, restored
 * to, or asked to open. The host refuses every other scheme, so anything else
 * reaching a CREATE leaves a pane with no webview at all.
 *
 * @param {unknown} url
 * @returns {url is string}
 */
export const isWebUrl = (url) => typeof url === "string" && /^https?:\/\//i.test(url);

/**
 * Whether a page is served from this machine or this network, so its code may well be
 * the folder that is open. `.test` and `.local` are what local stacks hand out.
 *
 * @param {unknown} url
 */
export function isLocalUrl(url) {
  if (!isWebUrl(url)) return false;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return (
      host === "localhost" ||
      host === "0.0.0.0" ||
      host === "[::1]" ||
      /\.(?:localhost|test|local)$/.test(host) ||
      /^(?:127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(host)
    );
  } catch {
    return false;
  }
}


/**
 * Panes this extension currently has mounted, and what they are showing.
 *
 * A "tab" in the agent's vocabulary is a PANE here, and that is the whole model:
 * one pane, one page, one webview. The old design had CDP targets that existed
 * independently of panes, which is why it needed `adoptablePageTargets`,
 * `visibleTargetIn` and a foreground-tab follower - a Chrome window has its own
 * tab strip and the pane had to track which of its tabs was in front. A webview
 * has no tab strip, so none of that has anything to track.
 *
 * @type {Map<string, { url: string, title: string, shown?: () => boolean, isPrivate?: () => boolean, onMention?: (on: boolean) => void, refreshMetrics?: () => void, staleSource?: "full" | "soft", wake?: () => Promise<void> }>}
 */
export const panes = new Map();

/** Something over the page just opened or closed: cut its hole now, not on the next
 *  slow tick, or it shows up a beat after the click. */
export const overlaysChanged = () => document.dispatchEvent(new Event("tb-overlays"));

/** Which waiting `window.open` a new pane is to become, until its first placement. */
export const adoptions = new Map();

/**
 * Mint a pane id.
 *
 * IT IS ALSO THE REUSE KEY, and that is the point. `openExtensionPane` dedupes
 * on `(extensionId, panelId, reuseKey)`, so a pane opened without one matches
 * every other browser pane and the host focuses the first instead of opening a
 * second - which is why this extension could only ever have ONE pane. A distinct
 * key per pane fixes that and, because the host persists it on the leaf, is also
 * what lets a restored pane find its own remembered url.
 *
 * Counted in extension settings rather than from `panes.size`, so ids are never
 * reused after a close and a restored workspace cannot collide with a new pane.
 */
async function mintPaneId() {
  let n = 0;
  try {
    const stored = await ctx.settings.get("paneCounter");
    if (typeof stored === "number" && Number.isFinite(stored)) n = stored;
  } catch {
    // Unreadable settings: start from zero. A collision would only mean two
    // panes sharing a webview, which the host's own dedupe then prevents.
  }
  n += 1;
  // AWAITED, not fired and forgotten: the next id in the chain below reads this
  // write back, so it has to have landed.
  await ctx.settings.set("paneCounter", n).catch(() => {});
  return `b${n}`;
}

/** The id minted last, which the next one waits for. */
let minting = Promise.resolve("");

/**
 * Mint pane ids ONE AT A TIME. Two `openPane` calls started together both read
 * the counter before either wrote it and both came back with the same id: two
 * panes on one webview, the second url overwriting the first's. Awaiting the
 * write alone only narrowed that window, a chain closes it.
 *
 * @returns {Promise<string>}
 */
function nextPaneId() {
  minting = minting.then(mintPaneId, mintPaneId);
  return minting;
}

/** The url a pane should open on: what it was last showing, or blank. */
export async function rememberedUrl(paneId) {
  try {
    const all = await ctx.storage.get(URLS_KEY);
    const url = all && typeof all === "object" ? all[paneId] : "";
    return isWebUrl(url) ? url : "";
  } catch {
    return "";
  }
}

/**
 * Remember where a pane is, so restoring the workspace restores the page.
 *
 * `ctx.storage` rather than the leaf: an extension panel leaf persists its ids,
 * its title and its icon and has nowhere to put a url. The leaf carries the
 * reuse key, this carries what the key means.
 */
export async function rememberUrl(paneId, url) {
  // Web pages only. A page that fails to load IS a page in the engine, and its
  // address reads back as `chrome-error://chromewebdata/`: remembered, it became
  // the url the pane was re-created on after a restart, which the host refuses,
  // so a dev server that was down once left its pane with no webview for good.
  if (!isWebUrl(url)) return;
  try {
    const all = (await ctx.storage.get(URLS_KEY)) ?? {};
    if (all[paneId] === url) return;
    await ctx.storage.set(URLS_KEY, { ...all, [paneId]: url });
  } catch {
    // Storage is a convenience here; a pane that forgets its page still works.
  }
}

/**
 * Open a browser pane, and answer with its id.
 *
 * ONE PANE PER CALL, WHICH IS NEW. The reuse key is what `openExtensionPane`
 * dedupes on, and this extension used to pass none - so every call matched the
 * first browser pane and the host focused it instead of opening a second. There
 * could only ever be one browser in the whole app, while the code around it was
 * written for several. A fresh key per call is the whole fix.
 *
 * `url` is remembered BEFORE the pane mounts, because the pane reads its
 * remembered url on the way up and there is no other way to hand it one.
 */
/**
 * Open a pane on an extension's own page. Not through `rememberUrl`, which keeps web
 * pages only: a page like this may be gone after a restart, so it is not restored.
 *
 * @param {string} url
 */
export async function openPaneAt(url) {
  const paneId = await openPane();
  for (let i = 0; i < 100 && !panes.has(paneId); i++) {
    await new Promise((r) => setTimeout(r, 100));
  }
  await panes.get(paneId)?.wake?.();
  await ctx.invoke("browser_navigate", { paneId, url });
  return paneId;
}

export async function openPane(url = "", adopt = 0) {
  const paneId = await nextPaneId();
  if (url) await rememberUrl(paneId, url);
  if (adopt) adoptions.set(paneId, adopt);
  ctx.tabs.openExtensionPane({
    panelId: "browser",
    title: "Browser",
    icon: "lucide:Globe",
    reuseKey: paneId,
  });
  return paneId;
}
