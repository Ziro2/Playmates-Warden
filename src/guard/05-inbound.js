// INCOMING guard: what other players do to the room. Hooks the game's own socket handlers (they call these globals by name).
// Hard rules, so the guard can never break your game:
//  • never touches "Hidden" messages (other add-ons talk through them), joins/leaves, or anything you sent yourself
//  • chat / emote / whisper / activity / action text and pose / expression syncs from a throttled or blocked player are dropped
//  • item syncs are only counted and flagged, unless you switch on "dropItemSyncs" (dropping them can desync what you see)
import { settings } from "../core/01-settings.js";
import { me } from "../game/02-game-helpers.js";
import { hook } from "../game/12-hooks.js";

const CHAT = new Set(["Chat", "Emote", "Whisper"]);
const notMe = (id) => id != null && Number(id) !== me();

export function installInbound(guard) {
  const ok = {};

  ok.ChatRoomMessage = hook("ChatRoomMessage", 10, (args, next) => {
    try {
      const d = args[0];
      if (d && notMe(d.Sender)) {
        const kind = CHAT.has(d.Type) ? "chat" : d.Type === "Activity" ? "activity" : d.Type === "Action" ? "action" : null;
        if (kind && guard.inbound(kind, d.Sender, true).action === "drop") return;
      }
    } catch (e) { /* never break the game */ }
    return next(args);
  });

  for (const [fn, kind] of [["ChatRoomSyncPose", "pose"], ["ChatRoomSyncExpression", "expr"]]) {
    ok[fn] = hook(fn, 10, (args, next) => {
      try {
        const d = args[0];
        if (d && notMe(d.MemberNumber) && guard.inbound(kind, d.MemberNumber, true).action === "drop") return;
      } catch (e) { /* never break the game */ }
      return next(args);
    });
  }

  ok.ChatRoomSyncItem = hook("ChatRoomSyncItem", 10, (args, next) => {
    try {
      const d = args[0];
      if (d && notMe(d.Source) && guard.inbound("item", d.Source, !!settings.dropItemSyncs).action === "drop") return;
    } catch (e) { /* never break the game */ }
    return next(args);
  });

  return ok;
}
