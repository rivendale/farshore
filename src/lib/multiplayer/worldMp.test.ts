import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MAX_HUMANS_PER_ROOM,
  WORLD_SNAPSHOT_MAX_BYTES,
  WorldMpClient,
  WorldSnapshotInterpolator,
  decodeWorldSnapshot,
  encodeWorldSnapshot,
  lerpAngle,
  parseJoinRoomParam,
} from "./worldMp.ts";

class FakeWebSocket {
  static OPEN = 1;
  static instances: FakeWebSocket[] = [];
  readyState = 1;
  binaryType = "arraybuffer";
  sent: string[] = [];
  url: string;
  private listeners = new Map<string, Array<(ev: unknown) => void>>();

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }
  addEventListener(type: string, cb: (ev: unknown) => void): void {
    const arr = this.listeners.get(type) ?? [];
    arr.push(cb);
    this.listeners.set(type, arr);
  }
  emit(type: string, ev: unknown = {}): void {
    for (const cb of this.listeners.get(type) ?? []) cb(ev);
  }
  send(data: string): void {
    this.sent.push(data);
  }
  close(): void {
    this.readyState = 3;
  }
}

describe("Farshore shared DO multiplayer client", () => {
  it("round-trips 32-player binary snapshots and skips out-of-range player records", () => {
    assert.equal(MAX_HUMANS_PER_ROOM, 32);
    assert.equal(WORLD_SNAPSHOT_MAX_BYTES, 907);
    const players = Array.from({ length: 32 }, (_, i) => ({
      slotId: i,
      x: i * 3,
      y: 0,
      z: -i * 2,
      yaw: 0.25,
      speed: 8,
      mode: 0,
      vehicleKind: 0,
      colorIdx: i % 12,
      flags: 0,
    }));
    const buf = encodeWorldSnapshot({ tick: 10, serverTime: 0.5, players });
    assert.equal(buf.byteLength, 907);
    const dec = decodeWorldSnapshot(buf);
    assert.equal(dec?.players.length, 32);
    assert.equal(dec?.players[4].x, 12);
    assert.equal(decodeWorldSnapshot(buf.slice(0, 12)), null);
    const trailing = new Uint8Array(buf.byteLength + 1);
    trailing.set(new Uint8Array(buf));
    assert.equal(decodeWorldSnapshot(trailing.buffer), null);

    const mixed = encodeWorldSnapshot({
      tick: 11,
      serverTime: 0.55,
      players: [
        { slotId: 0, x: 2, y: 0, z: 0, yaw: 0.1, speed: 1, mode: 0, vehicleKind: 0, colorIdx: 0, flags: 0 },
        { slotId: 1, x: 2, y: 0, z: 0, yaw: 1e30, speed: 1, mode: 0, vehicleKind: 0, colorIdx: 0, flags: 0 },
      ],
    });
    assert.equal(decodeWorldSnapshot(mixed)?.players.length, 1);
  });

  it("handles huge finite yaw in constant time and validates join codes", () => {
    assert.equal(Number.isFinite(lerpAngle(0, 1e30, 0.5)), true);
    assert.equal(parseJoinRoomParam("?join=F22SRV"), "F22SRV");
    assert.equal(parseJoinRoomParam("?join=public"), "PUBLIC");
    assert.equal(parseJoinRoomParam("?join=O0I1LL"), null);
  });

  it("interpolates monotonically, snaps on mode change, and guards control messages", () => {
    const interp = new WorldSnapshotInterpolator();
    const roster = new Map([[1, { seatId: "w-1", slotId: 1, name: "Vessel", colorIdx: 2, mode: 0, vehicleKind: 0 }]]);
    for (let i = 0; i < 6; i++) {
      interp.push(
        {
          tick: i + 1,
          serverTime: 10 + i * 0.05,
          players: [{ slotId: 1, x: i * 2, y: 0, z: 0, yaw: 0, speed: 10, mode: 0, vehicleKind: 0, colorIdx: 2, flags: 0 }],
        },
        1000 + i * 50,
      );
    }
    let lastX = -Infinity;
    for (let t = 1250; t <= 1360; t += 16) {
      const rem = interp.sample(t, 0, roster);
      if (rem.length > 0) {
        assert.ok(rem[0].x >= lastX - 1e-6);
        lastX = rem[0].x;
      }
    }
    interp.push(
      {
        tick: 8,
        serverTime: 10.35,
        players: [{ slotId: 1, x: 18.5, y: 0, z: 0, yaw: 0, speed: 0, mode: 1, vehicleKind: 0, colorIdx: 2, flags: 0 }],
      },
      1500,
    );
    const switched = interp.sample(1520, 0, roster);
    assert.equal(switched[0].mode, 1);
    assert.ok(Math.abs(switched[0].x - 18.5) < 1e-4);

    const prevWs = (globalThis as Record<string, unknown>).WebSocket;
    FakeWebSocket.instances = [];
    (globalThis as Record<string, unknown>).WebSocket = FakeWebSocket;
    try {
      const client = new WorldMpClient("farshore");
      client.connect("F22SRV", "Navigator");
      const ws1 = FakeWebSocket.instances[0];
      ws1.emit("message", { data: "null" });
      ws1.emit("message", { data: JSON.stringify({ t: "welcome", slotId: -1, roomCode: "F22SRV", roster: [] }) });
      assert.equal(client.status, "fallback");
      assert.equal(client.lastRequestedRoom, "F22SRV");
      client.connect("F22SRV", "Navigator");
      const ws2 = FakeWebSocket.instances[1];
      ws2.emit("message", {
        data: JSON.stringify({
          t: "welcome",
          slotId: 0,
          roomCode: "F22SRV",
          roster: [
            { slotId: 0, name: "Navigator", colorIdx: 1, mode: 0, vehicleKind: 0 },
            { slotId: 1, name: 123, colorIdx: 99, mode: 99, vehicleKind: 99 },
          ],
        }),
      });
      assert.equal(client.status, "online");
      assert.equal(client.roster.get(1)?.name, "Player 2");
      ws1.emit("close");
      assert.equal(client.status, "online");
      client.disconnect();
    } finally {
      (globalThis as Record<string, unknown>).WebSocket = prevWs;
    }
  });
});
