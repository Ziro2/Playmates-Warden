// Repeat-offender escalation. A player who keeps tripping the "throttle" limit gets promoted straight to "block"
// (an explicit per-player rule), instead of you having to notice and do it yourself.
// Only "throttle" trips count (an explicit "watch" means you asked to just observe, and "block"/"allow" are already final),
// and a player already explicitly ruled is left alone, so this never fights a rule you set on purpose afterwards.
import { now } from "../core/00-core.js";
import { settings, readStore, writeStore, setRule, ruleOf } from "../core/01-settings.js";

const KEY = "trips";

function recordTrip(id) {
  id = String(id);
  const all = readStore(KEY, {});
  const t = now(), windowMs = settings.autoBlockWindowSec * 1000;
  // prune every player's history while we're here, so the store can't grow without bound
  for (const k of Object.keys(all)) {
    all[k] = all[k].filter((x) => t - x < windowMs);
    if (!all[k].length) delete all[k];
  }
  const arr = all[id] || (all[id] = []);
  arr.push(t);
  writeStore(KEY, all);
  return arr.length;
}

function clearTrips() { writeStore(KEY, {}); }

// returns true when this trip just caused an auto-block
function maybeEscalate(id, rule, name) {
  if (!settings.autoBlock || rule !== "throttle") return false;
  if (ruleOf(id)) return false;   // you already set an explicit rule for this player: never override it
  const count = recordTrip(id);
  if (count < settings.autoBlockTrips) return false;
  setRule(id, "block", name);
  return true;
}

export { maybeEscalate, clearTrips };
