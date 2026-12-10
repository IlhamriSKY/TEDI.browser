// The browser pane: TEDI's chrome around a webview TEDI itself owns.
//
// ONE SURFACE, EVERYWHERE THE PANE GOES. The webview is placed on the pane in a
// split and on the canvas alike; on the canvas its page is scaled with
// `Emulation.setDeviceMetricsOverride` rather than a CSS transform, so a desktop
// page shrinks instead of reflowing into a phone layout. There is no second
// painter and no handover between them, which is what the previous design needed
// (a foreign window in the tabs view, a JPEG stream everywhere a foreign window
// could not be scaled, stacked or focused). A FLOAT WINDOW IS THE ONE EXCEPTION
// and it is refused rather than half-supported: see `renderPane` for why one
// webview cannot be owned by two windows at once.
//
// THE PANE DRAWS THE CHROME. A webview is a PAGE, not a browser window: it has
// no tab strip, no omnibox and no menu, so back, forward, reload/stop, the
// address bar with its security mark, find-on-page, zoom and the overflow menu
// are all TEDI's (see `toolbar.js`). The bar is a SIBLING of the stage and never
// an overlay on it: the stage is where the webview lands, and a native surface
// composites above anything drawn over it. The overflow menu is the single
// exception, and it only works because it is `role="menu"`, which is what the
// placement loop cuts holes for.
//
// WHAT THE PANE OWNS BESIDES GEOMETRY is its identity: the page's title and
// favicon go on the pane header through `ctx.tabs.setExtensionTabState`, where
// every other pane already shows what it is holding.

import {
  adoptions,
  ctx,
  isWebUrl,
  openPane,
  panes,
  openPaneAt,
  rememberedUrl,
  rememberUrl,
} from "./runtime.js";
import { sendBlockerRules } from "./extensions-ui.js";
import { holdWebviewOn, laidOut, syncMetrics } from "./place.js";
import { cdp, hasCdp } from "./cdp.js";
import { installConsole, pushHostLog } from "./console.js";
import { createToolbar, icon, readBookmarks } from "./toolbar.js";
import { onDownload } from "./downloads.js";
import { catchUp, syncLiveReload } from "./live.js";
import { installTooltips } from "./tooltip.js";
import { ENGINE_LOGOS } from "./engineLogos.js";
import { DEFAULT_ENGINE, ENGINES } from "./search.js";
import { START_IMAGE } from "./startImage.js";

const css = String.raw`
/* NOTHING HERE IS ROUND, and that is the app rather than an oversight:
   globals.css ends its base layer with a universal border-radius:0 !important,
   which beats a stylesheet rule and an inline style alike. A radius written
   here would compute to 0px and read as a mistake by whoever tried to change
   it, so there is none. */
/* Mirrors the host's TooltipContent. Not .tb-root's child: it hangs off body so a
   menu's overflow cannot clip it, and place.js cuts it a hole in the page. */
.tb-tip { position:fixed; z-index:10001; width:fit-content; max-width:320px; padding:6px 12px; background:var(--popover); color:var(--popover-foreground); font-size:11px; line-height:1.375; overflow-wrap:anywhere; pointer-events:none; box-shadow:0 0 0 1px color-mix(in srgb, var(--foreground) 10%, transparent), 0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1); animation:tb-tip-in 0.15s ease-out; }
@keyframes tb-tip-in { from { opacity:0; transform:scale(0.95); } }
.tb-root { display:flex; flex-direction:column; height:100%; min-height:0; background:var(--background); color:var(--foreground); font-size:12px; }

/* The toolbar, the find bar, and the positioning anchor for the overflow menu.
   The menu is the ONE thing in this pane allowed to sit over the stage, and it
   only works because it carries role="menu" and the placement loop cuts it a
   hole in the webview. */
.tb-chrome { position:relative; flex:none; z-index:1; }

.tb-bar { position:relative; height:32px; display:flex; align-items:center; gap:2px; padding:0 8px; border-bottom:1px solid var(--border); background:var(--card); }

.tb-btn { flex:none; width:26px; height:24px; display:flex; align-items:center; justify-content:center; padding:0; border:0; background:transparent; color:var(--muted-foreground); cursor:pointer; transition:background-color 0.12s ease, color 0.12s ease; }
.tb-btn:hover:not(:disabled) { background:var(--muted); color:var(--foreground); }
.tb-btn:disabled { opacity:0.35; cursor:default; }
.tb-btn.tb-on { background:color-mix(in srgb, var(--primary) 16%, transparent); color:var(--primary); }
.tb-btn svg { display:block; }

/* THE FIELD IS THE BOX, not the input. A browser draws the security mark inside
   the address bar, so the border and fill belong to a wrapper and the input
   itself is transparent - otherwise the mark sits in a second box beside it. */
.tb-field { flex:1; min-width:0; display:flex; align-items:center; gap:6px; height:24px; margin:0 8px; padding:0 10px; border:1px solid transparent; background:color-mix(in srgb, var(--input) 50%, transparent); transition:border-color 0.12s ease, background-color 0.12s ease; }
.tb-field:hover { background:color-mix(in srgb, var(--input) 62%, transparent); }
.tb-field:focus-within { border-color:var(--primary); background:color-mix(in srgb, var(--input) 62%, transparent); }

/* The app's own status palette, not --chart-*: those are SYNTAX colours and a
   warning drawn from them comes out pink. Amber for plain http is the same
   thing every browser says about it; https gets the quiet treatment because a
   secure page is the expected case, not an achievement. */
.tb-lock { flex:none; display:none; align-items:center; color:var(--muted-foreground); }
.tb-lock.tb-secure, .tb-lock.tb-insecure { display:flex; }
.tb-lock.tb-insecure { color:var(--tedi-icon-working, #ca8a04); }

.tb-url { flex:1; min-width:0; height:100%; padding:0; border:0; background:transparent; color:var(--foreground); font:inherit; font-size:12px; outline:none; }
.tb-url::placeholder { color:var(--muted-foreground); opacity:0.7; }

/* THE LOADING LINE, because the reload button cannot be the indicator here: it
   turns into Stop while a page loads, and a rotating X reads as a spinner drawn
   wrong. A bar under the toolbar is what a browser does with this. */
.tb-bar::after { content:""; display:none; position:absolute; left:0; right:0; bottom:0; height:2px; background:var(--primary); transform-origin:left; pointer-events:none; }
/* DISPLAY, NOT OPACITY. An idle bar left this painted at scaleX(0) and a
   two-pixel stub of --primary showed at the left edge of every pane; a
   transparent element is still an element the compositor rounds up. */
.tb-chrome.tb-loading .tb-bar::after { display:block; animation:tb-progress 1.6s ease-in-out infinite; }
@keyframes tb-progress {
  0% { transform:scaleX(0); transform-origin:left; }
  50% { transform:scaleX(1); transform-origin:left; }
  51% { transform:scaleX(1); transform-origin:right; }
  100% { transform:scaleX(0); transform-origin:right; }
}
@media (prefers-reduced-motion: reduce) { .tb-chrome.tb-loading .tb-bar::after { animation:none; transform:scaleX(1); opacity:0.45; } }

/* el.hidden LOSES TO AN EXPLICIT DISPLAY, and there are no backticks in this
   comment because the whole sheet lives in a String.raw template that one would
   end. The UA sheet's [hidden]{display:none} is a single weak rule and any
   display here outranks it, so the find bar shipped permanently open and the
   menu would have joined it the day it grew a display of its own. Both say it
   themselves rather than trusting the UA sheet. */
.tb-find[hidden], .tb-menu[hidden] { display:none !important; }
.tb-find { position:absolute; top:100%; right:8px; z-index:2; width:min(340px, calc(100% - 16px)); box-sizing:border-box; height:34px; margin-top:4px; display:flex; align-items:center; gap:1px; padding:0 4px 0 6px; border:1px solid var(--border); background:var(--popover); color:var(--popover-foreground); box-shadow:0 12px 32px rgb(0 0 0 / 0.32); animation:tb-tip-in 0.12s ease-out; transform-origin:top right; }
.tb-find-input { flex:1; min-width:0; height:24px; padding:0 8px; background:color-mix(in srgb, var(--input) 50%, transparent); }
.tb-find-input:focus { box-shadow:inset 0 0 0 1px var(--primary); }
.tb-find-input.tb-nomatch { color:var(--tedi-icon-blocked, #dc2626); }
.tb-find-count { flex:none; min-width:36px; padding:0 6px; text-align:right; color:var(--muted-foreground); font-size:10px; font-variant-numeric:tabular-nums; }

.tb-menu { position:absolute; top:100%; right:8px; z-index:2; min-width:216px; margin-top:4px; padding:4px; border:1px solid var(--border); background:var(--popover); color:var(--popover-foreground); box-shadow:0 12px 32px rgb(0 0 0 / 0.32); animation:tb-tip-in 0.12s ease-out; transform-origin:top right; }
.tb-store { flex:none; height:22px; margin-right:4px; padding:0 8px; border:0; background:var(--primary); color:var(--primary-foreground); font:inherit; font-size:11px; cursor:pointer; }
.tb-store[hidden], .tb-ext-note[hidden], .tb-ext-review[hidden], .tb-menu-item[hidden], .tb-btn[hidden] { display:none !important; }
.tb-pins { flex:none; display:flex; align-items:center; gap:1px; }
.tb-pins:not(:empty) { margin-right:2px; padding-right:3px; border-right:1px solid var(--border); }
.tb-pins img { display:block; }
.tb-pin { position:relative; }
.tb-pin-badge { position:absolute; right:0; bottom:1px; min-width:10px; padding:0 2px; box-sizing:border-box; background:var(--primary); color:#fff; font-size:8px; font-weight:600; line-height:10px; text-align:center; pointer-events:none; }
.tb-btn.tb-active { color:var(--primary); }
.tb-dl { display:flex; align-items:center; gap:2px; padding:5px 4px 5px 8px; }
.tb-dl:hover { background:var(--muted); }
.tb-dl .tb-btn { width:22px; height:22px; }
.tb-dl-text { flex:1; min-width:0; display:flex; flex-direction:column; gap:2px; }
.tb-dl-name { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:11px; }
.tb-dl-detail { color:var(--muted-foreground); font-size:10px; font-variant-numeric:tabular-nums; overflow-wrap:anywhere; }
.tb-dl-track { height:2px; margin-top:2px; background:var(--muted); overflow:hidden; }
.tb-dl-track div { height:100%; background:var(--primary); transition:width 0.2s linear; }
.tb-dl-unknown { width:100%; opacity:0.45; }
.tb-ext { width:320px; max-height:460px; overflow-y:auto; }
.tb-ext-row { display:flex; align-items:center; gap:1px; }
.tb-ext-row:hover { background:var(--muted); }
.tb-ext-off .tb-ext-open { opacity:0.5; }
.tb-ext-open { flex:1; min-width:0; display:flex; align-items:center; gap:8px; padding:5px 8px; border:0; background:transparent; color:inherit; font:inherit; font-size:11px; text-align:left; cursor:pointer; }
.tb-ext-open:disabled { cursor:default; }
.tb-ext-open span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.tb-ext-open img { flex:none; display:block; }
.tb-ext-open svg { flex:none; color:var(--muted-foreground); }
.tb-ext-row .tb-btn { width:20px; height:20px; }
.tb-ext-empty, .tb-ext-note { padding:6px 8px; color:var(--muted-foreground); font-size:11px; }
.tb-ext-add { display:flex; align-items:center; gap:4px; padding:4px; }
.tb-ext-input { flex:1; height:22px; padding:0 8px; background:color-mix(in srgb, var(--input) 50%, transparent); }
.tb-ext-action { flex:none; height:22px; padding:0 10px; border:0; background:var(--primary); color:var(--primary-foreground); font:inherit; font-size:11px; cursor:pointer; }
.tb-ext-action:disabled { opacity:0.5; cursor:default; }
.tb-ext-quiet { background:var(--muted); color:var(--foreground); }
.tb-ext-review { margin:4px 0; padding:6px 4px; border-top:1px solid var(--border); border-bottom:1px solid var(--border); }
.tb-ext-title { padding:0 4px 4px; font-size:11px; font-weight:600; }
.tb-ext-desc { padding:0 4px 4px; color:var(--muted-foreground); font-size:11px; overflow-wrap:anywhere; }
.tb-menu hr { margin:4px 0; border:0; border-top:1px solid var(--border); }
.tb-menu-item { display:flex; align-items:center; gap:8px; width:100%; padding:6px 8px; border:0; background:transparent; color:inherit; font:inherit; font-size:11px; text-align:left; cursor:pointer; transition:background-color 0.1s ease; }
.tb-menu-item:hover:not(:disabled) { background:var(--muted); }
.tb-menu-item:disabled { opacity:0.4; cursor:default; }
.tb-menu-item svg { flex:none; color:var(--muted-foreground); }
.tb-menu-row { display:flex; align-items:center; gap:2px; padding:2px 4px 2px 8px; font-size:11px; }
.tb-menu-label { flex:1; color:var(--muted-foreground); }
.tb-zoom-value { min-width:46px; padding:2px 4px; border:0; background:transparent; color:inherit; font:inherit; font-size:11px; font-variant-numeric:tabular-nums; text-align:center; cursor:pointer; }
.tb-zoom-value:hover { background:var(--muted); }
.tb-zoom-value.tb-zoom-off { color:var(--muted-foreground); }

/* The star lives inside the address field, at its right edge. */
.tb-btn.tb-star { width:20px; height:20px; margin-right:-7px; }
.tb-btn.tb-star.tb-on { background:transparent; }
.tb-btn.tb-star.tb-on svg { fill:currentColor; }
.tb-mark-letter { flex:none; width:16px; height:16px; display:flex; align-items:center; justify-content:center; background:color-mix(in srgb, var(--primary) 16%, transparent); color:var(--primary); font-size:10px; font-weight:600; }

.tb-stage { position:relative; flex:1; min-height:0; background:var(--background); }
/* What a pane shows with no page in it: somewhere to go, and where you have been. */
/* The picture is always a dark night sky, whatever the theme, so what sits directly on it
   is light; the field keeps the theme's own colours on its opaque card. */
.tb-start { position:absolute; inset:0; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:16px; padding:24px; overflow:hidden; background:#02082a center / cover no-repeat; }
.tb-start[hidden] { display:none !important; }
.tb-start-field { flex:none; display:flex; align-items:center; gap:10px; width:min(560px, 100%); height:44px; padding:0 14px 0 10px; border:1px solid var(--border); background:var(--card); box-shadow:0 8px 28px rgb(0 0 0 / 0.35); color:var(--muted-foreground); transition:border-color 0.12s ease; }
.tb-start-field:hover { border-color:color-mix(in srgb, var(--foreground) 24%, var(--border)); }
.tb-start-field:focus-within { border-color:var(--primary); }
.tb-start-field svg { flex:none; }
.tb-start-logo { flex:none; width:26px; height:26px; display:flex; align-items:center; justify-content:center; background:#fff; }
.tb-start-field .tb-url { font-size:13px; }
.tb-start-marks { display:grid; grid-template-columns:repeat(auto-fill, minmax(96px, 1fr)); gap:4px; width:min(520px, 100%); max-height:50%; overflow:hidden; }
.tb-start-mark { min-width:0; display:flex; flex-direction:column; align-items:center; gap:6px; padding:10px 6px; border:0; background:rgb(2 8 42 / 0.45); color:#d6dcf5; font:inherit; font-size:11px; cursor:pointer; transition:background-color 0.12s ease, color 0.12s ease; }
.tb-start-mark:hover, .tb-start-mark:focus-visible { background:rgb(2 8 42 / 0.75); color:#fff; outline:none; }
.tb-start-mark b { width:30px; height:30px; display:flex; align-items:center; justify-content:center; background:rgb(255 255 255 / 0.12); color:#fff; font-size:13px; font-weight:600; }
.tb-start-logo img, .tb-start-mark b img { display:block; }
.tb-start-mark span { max-width:100%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
/* The note sits over the stage, and the stage is where a native webview lands -
   so a note is only ever visible because the placement loop hides the webview
   while one is up. It is a message the user is meant to read; the page must not
   composite over it. */
.tb-note { position:absolute; inset:0; z-index:1; display:flex; align-items:center; justify-content:center; text-align:center; white-space:pre-line; padding:24px; color:var(--muted-foreground); background:var(--background); }
`;

function ensureStyles() {
  const existing = document.getElementById("tedi-browser-style");
  // REPLACED, not skipped, when it is already there: an extension UPDATE runs in
  // the document the previous version styled, and skipping kept that version's
  // sheet under this version's markup until the app restarted.
  if (existing) {
    if (existing.textContent !== css) existing.textContent = css;
    return;
  }
  const el = document.createElement("style");
  el.id = "tedi-browser-style";
  el.textContent = css;
  document.head.appendChild(el);
}

/**
 * How long a pane's webview waits before it is really closed.
 *
 * A TEARDOWN IS NOT ALWAYS A CLOSE. Switching the workspace to canvas or back
 * re-lays the same leaves out and React REMOUNTS the panel: the old pane tears
 * down and a new one starts a moment later, for a browser the user never asked
 * to close. Closing the webview then and there took the page with it and handed
 * back a blank one - every view switch a lost session.
 *
 * So the close is deferred and skipped entirely if the same pane has mounted
 * again by the time it fires. Long enough to cover a remount, and the page is hidden
 * for all of it: a native surface does not go away with the DOM under it, so it used
 * to hang over the app at its last rectangle until this ran.
 */
const CLOSE_GRACE_MS = 750;

/** How many live mounts each pane id has, so a deferred close can tell a remount
 *  from a real one. A COUNT, not a Set: two mounts can legitimately share an id
 *  (the `"b0"` fallback below, or a host that mounts the same panel twice), and
 *  with a Set the first teardown would clear the id while the second mount was
 *  still using it and the timer would then close a live webview.
 *
 *  ON `globalThis`, NOT IN THIS MODULE. The host loads a fresh copy of this
 *  module on every reload and every update, and the copy being replaced still
 *  has its close timers running: each one looked in ITS OWN, now empty, map,
 *  missed the pane the new copy had already mounted again, and closed that
 *  pane's live webview a moment after it came back. */
const mounted = /** @type {Map<string, number>} */ (
  (/** @type {any} */ (globalThis).__tediBrowserMounted ??= new Map())
);
/** @param {string} id */
export const isMounted = (id) => mounted.has(id);
const mountedInc = (id) => mounted.set(id, (mounted.get(id) ?? 0) + 1);
const mountedDec = (id) => {
  const n = (mounted.get(id) ?? 1) - 1;
  if (n > 0) mounted.set(id, n);
  else mounted.delete(id);
};

/**
 * Put one sentence where a pane would be, and nothing else.
 *
 * @param {HTMLElement} container
 * @param {string} text
 * @returns {() => void} cleanup
 */
function refuse(container, text) {
  const note = document.createElement("div");
  note.className = "tb-note";
  note.style.position = "static";
  note.textContent = text;
  container.appendChild(note);
  return () => note.remove();
}

/** The search engine's logo on a white tile, which every logo reads on in either theme. A
 *  custom engine has none, so it gets the plain search glyph. */
function engineMark(engine) {
  const src = ENGINE_LOGOS[engine];
  if (!src) return icon("search", 15);
  const img = document.createElement("img");
  img.src = src;
  img.alt = "";
  img.width = 18;
  img.height = 18;
  const tile = document.createElement("span");
  tile.className = "tb-start-logo";
  tile.append(img);
  return tile;
}

/**
 * What a pane with no page in it shows. Laid over the webview's stage, with the blank
 * page hidden under it: the page would be drawn on top otherwise.
 *
 * @param {(typed: string) => void} onGo
 */
function createStartView(onGo) {
  const el = document.createElement("div");
  el.className = "tb-start";
  el.style.backgroundImage = `url("${START_IMAGE}")`;
  el.hidden = true;
  const field = document.createElement("label");
  field.className = "tb-start-field";
  const input = document.createElement("input");
  input.className = "tb-url";
  input.spellcheck = false;
  input.onkeydown = (e) => {
    if (e.key === "Enter" && input.value.trim()) onGo(input.value);
  };
  const logo = document.createElement("span");
  logo.style.display = "contents";
  // Goes through the same setting the address bar searches with, so the two cannot disagree.
  const paintEngine = async () => {
    const stored = await ctx.settings.get("searchEngine").catch(() => null);
    const engine = typeof stored === "string" && stored ? stored : DEFAULT_ENGINE;
    const hint = engine === "custom" || !ENGINES[engine]
      ? "Search or enter address"
      : `Search ${ENGINES[engine].label} or enter address`;
    input.placeholder = hint;
    input.setAttribute("aria-label", hint);
    logo.replaceChildren(engineMark(engine));
  };
  void paintEngine();
  const offEngine = ctx.settings.onChange("searchEngine", () => void paintEngine());
  field.append(logo, input);
  const marks = document.createElement("div");
  marks.className = "tb-start-marks";
  el.append(field, marks);
  return {
    el,
    /** Read each time it comes up: every pane shares one list of bookmarks. */
    async show() {
      el.hidden = false;
      const all = await readBookmarks();
      marks.replaceChildren(
        ...[...all].reverse().slice(0, 8).map((mark) => {
          const tile = document.createElement("button");
          tile.type = "button";
          tile.className = "tb-start-mark";
          tile.dataset.tooltip = mark.url;
          const letter = document.createElement("b");
          if (mark.icon) {
            const favicon = document.createElement("img");
            favicon.src = mark.icon;
            favicon.alt = "";
            favicon.width = 18;
            favicon.height = 18;
            letter.append(favicon);
          } else {
            letter.textContent = (mark.title || mark.url).trim().charAt(0).toUpperCase();
          }
          const name = document.createElement("span");
          name.textContent = mark.title || mark.url;
          tile.append(letter, name);
          tile.onclick = () => onGo(mark.url);
          return tile;
        }),
      );
    },
    hide() {
      el.hidden = true;
      input.value = "";
    },
    dispose: offEngine,
  };
}

/**
 * Paint one browser pane into `container`.
 *
 * @param {HTMLElement} container
 * @param {{ surface: "tab" | "pane", reuseKey?: string } | undefined} paneCtx
 * @returns {() => void} cleanup
 */
export function renderPane(container, paneCtx) {
  ensureStyles();

  // THE REUSE KEY IS THE PANE ID. The host mints nothing: it hands back whatever
  // `openExtensionPane` was called with, persists it on the leaf, and passes it
  // here on every mount including the one after a restart. So it is both the
  // identity of the webview and the key its remembered url is stored under. A
  // pane with no key is one the host opened without going through `openPane`;
  // giving it a fixed id keeps it working rather than failing obscurely.
  const paneId = paneCtx?.reuseKey || "b0";

  // A FLOAT WINDOW MUST NOT RUN A SECOND COPY. The host keeps the main-window
  // mount alive when an extension panel is floated (its `isFloating` unmount is
  // the EDITOR's branch) and the float activates this extension again in its own
  // document. Two `holdWebviewOn` loops would then drive ONE webview with
  // rectangles measured in two different windows, and either teardown could
  // close it under the other. There is one webview per pane by construction, so
  // the honest answer is to say so rather than fight over it.
  if (document.getElementById("float-root")) {
    return refuse(
      container,
      "A browser pane cannot be floated." +
        "\n\nIts page is one webview owned by the pane, and a float window is a " +
        "second window that would have to own it too.",
    );
  }

  // WINDOWS ONLY in this version, and the host enforces it: everything a pane runs
  // on is a WebView2 API, and the WebKit side has not been built. Said here once,
  // rather than as a placement error retried for the life of the pane.
  if (!hasCdp()) {
    return refuse(
      container,
      "Browser panes need Windows in this version." +
        "\n\nThey are built on WebView2, and the macOS and Linux versions have not " +
        "been written yet.",
    );
  }

  const root = document.createElement("div");
  root.className = "tb-root";
  const stage = document.createElement("div");
  stage.className = "tb-stage";
  const note = document.createElement("div");
  note.className = "tb-note";
  const startView = createStartView((typed) => void awake.then(() => toolbar.goTo(typed)));
  stage.append(startView.el, note);
  const disposeStartTips = installTooltips(startView.el);
  /** The user's own zoom, which is NOT the canvas scale and must not be folded
   *  into it: the canvas scale is where the pane is drawn and changes every
   *  frame of a pan, while this is what the reader asked for and changes when
   *  they click. `syncMetrics` combines them. */
  let userZoom = 1;
  /** The page's fullscreen is the size of the window, at its own scale. */
  let fullscreen = false;
  const pushMetrics = () =>
    fullscreen
      ? syncMetrics(paneId, document.documentElement, metricsKey, 1)
      : syncMetrics(paneId, stage, metricsKey, userZoom);
  const toolbar = createToolbar(paneId, {
    onBookmarks: () => {
      if (!startView.el.hidden) void startView.show();
    },
    onZoom: (factor) => {
      userZoom = factor;
      // Clear the key so the next call re-sends: the pane's LAYOUT did not
      // move, so nothing else about this tick looks different and the metrics
      // sync would skip it.
      metricsKey.value = "";
      syncMetrics(paneId, stage, metricsKey, userZoom);
    },
  });
  root.append(toolbar.el, stage);
  container.appendChild(root);

  mountedInc(paneId);
  let disposed = false;
  let url = "";
  /** @type {ReturnType<typeof holdWebviewOn> | null} */
  let glue = null;
  const metricsKey = { value: "" };
  /** @type {(value?: void) => void} */
  let wokeUp = () => {};
  /** @type {Promise<void>} */
  const awake = new Promise((resolve) => {
    wokeUp = resolve;
  });

  /** What was last published, so an unchanged tick sends nothing: the host
   *  setter re-renders the tab strip and re-serialises the workspace. */
  let sentTitle;
  let sentIcon;

  /** A window a page opened may stay on a blank page it writes into itself. */
  let adopted = false;
  /** @param {boolean} on */
  const setBlank = (on) => {
    glue?.setCovered(on);
    if (on) void startView.show();
    else startView.hide();
  };

  const setNote = (text) => {
    note.textContent = text ?? "";
    note.style.display = text ? "flex" : "none";
  };

  const publish = (title, iconUrl) => {
    // The globe the pane opened with: an empty icon falls back to the host's own
    // generic extension mark.
    const icon = iconUrl || "lucide:Globe";
    if (title === sentTitle && icon === sentIcon) return;
    sentTitle = title;
    sentIcon = icon;
    try {
      ctx.tabs.setExtensionTabState({
        panelId: "browser",
        reuseKey: paneCtx?.reuseKey,
        state: null,
        ...(title !== undefined ? { title } : {}),
        // ALWAYS SENT, INCLUDING EMPTY. `undefined` means "unchanged" to the
        // host, so omitting it when a page has no favicon left the pane wearing
        // the PREVIOUS site's mark, and it survived a restart because the leaf
        // persists the icon.
        icon,
      });
    } catch {
      // No `tabs:open`, or the bridge is not wired yet. Forget what we recorded
      // so the next tick tries again rather than believing it published.
      sentTitle = undefined;
      sentIcon = undefined;
    }
  };

  /** Which directions have somewhere to go. A dead Back button that still looks
   *  alive is worse than a greyed one. Entry 0 of every pane is the blank page it
   *  was born on, which is not somewhere a person ever went. */
  async function refreshHistory() {
    try {
      const h = await cdp(paneId, "Page.getNavigationHistory");
      if (disposed || !h?.entries) return;
      const first = h.entries[0]?.url === "about:blank" ? 1 : 0;
      toolbar.setHistory(h.currentIndex > first, h.currentIndex < h.entries.length - 1);
    } catch {
      // The page is mid-navigation. The next history event answers.
    }
  }

  let name = "";
  let icon = "";

  /** The address, the title or the loading state moved. */
  function onState({ url: u, title: t, loading }) {
    toolbar.setLoading(loading);
    setBlank(!adopted && (!u || u === "about:blank"));
    if (u !== url) {
      url = u;
      // A navigation invalidates a running search: the matches were counted in a
      // document that is gone.
      toolbar.resetFind();
      if (isWebUrl(u)) void rememberUrl(paneId, u);
      const was = panes.get(paneId);
      if (was) was.url = u === "about:blank" ? "" : u;
      syncLiveReload();
    }
    const known = panes.get(paneId);
    if (known) {
      known.url = u === "about:blank" ? "" : u;
      known.title = t || "";
    }
    name = t;
    if (!name) {
      try {
        name = new URL(u).hostname;
      } catch {
        name = "";
      }
    }
    // A blank pane shows an empty field rather than `about:blank`, which is an
    // implementation detail and not an address anyone wants to read.
    toolbar.setUrl(u && u !== "about:blank" ? u : "", name);
    publish(name || "Browser", icon);
  }

  /** @param {any} ev One `PaneEvent` from the host. */
  function onEvent(ev) {
    // Before the `disposed` check: a download outlives the pane that started it
    // (a popup that turns into a file and is closed is the usual case), and its
    // row would otherwise sit at "running" for the rest of the session.
    if (ev.kind === "download") {
      onDownload(ev.download);
      if (!disposed && ev.started && stage.checkVisibility?.({ visibilityProperty: true })) {
        toolbar.showDownloads();
      }
      return;
    }
    if (disposed) return;
    switch (ev.kind) {
      case "state":
        return onState(ev);
      case "history":
        return void refreshHistory();
      case "icon":
        icon = ev.data;
        toolbar.setIcon(icon);
        return publish(name || "Browser", icon);
      case "newWindow":
        // The new pane becomes the window the page opened. An extension's own page
        // cannot be a remembered url, but adopting it does not need one; see `openPaneAt`.
        return void (ev.adopt || isWebUrl(ev.url)
          ? openPane(isWebUrl(ev.url) ? ev.url : "", ev.adopt)
          : openPaneAt(ev.url)
        ).catch(() => {});
      case "audio":
        return toolbar.setAudio(ev.playing, ev.muted);
      case "fullscreen":
        fullscreen = ev.on;
        glue?.setFullscreen(ev.on);
        metricsKey.value = "";
        return pushMetrics();
      case "closed":
        // Its webview is gone. The placement loop must not build it a new one, and the
        // note covers the last tab, which is the one case closing the pane refuses.
        glue?.stop();
        setNote("This window closed itself.");
        ctx.tabs.closeExtensionPane?.({ panelId: "browser", reuseKey: paneCtx?.reuseKey });
        return;
      case "key":
        return toolbar.runKey(ev.action);
      case "find":
        return toolbar.setFindResult(ev.matches, ev.active);
      case "log":
        return pushHostLog(paneId, ev.level, ev.text);
      case "gone":
        // The webview's browser process died. The next placement builds a new one
        // on the page this pane remembers.
        return glue?.reset();
    }
  }

  async function start() {
    setNote("Opening...");
    url = await rememberedUrl(paneId);
    if (disposed) return;
    adopted = adoptions.has(paneId);
    panes.set(paneId, {
      url,
      title: "",
      /** Whether the user could point at this page right now. */
      shown: () => laidOut(stage),
      isPrivate: () => Boolean(stage.closest("[data-pane-private]")),
      refreshMetrics: () => {
        metricsKey.value = "";
        pushMetrics();
      },
      onMention: (on) => toolbar.setMentioning(on),
      // What an agent awaits before driving a pane that has never been on screen.
      wake() {
        glue?.wake();
        return awake;
      },
    });

    glue = holdWebviewOn(
      paneId,
      stage,
      () => url,
      (err) => {
        if (!disposed) setNote(String(err));
      },
      () => {
        // First placement landed, so the webview exists. Arm the console buffer
        // and subscribe to what the page does.
        setNote(null);
        // Here rather than at mount, because turning the blocker on is what reads
        // or downloads the lists and builds the engine: a restored pane in a tab
        // nobody has opened has no webview, and must not cost any of that.
        void sendBlockerRules();
        wokeUp();
        toolbar.webviewReady();
        void installConsole(paneId).catch(() => {
          // The pane still works; `console` is the one action that cannot answer.
        });
        void ctx.invokeChannel("browser_watch", { paneId }, onEvent).catch((err) => {
          // Only an older host lacks the command, and the pane would be a page with
          // a toolbar that never updates. Say so instead.
          if (!disposed) setNote(`This version of the browser needs a newer TEDI.\n\n${err}`);
        });
      },
      () => {
        if (disposed) return;
        pushMetrics();
        if (stage.checkVisibility?.({ visibilityProperty: true })) catchUp(paneId);
      },
    );

    // A canvas ZOOM changes the on-screen scale without changing the layout box,
    // so no observer fires for it and the placement loop's own key never
    // notices. This is the only way to see it.
    if (!adopted && !isWebUrl(url)) setBlank(true);
  }

  void start();

  return () => {
    disposed = true;
    const placing = glue?.stop();
    panes.delete(paneId);
    syncLiveReload();
    // Deferred, and abandoned if the pane has mounted again by then: see
    // `CLOSE_GRACE_MS`. The remembered url is deliberately NOT forgotten here
    // for the same reason - a view switch would erase the page the user is
    // looking at. It is a short string per pane id, which is a cheaper leak
    // than a lost session.
    mountedDec(paneId);
    // After the placement in flight, which could otherwise show it again, and not at
    // all if a remount has taken the pane over.
    void Promise.resolve(placing)
      .catch(() => {})
      .then(() =>
        mounted.has(paneId)
          ? undefined
          : ctx.invoke("browser_action", { paneId, action: "hide" }),
      )
      .catch(() => {});
    setTimeout(() => {
      if (mounted.has(paneId)) return;
      // AFTER the placement still in flight, never beside it. That placement may
      // be the one CREATING the webview, and `add_child` blocks on the main
      // thread: a close that overtakes it finds nothing to close, the create
      // then lands, and the pane leaves a full-size native surface behind that
      // nothing will ever place, hide or close again.
      void Promise.resolve(placing)
        .catch(() => {})
        .then(() => ctx.invoke("browser_close", { paneId }))
        .catch(() => {});
    }, CLOSE_GRACE_MS);
    disposeStartTips();
    startView.dispose();
    toolbar.dispose();
    root.remove();
  };
}
