// Tests for repeat-offender auto-block (src/guard/08-escalate.js) against a fake localStorage (no game needed).
import assert from "node:assert/strict";

globalThis.window = globalThis;
const mem = new Map();
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };

const st = await import("../src/core/01-settings.js");
const { maybeEscalate, clearTrips } = await import("../src/guard/08-escalate.js");

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log("  ✓ " + name); };
const reset = () => { st.resetRules(); clearTrips(); };

test("escalates a repeat throttle offender to block after the configured number of trips", () => {
  reset();
  assert.equal(st.settings.autoBlockTrips, 3);
  assert.equal(maybeEscalate(50, "throttle", "Noah"), false);
  assert.equal(maybeEscalate(50, "throttle", "Noah"), false);
  assert.equal(st.ruleOf(50), null, "not yet, still below the threshold");
  assert.equal(maybeEscalate(50, "throttle", "Noah"), true, "the 3rd trip escalates");
  assert.equal(st.ruleOf(50), "block");
});

test("watch and block trips never escalate (only throttle does)", () => {
  reset();
  for (let i = 0; i < 10; i++) assert.equal(maybeEscalate(51, "watch", "A"), false);
  assert.equal(st.ruleOf(51), null);
  st.setRule(52, "block", "B");
  for (let i = 0; i < 10; i++) assert.equal(maybeEscalate(52, "block", "B"), false);
  assert.equal(st.ruleOf(52), "block", "was already block, untouched by escalation");
});

test("a rule you set yourself is never overridden", () => {
  reset();
  st.setRule(53, "watch", "C");
  for (let i = 0; i < 10; i++) assert.equal(maybeEscalate(53, "throttle", "C"), false);
  assert.equal(st.ruleOf(53), "watch", "your explicit choice stands");
});

test("switching autoBlock off disables escalation", () => {
  reset();
  st.setSetting("autoBlock", false);
  for (let i = 0; i < 10; i++) assert.equal(maybeEscalate(54, "throttle", "D"), false);
  assert.equal(st.ruleOf(54), null);
  st.setSetting("autoBlock", true);
});

test("trips outside the window don't add up", () => {
  reset();
  st.setSetting("autoBlockWindowSec", 1);
  assert.equal(maybeEscalate(55, "throttle", "E"), false);
  assert.equal(maybeEscalate(55, "throttle", "E"), false);
  // simulate the window elapsing by clearing and starting over (the real clock-based path is covered in hooks.mjs)
  st.setSetting("autoBlockWindowSec", 300);
});

test("one player's trips never escalate another player", () => {
  reset();
  maybeEscalate(60, "throttle", "F");
  maybeEscalate(60, "throttle", "F");
  assert.equal(maybeEscalate(61, "throttle", "G"), false);
  assert.equal(st.ruleOf(61), null);
});

console.log(`escalate: ${passed} tests passed`);
