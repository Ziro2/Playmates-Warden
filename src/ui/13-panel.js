// The control panel: a shield button bottom-right opens Room / Guard / Log tabs.
// Room lists everyone in the room (read from the game every second) with a rule per player: allow / watch / throttle / block.
import { VERSION, esc } from "../core/00-core.js";
import { settings, rules, RULES, setSetting, setRule, resetRules, resetSettings, effectiveRule, ruleOf } from "../core/01-settings.js";
import { me, roomChars, displayName } from "../game/02-game-helpers.js";
import { status as hookStatus } from "../game/12-hooks.js";
import { entries, onLog } from "../guard/04-events.js";
import { relogStatus, joinNow, cancelPending, clearHistory } from "../guard/07-relog.js";
import { clearTrips } from "../guard/08-escalate.js";

const CSS = `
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

const state = { open: false, tab: "room" };
const sec = (ms) => Math.ceil(ms / 1000) + "s";

export function buildUI({ guard, coalescer }) {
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
    const present = new Set();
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
      html += `<div class="pw-sub">Saved rules for players not in the room</div>` + away.map((id) =>
        `<div class="pw-row"><div class="pw-rowname">${esc(rules[id].name || "?")}<span class="pw-id">#${esc(id)}</span></div><span class="pw-count">${esc(rules[id].rule)}</span><span class="pw-x" data-id="${esc(id)}" data-mode="default" title="remove">✕</span></div>`).join("");
    }
    html += `<div class="pw-sub">Dashed = default rule (${esc(settings.defaultRule)}). allow: never touched · watch: log only · throttle: drop their spam · block: drop all their chat/poses${settings.autoBlock ? ` · a repeat throttle offender is auto-blocked after ${settings.autoBlockTrips} trips` : ""}</div>`;
    return html;
  }

  const num = (path, label, val) => `<label class="pw-field">${label}<input type="number" data-s="${path}" value="${val}" step="${path === "safeFactor" ? "0.1" : "1"}"></label>`;
  const chk = (path, label, val) => `<label class="pw-field">${label}<input type="checkbox" data-s="${path}" ${val ? "checked" : ""}></label>`;

  function guardTab() {
    const hooks = Object.entries(hookStatus).map(([k, v]) => `<div class="pw-hook ${/^hooked/.test(v) ? "" : "bad"}"><span>${esc(k)}</span><span>${esc(v)}</span></div>`).join("");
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
    return entries.slice().reverse().map((e) => `<div class="pw-logentry ${e.level === "warn" ? "warn" : ""}">${new Date(e.t).toLocaleTimeString()} — ${esc(e.msg)}</div>`).join("")
      + `<div class="pw-actions"><button data-act="export">Copy log</button></div>`;
  }

  function banners() {
    const s = relogStatus();
    let h = "";
    if (s.pending) h += `<div class="pw-banner warn">Relog loop (${s.disconnects} disconnects in 3 min). Rejoining in ${sec(s.pendingLeftMs)}.<button data-act="join-now">Join now</button><button data-act="cancel-join">Cancel</button></div>`;
    else if (s.loop) h += `<div class="pw-banner warn">Relog loop detected (${s.disconnects} disconnects in 3 min). The next automatic rejoin will wait ~${sec(s.backoffMs)}.</div>`;
    if (s.safeLeftMs) h += `<div class="pw-banner safe">Safe mode: stricter limits for ${sec(s.safeLeftMs)}.</div>`;
    return h;
  }

  function render() {
    if (!el) return;
    el.style.display = state.open ? "block" : "none";
    const hot = relogStatus().loop || [...Object.keys(rules), ...roomChars().map((c) => c.MemberNumber)].some((id) => id != null && guard.cooldownLeft(id) > 0);
    btn.className = hot ? "hot" : "";
    btn.id = "pw-toggle";
    if (!state.open) return;
    const body = state.tab === "guard" ? guardTab() : state.tab === "log" ? logTab() : roomTab();
    const tab = (id, label) => `<div class="pw-tab ${state.tab === id ? "on" : ""}" data-tab="${id}">${label}</div>`;
    el.innerHTML = `<div class="pw-head"><span>Playmates-Warden v${esc(VERSION)}</span><span class="pw-close" data-act="close">✕</span></div>${banners()}<div class="pw-tabs">${tab("room", "Room")}${tab("guard", "Guard")}${tab("log", "Log")}</div><div class="pw-body">${body}</div>`;
  }

  function act(a) {
    if (a === "close") state.open = false;
    else if (a === "release") guard.releaseAll();
    else if (a === "clear-activity") guard.clear();
    else if (a === "clear-relogs") clearHistory();
    else if (a === "reset-rules") { resetRules(); clearTrips(); }
    else if (a === "reset-settings") resetSettings();
    else if (a === "join-now") joinNow();
    else if (a === "cancel-join") cancelPending();
    else if (a === "export") {
      const text = entries.map((e) => `${new Date(e.t).toLocaleTimeString()} ${e.level} ${e.msg}`).join("\n");
      try { navigator.clipboard.writeText(text); } catch (e) { /* clipboard blocked */ }
    }
    render();
  }

  function mount() {
    const style = document.createElement("style");
    style.textContent = CSS;
    document.head.appendChild(style);
    btn = document.createElement("button");
    btn.id = "pw-toggle";
    btn.textContent = "\u{1F6E1} Warden";
    btn.onclick = () => { state.open = !state.open; render(); };
    document.body.appendChild(btn);
    el = document.createElement("div");
    el.id = "pw-panel";
    document.body.appendChild(el);

    el.addEventListener("click", (ev) => {
      const t = ev.target.closest("[data-act],[data-tab],[data-mode]");
      if (!t) return;
      if (t.dataset.act) return act(t.dataset.act);
      if (t.dataset.tab) { state.tab = t.dataset.tab; return render(); }
      if (t.dataset.mode) { setRule(t.dataset.id, t.dataset.mode, t.dataset.name); return render(); }
    });
    el.addEventListener("change", (ev) => {
      const t = ev.target;
      if (t.dataset && t.dataset.s) setSetting(t.dataset.s, t.type === "checkbox" ? t.checked : t.value);
    });
    onLog(() => { if (state.open && state.tab === "log") render(); });
    // refresh every second, but never while you are typing in one of the fields
    setInterval(() => {
      const a = document.activeElement;
      if (a && el.contains(a) && (a.tagName === "INPUT" || a.tagName === "SELECT")) return;
      render();
    }, 1000);
    render();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount); else mount();
  return { render, open: () => { state.open = true; render(); } };
}
