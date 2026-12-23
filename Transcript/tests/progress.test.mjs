// Chạy: node --test Transcript/tests/progress.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { onRequestGet, onRequestPost } from "../functions/api/progress.js";
import { cleanItems, mergeItems, MAX_ITEMS } from "../lib/progress.js";

const id = (c) => `f:${c.repeat(64)}`;
const kv = () => {
  const data = new Map();
  let writes = 0;
  return { get: async (k) => data.get(k) ?? null, put: async (k, v) => { writes++; data.set(k, v); }, writes: () => writes };
};
const req = (method, key, body) => new Request("https://kit.example/api/progress", {
  method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined,
});

test("refuses without the KV binding, and too many entries at once", async () => {
  assert.equal((await onRequestGet({ request: req("GET"), env: {} })).status, 503);
  const env = { READING: kv() };
  const many = {};
  for (let i = 0; i < 21; i++) many[`f:${i.toString(16).padStart(64, "0")}`] = { page: 1, updatedAt: 1 };
  assert.equal((await onRequestPost({ request: req("POST", null, { items: many }), env })).status, 413);
  assert.equal((await onRequestPost({ request: req("POST", null, { items: { x: 1 } }), env })).status, 200);
  assert.equal(env.READING.writes(), 0);
});

test("saves, merges by newest and reads back across devices", async () => {
  const env = { READING: kv() };
  let res = await onRequestPost({ request: req("POST", "secret", { items: { [id("a")]: { name: "Sách.pdf", page: 12, pages: 300, updatedAt: 2000 } } }), env });
  assert.equal(res.status, 200);
  // Máy khác gửi bản cũ hơn: không lùi trang
  res = await onRequestPost({ request: req("POST", "secret", { items: { [id("a")]: { name: "Sách.pdf", page: 3, pages: 300, updatedAt: 1000 } } }), env });
  assert.equal((await res.json()).items[id("a")].page, 12);
  const got = await (await onRequestGet({ request: req("GET", "secret"), env })).json();
  assert.deepEqual(got.items[id("a")], { name: "Sách.pdf", page: 12, pages: 300, updatedAt: 2000 });
  assert.equal(env.READING.writes(), 1);
});

test("drops malformed entries and keeps link urls only for links", () => {
  const items = cleanItems({
    bad: { page: 1, updatedAt: 1 },
    [id("b")]: { page: 0, updatedAt: 1 },
    [id("c")]: { page: 2, updatedAt: 1, url: "https://x" },
    [`u:${"d".repeat(64)}`]: { page: 2, updatedAt: 1, url: "https://drive.example/f" },
    [`u:${"e".repeat(64)}`]: { page: 2, updatedAt: 1, url: "javascript:alert(1)" },
  });
  assert.deepEqual(Object.keys(items).sort(), [id("c"), `u:${"d".repeat(64)}`, `u:${"e".repeat(64)}`].sort());
  assert.equal(items[id("c")].url, undefined);
  assert.equal(items[`u:${"e".repeat(64)}`].url, undefined);
});

test("keeps only the most recent entries", () => {
  const many = {};
  for (let i = 0; i < MAX_ITEMS + 5; i++) many[`f:${i.toString(16).padStart(64, "0")}`] = { name: "x", page: 1, pages: null, updatedAt: i + 1 };
  const merged = mergeItems({}, many);
  assert.equal(Object.keys(merged).length, MAX_ITEMS);
  assert.ok(!(`f:${"0".repeat(64)}` in merged));
});
