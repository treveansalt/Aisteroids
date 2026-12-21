import { Client, Room } from "@colyseus/core";
import {
  ASTEROID_BOUNCE_RESTITUTION,
  ASTEROID_CHILD_COUNT,
  ASTEROID_DUST_CHANCE,
  ASTEROID_RADIUS,
  ASTEROID_SCORE,
  ASTEROID_SPEED,
  BOMB_INTERVAL_TICKS,
  BOMB_RADIUS,
  BULLET_LIFETIME_TICKS,
  BULLET_RADIUS,
  BULLET_SPEED,
  DEFAULT_SHIP_COLOR,
  EFFECT_LIFETIME_TICKS,
  EFFECT_MAX,
  FIRE_COOLDOWN_MS,
  INITIAL_ASTEROIDS,
  INVULNERABLE_TICKS,
  LASER_LIFETIME_TICKS,
  LASER_RADIUS,
  LASER_SPEED,
  MAX_PLAYERS,
  PATCH_RATE_MS,
  PLAYER_KILL_SCORE,
  POWERUP_DROP_CHANCE,
  POWERUP_DURATION_TICKS,
  POWERUP_LIFETIME_TICKS,
  POWERUP_MAX_ACTIVE,
  POWERUP_RADIUS,
  POWERUP_TYPES,
  RESPAWN_TICKS,
  SHIP_DRAG,
  SHIP_MAX_SPEED,
  SHIP_RADIUS,
  SHIP_COLORS,
  SHIP_REVERSE_THRUST,
  SHIP_THRUST,
  SHIP_TURN_RATE,
  SIMULATION_RATE_MS,
  STARTING_LIVES,
  STARTING_WAVE,
  TRACTOR_RADIUS,
  WAVE_ASTEROID_INCREMENT,
  WAVE_BONUS_SCORE,
  WAVE_BOSS_EVERY_WAVES,
  WAVE_BOSS_HEALTH,
  WAVE_BOSS_SCORE,
  WAVE_CLEAR_DELAY_TICKS,
  WAVE_HP_INTERVAL,
  WAVE_MAX_ASTEROIDS,
  WAVE_MAX_EXTRA_HP,
  WAVE_MAX_SPEED_SCALE,
  WAVE_REWARD_EVERY_WAVES,
  WAVE_REWARD_POWERUPS,
  WAVE_SPEED_SCALE_STEP,
  WORLD_HEIGHT,
  WORLD_WIDTH,
} from "../../shared/src/constants.js";
import {
  type AsteroidKind,
  type AsteroidState,
  type BulletState,
  type EffectKind,
  type GameState,
  type InputMessage,
  type JoinOptions,
  type PlayerState,
  type PowerUpState,
  type PowerUpType,
  type RestartMessage,
  type ShipColor,
  createEmptyState,
} from "../../shared/src/types.js";
import { JsonStateSerializer } from "./serializer.js";

export class AsteroidGardenRoom extends Room<GameState> {
  override maxClients = MAX_PLAYERS;
  override autoDispose = true;

  private inputs = new Map<string, InputMessage>();
  private lastFireAt = new Map<string, number>();
  private entityCounter = 0;

  override async onCreate(): Promise<void> {
    this.setSerializer(new JsonStateSerializer());
    this.state = this.createInitialState();
    this.setSimulationInterval((deltaTime) => this.update(deltaTime), SIMULATION_RATE_MS);
    this.patchRate = PATCH_RATE_MS;

    this.onMessage("input", (client, message: InputMessage) => {
      this.applyInput(client, message);
    });

    this.onMessage("restart", (client, message: RestartMessage) => {
      this.restartPlayer(client.sessionId, message?.resetScore ?? true);
    });
  }

  override onJoin(client: Client, options?: JoinOptions): void {
    const player: PlayerState = {
      id: client.sessionId,
      name: sanitizeName(options?.name) || client.sessionId.slice(0, 6),
      shipColor: sanitizeShipColor(options?.shipColor),
      x: WORLD_WIDTH / 2,
      y: WORLD_HEIGHT / 2,
      vx: 0,
      vy: 0,
      angle: -Math.PI / 2,
      score: 0,
      lives: STARTING_LIVES,
      alive: true,
      invulnerableUntilTick: this.state.tick + INVULNERABLE_TICKS,
      respawnAtTick: 0,
    };

    this.state.players[client.sessionId] = player;
    this.inputs.set(client.sessionId, { thrust: 0, turn: 0, fire: false });
  }

  override onLeave(client: Client): void {
    delete this.state.players[client.sessionId];

    for (const bullet of Object.values(this.state.bullets)) {
      if (bullet.ownerId === client.sessionId) {
        delete this.state.bullets[bullet.id];
      }
    }

    this.inputs.delete(client.sessionId);
    this.lastFireAt.delete(client.sessionId);
  }

  private createInitialState(): GameState {
    const state = createEmptyState();
    this.spawnAsteroidsForWave(state, state.wave);
    return state;
  }

  private update(deltaTime: number): void {
    const dt = Math.min(deltaTime / 1000, 0.1);
    this.state.tick += 1;

    this.updatePowerUpStatus();
    this.updatePlayers(dt);
    this.updateBullets(dt);
    this.updateAsteroids(dt);
    this.updatePowerUps(dt);
    this.removeExpiredBullets();
    this.removeExpiredPowerUps();
    this.resolveBulletCollisions();
    this.resolvePowerUpCollisions();
    this.resolvePlayerCollisions();
    this.cleanupEffects();
    this.updateWaves();
  }

  private updatePlayers(dt: number): void {
    for (const player of Object.values(this.state.players)) {
      if (!player.alive) {
        if (player.lives > 0 && player.respawnAtTick > 0 && this.state.tick >= player.respawnAtTick) {
          this.respawnPlayer(player);
        }
        continue;
      }

      const input = this.inputs.get(player.id) ?? { thrust: 0, turn: 0, fire: false };
      const turn = clamp(input.turn ?? 0, -1, 1);
      const thrust = clamp(input.thrust ?? 0, -1, 1);

      player.angle = normalizeAngle(player.angle + turn * SHIP_TURN_RATE * dt);

      if (thrust > 0) {
        player.vx += Math.cos(player.angle) * SHIP_THRUST * thrust * dt;
        player.vy += Math.sin(player.angle) * SHIP_THRUST * thrust * dt;
      } else if (thrust < 0) {
        player.vx += Math.cos(player.angle) * SHIP_REVERSE_THRUST * thrust * dt;
        player.vy += Math.sin(player.angle) * SHIP_REVERSE_THRUST * thrust * dt;
      }

      const drag = Math.max(0, 1 - SHIP_DRAG * dt);
      player.vx *= drag;
      player.vy *= drag;

      const speed = Math.hypot(player.vx, player.vy);
      if (speed > SHIP_MAX_SPEED) {
        const scale = SHIP_MAX_SPEED / speed;
        player.vx *= scale;
        player.vy *= scale;
      }

      player.x = wrap(player.x + player.vx * dt, WORLD_WIDTH);
      player.y = wrap(player.y + player.vy * dt, WORLD_HEIGHT);

      if (input.fire) {
        this.tryFire(player);
      }
    }
  }

  private updateBullets(dt: number): void {
    for (const bullet of Object.values(this.state.bullets)) {
      bullet.x = wrap(bullet.x + bullet.vx * dt, WORLD_WIDTH);
      bullet.y = wrap(bullet.y + bullet.vy * dt, WORLD_HEIGHT);
    }
  }

  private tryFire(player: PlayerState): void {
    const now = Date.now();
    if (now - (this.lastFireAt.get(player.id) ?? 0) < FIRE_COOLDOWN_MS) {
      return;
    }

    if (this.isPowerUpActive(player, "laser")) {
      this.fireLaser(player);
    } else if (this.isPowerUpActive(player, "triple")) {
      this.fireTriple(player);
    } else {
      this.fireBullet(player, player.angle, BULLET_SPEED, BULLET_RADIUS, BULLET_LIFETIME_TICKS);
    }

    this.lastFireAt.set(player.id, now);
  }

  private fireBullet(
    player: PlayerState,
    angle: number,
    speed: number,
    radius: number,
    lifetimeTicks: number,
    kind: "normal" | "laser" = "normal",
    powerUpType?: PowerUpType,
  ): void {
    const id = this.nextId("bullet");
    const bullet: BulletState = {
      id,
      ownerId: player.id,
      x: wrap(player.x + Math.cos(angle) * SHIP_RADIUS, WORLD_WIDTH),
      y: wrap(player.y + Math.sin(angle) * SHIP_RADIUS, WORLD_HEIGHT),
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      radius,
      kind,
      expiresAtTick: this.state.tick + lifetimeTicks,
    };

    this.state.bullets[id] = bullet;
    if (kind === "laser") {
      this.addEffect("laser", bullet.x, bullet.y, radius * 3, undefined, player.id, powerUpType);
    }
  }

  private fireLaser(player: PlayerState): void {
    this.fireBullet(
      player,
      player.angle,
      LASER_SPEED,
      LASER_RADIUS,
      LASER_LIFETIME_TICKS,
      "laser",
      "laser",
    );
  }

  private fireTriple(player: PlayerState): void {
    for (const offset of [-0.18, 0, 0.18]) {
      this.fireBullet(player, player.angle + offset, BULLET_SPEED, BULLET_RADIUS, BULLET_LIFETIME_TICKS);
    }
  }

  private removeExpiredBullets(): void {
    for (const bullet of Object.values(this.state.bullets)) {
      if (this.state.tick >= bullet.expiresAtTick) {
        delete this.state.bullets[bullet.id];
      }
    }
  }

  private resolveBulletCollisions(): void {
    for (const bullet of Object.values(this.state.bullets)) {
      if (!this.state.bullets[bullet.id]) {
        continue;
      }

      const asteroid = this.findAsteroidHit(bullet);
      if (asteroid) {
        delete this.state.bullets[bullet.id];
        this.hitAsteroid(asteroid, bullet.ownerId, 1, bullet.kind !== "laser");
        continue;
      }

      const player = this.findPlayerHit(bullet);
      if (player) {
        delete this.state.bullets[bullet.id];
        if (!this.consumeShield(player)) {
          this.destroyPlayer(player, this.state.players[bullet.ownerId]);
        }
      }
    }
  }

  private resolvePlayerCollisions(): void {
    for (const player of Object.values(this.state.players)) {
      if (!player.alive || player.invulnerableUntilTick > this.state.tick) {
        continue;
      }

      const asteroid = Object.values(this.state.asteroids).find((candidate) =>
        collides(player.x, player.y, SHIP_RADIUS, candidate.x, candidate.y, candidate.radius),
      );

      if (!asteroid) {
        continue;
      }

      if (this.consumeShield(player)) {
        this.hitAsteroid(asteroid, player.id, 1, false);
        continue;
      }

      this.destroyPlayer(player);
    }
  }

  private findAsteroidHit(bullet: BulletState): AsteroidState | undefined {
    return Object.values(this.state.asteroids).find((asteroid) =>
      collides(bullet.x, bullet.y, bullet.radius ?? BULLET_RADIUS, asteroid.x, asteroid.y, asteroid.radius),
    );
  }

  private findPlayerHit(bullet: BulletState): PlayerState | undefined {
    return Object.values(this.state.players).find((player) => {
      if (!player.alive || player.id === bullet.ownerId || player.invulnerableUntilTick > this.state.tick) {
        return false;
      }

      return collides(bullet.x, bullet.y, bullet.radius ?? BULLET_RADIUS, player.x, player.y, SHIP_RADIUS);
    });
  }

  private destroyAsteroid(asteroid: AsteroidState, ownerId?: string, split: boolean = true): void {
    if (!this.state.asteroids[asteroid.id]) {
      return;
    }

    delete this.state.asteroids[asteroid.id];
    this.addEffect(split ? "split" : "explosion", asteroid.x, asteroid.y, asteroid.radius, asteroid.size, ownerId);

    if (!split || asteroid.size <= 1) {
      this.maybeSpawnPowerUp(asteroid.x, asteroid.y, asteroid.vx, asteroid.vy);
    }

    if (!split) {
      return;
    }

    const childCount = ASTEROID_CHILD_COUNT[asteroid.size] ?? 0;
    if (childCount <= 0) {
      return;
    }

    const childSize = Math.max(1, asteroid.size - 1);
    const childRadius = ASTEROID_RADIUS[childSize] ?? 13;
    const childSpeed = ASTEROID_SPEED[childSize] ?? 90;
    const offset = Math.max(8, asteroid.radius * 0.45);

    for (let i = 0; i < childCount; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = childSpeed + Math.random() * 24;
      this.addAsteroidToState(
        this.state,
        childSize,
        wrap(asteroid.x + Math.cos(angle) * offset, WORLD_WIDTH),
        wrap(asteroid.y + Math.sin(angle) * offset, WORLD_HEIGHT),
        Math.cos(angle) * speed,
        Math.sin(angle) * speed,
        childRadius,
        { speedScale: asteroid.speedScale },
      );
    }
  }

  private updateAsteroids(dt: number): void {
    for (const asteroid of Object.values(this.state.asteroids)) {
      asteroid.x = wrap(asteroid.x + asteroid.vx * dt, WORLD_WIDTH);
      asteroid.y = wrap(asteroid.y + asteroid.vy * dt, WORLD_HEIGHT);
    }

    this.applyTractorFields(dt);
    this.bounceAsteroids();
  }

  private applyTractorFields(dt: number): void {
    const tractorPlayers = Object.values(this.state.players).filter((player) =>
      this.isPowerUpActive(player, "tractor"),
    );

    if (tractorPlayers.length === 0) {
      return;
    }

    for (const asteroid of Object.values(this.state.asteroids)) {
      for (const player of tractorPlayers) {
        const { dx, dy } = shortestDelta(asteroid.x, asteroid.y, player.x, player.y);
        const distance = Math.hypot(dx, dy);
        if (distance <= 1 || distance > TRACTOR_RADIUS) {
          continue;
        }

        const strength = (1 - distance / TRACTOR_RADIUS) * 140 * dt;
        asteroid.vx += (dx / distance) * strength;
        asteroid.vy += (dy / distance) * strength;
      }

      const speed = Math.hypot(asteroid.vx, asteroid.vy);
      const maxSpeed = 220;
      if (speed > maxSpeed) {
        const scale = maxSpeed / speed;
        asteroid.vx *= scale;
        asteroid.vy *= scale;
      }
    }
  }

  private bounceAsteroids(): void {
    const asteroids = Object.values(this.state.asteroids);

    for (let i = 0; i < asteroids.length; i += 1) {
      for (let j = i + 1; j < asteroids.length; j += 1) {
        const a = asteroids[i];
        const b = asteroids[j];
        if (!this.state.asteroids[a.id] || !this.state.asteroids[b.id]) {
          continue;
        }

        const { dx, dy } = shortestDelta(b.x, b.y, a.x, a.y);
        const distance = Math.hypot(dx, dy);
        const radiusSum = a.radius + b.radius;
        if (distance >= radiusSum) {
          continue;
        }

        if (distance <= 0.001) {
          a.x = wrap(a.x + 1, WORLD_WIDTH);
          continue;
        }

        const nx = dx / distance;
        const ny = dy / distance;
        const overlap = radiusSum - distance;
        const massA = a.radius * a.radius;
        const massB = b.radius * b.radius;

        a.x = wrap(a.x + nx * overlap * 0.5, WORLD_WIDTH);
        a.y = wrap(a.y + ny * overlap * 0.5, WORLD_HEIGHT);
        b.x = wrap(b.x - nx * overlap * 0.5, WORLD_WIDTH);
        b.y = wrap(b.y - ny * overlap * 0.5, WORLD_HEIGHT);

        const relativeVx = a.vx - b.vx;
        const relativeVy = a.vy - b.vy;
        const velocityAlongNormal = relativeVx * nx + relativeVy * ny;

        if (velocityAlongNormal >= 0) {
          continue;
        }

        const impulse =
          (-(1 + ASTEROID_BOUNCE_RESTITUTION) * velocityAlongNormal) /
          (1 / massA + 1 / massB);

        a.vx += (impulse / massA) * nx;
        a.vy += (impulse / massA) * ny;
        b.vx -= (impulse / massB) * nx;
        b.vy -= (impulse / massB) * ny;

        if (Math.random() < ASTEROID_DUST_CHANCE && Math.abs(velocityAlongNormal) > 18) {
          const midX = wrap(b.x + nx * distance * 0.5, WORLD_WIDTH);
          const midY = wrap(b.y + ny * distance * 0.5, WORLD_HEIGHT);
          this.addEffect("dust", midX, midY, Math.min(a.radius, b.radius) * 0.75);
        }
      }
    }
  }

  private updatePowerUps(dt: number): void {
    const tractorPlayers = Object.values(this.state.players).filter((player) =>
      this.isPowerUpActive(player, "tractor"),
    );

    for (const powerUp of Object.values(this.state.powerups)) {
      if (tractorPlayers.length > 0) {
        for (const player of tractorPlayers) {
          const { dx, dy } = shortestDelta(powerUp.x, powerUp.y, player.x, player.y);
          const distance = Math.hypot(dx, dy);
          if (distance <= 1 || distance > TRACTOR_RADIUS) {
            continue;
          }

          const strength = (1 - distance / TRACTOR_RADIUS) * 190 * dt;
          powerUp.vx += (dx / distance) * strength;
          powerUp.vy += (dy / distance) * strength;
        }
      }

      const speed = Math.hypot(powerUp.vx, powerUp.vy);
      const maxSpeed = 110;
      if (speed > maxSpeed) {
        const scale = maxSpeed / speed;
        powerUp.vx *= scale;
        powerUp.vy *= scale;
      }

      powerUp.x = wrap(powerUp.x + powerUp.vx * dt, WORLD_WIDTH);
      powerUp.y = wrap(powerUp.y + powerUp.vy * dt, WORLD_HEIGHT);
    }
  }

  private removeExpiredPowerUps(): void {
    for (const powerUp of Object.values(this.state.powerups)) {
      if (this.state.tick >= powerUp.expiresAtTick) {
        delete this.state.powerups[powerUp.id];
      }
    }
  }

  private resolvePowerUpCollisions(): void {
    for (const player of Object.values(this.state.players)) {
      if (!player.alive) {
        continue;
      }

      const powerUp = Object.values(this.state.powerups).find((candidate) =>
        collides(player.x, player.y, SHIP_RADIUS, candidate.x, candidate.y, candidate.radius),
      );

      if (powerUp) {
        this.collectPowerUp(player, powerUp);
      }
    }
  }

  private maybeSpawnPowerUp(x: number, y: number, vx: number, vy: number): void {
    if (Object.keys(this.state.powerups).length >= POWERUP_MAX_ACTIVE) {
      return;
    }

    if (Math.random() >= POWERUP_DROP_CHANCE) {
      return;
    }

    const id = this.nextId("powerup");
    const type = POWERUP_TYPES[Math.floor(Math.random() * POWERUP_TYPES.length)] as PowerUpType;
    const angle = Math.random() * Math.PI * 2;
    const speed = 18 + Math.random() * 20;

    const powerUp: PowerUpState = {
      id,
      type,
      x: wrap(x, WORLD_WIDTH),
      y: wrap(y, WORLD_HEIGHT),
      vx: clampMagnitude(vx * 0.35, 80) + Math.cos(angle) * speed,
      vy: clampMagnitude(vy * 0.35, 80) + Math.sin(angle) * speed,
      radius: POWERUP_RADIUS,
      expiresAtTick: this.state.tick + POWERUP_LIFETIME_TICKS,
    };

    this.state.powerups[id] = powerUp;
    this.addEffect("powerup", powerUp.x, powerUp.y, POWERUP_RADIUS + 8, undefined, undefined, type);
  }

  private collectPowerUp(player: PlayerState, powerUp: PowerUpState): void {
    delete this.state.powerups[powerUp.id];

    player.activePowerUp = powerUp.type;
    player.powerUpUntilTick = this.state.tick + POWERUP_DURATION_TICKS;

    if (powerUp.type === "bomb") {
      player.nextBombAtTick = this.state.tick + Math.max(1, Math.floor(BOMB_INTERVAL_TICKS / 2));
    }

    this.addEffect("pickup", powerUp.x, powerUp.y, POWERUP_RADIUS + 12, undefined, player.id, powerUp.type);
  }

  private updatePowerUpStatus(): void {
    for (const player of Object.values(this.state.players)) {
      if (!player.alive) {
        continue;
      }

      if (player.activePowerUp && (player.powerUpUntilTick ?? 0) <= this.state.tick) {
        this.clearPowerUp(player);
        continue;
      }

      if (player.activePowerUp === "bomb" && (player.nextBombAtTick ?? 0) <= this.state.tick) {
        this.explodeBomb(player);
      }
    }
  }

  private explodeBomb(player: PlayerState): void {
    this.addEffect("bomb", player.x, player.y, BOMB_RADIUS, undefined, player.id, "bomb");
    player.nextBombAtTick = this.state.tick + BOMB_INTERVAL_TICKS;

    for (const asteroid of Object.values(this.state.asteroids)) {
      const { dx, dy } = shortestDelta(player.x, player.y, asteroid.x, asteroid.y);
      const distance = Math.hypot(dx, dy);
      if (distance <= BOMB_RADIUS + asteroid.radius) {
        this.hitAsteroid(asteroid, player.id, 1, false);
      }
    }
  }

  private isPowerUpActive(player: PlayerState, type: PowerUpType): boolean {
    return player.alive && player.activePowerUp === type && (player.powerUpUntilTick ?? 0) > this.state.tick;
  }

  private clearPowerUp(player: PlayerState): void {
    player.activePowerUp = undefined;
    player.powerUpUntilTick = 0;
    player.nextBombAtTick = 0;
  }

  private consumeShield(player: PlayerState): boolean {
    if (!this.isPowerUpActive(player, "shield")) {
      return false;
    }

    this.clearPowerUp(player);
    player.invulnerableUntilTick = this.state.tick + Math.floor(INVULNERABLE_TICKS / 2);
    this.addEffect("shield", player.x, player.y, SHIP_RADIUS + 16, undefined, player.id, "shield");
    return true;
  }

  private addEffect(
    kind: EffectKind,
    x: number,
    y: number,
    radius: number,
    size?: number,
    ownerId?: string,
    powerUpType?: PowerUpType,
  ): void {
    this.state.effects.push({
      id: this.state.nextEffectId++,
      tick: this.state.tick,
      kind,
      x: wrap(x, WORLD_WIDTH),
      y: wrap(y, WORLD_HEIGHT),
      radius,
      size,
      ownerId,
      powerUpType,
    });

    if (this.state.effects.length > EFFECT_MAX) {
      this.state.effects = this.state.effects.slice(-EFFECT_MAX);
    }
  }

  private cleanupEffects(): void {
    const cutoff = this.state.tick - EFFECT_LIFETIME_TICKS;
    if (this.state.effects.length > 0) {
      this.state.effects = this.state.effects.filter((effect) => effect.tick >= cutoff);
    }

    if (this.state.effects.length > EFFECT_MAX) {
      this.state.effects = this.state.effects.slice(-EFFECT_MAX);
    }
  }

  private addScore(ownerId: string, amount: number): void {
    const player = this.state.players[ownerId];
    if (player) {
      player.score += amount;
    }
  }

  private destroyPlayer(player: PlayerState, killer?: PlayerState): void {
    if (!player.alive) {
      return;
    }

    player.alive = false;
    player.vx = 0;
    player.vy = 0;
    player.lives -= 1;

    if (player.lives > 0) {
      player.respawnAtTick = this.state.tick + RESPAWN_TICKS;
    } else {
      player.respawnAtTick = 0;
    }

    if (killer && killer.id !== player.id) {
      killer.score += PLAYER_KILL_SCORE;
    }

    this.addEffect("explosion", player.x, player.y, SHIP_RADIUS + 18, undefined, player.id);
    this.clearPowerUp(player);
    this.inputs.delete(player.id);
  }

  private respawnPlayer(player: PlayerState): void {
    player.alive = true;
    player.x = WORLD_WIDTH / 2;
    player.y = WORLD_HEIGHT / 2;
    player.vx = 0;
    player.vy = 0;
    player.angle = -Math.PI / 2;
    player.invulnerableUntilTick = this.state.tick + INVULNERABLE_TICKS;
    player.respawnAtTick = 0;
    this.clearPowerUp(player);
    this.inputs.set(player.id, { thrust: 0, turn: 0, fire: false });
    this.lastFireAt.delete(player.id);
  }

  private restartPlayer(sessionId: string, resetScore: boolean): void {
    const player = this.state.players[sessionId];
    if (!player || (player.alive && player.lives > 0)) {
      return;
    }

    player.lives = STARTING_LIVES;
    if (resetScore) {
      player.score = 0;
    }
    this.respawnPlayer(player);
  }

  private applyInput(client: Client, message: InputMessage): void {
    if (!this.state.players[client.sessionId]) {
      return;
    }

    this.inputs.set(client.sessionId, {
      thrust: clamp(message?.thrust ?? 0, -1, 1),
      turn: clamp(message?.turn ?? 0, -1, 1),
      fire: Boolean(message?.fire),
    });
  }

  private updateWaves(): void {
    if (this.state.nextWaveAtTick === 0 && Object.keys(this.state.asteroids).length === 0) {
      const clearedWave = this.state.wave;
      this.state.nextWaveAtTick = this.state.tick + WAVE_CLEAR_DELAY_TICKS;
      this.addWaveBonusScore();
      this.spawnWaveRewards(clearedWave);
    }

    if (this.state.nextWaveAtTick > 0 && this.state.tick >= this.state.nextWaveAtTick) {
      this.state.wave += 1;
      this.state.nextWaveAtTick = 0;
      this.spawnAsteroidsForWave(this.state, this.state.wave);

      this.addEffect(
        "waveStart",
        WORLD_WIDTH / 2,
        WORLD_HEIGHT / 2,
        Math.max(WORLD_WIDTH, WORLD_HEIGHT) / 2,
        this.state.wave,
      );
    }
  }

  private addWaveBonusScore(): void {
    for (const player of Object.values(this.state.players)) {
      this.addScore(player.id, WAVE_BONUS_SCORE);
    }
  }

  private spawnWaveRewards(clearedWave: number): void {
    if (clearedWave <= 0 || clearedWave % WAVE_REWARD_EVERY_WAVES !== 0) {
      return;
    }

    for (let i = 0; i < WAVE_REWARD_POWERUPS; i += 1) {
      this.spawnWaveRewardPowerUp();
    }
  }

  private spawnWaveRewardPowerUp(): void {
    if (Object.keys(this.state.powerups).length >= POWERUP_MAX_ACTIVE) {
      return;
    }

    const id = this.nextId("powerup");
    const type = POWERUP_TYPES[Math.floor(Math.random() * POWERUP_TYPES.length)] as PowerUpType;
    const angle = Math.random() * Math.PI * 2;
    const distance = 120 + Math.random() * 180;

    const powerUp: PowerUpState = {
      id,
      type,
      x: wrap(WORLD_WIDTH / 2 + Math.cos(angle) * distance, WORLD_WIDTH),
      y: wrap(WORLD_HEIGHT / 2 + Math.sin(angle) * distance, WORLD_HEIGHT),
      vx: Math.cos(angle) * 16,
      vy: Math.sin(angle) * 16,
      radius: POWERUP_RADIUS,
      expiresAtTick: this.state.tick + POWERUP_LIFETIME_TICKS,
    };

    this.state.powerups[id] = powerUp;
    this.addEffect("powerup", powerUp.x, powerUp.y, POWERUP_RADIUS + 8, undefined, undefined, type);
  }

  private spawnAsteroidsForWave(state: GameState, wave: number): void {
    const asteroidCount = Math.min(
      WAVE_MAX_ASTEROIDS,
      INITIAL_ASTEROIDS + Math.max(0, wave - STARTING_WAVE) * WAVE_ASTEROID_INCREMENT,
    );
    const speedScale = this.waveSpeedScale(wave);
    const extraHp = this.waveAsteroidExtraHp(wave);
    const bossWave = wave % WAVE_BOSS_EVERY_WAVES === 0;
    const normalCount = bossWave ? Math.max(2, asteroidCount - 1) : asteroidCount;

    for (let i = 0; i < normalCount; i += 1) {
      this.spawnAsteroidWithDistance(state, 3, extraHp > 0 ? 1 + extraHp : undefined, speedScale);
    }

    if (bossWave) {
      this.spawnAsteroidWithDistance(state, 4, WAVE_BOSS_HEALTH, speedScale, "boss");
    }
  }

  private spawnAsteroidWithDistance(
    state: GameState,
    size: number,
    hp?: number,
    speedScale?: number,
    kind?: AsteroidKind,
  ): void {
    const radius = ASTEROID_RADIUS[size] ?? 34;
    const baseSpeed = ASTEROID_SPEED[size] ?? 42;

    for (let attempt = 0; attempt < 160; attempt += 1) {
      const x = radius + Math.random() * (WORLD_WIDTH - radius * 2);
      const y = radius + Math.random() * (WORLD_HEIGHT - radius * 2);

      if (Math.hypot(x - WORLD_WIDTH / 2, y - WORLD_HEIGHT / 2) < 210 + radius) {
        continue;
      }

      const overlapping = Object.values(state.asteroids).some((asteroid) =>
        Math.hypot(x - asteroid.x, y - asteroid.y) < radius + asteroid.radius + 20,
      );

      if (overlapping) {
        continue;
      }

      const angle = Math.random() * Math.PI * 2;
      const speed = (baseSpeed + Math.random() * 25) * (speedScale ?? 1);

      this.addAsteroidToState(
        state,
        size,
        x,
        y,
        Math.cos(angle) * speed,
        Math.sin(angle) * speed,
        radius,
        { kind, hp, speedScale },
      );
      return;
    }

    const fallbackAngle = Math.random() * Math.PI * 2;
    const fallbackDistance = 240 + Math.random() * 180;
    const fallbackSpeed = (baseSpeed + Math.random() * 25) * (speedScale ?? 1);

    this.addAsteroidToState(
      state,
      size,
      wrap(WORLD_WIDTH / 2 + Math.cos(fallbackAngle) * fallbackDistance, WORLD_WIDTH),
      wrap(WORLD_HEIGHT / 2 + Math.sin(fallbackAngle) * fallbackDistance, WORLD_HEIGHT),
      Math.cos(fallbackAngle) * fallbackSpeed,
      Math.sin(fallbackAngle) * fallbackSpeed,
      radius,
      { kind, hp, speedScale },
    );
  }

  private waveSpeedScale(wave: number): number {
    return Math.min(
      WAVE_MAX_SPEED_SCALE,
      1 + Math.max(0, wave - STARTING_WAVE) * WAVE_SPEED_SCALE_STEP,
    );
  }

  private waveAsteroidExtraHp(wave: number): number {
    if (wave <= 1) {
      return 0;
    }

    return Math.min(WAVE_MAX_EXTRA_HP, Math.floor((wave - 1) / WAVE_HP_INTERVAL));
  }

  private hitAsteroid(asteroid: AsteroidState, ownerId?: string, damage = 1, split = true): boolean {
    if (!this.state.asteroids[asteroid.id]) {
      return false;
    }

    const hp = asteroid.hp;
    if (hp !== undefined && hp > damage) {
      asteroid.hp = hp - damage;
      this.addEffect("dust", asteroid.x, asteroid.y, asteroid.radius * 0.7, asteroid.size, ownerId);
      return false;
    }

    if (ownerId) {
      this.addScore(ownerId, this.asteroidScore(asteroid));
    }

    this.destroyAsteroid(asteroid, ownerId, split);
    return true;
  }

  private asteroidScore(asteroid: AsteroidState): number {
    if (asteroid.kind === "boss") {
      return WAVE_BOSS_SCORE;
    }

    return ASTEROID_SCORE[asteroid.size] ?? 10;
  }

  private addAsteroidToState(
    state: GameState,
    size: number,
    x: number,
    y: number,
    vx: number,
    vy: number,
    radius: number,
    options: { kind?: AsteroidKind; hp?: number; speedScale?: number } = {},
  ): AsteroidState {
    const id = this.nextId("asteroid");
    const asteroid: AsteroidState = { id, x, y, vx, vy, radius, size };

    if (options.kind) {
      asteroid.kind = options.kind;
    }
    if (options.hp !== undefined) {
      asteroid.hp = options.hp;
    }
    if (options.speedScale !== undefined) {
      asteroid.speedScale = options.speedScale;
    }

    state.asteroids[id] = asteroid;
    return asteroid;
  }

  private nextId(prefix: string): string {
    return `${prefix}-${++this.entityCounter}`;
  }
}

export class SoloAsteroidGardenRoom extends AsteroidGardenRoom {
  override maxClients = 1;
}

export class FriendsAsteroidGardenRoom extends AsteroidGardenRoom {
  override async onCreate(): Promise<void> {
    await this.setPrivate(true);
    await super.onCreate();
  }
}

function sanitizeName(name: string | undefined): string {
  return (name ?? "").trim().replace(/\s+/g, " ").slice(0, 18);
}

function sanitizeShipColor(color: string | undefined): ShipColor {
  return SHIP_COLORS.includes(color as ShipColor) ? (color as ShipColor) : DEFAULT_SHIP_COLOR;
}

function wrap(value: number, size: number): number {
  return ((value % size) + size) % size;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function normalizeAngle(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

function collides(x1: number, y1: number, r1: number, x2: number, y2: number, r2: number): boolean {
  const { dx, dy } = shortestDelta(x2, y2, x1, y1);
  return dx * dx + dy * dy <= (r1 + r2) * (r1 + r2);
}

function shortestDelta(fromX: number, fromY: number, toX: number, toY: number): { dx: number; dy: number } {
  let dx = toX - fromX;
  let dy = toY - fromY;

  if (dx > WORLD_WIDTH / 2) {
    dx -= WORLD_WIDTH;
  } else if (dx < -WORLD_WIDTH / 2) {
    dx += WORLD_WIDTH;
  }

  if (dy > WORLD_HEIGHT / 2) {
    dy -= WORLD_HEIGHT;
  } else if (dy < -WORLD_HEIGHT / 2) {
    dy += WORLD_HEIGHT;
  }

  return { dx, dy };
}

function clampMagnitude(value: number, max: number): number {
  return Math.max(-max, Math.min(max, value));
}
