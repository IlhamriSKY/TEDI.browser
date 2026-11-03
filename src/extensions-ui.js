// The pane's Chrome extensions panel, and the site controls for the blocker.
//
// A LIST, BECAUSE THERE IS NO TOOLBAR API. WebView2 runs extensions but draws none of
// their buttons, so this panel is where they live: click one for its popup, and its
// settings, on/off and remove sit beside it. It is `role="menu"` like the overflow
// menu, which is what makes the placement loop cut it a hole in the page.
//
// NOTHING INSTALLS WITHOUT A LOOK. A package is downloaded and unpacked to one side
// first, and what it asks for is shown here. Only the Install button installs it, so
// neither a page nor an agent driving the browser tool can get one in on its own.

import { cdp, evaluate } from "./cdp.js";
import { ctx, openPaneAt } from "./runtime.js";

/** A link or id for a Chrome Web Store listing, read off a page's address. */
const STORE_PAGE = /^https:\/\/chromewebstore\.google\.com\/detail\/(?:[^/]+\/)?([a-p]{32})/;

/** @param {string} url @returns {string} The extension id, or empty. */
export const storeIdOf = (url) => STORE_PAGE.exec(url || "")?.[1] ?? "";

/** @param {unknown} err */
const message = (err) => (err instanceof Error ? err.message : String(err));

/** Extensions pinned to the toolbar, in the order they were pinned. */
const PINS_KEY = "pinnedExtensions";
/** Long enough for a slow click on a pin, short enough not to eat a real reopen. */
const TOGGLE_MS = 400;
/** One redraw per open pane. */
const pinListeners = new Set();

async function readPins() {
  const pins = await ctx.storage.get(PINS_KEY).catch(() => null);
  return Array.isArray(pins) ? pins.filter((id) => typeof id === "string") : [];
}

/** What a pinned extension's button should say about the page in this window. */
const BADGE_SCRIPT = (windowId) => `(async () => {
  const [tab] = await chrome.tabs.query({ active: true, windowId: ${windowId} });
  const on = tab ? { tabId: tab.id } : {};
  const [text, color, title] = await Promise.all([
    chrome.action.getBadgeText(on),
    chrome.action.getBadgeBackgroundColor(on),
    chrome.action.getTitle(on),
  ]);
  return JSON.stringify({ text, color, title });
})()`;

/** How long after a page settles to look: when it stops loading, and again for an
 *  extension that counts as it goes. */
const BADGE_AFTER_MS = [1200, 5000];

const repaintPins = () => {
  for (const paint of pinListeners) void paint();
};

/** @param {string} id @param {boolean} pinned */
async function setPinned(id, pinned) {
  const pins = await readPins();
  const next = pins.filter((p) => p !== id);
  await ctx.storage.set(PINS_KEY, pinned ? [...next, id] : next);
  repaintPins();
}

/**
 * @param {string} paneId
 * @param {{ icon: (name: string, size?: number) => SVGElement,
 *           button: Function,
 *           anchorEl: () => HTMLElement,
 *           panel: HTMLElement,
 *           pins: HTMLElement,
 *           onClose: () => void }} ui
 */
export function createExtensionsPanel(paneId, ui) {
  const { panel, icon, button } = ui;
  const list = document.createElement("div");
  list.className = "tb-ext-list";
  const note = document.createElement("div");
  note.className = "tb-ext-note";
  note.hidden = true;
  const review = document.createElement("div");
  review.className = "tb-ext-review";
  review.hidden = true;

  const input = document.createElement("input");
  input.className = "tb-url tb-ext-input";
  input.placeholder = "Chrome Web Store link or id";
  input.spellcheck = false;
  input.setAttribute("aria-label", "Chrome Web Store link or id");
  const addRow = document.createElement("div");
  addRow.className = "tb-ext-add";
  const addBtn = document.createElement("button");
  addBtn.type = "button";
  addBtn.className = "tb-ext-action";
  addBtn.textContent = "Add";
  addRow.append(input, addBtn);

  const updateBtn = document.createElement("button");
  updateBtn.type = "button";
  updateBtn.className = "tb-menu-item";
  updateBtn.textContent = "Check for updates";

  panel.append(list, note, review, addRow, updateBtn);

  /** @param {string} [text] */
  const say = (text) => {
    note.textContent = text ?? "";
    note.hidden = !text;
  };

  /** @param {any} ext @param {number} size */
  const extIcon = (ext, size) => {
    if (!ext.icon) return icon("puzzle", size);
    const img = document.createElement("img");
    img.src = ext.icon;
    img.alt = "";
    img.width = size;
    img.height = size;
    return img;
  };

  /** Redraw the buttons on the toolbar. Every pane shares one list. */
  async function paintPins() {
    const [all, pinned] = await Promise.all([
      /** @type {Promise<any[]>} */ (ctx.invoke("browser_ext_list").catch(() => [])),
      readPins(),
    ]);
    ui.pins.replaceChildren(
      ...pinned.flatMap((id) => {
        const ext = all.find((e) => e.id === id);
        if (!ext?.enabled) return [];
        const pin = button("puzzle", ext.name, () => void openPopup(ext, pin));
        pin.replaceChildren(extIcon(ext, 14));
        pin.classList.add("tb-pin");
        pin.dataset.ext = ext.id;
        return [pin];
      }),
    );
    readBadgesSoon();
  }

  /**
   * Ask each pinned extension's worker what its button says.
   *
   * NO HIDDEN PAGE PER EXTENSION, which is what a badge usually costs: the worker is
   * already a DevTools target, so reading it adds no renderer. A worker that is asleep
   * cannot be asked, but one that is asleep has not changed anything either, so its
   * last answer stands.
   */
  async function readBadges() {
    const pins = /** @type {HTMLElement[]} */ ([...ui.pins.children]);
    if (!pins.length || !ui.pins.checkVisibility?.({ visibilityProperty: true })) return;
    const [{ targetInfos = [] }, { windowId }] = await Promise.all([
      cdp(paneId, "Target.getTargets"),
      cdp(paneId, "Browser.getWindowForTarget"),
    ]);
    for (const pin of pins) {
      const target = targetInfos.find(
        (t) =>
          t.type === "service_worker" && t.url.startsWith(`chrome-extension://${pin.dataset.ext}/`),
      );
      if (!target) continue;
      const { sessionId } = await cdp(paneId, "Target.attachToTarget", {
        targetId: target.targetId,
        flatten: true,
      });
      try {
        const res = await cdp(
          paneId,
          "Runtime.evaluate",
          { expression: BADGE_SCRIPT(windowId), returnByValue: true, awaitPromise: true },
          sessionId,
        );
        if (res?.result?.value) paintBadge(pin, JSON.parse(res.result.value));
      } finally {
        await cdp(paneId, "Target.detachFromTarget", { sessionId }).catch(() => {});
      }
    }
  }

  /** @param {HTMLElement} pin @param {{ text: string, color: number[], title: string }} state */
  function paintBadge(pin, { text, color, title }) {
    let badge = /** @type {HTMLElement | null} */ (pin.querySelector(".tb-pin-badge"));
    if (!text) {
      badge?.remove();
    } else {
      if (!badge) {
        badge = document.createElement("span");
        badge.className = "tb-pin-badge";
        pin.appendChild(badge);
      }
      badge.textContent = text.slice(0, 4);
      if (Array.isArray(color)) {
        const [r, g, b] = color;
        badge.style.background = `rgb(${r} ${g} ${b})`;
      }
    }
    if (title) {
      pin.dataset.tooltip = title;
      pin.setAttribute("aria-label", text ? `${title} (${text})` : title);
    }
  }

  /** @type {ReturnType<typeof setTimeout>[]} */
  let badgeTimers = [];
  function readBadgesSoon() {
    for (const timer of badgeTimers) clearTimeout(timer);
    badgeTimers = BADGE_AFTER_MS.map((ms) =>
      setTimeout(() => void readBadges().catch(() => {}), ms),
    );
  }
  pinListeners.add(paintPins);

  /** Replace the list with what is installed now. */
  async function paint() {
    const all = /** @type {any[]} */ (await ctx.invoke("browser_ext_list").catch(() => []));
    const pinned = await readPins();
    list.replaceChildren();
    if (!all.length) {
      const empty = document.createElement("div");
      empty.className = "tb-ext-empty";
      empty.textContent = "No extensions yet.";
      list.appendChild(empty);
    }
    for (const ext of all) list.appendChild(row(ext, pinned.includes(ext.id)));
  }

  /** @param {any} ext @param {boolean} pinned */
  function row(ext, pinned) {
    const el = document.createElement("div");
    el.className = "tb-ext-row";
    if (!ext.enabled) el.classList.add("tb-ext-off");

    const open = document.createElement("button");
    open.type = "button";
    open.className = "tb-ext-open";
    open.setAttribute("role", "menuitem");
    open.dataset.tooltip = ext.popup || ext.clickable
      ? `Open ${ext.name}`
      : `${ext.name} has no button. It works on the page by itself.`;
    open.setAttribute("aria-description", open.dataset.tooltip);
    open.disabled = !ext.enabled || !(ext.popup || ext.clickable);
    open.appendChild(extIcon(ext, 16));
    const name = document.createElement("span");
    name.textContent = ext.name;
    open.appendChild(name);
    open.onclick = () => void openPopup(ext);
    el.appendChild(open);

    const pin = button(
      pinned ? "pin-off" : "pin",
      pinned ? `Unpin ${ext.name} from the toolbar` : `Pin ${ext.name} to the toolbar`,
      async () => {
        await setPinned(ext.id, !pinned);
        void paint();
      },
      { size: 12 },
    );
    pin.classList.toggle("tb-on", pinned);
    // A button that can never do anything has no business on the toolbar.
    pin.disabled = !ext.enabled || !(ext.popup || ext.clickable);

    const settings = button("settings", `${ext.name} settings`, () => {
      ui.onClose();
      void openPaneAt(ext.options).catch((err) => say(message(err)));
    }, { size: 12 });
    settings.disabled = !ext.enabled || !ext.options;
    const toggle = button(
      ext.enabled ? "shield-check" : "shield-off",
      ext.enabled ? `Turn ${ext.name} off` : `Turn ${ext.name} on`,
      async () => {
        await ctx
          .invoke("browser_ext_set_enabled", { id: ext.id, enabled: !ext.enabled })
          .catch((err) => say(message(err)));
        void paint();
        repaintPins();
      },
      { size: 12 },
    );
    const remove = button("x", `Remove ${ext.name}`, async () => {
      await ctx.invoke("browser_ext_remove", { id: ext.id }).catch((err) => say(message(err)));
      await setPinned(ext.id, false);
      void paint();
    }, { size: 12 });
    el.append(pin, settings, toggle, remove);
    return el;
  }

  /** Whether this pane's popup is up. A click or a key in the app closes it: it is a
   *  surface over the page, and it may never have had the focus to lose. */
  let popupOpen = false;
  /** Which popup is up, and which one a press just closed. That press is also the
   *  click on its own pin, which would otherwise open it straight back up. */
  let popupId = "";
  let closedId = "";
  let closedAt = 0;
  const closePopup = () => {
    if (!popupOpen) return;
    popupOpen = false;
    closedId = popupId;
    closedAt = Date.now();
    readBadgesSoon();
    document.removeEventListener("pointerdown", closePopup, true);
    document.removeEventListener("keydown", closePopup, true);
    void ctx.invoke("browser_ext_popup_close").catch(() => {});
  };

  /** @param {any} ext @param {HTMLElement} [anchorEl] What it hangs off. */
  async function openPopup(ext, anchorEl = ui.anchorEl()) {
    if (closedId === ext.id && Date.now() - closedAt < TOGGLE_MS) {
      closedId = "";
      return;
    }
    if (!ext.popup) {
      ui.onClose();
      await ctx
        .invoke("browser_ext_click", { paneId, id: ext.id })
        .catch((err) => void ctx.logger?.warn?.(`extension click: ${message(err)}`));
      return;
    }
    // Measured before the panel closes: it is what the popup hangs off.
    const dpr = window.devicePixelRatio || 1;
    const box = anchorEl.getBoundingClientRect();
    const anchor = {
      right: Math.round(box.right * dpr),
      top: Math.round(box.bottom * dpr),
      maxWidth: Math.round((window.innerWidth - 8) * dpr),
      maxHeight: Math.round((window.innerHeight - box.bottom - 8) * dpr),
      scale: dpr,
    };
    ui.onClose();
    try {
      await ctx.invoke("browser_ext_popup", { paneId, url: ext.popup, anchor });
      popupOpen = true;
      popupId = ext.id;
      document.addEventListener("pointerdown", closePopup, true);
      document.addEventListener("keydown", closePopup, true);
    } catch (err) {
      ctx.logger?.warn?.(`extension popup: ${message(err)}`);
    }
  }

  /** Fetch a package and show what it asks for. @param {string} target @param {string} [installed] */
  async function prepare(target, installed) {
    say("Downloading from the Chrome Web Store...");
    review.hidden = true;
    let found;
    try {
      found = await ctx.invoke("browser_ext_prepare", { input: target, installed });
    } catch (err) {
      say(message(err));
      return false;
    }
    if (!found) {
      say("");
      return false;
    }
    say("");
    showReview(/** @type {any} */ (found));
    return true;
  }

  /** @param {any} pkg */
  function showReview(pkg) {
    review.replaceChildren();
    const title = document.createElement("div");
    title.className = "tb-ext-title";
    title.textContent = `${pkg.name} ${pkg.version}`;
    review.appendChild(title);
    if (pkg.description) {
      const text = document.createElement("div");
      text.className = "tb-ext-desc";
      text.textContent = pkg.description;
      review.appendChild(text);
    }
    const asks = document.createElement("div");
    asks.className = "tb-ext-desc";
    const sites = pkg.hosts.some((h) => h === "<all_urls>" || h.includes("*://*/"))
      ? "every site you visit"
      : pkg.hosts.length
        ? pkg.hosts.slice(0, 6).join(", ") + (pkg.hosts.length > 6 ? ", ..." : "")
        : "no sites";
    asks.textContent =
      `Can read and change: ${sites}.` +
      (pkg.permissions.length ? ` Also asks for: ${pkg.permissions.join(", ")}.` : "");
    review.appendChild(asks);

    const row = document.createElement("div");
    row.className = "tb-ext-add";
    const install = document.createElement("button");
    install.type = "button";
    install.className = "tb-ext-action";
    install.textContent = "Install";
    install.onclick = async () => {
      install.disabled = true;
      try {
        await ctx.invoke("browser_ext_install", { id: pkg.id });
        review.hidden = true;
        input.value = "";
        say(`${pkg.name} is installed. Reload a page for it to take effect.`);
        void paint();
      } catch (err) {
        say(message(err));
        install.disabled = false;
      }
    };
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "tb-ext-action tb-ext-quiet";
    cancel.textContent = "Cancel";
    cancel.onclick = () => {
      review.hidden = true;
    };
    row.append(install, cancel);
    review.appendChild(row);
    review.hidden = false;
  }

  addBtn.onclick = () => {
    if (input.value.trim()) void prepare(input.value);
  };
  input.onkeydown = (e) => {
    if (e.key === "Enter" && input.value.trim()) void prepare(input.value);
  };

  updateBtn.onclick = async () => {
    const all = /** @type {any[]} */ (await ctx.invoke("browser_ext_list").catch(() => []));
    for (const ext of all) {
      if (!ext.fromStore || !ext.version) continue;
      say(`Checking ${ext.name}...`);
      // Stops at the first one with something new: a review is one at a time.
      if (await prepare(ext.id, ext.version)) return;
    }
    say("Everything is up to date.");
  };

  return {
    paint,
    prepare,
    closePopup,
    paintPins,
    readBadgesSoon,
    dispose() {
      for (const timer of badgeTimers) clearTimeout(timer);
      pinListeners.delete(paintPins);
      closePopup();
    },
    reset() {
      say("");
      review.hidden = true;
    },
  };
}

/**
 * Where the blocker's per-site decisions are kept, and how they reach the host.
 * `ctx.storage` is per extension, so every pane shares them and they survive a restart.
 */
const PAUSED_KEY = "blockerPaused";
const HIDES_KEY = "blockerHides";

async function readRules() {
  const paused = await ctx.storage.get(PAUSED_KEY).catch(() => null);
  const hides = await ctx.storage.get(HIDES_KEY).catch(() => null);
  return {
    paused: Array.isArray(paused) ? paused : [],
    hides: hides && typeof hides === "object" ? /** @type {Record<string, string[]>} */ (hides) : {},
  };
}

/** Push the setting and the per-site rules to the host. */
export async function sendBlockerRules() {
  const [enabled, rules] = await Promise.all([
    ctx.settings.get("adBlock").catch(() => true),
    readRules(),
  ]);
  await ctx
    .invoke("browser_blocker", { enabled: enabled !== false, ...rules })
    .catch(() => {});
}

/** @param {string} host */
export async function isPaused(host) {
  return (await readRules()).paused.includes(host);
}

/** @param {string} host */
export async function togglePaused(host) {
  const { paused } = await readRules();
  const next = paused.includes(host) ? paused.filter((h) => h !== host) : [...paused, host];
  await ctx.storage.set(PAUSED_KEY, next);
  await sendBlockerRules();
}

/** @param {string} host */
export async function hiddenCount(host) {
  return (await readRules()).hides[host]?.length ?? 0;
}

/** @param {string} host @param {string} selector */
export async function addHide(host, selector) {
  const { hides } = await readRules();
  const mine = hides[host] ?? [];
  if (!mine.includes(selector)) await ctx.storage.set(HIDES_KEY, { ...hides, [host]: [...mine, selector] });
  await sendBlockerRules();
}

/** @param {string} host */
export async function clearHides(host) {
  const { hides } = await readRules();
  const { [host]: _gone, ...rest } = hides;
  await ctx.storage.set(HIDES_KEY, rest);
  await sendBlockerRules();
}

/**
 * Starts the picker in the page: the page's own handlers are held off while it is up,
 * and it ends itself on Escape, on a click, or after two minutes.
 *
 * IT LEAVES ITS ANSWER IN A SLOT rather than settling a promise someone awaits, because
 * a DevTools call has a 30 second deadline and choosing can take longer than that.
 */
const PICK_SLOT = 'globalThis[Symbol.for("tedi.pick")]';
/** Where the picked element waits for whoever asked. Apart from the slot, because the
 *  slot is read with JSON.stringify and a framework's element does not survive that. */
export const PICKED_ELEMENT = 'globalThis[Symbol.for("tedi.picked")]';

/** The app's primary colour, spelled so a page can draw it: a page has none of the
 *  app's variables, and a theme decides whether this is a hex or an oklch(). */
function themeColor(name, fallback) {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value && CSS.supports("color", value) ? value : fallback;
}

/** @param {string} color @param {string} ink The text colour that reads on it. */
export const pickerScript = (color, ink) => `(() => {
  ${PICK_SLOT}?.cancel?.();
  const color = ${JSON.stringify(color)};
  const ink = ${JSON.stringify(ink)};
  const slot = { done: false, value: null };
  ${PICK_SLOT} = slot;
  const resolve = (value) => { slot.value = value; slot.done = true; };
  const box = document.createElement("div");
  box.style.cssText = "position:fixed;z-index:2147483647;pointer-events:none;box-sizing:border-box;display:none;transition:left .08s,top .08s,width .08s,height .08s";
  box.style.border = "1px solid " + color;
  box.style.background = "color-mix(in srgb, " + color + " 12%, transparent)";
  const label = document.createElement("div");
  label.style.cssText = "position:fixed;z-index:2147483647;pointer-events:none;display:none;padding:0 6px;font:11px/16px ui-monospace,Consolas,monospace;white-space:nowrap";
  label.style.background = color;
  label.style.color = ink;
  document.documentElement.append(box, label);
  let target = null;
  /** Where ArrowUp came from, so ArrowDown can go back. */
  const trail = [];
  const selectorOf = (el) => {
    const parts = [];
    for (let node = el; node && node.nodeType === 1 && node !== document.documentElement; node = node.parentElement) {
      if (node.id && /^[A-Za-z][\\w-]*$/.test(node.id) && document.querySelectorAll("#" + node.id).length === 1) {
        parts.unshift("#" + node.id);
        break;
      }
      let part = node.localName;
      const names = [...node.classList].filter((c) => /^[A-Za-z_][\\w-]*$/.test(c)).slice(0, 2);
      if (names.length) part += "." + names.join(".");
      const parent = node.parentElement;
      if (parent && [...parent.children].filter((c) => c.matches(part)).length > 1) {
        part += ":nth-child(" + ([...parent.children].indexOf(node) + 1) + ")";
      }
      parts.unshift(part);
    }
    return parts.join(" > ");
  };
  const paint = () => {
    if (!target || target === document.documentElement || target === document.body) {
      box.style.display = label.style.display = "none";
      return;
    }
    const r = target.getBoundingClientRect();
    Object.assign(box.style, { display: "block", left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px" });
    const first = [...target.classList][0];
    label.textContent = target.localName + (target.id ? "#" + target.id : first ? "." + first : "") + "  " + Math.round(r.width) + "\u00d7" + Math.round(r.height);
    label.style.display = "block";
    label.style.left = Math.max(0, Math.min(r.left, innerWidth - label.offsetWidth)) + "px";
    label.style.top = (r.top >= 16 ? r.top - 16 : r.top) + "px";
  };
  const done = (value) => {
    clearTimeout(timer);
    for (const [name, fn] of handlers) removeEventListener(name, fn, true);
    box.remove();
    label.remove();
    resolve(value);
  };
  const choose = () => {
    const hit = target && target !== document.body && target !== document.documentElement ? target : null;
    ${PICKED_ELEMENT} = hit;
    done(hit ? selectorOf(hit) : null);
  };
  const eat = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };
  const handlers = [
    ["mousemove", (e) => {
      let hit = document.elementFromPoint(e.clientX, e.clientY);
      while (hit?.shadowRoot) {
        const inner = hit.shadowRoot.elementFromPoint(e.clientX, e.clientY);
        if (!inner || inner === hit) break;
        hit = inner;
      }
      if (hit === target || trail.includes(hit)) return;
      trail.length = 0;
      target = hit;
      paint();
    }],
    ["scroll", paint],
    ["click", (e) => { eat(e); choose(); }],
    ["mousedown", eat],
    ["mouseup", eat],
    ["keydown", (e) => {
      if (e.key === "Escape") { eat(e); done(null); }
      else if (e.key === "Enter") { eat(e); choose(); }
      else if (e.key === "ArrowUp" && target?.parentElement && target.parentElement !== document.documentElement) {
        eat(e);
        trail.push(target);
        target = target.parentElement;
        paint();
      } else if (e.key === "ArrowDown" && trail.length) {
        eat(e);
        target = trail.pop();
        paint();
      }
    }],
  ];
  for (const [name, fn] of handlers) addEventListener(name, fn, true);
  slot.cancel = () => done(null);
  const timer = setTimeout(() => done(null), 120000);
})()`;

/**
 * Run the picker and answer with a selector for what was chosen, or null. Asks every
 * quarter second, and only while the picker is up. A page that navigated away took the
 * slot with it, which reads as a cancel.
 *
 * @param {string} paneId
 * @returns {Promise<string | null>}
 */
export async function pickElement(paneId) {
  await evaluate(paneId, pickerScript(themeColor("--primary", "#3b82f6"), themeColor("--primary-foreground", "#fff")));
  const giveUpAt = Date.now() + 125_000;
  while (Date.now() < giveUpAt) {
    await new Promise((r) => setTimeout(r, 250));
    const raw = await evaluate(paneId, `JSON.stringify(${PICK_SLOT} ?? null)`).catch(() => null);
    const slot = JSON.parse(raw || "null");
    if (!slot) return null;
    if (slot.done) return typeof slot.value === "string" && slot.value ? slot.value : null;
  }
  return null;
}

/** Stop a pick that is running. @param {string} paneId */
export const cancelPick = (paneId) => evaluate(paneId, `${PICK_SLOT}?.cancel?.()`).catch(() => {});

/** @param {string} selector Hide it now, without a reload. */
export const hideNowScript = (selector) => `(() => {
  const key = Symbol.for("tedi.hide");
  const sheet = globalThis[key] ?? (globalThis[key] = new CSSStyleSheet());
  if (!document.adoptedStyleSheets.includes(sheet)) document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  try { sheet.insertRule(${JSON.stringify(selector)} + "{display:none!important}", sheet.cssRules.length); } catch {}
})()`;
