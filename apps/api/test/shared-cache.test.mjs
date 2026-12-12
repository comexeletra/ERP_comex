import assert from "node:assert/strict";
import test from "node:test";
import { createSharedCache } from "../dist/shared-cache.js";

const clock = () => { let time = 0; return { now: () => time, advance: ms => { time += ms; } }; };
const deferred = () => { let resolve; let reject; const promise = new Promise((ok, no) => { resolve = ok; reject = no; }); return { promise, resolve, reject }; };

test("a value is reused until its time is over and then calculated again", async () => {
  const time = clock();
  const cache = createSharedCache({ ttlMs: 1000, maxEntries: 4, now: time.now });
  let calls = 0;
  const compute = async () => ++calls;
  assert.equal(await cache.get("a", compute), 1);
  time.advance(999);
  assert.equal(await cache.get("a", compute), 1);
  time.advance(1);
  assert.equal(await cache.get("a", compute), 2);
  assert.equal(await cache.get("b", compute), 3);
});

test("requests for the same key at the same time share one calculation", async () => {
  const cache = createSharedCache({ ttlMs: 1000, maxEntries: 4 });
  const gate = deferred();
  let calls = 0;
  const compute = () => { calls++; return gate.promise; };
  const first = cache.get("a", compute);
  const second = cache.get("a", compute);
  gate.resolve("rows");
  assert.deepEqual(await Promise.all([first, second]), ["rows", "rows"]);
  assert.equal(calls, 1);
});

test("a failure is not kept: the next request calculates again", async () => {
  const cache = createSharedCache({ ttlMs: 1000, maxEntries: 4 });
  let calls = 0;
  await assert.rejects(cache.get("a", async () => { calls++; throw new Error("down"); }), /down/u);
  assert.equal(await cache.get("a", async () => { calls++; return "ok"; }), "ok");
  assert.equal(calls, 2);
  assert.equal(cache.size, 1);
});

test("the calculation is cancelled only when every request waiting for it is gone", async () => {
  const cache = createSharedCache({ ttlMs: 1000, maxEntries: 4 });
  const gate = deferred();
  let seen;
  const compute = signal => { seen = signal; return gate.promise; };
  const one = new AbortController();
  const two = new AbortController();
  const first = cache.get("a", compute, one.signal);
  const second = cache.get("a", compute, two.signal);
  one.abort();
  assert.equal(seen.aborted, false);
  two.abort();
  assert.equal(seen.aborted, true);
  assert.equal(cache.size, 0);
  gate.resolve("late");
  assert.equal(await first, "late");
  assert.equal(await second, "late");
  // The next request starts a new calculation instead of reusing the cancelled one.
  assert.equal(await cache.get("a", async () => "new"), "new");
});

test("a request that leaves after the value is ready does not cancel or drop it", async () => {
  const cache = createSharedCache({ ttlMs: 1000, maxEntries: 4 });
  const request = new AbortController();
  assert.equal(await cache.get("a", async () => "rows", request.signal), "rows");
  request.abort();
  assert.equal(await cache.get("a", async () => "other"), "rows");
});

test("the oldest entry makes room when there are too many", async () => {
  const cache = createSharedCache({ ttlMs: 1000, maxEntries: 2 });
  for (const key of ["a", "b", "c"]) await cache.get(key, async () => key);
  assert.equal(cache.size, 2);
  assert.equal(await cache.get("a", async () => "again"), "again");
});

test("the limits must be valid", () => {
  assert.throws(() => createSharedCache({ ttlMs: -1, maxEntries: 1 }), RangeError);
  assert.throws(() => createSharedCache({ ttlMs: 1, maxEntries: 0 }), RangeError);
});
