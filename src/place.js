// Putting the pane's webview where the pane is, and keeping it there.
//
// The host owns the webview and takes a rectangle; this file works out what that
// rectangle is, sixty times a second, and what has to be cut out of it.
//
// THE ONE HARD CONSTRAINT: a native child webview composites ABOVE everything
// the app paints, on every platform, because wry raises it to the top of the
// z-order at creation and never lowers it. So a menu opened over the pane, a
// dialog, and a canvas window stacked on top all have to be cut OUT of the
// webview rather than drawn over it. Computing those holes is most of this file.
//
// (It replaces about 1,600 lines that adopted a foreign browser window, measured
// and cut away the title bar it drew inside its own client area, retried the
// adoption ten times, and streamed JPEG frames wherever that window could not
// go. None of it is needed for a webview the app created.)

import { adoptions, ctx, isWebUrl } from "./runtime.js";

/** Below this a rectangle is not a place to put a webview. A pane caught
 *  mid-relayout measures something like 69x0, and placing a page on that leaves
 *  a browser box somewhere nobody put it. */
const MIN_USABLE_PX = 24;

/** How often the pane is re-tested for things the app draws over it.
 *  `elementFromPoint` forces layout, so this runs on its own slow clock rather
 *  than once per animation frame. */
const OVERLAY_INTERVAL_MS = 500;

/**
 * THE LOOP SLOWS DOWN WHEN NOTHING CAN BE MOVING, and that was most of what an idle
 * window cost. A `requestAnimationFrame` that runs forever keeps the main thread
 * producing a frame every vsync, and with one running every CSS animation in the app
 * ticks there too instead of staying on the compositor: measured on two idle panes,
 * 46% of a core. Anything that can move a pane is an input or a resize, so those buy
 * this long at frame rate, and otherwise a slow check catches what they cannot see.
 */
const FAST_FOR_MS = 700;
const IDLE_CHECK_MS = 300;

/** How long a failed placement waits before the next attempt. Not the next
 *  frame: a failure that repeats (a refused create, a webview the engine will
 *  not build) was retried sixty times a second for as long as the pane lived,
 *  and a create is a blocking hop to the main thread every time. */
const RETRY_MS = 1000;

/** Overlays worth cutting a hole for: everything Radix portals to `<body>`. */
const OVERLAY_SELECTOR =
  '[data-radix-popper-content-wrapper], [role="dialog"], [role="alertdialog"], [role="menu"], .tb-tip, .tb-find';

/** True on Windows, which is where BOTH platform-specific levers live: window
 *  regions (so an overlay can be a hole rather than a hidden page) and the
 *  DevTools Protocol (so a canvas-scaled page keeps its layout). Everywhere else
 *  both fall back. */
function canCutHoles() {
  return ctx.os?.platform === "windows";
}

/**
 * Is this element actually on screen?
 *
 * NOT A SIZE TEST, and this is the single most load-bearing line here. TEDI
 * hides an inactive tab with Tailwind `invisible`, which is
 * `visibility: hidden`, and `visibility` KEEPS THE LAYOUT BOX - so width and
 * height still report full size for a pane nobody is looking at, and an
 * `IntersectionObserver` never fires because IO does not consider `visibility`
 * at all. That was "the browser is always on top" when switching tabs.
 *
 * Both option spellings are passed because Chromium accepted
 * `visibilityProperty` first and `checkVisibilityCSS` later; unknown keys are
 * ignored, so sending both is simply correct on either.
 *
 * @param {HTMLElement} el
 */
export function laidOut(el) {
  const b = el.getBoundingClientRect();
  if (!el.isConnected || b.width < MIN_USABLE_PX || b.height < MIN_USABLE_PX) return false;
  return (
    el.checkVisibility?.({
      visibilityProperty: true,
      checkVisibilityCSS: true,
      contentVisibilityAuto: true,
    }) ?? true
  );
}

/**
 * How much of `rect` a clipping ancestor actually leaves on screen.
 *
 * A native webview is an OS surface, so no amount of `overflow: hidden` crops
 * it: the DOM rect reports the pane's full box even when half of it sits outside
 * the canvas viewport, and the page then paints over whatever is beside it.
 * Every ancestor that clips has to be intersected in by hand, plus the window,
 * or a pane dragged past the edge paints over another application.
 *
 * @param {HTMLElement} node
 * @param {DOMRect} rect
 */
function visibleBox(node, rect) {
  let [l, t, right, bottom] = [rect.left, rect.top, rect.right, rect.bottom];
  for (let p = /** @type {HTMLElement | null} */ (node.parentElement); p; p = p.parentElement) {
    const cs = getComputedStyle(p);
    // `clip` is what matters, not the axis: a pane can be cut horizontally by a
    // column that only scrolls vertically.
    if (cs.overflowX === "visible" && cs.overflowY === "visible") continue;
    const pr = p.getBoundingClientRect();
    l = Math.max(l, pr.left);
    t = Math.max(t, pr.top);
    right = Math.min(right, pr.right);
    bottom = Math.min(bottom, pr.bottom);
  }
  return {
    left: Math.max(l, 0),
    top: Math.max(t, 0),
    right: Math.min(right, window.innerWidth),
    bottom: Math.min(bottom, window.innerHeight),
    get width() {
      return this.right - this.left;
    },
    get height() {
      return this.bottom - this.top;
    },
  };
}

/**
 * Where a pane sits in paint order: the nearest ancestor-or-self carrying a
 * numeric `z-index`, plus that node so equal values fall back to document order,
 * which is what decides between two unpositioned siblings.
 *
 * @param {Element} el
 */
function stackKey(el) {
  for (let p = /** @type {Element | null} */ (el); p; p = p.parentElement) {
    const z = Number(getComputedStyle(p).zIndex);
    if (Number.isFinite(z)) return { z, node: p };
  }
  return { z: 0, node: el };
}

/**
 * Boxes of the panes that OVERLAP this one and paint above it.
 *
 * A native webview is composited over the whole DOM, so a browser pane lying
 * behind another canvas window still paints on top of it: the user raises the
 * window they clicked, its header and body come forward, and the page does not.
 * These rectangles are cut out of the webview the same way an open menu is.
 *
 * Returns nothing in the tab and split layouts, where the VISIBLE panes tile and
 * never overlap, so this costs a few rect reads and changes nothing outside the
 * canvas. The hidden ones are the trap, see the loop.
 *
 * @param {Element} pane
 * @param {DOMRect} rect
 * @returns {DOMRect[]}
 */
function paneRectsOver(pane, rect) {
  const mine = stackKey(pane);
  const out = [];
  for (const other of document.querySelectorAll("[data-pane-leaf]")) {
    if (other === pane || other.contains(pane) || pane.contains(other)) continue;
    // A HIDDEN PANE IS NOT OVER ANYTHING. An inactive pane TAB stays mounted,
    // stacked full size over the active one and hidden with `invisible`, which
    // keeps its box. Without this every pane tab AFTER the browser's own read as
    // a pane painted on top of it, and the whole page was cut out of the webview.
    if (!laidOut(/** @type {HTMLElement} */ (other))) continue;
    const r = other.getBoundingClientRect();
    if (!(r.left < rect.right && r.right > rect.left && r.top < rect.bottom && r.bottom > rect.top))
      continue;
    const its = stackKey(other);
    const above =
      its.z !== mine.z
        ? its.z > mine.z
        : (mine.node.compareDocumentPosition(its.node) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    if (above) out.push(r);
  }
  return out;
}

/**
 * Every open overlay box that lands on `rect`.
 *
 * TOOLTIPS COUNT HERE, and only because a hole can be cut for them. Where the
 * only answer is hiding the page, counting them is worse than ignoring them: the
 * status bar opens its tooltips upwards over the pane, so the whole page flashed
 * away on a plain hover. With a hole there is no trade to make.
 *
 * @param {DOMRect} rect
 * @returns {DOMRect[]}
 */
function overlayRectsOver(rect) {
  const out = [];
  for (const o of document.querySelectorAll(OVERLAY_SELECTOR)) {
    const r = o.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    // Mounted is not open: a dialog kept in the tree under `visibility: hidden`
    // still has its box. No size floor here, unlike `laidOut`, because a tooltip
    // is smaller than any pane and still covers the page.
    if (o.checkVisibility?.({ visibilityProperty: true, checkVisibilityCSS: true }) === false) {
      continue;
    }
    if (r.left < rect.right && r.right > rect.left && r.top < rect.bottom && r.bottom > rect.top) {
      out.push(r);
    }
  }
  return out;
}

/**
 * Hold a webview on `el` for as long as the returned handle lives.
 *
 * A POLLING LOOP, not an observer, because none of the things that move the
 * rectangle raise an event this side can see: a splitter drag changes the
 * layout, a canvas pan writes `style.left` directly on every frame, and the OS
 * can move the window. A rect comparison is a handful of numbers, so animation
 * rate is cheap, and an unchanged frame sends nothing at all.
 *
 * @param {string} paneId
 * @param {HTMLElement} el The stage the page is placed over.
 * @param {() => string} getUrl The url a first placement should open on.
 * @param {(err: unknown) => void} onError
 * @param {() => void} onReady Fired once, after the first placement lands - which
 *   is the first moment the webview exists and can be talked to over CDP.
 * @param {() => void} [onBoxChange] The pane moved, resized, or came back on screen.
 */
export function holdWebviewOn(paneId, el, getUrl, onError, onReady, onBoxChange) {
  let stopped = false;
  let sent = "";
  /**
   * The placement currently in flight, or null.
   *
   * A PROMISE RATHER THAN A FLAG, because a teardown has to be able to WAIT for
   * it. The first placement is also the one that CREATES the webview, and
   * `add_child` blocks on a channel after hopping to the main thread, so on a
   * busy main thread it can outlive the pane that asked for it. A pane closed in
   * that window ran `browser_close` against a webview that did not exist yet,
   * the create then landed, and what was left was a full-size native surface
   * with no pane driving it, composited over the app until a restart. `stop()`
   * hands this back so the close can be ordered after it.
   */
  let pending = null;
  let ready = false;
  /** No placement before this `performance.now()`; see `RETRY_MS`. */
  let retryAt = 0;
  /** Asked to exist although nobody can see it yet; see `wake`. */
  let woken = false;
  /** Overlay boxes, refreshed on their own slow clock: `elementFromPoint` and a
   *  full `querySelectorAll` are too heavy for every animation frame. */
  let covers = [];
  /** The page is in its own fullscreen, so it takes the whole window. */
  let fullscreen = false;

  /** The start view is up, so the blank page under it has nothing to show. */
  let covered = false;

  const readCovers = () => {
    // Nothing to read for a window nobody is looking at; `wake` reads again.
    if (stopped || document.visibilityState !== "visible" || !laidOut(el)) return;
    const r = el.getBoundingClientRect();
    const paneEl = el.closest("[data-pane-leaf]") ?? el;
    covers = [...paneRectsOver(paneEl, r), ...overlayRectsOver(r)];
  };
  const overlayTimer = setInterval(readCovers, OVERLAY_INTERVAL_MS);

  let fastUntil = performance.now() + FAST_FOR_MS;
  let frame = 0;
  let timer = 0;
  const schedule = () => {
    if (stopped || frame || timer) return;
    if (performance.now() < fastUntil) {
      frame = requestAnimationFrame(() => {
        frame = 0;
        tick();
      });
    } else {
      timer = window.setTimeout(() => {
        timer = 0;
        tick();
      }, IDLE_CHECK_MS);
    }
  };
  const wake = () => {
    fastUntil = performance.now() + FAST_FOR_MS;
    if (timer) {
      clearTimeout(timer);
      timer = 0;
    }
    schedule();
  };
  /** A popup measures itself a moment after it mounts, so this looks twice. */
  const overlaysMoved = () => {
    readCovers();
    setTimeout(readCovers, 60);
    wake();
  };
  /** @param {PointerEvent} e */
  const onPointerMove = (e) => {
    if (e.buttons) wake();
  };
  const pressed = () => {
    wake();
    setTimeout(readCovers, 60);
  };
  const listening = { capture: true, passive: true };
  document.addEventListener("tb-overlays", overlaysMoved);
  document.addEventListener("pointerdown", pressed, listening);
  // A long press outlasts FAST_FOR_MS, and the click is what switches a tab.
  document.addEventListener("click", pressed, listening);
  document.addEventListener("pointermove", onPointerMove, listening);
  document.addEventListener("keydown", wake, listening);
  document.addEventListener("wheel", wake, listening);
  document.addEventListener("visibilitychange", wake);
  window.addEventListener("resize", wake);
  const sizes = new ResizeObserver(wake);
  sizes.observe(el);
  // Everything Radix opens is a new child of body.
  const portals = new MutationObserver(overlaysMoved);
  portals.observe(document.body, { childList: true });

  const tick = () => {
    if (stopped) return;
    schedule();
    if (pending || performance.now() < retryAt) return;

    const dpr = window.devicePixelRatio || 1;
    const looking = document.visibilityState === "visible" && laidOut(el);
    // A pane nobody can see has nothing to follow, so it drops back to the idle
    // check at once. Every key and wheel event wakes every mounted pane, and
    // without this each one then ran a frame loop for FAST_FOR_MS behind a
    // terminal being typed in. Being shown again resizes it, which wakes it.
    if (!looking) fastUntil = 0;
    let show = looking && !covered;
    let holes = [];
    let bounds = { x: 0, y: 0, width: 1, height: 1 };

    if (show && fullscreen) {
      bounds = {
        x: 0,
        y: 0,
        width: Math.round(window.innerWidth * dpr),
        height: Math.round(window.innerHeight * dpr),
      };
    } else if (show) {
      const r = el.getBoundingClientRect();
      const vis = visibleBox(el, r);
      if (vis.width < 1 || vis.height < 1) {
        // Nothing of it is on screen. This also covers a pane sitting in a
        // scrolled-away part of the canvas, which would otherwise keep painting
        // at its last bounds.
        show = false;
      } else {
        bounds = {
          x: Math.round(r.left * dpr),
          y: Math.round(r.top * dpr),
          width: Math.max(1, Math.round(r.width * dpr)),
          height: Math.max(1, Math.round(r.height * dpr)),
        };
        /** WEBVIEW-relative, because the region is subtracted from a rectangle
         *  the host builds at `(0, 0, bounds.width, bounds.height)` - a window
         *  region is in its own window's client coordinates, and the pane's
         *  webview is that window. The one-pixel bleed on each side hides the
         *  rounding seam. */
        /** @param {{left:number,top:number,width:number,height:number}} o */
        const cut = (o) => ({
          x: Math.floor((o.left - r.left) * dpr) - 1,
          y: Math.floor((o.top - r.top) * dpr) - 1,
          width: Math.ceil(o.width * dpr) + 2,
          height: Math.ceil(o.height * dpr) + 2,
        });

        // CROP RATHER THAN RESIZE when a pane is partly clipped. Shrinking the
        // bounds to the visible part would re-lay-out the page on every frame of
        // a canvas pan, so the webview keeps its real size and the hidden strips
        // are cut out of it instead - the same mechanism that carves out menus.
        const strips =
          vis.width < r.width - 0.5 || vis.height < r.height - 0.5
            ? [
                { left: r.left, top: r.top, width: vis.left - r.left, height: r.height },
                { left: vis.right, top: r.top, width: r.right - vis.right, height: r.height },
                { left: r.left, top: r.top, width: r.width, height: vis.top - r.top },
                { left: r.left, top: vis.bottom, width: r.width, height: r.bottom - vis.bottom },
              ].filter((s) => s.width > 0.5 && s.height > 0.5)
            : [];

        const all = [...strips, ...covers];
        if (all.length > 0) {
          if (canCutHoles()) holes = all.map(cut);
          // No window regions off Windows, so anything over the pane costs the
          // whole page rather than letting it paint outside itself.
          else show = false;
        }
      }
    }

    // NO WEBVIEW UNTIL SOMEONE LOOKS. A workspace restored with ten browser panes
    // in background tabs would otherwise load ten pages at launch, and a webview is
    // the most expensive thing this app makes. An agent asks for one with `wake`.
    if (!looking && !ready && !woken) return;

    const key = show
      ? `${bounds.x},${bounds.y},${bounds.width},${bounds.height}|${holes
          .map((h) => `${h.x},${h.y},${h.width},${h.height}`)
          .join(";")}`
      : "hidden";
    if (key === sent) return;
    sent = key;
    wake();
    // Only an http(s) address is handed over. It is used solely to CREATE the
    // webview and the host refuses anything else, so a pane whose live address
    // was an engine error page (`chrome-error://`) or a `blob:` could never be
    // created again: no webview, nothing for the address bar or the agent to
    // navigate, and a refusal on every retry. A blank page is always creatable.
    const url = getUrl();
    pending = ctx
      .invoke("browser_place", {
        paneId,
        url: isWebUrl(url) ? url : "",
        bounds,
        holes,
        visible: show,
        adopt: adoptions.get(paneId),
      })
      .then(() => {
        adoptions.delete(paneId);
        if (stopped) return;
        if (!ready) {
          ready = true;
          onReady();
        }
        onBoxChange?.();
      })
      .catch((err) => {
        // Clear the key so a later attempt retries rather than believing it has
        // already placed the page, and hold that attempt off; see `RETRY_MS`.
        sent = "";
        retryAt = performance.now() + RETRY_MS;
        onError(err);
      })
      .finally(() => {
        pending = null;
      });
  };
  schedule();

  return {
    // No `invalidate()` here, and there was one: nothing ever called it, and the
    // case its comment named cannot arise. A DPI change or a monitor swap moves
    // `devicePixelRatio`, the tick re-reads that every frame and the key is
    // built from PHYSICAL pixels, so the change re-places the pane on its own.
    /** Stop placing, and hand back the placement still in flight so a caller
     *  about to close this pane can wait for it. See `pending`. */
    /** @param {boolean} on */
    setFullscreen(on) {
      fullscreen = on;
      wake();
    },
    /** @param {boolean} on */
    setCovered(on) {
      covered = on;
      wake();
    },
    /** Create the webview even though the pane is off screen. */
    wake() {
      woken = true;
      wake();
    },
    /** The webview is gone: the next tick builds a new one and fires `onReady`
     *  again, which re-subscribes it. */
    reset() {
      sent = "";
      ready = false;
      wake();
    },
    stop() {
      stopped = true;
      clearInterval(overlayTimer);
      if (frame) cancelAnimationFrame(frame);
      clearTimeout(timer);
      sizes.disconnect();
      portals.disconnect();
      document.removeEventListener("tb-overlays", overlaysMoved);
      document.removeEventListener("pointerdown", pressed, listening);
      document.removeEventListener("click", pressed, listening);
      document.removeEventListener("pointermove", onPointerMove, listening);
      document.removeEventListener("keydown", wake, listening);
      document.removeEventListener("wheel", wake, listening);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("resize", wake);
      return pending;
    },
  };
}

/**
 * Tell the page how big it thinks it is.
 *
 * THIS IS WHAT MAKES THE CANVAS WORK, and it is the one thing the old design
 * could not do at all. The canvas view scales every pane with one CSS
 * `transform`, and a transform does not touch layout - so at 40% zoom the pane's
 * layout box is unchanged while its on-screen box is 40% of it. A webview placed
 * at the on-screen box lays the page out for a 360px viewport and hands back a
 * phone layout, which is not what "zoomed out" means anywhere else in the app.
 *
 * TWO WAYS TO DO IT, and the platform decides:
 *
 *  - WITH CDP (Windows): `Emulation.setDeviceMetricsOverride` separates layout
 *    from rasterisation. The page lays out at the pane's LOGICAL size and
 *    rasterises at the on-screen scale, so a canvas-zoomed page is the page you
 *    would see at 100%, just smaller, and no responsive breakpoint moves.
 *  - WITHOUT IT (macOS, Linux): `browser_zoom`, which is browser zoom, so the
 *    CSS viewport really does widen as the factor drops and a responsive site
 *    may re-lay-out. Visibly worse, still far better than a phone layout, and it
 *    is the only lever those backends give.
 *
 * TWO SCALES, ONE OVERRIDE, and they mean opposite things. The canvas scale is
 * WHERE the pane is drawn: shrinking it must not change what the page thinks it
 * is, or panning the canvas would re-lay-out every site on it. The user's zoom
 * is the opposite - it is a request to change what the page thinks it is, which
 * is exactly a narrower CSS viewport with bigger pixels. So the canvas scale
 * only ever touches `deviceScaleFactor`, while zoom divides the viewport AND
 * multiplies the raster, which is what "150%" means in any browser.
 *
 * @param {string} paneId
 * @param {HTMLElement} el
 * @param {{ value: string }} sentKeyRef
 * @param {number} [zoom] The user's zoom, 1 = 100%.
 */
export function syncMetrics(paneId, el, sentKeyRef, zoom = 1) {
  const boxWidth = Math.max(1, Math.round(el.clientWidth));
  const boxHeight = Math.max(1, Math.round(el.clientHeight));
  const dpr = window.devicePixelRatio || 1;
  // `clientWidth` is the LAYOUT width and the rect is the ON-SCREEN width, so
  // their ratio is exactly the canvas transform.
  const onScreen = el.getBoundingClientRect().width || boxWidth;
  // A layout box of 1195.05 next to a clientWidth of 1195 is not a canvas zoom, and
  // passing the ratio on rastered the whole page at a scale of 1.00004.
  const measured = onScreen / boxWidth;
  const scale = Math.abs(measured - 1) < 0.01 ? 1 : measured;
  const z = zoom > 0 ? zoom : 1;
  // The viewport the PAGE gets. At 200% it is half the pane, which is why twice
  // as much of the page fits into each CSS pixel of it.
  const width = Math.max(1, Math.round(boxWidth / z));
  const height = Math.max(1, Math.round(boxHeight / z));
  // UNSCALED, THE PAGE GETS THE WEBVIEW ITSELF. An override is only for a page that must
  // lay out at another size than it is drawn, and it pins the viewport to a number that
  // lags a resize by a tick, while the engine's own viewport is the pane by definition.
  const native = scale === 1 && z === 1;
  const key = native ? "native" : `${width}x${height}@${(scale * z).toFixed(3)}x${dpr}`;
  if (key === sentKeyRef.value) return;
  sentKeyRef.value = key;

  const failed = () => {
    // A pane whose webview is not up yet. Clearing the key makes the next change
    // retry rather than believing it already applied.
    sentKeyRef.value = "";
  };

  if (!canCutHoles()) {
    void ctx.invoke("browser_zoom", { paneId, factor: scale * z }).catch(failed);
    return;
  }
  void import("./cdp.js")
    .then(({ cdp }) =>
      native
        ? cdp(paneId, "Emulation.clearDeviceMetricsOverride")
        : cdp(paneId, "Emulation.setDeviceMetricsOverride", {
            width,
            height,
            deviceScaleFactor: scale * z * dpr,
            mobile: false,
          }),
    )
    .catch(failed);
}
