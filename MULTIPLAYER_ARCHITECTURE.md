# Farshore Multiplayer Architecture

Farshore no longer ships the unused full-mesh WebRTC peer-to-peer client (`src/lib/multiplayer/p2p.ts`), which scaled poorly (`O(N^2)` peer connections and STUN/ICE fragility).

## Shared 32-Player Cloudflare Durable Object Relay

`src/lib/multiplayer/worldMp.ts` connects to the estate-wide **ICF World Relay** Worker (`icf-world-mp`):

- Endpoint: `wss://icf-world-mp.nick-c4c.workers.dev/ws?game=farshore&room=CODE`
- Mode: `world-relay-do` (bounded, rate-limited SQLite-backed Durable Object position relay, NOT physics-simulating authority)
- Room Capacity: up to **32 human players per room**, with `PUBLIC` shard spillover (`PUBLIC-2` .. `PUBLIC-16`)
- Wire Protocol: 20 Hz binary snapshots (`11 B` header + `28 B` per player, `907 B` max for 32 players) with strict decoding, constant-time `lerpAngle`, and monotonic timestamped interpolation (`90 ms` render delay, bounded slew, `50 ms` max extrapolation)
- Cost Control: `$0` idle stop (no background `setInterval` when zero sockets are connected)
- Reconnect & Safety: `sessionStorage` rejoin key scoped per game/room, strict roster/slot validation, stale WebSocket event guards, and `PUBLIC` / 6-char unambiguous room codes
