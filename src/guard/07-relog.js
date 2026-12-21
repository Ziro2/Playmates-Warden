// RELOG-LOOP guard. How the loop happens (from the game's Server.js): a disconnect saves RelogData, you log back in,
// ServerHandleRelog() calls ServerRoomJoin() and drops you straight back into the room that kicked you.
// This module counts disconnects, and when they repeat it (1) delays that automatic rejoin with a growing backoff and
// (2) turns on "safe mode" (stricter limits, slower outgoing updates) for a while after every relog.
import { W, now, MIN } from "../core/00-core.js";
import { settings, readStore, writeStore } from "../core/01-settings.js";
import { hook } from "../game/12-hooks.js";
import { log } from "./04-events.js";

const WINDOW = 3 * MIN;
let safeUntil = 0, relogUntil = 0, joinBypass = false, pending = null;

const isSafe = () => now() < safeUntil;
const history = () => readStore("disconnects", []).filter((e) => now() - e.t < WINDOW);

function status() {
  const n = history().length;
  const loop = !!settings.relogGuard && n >= settings.relogTrips;
  const backoffMs = loop ? Math.min(15000 * Math.pow(2, n - settings.relogTrips), 5 * MIN) : 0;
  return { disconnects: n, loop, backoffMs, safeLeftMs: Math.max(0, safeUntil - now()), pendingLeftMs: pending ? Math.max(0, pending.at - now()) : 0, pending: !!pending };
}

function joinNow() {
  if (!pending) return false;
  clearTimeout(pending.timer);
  const args = pending.args;
  pending = null;
  joinBypass = true;
  try { W.ServerRoomJoin(...args); log("info", "rejoining the room"); } catch (e) { log("warn", "rejoin failed: " + (e && e.message)); }
  finally { joinBypass = false; }
  return true;
}
function cancelPending() {
  if (!pending) return false;
  clearTimeout(pending.timer);
  pending = null;
  log("info", "automatic rejoin cancelled");
  return true;
}
function clearHistory() { writeStore("disconnects", []); safeUntil = 0; log("info", "relog history cleared"); }

export function installRelog() {
  const ok = {};

  ok.ServerDisconnect = hook("ServerDisconnect", 10, (args, next) => {
    try {
      const h = history(), last = h[h.length - 1], reason = String(args[0] == null ? "connection lost" : args[0]).slice(0, 60);
      // one real disconnect fires this twice (ForceDisconnect, then the socket's own disconnect): count it once
      if (last && now() - last.t < 3000) { if (args[0] != null) last.reason = reason; }
      else h.push({ t: now(), reason });
      writeStore("disconnects", h.slice(-20));
      const s = status();
      log(s.loop ? "warn" : "info", "disconnected (" + reason + ")" + (s.loop ? " - relog loop: " + s.disconnects + " disconnects in 3 min" : ""));
    } catch (e) { /* ignore */ }
    return next(args);
  });

  ok.ServerHandleRelog = hook("ServerHandleRelog", 10, (args, next) => {
    relogUntil = now() + 8000;
    if (settings.relogGuard) safeUntil = now() + settings.safeModeSec * 1000;
    return next(args);
  });

  ok.ServerRoomJoin = hook("ServerRoomJoin", 10, (args, next) => {
    try {
      const s = status();
      if (!joinBypass && !pending && now() < relogUntil && s.loop) {
        pending = { args, at: now() + s.backoffMs, timer: setTimeout(joinNow, s.backoffMs) };
        log("warn", "relog loop: automatic rejoin delayed " + Math.round(s.backoffMs / 1000) + "s (open the Warden panel to join now or cancel)");
        return;
      }
    } catch (e) { /* on any doubt let the game rejoin */ }
    return next(args);
  });

  return ok;
}

export { isSafe, status as relogStatus, joinNow, cancelPending, clearHistory };
