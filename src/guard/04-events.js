// The event log (shown in the Log tab) and rate-limited notes in your own chat.
import { now } from "../core/00-core.js";
import { settings } from "../core/01-settings.js";
import { say } from "../game/02-game-helpers.js";

const entries = [];
const listeners = new Set();

function log(level, msg) {
  entries.push({ t: now(), level, msg });
  if (entries.length > 300) entries.shift();
  if (settings.verbose) console.info("[Warden]", level, msg);
  for (const f of listeners) { try { f(); } catch (e) { /* ignore */ } }
}
const onLog = (f) => { listeners.add(f); return () => listeners.delete(f); };

// one note per key per gap, so a spammer can't spam *your* chat with warnings
const lastNote = new Map();
function note(key, html, gapMs = 15000) {
  if (!settings.notify) return;
  const t = now();
  if (t - (lastNote.get(key) || 0) < gapMs) return;
  lastNote.set(key, t);
  say("[Warden] " + html);
}

export { entries, log, onLog, note };
