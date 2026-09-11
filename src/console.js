// The page's own errors, buffered in the page.
//
// WHY NOT A CDP SUBSCRIPTION. The old socket client subscribed to
// `Runtime.consoleAPICalled`, `Runtime.exceptionThrown` and `Log.entryAdded` and
// buffered them on this side. A request/response bridge has no events, so that
// route is gone - and the reason it existed is not: the single most useful
// question an agent asks a browser is "why is this dev-server page blank", and
// the answer is almost always an error thrown before anyone thought to look.
// Asking only when asked would see nothing.
//
// So the buffer moves INTO the page. `Page.addScriptToEvaluateOnNewDocument`
// installs it before any of the page's own script runs, and it survives every
// navigation without being reinstalled, which is exactly the property that made
// capture-at-attach work before.
//
// THE CEILING, stated: this sees what the page's own JS can see. A CSP
// violation or a blocked request is reported by the browser to the devtools
// channel and not to `window.onerror`, so those are invisible here where they
// were visible over a socket. Console errors, uncaught exceptions and rejected
// promises - the three that answer the blank-page question - all are.

import { cdp, evaluate } from "./cdp.js";

/** Entries kept per page. Deep enough for a page load's worth of noise, shallow
 *  enough that a chatty page cannot grow the heap. */
const LIMIT = 200;

/** Installed in every document, before the page's own script. Deliberately one
 *  self-contained expression with no closure over anything: it is injected as
 *  source text and runs in a realm that has never heard of this module. */
const INSTALL = `(() => {
  if (window.__tediLog) return;
  const buf = [];
  const push = (level, text) => {
    if (!text) return;
    buf.push({ level, text: String(text).slice(0, 2000) });
    if (buf.length > ${LIMIT}) buf.splice(0, buf.length - ${LIMIT});
  };
  window.__tediLog = { buf, drain: () => buf.splice(0, buf.length) };
  for (const level of ["error", "warn"]) {
    const original = console[level];
    console[level] = (...args) => {
      try {
        push(level, args.map((a) => {
          if (a instanceof Error) return a.stack || a.message;
          if (typeof a === "object") { try { return JSON.stringify(a); } catch { return String(a); } }
          return String(a);
        }).join(" "));
      } catch {}
      return original.apply(console, args);
    };
  }
  addEventListener("error", (e) => push("error", e.error?.stack || e.message));
  addEventListener("unhandledrejection", (e) => push("error", "Unhandled rejection: " + (e.reason?.stack || e.reason)));
})()`;

/** Arm the buffer for every document this pane loads from now on. Called once
 *  per pane, right after its webview exists. */
export async function installConsole(paneId) {
  await cdp(paneId, "Page.enable");
  await cdp(paneId, "Page.addScriptToEvaluateOnNewDocument", { source: INSTALL });
  // A document that had already loaded when this ran gets it too, otherwise the
  // first page a pane shows is the one page with no buffer.
  await evaluate(paneId, INSTALL).catch(() => {});
}

/**
 * Take everything buffered since the last call.
 *
 * DRAINING, not peeking: an agent that reads the same twenty errors on every
 * call cannot tell a new failure from an old one.
 */
export async function drainConsole(paneId) {
  const out = await evaluate(paneId, "JSON.stringify(window.__tediLog?.drain?.() ?? [])");
  try {
    return JSON.parse(out || "[]");
  } catch {
    return [];
  }
}
