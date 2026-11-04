// The pane's own browser chrome, and why the page has none of its own.
//
// THE PANE DRAWS THE CHROME, ALWAYS. A child webview is a PAGE, not a browser
// window: it has no tab strip, no omnibox and no menu, because those belong to
// a browser application and this is a surface the app embeds. So every control
// around the page is TEDI's, and the page is nothing but the page.
//
// That is now a property of the engine rather than a trade. The previous design
// reached the same place by launching Chromium with `--app=` specifically to
// suppress the chrome it would otherwise draw, and paid for it: no extensions
// button, no profile menu, and an omnibox that could not be fixed at all, since
// an adopted `WS_CHILD` can never satisfy the `GetActiveWindow() == hwnd()`
// check Chromium asks before it will draw a caret. None of that applies to a
// webview, and none of it had to be worked around.
//
// WHY IT IS A SIBLING OF THE STAGE, NOT AN OVERLAY ON IT. The stage is where the
// webview lands, and a native child surface composites ABOVE everything the app
// paints - a toolbar drawn over it would simply be invisible. Beside the stage,
// the page never reaches it, and there is no z-order to fight. The one thing
// here that DOES sit over the stage is the overflow menu, and it carries
// `role="menu"` so the placement loop cuts a hole for it exactly as it does for
// the app's own menus. Nothing else may overlap the page.
//
// THE KEYBOARD WORKS WHILE THE PAGE HAS FOCUS. WebView2 shows the host every chord
// before the page sees it, so the host claims the browser's own (Ctrl+L, Ctrl+F,
// Ctrl+R, F5, Alt+arrows, the zoom chords, F12) and hands them here as `runKey`.
// Editing chords stay the page's. TEDI's own shortcuts do not reach the app from
// inside a page yet: the host would have to know that table before answering.
//
// THE ICONS ARE THE APP'S OWN, COPIED AS NODE DATA. TEDI draws with lucide, and
// this toolbar has to look like it belongs to the same program, so the glyphs
// below are verbatim node data from the `lucide-react` version the app is built
// against, with lucide's own default attributes. Inlined rather than fetched
// through `ctx.ui.icon()` for a reason documented in `tedi.d.ts`: that helper
// mounts a React root PER CALL and the host only unmounts them when the
// extension deactivates, so a toolbar's worth of icons would leak a root each
// every time a pane is opened. It also answers with an EMPTY span until its lazy
// chunk lands, which is a blank toolbar on first paint.

import { ctx, openPane, overlaysChanged } from "./runtime.js";
import { createDownloadsPanel } from "./downloads.js";
import { canMention, mentionPage } from "./mention.js";
import { installTooltips } from "./tooltip.js";
import {
  addHide,
  clearHides,
  createExtensionsPanel,
  hiddenCount,
  hideNowScript,
  isPaused,
  pickElement,
  storeIdOf,
  togglePaused,
} from "./extensions-ui.js";
import { cdp, evaluate, hasCdp } from "./cdp.js";
import { resolveAddress, DEFAULT_ENGINE } from "./search.js";

/** lucide's own SVG attributes, verbatim from `defaultAttributes.mjs`. */
const SVG_ATTRS = {
  xmlns: "http://www.w3.org/2000/svg",
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  "stroke-width": "2",
  "stroke-linecap": "round",
  "stroke-linejoin": "round",
};

/**
 * Node data copied from `lucide-react@1.24.0`, in lucide's own child order.
 *
 * A GLYPH IS NOT ALWAYS PATHS. `search` and the overflow dots are circles and
 * `lock` is a rect, so each entry is a list of `[tag, ...attrs]` rather than a
 * list of `d` strings. Same icons the app uses for the same meanings.
 */
const ICONS = {
  "arrow-left": [
    ["path", "m12 19-7-7 7-7"],
    ["path", "M19 12H5"],
  ],
  "arrow-right": [
    ["path", "M5 12h14"],
    ["path", "m12 5 7 7-7 7"],
  ],
  "refresh-cw": [
    ["path", "M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"],
    ["path", "M21 3v5h-5"],
    ["path", "M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"],
    ["path", "M8 16H3v5"],
  ],
  x: [
    ["path", "M18 6 6 18"],
    ["path", "m6 6 12 12"],
  ],
  search: [
    ["circle", 11, 11, 8],
    ["path", "m21 21-4.3-4.3"],
  ],
  "ellipsis-vertical": [
    ["circle", 12, 12, 1],
    ["circle", 12, 5, 1],
    ["circle", 12, 19, 1],
  ],
  lock: [
    ["rect", 3, 11, 18, 11, 2],
    ["path", "M7 11V7a5 5 0 0 1 10 0v4"],
  ],
  "triangle-alert": [
    ["path", "m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"],
    ["path", "M12 9v4"],
    ["path", "M12 17h.01"],
  ],
  bookmark: [
    [
      "path",
      "M17 3a2 2 0 0 1 2 2v15a1 1 0 0 1-1.496.868l-4.512-2.578a2 2 0 0 0-1.984 0l-4.512 2.578A1 1 0 0 1 5 20V5a2 2 0 0 1 2-2z",
    ],
  ],
  "chevron-up": [["path", "m18 15-6-6-6 6"]],
  "chevron-down": [["path", "m6 9 6 6 6-6"]],
  plus: [
    ["path", "M5 12h14"],
    ["path", "M12 5v14"],
  ],
  minus: [["path", "M5 12h14"]],
  copy: [
    ["rect", 8, 8, 14, 14, 2],
    ["path", "M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"],
  ],
  star: [
    [
      "path",
      "M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z",
    ],
  ],
  pin: [
    ["path", "M12 17v5"],
    [
      "path",
      "M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z",
    ],
  ],
  "pin-off": [
    ["path", "M12 17v5"],
    ["path", "M15 9.34V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H7.89"],
    ["path", "m2 2 20 20"],
    ["path", "M9 9v1.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h11"],
  ],
  "volume-2": [
    [
      "path",
      "M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z",
    ],
    ["path", "M16 9a5 5 0 0 1 0 6"],
    ["path", "M19.364 18.364a9 9 0 0 0 0-12.728"],
  ],
  "volume-x": [
    [
      "path",
      "M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z",
    ],
    ["path", "M22 9l-6 6"],
    ["path", "M16 9l6 6"],
  ],
  printer: [
    ["path", "M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"],
    ["path", "M6 9V3a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v6"],
    ["path", "M7 14h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z"],
  ],
  download: [
    ["path", "M12 15V3"],
    ["path", "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"],
    ["path", "m7 10 5 5 5-5"],
  ],
  save: [
    [
      "path",
      "M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z",
    ],
    ["path", "M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7"],
    ["path", "M7 3v4a1 1 0 0 0 1 1h7"],
  ],
  pause: [
    ["rect", 14, 3, 5, 18, 1],
    ["rect", 5, 3, 5, 18, 1],
  ],
  play: [["path", "M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z"]],
  "folder-open": [
    [
      "path",
      "m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2",
    ],
  ],
  "at-sign": [
    ["circle", 12, 12, 4],
    ["path", "M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8"],
  ],
  puzzle: [
    [
      "path",
      "M15.39 4.39a1 1 0 0 0 1.68-.474 2.5 2.5 0 1 1 3.014 3.015 1 1 0 0 0-.474 1.68l1.683 1.682a2.414 2.414 0 0 1 0 3.414L19.61 15.39a1 1 0 0 1-1.68-.474 2.5 2.5 0 1 0-3.014 3.015 1 1 0 0 1 .474 1.68l-1.683 1.682a2.414 2.414 0 0 1-3.414 0L8.61 19.61a1 1 0 0 0-1.68.474 2.5 2.5 0 1 1-3.014-3.015 1 1 0 0 0 .474-1.68l-1.683-1.682a2.414 2.414 0 0 1 0-3.414L4.39 8.61a1 1 0 0 1 1.68.474 2.5 2.5 0 1 0 3.014-3.015 1 1 0 0 1-.474-1.68l1.683-1.682a2.414 2.414 0 0 1 3.414 0z",
    ],
  ],
  "shield-check": [
    [
      "path",
      "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z",
    ],
    ["path", "m9 12 2 2 4-4"],
  ],
  "shield-off": [
    ["path", "m2 2 20 20"],
    ["path", "M5 5a1 1 0 0 0-1 1v7c0 5 3.5 7.5 7.67 8.94a1 1 0 0 0 .67.01c2.35-.82 4.48-1.97 5.9-3.71"],
    [
      "path",
      "M9.309 3.652A12.252 12.252 0 0 0 11.24 2.28a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1v7a9.784 9.784 0 0 1-.08 1.264",
    ],
  ],
  settings: [
    [
      "path",
      "M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915",
    ],
    ["circle", 12, 12, 3],
  ],
  eraser: [
    [
      "path",
      "M21 21H8a2 2 0 0 1-1.42-.587l-3.994-3.999a2 2 0 0 1 0-2.828l10-10a2 2 0 0 1 2.829 0l5.999 6a2 2 0 0 1 0 2.828L12.834 21",
    ],
    ["path", "m5.082 11.09 8.828 8.828"],
  ],
  "mouse-pointer-click": [
    ["path", "M14 4.1 12 6"],
    ["path", "m5.1 8-2.9-.8"],
    ["path", "m6 12-1.9 2"],
    ["path", "M7.2 2.2 8 5.1"],
    [
      "path",
      "M9.037 9.69a.498.498 0 0 1 .653-.653l11 4.5a.5.5 0 0 1-.074.949l-4.349 1.041a1 1 0 0 0-.74.739l-1.04 4.35a.5.5 0 0 1-.95.074z",
    ],
  ],
  "code-xml": [
    ["path", "m18 16 4-4-4-4"],
    ["path", "m6 8-4 4 4 4"],
    ["path", "m14.5 4-5 16"],
  ],
  "square-plus": [
    ["rect", 3, 3, 18, 18, 2],
    ["path", "M8 12h8"],
    ["path", "M12 8v8"],
  ],
};

const SVG_NS = "http://www.w3.org/2000/svg";

/** Build one lucide glyph as a real SVG element. */
export function icon(name, size = 14) {
  const svg = document.createElementNS(SVG_NS, "svg");
  for (const [k, v] of Object.entries(SVG_ATTRS)) svg.setAttribute(k, v);
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("aria-hidden", "true");
  for (const [tag, ...attrs] of ICONS[name]) {
    const el = document.createElementNS(SVG_NS, tag);
    if (tag === "path") {
      el.setAttribute("d", attrs[0]);
    } else if (tag === "circle") {
      const [cx, cy, r] = attrs;
      el.setAttribute("cx", String(cx));
      el.setAttribute("cy", String(cy));
      el.setAttribute("r", String(r));
    } else if (tag === "rect") {
      const [x, y, w, h, rx] = attrs;
      el.setAttribute("x", String(x));
      el.setAttribute("y", String(y));
      el.setAttribute("width", String(w));
      el.setAttribute("height", String(h));
      if (rx !== undefined) {
        el.setAttribute("rx", String(rx));
        el.setAttribute("ry", String(rx));
      }
    }
    svg.appendChild(el);
  }
  return svg;
}

/**
 * The zoom ladder, which is Chrome's own minus the extremes.
 *
 * A LADDER RATHER THAN A MULTIPLIER, because repeated multiplication lands on
 * 1.0000000000000002 and prints as 100% while comparing false against 1, so the
 * reset control would never look active. Stepping an index cannot drift.
 */
const ZOOM_STEPS = [0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
const ZOOM_DEFAULT = ZOOM_STEPS.indexOf(1);

/**
 * Bookmarks: a star in the address field and a list on the toolbar, no folders, no sync.
 * They live in `ctx.storage`, which is per EXTENSION rather than per pane, so a page
 * starred in one pane is there in the next one and survives a restart.
 */
const BOOKMARKS_KEY = "bookmarks";
/** A favicon comes with its bookmark only if it is small: the whole list is read at once. */
const MARK_ICON_MAX = 8192;
/** One redraw per open pane. */
const markListeners = new Set();

/** Everything starred, oldest first, and never a throw: a list that will not open
 *  because storage hiccuped is worse than an empty one. */
export async function readBookmarks() {
  try {
    const all = await ctx.storage.get(BOOKMARKS_KEY);
    return Array.isArray(all) ? all.filter((b) => b && typeof b.url === "string") : [];
  } catch {
    return [];
  }
}

/** A failed write says nothing: a toast for it would be louder than the feature. */
async function saveBookmarks(next) {
  await ctx.storage.set(BOOKMARKS_KEY, next).catch(() => {});
  for (const repaint of markListeners) repaint();
}

/** Make a toolbar button. Out of the tab order on purpose: the page is what a
 *  user tabs into, not the chrome around it. */
function button(glyph, title, onClick, { size = 14 } = {}) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "tb-btn";
  b.dataset.tooltip = title;
  b.setAttribute("aria-label", title);
  b.tabIndex = -1;
  b.appendChild(icon(glyph, size));
  b.onclick = onClick;
  return b;
}

/** Swap a button's glyph in place, so one button can be reload AND stop without
 *  two elements fighting over the same slot. */
function setGlyph(btn, glyph, title) {
  btn.replaceChildren(icon(glyph));
  btn.dataset.tooltip = title;
  btn.setAttribute("aria-label", title);
}

/**
 * Find text on the page, and say how many times it is there.
 *
 * `window.find` IS THE SEARCH, and it is the only one worth having: it is the
 * engine's own find, so it matches across element boundaries, scrolls the hit
 * into view and paints the browser's native selection highlight. Every
 * alternative (walking text nodes, wrapping matches in `<mark>`) rewrites the
 * page under the user to draw a highlight the engine already has, and breaks on
 * shadow DOM. Repeated calls advance to the next hit, which is what Enter does
 * in every browser's find bar.
 *
 * The COUNT it cannot give, so it is counted separately over the rendered text
 * with whitespace flattened, which is the same normalisation `window.find` does
 * across element boundaries. A phrase broken by markup therefore counts the
 * same way it matches.
 */
async function findOnPage(paneId, query, backwards) {
  const expr = `(() => {
    const q = ${JSON.stringify(query)};
    const found = window.find(q, false, ${backwards ? "true" : "false"}, true, false, false, false);
    const hay = (document.body ? document.body.innerText : "").replace(/\\s+/g, " ").toLowerCase();
    const needle = q.replace(/\\s+/g, " ").toLowerCase();
    let total = 0;
    if (needle) {
      for (let i = hay.indexOf(needle); i !== -1; i = hay.indexOf(needle, i + needle.length)) total++;
    }
    return JSON.stringify({ found, total });
  })()`;
  try {
    const raw = await evaluate(paneId, expr);
    const out = JSON.parse(raw || "{}");
    return { found: out.found === true, total: Number(out.total) || 0 };
  } catch {
    return { found: false, total: 0 };
  }
}

/**
 * Build the pane's chrome: the toolbar, its overflow menu and the find bar.
 *
 * Takes a pane id and what to do when the zoom changes. It used to take a
 * function returning the live CDP target, because a pane held a Chrome WINDOW
 * with its own tab strip and had to re-bind whenever the user switched tabs
 * inside it. A pane is one page now, so the id is fixed for the pane's whole
 * life.
 *
 * @param {string} paneId
 * @param {{ onZoom?: (factor: number) => void, onBookmarks?: () => void }} [opts]
 */
export function createToolbar(paneId, opts = {}) {
  const root = document.createElement("div");
  root.className = "tb-chrome";
  const disposeTooltips = installTooltips(root);
  const el = document.createElement("div");
  el.className = "tb-bar";
  root.appendChild(el);

  const driveable = hasCdp();

  // The chosen search engine, cached rather than read per keystroke: `settings`
  // is async and Enter must not wait on a round trip to decide where to go. Read
  // once on build and kept current by the change subscription, so switching the
  // engine on the Settings card lands on every open pane without reopening it.
  let engine = DEFAULT_ENGINE;
  let customTemplate = "";
  const readEngine = () => {
    void ctx.settings
      .get("searchEngine")
      .then((v) => {
        if (typeof v === "string" && v) engine = v;
      })
      .catch(() => {});
    void ctx.settings
      .get("searchUrlTemplate")
      .then((v) => {
        customTemplate = typeof v === "string" ? v : "";
      })
      .catch(() => {});
  };
  readEngine();
  // Per KEY, because that is the shape `onChange` takes. Both are read together
  // on either change: the pair only means anything as a pair, and re-reading a
  // string the user just typed costs nothing.
  const offSettings = [
    ctx.settings.onChange("searchEngine", readEngine),
    ctx.settings.onChange("searchUrlTemplate", readEngine),
  ];

  const call = (method, params) => cdp(paneId, method, params).catch(() => null);

  // --- navigation --------------------------------------------------------
  //
  // `Page.navigateToHistoryEntry` rather than `Page.navigate`, because the
  // latter pushes a NEW entry instead of moving within the list, which is what
  // makes Back mean Back.

  /** @type {{ back: boolean, forward: boolean }} */
  const canGo = { back: false, forward: false };

  async function step(delta) {
    const h = await call("Page.getNavigationHistory");
    const entry = h?.entries?.[h.currentIndex + delta];
    // Entry 0 of every pane is the blank page it was born on.
    if (!entry || entry.url === "about:blank") return;
    await call("Page.navigateToHistoryEntry", { entryId: entry.id });
  }

  const backBtn = button("arrow-left", "Back", () => void step(-1));
  const fwdBtn = button("arrow-right", "Forward", () => void step(1));
  // ONE BUTTON, TWO JOBS, which is what every browser does with this slot: while
  // a page is loading the useful action is to stop it, and a separate stop
  // button would be dead weight for the 99% of the time nothing is loading.
  let loading = false;
  const reloadBtn = button("refresh-cw", "Reload", () => {
    if (loading) void call("Page.stopLoading");
    else void call("Page.reload");
  });
  el.append(backBtn, fwdBtn, reloadBtn);

  const paintHistory = () => {
    backBtn.disabled = !canGo.back;
    fwdBtn.disabled = !canGo.forward;
  };
  paintHistory();

  // --- the address field -------------------------------------------------

  const field = document.createElement("div");
  field.className = "tb-field";
  const lock = document.createElement("span");
  lock.className = "tb-lock";
  field.appendChild(lock);

  const url = document.createElement("input");
  url.className = "tb-url";
  url.spellcheck = false;
  url.placeholder = "Search or enter address";
  url.setAttribute("aria-label", "Address");
  field.appendChild(url);
  const starBtn = button("star", "Bookmark this page", () => void toggleBookmark(), { size: 13 });
  starBtn.classList.add("tb-star");
  starBtn.hidden = true;
  field.appendChild(starBtn);
  el.appendChild(field);

  /**
   * The padlock, and it is a real statement rather than decoration.
   *
   * `https` is the quiet case and gets a muted lock. Plain `http` is the one
   * worth saying out loud, because a page served over it can be rewritten in
   * flight by anything between here and the server, and the address bar is the
   * only place a user can find that out. A blank pane says nothing at all.
   */
  const setSecurity = (value) => {
    lock.replaceChildren();
    lock.className = "tb-lock";
    delete lock.dataset.tooltip;
    lock.removeAttribute("aria-label");
    if (!value) return;
    let scheme = "";
    try {
      scheme = new URL(value).protocol;
    } catch {
      return;
    }
    if (scheme === "https:") {
      lock.classList.add("tb-secure");
      lock.dataset.tooltip = "This page was served over an encrypted connection";
      lock.setAttribute("aria-label", lock.dataset.tooltip);
      lock.appendChild(icon("lock", 11));
    } else if (scheme === "http:") {
      lock.classList.add("tb-insecure");
      lock.dataset.tooltip = "Not secure: this page was served over plain HTTP";
      lock.setAttribute("aria-label", lock.dataset.tooltip);
      lock.appendChild(icon("triangle-alert", 11));
    }
  };

  let current = "";
  let currentTitle = "";
  let currentIcon = "";
  /** Give the page the keyboard back, which is where it was before the bar. */
  const focusPage = () => void ctx.invoke("browser_focus", { paneId }).catch(() => {});
  url.onkeydown = (e) => {
    if (e.key === "Escape") {
      // Put back what the page is actually showing. A half-typed address that
      // survives a cancel is one the next Enter navigates to by accident.
      url.value = current;
      url.blur();
      focusPage();
      return;
    }
    if (e.key !== "Enter") return;
    e.preventDefault();
    goTo(url.value);
  };
  /** @param {string} typed An address or a search. */
  const goTo = (typed) => {
    const target = resolveAddress(typed, engine, customTemplate);
    if (!target) return;
    // Routed through the host rather than `Page.navigate` so the refusals the
    // host enforces - the app's own origin above all - apply to a typed address
    // exactly as they do to one the agent asks for.
    void ctx.invoke("browser_navigate", { paneId, url: target }).catch(() => {});
    url.blur();
    focusPage();
  };
  // Select-all on focus, as every browser's omnibox does: the common reason to
  // click an address bar is to replace the address, not to edit one character
  // of it.
  url.onfocus = () => url.select();

  // --- find, and the overflow menu ---------------------------------------

  // The store page's own "Add to Chrome" cannot work here, so the bar offers this.
  const storeBtn = document.createElement("button");
  storeBtn.type = "button";
  storeBtn.className = "tb-store";
  storeBtn.textContent = "Add to TEDI";
  storeBtn.hidden = true;
  storeBtn.onclick = () => {
    const id = storeIdOf(current);
    if (!id) return;
    toggleExtensions(true);
    void extensions.prepare(id);
  };
  el.appendChild(storeBtn);

  const extBtn = button("puzzle", "Extensions", (e) => {
    e.stopPropagation();
    toggleExtensions();
  });
  const findBtn = button("search", "Find on page", () => toggleFind());
  const mentionBtn = button("at-sign", "Show part of this page to the AI", () => {
    void mentionPage(paneId);
  });
  // Only there while the page has something to silence, as on a browser's tab.
  let muted = false;
  const audioBtn = button("volume-2", "Mute this page", () => {
    void ctx.invoke("browser_action", { paneId, action: muted ? "unmute" : "mute" }).catch(() => {});
  });
  audioBtn.hidden = true;
  // Only there once something has been downloaded, and in the accent while one runs.
  const downloadBtn = button("download", "Downloads", (e) => {
    e.stopPropagation();
    toggleDownloads();
  });
  downloadBtn.hidden = true;
  const bookmarksBtn = button("bookmark", "Bookmarks", (e) => {
    e.stopPropagation();
    toggleBookmarks();
  });
  /** Pinned extensions, filled by the extensions panel: left of the divider, with
   *  everything else on the right. */
  const pins = document.createElement("div");
  pins.className = "tb-pins";
  const menuBtn = button("ellipsis-vertical", "More", (e) => {
    e.stopPropagation();
    toggleMenu();
  });
  // Both need a DevTools Protocol to do anything, and only Windows has one.
  // Hidden rather than disabled: a control that can never work on this machine
  // is not a state of the control, it is not part of this build.
  if (driveable) {
    el.append(pins, extBtn, audioBtn);
    if (canMention()) el.append(mentionBtn);
    el.append(findBtn, bookmarksBtn, downloadBtn);
  }
  el.appendChild(menuBtn);

  /**
   * The overflow menu, which SITS OVER THE PAGE and is the only thing here that
   * does.
   *
   * `role="menu"` is not decoration: the placement loop cuts holes for
   * everything matching its overlay selector, which is how the app's own menus
   * stay visible and clickable above a native webview. Without the role this
   * would open behind the page. Off Windows there are no window regions, so the
   * loop hides the page instead, which is the same trade every other overlay in
   * the app makes there.
   */
  const menu = document.createElement("div");
  menu.className = "tb-menu";
  menu.setAttribute("role", "menu");
  menu.hidden = true;
  root.appendChild(menu);

  const extPanel = document.createElement("div");
  extPanel.className = "tb-menu tb-ext";
  extPanel.setAttribute("role", "menu");
  extPanel.hidden = true;
  root.appendChild(extPanel);
  const downloadPanel = document.createElement("div");
  downloadPanel.className = "tb-menu tb-ext";
  downloadPanel.setAttribute("role", "menu");
  downloadPanel.hidden = true;
  root.appendChild(downloadPanel);
  const downloadsUi = createDownloadsPanel({
    button,
    panel: downloadPanel,
    onChange: ({ any, running }) => {
      downloadBtn.hidden = !any;
      downloadBtn.classList.toggle("tb-active", running);
    },
  });
  const bookmarkPanel = document.createElement("div");
  bookmarkPanel.className = "tb-menu tb-ext";
  bookmarkPanel.setAttribute("role", "menu");
  bookmarkPanel.hidden = true;
  root.appendChild(bookmarkPanel);
  const closeBookmarks = () => {
    bookmarkPanel.hidden = true;
    bookmarksBtn.classList.remove("tb-on");
    overlaysChanged();
  };
  /** @param {boolean} [next] */
  function toggleBookmarks(next) {
    const show = next ?? bookmarkPanel.hidden;
    if (!show) return closeBookmarks();
    closeMenu();
    closeExtensions();
    closeDownloads();
    bookmarkPanel.hidden = false;
    void paintBookmarks();
    bookmarksBtn.classList.add("tb-on");
    overlaysChanged();
  }
  const closeDownloads = () => {
    downloadPanel.hidden = true;
    downloadBtn.classList.remove("tb-on");
    overlaysChanged();
  };
  /** @param {boolean} [next] */
  function toggleDownloads(next) {
    const show = next ?? downloadPanel.hidden;
    if (!show) return closeDownloads();
    closeMenu();
    closeExtensions();
    closeBookmarks();
    downloadPanel.hidden = false;
    downloadsUi.paint();
    downloadBtn.classList.add("tb-on");
    overlaysChanged();
  }
  const closeExtensions = () => {
    extPanel.hidden = true;
    extBtn.classList.remove("tb-on");
    overlaysChanged();
  };
  const extensions = createExtensionsPanel(paneId, {
    icon,
    button,
    panel: extPanel,
    pins,
    anchorEl: () => extBtn,
    onClose: closeExtensions,
  });
  /** @param {boolean} [next] */
  function toggleExtensions(next) {
    const show = next ?? extPanel.hidden;
    if (!show) return closeExtensions();
    closeMenu();
    closeDownloads();
    closeBookmarks();
    extensions.reset();
    void extensions.paint();
    extPanel.hidden = false;
    extBtn.classList.add("tb-on");
    overlaysChanged();
  }

  let zoomIndex = ZOOM_DEFAULT;
  const zoomLabel = document.createElement("button");
  zoomLabel.type = "button";
  zoomLabel.className = "tb-zoom-value";
  zoomLabel.dataset.tooltip = "Reset zoom to 100%";
  zoomLabel.setAttribute("aria-description", zoomLabel.dataset.tooltip);

  const applyZoom = (next) => {
    const clamped = Math.min(ZOOM_STEPS.length - 1, Math.max(0, next));
    if (clamped === zoomIndex) return;
    zoomIndex = clamped;
    paintZoom();
    opts.onZoom?.(ZOOM_STEPS[zoomIndex]);
  };
  const paintZoom = () => {
    zoomLabel.textContent = `${Math.round(ZOOM_STEPS[zoomIndex] * 100)}%`;
    // Never disabled at 100%, even though the reset is then a no-op: this
    // element is also where the zoom is READ, and a greyed-out number reads as
    // a control that is off rather than as the value it is showing.
    zoomLabel.classList.toggle("tb-zoom-off", zoomIndex === ZOOM_DEFAULT);
  };
  zoomLabel.onclick = () => applyZoom(ZOOM_DEFAULT);
  paintZoom();

  const zoomRow = document.createElement("div");
  zoomRow.className = "tb-menu-row tb-zoom";
  const zoomText = document.createElement("span");
  zoomText.className = "tb-menu-label";
  zoomText.textContent = "Zoom";
  zoomRow.append(
    zoomText,
    button("minus", "Zoom out", () => applyZoom(zoomIndex - 1), { size: 13 }),
    zoomLabel,
    button("plus", "Zoom in", () => applyZoom(zoomIndex + 1), { size: 13 }),
  );

  /** One clickable line in the menu. */
  const menuItem = (glyph, label, run) => {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "tb-menu-item";
    item.setAttribute("role", "menuitem");
    item.tabIndex = -1;
    item.append(icon(glyph, 13), document.createTextNode(label));
    item.onclick = () => {
      closeMenu();
      run();
    };
    return item;
  };

  async function toggleBookmark() {
    if (!current) return;
    const all = await readBookmarks();
    await saveBookmarks(
      all.some((b) => b.url === current)
        ? all.filter((b) => b.url !== current)
        : [
            ...all,
            {
              url: current,
              title: currentTitle || current,
              ...(currentIcon && currentIcon.length <= MARK_ICON_MAX ? { icon: currentIcon } : {}),
            },
          ],
    );
  }

  /** @param {{ url: string, title?: string, icon?: string }} mark */
  function bookmarkRow(mark) {
    const label = mark.title || mark.url;
    const row = document.createElement("div");
    row.className = "tb-ext-row";
    const go = document.createElement("button");
    go.type = "button";
    go.className = "tb-ext-open";
    go.setAttribute("role", "menuitem");
    go.dataset.tooltip = mark.url;
    go.setAttribute("aria-description", mark.url);
    let glyph;
    if (mark.icon) {
      glyph = document.createElement("img");
      glyph.src = mark.icon;
      glyph.alt = "";
      glyph.width = 16;
      glyph.height = 16;
    } else {
      glyph = document.createElement("b");
      glyph.className = "tb-mark-letter";
      glyph.textContent = label.trim().charAt(0).toUpperCase();
    }
    const name = document.createElement("span");
    name.textContent = label;
    go.append(glyph, name);
    go.onclick = () => {
      closeBookmarks();
      // Through the host, so a starred url meets the same refusals a typed one does.
      void ctx.invoke("browser_navigate", { paneId, url: mark.url }).catch(() => {});
    };
    const drop = button(
      "x",
      `Remove ${label}`,
      async () => saveBookmarks((await readBookmarks()).filter((b) => b.url !== mark.url)),
      { size: 12 },
    );
    row.append(go, drop);
    return row;
  }

  /** Read each time rather than kept: every pane shares one list. */
  async function paintBookmarks() {
    const all = await readBookmarks();
    const starred = all.some((b) => b.url === current);
    starBtn.classList.toggle("tb-on", starred);
    starBtn.dataset.tooltip = starred ? "Remove bookmark" : "Bookmark this page";
    starBtn.setAttribute("aria-label", starBtn.dataset.tooltip);
    if (bookmarkPanel.hidden) return;
    if (all.length) {
      bookmarkPanel.replaceChildren(...[...all].reverse().map(bookmarkRow));
    } else {
      const empty = document.createElement("div");
      empty.className = "tb-ext-empty";
      empty.textContent = "No bookmarks yet. Star a page to keep it here.";
      bookmarkPanel.replaceChildren(empty);
    }
  }
  const onBookmarks = () => {
    void paintBookmarks();
    opts.onBookmarks?.();
  };
  markListeners.add(onBookmarks);

  const copyItem = menuItem("copy", "Copy address", () => {
    // The host webview's own clipboard, which is a WRITE and needs no bridge:
    // reads are the branch that cannot work on Linux, and this is not one.
    if (current) void navigator.clipboard?.writeText(current).catch(() => {});
  });
  const newPaneItem = menuItem("square-plus", "New browser pane", () => void openPane());
  const pageAction = (action) => () =>
    void ctx.invoke("browser_action", { paneId, action }).catch(() => {});
  const printItem = menuItem("printer", "Print", pageAction("print"));
  const saveItem = menuItem("save", "Save page as", pageAction("saveAs"));
  const downloadsItem = menuItem("download", "Downloads", () => toggleDownloads(true));
  const devtoolsItem = menuItem("code-xml", "Developer tools", () => {
    void ctx.invoke("browser_devtools", { paneId }).catch(() => {});
  });

  // --- what the blocker does on this site ---------------------------------

  const hostOf = () => {
    try {
      return new URL(current).hostname;
    } catch {
      return "";
    }
  };
  const blockedRow = document.createElement("div");
  blockedRow.className = "tb-menu-row";
  const blockedText = document.createElement("span");
  blockedText.className = "tb-menu-label";
  blockedRow.appendChild(blockedText);
  const pauseItem = menuItem("shield-off", "Pause blocking here", async () => {
    await togglePaused(hostOf());
    void call("Page.reload");
  });
  const pickItem = menuItem("mouse-pointer-click", "Hide something on this page", async () => {
    const host = hostOf();
    focusPage();
    const selector = await pickElement(paneId).catch(() => null);
    if (!selector) return;
    await addHide(host, selector);
    await evaluate(paneId, hideNowScript(selector)).catch(() => {});
  });
  const clearItem = menuItem("eraser", "Show what I hid here", async () => {
    await clearHides(hostOf());
    void call("Page.reload");
  });

  /** Read on open: a count that moved while the menu was shut is not worth an event. */
  async function paintBlocker() {
    const host = hostOf();
    const web = /^https?:/.test(current);
    const [count, paused, hidden] = await Promise.all([
      ctx.invoke("browser_blocked_count", { paneId }).catch(() => 0),
      web ? isPaused(host) : false,
      web ? hiddenCount(host) : 0,
    ]);
    blockedText.textContent = paused ? "Blocking paused on this site" : `Blocked on this page: ${count}`;
    pauseItem.replaceChildren(
      icon(paused ? "shield-check" : "shield-off", 13),
      document.createTextNode(paused ? "Resume blocking here" : "Pause blocking here"),
    );
    pauseItem.disabled = !web;
    pickItem.disabled = !web;
    clearItem.hidden = hidden === 0;
  }

  menu.append(
    zoomRow,
    document.createElement("hr"),
    copyItem,
    newPaneItem,
    document.createElement("hr"),
    printItem,
    saveItem,
    downloadsItem,
    devtoolsItem,
    document.createElement("hr"),
    blockedRow,
    pauseItem,
    pickItem,
    clearItem,
  );

  const closeMenu = () => {
    menu.hidden = true;
    menuBtn.classList.remove("tb-on");
    overlaysChanged();
  };
  const onDocClick = (e) => {
    if (menu.hidden) return;
    // THE BUTTON COUNTS AS INSIDE. This listener is on the CAPTURE phase, so it
    // runs before the button's own handler and no `stopPropagation` there can
    // reach it: without this the open menu closed here and the click then
    // reopened it, and the menu looked like it ignored the button.
    if (menu.contains(e.target) || menuBtn.contains(e.target)) return;
    closeMenu();
  };
  const onDocClickExt = (e) => {
    if (extPanel.hidden || extPanel.contains(e.target) || extBtn.contains(e.target)) return;
    if (storeBtn.contains(e.target)) return;
    closeExtensions();
  };
  const onDocClickDownloads = (e) => {
    if (downloadPanel.hidden || downloadPanel.contains(e.target) || downloadBtn.contains(e.target)) return;
    closeDownloads();
  };
  const onDocClickBookmarks = (e) => {
    if (bookmarkPanel.hidden || bookmarkPanel.contains(e.target) || bookmarksBtn.contains(e.target)) return;
    closeBookmarks();
  };
  const onDocKey = (e) => {
    if (e.key === "Escape" && !bookmarkPanel.hidden) {
      e.stopPropagation();
      closeBookmarks();
      return;
    }
    if (e.key === "Escape" && !downloadPanel.hidden) {
      e.stopPropagation();
      closeDownloads();
      return;
    }
    if (e.key === "Escape" && !extPanel.hidden) {
      e.stopPropagation();
      closeExtensions();
      return;
    }
    if (e.key !== "Escape" || menu.hidden) return;
    // Eaten, because this Escape closed the menu. TEDI's own shortcuts are
    // capture-phase on document too, so letting it through would close a menu
    // and dismiss whatever the app has bound Escape to in the same keystroke.
    e.stopPropagation();
    closeMenu();
  };
  function toggleMenu() {
    if (!menu.hidden) {
      closeMenu();
      return;
    }
    copyItem.disabled = !current;
    closeExtensions();
    closeDownloads();
    closeBookmarks();
    void paintBlocker();
    menu.hidden = false;
    menuBtn.classList.add("tb-on");
    overlaysChanged();
  }
  document.addEventListener("click", onDocClick, true);
  document.addEventListener("click", onDocClickExt, true);
  document.addEventListener("click", onDocClickDownloads, true);
  document.addEventListener("click", onDocClickBookmarks, true);
  document.addEventListener("keydown", onDocKey, true);

  // --- the find bar ------------------------------------------------------

  const findRow = document.createElement("div");
  findRow.className = "tb-find";
  findRow.hidden = true;
  const findInput = document.createElement("input");
  findInput.className = "tb-url tb-find-input";
  findInput.placeholder = "Find on page";
  findInput.setAttribute("aria-label", "Find on page");
  const findCount = document.createElement("span");
  findCount.className = "tb-find-count";

  /** Whether the engine's own Find API is answering, which reports its counts as
   *  events and highlights every match. A runtime too old for it falls back to
   *  `window.find`. */
  let nativeFind = true;

  /** Where in the match list the last hit was, counted on this side for the
   *  `window.find` fallback, which reports whether it moved and never to which
   *  match. */
  let hitIndex = 0;
  let hitTotal = 0;

  const paintFind = (found) => {
    findInput.classList.toggle("tb-nomatch", findInput.value !== "" && !found);
    findCount.textContent = !findInput.value ? "" : hitTotal ? `${hitIndex}/${hitTotal}` : "0/0";
  };

  const runFind = async (backwards) => {
    const query = findInput.value;
    if (!query) {
      hitIndex = 0;
      hitTotal = 0;
      paintFind(true);
      if (nativeFind) void ctx.invoke("browser_find", { paneId, forward: true }).catch(() => {});
      return;
    }
    if (nativeFind) {
      nativeFind =
        (await ctx
          .invoke("browser_find", { paneId, query, forward: !backwards })
          .catch(() => false)) === true;
      if (nativeFind) return;
    }
    const { found, total } = await findOnPage(paneId, query, backwards);
    hitTotal = total;
    if (!found || !total) {
      hitIndex = 0;
    } else if (backwards) {
      hitIndex = hitIndex <= 1 ? total : hitIndex - 1;
    } else {
      hitIndex = hitIndex >= total ? 1 : hitIndex + 1;
    }
    paintFind(found);
  };

  /** Typing restarts the search from the top, which is what makes a find bar
   *  feel live. Debounced, because every keystroke is a round trip into the
   *  page and a fast typist would otherwise queue one per character. */
  let findTimer = null;
  findInput.oninput = () => {
    hitIndex = 0;
    if (findTimer) clearTimeout(findTimer);
    findTimer = setTimeout(() => void runFind(false), 150);
  };
  findInput.onkeydown = (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      toggleFind(false);
      focusPage();
      return;
    }
    if (e.key !== "Enter") return;
    e.preventDefault();
    void runFind(e.shiftKey);
  };

  findRow.append(
    findInput,
    findCount,
    button("chevron-up", "Previous match", () => void runFind(true), { size: 13 }),
    button("chevron-down", "Next match", () => void runFind(false), { size: 13 }),
    button("x", "Close find", () => toggleFind(false), { size: 13 }),
  );
  root.appendChild(findRow);

  function toggleFind(next) {
    const show = next === undefined ? findRow.hidden : next;
    findRow.hidden = !show;
    findBtn.classList.toggle("tb-on", show);
    overlaysChanged();
    if (show) {
      findInput.focus();
      findInput.select();
      if (findInput.value) void runFind(false);
    } else {
      hitIndex = 0;
      hitTotal = 0;
      findInput.classList.remove("tb-nomatch");
      // Drop the highlight with the bar that made it, or a closed find bar leaves
      // the page looking like something is still selected.
      if (nativeFind) void ctx.invoke("browser_find", { paneId, forward: true }).catch(() => {});
      else void evaluate(paneId, "getSelection()?.removeAllRanges()").catch(() => {});
    }
  }

  return {
    el: root,
    goTo,
    /** Offer Stop instead of Reload while the page is loading. */
    setLoading(next) {
      if (next === loading) return;
      loading = next;
      if (!next) extensions.readBadgesSoon();
      // THE GLYPH IS THE INDICATOR, not a spinner on it: while a page loads the
      // useful action is Stop, and an X rotating at 1Hz reads as a spinner
      // someone drew wrong. The progress line under the bar says "still going".
      if (next) setGlyph(reloadBtn, "x", "Stop loading");
      else setGlyph(reloadBtn, "refresh-cw", "Reload");
      root.classList.toggle("tb-loading", next);
    },
    /** Show the page's current address. Skipped while the field has focus, or it
     *  would overwrite an address the user is halfway through typing. */
    setUrl(next, title) {
      const v = next ?? "";
      const host = hostOf();
      const moved = v !== current;
      current = v;
      if (title !== undefined) currentTitle = title;
      // Another site's favicon must not be saved with this page. Same site keeps it:
      // the engine only reports a favicon that changed.
      if (hostOf() !== host) currentIcon = "";
      starBtn.hidden = !v;
      if (moved) void paintBookmarks();
      setSecurity(v);
      storeBtn.hidden = !storeIdOf(v);
      if (document.activeElement === url) return;
      if (url.value !== v) url.value = v;
    },
    /** The page's favicon, kept for the moment it is starred. */
    setIcon(data) {
      currentIcon = data || "";
    },
    /** Grey out a direction there is no history in, which is the only way to
     *  tell a dead button from one that did nothing. */
    setHistory(back, forward) {
      if (canGo.back === back && canGo.forward === forward) return;
      canGo.back = back;
      canGo.forward = forward;
      paintHistory();
    },
    /** A navigation invalidates a running search: the matches were counted in a
     *  document that is gone. */
    resetFind() {
      if (!findRow.hidden) toggleFind(false);
    },
    /** The engine's own count for the running search. */
    setFindResult(matches, active) {
      if (findRow.hidden) return;
      hitTotal = matches;
      hitIndex = active;
      paintFind(matches > 0);
    },
    /** Show the speaker while the page makes sound, or stays muted. */
    setAudio(playing, isMuted) {
      muted = isMuted;
      audioBtn.hidden = !playing && !isMuted;
      setGlyph(audioBtn, isMuted ? "volume-x" : "volume-2", isMuted ? "Unmute this page" : "Mute this page");
    },
    /** The webview exists. The extension list is read through one, so the first pane
     *  of a run had nothing to draw its pins from until now. */
    webviewReady() {
      void extensions.paintPins();
    },
    /** A download has just started in this pane: show it, as a browser does. */
    showDownloads() {
      toggleDownloads(true);
    },
    /** Light the button for as long as the page is waiting to be pointed at. */
    setMentioning(on) {
      mentionBtn.classList.toggle("tb-on", on);
      setGlyph(mentionBtn, "at-sign", on ? "Cancel (Esc in the page)" : "Show part of this page to the AI");
    },
    /** A chord pressed while the page had focus; see the top of this file. */
    runKey(action) {
      if (action === "address") url.focus();
      else if (action === "find") toggleFind(true);
      else if (action === "findNext") {
        if (findRow.hidden) toggleFind(true);
        else void runFind(false);
      } else if (action === "reload") void call("Page.reload");
      else if (action === "hardReload") void call("Page.reload", { ignoreCache: true });
      else if (action === "back") void step(-1);
      else if (action === "forward") void step(1);
      else if (action === "zoomIn") applyZoom(zoomIndex + 1);
      else if (action === "zoomOut") applyZoom(zoomIndex - 1);
      else if (action === "zoomReset") applyZoom(ZOOM_DEFAULT);
    },
    dispose() {
      if (findTimer) clearTimeout(findTimer);
      document.removeEventListener("click", onDocClick, true);
      document.removeEventListener("click", onDocClickExt, true);
      document.removeEventListener("click", onDocClickDownloads, true);
      document.removeEventListener("click", onDocClickBookmarks, true);
      markListeners.delete(onBookmarks);
      downloadsUi.dispose();
      extensions.dispose();
      document.removeEventListener("keydown", onDocKey, true);
      for (const off of offSettings) off?.();
      disposeTooltips();
      root.remove();
    },
  };
}
