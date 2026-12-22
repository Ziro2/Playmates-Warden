// Integration test: loads the real modules against a fake game (no bcModSdk -> the wrap-the-global fallback path) and drives
// the hooks the way the game's socket handlers would.
import assert from "node:assert/strict";

// ---- fake game ----
globalThis.window = globalThis;
const mem = new Map();
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
globalThis.Player = { MemberNumber: 1 };
globalThis.ChatRoomCharacter = [{ MemberNumber: 1, Name: "Me" }, { MemberNumber: 123, Name: "Spammer" }];
const game = { chat: [], pose: [], expr: [], item: [], sent: [], joins: [], locals: [] };
globalThis.ChatRoomMessage = (d) => { game.chat.push(d); };
globalThis.ChatRoomSyncPose = (d) => { game.pose.push(d); };
globalThis.ChatRoomSyncExpression = (d) => { game.expr.push(d); };
globalThis.ChatRoomSyncItem = (d) => { game.item.push(d); };
globalThis.ChatRoomSendLocal = (t) => { game.locals.push(t); };
globalThis.ServerSend = (name, ...a) => { game.sent.push([name, ...a]); };
globalThis.ServerDisconnect = () => {};
globalThis.ServerRoomJoin = (name) => { game.joins.push(name); };
globalThis.ServerHandleRelog = () => { globalThis.ServerRoomJoin("TestRoom"); };   // what the real one does after a relog

const core = await import("../src/core/00-core.js");
const st = await import("../src/core/01-settings.js");
const { createGuard, createCoalescer } = await import("../src/guard/03-limiter.js");
const { initSdk, status } = await import("../src/game/12-hooks.js");
const { installInbound } = await import("../src/guard/05-inbound.js");
const { installOutbound } = await import("../src/guard/06-outbound.js");
const relog = await import("../src/guard/07-relog.js");
const { maybeEscalate, clearTrips } = await import("../src/guard/08-escalate.js");

assert.equal(initSdk(), false, "no sdk in the fake game: fallback wrapping is used");
const guard = createGuard({
  getSettings: () => st.settings, getRule: st.effectiveRule, now: core.now, isSafe: relog.isSafe,
  onTrip: (t) => maybeEscalate(t.id, t.rule, null),
});
installInbound(guard);
const out = installOutbound((send) => createCoalescer({ send, getSettings: () => st.settings, now: core.now, isSafe: relog.isSafe }));
relog.installRelog();

let passed = 0;
const test = async (name, fn) => { await fn(); passed++; console.log("  ✓ " + name); };
// clears per-test game/guard state AND the escalation trip history, so one test's trips can never leak into the next
// test's assumption that player 123 is still on the plain default "throttle" rule (the dedicated escalation test below
// manages its own reset/cleanup instead of relying on this).
const reset = () => {
  for (const k of ["chat", "pose", "expr", "item", "sent", "joins", "locals"]) game[k].length = 0;
  guard.clear();
  clearTrips();
  st.setRule(123, "default");
};

await test("all hooks installed", () => {
  for (const fn of ["ChatRoomMessage", "ChatRoomSyncPose", "ChatRoomSyncExpression", "ChatRoomSyncItem", "ServerSend", "ServerDisconnect", "ServerHandleRelog", "ServerRoomJoin"])
    assert.equal(status[fn], "hooked", fn);
});

await test("pose spam from the throne user is dropped after the limit", () => {
  reset();
  for (let i = 0; i < 40; i++) ChatRoomSyncPose({ MemberNumber: 123, Pose: ["Kneel" + i] });
  assert.equal(game.pose.length, 8);
});

await test("a normal player is untouched, and 'allow' lifts all limits", () => {
  reset();
  st.setRule(123, "allow", "Spammer");
  for (let i = 0; i < 40; i++) ChatRoomSyncPose({ MemberNumber: 123, Pose: [] });
  assert.equal(game.pose.length, 40);
  st.setRule(123, "default");
});

await test("my own messages, Hidden messages and joins are never dropped", () => {
  reset();
  for (let i = 0; i < 60; i++) {
    ChatRoomMessage({ Type: "Chat", Sender: 1, Content: "me" });
    ChatRoomMessage({ Type: "Hidden", Sender: 123, Content: "BnBPMMsg" });
    ChatRoomMessage({ Type: "Action", Content: "ServerEnter" });   // no sender
  }
  assert.equal(game.chat.length, 180);
});

await test("chat flood is dropped; spam from one player does not affect another", () => {
  reset();
  for (let i = 0; i < 40; i++) ChatRoomMessage({ Type: "Chat", Sender: 123, Content: "x" });
  const spam = game.chat.length;
  ChatRoomMessage({ Type: "Chat", Sender: 456, Content: "hello" });
  assert.equal(spam, 12);
  assert.equal(game.chat.length, 13);
});

await test("activity spam is limited too", () => {
  reset();
  for (let i = 0; i < 40; i++) ChatRoomMessage({ Type: "Activity", Sender: 123, Content: "ActivityOrgasm" });
  assert.equal(game.chat.length, 10);
});

await test('"Action"-type messages (room joins/leaves and other system narration) are NEVER dropped, even for a blocked player', () => {
  reset();
  st.setRule(123, "block", "Spammer");
  for (let i = 0; i < 40; i++) ChatRoomMessage({ Type: "Action", Sender: 123, Content: "ServerEnter" });
  assert.equal(game.chat.length, 40);
  st.setRule(123, "default");
});

await test("block drops all chat; item syncs only dropped when switched on", () => {
  reset();
  st.setRule(123, "block", "Spammer");
  ChatRoomMessage({ Type: "Chat", Sender: 123, Content: "x" });
  assert.equal(game.chat.length, 0);
  st.setRule(123, "default");
  reset();
  for (let i = 0; i < 30; i++) ChatRoomSyncItem({ Source: 123, Item: { Target: 1, Group: "ItemDevices" } });
  assert.equal(game.item.length, 30, "default: counted, not dropped");
  st.setSetting("dropItemSyncs", true);
  reset();
  for (let i = 0; i < 30; i++) ChatRoomSyncItem({ Source: 123, Item: { Target: 1, Group: "ItemDevices" } });
  assert.equal(game.item.length, 10);
  st.setSetting("dropItemSyncs", false);
});

await test("a broken payload never throws into the game", () => {
  assert.doesNotThrow(() => { ChatRoomMessage(undefined); ChatRoomMessage(null); ChatRoomSyncPose({}); ChatRoomSyncItem({}); ServerSend(); });
});

await test("outgoing pose flood: first goes out, the burst is merged, the latest state is delivered", async () => {
  reset();
  st.setSetting("outMinMs", 30);
  for (let i = 0; i < 50; i++) ServerSend("ChatRoomCharacterPoseUpdate", { Pose: ["p" + i] });
  assert.equal(game.sent.length, 1);
  await new Promise((r) => setTimeout(r, 90));
  assert.equal(game.sent.length, 2);
  assert.deepEqual(game.sent[1], ["ChatRoomCharacterPoseUpdate", { Pose: ["p49"] }]);
});

await test("chat and unknown outgoing messages pass straight through, in order", () => {
  reset();
  for (let i = 0; i < 10; i++) ServerSend("ChatRoomChat", { Content: "m" + i, Type: "Chat" });
  assert.equal(game.sent.length, 10);
  assert.equal(game.sent[9][1].Content, "m9");
});

await test("outbound switch off = untouched", () => {
  reset();
  st.setSetting("outbound", false);
  for (let i = 0; i < 20; i++) ServerSend("ChatRoomCharacterPoseUpdate", { Pose: [] });
  assert.equal(game.sent.length, 20);
  st.setSetting("outbound", true);
});

await test("no loop: automatic rejoin after a relog goes through normally", () => {
  reset();
  mem.clear();
  ServerDisconnect("connection lost");
  ServerHandleRelog();
  assert.deepEqual(game.joins, ["TestRoom"]);
  assert.equal(relog.isSafe(), true, "safe mode starts after every relog");
});

await test("relog loop: the automatic rejoin is held back, then joinNow / cancel work", () => {
  reset();
  const t = Date.now();
  mem.set("PlaymatesWarden.disconnects", JSON.stringify([{ t: t - 20000, reason: "a" }, { t: t - 10000, reason: "b" }]));
  ServerDisconnect("ErrorRateLimited");
  const s = relog.relogStatus();
  assert.equal(s.loop, true);
  assert.equal(s.disconnects, 3);
  assert.equal(s.backoffMs, 30000);
  ServerHandleRelog();
  assert.deepEqual(game.joins, [], "rejoin delayed");
  assert.equal(relog.relogStatus().pending, true);
  assert.equal(relog.joinNow(), true);
  assert.deepEqual(game.joins, ["TestRoom"]);
  assert.equal(relog.relogStatus().pending, false);
  ServerHandleRelog();
  assert.equal(relog.relogStatus().pending, true);
  assert.equal(relog.cancelPending(), true);
  assert.deepEqual(game.joins, ["TestRoom"], "cancelled: no join");
});

await test("a disconnect reported twice (force + socket) counts once", () => {
  reset();
  mem.clear();
  ServerDisconnect("ErrorRateLimited"); ServerDisconnect();
  assert.equal(relog.relogStatus().disconnects, 1);
});

await test("relogGuard off = never delays the rejoin", () => {
  reset();
  const t = Date.now();
  mem.set("PlaymatesWarden.disconnects", JSON.stringify([{ t: t - 20000, reason: "a" }, { t: t - 10000, reason: "b" }]));
  st.setSetting("relogGuard", false);
  ServerHandleRelog();
  assert.deepEqual(game.joins, ["TestRoom"]);
  st.setSetting("relogGuard", true);
});

await test("a repeat throne-spam offender gets auto-blocked end to end", async () => {
  reset();
  clearTrips();
  st.resetRules();
  st.setSetting("limits.pose", 2);
  st.setSetting("windowSec", 1);
  st.setSetting("cooldownSec", 1);
  st.setSetting("autoBlockTrips", 2);
  try {
    for (let round = 0; round < 2; round++) {
      for (let i = 0; i < 10; i++) ChatRoomSyncPose({ MemberNumber: 123, Pose: ["p" + i] });
      await new Promise((r) => setTimeout(r, 1100));   // let the cooldown (and the counting window) clear for the next round
    }
    assert.equal(st.ruleOf(123), "block", "escalated to an explicit block after 2 trips");
    game.pose.length = 0; guard.clear();   // NOT reset(): that would also clear the rule we just asserted escalated
    ChatRoomSyncPose({ MemberNumber: 123, Pose: ["after"] });
    assert.equal(game.pose.length, 0, "now blocked outright, not just throttled");
  } finally {
    st.setSetting("limits.pose", 8); st.setSetting("windowSec", 10); st.setSetting("cooldownSec", 30); st.setSetting("autoBlockTrips", 3);
    st.setRule(123, "default"); clearTrips();
  }
});

console.log(`hooks: ${passed} tests passed`);
process.exit(0);   // the guard's own timers shouldn't keep the test process alive
