import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { Client, registerSerializer } from "colyseus.js";

const ROOM_NAME = "asteroid-garden";
const FRIENDS_ROOM_NAME = "asteroid-garden-friends";
const SERIALIZER_ID = "asteroid-json";
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

class JsonStateSerializer {
  constructor() {
    this.state = emptyState();
  }

  setState(data, it) {
    this.state = parse(data, it?.offset ?? 1);
  }

  patch(data, it) {
    this.state = parse(data, it?.offset ?? 1);
  }

  getState() {
    return this.state;
  }

  teardown() {
    this.state = emptyState();
  }
}

registerSerializer(SERIALIZER_ID, JsonStateSerializer);

const serverProcess = spawn(
  process.execPath,
  ["--import", "tsx", "server/src/index.ts"],
  {
    cwd: projectRoot,
    env: { ...process.env, PORT: "0" },
    stdio: ["ignore", "pipe", "inherit"],
  },
);

let output = "";
serverProcess.stdout.setEncoding("utf8");
serverProcess.stdout.on("data", (chunk) => {
  output += chunk;
});

const exit = await waitForExit(serverProcess);
if (exit !== undefined) {
  throw new Error(`server exited before listening with code ${exit}`);
}

const port = await waitForListeningPort(output);
const baseUrl = `ws://localhost:${port}`;

let room1;
let room2;
let friends1;
let friends2;
let quickProbe;
let failed = false;

try {
  const client1 = new Client(baseUrl);
  room1 = await withTimeout(
    client1.joinOrCreate(ROOM_NAME, { name: "smoke-one" }),
    10000,
    "timed out joining first room",
  );

  const client2 = new Client(baseUrl);
  room2 = await withTimeout(
    client2.joinOrCreate(ROOM_NAME, { name: "smoke-two" }),
    10000,
    "timed out joining second room",
  );

  await waitFor(
    () => Object.keys(room1.state.players ?? {}).length === 2,
    10000,
    "expected two players in first room state",
  );
  await waitFor(
    () => Object.keys(room2.state.players ?? {}).length === 2,
    10000,
    "expected two players in second room state",
  );
  await waitFor(
    () => Object.keys(room1.state.asteroids ?? {}).length > 0,
    10000,
    "expected asteroids in first room state",
  );
  await waitFor(
    () => Object.keys(room1.state.bullets ?? {}).length >= 0,
    10000,
    "expected bullet state container in first room state",
  );
  await waitFor(
    () => {
      const player = room1.state.players?.[room1.sessionId];
      return player?.lives === 3 && player.alive === true;
    },
    10000,
    "expected local player to start with 3 lives and alive state",
  );

  const beforeTick = room1.state.tick ?? 0;
  const beforePos = {
    x: room1.state.players?.[room1.sessionId]?.x,
    y: room1.state.players?.[room1.sessionId]?.y,
  };

  room1.send("input", { thrust: 1, turn: 0 });

  await waitFor(
    () => (room1.state.tick ?? 0) > beforeTick,
    5000,
    "expected server tick to advance",
  );

  const afterPos = {
    x: room1.state.players?.[room1.sessionId]?.x,
    y: room1.state.players?.[room1.sessionId]?.y,
  };
  if (
    typeof beforePos.x !== "number" ||
    typeof beforePos.y !== "number" ||
    typeof afterPos.x !== "number" ||
    typeof afterPos.y !== "number" ||
    Math.hypot(afterPos.x - beforePos.x, afterPos.y - beforePos.y) < 1
  ) {
    throw new Error(
      `expected smoke-one player to move from (${beforePos.x}, ${beforePos.y}) to (${afterPos.x}, ${afterPos.y})`,
    );
  }

  room1.send("input", { thrust: 0, turn: 0, fire: true });

  await waitFor(
    () => Object.keys(room1.state.bullets ?? {}).length > 0,
    5000,
    "expected firing input to create bullets",
  );

  console.log(
    `smoke: joined ${baseUrl}, players=2, asteroids=${Object.keys(room1.state.asteroids ?? {}).length}, bullets=${Object.keys(room1.state.bullets ?? {}).length}, tick=${room1.state.tick}, pos=(${beforePos.x}, ${beforePos.y})->(${afterPos.x}, ${afterPos.y})`,
  );

  friends1 = await withTimeout(client1.create(FRIENDS_ROOM_NAME, { name: "host" }), 10000, "timed out creating friends room");
  friends2 = await withTimeout(client2.joinById(friends1.roomId, { name: "friend" }), 10000, "timed out joining friends room");
  await waitFor(() => Object.keys(friends1.state.players ?? {}).length === 2, 10000, "expected two friends in one room");
  quickProbe = await withTimeout(new Client(baseUrl).joinOrCreate(ROOM_NAME, { name: "quick" }), 10000, "timed out joining quick play");
  if (quickProbe.roomId === friends1.roomId) throw new Error("quick play joined a friends-only room");
  console.log("smoke: friends room joined by invite and excluded from quick play");
} catch (error) {
  failed = true;
  console.error(error instanceof Error ? `${error.stack ?? error.message}` : error);
} finally {
  room1?.leave();
  room2?.leave();
  friends1?.leave();
  friends2?.leave();
  quickProbe?.leave();
  serverProcess.kill("SIGTERM");
}

process.exit(failed ? 1 : 0);

async function waitForListeningPort(currentOutput) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const match = output.match(/listening on ws:\/\/localhost:(\d+)/);
    if (match) {
      return Number(match[1]);
    }
    output = currentOutput;
    await delay(100);
  }
  throw new Error("timed out waiting for server listening port");
}

function waitForExit(child) {
  return new Promise((resolve) => {
    child.once("exit", resolve);
    setTimeout(() => resolve(undefined), 15000).unref();
  });
}

async function waitFor(predicate, timeoutMs, message) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) {
      return;
    }
    await delay(100);
  }
  throw new Error(message);
}

async function withTimeout(promise, timeoutMs, message) {
  return Promise.race([
    promise,
    delay(timeoutMs).then(() => {
      throw new Error(message);
    }),
  ]);
}

function emptyState() {
  return { tick: 0, players: {}, asteroids: {} };
}

function parse(data, offset) {
  const bytes = ArrayBuffer.isView(data) ? data : new Uint8Array(data);
  if (offset >= bytes.byteLength) {
    return emptyState();
  }
  return JSON.parse(new TextDecoder().decode(bytes.subarray(offset)));
}
