// Entry point for the build (esbuild bundles this into one userscript). Every part is a real ES module with its own imports;
// they are listed in number order, and 99-start.js is the one that actually starts the script.
import "./core/00-core.js";
import "./core/01-settings.js";
import "./game/02-game-helpers.js";
import "./guard/03-limiter.js";
import "./guard/04-events.js";
import "./game/12-hooks.js";
import "./guard/05-inbound.js";
import "./guard/06-outbound.js";
import "./guard/07-relog.js";
import "./guard/08-escalate.js";
import "./ui/13-panel.js";
import "./core/99-start.js";
