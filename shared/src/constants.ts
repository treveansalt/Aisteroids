export const ROOM_NAME = "asteroid-garden";
export const FRIENDS_ROOM_NAME = "asteroid-garden-friends";
export const SOLO_ROOM_NAME = "asteroid-garden-solo";
export const SERIALIZER_ID = "asteroid-json";
export const DEFAULT_PORT = 2567;
export const SHIP_COLORS = [
  "#9df5c0",
  "#ff6ec7",
  "#65d8ff",
  "#ffd166",
  "#c084fc",
  "#ff5c7c",
  "#8ef56a",
  "#f8f8ff",
] as const;
export type ShipColor = (typeof SHIP_COLORS)[number];
export const DEFAULT_SHIP_COLOR: ShipColor = SHIP_COLORS[0];
export const WORLD_WIDTH = 1280;
export const WORLD_HEIGHT = 720;
export const PATCH_RATE_MS = 50;
export const SIMULATION_RATE_MS = 50;
export const MAX_PLAYERS = 8;
export const INITIAL_ASTEROIDS = 6;

export const STARTING_LIVES = 3;
export const RESPAWN_TICKS = 36;
export const INVULNERABLE_TICKS = 32;
export const FIRE_COOLDOWN_MS = 210;

export const SHIP_RADIUS = 12;
export const SHIP_TURN_RATE = 5.4;
export const SHIP_THRUST = 340;
export const SHIP_REVERSE_THRUST = 140;
export const SHIP_DRAG = 0.95;
export const SHIP_MAX_SPEED = 320;

export const BULLET_RADIUS = 2.2;
export const BULLET_SPEED = 560;
export const BULLET_LIFETIME_TICKS = 24;

export const PLAYER_KILL_SCORE = 100;

export const ASTEROID_BOUNCE_RESTITUTION = 0.92;
export const ASTEROID_DUST_CHANCE = 0.18;

export const POWERUP_TYPES = ["triple", "laser", "bomb", "tractor", "shield"] as const;
export const POWERUP_RADIUS = 11;
export const POWERUP_DROP_CHANCE = 0.22;
export const POWERUP_MAX_ACTIVE = 8;
export const POWERUP_LIFETIME_TICKS = 240;
export const POWERUP_DURATION_TICKS = 300;
export const LASER_SPEED = 760;
export const LASER_RADIUS = 3.4;
export const LASER_LIFETIME_TICKS = 34;
export const BOMB_INTERVAL_TICKS = 40;
export const BOMB_RADIUS = 145;
export const TRACTOR_RADIUS = 230;

export const EFFECT_LIFETIME_TICKS = 12;
export const EFFECT_MAX = 90;

export const ASTEROID_RADIUS: Record<number, number> = {
  4: 52,
  3: 34,
  2: 22,
  1: 13,
};

export const ASTEROID_CHILD_COUNT: Record<number, number> = {
  4: 3,
  3: 2,
  2: 2,
  1: 0,
};

export const ASTEROID_SPEED: Record<number, number> = {
  4: 26,
  3: 42,
  2: 68,
  1: 102,
};

export const ASTEROID_SCORE: Record<number, number> = {
  4: 150,
  3: 20,
  2: 35,
  1: 50,
};

export const STARTING_WAVE = 1;
export const WAVE_CLEAR_DELAY_TICKS = 40;
export const WAVE_ASTEROID_INCREMENT = 2;
export const WAVE_MAX_ASTEROIDS = 16;
export const WAVE_SPEED_SCALE_STEP = 0.06;
export const WAVE_MAX_SPEED_SCALE = 1.9;
export const WAVE_HP_INTERVAL = 5;
export const WAVE_MAX_EXTRA_HP = 2;
export const WAVE_BONUS_SCORE = 120;
export const WAVE_REWARD_EVERY_WAVES = 2;
export const WAVE_REWARD_POWERUPS = 1;
export const WAVE_BOSS_EVERY_WAVES = 4;
export const WAVE_BOSS_HEALTH = 9;
export const WAVE_BOSS_SCORE = 500;

