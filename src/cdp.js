// The DevTools Protocol, without a socket.
//
// A pane's page is a webview TEDI created, so the host reaches its DevTools
// Protocol with a direct COM call and this side is one `ctx.invoke`. There is no
// port to find, no origin allow-list to satisfy, no reconnect path, and nothing
// listening on loopback. (It used to be a 200-line WebSocket client, because the
// page belonged to another process and a socket was the only way in.)
//
// THIS IS THE REQUEST HALF. What a page does on its own (navigating, changing its
// title, failing a request) comes from the host's own event listeners over
// `browser_watch`, so nothing here has to poll for it.

import { ctx } from "./runtime.js";

/**
 * Longest one DevTools call may take before it is abandoned.
 *
 * WITHOUT ONE, A CALL COULD HANG FOREVER. A page showing `alert()` or `confirm()`
 * blocks its own renderer, and the engine then never completes a
 * `Runtime.evaluate` sent to it: an agent's `eval` or `click` never returned and
 * took the whole turn with it. Generous, because an `eval` of a real `fetch`
 * legitimately takes seconds.
 */
const CDP_TIMEOUT_MS = 30_000;

/**
 * Send one CDP command to a pane and return its parsed result.
 *
 * @param {string} paneId
 * @param {string} method
 * @param {Record<string, unknown>} [params]
 * @param {string} [session] A session from `Target.attachToTarget`, to reach a worker.
 * @returns {Promise<any>}
 */
export async function cdp(paneId, method, params, session) {
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(
      () =>
        reject(
          new Error(
            `${method} got no answer in ${CDP_TIMEOUT_MS / 1000}s. The page may be showing a ` +
              "dialog (alert, confirm) that is waiting for a click, or be too busy to answer.",
          ),
        ),
      CDP_TIMEOUT_MS,
    );
  });
  let raw;
  try {
    raw = /** @type {string} */ (
      await Promise.race([
        ctx.invoke("browser_cdp", {
          paneId,
          method,
          params: params ? JSON.stringify(params) : undefined,
          session,
        }),
        deadline,
      ])
    );
  } finally {
    clearTimeout(timer);
  }
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    // A method that answers with a bare string. Handing the caller the text
    // beats throwing on a call that actually succeeded.
    return raw;
  }
}

/**
 * `Runtime.evaluate`, unwrapped to the value the expression produced.
 *
 * Reached for often enough to be worth one place: every caller wants the value
 * and none of them want to remember that a thrown exception comes back as a
 * successful CDP reply carrying `exceptionDetails`.
 *
 * @param {string} paneId
 * @param {string} expression
 * @param {{ awaitPromise?: boolean }} [opts]
 */
export async function evaluate(paneId, expression, opts = {}) {
  const res = await cdp(paneId, "Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: opts.awaitPromise === true,
  });
  if (res?.exceptionDetails) {
    throw new Error(
      res.exceptionDetails.exception?.description ?? res.exceptionDetails.text ?? "evaluate failed",
    );
  }
  return res?.result?.value;
}

/** True when this platform has a DevTools Protocol at all. Windows does, via
 *  WebView2; WKWebView and WebKitGTK do not, and the host says so in one
 *  sentence rather than pretending. */
export function hasCdp() {
  return ctx.os?.platform === "windows";
}
