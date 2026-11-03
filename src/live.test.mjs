import { test } from "node:test";
import assert from "node:assert/strict";

const { needsFullReload, worthReloading } = await import("./live.js");

test("a saved source file counts, and what an app writes as it runs does not", () => {
  const files = [
    "C:/app/src/App.tsx",
    "C:/app/resources/views/home.blade.php",
    "C:\\app\\public\\css\\site.css",
    "C:/app/storage/logs/laravel.log",
    "C:/app/storage/framework/views/abc.php",
    "C:/app/node_modules/x/index.js",
    "C:/app/.next/cache/x.js",
    "C:/app/db.sqlite",
    "C:/app/public/build/app.js",
  ];
  assert.deepEqual(worthReloading(files, "C:/app"), [
    "C:/app/src/App.tsx",
    "C:/app/resources/views/home.blade.php",
    "C:\\app\\public\\css\\site.css",
  ]);
});

test("a template needs the page asked for again, and hot reload handles the rest", () => {
  assert.equal(needsFullReload(["C:/app/home.blade.php"]), true);
  assert.equal(needsFullReload(["C:/app/index.html"]), true);
  assert.equal(needsFullReload(["C:/app/src/App.tsx", "C:/app/a.css"]), false);
});

test("a folder above the project is not the project's business", () => {
  const file = "D:/tmp/build/site/index.html";
  assert.deepEqual(worthReloading([file], "D:/tmp/build/site"), [file]);
  const windowsPath = ["D:", "tmp", "site", "a.css"].join(String.fromCharCode(92));
  assert.deepEqual(worthReloading([windowsPath], "d:/TMP/site/"), [windowsPath]);
  assert.deepEqual(worthReloading(["D:/tmp/site/dist/a.js"], "D:/tmp/site"), []);
});
