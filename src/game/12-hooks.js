// Hooking helper. Uses the game's mod SDK (window.bcModSdk) when it is there so we play nicely with other add-ons,
// and falls back to wrapping the global function. A hook that can't be installed is reported (Guard tab), never thrown.
import { W, VERSION } from "../core/00-core.js";

let sdk = null;
const status = {};   // function name -> "hooked (sdk)" | "hooked" | "missing" | "error: ..."

function initSdk() {
  try {
    if (W.bcModSdk && typeof W.bcModSdk.registerMod === "function") {
      sdk = W.bcModSdk.registerMod({ name: "PlaymatesWarden", fullName: "Playmates-Warden", version: VERSION, repository: "https://github.com/Ziro2/Playmates-Warden" });
    }
  } catch (e) { sdk = null; }
  return !!sdk;
}

// cb(args, next): call next(args) to let the game continue; return without calling it to swallow the call.
function hook(fn, prio, cb) {
  try {
    if (typeof W[fn] !== "function") { status[fn] = "missing"; return false; }
    if (sdk) sdk.hookFunction(fn, prio, cb);
    else {
      const orig = W[fn];
      W[fn] = function (...args) { return cb(args, (a) => orig.apply(this, a)); };
    }
    status[fn] = sdk ? "hooked (sdk)" : "hooked";
    return true;
  } catch (e) {
    status[fn] = "error: " + (e && e.message);
    return false;
  }
}

export { hook, initSdk, status };
