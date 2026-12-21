// Starts everything. Waits until the game has defined the functions we hook (the page loads in stages).
import { W, VERSION, DUPLICATE, now } from "./00-core.js";
import { settings, effectiveRule } from "./01-settings.js";
import { label, nameOf } from "../game/02-game-helpers.js";
import { initSdk, status as hookStatus } from "../game/12-hooks.js";
import { createGuard, createCoalescer } from "../guard/03-limiter.js";
import { log, note } from "../guard/04-events.js";
import { installInbound } from "../guard/05-inbound.js";
import { installOutbound } from "../guard/06-outbound.js";
import { installRelog, isSafe, relogStatus, joinNow, cancelPending } from "../guard/07-relog.js";
import { maybeEscalate } from "../guard/08-escalate.js";
import { buildUI } from "../ui/13-panel.js";

const NEEDED = ["ServerSend", "ChatRoomMessage", "ServerDisconnect"];

function start() {
  initSdk();

  const guard = createGuard({
    getSettings: () => settings,
    getRule: effectiveRule,
    now,
    isSafe,
    onTrip: (t) => {
      const name = nameOf(t.id);
      const who = label(t.id);   // HTML-escaped: for the in-game chat note only
      const plain = (name ? name + " " : "") + "#" + t.id;   // the Log tab escapes it itself
      const escalated = maybeEscalate(t.id, t.rule, name);
      const action = escalated ? "auto-blocked after repeated trips"
        : t.rule === "throttle" ? "dropping it for " + t.cooldownSec + "s"
        : t.rule === "block" ? "blocked" : "only logging (rule: " + t.rule + ")";
      log("warn", `${plain} is spamming ${t.kind}: ${t.count}/${t.limit} in ${settings.windowSec}s, ${action}`);
      note("trip|" + t.id + "|" + t.kind, `${who} is spamming ${t.kind} (${t.count}/${t.limit}), ${action}.`);
    },
  });

  let outbound = null;
  const coalescer = { top: () => (outbound ? outbound.co.top() : []) };
  const ok = {};
  Object.assign(ok, installInbound(guard));
  outbound = installOutbound((send) => createCoalescer({ send, getSettings: () => settings, now, isSafe }));
  ok.ServerSend = outbound.ok;
  Object.assign(ok, installRelog());

  const ui = buildUI({ guard, coalescer });
  W.PlaymatesWarden = { version: VERSION, settings, guard, hooks: hookStatus, relog: { status: relogStatus, joinNow, cancel: cancelPending }, open: ui.open };
  const bad = Object.entries(hookStatus).filter(([, v]) => !/^hooked/.test(v)).map(([k, v]) => k + ": " + v);
  log(bad.length ? "warn" : "info", `Playmates-Warden v${VERSION} started` + (bad.length ? "; hooks missing: " + bad.join(", ") : ""));
}

if (!DUPLICATE) {
  let tries = 0;
  const wait = setInterval(() => {
    const ready = NEEDED.every((fn) => typeof W[fn] === "function");
    if (ready || ++tries > 120) {
      clearInterval(wait);
      try { start(); } catch (e) { console.error("[Warden] failed to start:", e); }
    }
  }, 500);
}
