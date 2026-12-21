// Small, defensive helpers around the game's globals. Everything here may run before the game is ready, so nothing throws.
import { W, esc } from "../core/00-core.js";

function me() {
  try { return W.Player && W.Player.MemberNumber != null ? Number(W.Player.MemberNumber) : null; } catch (e) { return null; }
}

function roomChars() {
  try { return Array.isArray(W.ChatRoomCharacter) ? W.ChatRoomCharacter : []; } catch (e) { return []; }
}

function displayName(c) {
  try {
    if (typeof W.CharacterNickname === "function") return W.CharacterNickname(c) || c.Name;
  } catch (e) { /* fall through */ }
  return (c && (c.Nickname || c.Name)) || "?";
}

function nameOf(id) {
  for (const c of roomChars()) if (String(c.MemberNumber) === String(id)) return displayName(c);
  return null;
}

// a note only you can see in the chat room (other players' names are escaped: they are user-controlled text)
function say(text) {
  try { if (typeof W.ChatRoomSendLocal === "function") W.ChatRoomSendLocal(text, 12000); } catch (e) { /* not in a room */ }
}

const label = (id) => { const n = nameOf(id); return (n ? esc(n) + " " : "") + "#" + esc(id); };

export { me, roomChars, displayName, nameOf, say, label };
