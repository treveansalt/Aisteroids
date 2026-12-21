import { Buffer } from "node:buffer";
import { Protocol, type Client, type Serializer } from "@colyseus/core";
import { SERIALIZER_ID } from "../../shared/src/constants.js";
import { type GameState, createEmptyState } from "../../shared/src/types.js";

export class JsonStateSerializer implements Serializer<GameState> {
  readonly id = SERIALIZER_ID;
  private state: GameState = createEmptyState();

  reset(data: GameState): void {
    this.state = data ?? createEmptyState();
  }

  getFullState(_client?: Client): Buffer {
    return this.encode(Protocol.ROOM_STATE, this.state);
  }

  applyPatches(clients: Client[], state: GameState): boolean {
    this.state = state ?? createEmptyState();
    const bytes = this.encode(Protocol.ROOM_STATE_PATCH, this.state);
    for (const client of clients) {
      client.enqueueRaw(bytes);
    }
    return clients.length > 0;
  }

  private encode(type: number, state: GameState): Buffer {
    const text = JSON.stringify(state);
    const jsonBytes = new TextEncoder().encode(text);
    const bytes = Buffer.allocUnsafe(1 + jsonBytes.length);
    bytes[0] = type;
    bytes.set(jsonBytes, 1);
    return bytes;
  }
}
