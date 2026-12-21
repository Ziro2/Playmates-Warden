// OUTGOING guard: wraps ServerSend(Message, ...args). Spammy updates from my own client are merged (latest wins) so a flood of
// incoming syncs can't turn into a flood of my own messages. The game's own send queue (14 per 1.2 s) sits behind this.
import { W } from "../core/00-core.js";
import { hook } from "../game/12-hooks.js";

let bypass = false;

// used for deferred sends: goes through our own hook once, with the bypass flag so it is not merged again
function realSend(name, rest) {
  bypass = true;
  try { return W.ServerSend(name, ...rest); } finally { bypass = false; }
}

export function installOutbound(makeCoalescer) {
  const co = makeCoalescer((name, rest) => { try { realSend(name, rest); } catch (e) { /* the game decides what a failed send means */ } });
  const ok = hook("ServerSend", 10, (args, next) => {
    if (bypass) return next(args);
    try {
      const name = args[0];
      if (typeof name === "string" && co.push(name, args.slice(1)) === "deferred") return;
    } catch (e) { /* on any doubt let the message through */ }
    return next(args);
  });
  return { co, ok };
}
