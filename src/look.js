// Pages follow the app's light or dark mode, and a pane shows the app's background
// rather than white before a page has painted.

import { ctx } from "./runtime.js";

/**
 * The app's background as plain bytes. A theme writes `--background` as a hex or an
 * oklch(), and only a canvas turns either into numbers the host can use.
 *
 * @param {string} color
 * @returns {number[] | null}
 */
function backgroundBytes(color) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const paint = canvas.getContext("2d");
  if (!paint) return null;
  paint.fillStyle = color;
  paint.fillRect(0, 0, 1, 1);
  return [...paint.getImageData(0, 0, 1, 1).data.slice(0, 3)];
}

/** Keep the host told. @returns {() => void} Stop. */
export function watchLook() {
  let sent = "";
  const push = () => {
    const root = document.documentElement;
    const color = getComputedStyle(root).getPropertyValue("--background");
    const dark = root.classList.contains("dark");
    const key = `${dark}${color}`;
    if (key === sent) return;
    const background = backgroundBytes(color);
    if (!background) return;
    sent = key;
    void ctx.invoke("browser_look", { dark, background }).catch(() => {
      sent = "";
    });
  };
  push();
  // A theme switch rewrites the root's class and its inline variables.
  const observer = new MutationObserver(push);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class", "style", "data-theme"],
  });
  return () => observer.disconnect();
}
