import { test } from "node:test";
import assert from "node:assert/strict";

const { detailOf, formatBytes } = await import("./downloads.js");

test("sizes read the way a person writes them", () => {
  assert.equal(formatBytes(0), "0 B");
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(1536), "1.5 KB");
  assert.equal(formatBytes(150 * 1024 * 1024), "150 MB");
  assert.equal(formatBytes(1024 ** 5 * 3), "3072 TB");
});

test("a row says what happened, and an unknown total is not invented", () => {
  const base = { received: 1024, total: 2048 };
  assert.equal(detailOf({ ...base, state: "running" }), "1.0 KB / 2.0 KB");
  assert.equal(detailOf({ ...base, state: "paused" }), "Paused, 1.0 KB / 2.0 KB");
  assert.equal(detailOf({ ...base, state: "done" }), "2.0 KB");
  assert.equal(detailOf({ ...base, state: "failed" }), "Failed");
  assert.equal(detailOf({ received: 1024, total: 0, state: "running" }), "1.0 KB");
});
