// Show the AI part of a page: point at it, and it lands in the composer as a chip
// with a picture, the way an editor selection does. Nothing is sent until the user
// sends it, and the chip says what will go.
//
// WHAT GOES IS WHAT FINDS THE CODE, and little else, because all of it is re-sent on
// every step of the conversation. A framework's dev build names the component and its
// file. The rules that matched name the stylesheet. Otherwise the id, label and text
// are what a search of the project can find, and the host runs that search.

import { cdp, evaluate } from "./cdp.js";
import { cancelPick, pickElement, PICKED_ELEMENT } from "./extensions-ui.js";
import { ctx, isLocalUrl, panes } from "./runtime.js";

const MAX_TEXT = 1_200;
const MAX_HTML = 2_500;
const MAX_RULES = 6;
const MAX_TERMS = 5;
/** Paid for in model context, not in pixels on screen. */
const MAX_IMAGE_EDGE = 1024;

/**
 * What the page knows about one element. Runs in the page's own world, because a
 * framework's expando properties cannot be seen from an isolated one, so everything
 * it returns is page-authored data and the host marks it as such.
 *
 * @param {string} find An expression for the element.
 */
const describeScript = (find) => `(() => {
  const el = ${find};
  if (!el || !el.isConnected) return null;
  const attempt = (fn) => { try { fn(); } catch {} };

  const source = { file: "", components: [] };
  const found = (name, file) => {
    if (name && /^[A-Z][A-Za-z0-9]{2,}/.test(name) && !/(Provider|Context|Boundary|Router|Suspense|Fragment)$/.test(name)
      && !source.components.includes(name) && source.components.length < 5) source.components.push(name);
    if (file && !source.file) source.file = String(file);
  };
  attempt(() => {
    const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$"));
    for (let f = key && el[key], left = 200; f && left > 0; f = f.return, left--) {
      const t = f.type;
      const name = typeof t === "function" ? t.displayName || t.name
        : t && typeof t === "object" ? t.displayName || t.render?.displayName || t.render?.name || t.type?.displayName || t.type?.name : "";
      const s = f._debugSource;
      const stack = !s && !source.file && name
        ? /\\/((?:src|app|pages|components|resources)\\/[^\\s:?)]+)(?:\\?[^:\\s)]*)?:(\\d+)/.exec(f._debugStack?.stack ?? "") : null;
      found(name, s ? s.fileName + ":" + s.lineNumber : stack ? stack[1] + ":" + stack[2] : "");
    }
  });
  attempt(() => {
    let n = el;
    while (n && !n.__vueParentComponent && !n.__vue__) n = n.parentElement;
    for (let c = n?.__vueParentComponent; c; c = c.parent) found(c.type?.__name || c.type?.name, c.type?.__file);
    for (let c = n?.__vue__; c; c = c.$parent) found(c.$options?.name, c.$options?.__file);
  });
  attempt(() => {
    let n = el;
    while (n && !n.__svelte_meta) n = n.parentElement;
    const loc = n?.__svelte_meta?.loc;
    if (loc) found("", loc.file + ":" + loc.line);
  });
  attempt(() => found(window.ng?.getOwningComponent?.(el)?.constructor?.name, ""));
  attempt(() => {
    const d = el.closest("[data-source],[data-insp-path],[data-v-inspector],[data-inspector-relative-path]")?.dataset;
    if (d) found("", d.source || d.inspPath || d.vInspector || d.inspectorRelativePath + (d.inspectorLine ? ":" + d.inspectorLine : ""));
  });

  // Newest last, the way the cascade reads, and only what can be seen: a sheet from
  // another origin refuses to be read.
  const rules = [];
  let left = 20000;
  const walk = (list, file) => {
    for (const r of list) {
      if (--left < 0) return;
      if (r.selectorText) {
        attempt(() => {
          if (r.selectorText.length > 1 && el.matches(r.selectorText)) rules.push({ selector: r.selectorText.slice(0, 120), css: r.style.cssText.slice(0, 160), file });
        });
      } else if (r.cssRules) walk(r.cssRules, file);
    }
  };
  for (const sheet of document.styleSheets) {
    attempt(() => walk(sheet.cssRules, sheet.href ? new URL(sheet.href).pathname : "inline"));
  }

  // The markup, cut down to what describes it. A comment or a hidden node is text no
  // user saw, which is where a page would put words meant for a model.
  const copy = el.cloneNode(true);
  for (const n of copy.querySelectorAll('script,style,noscript,template,[hidden],[aria-hidden="true"],input[type="hidden"]')) n.remove();
  const comments = document.createTreeWalker(copy, NodeFilter.SHOW_COMMENT);
  const gone = [];
  while (comments.nextNode()) gone.push(comments.currentNode);
  for (const c of gone) c.remove();
  for (const n of copy.querySelectorAll("svg")) n.replaceChildren();
  for (const n of copy.querySelectorAll("textarea")) n.textContent = "";
  const trim = (n, depth) => {
    for (const a of [...n.attributes]) {
      // A framework mirrors what was typed into the value attribute, passwords included.
      if (a.name === "value" || a.name.startsWith("on") || a.name === "wire:snapshot") n.removeAttribute(a.name);
      else if (a.value.length > 120) n.setAttribute(a.name, a.value.slice(0, 120) + "...");
    }
    for (const c of [...n.children]) {
      if (depth >= 3) c.replaceWith("...");
      else trim(c, depth + 1);
    }
  };
  trim(copy, 0);

  const cs = getComputedStyle(el);
  const styles = {};
  for (const k of ["display", "position", "color", "background-color", "font-size", "font-weight", "line-height", "margin", "padding", "border", "border-radius", "gap"]) {
    styles[k] = cs.getPropertyValue(k);
  }
  const r = el.getBoundingClientRect();
  const classes = [...el.classList].slice(0, 12);
  const firstClass = classes.find((c) => /^[A-Za-z_][\\w-]*$/.test(c));
  return JSON.stringify({
    name: el.localName + (el.id ? "#" + el.id : firstClass ? "." + firstClass : ""),
    id: el.id,
    testid: el.dataset?.testid || el.dataset?.testId || el.dataset?.cy || "",
    label: el.getAttribute("aria-label") || el.getAttribute("placeholder") || el.getAttribute("alt") || el.getAttribute("title") || "",
    classes,
    rect: { x: r.x + scrollX, y: r.y + scrollY, width: r.width, height: r.height },
    view: { x: scrollX, y: scrollY, width: innerWidth, height: innerHeight },
    text: (el.innerText ?? el.textContent ?? "").trim().replace(/\\n{2,}/g, "\\n").slice(0, ${MAX_TEXT}),
    html: copy.outerHTML.replace(/data:[^"')]{200,}/g, "data:...").slice(0, ${MAX_HTML}),
    styles,
    rules: rules.slice(-${MAX_RULES}),
    source,
  });
})()`;

/**
 * The part of a rect that is on screen, scaled down if it is large. Nothing beyond
 * the viewport: a picture of what the user is not looking at is not what they meant.
 *
 * @param {{ x: number, y: number, width: number, height: number }} rect
 * @param {{ x: number, y: number, width: number, height: number }} view
 */
export function screenshotClip(rect, view) {
  const x = Math.max(rect.x, view.x);
  const y = Math.max(rect.y, view.y);
  const width = Math.min(rect.x + rect.width, view.x + view.width) - x;
  const height = Math.min(rect.y + rect.height, view.y + view.height) - y;
  if (width < 4 || height < 4) return null;
  return { x, y, width, height, scale: Math.min(1, MAX_IMAGE_EDGE / Math.max(width, height)) };
}

/** A query string or fragment on somebody else's site is where sessions and tokens
 *  live. On a local dev server it is usually the state being debugged.
 *  @param {string} url */
export function shareableUrl(url) {
  if (isLocalUrl(url)) return url;
  try {
    const u = new URL(url);
    return u.origin + u.pathname;
  } catch {
    return url;
  }
}

const DEFAULT_STYLE = /^(?:none|normal|static|auto|0px|rgba\(0, 0, 0, 0\)|0px none .*)$/;

/**
 * The block the model reads. The pane id is what lets it carry on with the `browser`
 * tool on the same page.
 *
 * @param {any} d What `describeScript` answered.
 * @param {string} selector
 * @param {string} paneId
 * @param {{ url: string, title: string }} page From the host, which a page cannot lie to.
 */
export function contextText(d, selector, paneId, page) {
  const styles = Object.entries(d.styles)
    .filter(([, v]) => v && !DEFAULT_STYLE.test(String(v)))
    .map(([k, v]) => `${k}: ${v}`)
    .join("; ");
  const rules = (d.rules ?? []).map((r) => `${r.selector} { ${r.css} } /* ${r.file} */`);
  return [
    `Page: ${page.title ? `${page.title} ` : ""}<${shareableUrl(page.url)}>`,
    `Browser pane: ${paneId}`,
    `Element: ${selector}`,
    d.source?.components?.length ? `Component: ${d.source.components.join(" < ")}` : "",
    d.source?.file ? `Source: ${d.source.file}` : "",
    `Size: ${Math.round(d.rect.width)}x${Math.round(d.rect.height)}`,
    styles ? `Styles: ${styles}` : "",
    rules.length ? `CSS rules:\n${rules.join("\n")}` : "",
    d.text ? `Text:\n${d.text}` : "",
    d.html ? `HTML:\n${d.html}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** A utility class or a build's hash says nothing a search could use. */
const UTILITY_CLASS =
  /^(?:[mp][trblxyse]?-|[wh]-|min-|max-|flex|grid|block|inline|hidden|text-|bg-|border|rounded|font-|leading-|tracking-|gap-|items-|justify-|absolute|relative|fixed|sticky|shadow|opacity-|overflow|col-|row-|d-|container$|active$|show$)|[:[\]/]/;
const HASHED_CLASS = /^(?:css-|sc-|_|jsx-)|[A-Z0-9]{5,}|__[\w-]{5}$/;

/**
 * What to search the project for, most telling first: a test id is unique by design,
 * and a class name is only worth anything if a person wrote it.
 *
 * @param {any} d
 * @returns {string[]}
 */
export function searchTermsOf(d) {
  const terms = [];
  /** @param {unknown} term */
  const add = (term) => {
    const t = String(term ?? "").trim();
    if (t.length >= 3 && t.length <= 80 && !terms.includes(t)) terms.push(t);
  };
  add(d.testid);
  if (d.id && !/\d{4,}|^[:_]/.test(d.id)) add(d.id);
  add(d.label);
  const line = String(d.text ?? "")
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l.length >= 4 && l.length <= 60);
  add(line);
  for (const name of d.source?.components ?? []) add(name);
  for (const name of d.classes ?? []) {
    if (name.length >= 4 && !UTILITY_CLASS.test(name) && !HASHED_CLASS.test(name)) add(name);
  }
  return terms.slice(0, MAX_TERMS);
}

/** @param {string} paneId @param {any} d */
async function capture(paneId, d) {
  const clip = screenshotClip(d.rect, d.view);
  if (!clip) return undefined;
  // A chip without a picture still carries the text, so this never stops the mention.
  const shot = await cdp(paneId, "Page.captureScreenshot", {
    format: "jpeg",
    quality: 70,
    clip,
  }).catch(() => null);
  return shot?.data ? `data:image/jpeg;base64,${shot.data}` : undefined;
}

/** @param {string} paneId */
const pageOf = (paneId) => {
  const known = panes.get(paneId);
  return { url: known?.url ?? "", title: known?.title ?? "" };
};

/**
 * The same description for the agent, from a selector.
 *
 * @param {string} paneId
 * @param {string} selector
 */
export async function describeElement(paneId, selector) {
  const raw = await evaluate(
    paneId,
    describeScript(`document.querySelector(${JSON.stringify(selector)})`),
  );
  if (!raw) return `Nothing on the page matches ${selector}.`;
  return contextText(JSON.parse(raw), selector, paneId, pageOf(paneId));
}

/** Panes with a pick running, so a second press cancels it instead of stacking one. */
const picking = new Set();

/** @param {string} paneId @param {boolean} on */
function setPicking(paneId, on) {
  if (on) picking.add(paneId);
  else picking.delete(paneId);
  panes.get(paneId)?.onMention?.(on);
}

/**
 * Text already selected on the page IS the answer to "which part", so it goes as it
 * is. Otherwise the user points at something.
 *
 * @param {string} paneId
 */
export async function mentionPage(paneId) {
  // A private pane is out of the AI's reach, whoever asks.
  if (panes.get(paneId)?.isPrivate?.()) return;
  if (picking.has(paneId)) {
    await cancelPick(paneId);
    return;
  }
  setPicking(paneId, true);
  try {
    const page = pageOf(paneId);
    const local = isLocalUrl(page.url);
    const selected = await evaluate(
      paneId,
      `String(getSelection() ?? "").trim().slice(0, ${MAX_TEXT})`,
    ).catch(() => "");
    if (selected) {
      ctx.ai.attachContext({
        name: "Page selection",
        text: `Page: ${page.title ? `${page.title} ` : ""}<${shareableUrl(page.url)}>\nBrowser pane: ${paneId}\nSelected text:\n${selected}`,
        searchTerms: local ? searchTermsOf({ text: selected }) : undefined,
      });
      return;
    }
    void ctx.invoke("browser_focus", { paneId }).catch(() => {});
    const selector = await pickElement(paneId);
    if (!selector) return;
    const raw = await evaluate(
      paneId,
      describeScript(`(() => { const e = ${PICKED_ELEMENT}; ${PICKED_ELEMENT} = null; return e; })()`),
    );
    if (!raw) return;
    const d = JSON.parse(raw);
    ctx.ai.attachContext({
      name: d.name,
      text: contextText(d, selector, paneId, page),
      imageDataUrl: await capture(paneId, d),
      // Only a page served from here has its code in the open folder.
      searchTerms: local ? searchTermsOf(d) : undefined,
    });
  } catch (err) {
    ctx.logger?.warn?.(`mention: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    setPicking(paneId, false);
  }
}

/** An older host has neither, and the feature is then simply absent. */
export const canMention = () => typeof ctx.ai?.attachContext === "function";

/** The composer's `@` picker offers every page the user can actually see right now. */
export function registerMentions() {
  if (typeof ctx.ai?.registerMentionSource !== "function") return;
  ctx.ai.registerMentionSource({
    items: () =>
      [...panes.entries()]
        .filter(([, p]) => /^https?:/.test(p.url) && p.shown?.() && !p.isPrivate?.())
        .map(([id, p]) => ({
          id,
          label: "Point at part of this page",
          detail: p.title || p.url,
        })),
    pick: (id) => mentionPage(id),
  });
}
