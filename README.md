# Asteroid Garden

Asteroid Garden is a browser-based retro-neon multiplayer asteroids game built with Colyseus, Vite, TypeScript, and a custom JSON state serializer.

Current status:

- Server-authoritative multiplayer room is implemented.
- Client renderer, HUD, input, waves, boss waves, sound, and reconnect smoke test are implemented.
- Logto/Google auth is not wired into the current game flow. Players currently use `joinOrCreate` without authentication.
- Production client hosting is separate from the current Colyseus server process. `npm run start` starts only the WebSocket game server.

## Requirements

Use Node.js `^20.19.0 || >=22.12.0`.

If using NVM:

```bash
export NVM_DIR="$HOME/.nvm"
. "$NVM_DIR/nvm.sh"
```

## Quick Start

```bash
npm install
npm run dev
```

Default local endpoints:

```text
Colyseus server: ws://localhost:2567
Vite client:     http://localhost:5173
```

## Commands

```bash
npm run dev
```

Runs the server and Vite client together with `concurrently`.

```bash
npm run dev:server
```

Runs only the Colyseus server with `tsx watch`.

```bash
npm run dev:client
```

Runs only the Vite client. Vite config uses `client/` as its root.

```bash
npm run typecheck
```

Typechecks server and client with separate TypeScript configs:

```text
tsconfig.server.json
tsconfig.client.json
```

There is no root `tsconfig.json`.

```bash
npm run build
```

Builds:

```text
server output: server/dist/server/src/index.js
client output: dist/client
```

```bash
npm run start
```

Starts the built server:

```bash
node server/dist/server/src/index.js
```

```bash
npm run smoke
```

Starts the server from source with `tsx`, joins two clients to the `asteroid-garden` room, verifies room state, serializer behavior, tick advancement, and basic player state. It does not start the Vite client.

## Environment Variables

Two variables matter in the current project:

```text
PORT
VITE_SERVER_URL
```

### Server `PORT`

The server entry reads:

```ts
const port = Number(process.env.PORT ?? DEFAULT_PORT);
```

The default is `2567`.

The current server code does not import `dotenv`, so a root `.env` file is not automatically loaded by `npm run start`. Set the port in the process environment instead:

```bash
PORT=8080 npm run start
```

For development:

```bash
PORT=2567 npm run dev:server
```

### Client `VITE_SERVER_URL`

The client uses:

```ts
const SERVER_URL = import.meta.env.VITE_SERVER_URL ?? "ws://localhost:2567";
```

`VITE_SERVER_URL` is read by Vite at dev/build time. Because `vite.config.ts` sets Vite's root to `client/`, Vite environment files should be placed in `client/`, not only in the project root, unless you add an `envDir` setting.

Example template:

```text
client/.env.example
```

Copy it:

```bash
cp client/.env.example client/.env.local
```

Then edit:

```env
VITE_SERVER_URL=ws://localhost:2567
```

A root template is also included at:

```text
.env.example
```

The root file is mainly for deployment notes and platform environment configuration. It is not automatically consumed by the current server or by Vite unless your deployment process loads it and exports the variables.

## Local Development

Run both processes:

```bash
npm run dev
```

Open:

```text
http://localhost:5173
```

The client joins the `asteroid-garden` room automatically after you submit a name.

## LAN And Multiplayer Development

To let other devices join the same room from a local network:

1. Find the IPv4 address of the machine running the server, for example:

```bash
ip -4 addr show
```

or:

```bash
ipconfig
```

Assume the address is:

```text
192.168.0.123
```

2. Create or edit `client/.env.local`:

```env
VITE_SERVER_URL=ws://192.168.0.123:2567
```

3. Start the server:

```bash
PORT=2567 npm run dev:server
```

4. Start the client so other LAN devices can reach Vite too:

```bash
npm run dev:client -- --host
```

5. Open the Vite URL shown by Vite from the other device.

If clients fail to connect, verify:

- The server is listening on `2567`.
- The client `VITE_SERVER_URL` uses the server machine's LAN IP, not `localhost`.
- Firewall rules allow inbound TCP `2567`.
- Vite is exposed with `--host` if other devices need to load the client page from your machine.

## Controls

Menu:

```text
Enter: start game
```

Playing:

```text
W or Up Arrow: thrust forward
S or Down Arrow: reverse thrust
A or Left Arrow: turn left
D or Right Arrow: turn right
Space: fire
P or Escape: pause
R: restart
```

Pointer and touch input are also supported. When no WASD/arrow input is active, the ship steers toward the pointer and fires after a hold threshold or with multiple pointers.

## Game And State Notes

Server room name:

```ts
export const ROOM_NAME = "asteroid-garden";
```

Custom serializer ID:

```ts
export const SERIALIZER_ID = "asteroid-json";
```

The client registers:

```ts
registerSerializer(SERIALIZER_ID, AsteroidGardenClientSerializer);
```

The current client serializer treats both initial state and patch messages as full JSON `GameState` payloads.

Important shared constants:

```text
DEFAULT_PORT:          2567
MAX_PLAYERS:           8
INITIAL_ASTEROIDS:     6
STARTING_LIVES:        3
PATCH_RATE_MS:         50
SIMULATION_RATE_MS:    50
WAVE_CLEAR_DELAY_TICKS: 40
WAVE_BOSS_EVERY_WAVES:  4
WAVE_BOSS_HEALTH:       9
```

Wave behavior:

- A wave is active when `nextWaveAtTick === 0`.
- When all asteroids in the active wave are cleared, the server schedules the next wave after `WAVE_CLEAR_DELAY_TICKS`.
- Wave completion grants a score bonus.
- Power-up rewards spawn every `WAVE_REWARD_EVERY_WAVES` cleared waves.
- Every 4th wave spawns a boss asteroid:
  - size `4`
  - health `9`
  - kind `boss`
  - score `500`

## Build And Static Client Hosting

Build both server and client:

```bash
npm run build
```

Start the game server:

```bash
PORT=2567 npm run start
```

Serve the built client from any static web host:

```text
dist/client
```

The current server does not serve static client files. Use a static file server, CDN, Nginx, Caddy, Cloudflare Pages, Vercel, GitHub Pages, or similar.

Because `VITE_SERVER_URL` is baked into the built client, set the public WebSocket URL before building:

```bash
VITE_SERVER_URL=wss://game.example.com:2567 npm run build
```

For LAN or local static hosting:

```bash
python3 -m http.server 8080 --directory dist/client
```

Then set `VITE_SERVER_URL` before building to point to the WebSocket server reachable from the browser.

## Reverse Proxy Notes

If the game server is behind Nginx, Caddy, Cloudflare, or another reverse proxy, make sure WebSocket upgrades are supported and forwarded to the Colyseus process.

For production browsers served over HTTPS, use `wss://` in `VITE_SERVER_URL`.

## Auth Status

`package.json` includes auth-related dependencies:

```text
@logto/browser
jose
dotenv
```

However, the current server and client entry points do not show a wired Logto/Google login flow. Do not treat auth as complete in current builds unless the auth flow is implemented and tested.

## Project Layout

```text
client/
  src/main.ts                 Browser game client, canvas renderer, HUD, input
  src/sound.ts                Web Audio sound effects
  src/serializer.ts           Client-side custom serializer

server/
  src/index.ts                Colyseus server bootstrap
  src/AsteroidGardenRoom.ts   Game room, simulation, waves, scoring, effects

shared/
  src/constants.ts            Shared constants
  src/types.ts                Shared state types

scripts/
  smoke.mjs                   End-to-end room smoke test
```

## Smoke Test Example

```bash
export NVM_DIR="$HOME/.nvm"
. "$NVM_DIR/nvm.sh"
npm run smoke
```

Expected successful output contains a line similar to:

```text
smoke: joined ws://localhost:<port>, players=2, asteroids=6, bullets=1, tick=<n>, pos=(...)
```
