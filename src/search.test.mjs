// The address-bar decision table. `node src/search.test.mjs`.
//
// One runnable check for the one piece of branchy logic in this extension: is
// what you typed a place to go or a thing to look up? Every row here is a case
// that was wrong in some browser at some point, and `localhost:3000` is the one
// that matters most to the people using this.
import assert from "node:assert/strict";
import { looksLikeUrl, resolveAddress, ENGINES } from "./search.js";
import { ENGINE_LOGOS } from "./engineLogos.js";

const URLS = [
  "example.com",
  "sub.domain.co.uk",
  "https://example.com",
  "http://example.com",
  "localhost",
  "localhost:3000",
  "localhost:3000/admin",
  "127.0.0.1:8080",
  "[::1]",
  "file:///C:/x.txt",         // a scheme wins; whether it is ALLOWED is the host's call
  "example.com:8443/path",
];
const SEARCHES = [
  "what is rust",
  "rust lang",
  "3.14",                     // a dot is not enough: the tail must be alphabetic
  "1.5",
  "?example.com",             // the leading ? forces a search
  "hello",
  "foo/bar.txt",              // the dot is in the path, not the authority
  "example.com/a b",          // any space at all means words, as in Chrome and Firefox
  "",
];

for (const s of URLS) assert.equal(looksLikeUrl(s), true, `should be a url: ${s}`);
for (const s of SEARCHES) assert.equal(looksLikeUrl(s), false, `should be a search: ${s}`);

// A bare host is upgraded to https, never http...
assert.equal(resolveAddress("example.com"), "https://example.com");
assert.equal(resolveAddress("example.com:8443/path"), "https://example.com:8443/path");
assert.equal(resolveAddress("localhost.example.com"), "https://localhost.example.com");
// ...except loopback, where the dev servers are and nothing can answer first.
// `host:port` is an ADDRESS, not a scheme called `localhost`: read that way it
// came back untouched, the host refused it, and pressing Enter did nothing.
assert.equal(resolveAddress("localhost:3000"), "http://localhost:3000");
assert.equal(resolveAddress("localhost:3000/admin"), "http://localhost:3000/admin");
assert.equal(resolveAddress("localhost:3000?tab=2"), "http://localhost:3000?tab=2");
assert.equal(resolveAddress("127.0.0.1:8080"), "http://127.0.0.1:8080");
assert.equal(resolveAddress("[::1]:5173"), "http://[::1]:5173");
assert.equal(resolveAddress("app.localhost:5173"), "http://app.localhost:5173");
// A real scheme is still left exactly as typed.
assert.equal(resolveAddress("mailto:a@b.c"), "mailto:a@b.c");
assert.equal(resolveAddress("http://example.com"), "http://example.com");
assert.equal(resolveAddress("  "), "");

// Searching goes through the chosen engine.
assert.equal(resolveAddress("hello world", "duckduckgo"), "https://duckduckgo.com/?q=hello%20world");
assert.equal(resolveAddress("a+b", "google"), "https://www.google.com/search?q=a%2Bb");
assert.equal(resolveAddress("?example.com", "bing"), "https://www.bing.com/search?q=example.com");

// An unknown engine falls back rather than producing "undefined".
assert.equal(resolveAddress("x", "nope"), "https://www.google.com/search?q=x");

// Custom templates: with a placeholder, and without one (appended, not dropped).
assert.equal(resolveAddress("q", "custom", "https://s.example/?k=%s"), "https://s.example/?k=q");
assert.equal(resolveAddress("q", "custom", "https://s.example/?k="), "https://s.example/?k=q");
// An empty custom template must not produce a broken url.
assert.equal(resolveAddress("q", "custom", ""), "https://www.google.com/search?q=q");

assert.equal(resolveAddress("a b", "yahoo"), "https://search.yahoo.com/search?p=a%20b");

// Every engine but `custom` has a mark for the start view, and none is left over.
assert.deepEqual(
  Object.keys(ENGINE_LOGOS).sort(),
  Object.keys(ENGINES)
    .filter((k) => k !== "custom")
    .sort(),
);

// Every engine but `custom` ships a usable template.
for (const [key, e] of Object.entries(ENGINES)) {
  if (key === "custom") continue;
  assert.ok(e.url.includes("%s"), `${key} needs a %s placeholder`);
  assert.ok(e.url.startsWith("https://"), `${key} must be https`);
}

console.log("search.test: OK");
