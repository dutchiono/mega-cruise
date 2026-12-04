# Mega Cruise

Greenfield Phaser 3 + TypeScript + Vite scaffold for an isometric cruise-ship SimTower prototype.

## What's in this slice

- Iso math + diamond tile floor draw (ported from [parking-lot-tycoon](https://github.com/straubmike/parking-lot-tycoon))
- Extruded wall drawing adapted from PLT fence extrusion
- Cell hover highlight + click-to-select
- Right-drag pan / wheel zoom camera
- Deck Z up/down (+ add deck)
- **Shared footprint rule:** every deck uses the same X×Y size; resize applies to all decks; new decks inherit that size

Explicitly out of scope: time/economy systems, guests, pathfinding, elevators, amenities, parking domain.

## Run locally

```bash
npm install
npm run dev
```

Open the URL Vite prints (default `http://localhost:5173`).

## Build

```bash
npm install
npm run build
```

## Stack

- Phaser `^3.70`
- TypeScript (strict) with `@/` → `src/`
- Vite 5
