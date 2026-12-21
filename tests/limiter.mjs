// Pure-logic tests for the incoming guard and the outgoing coalescer (no game, fake clock and timers).
import assert from "node:assert/strict";
import { createGuard, createCoalescer, coalesceKey } from "../src/guard/03-limiter.js";

const S = () => ({ windowSec: 10, limits: { pose: 8, chat: 12, item: 10 }, cooldownSec: 30, safeFactor: 0.5, outbound: true, outMinMs: 400 });
let t = 1_000_000;
const clock = () => t;
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log("  ✓ " + name); };

test("throttle drops pose spam after the limit, passes the first 8", () => {
  const trips = [];
  const g = createGuard({ getSettings: S, getRule: () => "throttle", now: clock, onTrip: (x) => trips.push(x) });
  let ok = 0;
  for (let i = 0; i < 30; i++) { if (g.inbound("pose", 5).action === "pass") ok++; t += 50; }
  assert.equal(ok, 8);
  assert.equal(trips.length, 1, "one trip, not one per message");
  assert.equal(trips[0].kind, "pose");
  assert.ok(g.cooldownLeft(5) > 0);
  assert.equal(g.dropped(5), 22);
});

test("cooldown ends and the player gets through again", () => {
  const g = createGuard({ getSettings: S, getRule: () => "throttle", now: clock });
  for (let i = 0; i < 12; i++) g.inbound("pose", 6);
  assert.equal(g.inbound("pose", 6).action, "drop");
  t += 31_000;
  assert.equal(g.inbound("pose", 6).action, "pass");
  assert.equal(g.cooldownLeft(6), 0);
});

test("a pose spam cooldown does not swallow their normal chat", () => {
  const g = createGuard({ getSettings: S, getRule: () => "throttle", now: clock });
  for (let i = 0; i < 20; i++) g.inbound("pose", 7);
  assert.equal(g.inbound("chat", 7).action, "pass");
});

test("allow never counts or drops; watch counts but passes; block drops everything droppable", () => {
  const rule = { 1: "allow", 2: "watch", 3: "block" };
  const g = createGuard({ getSettings: S, getRule: (id) => rule[id], now: clock });
  let a = 0, w = 0, b = 0;
  for (let i = 0; i < 40; i++) {
    if (g.inbound("pose", 1).action === "pass") a++;
    if (g.inbound("pose", 2).action === "pass") w++;
    if (g.inbound("chat", 3).action === "pass") b++;
  }
  assert.equal(a, 40); assert.equal(w, 40); assert.equal(b, 0);
  assert.equal(g.activity(1), 0);
  assert.ok(g.activity(2) > 8);
});

test("droppable=false (item syncs by default) counts and flags but never drops", () => {
  const trips = [];
  const g = createGuard({ getSettings: S, getRule: () => "throttle", now: clock, onTrip: (x) => trips.push(x) });
  let ok = 0;
  for (let i = 0; i < 30; i++) if (g.inbound("item", 9, false).action === "pass") ok++;
  assert.equal(ok, 30);
  assert.equal(trips.length, 1);
});

test("safe mode halves the limits", () => {
  let safe = true;
  const g = createGuard({ getSettings: S, getRule: () => "throttle", now: clock, isSafe: () => safe });
  let ok = 0;
  for (let i = 0; i < 20; i++) if (g.inbound("pose", 11).action === "pass") ok++;
  assert.equal(ok, 4);
});

test("slow, normal activity is never throttled", () => {
  const g = createGuard({ getSettings: S, getRule: () => "throttle", now: clock });
  for (let i = 0; i < 100; i++) { assert.equal(g.inbound("pose", 12).action, "pass"); t += 2000; }
});

test("coalescer merges a burst: first goes out, the rest collapse into the latest", () => {
  const sent = [], timers = [];
  let now = 5000;
  const co = createCoalescer({ send: (n, a) => sent.push([n, a]), getSettings: S, now: () => now, setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length; } });
  const results = [];
  for (let i = 0; i < 50; i++) results.push(co.push("ChatRoomCharacterPoseUpdate", [{ Pose: i }]));
  assert.equal(results[0], "send");
  assert.ok(results.slice(1).every((r) => r === "deferred"));
  assert.equal(timers.length, 1, "one timer, not one per message");
  now += 400;
  timers[0].fn();
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0], ["ChatRoomCharacterPoseUpdate", [{ Pose: 49 }]], "the latest state wins");
  assert.equal(co.merged, 48);
});

test("coalescer never touches chat or unknown messages, and keys items per target+group", () => {
  const co = createCoalescer({ send() {}, getSettings: S, now: clock, setTimer: () => 1 });
  for (let i = 0; i < 20; i++) assert.equal(co.push("ChatRoomChat", [{ Content: "hi", Type: "Chat" }]), "send");
  assert.equal(coalesceKey("ChatRoomChat", []), null);
  assert.notEqual(coalesceKey("ChatRoomCharacterItemUpdate", [{ Target: 1, Group: "ItemArms" }]), coalesceKey("ChatRoomCharacterItemUpdate", [{ Target: 1, Group: "ItemLegs" }]));
  assert.notEqual(coalesceKey("ChatRoomCharacterItemUpdate", [{ Target: 1, Group: "ItemArms" }]), coalesceKey("ChatRoomCharacterItemUpdate", [{ Target: 2, Group: "ItemArms" }]));
});

test("outbound off = nothing is deferred", () => {
  const co = createCoalescer({ send() {}, getSettings: () => ({ ...S(), outbound: false }), now: clock, setTimer: () => 1 });
  for (let i = 0; i < 10; i++) assert.equal(co.push("ChatRoomCharacterPoseUpdate", [{}]), "send");
});

console.log(`limiter: ${passed} tests passed`);
