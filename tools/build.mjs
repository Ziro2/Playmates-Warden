// Builds dist/playmates-warden.user.js from src/ with esbuild.
//
// src/main.js imports every part from the folders under src/ (real ES modules with their own imports/exports). esbuild bundles them
// into one IIFE, the userscript header from src/header.txt goes on top, and __VERSION__ is filled in from package.json.
//   node tools/build.mjs           build once
//   node tools/build.mjs --watch   rebuild whenever something in src/ changes
import { readFileSync, writeFileSync, mkdirSync, watch } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "dist", "playmates-warden.user.js");
const require = createRequire(import.meta.url);
let esbuild;
try { esbuild = require("esbuild"); }
catch (e) { console.error("✗ esbuild isn't installed. Run: npm install"); process.exit(1); }

const check = (file, what) => {
  try { execFileSync(process.execPath, ["--check", file], { stdio: "pipe" }); return true; }
  catch (e) { console.error("✗ " + what + " has a syntax error:\n" + String(e.stderr || e.message)); process.exitCode = 1; return false; }
};

async function build() {
  const { version } = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  const header = readFileSync(join(ROOT, "src", "header.txt"), "utf8").replace(/__VERSION__/g, version).replace(/\s+$/, "");
  let res;
  try {
    res = await esbuild.build({
      entryPoints: [join(ROOT, "src", "main.js")], bundle: true, write: false, format: "iife", target: "es2020",
      charset: "utf8", legalComments: "none", logLevel: "silent",
    });
  } catch (e) {
    console.error("✗ build failed:\n" + (e.errors || []).map((x) => "  " + (x.location ? x.location.file + ":" + x.location.line + " " : "") + x.text).join("\n"));
    process.exitCode = 1; return false;
  }
  const body = res.outputFiles[0].text.replace(/__VERSION__/g, version);
  const out = header + "\n\n" + body;
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, out);
  if (!check(OUT, "the built file")) return false;
  // the version has to agree everywhere it appears, or the update check never settles
  const head = (out.match(/^\/\/ @version\s+(\S+)/m) || [])[1], inner = (out.match(/(?:var|const|let) VERSION = "([^"]*)"/) || [])[1];
  if (head !== version || inner !== version) { console.error("✗ the version doesn't agree: package.json " + version + ", header " + head + ", code " + inner); process.exitCode = 1; return false; }
  console.log("✓ built dist/playmates-warden.user.js v" + version + " (" + Math.round(out.length / 1024) + " KB)");
  // the auto-updating loader is copied as it is: it loads whatever dist/playmates-warden.user.js is newest on GitHub
  const LOADER = join(dirname(OUT), "playmates-warden.loader.user.js");
  writeFileSync(LOADER, readFileSync(join(ROOT, "src", "loader.user.js"), "utf8"));
  if (!check(LOADER, "the loader")) return false;
  console.log("✓ copied dist/playmates-warden.loader.user.js");
  return true;
}

await build();
if (process.argv.includes("--watch")) {
  let t = null;
  watch(join(ROOT, "src"), { recursive: true }, () => { clearTimeout(t); t = setTimeout(build, 150); });
  console.log("watching src/ …");
}
