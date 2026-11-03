// A page served from this machine follows its source: save a file, by hand or by an
// agent, and the pane shows the result. One watcher on the open folder, and only while
// a local page is up to care.

import { cdp, evaluate } from "./cdp.js";
import { ctx, isLocalUrl, panes } from "./runtime.js";

/** Not the whole tree: an app that writes a log or a session on every request would
 *  otherwise reload itself forever. Source files are what a request does not touch. */
const SOURCE_FILE = /\.(?:html?|css|scss|sass|less|[cm]?[jt]sx?|vue|svelte|astro|php|twig|erb|ejs|hbs|py|rb)$/i;
const GENERATED_DIR =
  /(?:^|\/)(?:node_modules|vendor|\.git|dist|build|out|target|\.next|\.nuxt|\.svelte-kit|\.vite|\.cache|coverage|storage|tmp|temp|logs?|__pycache__|public\/build)\//i;
/** What a dev server's hot reload cannot see: the page has to be asked for again. */
const SERVER_FILE = /\.(?:html?|php|twig|erb|ejs|hbs|py|rb)$/i;
/** A formatter and a save land apart, and one reload is enough for both. */
const MIN_GAP_MS = 800;

/** The home folder comes with backslashes, and an explorer root with forward ones.
 *  @param {string | null | undefined} path */
const samePath = (path) => String(path ?? "").replaceAll("\\", "/").toLowerCase();

const HAS_HOT_RELOAD = `Boolean(window.__vite_plugin_react_preamble_installed__ || window.__webpack_hot__
  || window.webpackHotUpdate || window.__NEXT_DATA__ || window.__NUXT__ || window.$RefreshReg$
  || document.querySelector('script[src*="@vite/client"],script[src*="webpack-hot"]'))`;

/**
 * Judged inside the project: a folder ABOVE it called `tmp` or `build` says nothing
 * about the files in it.
 *
 * @param {string[]} files
 * @param {string} root
 * @returns {string[]}
 */
export function worthReloading(files, root) {
  const inside = samePath(root).replace(/\/$/, "") + "/";
  return files.filter((file) => {
    const path = file.replaceAll("\\", "/");
    const relative = path.toLowerCase().startsWith(inside) ? path.slice(inside.length) : path;
    return SOURCE_FILE.test(relative) && !GENERATED_DIR.test(relative);
  });
}

/** @param {string[]} files */
export const needsFullReload = (files) => files.some((f) => SERVER_FILE.test(f));

let enabled = true;
/** @type {string | null} */
let watchedRoot = null;
/** @type {(() => void) | null} */
let stopWatch = null;
const lastReload = new Map();

/** @param {string} paneId @param {boolean} force */
async function reload(paneId, force) {
  const now = Date.now();
  if (now - (lastReload.get(paneId) ?? 0) < MIN_GAP_MS) return;
  if (!force && (await evaluate(paneId, HAS_HOT_RELOAD).catch(() => false))) return;
  lastReload.set(paneId, now);
  await cdp(paneId, "Page.reload").catch(() => {});
}

/** @param {{ files: string[] }} change */
function onChange({ files }) {
  const worth = worthReloading(files, watchedRoot ?? "");
  if (!worth.length) return;
  const force = needsFullReload(worth);
  for (const [paneId, pane] of panes) {
    if (!isLocalUrl(pane.url)) continue;
    // A pane nobody can see waits until somebody can, rather than waking up for it.
    if (pane.shown?.()) void reload(paneId, force);
    else pane.staleSource = force || pane.staleSource === "full" ? "full" : "soft";
  }
}

/** A hidden pane came back on screen. @param {string} paneId */
export function catchUp(paneId) {
  const pane = panes.get(paneId);
  if (!pane?.staleSource) return;
  const force = pane.staleSource === "full";
  pane.staleSource = undefined;
  void reload(paneId, force);
}

/** Watch, or stop watching, to match what is open now. */
export function syncLiveReload() {
  const root = ctx.app.getContext().workspaceCwd;
  const wanted =
    enabled &&
    typeof ctx.app.watchFiles === "function" &&
    root &&
    samePath(root) !== samePath(ctx.paths?.home) &&
    [...panes.values()].some((p) => isLocalUrl(p.url));
  const target = wanted ? root : null;
  if (target === watchedRoot) return;
  stopWatch?.();
  stopWatch = null;
  watchedRoot = target;
  if (target) stopWatch = ctx.app.watchFiles(target, (files) => onChange({ files }));
}

/** @returns {() => void} Stop. */
export function startLiveReload() {
  const read = () =>
    void ctx.settings
      .get("liveReload")
      .then((v) => {
        enabled = v !== false;
        syncLiveReload();
      })
      .catch(() => {});
  read();
  const offs = [ctx.settings.onChange("liveReload", read), ctx.app.onContextChange(syncLiveReload)];
  return () => {
    for (const off of offs) off?.();
    stopWatch?.();
    stopWatch = null;
    watchedRoot = null;
  };
}
