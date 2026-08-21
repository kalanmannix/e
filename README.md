# PULSE ARENA — Render Multiplayer Shooter

A small first-person multiplayer arena shooter built for Render.

## Features
- Shared WebSocket multiplayer server
- First-person WASD movement, sprinting, jumping, mouse aim
- Stylized pulse-carbine viewmodel
- Hold left mouse to fire
- 24-shot energy cell and R to recharge
- Server-authoritative ammo, fire-rate checks, damage, eliminations, and respawns
- Cover blocks shots server-side
- Health, hitmarkers, damage flash, kill feed, K/D scoreboard
- Smooth remote-player interpolation
- Muzzle flash, recoil, weapon bob, and short energy tracers
- Automatic reconnect
- `/health` endpoint for Render

## Run locally

```bash
npm install
npm start
```

Open `http://localhost:3000` in two browser windows to test multiplayer.

## Deploy on Render

Push the project to GitHub and create a Render Web Service, or use the included `render.yaml`.

Build command:

```bash
npm install
```

Start command:

```bash
npm start
```

Open the same Render URL on multiple devices/browsers to join the same match.

## Controls
- WASD — move
- Shift — sprint
- Space — jump
- Mouse — aim
- Hold left click — fire
- R — recharge
- Esc — release mouse

The weapon is intentionally stylized and fictional; no external weapon assets are required.
