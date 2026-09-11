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
// WHAT A KEYBOARD CANNOT DO HERE, said once so nobody looks for the bug. While
// the page has focus its keystrokes go to the child webview and the host never
// sees them, and the pane deliberately turns off WebView2's own browser
// accelerators (Ctrl+W closed all of TEDI). The page cannot call back either:
// its capabilities resolve to nothing, which is the whole security argument. So
// Ctrl+F, Ctrl+R and the rest are BUTTONS here, and the shortcuts that do work
// are the ones pressed while this chrome has focus.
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

import { ctx, openPane } from "./runtime.js";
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
  "square-plus": [
    ["rect", 3, 3, 18, 18, 2],
    ["path", "M8 12h8"],
    ["path", "M12 8v8"],
  ],
};

const SVG_NS = "http://www.w3.org/2000/svg";

/** Build one lucide glyph as a real SVG element. */
function icon(name, size = 14) {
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
 * Bookmarks, and deliberately the small version of them.
 *
 * A LIST IN THE MENU, not a bar, not folders, not sync. A browser pane is
 * opened at a dev server, a docs page or a dashboard and closed again; what is
 * missing without this is somewhere to keep those three, not a bookmark
 * manager. They live in `ctx.storage`, which is per EXTENSION rather than per
 * pane, so a page starred in one pane is there in the next one and survives a
 * restart with the workspace.
 *
 * Capped, because this renders into a menu: past a screenful the list stops
 * being faster than typing the address, and an unbounded one read on every menu
 * open is an unbounded read.
 */
const BOOKMARKS_KEY = "bookmarks";
const BOOKMARK_CAP = 30;

/** Everything starred, oldest first, and never a throw: a menu that will not
 *  open because storage hiccuped is worse than a menu with no bookmarks. */
async function readBookmarks() {
  try {
    const all = await ctx.storage.get(BOOKMARKS_KEY);
    return Array.isArray(all) ? all.filter((b) => b && typeof b.url === "string") : [];
  } catch {
    return [];
  }
}

/** Make a toolbar button. Out of the tab order on purpose: the page is what a
 *  user tabs into, not the chrome around it. */
function button(glyph, title, onClick, { size = 14 } = {}) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "tb-btn";
  b.title = title;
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
  btn.title = title;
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
 * @param {{ onZoom?: (factor: number) => void }} [opts]
 */
export function createToolbar(paneId, opts = {}) {
  const root = document.createElement("div");
  root.className = "tb-chrome";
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
    if (!entry) return;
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
    lock.removeAttribute("title");
    if (!value) return;
    let scheme = "";
    try {
      scheme = new URL(value).protocol;
    } catch {
      return;
    }
    if (scheme === "https:") {
      lock.classList.add("tb-secure");
      lock.title = "This page was served over an encrypted connection";
      lock.appendChild(icon("lock", 11));
    } else if (scheme === "http:") {
      lock.classList.add("tb-insecure");
      lock.title = "Not secure: this page was served over plain HTTP";
      lock.appendChild(icon("triangle-alert", 11));
    }
  };

  let current = "";
  let currentTitle = "";
  url.onkeydown = (e) => {
    if (e.key === "Escape") {
      // Put back what the page is actually showing. A half-typed address that
      // survives a cancel is one the next Enter navigates to by accident.
      url.value = current;
      url.blur();
      return;
    }
    if (e.key !== "Enter") return;
    e.preventDefault();
    const target = resolveAddress(url.value, engine, customTemplate);
    if (!target) return;
    // Routed through the host rather than `Page.navigate` so the refusals the
    // host enforces - the app's own origin above all - apply to a typed address
    // exactly as they do to one the agent asks for.
    void ctx.invoke("browser_navigate", { paneId, url: target }).catch(() => {});
    url.blur();
  };
  // Select-all on focus, as every browser's omnibox does: the common reason to
  // click an address bar is to replace the address, not to edit one character
  // of it.
  url.onfocus = () => url.select();

  // --- find, and the overflow menu ---------------------------------------

  const findBtn = button("search", "Find on page", () => toggleFind());
  const menuBtn = button("ellipsis-vertical", "More", (e) => {
    e.stopPropagation();
    toggleMenu();
  });
  // Both need a DevTools Protocol to do anything, and only Windows has one.
  // Hidden rather than disabled: a control that can never work on this machine
  // is not a state of the control, it is not part of this build.
  if (driveable) el.appendChild(findBtn);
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

  let zoomIndex = ZOOM_DEFAULT;
  const zoomLabel = document.createElement("button");
  zoomLabel.type = "button";
  zoomLabel.className = "tb-zoom-value";
  zoomLabel.title = "Reset zoom to 100%";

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

  /** The star toggle. Its LABEL is the state: a menu row has no room for a
   *  filled-versus-outline star and no reason to make one carry the meaning. */
  const starItem = menuItem("star", "Bookmark this page", () => void toggleBookmark());
  /** Where the starred pages are drawn, rebuilt each time the menu opens. Kept
   *  as its own node so the rows above it never move. */
  const bookmarkList = document.createElement("div");
  bookmarkList.className = "tb-marks";

  async function toggleBookmark() {
    if (!current) return;
    const all = await readBookmarks();
    const next = all.some((b) => b.url === current)
      ? all.filter((b) => b.url !== current)
      : [...all, { url: current, title: currentTitle || current }].slice(-BOOKMARK_CAP);
    try {
      await ctx.storage.set(BOOKMARKS_KEY, next);
    } catch {
      // Nothing to say: the star simply does not take. A toast for a failed
      // bookmark would be louder than the feature.
    }
  }

  /** Redraw the starred list. Read on OPEN rather than kept in memory, because
   *  every pane shares one list and a stale copy would let two panes disagree
   *  about what is starred. */
  async function paintBookmarks() {
    const all = await readBookmarks();
    starItem.replaceChildren(
      icon("star", 13),
      document.createTextNode(
        all.some((b) => b.url === current) ? "Remove bookmark" : "Bookmark this page",
      ),
    );
    starItem.disabled = !current;
    bookmarkList.replaceChildren();
    for (const mark of [...all].reverse()) {
      const row = document.createElement("div");
      row.className = "tb-mark";
      const go = document.createElement("button");
      go.type = "button";
      go.className = "tb-mark-go";
      go.tabIndex = -1;
      go.textContent = mark.title || mark.url;
      go.title = mark.url;
      go.setAttribute("role", "menuitem");
      go.onclick = () => {
        closeMenu();
        // Through the host, so a starred url meets the same refusals a typed
        // one does. A bookmark saved before a guard existed is still just a
        // string somebody stored.
        void ctx.invoke("browser_navigate", { paneId, url: mark.url }).catch(() => {});
      };
      const drop = button(
        "x",
        `Remove ${mark.title || mark.url}`,
        async () => {
          const rest = (await readBookmarks()).filter((b) => b.url !== mark.url);
          await ctx.storage.set(BOOKMARKS_KEY, rest).catch(() => {});
          void paintBookmarks();
        },
        { size: 11 },
      );
      drop.classList.add("tb-mark-drop");
      row.append(go, drop);
      bookmarkList.appendChild(row);
    }
  }

  const copyItem = menuItem("copy", "Copy address", () => {
    // The host webview's own clipboard, which is a WRITE and needs no bridge:
    // reads are the branch that cannot work on Linux, and this is not one.
    if (current) void navigator.clipboard?.writeText(current).catch(() => {});
  });
  const newPaneItem = menuItem("square-plus", "New browser pane", () => void openPane());

  menu.append(zoomRow, document.createElement("hr"), starItem, copyItem, newPaneItem, bookmarkList);

  const closeMenu = () => {
    menu.hidden = true;
    menuBtn.classList.remove("tb-on");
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
  const onDocKey = (e) => {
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
    void paintBookmarks();
    menu.hidden = false;
    menuBtn.classList.add("tb-on");
  }
  document.addEventListener("click", onDocClick, true);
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

  /** Where in the match list the last hit was, counted on this side.
   *  `window.find` reports whether it moved, never to which match, so a browser
   *  find bar's "3/12" has to be kept here. It wraps the same way the search
   *  does, so the two agree. */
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
      return;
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
    if (show) {
      findInput.focus();
      findInput.select();
      if (findInput.value) void runFind(false);
    } else {
      hitIndex = 0;
      hitTotal = 0;
      findInput.classList.remove("tb-nomatch");
      // Drop the engine's own selection highlight with the bar that made it,
      // or a closed find bar leaves the page looking like something is still
      // selected.
      void evaluate(paneId, "getSelection()?.removeAllRanges()").catch(() => {});
    }
  }

  return {
    el: root,
    /** Spin the reload glyph while the page is loading, and offer Stop instead.
     *  Driven from the pane's identity poll rather than a CDP subscription:
     *  there are no events on a request/response bridge, and the poll already
     *  reads `document.readyState` once a second for the address bar. */
    setLoading(next) {
      if (next === loading) return;
      loading = next;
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
      current = v;
      if (title !== undefined) currentTitle = title;
      setSecurity(v);
      if (document.activeElement === url) return;
      if (url.value !== v) url.value = v;
    },
    /** Grey out a direction there is no history in, which is the only way to
     *  tell a dead button from one that did nothing. Re-read on navigation
     *  rather than per tick: it takes its own round trip. */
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
    dispose() {
      if (findTimer) clearTimeout(findTimer);
      document.removeEventListener("click", onDocClick, true);
      document.removeEventListener("keydown", onDocKey, true);
      for (const off of offSettings) off?.();
      root.remove();
    },
  };
}
