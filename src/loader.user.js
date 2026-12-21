// ==UserScript==
// @name         Playmates-Warden (auto-updating)
// @namespace    playmateswarden-loader
// @version      1.0.0
// @description  Loads the newest Playmates-Warden from GitHub every time you open the game, so you never have to reinstall it. Remove the regular "Playmates-Warden" script when you install this one.
// @author       Ziro2
// @homepageURL  https://github.com/Ziro2/Playmates-Warden
// @supportURL   https://github.com/Ziro2/Playmates-Warden/issues
// @updateURL    https://raw.githubusercontent.com/Ziro2/Playmates-Warden/main/dist/playmates-warden.loader.user.js
// @downloadURL  https://raw.githubusercontent.com/Ziro2/Playmates-Warden/main/dist/playmates-warden.loader.user.js
// @match        *://*.bondageprojects.elementfx.com/*
// @match        *://bondageprojects.elementfx.com/*
// @match        *://*.bondage-europe.com/*
// @match        *://bondage-europe.com/*
// @match        *://*.bondageeurope.com/*
// @match        *://bondageeurope.com/*
// @match        *://*.bondage-asia.com/*
// @match        *://bondage-asia.com/*
// @match        *://*.bondageprojects.com/*
// @match        *://bondageprojects.com/*
// @grant        none
// @run-at       document-end
// ==/UserScript==

// How it works: on every game load it asks GitHub which commit `main` points at and downloads dist/playmates-warden.user.js pinned to
// that commit (skipping GitHub's 5-minute raw cache). Safety net: a download must look like Playmates-Warden and compile before it
// runs, and only a copy that actually started is kept. If GitHub can't be reached, the last working copy is used.
(function () {
  "use strict";
  if (window.__playmatesWardenLoader) return;
  window.__playmatesWardenLoader = true;
  const REPO = "Ziro2/Playmates-Warden", FILE = "dist/playmates-warden.user.js", KEY = "PlaymatesWardenLoader";
  const API = "https://api.github.com/repos/" + REPO + "/commits/", RAW = "https://raw.githubusercontent.com/" + REPO + "/";
  const log = (...a) => console.log("[Warden loader]", ...a);

  function saved() { try { return JSON.parse(localStorage.getItem(KEY) || "null"); } catch (e) { return null; } }
  function scriptVersion(code) { const m = code.match(/^\/\/ @version\s+([0-9]+(?:\.[0-9]+)*)/m); return m ? m[1] : "0"; }
  function compareVersion(a, b) {
    const aa = String(a || "0").split(".").map(Number), bb = String(b || "0").split(".").map(Number);
    for (let i = 0; i < Math.max(aa.length, bb.length); i++) { const d = (aa[i] || 0) - (bb[i] || 0); if (d) return d; }
    return 0;
  }
  function keep(sha, code) { try { localStorage.setItem(KEY, JSON.stringify({ sha, code, version: scriptVersion(code), at: Date.now() })); } catch (e) { log("couldn't keep a copy:", e.message); } }
  async function get(url, opt) {
    const c = new AbortController(), t = setTimeout(() => c.abort(), 10000);
    try {
      const r = await fetch(url, Object.assign({ cache: "no-store", signal: c.signal }, opt));
      if (!r.ok) { const e = new Error(r.status + " from " + url); e.status = r.status; throw e; }
      return await r.text();
    } finally { clearTimeout(t); }
  }
  async function newest() {
    try {
      const sha = (await get(API + "main", { headers: { Accept: "application/vnd.github.sha" } })).trim();
      if (/^[0-9a-f]{40}$/.test(sha)) return { ref: sha, label: "main " + sha.slice(0, 7), sha };
    } catch (e) { log("couldn't ask GitHub for the newest version:", e.message); }
    return null;   // offline or rate-limited: don't guess, use the kept copy
  }
  function looksRight(code) {
    if (!/^\s*\/\/ ==UserScript==/.test(code) || !/@name\s+Playmates-Warden\s*$/m.test(code) || !/@namespace\s+playmateswarden\s*$/m.test(code)) return "the download isn't the Playmates-Warden script";
    try { new Function(code); } catch (e) { if (e instanceof SyntaxError) return "the download is broken (" + e.message + ")"; }
    return "";
  }
  function run(code, from) {
    window.PlaymatesWardenLoader = Object.freeze({ from, at: Date.now() });
    window.__playmatesWardenRan = false;
    const src = code + "\n;window.__playmatesWardenRan = true;\n//# sourceURL=playmates-warden.user.js";
    const s = document.createElement("script");
    s.textContent = src;
    (document.head || document.documentElement).appendChild(s);
    s.remove();
    if (!window.__playmatesWardenRan) { try { (0, eval)(src); } catch (e) { log("couldn't start Playmates-Warden:", e); } }
    const ok = !!window.__playmatesWardenRan;
    log(ok ? "started Playmates-Warden from " + from : "Playmates-Warden from " + from + " didn't start");
    return ok;
  }
  async function main() {
    const old = saved(), want = await newest();
    if (want && old && old.sha === want.sha && old.code && old.version === scriptVersion(old.code)) return run(old.code, "saved copy of " + want.label);
    if (want) {
      try {
        const code = await get(RAW + want.ref + "/" + FILE);
        const bad = looksRight(code);
        if (bad) throw new Error(bad);
        if (run(code, "GitHub " + want.label)) { keep(want.sha, code); return; }
        if (window.__playmatesWarden) return;   // half-started: don't start a second copy on top
      } catch (e) { log("couldn't use the new version:", e.message); }
    }
    try {   // GitHub's API unavailable (or its pinned download failed): try the uncached main file
      const code = await get(RAW + "main/" + FILE + "?t=" + Date.now());
      const bad = looksRight(code);
      if (bad) throw new Error(bad);
      if (old && old.code && compareVersion(scriptVersion(code), scriptVersion(old.code)) < 0) log("ignoring older main copy; saved copy is newer");
      else if (run(code, "GitHub main (fallback)")) { keep("", code); return; }
    } catch (e) { log("couldn't use main fallback:", e.message); }
    if (old && old.code) return run(old.code, "saved copy" + (old.sha ? " of " + old.sha.slice(0, 7) : "") + (want ? " (GitHub download failed)" : " (GitHub unreachable)"));
    log("no copy of Playmates-Warden could be loaded; check your connection and reload");
  }
  main();
})();
