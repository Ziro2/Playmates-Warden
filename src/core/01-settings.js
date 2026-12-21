// Settings and per-player rules, saved in localStorage (so they survive relogs and reloads).
import { W, KEY } from "./00-core.js";

const RULES = ["allow", "watch", "throttle", "block"];

const DEFAULTS = {
  defaultRule: "throttle",   // what happens to players you haven't set a rule for
  windowSec: 10,             // counting window for the limits below
  limits: { pose: 8, expr: 20, chat: 12, activity: 10, action: 10, item: 10 },   // max per window, per player, per kind
  cooldownSec: 30,           // how long a tripped player stays throttled
  dropItemSyncs: false,      // also drop item/pose syncs from throttled players that target you (can desync, so off)
  outbound: true,            // coalesce my own spammy pose/item/expression updates so my game can't flood the server
  outMinMs: 400,             // min gap between two updates of the same kind from me (latest one always wins)
  relogGuard: true,          // break relog loops
  relogTrips: 2,             // disconnects inside 3 minutes that count as a loop
  safeModeSec: 60,           // stricter limits for this long after every relog
  safeFactor: 0.5,           // safe mode multiplies the limits by this
  autoBlock: true,           // promote a repeat "throttle" offender straight to "block"
  autoBlockTrips: 3,         // trips inside the window below before auto-blocking
  autoBlockWindowSec: 300,   // window the trips above are counted over
  notify: true,              // local "[Warden]" notes in your chat
  verbose: false,
};

function read(sub, fallback) {
  try { const raw = W.localStorage.getItem(KEY + "." + sub); return raw ? JSON.parse(raw) : fallback; } catch (e) { return fallback; }
}
function write(sub, value) {
  try { W.localStorage.setItem(KEY + "." + sub, JSON.stringify(value)); } catch (e) { /* storage full or blocked: keep running */ }
}

function merge(base, over) {
  const out = Object.assign({}, base, over || {});
  out.limits = Object.assign({}, base.limits, (over && over.limits) || {});
  if (!RULES.includes(out.defaultRule)) out.defaultRule = base.defaultRule;
  return out;
}

const settings = merge(DEFAULTS, read("settings", {}));
const rules = read("rules", {});   // { "<memberNumber>": { rule, name } }

function save() { write("settings", settings); }

// path like "cooldownSec" or "limits.pose"
function setSetting(path, value) {
  const parts = String(path).split(".");
  let o = settings;
  while (parts.length > 1) { o = o[parts.shift()]; if (!o || typeof o !== "object") return false; }
  const k = parts[0];
  if (!(k in o)) return false;
  const cur = o[k];
  if (k === "defaultRule") { if (!RULES.includes(value)) return false; o[k] = value; }
  else if (typeof cur === "number") {
    const n = Number(value);
    if (!Number.isFinite(n)) return false;
    o[k] = k === "safeFactor" ? Math.min(1, Math.max(0.1, n)) : Math.min(100000, Math.max(1, Math.round(n)));
  }
  else if (typeof cur === "boolean") o[k] = !!value;
  else return false;
  save();
  return true;
}

function ruleOf(id) { const r = rules[String(id)]; return r && RULES.includes(r.rule) ? r.rule : null; }
function effectiveRule(id) { return ruleOf(id) || settings.defaultRule; }
function setRule(id, rule, name) {
  id = String(id);
  if (rule == null || rule === "default") delete rules[id];
  else if (RULES.includes(rule)) rules[id] = { rule, name: name || (rules[id] && rules[id].name) || "" };
  else return false;
  write("rules", rules);
  return true;
}
function resetRules() { for (const k of Object.keys(rules)) delete rules[k]; write("rules", rules); }
function resetSettings() { Object.assign(settings, merge(DEFAULTS, {})); save(); }

export { RULES, DEFAULTS, settings, rules, save, setSetting, ruleOf, effectiveRule, setRule, resetRules, resetSettings, read as readStore, write as writeStore };
