// The list of downloads, one for every pane. The host tells whichever pane started a
// download, so what they all draw is kept here, and finished rows are kept in storage
// because the engine forgets them on a restart.

import { ctx } from "./runtime.js";

const STORE_KEY = "downloads";
const KEEP = 30;

/** @typedef {{ id: number, name: string, path: string, url: string, received: number, total: number, state: string }} Download */

/** @type {Map<number, Download>} */
const all = new Map();
const listeners = new Set();
let loading = null;

const notify = () => {
  for (const paint of listeners) paint();
};
/** Newest first. */
const newest = () => [...all.values()].sort((a, b) => b.id - a.id);
const isOpen = (d) => d.state === "running" || d.state === "paused";

const persist = () =>
  void ctx.storage.set(STORE_KEY, newest().filter((d) => !isOpen(d)).slice(0, KEEP)).catch(() => {});

/** @param {number} bytes */
export function formatBytes(bytes) {
  if (!(bytes > 0)) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const power = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** power;
  return `${power === 0 || value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[power]}`;
}

/** @param {Download} d */
export function detailOf(d) {
  if (d.state === "failed") return "Failed";
  if (d.state === "cancelled") return "Cancelled";
  if (d.state === "done") return formatBytes(d.total > 0 ? d.total : d.received);
  const size = d.total > 0 ? `${formatBytes(d.received)} / ${formatBytes(d.total)}` : formatBytes(d.received);
  return d.state === "paused" ? `Paused, ${size}` : size;
}

/** Read once: what finished in an earlier run, and what the host still holds. */
function load() {
  loading ??= (async () => {
    const saved = await ctx.storage.get(STORE_KEY).catch(() => null);
    if (Array.isArray(saved)) for (const d of saved) all.set(d.id, d);
    const live = await ctx.invoke("browser_downloads").catch(() => []);
    for (const d of /** @type {Download[]} */ (live)) all.set(d.id, d);
    notify();
  })();
  return loading;
}

/** @param {Download} download */
export function onDownload(download) {
  all.set(download.id, download);
  if (!isOpen(download)) persist();
  notify();
}

/**
 * @param {{ button: Function,
 *           panel: HTMLElement,
 *           onChange: (state: { any: boolean, running: boolean }) => void }} ui
 */
export function createDownloadsPanel(ui) {
  const { panel, button } = ui;
  const list = document.createElement("div");
  const clear = document.createElement("button");
  clear.type = "button";
  clear.className = "tb-menu-item";
  clear.textContent = "Clear finished";
  clear.onclick = () => {
    for (const d of newest()) if (!isOpen(d)) all.delete(d.id);
    persist();
    notify();
  };
  panel.append(list, clear);

  /** @param {Download} d */
  const row = (d) => {
    const el = document.createElement("div");
    el.className = "tb-dl";
    const text = document.createElement("div");
    text.className = "tb-dl-text";
    const name = document.createElement("div");
    name.className = "tb-dl-name";
    name.textContent = d.name || d.url;
    name.dataset.tooltip = d.url;
    const detail = document.createElement("div");
    detail.className = "tb-dl-detail";
    detail.textContent = detailOf(d);
    text.append(name, detail);
    if (isOpen(d)) {
      const track = document.createElement("div");
      track.className = "tb-dl-track";
      const bar = document.createElement("div");
      // With no known size, a full faint bar says "going" without inventing a number.
      if (d.total > 0) bar.style.width = `${Math.min(100, (d.received / d.total) * 100)}%`;
      else bar.classList.add("tb-dl-unknown");
      track.append(bar);
      text.append(track);
    }
    el.append(text);
    /** @param {string} action */
    const act = (action) => () =>
      void ctx.invoke("browser_download_action", { id: d.id, action }).catch(() => {});
    if (d.state === "running") el.append(button("pause", "Pause", act("pause"), { size: 12 }));
    if (d.state === "paused") el.append(button("play", "Resume", act("resume"), { size: 12 }));
    if (isOpen(d)) el.append(button("x", "Cancel", act("cancel"), { size: 12 }));
    if (d.state === "done") {
      el.append(
        button(
          "folder-open",
          "Show in folder",
          () =>
            void ctx.invoke("browser_download_reveal", { path: d.path }).catch((err) => {
              detail.textContent = String(err);
            }),
          { size: 12 },
        ),
      );
    }
    return el;
  };

  const paint = () => {
    const rows = newest();
    const empty = document.createElement("div");
    empty.className = "tb-ext-empty";
    empty.textContent = "No downloads yet.";
    if (!panel.hidden) list.replaceChildren(...(rows.length ? rows.map(row) : [empty]));
    clear.hidden = !rows.some((d) => !isOpen(d));
    ui.onChange({ any: rows.length > 0, running: rows.some((d) => d.state === "running") });
  };
  listeners.add(paint);
  void load();
  paint();

  return {
    paint,
    dispose: () => void listeners.delete(paint),
  };
}
