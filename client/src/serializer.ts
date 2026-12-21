import { createEmptyState, type GameState } from "@shared/types";

interface ClientIterator {
  offset: number;
}

interface ClientSerializer {
  setState(data: ArrayBuffer | ArrayBufferView, it?: ClientIterator): void;
  patch(data: ArrayBuffer | ArrayBufferView, it?: ClientIterator): void;
  getState(): GameState;
  teardown?(): void;
}

export class AsteroidGardenClientSerializer implements ClientSerializer {
  private state: GameState = createEmptyState();

  setState(data: ArrayBuffer | ArrayBufferView, it?: ClientIterator): void {
    this.state = parseState(data, it?.offset ?? 1);
  }

  patch(data: ArrayBuffer | ArrayBufferView, it?: ClientIterator): void {
    this.state = parseState(data, it?.offset ?? 1);
  }

  getState(): GameState {
    return this.state;
  }

  teardown(): void {
    this.state = createEmptyState();
  }
}

function parseState(data: ArrayBuffer | ArrayBufferView, offset: number): GameState {
  const bytes = toArrayBufferView(data);
  if (offset >= bytes.byteLength) {
    return createEmptyState();
  }
  return JSON.parse(new TextDecoder().decode(bytes.subarray(offset))) as GameState;
}

function toArrayBufferView(data: ArrayBuffer | ArrayBufferView): Uint8Array {
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  return new Uint8Array(data);
}
