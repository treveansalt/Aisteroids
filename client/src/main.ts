import { Client, registerSerializer } from "colyseus.js";
import {
  BOMB_RADIUS,
  EFFECT_LIFETIME_TICKS,
  FRIENDS_ROOM_NAME,
  POWERUP_RADIUS,
  ROOM_NAME,
  SERIALIZER_ID,
  SHIP_RADIUS,
  SIMULATION_RATE_MS,
  STARTING_LIVES,
  STARTING_WAVE,
  TRACTOR_RADIUS,
  WAVE_BOSS_EVERY_WAVES,
  WAVE_BOSS_HEALTH,
  WORLD_HEIGHT,
  WORLD_WIDTH,
} from "@shared/constants";
import {
  type AsteroidState,
  type BulletState,
  type EffectKind,
  type EffectState,
  type GameState,
  type InputMessage,
  type PlayerState,
  type PowerUpState,
  type PowerUpType,
  createEmptyState,
} from "@shared/types";
import { AsteroidGardenClientSerializer } from "./serializer";
import { SoundBank } from "./sound";

type RoomType = Awaited<ReturnType<Client["joinOrCreate"]>>;
type Phase = "menu" | "playing" | "paused" | "left";

interface PointerControl {
  thrust: number;
  turn: number;
  fire: boolean;
}

interface PointerTarget {
  x: number;
  y: number;
  startedAt: number;
}

const POWERUP_COLORS: Record<PowerUpType, string> = {
  triple: "#ffd76a",
  laser: "#ff6f61",
  bomb: "#ff9f1c",
  tractor: "#6ae3ff",
  shield: "#9df5c0",
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function wrappedDelta(value: number, period: number): number {
  let delta = value % period;
  if (delta > period / 2) {
    delta -= period;
  } else if (delta < -period / 2) {
    delta += period;
  }
  return delta;
}

const SERVER_URL = import.meta.env.VITE_SERVER_URL ?? "ws://localhost:2567";

registerSerializer(SERIALIZER_ID, AsteroidGardenClientSerializer);

function required<T extends HTMLElement | HTMLCanvasElement>(selector: string): T {
  const el = document.querySelector<T>(selector);
  if (!el) {
    throw new Error(`missing element: ${selector}`);
  }
  return el;
}

const canvas = required<HTMLCanvasElement>("#game");
const context = canvas.getContext("2d")!;
const status = required<HTMLElement>("#status");
const hud = required<HTMLElement>("#hud");
const hudScore = required<HTMLElement>("#hud-score");
const hudLives = required<HTMLElement>("#hud-lives");
const hudWave = required<HTMLElement>("#hud-wave");
const hudBoss = required<HTMLElement>("#hud-boss");
const hudPowerUp = required<HTMLElement>("#hud-powerup");
const hudAsteroids = required<HTMLElement>("#hud-asteroids");
const hudState = required<HTMLElement>("#hud-state");
const menu = required<HTMLElement>("#menu");
const pauseScreen = required<HTMLElement>("#pause");
const gameover = required<HTMLElement>("#gameover");
const playForm = required<HTMLFormElement>("#play-form");
const nameInput = required<HTMLInputElement>("#name-input");
const roomInput = required<HTMLInputElement>("#room-input");
const menuError = required<HTMLElement>("#menu-error");
const invitePanel = required<HTMLElement>("#invite-panel");
const inviteLink = required<HTMLInputElement>("#invite-link");
const copyInvite = required<HTMLButtonElement>("#copy-invite");
const inviteMessage = required<HTMLElement>("#invite-message");
const restartButton = required<HTMLButtonElement>("#restart-button");
const finalScore = required<HTMLElement>("#final-score");

if (!context) {
  throw new Error("canvas 2d context is unavailable");
}

const stars = createStars();
const held = new Set<string>();
const pointers = new Map<number, PointerTarget>();
const audio = new SoundBank();
let lastEffectId = 0;

let room: RoomType | undefined;
let sessionId = "";
let state: GameState = createEmptyState();
let phase: Phase = "menu";
let input: InputMessage = { thrust: 0, turn: 0, fire: false };
let lastInputAt = 0;
let renderRequested = false;

nameInput.value = defaultName();
const invitedRoom = new URLSearchParams(location.search).get("room");
if (invitedRoom) roomInput.value = invitedRoom;
playForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const button = (event as SubmitEvent).submitter as HTMLButtonElement | null;
  void play(nameInput.value, button?.value ?? (roomInput.value ? "join" : "quick"));
});
copyInvite.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(inviteLink.value);
    inviteMessage.textContent = "Invite link copied.";
  } catch {
    inviteLink.focus();
    inviteLink.select();
    inviteMessage.textContent = "Select and copy the link above.";
  }
});
restartButton.addEventListener("click", requestRestart);
window.addEventListener("keydown", onKeyDown);
window.addEventListener("keyup", onKeyUp);
canvas.addEventListener("pointerdown", onPointerDown);
canvas.addEventListener("pointermove", onPointerMove);
window.addEventListener("pointerup", onPointerUp);
window.addEventListener("pointercancel", onPointerUp);

async function play(name: string, mode: string): Promise<void> {
  if (room) {
    return;
  }

  const joinName = normalizeName(name);
  let roomId = roomInput.value.trim();
  if (mode === "join") {
    try {
      if (roomId.startsWith("https://") || roomId.startsWith("http://")) {
        roomId = new URL(roomId).searchParams.get("room") ?? "";
      }
    } catch { roomId = ""; }
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(roomId)) {
      menuError.textContent = "Enter a valid invite link or room code.";
      roomInput.focus();
      return;
    }
  }
  menuError.textContent = "";
  invitePanel.hidden = true;
  inviteMessage.textContent = "";
  audio.unlock();
  showPhase("playing", "connecting...");
  gameover.hidden = true;

  try {
    const client = new Client(SERVER_URL);
    room = mode === "create"
      ? await client.create(FRIENDS_ROOM_NAME, { name: joinName })
      : mode === "join"
        ? await client.joinById(roomId, { name: joinName })
        : await client.joinOrCreate(ROOM_NAME, { name: joinName });
    sessionId = room.sessionId;
    state = room.state as unknown as GameState;
    lastEffectId = state.nextEffectId;
    resetLocalControls();

    room.onStateChange((nextState) => {
      state = nextState as unknown as GameState;
    });

    room.onLeave(() => {
      room = undefined;
      sessionId = "";
      invitePanel.hidden = true;
      showPhase("menu", "left room");
    });

    if (mode === "create" || mode === "join") {
      const link = new URL(location.origin + location.pathname);
      link.searchParams.set("room", room.roomId);
      inviteLink.value = link.toString();
      invitePanel.hidden = false;
    }

    showPhase("playing", `joined as ${sessionId.slice(0, 6)}`);
    requestRender();
  } catch (error) {
    room = undefined;
    const message = `Could not join: ${error instanceof Error ? error.message : String(error)}`;
    menuError.textContent = message;
    showPhase("menu", message);
  }
}

function showPhase(next: Phase, message?: string): void {
  phase = next;
  menu.hidden = next !== "menu";
  pauseScreen.hidden = next !== "paused";
  hud.hidden = !(next === "playing" || next === "paused");
  if (next !== "playing") {
    resetLocalControls();
  }
  if (message) {
    setStatus(message);
  }
}

function setStatus(text: string): void {
  status.textContent = text;
}

function requestRestart(): void {
  if (!room) {
    return;
  }
  room.send("restart", { resetScore: true });
  gameover.hidden = true;
  setStatus("restart requested");
}

function togglePause(): void {
  if (!room || phase === "menu" || phase === "left") {
    return;
  }

  if (phase === "paused") {
    showPhase("playing", `joined as ${sessionId.slice(0, 6)}`);
    return;
  }

  showPhase("paused", "paused");
  room.send("input", { thrust: 0, turn: 0, fire: false });
}

function localPlayer(): PlayerState | undefined {
  if (!sessionId) {
    return undefined;
  }
  return Object.values(state.players).find((player) => player.id === sessionId);
}

function onKeyDown(event: KeyboardEvent): void {
  if (event.target instanceof HTMLInputElement && event.target.id === "name-input") {
    if (event.key === "Escape") {
      event.target.value = defaultName();
      event.target.blur();
    }
    return;
  }

  const key = event.key.toLowerCase();

  if (key === "escape" || key === "p") {
    event.preventDefault();
    togglePause();
    return;
  }

  if (key === "r") {
    event.preventDefault();
    requestRestart();
    return;
  }

  if (phase === "menu") {
    if (key === "enter") {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLButtonElement) return;
      event.preventDefault();
      void play(nameInput.value, roomInput.value ? "join" : "quick");
    }
    return;
  }

  if (isControlKey(key)) {
    event.preventDefault();
  }

  audio.unlock();
  held.add(key);
  updateInput(true);
}

function onKeyUp(event: KeyboardEvent): void {
  const key = event.key.toLowerCase();
  held.delete(key);

  if (phase === "playing") {
    updateInput(true);
  }
}

function resetLocalControls(): void {
  pointers.clear();
  input = { thrust: 0, turn: 0, fire: false };
}

function onPointerDown(event: PointerEvent): void {
  if (phase !== "playing") {
    return;
  }

  audio.unlock();
  pointers.set(event.pointerId, pointerToWorld(event));
  updateInput(true);
}

function onPointerMove(event: PointerEvent): void {
  if (!pointers.has(event.pointerId)) {
    return;
  }
  pointers.set(event.pointerId, pointerToWorld(event));
}

function onPointerUp(event: PointerEvent): void {
  pointers.delete(event.pointerId);
  if (phase === "playing") {
    updateInput(true);
  }
}

function pointerToWorld(event: PointerEvent): PointerTarget {
  const rect = canvas.getBoundingClientRect();
  const x = clamp(((event.clientX - rect.left) * WORLD_WIDTH) / rect.width, 0, WORLD_WIDTH);
  const y = clamp(((event.clientY - rect.top) * WORLD_HEIGHT) / rect.height, 0, WORLD_HEIGHT);
  const previous = pointers.get(event.pointerId);
  return { x, y, startedAt: previous?.startedAt ?? Date.now() };
}

function getPointerControl(player: PlayerState): PointerControl {
  if (!player.alive || pointers.size === 0) {
    return { thrust: 0, turn: 0, fire: false };
  }

  const nearest = [...pointers.values()].sort((a, b) => {
    const ax = wrappedDelta(a.x - player.x, WORLD_WIDTH);
    const ay = wrappedDelta(a.y - player.y, WORLD_HEIGHT);
    const bx = wrappedDelta(b.x - player.x, WORLD_WIDTH);
    const by = wrappedDelta(b.y - player.y, WORLD_HEIGHT);
    return Math.hypot(ax, ay) - Math.hypot(bx, by);
  })[0];

  const dx = wrappedDelta(nearest.x - player.x, WORLD_WIDTH);
  const dy = wrappedDelta(nearest.y - player.y, WORLD_HEIGHT);
  const distance = Math.hypot(dx, dy);
  const fire = pointers.size >= 2 || Date.now() - nearest.startedAt >= 350;

  if (distance < 28) {
    return { thrust: 0, turn: 0, fire };
  }

  const desiredAngle = Math.atan2(dy, dx);
  const angleDelta = wrappedDelta(desiredAngle - player.angle, Math.PI * 2);

  return {
    thrust: clamp(distance / 80, 0, 1),
    turn: clamp(angleDelta / 0.8, -1, 1),
    fire,
  };
}

function isControlKey(key: string): boolean {
  return (
    key === "w" ||
    key === "a" ||
    key === "s" ||
    key === "d" ||
    key === " " ||
    key === "spacebar" ||
    key.startsWith("arrow")
  );
}

function updateInput(force = false): void {
  if (!room || phase !== "playing") {
    return;
  }

  const now = Date.now();
  if (!force && now - lastInputAt < SIMULATION_RATE_MS) {
    return;
  }

  const player = localPlayer();

  if (!player || !player.alive) {
    input = { thrust: 0, turn: 0, fire: false };
  } else {
    const keyboardThrust =
      (held.has("w") || held.has("arrowup") ? 1 : 0) +
      (held.has("s") || held.has("arrowdown") ? -1 : 0);
    const keyboardTurn =
      (held.has("d") || held.has("arrowright") ? 1 : 0) +
      (held.has("a") || held.has("arrowleft") ? -1 : 0);
    const pointer = getPointerControl(player);
    const usePointer = keyboardThrust === 0 && keyboardTurn === 0;

    input = {
      thrust: usePointer ? pointer.thrust : keyboardThrust,
      turn: usePointer ? pointer.turn : keyboardTurn,
      fire: held.has(" ") || held.has("spacebar") || pointer.fire,
    };
  }

  lastInputAt = now;
  room.send("input", input);
}

function requestRender(): void {
  if (renderRequested) {
    return;
  }
  renderRequested = true;
  requestAnimationFrame(frame);
}

function frame(): void {
  renderRequested = false;
  processEffects();
  render();
  updateHud();
  updateInput();

  if (room && (phase === "playing" || phase === "paused")) {
    requestRender();
  }
}

function processEffects(): void {
  for (const effect of Object.values(state.effects)) {
    if (effect.id > lastEffectId) {
      lastEffectId = effect.id;
      audio.playEffect(effect);
    }
  }

  if (state.nextEffectId - 1 > lastEffectId) {
    lastEffectId = state.nextEffectId - 1;
  }
}

function updateHud(): void {
  const player = localPlayer();
  const pilots = Object.keys(state.players).length;
  const asteroids = Object.keys(state.asteroids).length;
  const waveNumber = state.nextWaveAtTick > 0 ? state.wave + 1 : state.wave || STARTING_WAVE;
  const bossAsteroids = Object.values(state.asteroids).filter((asteroid) => asteroid.kind === "boss");

  hudScore.textContent = player ? String(player.score) : "0";
  hudLives.textContent = player ? String(player.lives) : String(STARTING_LIVES);
  hudWave.textContent = String(waveNumber);
  if (bossAsteroids.length > 0) {
    hudBoss.textContent = `${Math.max(...bossAsteroids.map((asteroid) => asteroid.hp ?? WAVE_BOSS_HEALTH))} HP`;
  } else {
    hudBoss.textContent =
      state.nextWaveAtTick > 0 && waveNumber % WAVE_BOSS_EVERY_WAVES === 0 ? "Incoming" : "Clear";
  }
  hudAsteroids.textContent = String(asteroids);
  hudPowerUp.textContent = powerUpLabel(player);

  if (!player) {
    hudState.textContent = "No pilot";
  } else if (player.alive) {
    hudState.textContent = `${pilots} pilot${pilots === 1 ? "" : "s"} online`;
  } else if (player.lives > 0) {
    const seconds = Math.max(
      0,
      Math.ceil(((player.respawnAtTick - state.tick) * SIMULATION_RATE_MS) / 1000),
    );
    hudState.textContent = `Respawning in ${seconds}s`;
  } else {
    hudState.textContent = "Out of lives";
  }

  const gameOver = !!player && !player.alive && player.lives <= 0;
  gameover.hidden = !gameOver;

  if (gameOver && player) {
    finalScore.textContent = `Final score: ${player.score}`;
  }
}

function powerUpLabel(player?: PlayerState): string {
  if (!player || !player.alive || !player.activePowerUp || !player.powerUpUntilTick) {
    return "None";
  }

  if (player.powerUpUntilTick <= state.tick) {
    return "None";
  }

  const seconds = Math.max(
    0,
    Math.ceil(((player.powerUpUntilTick - state.tick) * SIMULATION_RATE_MS) / 1000),
  );
  const name = player.activePowerUp.charAt(0).toUpperCase() + player.activePowerUp.slice(1);
  return `${name} ${seconds}s`;
}

function render(): void {
  const w = canvas.width;
  const h = canvas.height;

  context.fillStyle = "#050814";
  context.fillRect(0, 0, w, h);
  drawStars();
  drawGrid(w, h);

  for (const asteroid of Object.values(state.asteroids)) {
    drawWrapped(asteroid.radius + 24, (dx, dy) => drawAsteroid(asteroid, dx, dy));
  }

  for (const powerup of Object.values(state.powerups)) {
    drawWrapped(POWERUP_RADIUS + 22, (dx, dy) => drawPowerUp(powerup, dx, dy));
  }

  for (const effect of Object.values(state.effects)) {
    const effectRadius = effect.radius + (effect.size ?? 0) + 32;
    drawWrapped(effectRadius, (dx, dy) => drawEffect(effect, dx, dy));
  }

  for (const bullet of Object.values(state.bullets)) {
    drawWrapped(18, (dx, dy) => drawBullet(bullet, dx, dy));
  }

  for (const player of Object.values(state.players)) {
    if (!player.alive) {
      continue;
    }
    drawWrapped(SHIP_RADIUS + 44, (dx, dy) => drawPowerUpAura(player, dx, dy));
  }

  for (const player of Object.values(state.players)) {
    if (player.alive) {
      drawWrapped(SHIP_RADIUS + 44, (dx, dy) => drawShip(player, dx, dy));
    }
  }

  drawPointerTargets();
}

function drawPowerUp(powerup: PowerUpState, dx: number, dy: number): void {
  const color = POWERUP_COLORS[powerup.type];
  const x = powerup.x + dx;
  const y = powerup.y + dy;
  const pulse = 1 + Math.sin(state.tick * 0.14 + hash32(powerup.id) * 0.0001) * 0.12;

  context.fillStyle = "rgba(10, 16, 32, 0.72)";
  context.beginPath();
  context.arc(x, y, POWERUP_RADIUS * pulse, 0, Math.PI * 2);
  context.fill();
  context.strokeStyle = color;
  context.lineWidth = 1.8;
  context.stroke();

  context.fillStyle = color;
  context.font = "11px system-ui, sans-serif";
  context.textAlign = "center";
  context.fillText(powerUpSymbol(powerup.type), x, y + 4);
}

function powerUpSymbol(type: PowerUpType): string {
  if (type === "triple") {
    return "3x";
  }
  if (type === "laser") {
    return "/";
  }
  if (type === "bomb") {
    return "*";
  }
  if (type === "tractor") {
    return "T";
  }
  return "S";
}

function drawPowerUpAura(player: PlayerState, dx: number, dy: number): void {
  if (!player.activePowerUp || !player.powerUpUntilTick || player.powerUpUntilTick <= state.tick) {
    return;
  }

  const x = player.x + dx;
  const y = player.y + dy;
  const color = POWERUP_COLORS[player.activePowerUp];
  context.save();
  context.strokeStyle = color;
  context.lineWidth = 1.5;
  context.globalAlpha = 0.14 + ((state.tick % 30) / 30) * 0.08;
  context.beginPath();

  if (player.activePowerUp === "shield") {
    context.arc(x, y, SHIP_RADIUS + 15, 0, Math.PI * 2);
  } else if (player.activePowerUp === "tractor") {
    context.setLineDash([6, 10]);
    context.arc(x, y, TRACTOR_RADIUS, 0, Math.PI * 2);
  } else if (player.activePowerUp === "bomb") {
    context.setLineDash([3, 12]);
    context.arc(x, y, BOMB_RADIUS, 0, Math.PI * 2);
  } else {
    context.restore();
    return;
  }

  context.stroke();
  context.restore();
}

function drawEffect(effect: EffectState, dx: number, dy: number): void {
  const age = Math.max(0, state.tick - effect.tick);
  const progress = age / EFFECT_LIFETIME_TICKS;
  if (progress >= 1) {
    return;
  }

  const x = effect.x + dx;
  const y = effect.y + dy;

  if (effect.kind === "waveStart") {
    drawWaveStart(effect, x, y, progress);
    return;
  }

  const color = effectColor(effect.kind);
  const radius = effect.radius + progress * (effect.size ?? 0);
  const alpha = Math.max(0, 1 - progress);
  context.save();
  context.globalAlpha = alpha;
  context.strokeStyle = color;
  context.lineWidth = effect.kind === "dust" ? 1.1 : 1.8;
  context.beginPath();
  context.arc(x, y, radius, 0, Math.PI * 2);
  context.stroke();

  if (effect.kind === "explosion" || effect.kind === "split") {
    context.globalAlpha = alpha * 0.25;
    context.fillStyle = color;
    context.beginPath();
    context.arc(x, y, radius * 0.55, 0, Math.PI * 2);
    context.fill();
  }

  if (effect.kind === "powerup" || effect.kind === "pickup") {
    context.globalAlpha = alpha;
    context.strokeStyle = color;
    context.lineWidth = 1.2;
    context.beginPath();
    context.moveTo(x - 5, y);
    context.lineTo(x + 5, y);
    context.moveTo(x, y - 5);
    context.lineTo(x, y + 5);
    context.stroke();
  }

  context.restore();
}

function drawWaveStart(effect: EffectState, x: number, y: number, progress: number): void {
  const wave = Math.max(STARTING_WAVE, effect.size ?? STARTING_WAVE);
  const bossWave = wave % WAVE_BOSS_EVERY_WAVES === 0;
  const color = bossWave ? "#ff6f61" : "#ffd76a";
  const alpha = progress < 0.18 ? progress / 0.18 : Math.max(0, 1 - (progress - 0.18) / 0.82);
  const radius = effect.radius * (0.16 + progress * 0.84);

  context.save();
  context.globalAlpha = alpha;
  context.strokeStyle = color;
  context.lineWidth = 2.2;
  context.beginPath();
  context.arc(x, y, radius, 0, Math.PI * 2);
  context.stroke();

  context.globalAlpha = alpha * 0.55;
  context.beginPath();
  context.arc(x, y, radius * 0.72, 0, Math.PI * 2);
  context.stroke();

  context.globalAlpha = alpha;
  context.font = "700 34px monospace";
  context.textAlign = "center";
  context.textBaseline = "middle";

  const label = bossWave ? `WAVE ${wave} BOSS` : `WAVE ${wave}`;
  context.lineJoin = "round";
  context.lineWidth = 5;
  context.strokeStyle = "rgba(5, 8, 20, 0.82)";
  context.strokeText(label, x, y);
  context.fillStyle = color;
  context.fillText(label, x, y);
  context.restore();
}

function effectColor(kind: EffectKind): string {
  if (kind === "powerup" || kind === "pickup") {
    return "#69d7ff";
  }
  if (kind === "split") {
    return "#ffd76a";
  }
  if (kind === "laser") {
    return "#ff6f61";
  }
  if (kind === "bomb") {
    return "#ff9f1c";
  }
  if (kind === "shield") {
    return "#9df5c0";
  }
  return "#e6edf3";
}

function drawPointerTargets(): void {
  if (phase !== "playing") {
    return;
  }

  for (const target of pointers.values()) {
    context.strokeStyle = "rgba(105, 215, 255, 0.45)";
    context.lineWidth = 1.5;
    context.beginPath();
    context.arc(target.x, target.y, 18, 0, Math.PI * 2);
    context.stroke();
    context.beginPath();
    context.arc(target.x, target.y, 4, 0, Math.PI * 2);
    context.stroke();
  }
}

interface Star {
  x: number;
  y: number;
  r: number;
  a: number;
}

function createStars(): Star[] {
  const rng = mulberry32(1337);
  const stars: Star[] = [];

  for (let i = 0; i < 140; i += 1) {
    stars.push({
      x: rng() * WORLD_WIDTH,
      y: rng() * WORLD_HEIGHT,
      r: 0.4 + rng() * 1.3,
      a: 0.08 + rng() * 0.36,
    });
  }

  return stars;
}

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function drawStars(): void {
  for (const star of stars) {
    context.fillStyle = `rgba(255, 255, 255, ${star.a})`;
    context.beginPath();
    context.arc(star.x, star.y, star.r, 0, Math.PI * 2);
    context.fill();
  }
}

function drawGrid(w: number, h: number): void {
  context.strokeStyle = "rgba(105, 215, 255, 0.035)";
  context.lineWidth = 1;
  context.beginPath();

  for (let x = 80; x < w; x += 80) {
    context.moveTo(x, 0);
    context.lineTo(x, h);
  }

  for (let y = 80; y < h; y += 80) {
    context.moveTo(0, y);
    context.lineTo(w, y);
  }

  context.stroke();
  context.strokeRect(0.5, 0.5, w - 1, h - 1);
}

function drawWrapped(radius: number, draw: (dx: number, dy: number) => void): void {
  void radius;
  for (let ox = -WORLD_WIDTH; ox <= WORLD_WIDTH; ox += WORLD_WIDTH) {
    for (let oy = -WORLD_HEIGHT; oy <= WORLD_HEIGHT; oy += WORLD_HEIGHT) {
      draw(ox, oy);
    }
  }
}

function drawAsteroid(asteroid: AsteroidState, dx: number, dy: number): void {
  const seed = hash32(asteroid.id);
  context.beginPath();

  for (let i = 0; i < 9; i += 1) {
    const angle = (i / 9) * Math.PI * 2;
    const radius = asteroid.radius * (0.74 + pseudo(seed + i * 13, i) * 0.38);
    const x = asteroid.x + dx + Math.cos(angle) * radius;
    const y = asteroid.y + dy + Math.sin(angle) * radius;

    if (i === 0) {
      context.moveTo(x, y);
    } else {
      context.lineTo(x, y);
    }
  }

  context.closePath();
  context.fillStyle = asteroid.size >= 3 ? "#5b6584" : asteroid.size === 2 ? "#71809f" : "#8fa0c4";
  context.fill();
  context.strokeStyle = "rgba(230, 237, 243, 0.18)";
  context.lineWidth = 1.4;
  context.stroke();
}

function drawBullet(bullet: BulletState, dx: number, dy: number): void {
  const speed = Math.hypot(bullet.vx, bullet.vy) || 1;
  const tailX = bullet.x + dx - (bullet.vx / speed) * 14;
  const tailY = bullet.y + dy - (bullet.vy / speed) * 14;

  context.strokeStyle = "rgba(255, 225, 110, 0.75)";
  context.lineWidth = 3;
  context.lineCap = "round";
  context.beginPath();
  context.moveTo(tailX, tailY);
  context.lineTo(bullet.x + dx, bullet.y + dy);
  context.stroke();

  context.fillStyle = "#fff2a8";
  context.beginPath();
  context.arc(bullet.x + dx, bullet.y + dy, 2.2, 0, Math.PI * 2);
  context.fill();
}

function drawShip(player: PlayerState, dx: number, dy: number): void {
  const x = player.x + dx;
  const y = player.y + dy;
  const invulnerable = player.invulnerableUntilTick > state.tick;
  const alpha = invulnerable && Math.floor(state.tick / 3) % 2 === 0 ? 0.62 : 1;

  context.save();
  context.globalAlpha = alpha;
  context.translate(x, y);
  context.rotate(player.angle);

  const local = player.id === sessionId;
  const thrusting = local && phase === "playing" && (held.has("w") || held.has("arrowup"));

  if (thrusting) {
    context.fillStyle = state.tick % 4 === 0 ? "rgba(255, 180, 84, 0.86)" : "rgba(255, 220, 120, 0.72)";
    context.beginPath();
    context.moveTo(-9, 0);
    context.lineTo(-18, 4);
    context.lineTo(-18, -4);
    context.closePath();
    context.fill();
  }

  context.strokeStyle = local ? "#9df5c0" : "#e6edf3";
  context.fillStyle = local ? "rgba(105, 215, 255, 0.22)" : "rgba(255, 255, 255, 0.08)";
  context.lineWidth = 1.8;
  context.beginPath();
  context.moveTo(SHIP_RADIUS, 0);
  context.lineTo(-10, 9);
  context.lineTo(-7, 0);
  context.lineTo(-10, -9);
  context.closePath();
  context.fill();
  context.stroke();
  context.restore();

  if (invulnerable) {
    context.strokeStyle = "rgba(255, 255, 255, 0.24)";
    context.lineWidth = 1;
    context.beginPath();
    context.arc(x, y, SHIP_RADIUS + 8 + ((state.tick % 12) / 12) * 4, 0, Math.PI * 2);
    context.stroke();
  }

  context.fillStyle = "#e6edf3";
  context.font = "12px system-ui, sans-serif";
  context.textAlign = "center";
  context.fillText(player.name, x, y - SHIP_RADIUS - 14);
}

function hash32(value: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function pseudo(seed: number, index: number): number {
  let x = seed ^ Math.imul(index + 1, 0x9e3779b9);
  x = Math.imul(x ^ (x >>> 15), 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967295;
}

function normalizeName(name: string): string {
  const trimmed = name.trim();
  return trimmed || defaultName();
}

function defaultName(): string {
  return `pilot-${Math.floor(Math.random() * 900 + 100)}`;
}
