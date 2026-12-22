// INCOMING guard: what other players do to the room. Hooks the game's own socket handlers (they call these globals by name).
// Hard rules, so the guard can never break your game:
//  • never touches "Hidden" messages (other add-ons talk through them), or anything you sent yourself
//  • "Action"-type messages are NEVER dropped: that's the game's own narrative/system channel (room joins and leaves,
//    item use narration, orgasm announcements, etc. all arrive as Type "Action") — confirmed by reading bnb-playmates'
//    own hook code, which only ever inspects "Activity" and passes "Hidden" straight through, and never touches "Action".
//    An earlier version of this file treated "Action" as droppable spam, which silently ate join/leave notices along
//    with everything else narrated through that channel, without ever catching real pose spam (which arrives through
//    the sync hooks below, not as chat-type text). Only genuinely player-authored chat/emote/whisper text is throttled here.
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
        const kind = CHAT.has(d.Type) ? "chat" : d.Type === "Activity" ? "activity" : null;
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
