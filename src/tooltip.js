// One delegated tooltip layer for a pane's toolbar: `data-tooltip` instead of a
// native `title`, which draws the OS bubble rather than TEDI's. Same numbers as the
// host's IconTooltip: 200 ms delay, 6 px off the target, 8 px off the window edge,
// below the target unless there is no room.
import { overlaysChanged } from "./runtime.js";

const DELAY_MS = 200;
const OFFSET = 6;
const PAD = 8;

/**
 * @param {HTMLElement} root
 * @returns {() => void} dispose
 */
export function installTooltips(root) {
  /** @type {HTMLElement | null} */
  let bubble = null;
  /** @type {Element | null} */
  let current = null;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;

  const hide = () => {
    clearTimeout(timer);
    current = null;
    // Removed, not hidden: place.js cuts a hole in the page for any `.tb-tip` it finds.
    bubble?.remove();
    bubble = null;
  };

  /** @param {Element} target */
  const show = (target) => {
    const text = target.getAttribute("data-tooltip");
    if (!text || !target.isConnected) return;
    bubble = document.createElement("div");
    bubble.className = "tb-tip";
    bubble.setAttribute("role", "tooltip");
    bubble.textContent = text;
    document.body.appendChild(bubble);

    const r = target.getBoundingClientRect();
    const { offsetWidth: w, offsetHeight: h } = bubble;
    const below = r.bottom + OFFSET;
    const top = below + h > window.innerHeight - PAD ? r.top - h - OFFSET : below;
    const left = Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - PAD);
    bubble.style.top = `${Math.round(Math.max(PAD, top))}px`;
    bubble.style.left = `${Math.round(Math.max(PAD, left))}px`;
    overlaysChanged();
  };

  /** @param {Event} e */
  const onOver = (e) => {
    const target = /** @type {Element} */ (e.target).closest?.("[data-tooltip]");
    if (target === current) return;
    hide();
    if (!target) return;
    current = target;
    timer = setTimeout(() => show(target), DELAY_MS);
  };

  /** @param {PointerEvent} e */
  const onOut = (e) => {
    if (!root.contains(/** @type {Node | null} */ (e.relatedTarget))) hide();
  };

  root.addEventListener("pointerover", onOver);
  root.addEventListener("pointerout", onOut);
  root.addEventListener("pointerdown", hide, true);
  root.addEventListener("wheel", hide, { capture: true, passive: true });
  // A shortcut can take the hovered row away (Esc on a menu) with no pointer event.
  window.addEventListener("keydown", hide, true);

  return () => {
    hide();
    window.removeEventListener("keydown", hide, true);
  };
}
