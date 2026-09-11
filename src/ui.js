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

import { ctx, metricsStale, panes, rememberedUrl, rememberUrl } from "./runtime.js";
import { holdWebviewOn, syncMetrics } from "./place.js";
import { cdp, evaluate, hasCdp } from "./cdp.js";
import { installConsole } from "./console.js";
import { createToolbar } from "./toolbar.js";

const css = String.raw`
/* NOTHING HERE IS ROUND, and that is the app rather than an oversight:
   globals.css ends its base layer with a universal border-radius:0 !important,
   which beats a stylesheet rule and an inline style alike. A radius written
   here would compute to 0px and read as a mistake by whoever tried to change
   it, so there is none. */
.tb-root { display:flex; flex-direction:column; height:100%; min-height:0; background:var(--background); color:var(--foreground); font-size:12px; }

/* The toolbar, the find bar, and the positioning anchor for the overflow menu.
   The menu is the ONE thing in this pane allowed to sit over the stage, and it
   only works because it carries role="menu" and the placement loop cuts it a
   hole in the webview. */
.tb-chrome { position:relative; flex:none; z-index:1; }

.tb-bar { position:relative; height:30px; display:flex; align-items:center; gap:1px; padding:0 6px; border-bottom:1px solid var(--border); background:var(--card); }

.tb-btn { flex:none; width:24px; height:22px; display:flex; align-items:center; justify-content:center; padding:0; border:0; background:transparent; color:var(--muted-foreground); cursor:pointer; }
.tb-btn:hover:not(:disabled) { background:var(--muted); color:var(--foreground); }
.tb-btn:disabled { opacity:0.35; cursor:default; }
.tb-btn.tb-on { background:var(--muted); color:var(--foreground); }
.tb-btn svg { display:block; }

/* THE FIELD IS THE BOX, not the input. A browser draws the security mark inside
   the address bar, so the border and fill belong to a wrapper and the input
   itself is transparent - otherwise the mark sits in a second box beside it. */
.tb-field { flex:1; min-width:0; display:flex; align-items:center; gap:6px; height:22px; margin:0 6px; padding:0 8px; border:1px solid transparent; background:color-mix(in srgb, var(--input) 50%, transparent); transition:border-color 0.12s ease, background-color 0.12s ease; }
.tb-field:hover { background:color-mix(in srgb, var(--input) 62%, transparent); }
.tb-field:focus-within { border-color:var(--ring, var(--primary)); background:color-mix(in srgb, var(--input) 62%, transparent); }

/* The app's own status palette, not --chart-*: those are SYNTAX colours and a
   warning drawn from them comes out pink. Amber for plain http is the same
   thing every browser says about it; https gets the quiet treatment because a
   secure page is the expected case, not an achievement. */
.tb-lock { flex:none; display:none; align-items:center; color:var(--muted-foreground); }
.tb-lock.tb-secure, .tb-lock.tb-insecure { display:flex; }
.tb-lock.tb-insecure { color:var(--tedi-icon-working, #ca8a04); }

.tb-url { flex:1; min-width:0; height:100%; padding:0; border:0; background:transparent; color:var(--foreground); font:inherit; font-size:11px; outline:none; }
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
.tb-find { height:28px; display:flex; align-items:center; gap:1px; padding:0 6px; border-bottom:1px solid var(--border); background:var(--card); }
.tb-find-input { height:20px; padding:0 8px; background:color-mix(in srgb, var(--input) 50%, transparent); }
.tb-find-input.tb-nomatch { color:var(--tedi-icon-blocked, #dc2626); }
.tb-find-count { flex:none; min-width:36px; padding:0 6px; text-align:right; color:var(--muted-foreground); font-size:10px; font-variant-numeric:tabular-nums; }

.tb-menu { position:absolute; top:100%; right:6px; z-index:2; min-width:196px; padding:4px; border:1px solid var(--border); background:var(--popover); color:var(--popover-foreground); box-shadow:0 8px 24px rgb(0 0 0 / 0.28); }
.tb-menu hr { margin:4px 0; border:0; border-top:1px solid var(--border); }
.tb-menu-item { display:flex; align-items:center; gap:8px; width:100%; padding:5px 8px; border:0; background:transparent; color:inherit; font:inherit; font-size:11px; text-align:left; cursor:pointer; }
.tb-menu-item:hover:not(:disabled) { background:var(--muted); }
.tb-menu-item:disabled { opacity:0.4; cursor:default; }
.tb-menu-item svg { flex:none; color:var(--muted-foreground); }
.tb-menu-row { display:flex; align-items:center; gap:2px; padding:2px 4px 2px 8px; font-size:11px; }
.tb-menu-label { flex:1; color:var(--muted-foreground); }
.tb-zoom-value { min-width:46px; padding:2px 4px; border:0; background:transparent; color:inherit; font:inherit; font-size:11px; font-variant-numeric:tabular-nums; text-align:center; cursor:pointer; }
.tb-zoom-value:hover { background:var(--muted); }
.tb-zoom-value.tb-zoom-off { color:var(--muted-foreground); }

/* The starred list. :not(:empty) carries its own separator so an empty list
   leaves no stray rule behind and the rows above it never shift. */
.tb-marks { max-height:180px; overflow-y:auto; }
.tb-marks:not(:empty) { margin-top:4px; padding-top:4px; border-top:1px solid var(--border); }
.tb-mark { display:flex; align-items:center; }
.tb-mark:hover { background:var(--muted); }
/* 29px of left padding is not a guess: the rows above are 8px of padding, a
   13px glyph and an 8px gap, so their labels start there. A starred row has no
   glyph and would otherwise hang left of every label beside it. */
.tb-mark-go { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; padding:5px 4px 5px 29px; border:0; background:transparent; color:inherit; font:inherit; font-size:11px; text-align:left; cursor:pointer; }
.tb-mark-drop { width:20px; height:20px; margin-right:4px; opacity:0; }
.tb-mark:hover .tb-mark-drop { opacity:1; }

.tb-stage { position:relative; flex:1; min-height:0; background:var(--background); }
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
 * Read the page's own favicon as a `data:` URL.
 *
 * Fetched INSIDE the page, so it is same-origin and needs no network permission
 * on this side. Capped, and empty on any failure: a pane wearing the default
 * globe is fine, a pane that failed because an icon 404'd is not.
 */
const FAVICON_JS = `(async () => {
  try {
    const l = document.querySelector('link[rel~="icon"],link[rel="shortcut icon"],link[rel="apple-touch-icon"]');
    const href = l ? l.href : new URL('/favicon.ico', location.href).href;
    const r = await fetch(href, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) return '';
    const b = await r.blob();
    if (!b.type.startsWith('image/') || b.size > 65536) return '';
    return await new Promise((res) => {
      const fr = new FileReader();
      fr.onload = () => res(String(fr.result));
      fr.onerror = () => res('');
      fr.readAsDataURL(b);
    });
  } catch { return ''; }
})()`;

/** Reads of a page's favicon before giving up on it until the page changes. A
 *  `<link rel=icon>` can be written by script after load, so the first read can
 *  legitimately come up empty. */
const ICON_READ_TRIES = 3;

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
 * again by the time it fires. Long enough to cover a remount, short enough that
 * a real close is over before anyone looks.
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

  // WINDOWS ONLY in this version, and the host enforces it: it refuses to create
  // a pane webview anywhere else, because only WebView2 lets a pane be cut off
  // from TEDI's own IPC (see `browser/mod.rs` in TEDI). Said here once, rather
  // than as a placement error retried for the life of the pane.
  if (!hasCdp()) {
    return refuse(
      container,
      "Browser panes need Windows in this version." +
        "\n\nOn macOS and Linux TEDI cannot yet keep a web page away from its own " +
        "internals, so it does not open one there.",
    );
  }

  const root = document.createElement("div");
  root.className = "tb-root";
  const stage = document.createElement("div");
  stage.className = "tb-stage";
  const note = document.createElement("div");
  note.className = "tb-note";
  stage.append(note);
  /** The user's own zoom, which is NOT the canvas scale and must not be folded
   *  into it: the canvas scale is where the pane is drawn and changes every
   *  frame of a pan, while this is what the reader asked for and changes when
   *  they click. `syncMetrics` combines them. */
  let userZoom = 1;
  const toolbar = createToolbar(paneId, {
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
  let metricsTimer = null;
  /** @type {ReturnType<typeof holdWebviewOn> | null} */
  let glue = null;
  let identityTimer = null;
  const metricsKey = { value: "" };

  /** The page the current favicon was read for, the icon, and how many reads
   *  have been spent on it. Cached per URL because a favicon costs a fetch, a
   *  `FileReader` and up to 64 KB of base64, and the identity tick runs once a
   *  second for the life of the pane. */
  let iconFor = null;
  let iconData = "";
  let iconTries = 0;
  /** What was last published, so an unchanged tick sends nothing: the host
   *  setter re-renders the tab strip and re-serialises the workspace. */
  let sentTitle;
  let sentIcon;

  const setNote = (text) => {
    note.textContent = text ?? "";
    note.style.display = text ? "flex" : "none";
  };

  const publish = (title, iconUrl) => {
    const icon = iconUrl || "";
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

  /**
   * One round trip a second for everything the pane header and toolbar show.
   *
   * POLLED, NOT SUBSCRIBED, and that is a consequence of the transport: a
   * request/response CDP bridge delivers no events, so there is no
   * `Page.frameNavigated` to listen for. It costs one `Runtime.evaluate`
   * returning a short JSON string, which is what the previous design paid for
   * the title alone.
   */
  /** In flight, so a slow tick cannot overlap the next one. The favicon read is
   *  a `fetch` INSIDE the page (`FAVICON_JS`), capped at five seconds, and every
   *  DevTools call carries its own deadline (`cdp.js`), but a tick that outlasts
   *  the second between two of them would still stack without this. */
  let refreshing = false;

  /** Which directions have somewhere to go. A dead Back button that still looks
   *  alive is worse than a greyed one: the user cannot tell it from a click
   *  that silently failed. */
  async function refreshHistory() {
    try {
      const h = await cdp(paneId, "Page.getNavigationHistory");
      if (disposed || !h?.entries) return;
      toolbar.setHistory(h.currentIndex > 0, h.currentIndex < h.entries.length - 1);
    } catch {
      // No webview yet, or no protocol on this platform. Leaving both buttons
      // greyed is the honest answer off Windows: stepping the history is a CDP
      // call there too, so they could not have worked.
    }
  }

  async function refreshIdentity() {
    if (disposed || refreshing) return;
    refreshing = true;
    try {
      await refreshIdentityInner();
    } finally {
      refreshing = false;
    }
  }

  async function refreshIdentityInner() {
    if (disposed) return;

    // WITHOUT A DEVTOOLS PROTOCOL there is still a url to be had: the host knows
    // where each webview is and answers on every platform. That is worth the
    // round trip on macOS and Linux, because it is what keeps the address bar
    // honest as you click links and what lets the pane come back on the page it
    // was left on. The title and the favicon need script IN the page, which
    // those backends give no way to read back, so the pane wears its host name.
    if (!hasCdp()) {
      const all = await ctx.invoke("browser_list").catch(() => null);
      if (disposed || !Array.isArray(all)) return;
      const mine = all.find((p) => p.pane_id === paneId);
      const u = mine?.url ?? "";
      toolbar.setUrl(u && u !== "about:blank" ? u : "");
      if (u && u !== url) {
        url = u;
        let name = "";
        try {
          name = new URL(u).hostname;
        } catch {
          name = "";
        }
        panes.set(paneId, { url, title: name });
        void rememberUrl(paneId, url);
        toolbar.setUrl(u, name);
        publish(name || "Browser", "");
      }
      return;
    }

    let info;
    try {
      info = await evaluate(
        paneId,
        "JSON.stringify({u: location.href, t: document.title, r: document.readyState})",
      );
    } catch {
      // The webview is not up yet, or the page is mid-navigation. Neither is
      // worth reporting; the next tick answers.
      return;
    }
    if (!info || disposed) return;
    let parsed;
    try {
      parsed = JSON.parse(info);
    } catch {
      return;
    }
    const { u, t, r } = parsed;
    toolbar.setLoading(r !== "complete");
    // A blank pane shows an empty field rather than `about:blank`, which is an
    // implementation detail and not an address anyone wants to read.
    toolbar.setUrl(u && u !== "about:blank" ? u : "");
    if (u && u !== url) {
      url = u;
      panes.set(paneId, { url, title: t || "" });
      void rememberUrl(paneId, url);
      // ON THE NAVIGATION, NOT ON THE TICK. Both of these cost their own round
      // trip and neither can change while the page stays put: the history list
      // only moves when the page does, and a find bar's match count was counted
      // in a document that no longer exists.
      toolbar.resetFind();
      void refreshHistory();
    }
    // The title is kept current on EVERY tick, not only when the url moves: a
    // page usually sets it after the navigation that changed the url, so the
    // agent's `list` read "(untitled)" for pages that had one.
    const known = panes.get(paneId);
    if (known && known.title !== (t || "")) known.title = t || "";

    let name = t;
    if (!name) {
      try {
        name = new URL(u).hostname;
      } catch {
        name = "";
      }
    }
    // The toolbar needs the title too, so a bookmark is named after the page
    // rather than after its url. Sent on every tick because it is a plain
    // assignment on the far side, not a render.
    toolbar.setUrl(u && u !== "about:blank" ? u : "", name);
    if (u !== iconFor) {
      iconFor = u;
      iconData = "";
      iconTries = 0;
    }
    if (!iconData && iconTries < ICON_READ_TRIES) {
      iconTries += 1;
      iconData = (await evaluate(paneId, FAVICON_JS, { awaitPromise: true }).catch(() => "")) || "";
      if (disposed) return;
    }
    publish(name || "Browser", iconData || undefined);
  }

  async function start() {
    setNote("Opening...");
    url = await rememberedUrl(paneId);
    if (disposed) return;
    panes.set(paneId, { url, title: "" });

    glue = holdWebviewOn(
      paneId,
      stage,
      () => url,
      (err) => {
        if (!disposed) setNote(String(err));
      },
      () => {
        // First placement landed, so the webview exists. Arm the console buffer
        // and start describing the page.
        setNote(null);
        void installConsole(paneId).catch(() => {
          // No CDP on this platform. The pane still works; `console` is the one
          // action that cannot answer.
        });
        void refreshIdentity();
        identityTimer = setInterval(() => void refreshIdentity(), 1000);
      },
    );

    // A canvas ZOOM changes the on-screen scale without changing the layout box,
    // so no observer fires for it and the placement loop's own key never
    // notices. This is the only way to see it.
    metricsTimer = setInterval(() => {
      if (disposed) return;
      if (metricsStale.delete(paneId)) metricsKey.value = "";
      syncMetrics(paneId, stage, metricsKey, userZoom);
    }, 250);
  }

  void start();

  return () => {
    disposed = true;
    if (identityTimer) clearInterval(identityTimer);
    if (metricsTimer) clearInterval(metricsTimer);
    const placing = glue?.stop();
    panes.delete(paneId);
    // Deferred, and abandoned if the pane has mounted again by then: see
    // `CLOSE_GRACE_MS`. The remembered url is deliberately NOT forgotten here
    // for the same reason - a view switch would erase the page the user is
    // looking at. It is a short string per pane id, which is a cheaper leak
    // than a lost session.
    mountedDec(paneId);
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
    toolbar.dispose();
    root.remove();
  };
}
