// What the address bar does with what you typed.
//
// A browser's address bar is two controls wearing one coat: type an address and
// it navigates, type words and it searches. Getting the line between them wrong
// is the difference between "localhost:3000" opening your dev server and it
// becoming a web search for the phrase.
//
// This file is PURE on purpose - it takes the text and the chosen engine and
// answers with a url, touching nothing - so the branchy half of the address bar
// can be checked without a browser. `search.test.mjs` beside it runs the table.

/**
 * Search engines offered on the Settings card.
 *
 * `%s` is where the query goes, percent-encoded. A template rather than a
 * function so the custom entry is the same shape as the built-ins and a user can
 * point this at anything with a query string - a self-hosted SearXNG, a company
 * wiki, a docs site.
 */
export const ENGINES = {
  google: { label: "Google", url: "https://www.google.com/search?q=%s" },
  duckduckgo: { label: "DuckDuckGo", url: "https://duckduckgo.com/?q=%s" },
  bing: { label: "Bing", url: "https://www.bing.com/search?q=%s" },
  yahoo: { label: "Yahoo", url: "https://search.yahoo.com/search?p=%s" },
  brave: { label: "Brave", url: "https://search.brave.com/search?q=%s" },
  startpage: { label: "Startpage", url: "https://www.startpage.com/sp/search?query=%s" },
  ecosia: { label: "Ecosia", url: "https://www.ecosia.org/search?q=%s" },
  yandex: { label: "Yandex", url: "https://yandex.com/search/?text=%s" },
  custom: { label: "Custom", url: "" },
};

export const DEFAULT_ENGINE = "google";

/** Hosts that are addresses even though they carry no dot. All of them are
 *  loopback, which is also what earns them `http://` in `resolveAddress`. */
const BARE_HOSTS = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d{1,5})?([/?#]|$)/i;

/** `*.localhost`, which is loopback too (RFC 6761) but carries a dot. */
const LOCAL_NAMES = /^[a-z0-9.-]+\.localhost(:\d{1,5})?([/?#]|$)/i;

/**
 * A scheme: letters, then a colon that is NOT followed by a digit.
 *
 * THE DIGIT IS THE WHOLE POINT. `localhost:3000` is a host and a port, and
 * without the lookahead it read as a url whose scheme is `localhost`: it came
 * back untouched, the host refused a scheme it had never heard of, and the
 * address bar did nothing for the one input this file exists to get right.
 */
const SCHEME = /^[a-z][a-z0-9+.-]*:(?!\d)/i;

/**
 * Does this look like somewhere to go rather than something to look up?
 *
 * The rules, in the order they matter:
 *
 *  - A SCHEME wins outright. Someone who typed `http://` or `file://` was being
 *    explicit, and second-guessing that is how an address bar starts feeling
 *    like it is arguing with you. (Whether the scheme is ALLOWED is the host's
 *    call, not this file's: `guard_url` refuses anything but http(s) and the
 *    app's own origin, in Rust, where the address bar and the agent both pass
 *    through it.)
 *  - A SPACE means words. No hostname contains one, and every real search has
 *    one sooner or later.
 *  - `localhost` and loopback are addresses without a dot, which is exactly the
 *    case a developer types most and the one a naive dot-test gets wrong.
 *  - A LEADING `?` forces a search, the same escape hatch Chrome offers for
 *    looking up something that would otherwise read as a host.
 *  - Otherwise it needs a dot with an ALPHABETIC tail of at least two
 *    characters. That is what keeps `3.14` and `1.5` out of the address branch
 *    while letting `example.com` and `sub.domain.co.uk` in.
 *
 * Deliberately NOT a public-suffix list. That is a megabyte of data to decide
 * something a user corrects in one keystroke, and every browser that does carry
 * one still guesses wrong on internal hostnames.
 *
 * @param {string} raw
 */
export function looksLikeUrl(raw) {
  const text = raw.trim();
  if (!text) return false;
  if (text.startsWith("?")) return false;
  if (SCHEME.test(text)) return true;
  // ANY space, not just one in the authority. A path may legally contain an
  // encoded space, but nobody types one into an address bar on purpose, and
  // both Chrome and Firefox treat the whole line as words the moment one
  // appears. Matching them is worth more than being technically permissive.
  if (/\s/.test(text)) return false;
  if (BARE_HOSTS.test(text)) return true;
  // Look for the dot in the AUTHORITY only, so `foo/bar.txt` is words with a
  // path-looking tail rather than a host called `foo`.
  const host = text.split(/[/?#]/, 1)[0];
  return /\.[a-z]{2,}$/i.test(host.replace(/:\d{1,5}$/, ""));
}

/**
 * Turn what was typed into a url to navigate to.
 *
 * @param {string} raw What the user typed.
 * @param {string} [engine] A key of {@link ENGINES}.
 * @param {string} [customTemplate] Used when `engine` is `"custom"`.
 * @returns {string} An absolute url, or `""` when there is nothing to do.
 */
export function resolveAddress(raw, engine = DEFAULT_ENGINE, customTemplate = "") {
  const text = raw.trim();
  if (!text) return "";
  if (looksLikeUrl(text)) {
    if (SCHEME.test(text)) return text;
    // A bare host gets `https://`: an address bar that silently downgrades is
    // one that can be downgraded by whoever answers first. LOOPBACK IS THE
    // EXCEPTION, because nothing can answer first on it, and it is where plain
    // http dev servers live: `https://localhost:3000` is a TLS error on every one
    // of them, which is the same dead end as not navigating at all.
    return BARE_HOSTS.test(text) || LOCAL_NAMES.test(text) ? `http://${text}` : `https://${text}`;
  }
  const query = text.startsWith("?") ? text.slice(1).trim() : text;
  const template =
    (engine === "custom" ? customTemplate : ENGINES[engine]?.url) || ENGINES[DEFAULT_ENGINE].url;
  // A custom template with no placeholder would silently search for nothing, so
  // the query is appended rather than dropped.
  return template.includes("%s")
    ? template.replace("%s", encodeURIComponent(query))
    : template + encodeURIComponent(query);
}
