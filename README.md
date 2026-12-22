# Playmates-Warden

An anti-spam / anti-exploit shield add-on for [Bondage Club](https://www.bondageprojects.elementfx.com/R135/BondageClub/), built like [bnb-playmates](https://github.com/Ziro2/bnb-playmates): ES modules in `src/`, bundled with esbuild into one installable userscript in `dist/`.

## Install

You need a userscript manager (Tampermonkey / Violentmonkey).

- **Auto-updating (recommended):** [`dist/playmates-warden.loader.user.js`](https://raw.githubusercontent.com/Ziro2/Playmates-Warden/main/dist/playmates-warden.loader.user.js) loads the newest version from GitHub every time you open the game.
- **Plain:** [`dist/playmates-warden.user.js`](https://raw.githubusercontent.com/Ziro2/Playmates-Warden/main/dist/playmates-warden.user.js). Install only one of the two.

A **🛡 Warden** button appears bottom-right in the game. It turns red while someone is being throttled or a relog loop is active.

## What it does

| Problem | What Warden does |
|---|---|
| Someone spams poses / expressions / chat / activities / item changes at you or the room | Counts what each player does in a sliding window (default: 8 poses, 20 expressions, 12 chat, 10 activities, 10 item changes per 10 s). Over the limit → that player is **throttled for 30 s**: their spam is dropped before the game processes it. (Room *join/leave and other system-narrated lines are never touched* — they share the game's "Action" message channel with ordinary narration, which isn't spam-worthy traffic and is always let through.) |
| Throne-style pose spam makes **your** game flood the server and get rate-limited | Merges your own spammy outgoing updates (pose, expression, item, full-character, arousal). At most one per kind every 400 ms, and **the latest state always wins**, so nothing is lost, only the flood. Chat and everything else is never touched. |
| **Relog loop** (you reconnect, the game rejoins the room, you get kicked again) | Counts disconnects. Two within 3 minutes = loop: the automatic rejoin is **delayed with a growing backoff** (15 s → 30 s → … max 5 min), with *Join now* / *Cancel* in the panel. After every relog, **safe mode** halves the limits and slows outgoing updates for 60 s. |
| A repeat offender keeps tripping the throttle | **Auto-block**: after a configurable number of trips (default 3) within a window (default 5 min), that player is promoted straight from *throttle* to an explicit *block* — no action from you needed. Never overrides a rule you set yourself, and only "throttle" trips count toward it (on by default, toggle it off in the Guard tab). |
| Misuse detection | Every trip is logged (Log tab, copyable) and noted in your own chat (`[Warden] …`, rate-limited so a spammer can't spam your chat with warnings). The Guard tab shows what your own game tried to send in the last 10 s, which is the quickest way to see what is flooding. |

### Per-player rules (Room tab)

The Room tab lists everyone in the room by itself. Per player:

- **allow**: never counted, never touched (your whitelist)
- **watch**: counted and logged, nothing dropped
- **throttle**: spam is dropped after the limit (the default for everyone, changeable in the Guard tab)
- **block**: all their chat / poses / expressions are dropped

Rules are saved by member number and survive relogs. Players who left the room stay listed under *Saved rules*.

## Safety rules the code follows

- Never touches `Hidden` messages (other add-ons talk through them), joins/leaves, or anything you sent yourself.
- Pose and expression syncs are display-only, so dropping them is harmless. **Item syncs are only counted and flagged by default**, because dropping them can leave you seeing a stale restraint state. There is an opt-in switch in the Guard tab.
- Every hook is wrapped: on any error the original call goes through. The Guard tab lists each hook and whether it installed.

## Honest limits

- It cannot stop a server-side kick that is not caused by your own client's traffic.
- The throttle applies to what your client *shows and processes*; it does not stop other players from seeing the spam.
- Written against the R135 client's function names (`ServerSend`, `ChatRoomMessage`, `ChatRoomSyncPose/Expression/Item`, `ServerDisconnect`, `ServerHandleRelog`, `ServerRoomJoin`). If a future build renames one, the Guard tab shows it as `missing` and that one protection is off; the rest keep working.

## Develop

```
npm install
npm test          # unit tests + build + hook integration tests against a fake game
npm run build     # writes dist/playmates-warden.user.js and the loader
npm run watch
```

```
src/
  core/    00-core (constants) · 01-settings (saved settings + per-player rules) · 99-start (wires it all up)
  game/    02-game-helpers · 12-hooks (mod-SDK hooking, hook status)
  guard/   03-limiter (pure decision logic) · 04-events (log) · 05-inbound · 06-outbound · 07-relog
  ui/      13-panel (Room / Guard / Log)
  main.js  header.txt  loader.user.js
tools/build.mjs   tests/
```

`dist/` is committed on purpose: it is the file players install and the update URLs point at it.

MIT licensed.
