import { Server } from "@colyseus/core";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { DEFAULT_PORT, FRIENDS_ROOM_NAME, ROOM_NAME, SOLO_ROOM_NAME } from "../../shared/src/constants.js";
import { AsteroidGardenRoom, FriendsAsteroidGardenRoom, SoloAsteroidGardenRoom } from "./AsteroidGardenRoom.js";

const server = new Server({
  greet: false,
  transport: new WebSocketTransport(),
});

server.define(ROOM_NAME, AsteroidGardenRoom);
server.define(FRIENDS_ROOM_NAME, FriendsAsteroidGardenRoom);
server.define(SOLO_ROOM_NAME, SoloAsteroidGardenRoom);

const port = Number(process.env.PORT ?? DEFAULT_PORT);
const host = process.env.HOST ?? "0.0.0.0";

await server.listen(port, host);

const address = (server.transport as unknown as { server?: { address?: () => unknown } })?.server?.address?.();
const activePort =
  typeof address === "object" && address !== null && "port" in address
    ? Number((address as { port?: number }).port ?? port)
    : port;

console.log(`Asteroid Garden server listening on ws://localhost:${activePort}`);
