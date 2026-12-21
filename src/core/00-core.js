// Constants and tiny helpers every part uses.
const W = window;
const VERSION = "__VERSION__";   // filled in from package.json by tools/build.mjs
// two installed copies must not both run: 99-start.js checks this before starting anything
const DUPLICATE = !!W.__playmatesWarden;
if (!DUPLICATE) W.__playmatesWarden = VERSION;

const MOD = "PlaymatesWarden", KEY = "PlaymatesWarden";
const SEC = 1000, MIN = 60000;
const now = () => Date.now();
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));

export { W, VERSION, DUPLICATE, MOD, KEY, SEC, MIN, now, clamp, esc };
