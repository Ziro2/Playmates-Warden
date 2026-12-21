// ==UserScript==
// @name         Playmates-Warden
// @namespace    playmateswarden
// @version      0.3.0
// @description  Anti-spam shield for Bondage Club: stops pose/chat/item spam (throne spam), merges my own flood of updates so the game doesn't rate-limit, breaks relog loops, with a per-player control panel.
// @author       Ziro2
// @homepageURL  https://github.com/Ziro2/Playmates-Warden
// @supportURL   https://github.com/Ziro2/Playmates-Warden/issues
// @updateURL    https://raw.githubusercontent.com/Ziro2/Playmates-Warden/main/dist/playmates-warden.user.js
// @downloadURL  https://raw.githubusercontent.com/Ziro2/Playmates-Warden/main/dist/playmates-warden.user.js
// @match        *://*.bondageprojects.elementfx.com/*
// @match        *://bondageprojects.elementfx.com/*
// @match        *://*.bondage-europe.com/*
// @match        *://bondage-europe.com/*
// @match        *://*.bondageprojects.com/*
// @match        *://bondageprojects.com/*
// @match        *://*.bondage-asia.com/*
// @match        *://bondage-asia.com/*
// @match        *://*.bondageeurope.com/*
// @match        *://bondageeurope.com/*
// @grant        none
// @run-at       document-end
// ==/UserScript==
//
// WHAT IT HOOKS (through the game's mod SDK, window.bcModSdk, when present; otherwise by wrapping the global function)
//  • INCOMING: ChatRoomMessage, ChatRoomSyncPose, ChatRoomSyncExpression, ChatRoomSyncItem: counted per player; spam from throttled/blocked players is dropped.
//  • OUTGOING: ServerSend: pose/item/expression/character updates from you are merged (latest wins) so a flood can't trip the server's rate limit.
//  • RELOG LOOP: ServerDisconnect, ServerHandleRelog, ServerRoomJoin: repeated disconnects delay the automatic rejoin (backoff) and switch on safe mode.
//  Nothing is changed for players you set to "allow". Hidden messages (other add-ons' traffic) are never touched.
//
// BUILT FILE: don't edit this. The source is the ES modules in src/ at https://github.com/Ziro2/Playmates-Warden (npm run build).

(() => {
  // src/core/00-core.js
  var W = window;
  var VERSION = "0.3.0";
  var DUPLICATE = !!W.__playmatesWarden;
  if (!DUPLICATE) W.__playmatesWarden = VERSION;
  var KEY = "PlaymatesWarden";
  var MIN = 6e4;
  var now = () => Date.now();
  var esc = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);

  // src/core/01-settings.js
  var RULES = ["allow", "watch", "throttle", "block"];
  var DEFAULTS = {
    defaultRule: "throttle",
    // what happens to players you haven't set a rule for
    windowSec: 10,
    // counting window for the limits below
    limits: { pose: 8, expr: 20, chat: 12, activity: 10, action: 10, item: 10 },
    // max per window, per player, per kind
    cooldownSec: 30,
    // how long a tripped player stays throttled
    dropItemSyncs: false,
    // also drop item/pose syncs from throttled players that target you (can desync, so off)
    outbound: true,
    // coalesce my own spammy pose/item/expression updates so my game can't flood the server
    outMinMs: 400,
    // min gap between two updates of the same kind from me (latest one always wins)
    relogGuard: true,
    // break relog loops
    relogTrips: 2,
    // disconnects inside 3 minutes that count as a loop
    safeModeSec: 60,
    // stricter limits for this long after every relog
    safeFactor: 0.5,
    // safe mode multiplies the limits by this
    autoBlock: true,
    // promote a repeat "throttle" offender straight to "block"
    autoBlockTrips: 3,
    // trips inside the window below before auto-blocking
    autoBlockWindowSec: 300,
    // window the trips above are counted over
    notify: true,
    // local "[Warden]" notes in your chat
    verbose: false
  };
  function read(sub, fallback) {
    try {
      const raw = W.localStorage.getItem(KEY + "." + sub);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      return fallback;
    }
  }
  function write(sub, value) {
    try {
      W.localStorage.setItem(KEY + "." + sub, JSON.stringify(value));
    } catch (e) {
    }
  }
  function merge(base, over) {
    const out = Object.assign({}, base, over || {});
    out.limits = Object.assign({}, base.limits, over && over.limits || {});
    if (!RULES.includes(out.defaultRule)) out.defaultRule = base.defaultRule;
    return out;
  }
  var settings = merge(DEFAULTS, read("settings", {}));
  var rules = read("rules", {});
  function save() {
    write("settings", settings);
  }
  function setSetting(path, value) {
    const parts = String(path).split(".");
    let o = settings;
    while (parts.length > 1) {
      o = o[parts.shift()];
      if (!o || typeof o !== "object") return false;
    }
    const k = parts[0];
    if (!(k in o)) return false;
    const cur = o[k];
    if (k === "defaultRule") {
      if (!RULES.includes(value)) return false;
      o[k] = value;
    } else if (typeof cur === "number") {
      const n = Number(value);
      if (!Number.isFinite(n)) return false;
      o[k] = k === "safeFactor" ? Math.min(1, Math.max(0.1, n)) : Math.min(1e5, Math.max(1, Math.round(n)));
    } else if (typeof cur === "boolean") o[k] = !!value;
    else return false;
    save();
    return true;
  }
  function ruleOf(id) {
    const r = rules[String(id)];
    return r && RULES.includes(r.rule) ? r.rule : null;
  }
  function effectiveRule(id) {
    return ruleOf(id) || settings.defaultRule;
  }
  function setRule(id, rule, name) {
    id = String(id);
    if (rule == null || rule === "default") delete rules[id];
    else if (RULES.includes(rule)) rules[id] = { rule, name: name || rules[id] && rules[id].name || "" };
    else return false;
    write("rules", rules);
    return true;
  }
  function resetRules() {
    for (const k of Object.keys(rules)) delete rules[k];
    write("rules", rules);
  }
  function resetSettings() {
    Object.assign(settings, merge(DEFAULTS, {}));
    save();
  }

  // src/game/02-game-helpers.js
  function me() {
    try {
      return W.Player && W.Player.MemberNumber != null ? Number(W.Player.MemberNumber) : null;
    } catch (e) {
      return null;
    }
  }
  function roomChars() {
    try {
      return Array.isArray(W.ChatRoomCharacter) ? W.ChatRoomCharacter : [];
    } catch (e) {
      return [];
    }
  }
  function displayName(c) {
    try {
      if (typeof W.CharacterNickname === "function") return W.CharacterNickname(c) || c.Name;
    } catch (e) {
    }
    return c && (c.Nickname || c.Name) || "?";
  }
  function nameOf(id) {
    for (const c of roomChars()) if (String(c.MemberNumber) === String(id)) return displayName(c);
    return null;
  }
  function say(text) {
    try {
      if (typeof W.ChatRoomSendLocal === "function") W.ChatRoomSendLocal(text, 12e3);
    } catch (e) {
    }
  }
  var label = (id) => {
    const n = nameOf(id);
    return (n ? esc(n) + " " : "") + "#" + esc(id);
  };

  // src/guard/03-limiter.js
  function createGuard({ getSettings, getRule, now: now2 = Date.now, isSafe: isSafe2 = () => false, onTrip = () => {
  } }) {
    const hits = /* @__PURE__ */ new Map();
    const cool = /* @__PURE__ */ new Map();
    const drops = /* @__PURE__ */ new Map();
    let droppedTotal = 0;
    const prune = (arr, t, w) => {
      let i = 0;
      while (i < arr.length && t - arr[i] >= w) i++;
      if (i) arr.splice(0, i);
    };
    function inbound(kind, id, droppable = true) {
      id = String(id);
      const s = getSettings(), rule = getRule(id), t = now2();
      if (rule === "allow") return { action: "pass", rule, count: 0, limit: 0, tripped: false };
      const k = kind + "|" + id;
      let arr = hits.get(k);
      if (!arr) hits.set(k, arr = []);
      prune(arr, t, s.windowSec * 1e3);
      arr.push(t);
      const limit = Math.max(1, Math.floor((s.limits[kind] || 10) * (isSafe2() ? s.safeFactor : 1)));
      const over = arr.length > limit;
      let until = cool.get(k) || 0, tripped = false;
      if (over && until <= t) {
        until = t + s.cooldownSec * 1e3;
        cool.set(k, until);
        tripped = true;
        try {
          onTrip({ id, kind, count: arr.length, limit, rule, cooldownSec: s.cooldownSec });
        } catch (e) {
        }
      }
      const cooling = until > t;
      let drop = null;
      if (droppable) {
        if (rule === "block") drop = "blocked";
        else if (rule === "throttle" && (over || cooling)) drop = over ? "over-limit" : "cooldown";
      }
      if (drop) {
        drops.set(id, (drops.get(id) || 0) + 1);
        droppedTotal++;
        return { action: "drop", reason: drop, rule, count: arr.length, limit, tripped };
      }
      return { action: "pass", rule, count: arr.length, limit, tripped, cooling };
    }
    function activity(id) {
      id = String(id);
      const s = getSettings(), t = now2();
      let n = 0;
      for (const kind of Object.keys(s.limits)) {
        const arr = hits.get(kind + "|" + id);
        if (arr) {
          prune(arr, t, s.windowSec * 1e3);
          n += arr.length;
        }
      }
      return n;
    }
    function cooldownLeft(id) {
      id = String(id);
      const s = getSettings(), t = now2();
      let max = 0;
      for (const kind of Object.keys(s.limits)) max = Math.max(max, (cool.get(kind + "|" + id) || 0) - t);
      return Math.max(0, max);
    }
    const dropped = (id) => drops.get(String(id)) || 0;
    function clear() {
      hits.clear();
      cool.clear();
      drops.clear();
      droppedTotal = 0;
    }
    function releaseAll() {
      cool.clear();
    }
    return { inbound, activity, cooldownLeft, dropped, clear, releaseAll, get droppedTotal() {
      return droppedTotal;
    } };
  }
  var COALESCE = /* @__PURE__ */ new Set([
    "ChatRoomCharacterUpdate",
    "ChatRoomCharacterPoseUpdate",
    "ChatRoomCharacterExpressionUpdate",
    "ChatRoomCharacterItemUpdate",
    "ChatRoomCharacterArousalUpdate"
  ]);
  function coalesceKey(name, args) {
    if (!COALESCE.has(name)) return null;
    const d = args && args[0];
    if (name === "ChatRoomCharacterItemUpdate" && d) return name + "|" + d.Target + "|" + d.Group;
    if (name === "ChatRoomCharacterExpressionUpdate" && d) return name + "|" + d.Group;
    return name;
  }
  function createCoalescer({ send, getSettings, now: now2 = Date.now, setTimer = setTimeout, isSafe: isSafe2 = () => false, keyOf = coalesceKey }) {
    const state2 = /* @__PURE__ */ new Map();
    let attempts = [];
    let merged = 0;
    function push(name, args) {
      const t = now2(), s = getSettings();
      attempts.push([t, name]);
      while (attempts.length && t - attempts[0][0] > 1e4) attempts.shift();
      const key = s.outbound ? keyOf(name, args) : null;
      if (!key) return "send";
      let e = state2.get(key);
      if (!e) state2.set(key, e = { last: 0, pending: null, timer: null });
      const gap = s.outMinMs * (isSafe2() ? 3 : 1);
      if (!e.pending && t - e.last >= gap) {
        e.last = t;
        return "send";
      }
      if (e.pending) merged++;
      e.pending = { name, args };
      if (!e.timer) e.timer = setTimer(() => flush(key), Math.max(0, gap - (t - e.last)));
      return "deferred";
    }
    function flush(key) {
      const e = state2.get(key);
      if (!e) return;
      e.timer = null;
      if (!e.pending) return;
      const p = e.pending;
      e.pending = null;
      e.last = now2();
      send(p.name, p.args);
    }
    function top(n = 6) {
      const t = now2(), c = /* @__PURE__ */ new Map();
      for (const [at, name] of attempts) if (t - at <= 1e4) c.set(name, (c.get(name) || 0) + 1);
      return [...c.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);
    }
    return { push, flush, top, get merged() {
      return merged;
    } };
  }

  // src/guard/04-events.js
  var entries = [];
  var listeners = /* @__PURE__ */ new Set();
  function log(level, msg) {
    entries.push({ t: now(), level, msg });
    if (entries.length > 300) entries.shift();
    if (settings.verbose) console.info("[Warden]", level, msg);
    for (const f of listeners) {
      try {
        f();
      } catch (e) {
      }
    }
  }
  var onLog = (f) => {
    listeners.add(f);
    return () => listeners.delete(f);
  };
  var lastNote = /* @__PURE__ */ new Map();
  function note(key, html, gapMs = 15e3) {
    if (!settings.notify) return;
    const t = now();
    if (t - (lastNote.get(key) || 0) < gapMs) return;
    lastNote.set(key, t);
    say("[Warden] " + html);
  }

  // src/game/12-hooks.js
  var sdk = null;
  var status = {};
  function initSdk() {
    try {
      if (W.bcModSdk && typeof W.bcModSdk.registerMod === "function") {
        sdk = W.bcModSdk.registerMod({ name: "PlaymatesWarden", fullName: "Playmates-Warden", version: VERSION, repository: "https://github.com/Ziro2/Playmates-Warden" });
      }
    } catch (e) {
      sdk = null;
    }
    return !!sdk;
  }
  function hook(fn, prio, cb) {
    try {
      if (typeof W[fn] !== "function") {
        status[fn] = "missing";
        return false;
      }
      if (sdk) sdk.hookFunction(fn, prio, cb);
      else {
        const orig = W[fn];
        W[fn] = function(...args) {
          return cb(args, (a) => orig.apply(this, a));
        };
      }
      status[fn] = sdk ? "hooked (sdk)" : "hooked";
      return true;
    } catch (e) {
      status[fn] = "error: " + (e && e.message);
      return false;
    }
  }

  // src/guard/05-inbound.js
  var CHAT = /* @__PURE__ */ new Set(["Chat", "Emote", "Whisper"]);
  var notMe = (id) => id != null && Number(id) !== me();
  function installInbound(guard) {
    const ok = {};
    ok.ChatRoomMessage = hook("ChatRoomMessage", 10, (args, next) => {
      try {
        const d = args[0];
        if (d && notMe(d.Sender)) {
          const kind = CHAT.has(d.Type) ? "chat" : d.Type === "Activity" ? "activity" : d.Type === "Action" ? "action" : null;
          if (kind && guard.inbound(kind, d.Sender, true).action === "drop") return;
        }
      } catch (e) {
      }
      return next(args);
    });
    for (const [fn, kind] of [["ChatRoomSyncPose", "pose"], ["ChatRoomSyncExpression", "expr"]]) {
      ok[fn] = hook(fn, 10, (args, next) => {
        try {
          const d = args[0];
          if (d && notMe(d.MemberNumber) && guard.inbound(kind, d.MemberNumber, true).action === "drop") return;
        } catch (e) {
        }
        return next(args);
      });
    }
    ok.ChatRoomSyncItem = hook("ChatRoomSyncItem", 10, (args, next) => {
      try {
        const d = args[0];
        if (d && notMe(d.Source) && guard.inbound("item", d.Source, !!settings.dropItemSyncs).action === "drop") return;
      } catch (e) {
      }
      return next(args);
    });
    return ok;
  }

  // src/guard/06-outbound.js
  var bypass = false;
  function realSend(name, rest) {
    bypass = true;
    try {
      return W.ServerSend(name, ...rest);
    } finally {
      bypass = false;
    }
  }
  function installOutbound(makeCoalescer) {
    const co = makeCoalescer((name, rest) => {
      try {
        realSend(name, rest);
      } catch (e) {
      }
    });
    const ok = hook("ServerSend", 10, (args, next) => {
      if (bypass) return next(args);
      try {
        const name = args[0];
        if (typeof name === "string" && co.push(name, args.slice(1)) === "deferred") return;
      } catch (e) {
      }
      return next(args);
    });
    return { co, ok };
  }

  // src/guard/07-relog.js
  var WINDOW = 3 * MIN;
  var safeUntil = 0;
  var relogUntil = 0;
  var joinBypass = false;
  var pending = null;
  var isSafe = () => now() < safeUntil;
  var history = () => read("disconnects", []).filter((e) => now() - e.t < WINDOW);
  function status2() {
    const n = history().length;
    const loop = !!settings.relogGuard && n >= settings.relogTrips;
    const backoffMs = loop ? Math.min(15e3 * Math.pow(2, n - settings.relogTrips), 5 * MIN) : 0;
    return { disconnects: n, loop, backoffMs, safeLeftMs: Math.max(0, safeUntil - now()), pendingLeftMs: pending ? Math.max(0, pending.at - now()) : 0, pending: !!pending };
  }
  function joinNow() {
    if (!pending) return false;
    clearTimeout(pending.timer);
    const args = pending.args;
    pending = null;
    joinBypass = true;
    try {
      W.ServerRoomJoin(...args);
      log("info", "rejoining the room");
    } catch (e) {
      log("warn", "rejoin failed: " + (e && e.message));
    } finally {
      joinBypass = false;
    }
    return true;
  }
  function cancelPending() {
    if (!pending) return false;
    clearTimeout(pending.timer);
    pending = null;
    log("info", "automatic rejoin cancelled");
    return true;
  }
  function clearHistory() {
    write("disconnects", []);
    safeUntil = 0;
    log("info", "relog history cleared");
  }
  function installRelog() {
    const ok = {};
    ok.ServerDisconnect = hook("ServerDisconnect", 10, (args, next) => {
      try {
        const h = history(), last = h[h.length - 1], reason = String(args[0] == null ? "connection lost" : args[0]).slice(0, 60);
        if (last && now() - last.t < 3e3) {
          if (args[0] != null) last.reason = reason;
        } else h.push({ t: now(), reason });
        write("disconnects", h.slice(-20));
        const s = status2();
        log(s.loop ? "warn" : "info", "disconnected (" + reason + ")" + (s.loop ? " - relog loop: " + s.disconnects + " disconnects in 3 min" : ""));
      } catch (e) {
      }
      return next(args);
    });
    ok.ServerHandleRelog = hook("ServerHandleRelog", 10, (args, next) => {
      relogUntil = now() + 8e3;
      if (settings.relogGuard) safeUntil = now() + settings.safeModeSec * 1e3;
      return next(args);
    });
    ok.ServerRoomJoin = hook("ServerRoomJoin", 10, (args, next) => {
      try {
        const s = status2();
        if (!joinBypass && !pending && now() < relogUntil && s.loop) {
          pending = { args, at: now() + s.backoffMs, timer: setTimeout(joinNow, s.backoffMs) };
          log("warn", "relog loop: automatic rejoin delayed " + Math.round(s.backoffMs / 1e3) + "s (open the Warden panel to join now or cancel)");
          return;
        }
      } catch (e) {
      }
      return next(args);
    });
    return ok;
  }

  // src/guard/08-escalate.js
  var KEY2 = "trips";
  function recordTrip(id) {
    id = String(id);
    const all = read(KEY2, {});
    const t = now(), windowMs = settings.autoBlockWindowSec * 1e3;
    for (const k of Object.keys(all)) {
      all[k] = all[k].filter((x) => t - x < windowMs);
      if (!all[k].length) delete all[k];
    }
    const arr = all[id] || (all[id] = []);
    arr.push(t);
    write(KEY2, all);
    return arr.length;
  }
  function clearTrips() {
    write(KEY2, {});
  }
  function maybeEscalate(id, rule, name) {
    if (!settings.autoBlock || rule !== "throttle") return false;
    if (ruleOf(id)) return false;
    const count = recordTrip(id);
    if (count < settings.autoBlockTrips) return false;
    setRule(id, "block", name);
    return true;
  }

  // src/ui/13-panel.js
  var CSS = `
#pw-toggle{position:fixed;right:14px;bottom:14px;z-index:99999;background:#3a2d52;color:#fff;border:1px solid #6c5a8f;border-radius:20px;padding:7px 14px;cursor:pointer;font:12px sans-serif}
#pw-toggle.hot{background:#7a2b2b;border-color:#c25b5b}
#pw-panel{position:fixed;right:14px;bottom:56px;width:390px;max-width:calc(100vw - 28px);max-height:72vh;overflow:auto;background:#1b1626;color:#e8e2f2;border:1px solid #4a3b63;border-radius:10px;font:13px sans-serif;z-index:99999;display:none;box-shadow:0 8px 30px rgba(0,0,0,.5)}
.pw-head{display:flex;justify-content:space-between;align-items:center;padding:10px 12px;border-bottom:1px solid #4a3b63;font-weight:600}
.pw-close{cursor:pointer;color:#9a8cb5}
.pw-banner{padding:8px 12px;font-size:12px;display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.pw-banner.warn{background:#4a2b2b;color:#ffd7d7}
.pw-banner.safe{background:#2b3a4a;color:#d7ebff}
.pw-tabs{display:flex;border-bottom:1px solid #4a3b63}
.pw-tab{flex:1;text-align:center;padding:8px 0;cursor:pointer;color:#9a8cb5}
.pw-tab.on{color:#fff;background:#2a2138}
.pw-body{padding:10px 12px}
.pw-row{display:flex;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid #2a2138;flex-wrap:wrap}
.pw-rowname{flex:1;min-width:110px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pw-id{color:#9a8cb5;font-size:11px;margin-left:6px}
.pw-count{font-variant-numeric:tabular-nums;color:#9a8cb5;font-size:12px}
.pw-chip{background:#7a2b2b;color:#ffd7d7;border-radius:8px;font-size:11px;padding:1px 6px}
.pw-modes{display:flex;gap:3px}
.pw-mode{background:#2a2138;color:#9a8cb5;border:1px solid #4a3b63;border-radius:6px;font-size:11px;padding:2px 6px;cursor:pointer;font-family:inherit}
.pw-mode.on{background:#5a4380;color:#fff;border-color:#8a6fb5}
.pw-mode.inh{border-style:dashed;color:#e8e2f2}
.pw-mode.on[data-mode=allow]{background:#2f6b45;border-color:#58b37d}
.pw-mode.on[data-mode=block]{background:#7a2b2b;border-color:#c25b5b}
.pw-x{cursor:pointer;color:#9a8cb5;font-size:12px}
.pw-sub{color:#9a8cb5;font-size:11px;margin:10px 0 4px}
.pw-empty{color:#9a8cb5;padding:8px 0;font-size:12px}
.pw-field{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:7px 0}
.pw-field input[type=number],.pw-field select{width:84px;background:#2a2138;color:#fff;border:1px solid #4a3b63;border-radius:6px;padding:3px 6px;font-family:inherit}
.pw-actions{display:flex;gap:8px;margin-top:10px;flex-wrap:wrap}
.pw-actions button,.pw-banner button{background:#2a2138;color:#e8e2f2;border:1px solid #4a3b63;border-radius:6px;padding:4px 10px;cursor:pointer;font-size:12px;font-family:inherit}
.pw-logentry{padding:4px 0;border-bottom:1px solid #2a2138;font-size:12px;color:#c9bedd}
.pw-logentry.warn{color:#ffb4b4}
.pw-hook{font-size:11px;color:#9a8cb5;display:flex;justify-content:space-between}
.pw-hook.bad{color:#ffb4b4}
`;
  var state = { open: false, tab: "room" };
  var sec = (ms) => Math.ceil(ms / 1e3) + "s";
  function buildUI({ guard, coalescer }) {
    let el = null, btn = null;
    const $ = (id) => document.getElementById(id);
    function modeButtons(id, name) {
      const eff = effectiveRule(id), explicit = ruleOf(id);
      return RULES.map((m) => `<button class="pw-mode ${eff === m ? "on" : ""} ${eff === m && !explicit ? "inh" : ""}" data-id="${esc(id)}" data-name="${esc(name)}" data-mode="${m}" title="${m}${eff === m && !explicit ? " (default)" : ""}">${m}</button>`).join("");
    }
    function roomTab() {
      const mine = me();
      const chars = roomChars().filter((c) => c && c.MemberNumber != null && Number(c.MemberNumber) !== mine);
      let html = "";
      if (!chars.length) html += `<div class="pw-empty">Nobody else is in the room (or you are not in a room yet). Players show up here by themselves.</div>`;
      const present = /* @__PURE__ */ new Set();
      for (const c of chars) {
        const id = String(c.MemberNumber), name = displayName(c);
        present.add(id);
        const left = guard.cooldownLeft(id), dropped = guard.dropped(id);
        html += `<div class="pw-row">
        <div class="pw-rowname">${esc(name)}<span class="pw-id">#${esc(id)}</span></div>
        <span class="pw-count">${guard.activity(id)}/${settings.windowSec}s${dropped ? " · " + dropped + " dropped" : ""}</span>
        ${left ? `<span class="pw-chip">throttled ${sec(left)}</span>` : ""}
        <div class="pw-modes">${modeButtons(id, name)}${ruleOf(id) ? `<span class="pw-x" data-id="${esc(id)}" data-mode="default" title="back to default">↺</span>` : ""}</div>
      </div>`;
      }
      const away = Object.keys(rules).filter((id) => !present.has(id));
      if (away.length) {
        html += `<div class="pw-sub">Saved rules for players not in the room</div>` + away.map((id) => `<div class="pw-row"><div class="pw-rowname">${esc(rules[id].name || "?")}<span class="pw-id">#${esc(id)}</span></div><span class="pw-count">${esc(rules[id].rule)}</span><span class="pw-x" data-id="${esc(id)}" data-mode="default" title="remove">✕</span></div>`).join("");
      }
      html += `<div class="pw-sub">Dashed = default rule (${esc(settings.defaultRule)}). allow: never touched · watch: log only · throttle: drop their spam · block: drop all their chat/poses${settings.autoBlock ? ` · a repeat throttle offender is auto-blocked after ${settings.autoBlockTrips} trips` : ""}</div>`;
      return html;
    }
    const num = (path, label2, val) => `<label class="pw-field">${label2}<input type="number" data-s="${path}" value="${val}" step="${path === "safeFactor" ? "0.1" : "1"}"></label>`;
    const chk = (path, label2, val) => `<label class="pw-field">${label2}<input type="checkbox" data-s="${path}" ${val ? "checked" : ""}></label>`;
    function guardTab() {
      const hooks = Object.entries(status).map(([k, v]) => `<div class="pw-hook ${/^hooked/.test(v) ? "" : "bad"}"><span>${esc(k)}</span><span>${esc(v)}</span></div>`).join("");
      const top = coalescer.top().map(([n, c]) => `<div class="pw-hook"><span>${esc(n)}</span><span>${c} in 10s</span></div>`).join("");
      return `
      <label class="pw-field">Default for players without a rule
        <select data-s="defaultRule">${RULES.map((r) => `<option ${settings.defaultRule === r ? "selected" : ""}>${r}</option>`).join("")}</select></label>
      <div class="pw-sub">Limits per player in ${settings.windowSec}s (over it → throttled for ${settings.cooldownSec}s)</div>
      ${num("limits.pose", "Pose changes", settings.limits.pose)}
      ${num("limits.expr", "Expression changes", settings.limits.expr)}
      ${num("limits.chat", "Chat / emotes", settings.limits.chat)}
      ${num("limits.activity", "Activities", settings.limits.activity)}
      ${num("limits.action", "Action messages", settings.limits.action)}
      ${num("limits.item", "Item changes", settings.limits.item)}
      ${num("windowSec", "Counting window (s)", settings.windowSec)}
      ${num("cooldownSec", "Cooldown (s)", settings.cooldownSec)}
      ${chk("dropItemSyncs", "Also drop throttled players' item syncs (can desync)", settings.dropItemSyncs)}
      <div class="pw-sub">Protect my own game</div>
      ${chk("outbound", "Merge my spammy outgoing updates", settings.outbound)}
      ${num("outMinMs", "Min gap between updates (ms)", settings.outMinMs)}
      ${chk("relogGuard", "Relog-loop guard (delay auto-rejoin)", settings.relogGuard)}
      ${num("relogTrips", "Disconnects in 3 min = loop", settings.relogTrips)}
      ${num("safeModeSec", "Safe mode after relog (s)", settings.safeModeSec)}
      ${num("safeFactor", "Safe mode limit factor", settings.safeFactor)}
      ${chk("autoBlock", "Auto-block a repeat throttle offender", settings.autoBlock)}
      ${num("autoBlockTrips", "Trips before auto-block", settings.autoBlockTrips)}
      ${num("autoBlockWindowSec", "...within this many seconds", settings.autoBlockWindowSec)}
      ${chk("notify", "Notes in my chat", settings.notify)}
      ${chk("verbose", "Verbose console logging", settings.verbose)}
      <div class="pw-actions">
        <button data-act="release">Release all cooldowns</button>
        <button data-act="clear-activity">Clear counters</button>
        <button data-act="clear-relogs">Clear relog history</button>
        <button data-act="reset-rules">Reset player rules</button>
        <button data-act="reset-settings">Reset settings</button>
      </div>
      <div class="pw-sub">What my game tried to send (last 10s)</div>${top || `<div class="pw-empty">Nothing yet.</div>`}
      <div class="pw-sub">Hooks (all should say hooked)</div>${hooks || `<div class="pw-empty">Not installed yet.</div>`}`;
    }
    function logTab() {
      if (!entries.length) return `<div class="pw-empty">Nothing logged yet.</div>`;
      return entries.slice().reverse().map((e) => `<div class="pw-logentry ${e.level === "warn" ? "warn" : ""}">${new Date(e.t).toLocaleTimeString()} — ${esc(e.msg)}</div>`).join("") + `<div class="pw-actions"><button data-act="export">Copy log</button></div>`;
    }
    function banners() {
      const s = status2();
      let h = "";
      if (s.pending) h += `<div class="pw-banner warn">Relog loop (${s.disconnects} disconnects in 3 min). Rejoining in ${sec(s.pendingLeftMs)}.<button data-act="join-now">Join now</button><button data-act="cancel-join">Cancel</button></div>`;
      else if (s.loop) h += `<div class="pw-banner warn">Relog loop detected (${s.disconnects} disconnects in 3 min). The next automatic rejoin will wait ~${sec(s.backoffMs)}.</div>`;
      if (s.safeLeftMs) h += `<div class="pw-banner safe">Safe mode: stricter limits for ${sec(s.safeLeftMs)}.</div>`;
      return h;
    }
    function render() {
      if (!el) return;
      el.style.display = state.open ? "block" : "none";
      const hot = status2().loop || [...Object.keys(rules), ...roomChars().map((c) => c.MemberNumber)].some((id) => id != null && guard.cooldownLeft(id) > 0);
      btn.className = hot ? "hot" : "";
      btn.id = "pw-toggle";
      if (!state.open) return;
      const body = state.tab === "guard" ? guardTab() : state.tab === "log" ? logTab() : roomTab();
      const tab = (id, label2) => `<div class="pw-tab ${state.tab === id ? "on" : ""}" data-tab="${id}">${label2}</div>`;
      el.innerHTML = `<div class="pw-head"><span>Playmates-Warden v${esc(VERSION)}</span><span class="pw-close" data-act="close">✕</span></div>${banners()}<div class="pw-tabs">${tab("room", "Room")}${tab("guard", "Guard")}${tab("log", "Log")}</div><div class="pw-body">${body}</div>`;
    }
    function act(a) {
      if (a === "close") state.open = false;
      else if (a === "release") guard.releaseAll();
      else if (a === "clear-activity") guard.clear();
      else if (a === "clear-relogs") clearHistory();
      else if (a === "reset-rules") {
        resetRules();
        clearTrips();
      } else if (a === "reset-settings") resetSettings();
      else if (a === "join-now") joinNow();
      else if (a === "cancel-join") cancelPending();
      else if (a === "export") {
        const text = entries.map((e) => `${new Date(e.t).toLocaleTimeString()} ${e.level} ${e.msg}`).join("\n");
        try {
          navigator.clipboard.writeText(text);
        } catch (e) {
        }
      }
      render();
    }
    function mount() {
      const style = document.createElement("style");
      style.textContent = CSS;
      document.head.appendChild(style);
      btn = document.createElement("button");
      btn.id = "pw-toggle";
      btn.textContent = "🛡 Warden";
      btn.onclick = () => {
        state.open = !state.open;
        render();
      };
      document.body.appendChild(btn);
      el = document.createElement("div");
      el.id = "pw-panel";
      document.body.appendChild(el);
      el.addEventListener("click", (ev) => {
        const t = ev.target.closest("[data-act],[data-tab],[data-mode]");
        if (!t) return;
        if (t.dataset.act) return act(t.dataset.act);
        if (t.dataset.tab) {
          state.tab = t.dataset.tab;
          return render();
        }
        if (t.dataset.mode) {
          setRule(t.dataset.id, t.dataset.mode, t.dataset.name);
          return render();
        }
      });
      el.addEventListener("change", (ev) => {
        const t = ev.target;
        if (t.dataset && t.dataset.s) setSetting(t.dataset.s, t.type === "checkbox" ? t.checked : t.value);
      });
      onLog(() => {
        if (state.open && state.tab === "log") render();
      });
      setInterval(() => {
        const a = document.activeElement;
        if (a && el.contains(a) && (a.tagName === "INPUT" || a.tagName === "SELECT")) return;
        render();
      }, 1e3);
      render();
    }
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount);
    else mount();
    return { render, open: () => {
      state.open = true;
      render();
    } };
  }

  // src/core/99-start.js
  var NEEDED = ["ServerSend", "ChatRoomMessage", "ServerDisconnect"];
  function start() {
    initSdk();
    const guard = createGuard({
      getSettings: () => settings,
      getRule: effectiveRule,
      now,
      isSafe,
      onTrip: (t) => {
        const name = nameOf(t.id);
        const who = label(t.id);
        const plain = (name ? name + " " : "") + "#" + t.id;
        const escalated = maybeEscalate(t.id, t.rule, name);
        const action = escalated ? "auto-blocked after repeated trips" : t.rule === "throttle" ? "dropping it for " + t.cooldownSec + "s" : t.rule === "block" ? "blocked" : "only logging (rule: " + t.rule + ")";
        log("warn", `${plain} is spamming ${t.kind}: ${t.count}/${t.limit} in ${settings.windowSec}s, ${action}`);
        note("trip|" + t.id + "|" + t.kind, `${who} is spamming ${t.kind} (${t.count}/${t.limit}), ${action}.`);
      }
    });
    let outbound = null;
    const coalescer = { top: () => outbound ? outbound.co.top() : [] };
    const ok = {};
    Object.assign(ok, installInbound(guard));
    outbound = installOutbound((send) => createCoalescer({ send, getSettings: () => settings, now, isSafe }));
    ok.ServerSend = outbound.ok;
    Object.assign(ok, installRelog());
    const ui = buildUI({ guard, coalescer });
    W.PlaymatesWarden = { version: VERSION, settings, guard, hooks: status, relog: { status: status2, joinNow, cancel: cancelPending }, open: ui.open };
    const bad = Object.entries(status).filter(([, v]) => !/^hooked/.test(v)).map(([k, v]) => k + ": " + v);
    log(bad.length ? "warn" : "info", `Playmates-Warden v${VERSION} started` + (bad.length ? "; hooks missing: " + bad.join(", ") : ""));
  }
  if (!DUPLICATE) {
    let tries = 0;
    const wait = setInterval(() => {
      const ready = NEEDED.every((fn) => typeof W[fn] === "function");
      if (ready || ++tries > 120) {
        clearInterval(wait);
        try {
          start();
        } catch (e) {
          console.error("[Warden] failed to start:", e);
        }
      }
    }, 500);
  }
})();
