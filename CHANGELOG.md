# Changelog

## 0.3.1
- **Bugfix: join/leave messages (and other game narration) were being eaten.** v0.3.0 treated the game's `"Action"`-type chat messages as throttleable spam. In Bondage Club, `"Action"` is the narrative/system channel — room joins and leaves, item-use narration, orgasm announcements, etc. all arrive on it — not player-authored spam text, and confirmed by reading bnb-playmates' own hook code, which never touches it either. That also meant the default "throttle" rule could silently start eating a player's join/leave notices (and anything else narrated through that channel) the moment their *ordinary* play ticked over the limit, while doing nothing about the actual throne-pose-spam loop, which arrives through the pose-sync hook, not as `"Action"` text. `"Action"` messages are now never dropped, by any rule, including "block". Only genuinely player-authored chat/emote/whisper text (and pose/expression/item syncs) are throttled.
- Removed the now-meaningless "action messages" limit from the Guard tab and settings.

## 0.3.0
- **Auto-block.** A player who keeps tripping the "throttle" limit (default: 3 trips in 5 minutes) is automatically promoted to an explicit "block" rule, so a repeat offender gets blacklisted without you having to notice and do it yourself. Only counts "throttle" trips, never overrides a rule you set yourself, and is on by default (Guard tab: trip count, window, on/off).

## 0.2.0
- Rebuilt as a modular project like bnb-playmates: `src/` ES modules, esbuild bundle in `dist/`, auto-updating loader, tests.
- **Real enforcement.** v0.1 only counted and notified. Throttled and blocked players now have their spam dropped before the game processes it (chat, emotes, whispers, activities, actions, pose and expression syncs).
- **Outgoing guard.** Wraps `ServerSend` and merges bursts of pose / expression / item / character / arousal updates (latest state wins) so the client can't flood the server.
- **Relog-loop guard.** Counts disconnects, delays the automatic rejoin with exponential backoff, Join now / Cancel buttons, and a safe mode after every relog.
- Per-player rules: allow / watch / throttle / block, saved by member number, with a configurable default.
- Panel: Room (auto-detected players, live counters, cooldown timers), Guard (all limits, hook status, what your game is sending), Log (copyable).
- Player names are always HTML-escaped (they are user-controlled text).

## 0.1.0
- Single-file prototype: per-player counters, spam warnings, relog-loop detection.
