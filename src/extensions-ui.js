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

import { evaluate } from "./cdp.js";
import { ctx, openPaneAt } from "./runtime.js";

/** A link or id for a Chrome Web Store listing, read off a page's address. */
const STORE_PAGE = /^https:\/\/chromewebstore\.google\.com\/detail\/(?:[^/]+\/)?([a-p]{32})/;

/** @param {string} url @returns {string} The extension id, or empty. */
export const storeIdOf = (url) => STORE_PAGE.exec(url || "")?.[1] ?? "";

/** @param {unknown} err */
const message = (err) => (err instanceof Error ? err.message : String(err));

/**
 * @param {string} paneId
 * @param {{ icon: (name: string, size?: number) => SVGElement,
 *           button: Function,
 *           anchorEl: () => HTMLElement,
 *           panel: HTMLElement,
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

  /** Replace the list with what is installed now. */
  async function paint() {
    const all = /** @type {any[]} */ (await ctx.invoke("browser_ext_list").catch(() => []));
    list.replaceChildren();
    if (!all.length) {
      const empty = document.createElement("div");
      empty.className = "tb-ext-empty";
      empty.textContent = "No extensions yet.";
      list.appendChild(empty);
    }
    for (const ext of all) list.appendChild(row(ext));
  }

  /** @param {any} ext */
  function row(ext) {
    const el = document.createElement("div");
    el.className = "tb-ext-row";
    if (!ext.enabled) el.classList.add("tb-ext-off");

    const open = document.createElement("button");
    open.type = "button";
    open.className = "tb-ext-open";
    open.setAttribute("role", "menuitem");
    open.title = ext.popup || ext.clickable
      ? `Open ${ext.name}`
      : `${ext.name} has no button. It works on the page by itself.`;
    open.disabled = !ext.enabled || !(ext.popup || ext.clickable);
    if (ext.icon) {
      const img = document.createElement("img");
      img.src = ext.icon;
      img.alt = "";
      img.width = 16;
      img.height = 16;
      open.appendChild(img);
    } else {
      open.appendChild(icon("puzzle", 14));
    }
    const name = document.createElement("span");
    name.textContent = ext.name;
    open.appendChild(name);
    open.onclick = () => void openPopup(ext);
    el.appendChild(open);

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
      },
      { size: 12 },
    );
    const remove = button("x", `Remove ${ext.name}`, async () => {
      await ctx.invoke("browser_ext_remove", { id: ext.id }).catch((err) => say(message(err)));
      void paint();
    }, { size: 12 });
    el.append(settings, toggle, remove);
    return el;
  }

  /** Whether this pane's popup is up. A click or a key in the app closes it: it is a
   *  surface over the page, and it may never have had the focus to lose. */
  let popupOpen = false;
  const closePopup = () => {
    if (!popupOpen) return;
    popupOpen = false;
    document.removeEventListener("pointerdown", closePopup, true);
    document.removeEventListener("keydown", closePopup, true);
    void ctx.invoke("browser_ext_popup_close").catch(() => {});
  };

  /** @param {any} ext */
  async function openPopup(ext) {
    if (!ext.popup) {
      ui.onClose();
      await ctx
        .invoke("browser_ext_click", { paneId, id: ext.id })
        .catch((err) => void ctx.logger?.warn?.(`extension click: ${message(err)}`));
      return;
    }
    // Measured before the panel closes: it is what the popup hangs off.
    const dpr = window.devicePixelRatio || 1;
    const box = ui.anchorEl().getBoundingClientRect();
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
export const PICKER_SCRIPT = `(() => {
  const slot = { done: false, value: null };
  ${PICK_SLOT} = slot;
  const resolve = (value) => { slot.value = value; slot.done = true; };
  const box = document.createElement("div");
  box.style.cssText = "position:fixed;z-index:2147483647;pointer-events:none;background:rgba(220,38,38,.25);outline:2px solid #dc2626;display:none";
  document.documentElement.appendChild(box);
  let target = null;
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
  const done = (value) => {
    clearTimeout(timer);
    for (const [name, fn] of handlers) removeEventListener(name, fn, true);
    box.remove();
    resolve(value);
  };
  const eat = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };
  const handlers = [
    ["mousemove", (e) => {
      target = document.elementFromPoint(e.clientX, e.clientY);
      if (!target || target === document.documentElement || target === document.body) { box.style.display = "none"; return; }
      const r = target.getBoundingClientRect();
      box.style.cssText += ";display:block;left:" + r.left + "px;top:" + r.top + "px;width:" + r.width + "px;height:" + r.height + "px";
    }],
    ["click", (e) => { eat(e); done(target && target !== document.body ? selectorOf(target) : null); }],
    ["mousedown", eat],
    ["mouseup", eat],
    ["keydown", (e) => { if (e.key === "Escape") { eat(e); done(null); } }],
  ];
  for (const [name, fn] of handlers) addEventListener(name, fn, true);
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
  await evaluate(paneId, PICKER_SCRIPT);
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

/** @param {string} selector Hide it now, without a reload. */
export const hideNowScript = (selector) => `(() => {
  const key = Symbol.for("tedi.hide");
  const sheet = globalThis[key] ?? (globalThis[key] = new CSSStyleSheet());
  if (!document.adoptedStyleSheets.includes(sheet)) document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  try { sheet.insertRule(${JSON.stringify(selector)} + "{display:none!important}", sheet.cssRules.length); } catch {}
})()`;
