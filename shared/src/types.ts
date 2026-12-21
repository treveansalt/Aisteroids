import {
  DEFAULT_SHIP_COLOR,
  POWERUP_TYPES,
  STARTING_WAVE,
  type ShipColor,
} from "./constants.js";

export type { ShipColor } from "./constants.js";

export type PowerUpType = (typeof POWERUP_TYPES)[number];

export type AsteroidKind = "normal" | "boss";

export type EffectKind =
  | "explosion"
  | "split"
  | "dust"
  | "powerup"
  | "pickup"
  | "laser"
  | "bomb"
  | "shield"
  | "waveStart";

export interface PlayerState {
  id: string;
  name: string;
  shipColor: ShipColor;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  score: number;
  lives: number;
  alive: boolean;
  invulnerableUntilTick: number;
  respawnAtTick: number;
  activePowerUp?: PowerUpType;
  powerUpUntilTick?: number;
  nextBombAtTick?: number;
}

export interface AsteroidState {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  size: number;
  kind?: AsteroidKind;
  hp?: number;
  speedScale?: number;
}

export interface BulletState {
  id: string;
  ownerId: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius?: number;
  kind?: "normal" | "laser";
  expiresAtTick: number;
}

export interface PowerUpState {
  id: string;
  type: PowerUpType;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  expiresAtTick: number;
}

export interface EffectState {
  id: number;
  tick: number;
  kind: EffectKind;
  x: number;
  y: number;
  radius: number;
  size?: number;
  ownerId?: string;
  powerUpType?: PowerUpType;
}

export interface GameState {
  tick: number;
  wave: number;
  nextWaveAtTick: number;
  players: Record<string, PlayerState>;
  asteroids: Record<string, AsteroidState>;
  bullets: Record<string, BulletState>;
  powerups: Record<string, PowerUpState>;
  effects: EffectState[];
  nextEffectId: number;
}

export interface JoinOptions {
  name?: string;
  shipColor?: ShipColor;
}

export interface InputMessage {
  thrust?: number;
  turn?: number;
  fire?: boolean;
}

export interface RestartMessage {
  resetScore?: boolean;
}

export function createEmptyState(): GameState {
  return {
    tick: 0,
    wave: STARTING_WAVE,
    nextWaveAtTick: 0,
    players: {},
    asteroids: {},
    bullets: {},
    powerups: {},
    effects: [],
    nextEffectId: 1,
  };
}
