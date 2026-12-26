/**
 * Shared ICF Games open-world multiplayer client (Cloudflare SQLite Durable Object).
 * Connects to wss://icf-world-mp.nick-c4c.workers.dev/ws?game=farshore&room=CODE
 * Uses monotonic timestamped snapshot interpolation (90 ms delay, bounded slew,
 * fast downward offset recovery, never wraps backward).
 */

export const DEFAULT_WORLD_RELAY_URL = 'https://icf-world-mp.nick-c4c.workers.dev';
export const PROTO_VERSION = 1;
export const MAX_HUMANS_PER_ROOM = 32;
export const WORLD_SNAPSHOT_HEADER_BYTES = 11;
export const WORLD_SNAPSHOT_PLAYER_BYTES = 28;
export const WORLD_SNAPSHOT_MAX_BYTES = WORLD_SNAPSHOT_HEADER_BYTES + MAX_HUMANS_PER_ROOM * WORLD_SNAPSHOT_PLAYER_BYTES;
export const ROOM_CODE_RE = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/;
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export type WorldGameId = 'mayhem' | 'harbortown' | 'saltline' | 'farshore' | 'ridgecity';
export type WorldEmoteKind = 'horn' | 'siren' | 'wave' | 'catch' | 'ping';
export type WorldMpStatus = 'offline' | 'connecting' | 'online' | 'fallback';

export interface WorldRosterEntry {
  seatId: string;
  slotId: number;
  name: string;
  colorIdx: number;
  mode: number;
  vehicleKind: number;
}

export interface WorldPlayerSnapshot {
  slotId: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
  mode: number;
  vehicleKind: number;
  colorIdx: number;
  flags: number;
}

export interface WorldBinarySnapshot {
  tick: number;
  serverTime: number;
  players: WorldPlayerSnapshot[];
}

export interface InterpolatedRemotePlayer {
  slotId: number;
  name: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
  mode: number;
  vehicleKind: number;
  colorIdx: number;
  flags: number;
}

export function isValidRoomCode(code: string): boolean {
  return /^(?:PUBLIC|PUBLIC-(?:[2-9]|1[0-6]))$/.test(code) || ROOM_CODE_RE.test(code);
}

export function generateRoomCode(randBytes?: Uint8Array): string {
  const bytes = randBytes ?? crypto.getRandomValues(new Uint8Array(6));
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += ROOM_CODE_ALPHABET[bytes[i] % ROOM_CODE_ALPHABET.length];
  }
  return out;
}

export function parseJoinRoomParam(search: string): string | null {
  const raw = new URLSearchParams(search).get('join')?.trim().toUpperCase() || '';
  return raw && isValidRoomCode(raw) ? raw : null;
}

export function encodeWorldSnapshot(snap: WorldBinarySnapshot): ArrayBuffer {
  const count = Math.min(snap.players.length, MAX_HUMANS_PER_ROOM);
  const buf = new ArrayBuffer(WORLD_SNAPSHOT_HEADER_BYTES + count * WORLD_SNAPSHOT_PLAYER_BYTES);
  const dv = new DataView(buf);
  let off = 0;
  dv.setUint8(off++, 0x57);
  dv.setUint8(off++, PROTO_VERSION);
  dv.setUint32(off, snap.tick >>> 0, true); off += 4;
  dv.setFloat32(off, snap.serverTime, true); off += 4;
  dv.setUint8(off++, count);
  for (let i = 0; i < count; i++) {
    const p = snap.players[i];
    dv.setUint16(off, p.slotId & 0xffff, true); off += 2;
    dv.setFloat32(off, p.x, true); off += 4;
    dv.setFloat32(off, p.y, true); off += 4;
    dv.setFloat32(off, p.z, true); off += 4;
    dv.setFloat32(off, p.yaw, true); off += 4;
    dv.setFloat32(off, p.speed, true); off += 4;
    dv.setUint8(off++, p.mode & 0xff);
    dv.setUint8(off++, p.vehicleKind & 0xff);
    dv.setUint8(off++, p.colorIdx & 0xff);
    dv.setUint8(off++, p.flags & 0xff);
    dv.setUint16(off, 0, true); off += 2;
  }
  return buf;
}

export function decodeWorldSnapshot(buf: ArrayBuffer): WorldBinarySnapshot | null {
  if (buf.byteLength < WORLD_SNAPSHOT_HEADER_BYTES || buf.byteLength > WORLD_SNAPSHOT_MAX_BYTES) return null;
  const dv = new DataView(buf);
  let off = 0;
  if (dv.getUint8(off++) !== 0x57) return null;
  if (dv.getUint8(off++) !== PROTO_VERSION) return null;
  const tick = dv.getUint32(off, true); off += 4;
  const serverTime = dv.getFloat32(off, true); off += 4;
  const count = dv.getUint8(off++);
  if (count > MAX_HUMANS_PER_ROOM) return null;
  if (buf.byteLength !== WORLD_SNAPSHOT_HEADER_BYTES + count * WORLD_SNAPSHOT_PLAYER_BYTES) return null;
  if (!Number.isFinite(serverTime) || serverTime < 0) return null;

  const seenSlots = new Set<number>();
  const players: WorldPlayerSnapshot[] = [];
  for (let i = 0; i < count; i++) {
    const slotId = dv.getUint16(off, true); off += 2;
    const x = dv.getFloat32(off, true); off += 4;
    const y = dv.getFloat32(off, true); off += 4;
    const z = dv.getFloat32(off, true); off += 4;
    const yaw = dv.getFloat32(off, true); off += 4;
    const speed = dv.getFloat32(off, true); off += 4;
    const mode = dv.getUint8(off++);
    const vehicleKind = dv.getUint8(off++);
    const colorIdx = dv.getUint8(off++);
    const flags = dv.getUint8(off++);
    off += 2;
    if (slotId >= MAX_HUMANS_PER_ROOM || seenSlots.has(slotId)) return null;
    seenSlots.add(slotId);
    if (
      mode > 4 ||
      vehicleKind > 7 ||
      colorIdx > 15 ||
      !Number.isFinite(x) || Math.abs(x) > 10000 ||
      !Number.isFinite(y) || Math.abs(y) > 2000 ||
      !Number.isFinite(z) || Math.abs(z) > 10000 ||
      !Number.isFinite(yaw) || Math.abs(yaw) > 1000 ||
      !Number.isFinite(speed) || Math.abs(speed) > 500
    ) {
      continue;
    }
    players.push({ slotId, x, y, z, yaw, speed, mode, vehicleKind, colorIdx, flags });
  }
  return { tick, serverTime, players };
}

export function lerpAngle(a: number, b: number, t: number): number {
  const d = Math.atan2(Math.sin(b - a), Math.cos(b - a));
  return a + d * t;
}

const INTERP_BUFFER_SIZE = 8;
const INTERP_RENDER_DELAY_S = 0.090;
const INTERP_MAX_EXTRAP_S = 0.050;
const INTERP_SNAP_DIST_SQ = 25 * 25;
const INTERP_OFFSET_SLEW_RATE = 0.05;

export class WorldSnapshotInterpolator {
  private buffer: Array<{ serverTime: number; snap: WorldBinarySnapshot }> = [];
  private offsetSamples: Array<{ arrivalMs: number; offsetS: number }> = [];
  private clockOffsetS = 0;
  private hasOffset = false;
  private lastSampleNowMs: number | null = null;
  private lastRenderTime: number | null = null;

  reset(): void {
    this.buffer.length = 0;
    this.offsetSamples.length = 0;
    this.clockOffsetS = 0;
    this.hasOffset = false;
    this.lastSampleNowMs = null;
    this.lastRenderTime = null;
  }

  get estimatedOffsetS(): number {
    return this.clockOffsetS;
  }

  push(snap: WorldBinarySnapshot, arrivalMs: number): void {
    if (!Number.isFinite(snap.serverTime) || !Number.isFinite(arrivalMs)) return;
    if (this.buffer.length > 0) {
      const last = this.buffer[this.buffer.length - 1];
      if (snap.serverTime < last.serverTime - 0.5 || snap.serverTime - last.serverTime > 3.0) {
        this.reset();
      } else if (snap.serverTime <= last.serverTime) {
        return;
      }
    }
    this.buffer.push({ serverTime: snap.serverTime, snap });
    if (this.buffer.length > INTERP_BUFFER_SIZE) this.buffer.shift();

    const offsetS = arrivalMs / 1000 - snap.serverTime;
    const cutoffMs = arrivalMs - 2000;
    this.offsetSamples.push({ arrivalMs, offsetS });
    while (this.offsetSamples.length > 0 && this.offsetSamples[0].arrivalMs < cutoffMs) {
      this.offsetSamples.shift();
    }
    if (!this.hasOffset) {
      this.clockOffsetS = offsetS;
      this.hasOffset = true;
    }
  }

  sample(
    nowMs: number,
    selfSlotId: number,
    rosterMap: ReadonlyMap<number, WorldRosterEntry>
  ): InterpolatedRemotePlayer[] {
    const n = this.buffer.length;
    if (n === 0) return [];

    if (this.hasOffset && this.offsetSamples.length > 0) {
      let minOffset = this.offsetSamples[0].offsetS;
      for (let i = 1; i < this.offsetSamples.length; i++) {
        if (this.offsetSamples[i].offsetS < minOffset) minOffset = this.offsetSamples[i].offsetS;
      }
      const diff = minOffset - this.clockOffsetS;
      if (diff <= 0) {
        this.clockOffsetS = minOffset;
      } else {
        const dtS = this.lastSampleNowMs === null ? 0 : Math.min(0.1, Math.max(0, (nowMs - this.lastSampleNowMs) / 1000));
        this.clockOffsetS += Math.min(diff, dtS * INTERP_OFFSET_SLEW_RATE);
      }
    }
    this.lastSampleNowMs = nowMs;

    let targetTime = nowMs / 1000 - this.clockOffsetS - INTERP_RENDER_DELAY_S;
    if (this.lastRenderTime !== null && targetTime < this.lastRenderTime) {
      targetTime = this.lastRenderTime;
    }
    this.lastRenderTime = targetTime;

    const oldest = this.buffer[0];
    const newest = this.buffer[n - 1];
    let a = newest;
    let b = newest;
    let t = 1;
    let extrap = false;

    if (n === 1 || targetTime <= oldest.serverTime) {
      a = oldest;
      b = oldest;
    } else if (targetTime >= newest.serverTime) {
      const prev = this.buffer[n - 2];
      const span = newest.serverTime - prev.serverTime;
      const extra = Math.min(INTERP_MAX_EXTRAP_S, Math.max(0, targetTime - newest.serverTime));
      if (span > 0.005 && extra > 0) {
        a = prev;
        b = newest;
        t = 1 + extra / span;
        extrap = true;
      }
    } else {
      for (let i = 0; i < n - 1; i++) {
        const cur = this.buffer[i];
        const nxt = this.buffer[i + 1];
        if (targetTime >= cur.serverTime && targetTime <= nxt.serverTime) {
          a = cur;
          b = nxt;
          const span = nxt.serverTime - cur.serverTime;
          t = span > 1e-5 ? (targetTime - cur.serverTime) / span : 1;
          break;
        }
      }
    }

    const bySlotA = new Map<number, WorldPlayerSnapshot>();
    for (const p of a.snap.players) bySlotA.set(p.slotId, p);

    const out: InterpolatedRemotePlayer[] = [];
    for (const pb of b.snap.players) {
      if (pb.slotId === selfSlotId) continue;
      const pa = bySlotA.get(pb.slotId);
      const name = rosterMap.get(pb.slotId)?.name ?? `Player ${pb.slotId + 1}`;
      if (!pa || pa.mode !== pb.mode || (pb.x - pa.x) ** 2 + (pb.y - pa.y) ** 2 + (pb.z - pa.z) ** 2 > INTERP_SNAP_DIST_SQ) {
        out.push({
          slotId: pb.slotId,
          name,
          x: pb.x,
          y: pb.y,
          z: pb.z,
          yaw: pb.yaw,
          speed: pb.speed,
          mode: pb.mode,
          vehicleKind: pb.vehicleKind,
          colorIdx: pb.colorIdx,
          flags: pb.flags,
        });
      } else {
        const ct = extrap ? t : Math.min(1, Math.max(0, t));
        out.push({
          slotId: pb.slotId,
          name,
          x: pa.x + (pb.x - pa.x) * ct,
          y: pa.y + (pb.y - pa.y) * ct,
          z: pa.z + (pb.z - pa.z) * ct,
          yaw: lerpAngle(pa.yaw, pb.yaw, Math.min(1, Math.max(0, t))),
          speed: pa.speed + (pb.speed - pa.speed) * Math.min(1, Math.max(0, t)),
          mode: pb.mode,
          vehicleKind: pb.vehicleKind,
          colorIdx: pb.colorIdx,
          flags: pb.flags,
        });
      }
    }
    return out;
  }
}

export class WorldMpClient {
  readonly game: WorldGameId;
  readonly interpolator = new WorldSnapshotInterpolator();
  status: WorldMpStatus = 'offline';
  roomCode = '';
  lastRequestedRoom = 'PUBLIC';
  slotId = -1;
  humans = 1;
  roster = new Map<number, WorldRosterEntry>();
  onStatus?: (status: WorldMpStatus, roomCode: string, humans: number) => void;
  onEmote?: (msg: { slotId: number; name: string; kind: WorldEmoteKind; x: number; z: number }) => void;

  private ws: WebSocket | null = null;
  private lastSendMs = 0;
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private relayBaseUrl = DEFAULT_WORLD_RELAY_URL;
  private myColorIdx = Math.floor(Math.random() * 12);

  constructor(game: WorldGameId) {
    this.game = game;
  }

  private getRejoinStorageKey(room: string): string {
    return `icf_world_rejoin_${this.game}_${room}`;
  }

  connect(roomCode = 'PUBLIC', playerName = 'Explorer'): void {
    this.disconnect();
    const room = roomCode.trim().toUpperCase();
    if (!isValidRoomCode(room)) {
      this.setStatus('fallback', '', 1);
      return;
    }
    this.roomCode = room;
    this.lastRequestedRoom = room;
    this.setStatus('connecting', room, 1);

    let rejoinKey: string | undefined;
    try {
      rejoinKey = sessionStorage.getItem(this.getRejoinStorageKey(room)) ?? undefined;
    } catch {
      rejoinKey = undefined;
    }

    const wsUrl = `${this.relayBaseUrl.replace(/^http/, 'ws')}/ws?game=${encodeURIComponent(this.game)}&room=${encodeURIComponent(room)}`;
    try {
      const ws = new WebSocket(wsUrl);
      ws.binaryType = 'arraybuffer';
      this.ws = ws;

      ws.addEventListener('open', () => {
        if (this.ws !== ws) return;
        ws.send(JSON.stringify({
          t: 'hello',
          proto: PROTO_VERSION,
          game: this.game,
          roomCode: room,
          name: playerName.slice(0, 24),
          colorIdx: this.myColorIdx,
          ...(rejoinKey ? { rejoinKey } : {}),
        }));
      });

      ws.addEventListener('message', (ev) => {
        if (this.ws !== ws) return;
        if (ev.data instanceof ArrayBuffer) {
          const dec = decodeWorldSnapshot(ev.data);
          if (dec) {
            this.interpolator.push(dec, performance.now());
          }
          return;
        }
        if (typeof ev.data !== 'string') return;
        let parsed: unknown;
        try {
          parsed = JSON.parse(ev.data);
        } catch {
          return;
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
        const msg = parsed as Record<string, unknown>;
        if (msg.t === 'welcome') {
          this.clearTimer();
          const slot = msg.slotId;
          if (typeof slot !== 'number' || !Number.isInteger(slot) || slot < 0 || slot >= MAX_HUMANS_PER_ROOM) {
            this.disconnect();
            this.setStatus('fallback', '', 1);
            return;
          }
          const assignedRoom = typeof msg.roomCode === 'string' && isValidRoomCode(msg.roomCode) ? msg.roomCode : room;
          this.roomCode = assignedRoom;
          this.slotId = slot;
          this.interpolator.reset();
          this.applyRoster(msg.roster);
          if (typeof msg.rejoinKey === 'string' && msg.rejoinKey.length > 0 && msg.rejoinKey.length <= 128) {
            try {
              sessionStorage.setItem(this.getRejoinStorageKey(this.roomCode), msg.rejoinKey);
              if (this.roomCode !== room) {
                sessionStorage.setItem(this.getRejoinStorageKey(room), msg.rejoinKey);
              }
            } catch {
              // sessionStorage unavailable (e.g. restricted iframe)
            }
          }
          this.setStatus('online', this.roomCode, Math.max(1, this.roster.size));
        } else if (msg.t === 'roster') {
          this.applyRoster(msg.roster);
          if (this.status === 'online') {
            this.setStatus('online', this.roomCode, Math.max(1, this.roster.size));
          }
        } else if (msg.t === 'emote' && typeof msg.slotId === 'number' && Number.isInteger(msg.slotId) && msg.slotId >= 0 && msg.slotId < MAX_HUMANS_PER_ROOM && typeof msg.kind === 'string') {
          this.onEmote?.({
            slotId: msg.slotId,
            name: typeof msg.name === 'string' ? msg.name.slice(0, 24) : 'Player',
            kind: msg.kind as WorldEmoteKind,
            x: typeof msg.x === 'number' && Number.isFinite(msg.x) ? msg.x : 0,
            z: typeof msg.z === 'number' && Number.isFinite(msg.z) ? msg.z : 0,
          });
        } else if (msg.t === 'error' && this.status === 'connecting') {
          this.disconnect();
          this.setStatus('fallback', '', 1);
        }
      });

      ws.addEventListener('close', () => {
        if (this.ws !== ws) return;
        this.clearTimer();
        this.ws = null;
        this.interpolator.reset();
        this.roster.clear();
        if (this.status !== 'offline') {
          this.setStatus('fallback', '', 1);
        }
      });

      ws.addEventListener('error', () => {
        if (this.ws !== ws) return;
        if (this.status === 'connecting') {
          this.disconnect();
          this.setStatus('fallback', '', 1);
        }
      });

      this.connectTimer = setTimeout(() => {
        if (this.status === 'connecting') {
          this.disconnect();
          this.setStatus('fallback', '', 1);
        }
      }, 5000);
    } catch {
      this.setStatus('fallback', '', 1);
    }
  }

  private applyRoster(raw: unknown): void {
    if (!Array.isArray(raw)) return;
    this.roster.clear();
    for (const r of raw) {
      if (!r || typeof r !== 'object') continue;
      const obj = r as Record<string, unknown>;
      const slotId = obj.slotId;
      if (typeof slotId !== 'number' || !Number.isInteger(slotId) || slotId < 0 || slotId >= MAX_HUMANS_PER_ROOM) continue;
      const rawName = typeof obj.name === 'string' ? obj.name.trim().slice(0, 24) : '';
      const colorIdx = typeof obj.colorIdx === 'number' && Number.isInteger(obj.colorIdx) && obj.colorIdx >= 0 && obj.colorIdx <= 15 ? obj.colorIdx : 0;
      const mode = typeof obj.mode === 'number' && Number.isInteger(obj.mode) && obj.mode >= 0 && obj.mode <= 4 ? obj.mode : 0;
      const vehicleKind = typeof obj.vehicleKind === 'number' && Number.isInteger(obj.vehicleKind) && obj.vehicleKind >= 0 && obj.vehicleKind <= 7 ? obj.vehicleKind : 0;
      const seatId = typeof obj.seatId === 'string' ? obj.seatId.slice(0, 32) : `w-${slotId}`;
      this.roster.set(slotId, {
        seatId,
        slotId,
        name: rawName || `Player ${slotId + 1}`,
        colorIdx,
        mode,
        vehicleKind,
      });
    }
    this.humans = Math.max(1, this.roster.size);
  }

  sendState(
    st: {
      x: number;
      y: number;
      z: number;
      yaw: number;
      speed: number;
      mode: number;
      vehicleKind: number;
      flags?: number;
    },
    nowMs = performance.now()
  ): void {
    if (this.status !== 'online' || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    if (this.lastSendMs > nowMs) this.lastSendMs = nowMs;
    if (nowMs - this.lastSendMs < 50) return;
    this.lastSendMs = this.lastSendMs === 0 || nowMs - this.lastSendMs > 150 ? nowMs : this.lastSendMs + 50;
    const wrappedYaw = Number.isFinite(st.yaw) ? Math.atan2(Math.sin(st.yaw), Math.cos(st.yaw)) : 0;
    this.ws.send(JSON.stringify({
      t: 'state',
      x: Math.round(st.x * 100) / 100,
      y: Math.round(st.y * 100) / 100,
      z: Math.round(st.z * 100) / 100,
      yaw: Math.round(wrappedYaw * 1000) / 1000,
      speed: Math.round(st.speed * 100) / 100,
      mode: st.mode,
      vehicleKind: st.vehicleKind,
      colorIdx: this.myColorIdx,
      flags: st.flags ?? 0,
    }));
  }

  sendEmote(kind: WorldEmoteKind, x = 0, z = 0): void {
    if (this.status !== 'online' || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ t: 'emote', kind, x, z }));
  }

  sampleRemotes(nowMs = performance.now()): InterpolatedRemotePlayer[] {
    if (this.status !== 'online') return [];
    return this.interpolator.sample(nowMs, this.slotId, this.roster);
  }

  private setStatus(status: WorldMpStatus, roomCode: string, humans: number): void {
    this.status = status;
    this.roomCode = roomCode;
    this.humans = humans;
    this.onStatus?.(status, roomCode, humans);
  }

  private clearTimer(): void {
    if (this.connectTimer !== null) {
      clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }
  }

  disconnect(): void {
    this.clearTimer();
    if (this.ws) {
      const w = this.ws;
      this.ws = null;
      try { w.close(1000, 'client_exit'); } catch { /* socket already closed */ }
    }
    this.interpolator.reset();
    this.roster.clear();
    this.slotId = -1;
    this.lastSendMs = 0;
    this.status = 'offline';
    this.roomCode = '';
    this.humans = 1;
    this.onStatus?.('offline', '', 1);
  }
}
