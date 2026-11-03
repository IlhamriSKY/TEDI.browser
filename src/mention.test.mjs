import { test } from "node:test";
import assert from "node:assert/strict";

// `./runtime.js` and `./cdp.js` only touch `ctx` when called, so importing is safe.
const { contextText, screenshotClip, searchTermsOf, shareableUrl } = await import("./mention.js");
const { isLocalUrl } = await import("./runtime.js");

const view = { x: 0, y: 100, width: 800, height: 600 };

test("a rect fully on screen is taken as it is", () => {
  const clip = screenshotClip({ x: 10, y: 150, width: 200, height: 100 }, view);
  assert.deepEqual(clip, { x: 10, y: 150, width: 200, height: 100, scale: 1 });
});

test("the part past the viewport is cut off", () => {
  const clip = screenshotClip({ x: -50, y: 50, width: 2000, height: 100 }, view);
  assert.deepEqual(clip, { x: 0, y: 100, width: 800, height: 50, scale: 1 });
});

test("an element scrolled out of view has no picture", () => {
  assert.equal(screenshotClip({ x: 0, y: 900, width: 200, height: 100 }, view), null);
});

test("a large element is scaled to the model's budget, not cropped", () => {
  const clip = screenshotClip(
    { x: 0, y: 0, width: 2048, height: 1000 },
    { x: 0, y: 0, width: 2048, height: 2000 },
  );
  assert.equal(clip.width, 2048);
  assert.equal(clip.scale, 0.5);
});

test("the text names the pane, the source and the rules, and drops default styles", () => {
  const text = contextText(
    {
      rect: { width: 100.4, height: 20 },
      text: "Hello",
      html: "<h1>Hello</h1>",
      styles: { display: "block", margin: "0px", border: "0px none rgb(0, 0, 0)", color: "red" },
      rules: [{ selector: ".hero", css: "padding: 4px;", file: "/app.css" }],
      source: { file: "src/Hero.tsx:12", components: ["Hero", "App"] },
    },
    "body > h1",
    "b7",
    { url: "http://localhost:5173/a?tab=2", title: "Example" },
  );
  assert.match(text, /^Page: Example <http:\/\/localhost:5173\/a\?tab=2>$/m);
  assert.match(text, /^Browser pane: b7$/m);
  assert.match(text, /^Element: body > h1$/m);
  assert.match(text, /^Component: Hero < App$/m);
  assert.match(text, /^Source: src\/Hero\.tsx:12$/m);
  assert.match(text, /^Styles: display: block; color: red$/m);
  assert.match(text, /\.hero \{ padding: 4px; \} \/\* \/app\.css \*\//);
});

test("nothing empty is sent", () => {
  const text = contextText(
    { rect: { width: 1, height: 1 }, styles: { margin: "0px" } },
    "div",
    "b1",
    { url: "http://localhost/", title: "" },
  );
  assert.doesNotMatch(text, /Component:|Source:|Styles:|CSS rules:|Text:|HTML:/);
});

test("a token in somebody else's url stays out of the conversation", () => {
  assert.equal(
    shareableUrl("https://mail.example.com/inbox?auth=secret#msg"),
    "https://mail.example.com/inbox",
  );
  assert.equal(shareableUrl("http://myapp.test/a?page=2"), "http://myapp.test/a?page=2");
});

test("local means served from this machine or this network", () => {
  for (const url of ["http://localhost:3000/", "http://127.0.0.1/", "http://app.test/", "http://x.local/", "http://192.168.1.4:8000/", "http://10.0.0.2/", "http://172.20.1.1/"]) {
    assert.equal(isLocalUrl(url), true, url);
  }
  for (const url of ["https://example.com/", "https://testing.com/", "http://172.32.0.1/", "about:blank", ""]) {
    assert.equal(isLocalUrl(url), false, url);
  }
});

test("search terms lead with what is unique, and skip what a build generated", () => {
  const terms = searchTermsOf({
    testid: "buy-now",
    id: "hero",
    label: "Buy the thing",
    text: "x\nAdd to cart\nmore",
    source: { components: ["BuyButton"] },
    classes: ["flex", "p-4", "md:text-lg", "css-1x2y3z", "_a1b2c", "buy-button"],
  });
  assert.deepEqual(terms, ["buy-now", "hero", "Buy the thing", "Add to cart", "BuyButton"]);
});

test("a generated id is not a search term, and a person's class name is", () => {
  const terms = searchTermsOf({ id: "radix-12345", classes: ["card-title", "text-lg"], text: "" });
  assert.deepEqual(terms, ["card-title"]);
});
