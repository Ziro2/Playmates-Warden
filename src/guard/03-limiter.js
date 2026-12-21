// The two decision engines. They are plain logic with everything injected (clock, timers, settings, sender), so tests/limiter.mjs
// can run them without the game.
//
//  createGuard     INCOMING: counts what each player does to the room (poses, chat, activities, item changes) in a sliding window.
//                  Over the limit -> a per-player, per-kind cooldown starts. "throttle" and "block" players get dropped while it lasts.
//  createCoalescer OUTGOING: spammy updates from *my* client (pose / item / expression / full-character) are merged: at most one
//                  per key every outMinMs, and the latest state always wins, so nothing is lost, only the flood.

export function createGuard({ getSettings, getRule, now = Date.now, isSafe = () => false, onTrip = () => {} }) {
  const hits = new Map();    // "kind|id" -> [timestamps]
  const cool = new Map();    // "kind|id" -> cooldown end
  const drops = new Map();   // id -> dropped count
  let droppedTotal = 0;

  const prune = (arr, t, w) => { let i = 0; while (i < arr.length && t - arr[i] >= w) i++; if (i) arr.splice(0, i); };

  function inbound(kind, id, droppable = true) {
    id = String(id);
    const s = getSettings(), rule = getRule(id), t = now();
    if (rule === "allow") return { action: "pass", rule, count: 0, limit: 0, tripped: false };

    const k = kind + "|" + id;
    let arr = hits.get(k);
    if (!arr) hits.set(k, (arr = []));
    prune(arr, t, s.windowSec * 1000);
    arr.push(t);

    const limit = Math.max(1, Math.floor((s.limits[kind] || 10) * (isSafe() ? s.safeFactor : 1)));
    const over = arr.length > limit;
    let until = cool.get(k) || 0, tripped = false;
    if (over && until <= t) {
      until = t + s.cooldownSec * 1000;
      cool.set(k, until);
      tripped = true;
      try { onTrip({ id, kind, count: arr.length, limit, rule, cooldownSec: s.cooldownSec }); } catch (e) { /* a broken listener must not break the guard */ }
    }
    const cooling = until > t;

    let drop = null;
    if (droppable) {
      if (rule === "block") drop = "blocked";
      else if (rule === "throttle" && (over || cooling)) drop = over ? "over-limit" : "cooldown";
    }
    if (drop) { drops.set(id, (drops.get(id) || 0) + 1); droppedTotal++; return { action: "drop", reason: drop, rule, count: arr.length, limit, tripped }; }
    return { action: "pass", rule, count: arr.length, limit, tripped, cooling };
  }

  // how many things this player did in the window, all kinds together
  function activity(id) {
    id = String(id);
    const s = getSettings(), t = now();
    let n = 0;
    for (const kind of Object.keys(s.limits)) {
      const arr = hits.get(kind + "|" + id);
      if (arr) { prune(arr, t, s.windowSec * 1000); n += arr.length; }
    }
    return n;
  }
  // ms until the longest running cooldown of this player ends (0 = none)
  function cooldownLeft(id) {
    id = String(id);
    const s = getSettings(), t = now();
    let max = 0;
    for (const kind of Object.keys(s.limits)) max = Math.max(max, (cool.get(kind + "|" + id) || 0) - t);
    return Math.max(0, max);
  }
  const dropped = (id) => drops.get(String(id)) || 0;
  function clear() { hits.clear(); cool.clear(); drops.clear(); droppedTotal = 0; }
  function releaseAll() { cool.clear(); }

  return { inbound, activity, cooldownLeft, dropped, clear, releaseAll, get droppedTotal() { return droppedTotal; } };
}

// Outgoing messages worth merging. Everything else (chat, joins, account calls ...) is never touched.
const COALESCE = new Set([
  "ChatRoomCharacterUpdate", "ChatRoomCharacterPoseUpdate", "ChatRoomCharacterExpressionUpdate",
  "ChatRoomCharacterItemUpdate", "ChatRoomCharacterArousalUpdate",
]);

export function coalesceKey(name, args) {
  if (!COALESCE.has(name)) return null;
  const d = args && args[0];
  if (name === "ChatRoomCharacterItemUpdate" && d) return name + "|" + d.Target + "|" + d.Group;
  if (name === "ChatRoomCharacterExpressionUpdate" && d) return name + "|" + d.Group;
  return name;
}

export function createCoalescer({ send, getSettings, now = Date.now, setTimer = setTimeout, isSafe = () => false, keyOf = coalesceKey }) {
  const state = new Map();   // key -> { last, pending, timer }
  let attempts = [];         // [time, name] of everything the game tried to send, last 10 s (for the diagnostics list)
  let merged = 0;

  function push(name, args) {
    const t = now(), s = getSettings();
    attempts.push([t, name]);
    while (attempts.length && t - attempts[0][0] > 10000) attempts.shift();

    const key = s.outbound ? keyOf(name, args) : null;
    if (!key) return "send";
    let e = state.get(key);
    if (!e) state.set(key, (e = { last: 0, pending: null, timer: null }));
    const gap = s.outMinMs * (isSafe() ? 3 : 1);
    if (!e.pending && t - e.last >= gap) { e.last = t; return "send"; }

    if (e.pending) merged++;
    e.pending = { name, args };
    if (!e.timer) e.timer = setTimer(() => flush(key), Math.max(0, gap - (t - e.last)));
    return "deferred";
  }

  function flush(key) {
    const e = state.get(key);
    if (!e) return;
    e.timer = null;
    if (!e.pending) return;
    const p = e.pending;
    e.pending = null;
    e.last = now();
    send(p.name, p.args);
  }

  // what the game tried to send in the last 10 s, most frequent first
  function top(n = 6) {
    const t = now(), c = new Map();
    for (const [at, name] of attempts) if (t - at <= 10000) c.set(name, (c.get(name) || 0) + 1);
    return [...c.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);
  }

  return { push, flush, top, get merged() { return merged; } };
}
