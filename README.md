# Mega Cruise

Greenfield **Next.js 15 (App Router) + Phaser 3 + TypeScript** scaffold for an isometric cruise-ship SimTower prototype, configured for static export (`out/`) on OpenGame.

## What's in this slice

- Iso math + diamond tile floor draw (ported from [parking-lot-tycoon](https://github.com/straubmike/parking-lot-tycoon))
- Two-click orthogonal extruded wall drawing adapted from PLT fence extrusion
- Cell hover highlight + click-to-select
- Right-drag pan / wheel zoom camera + responsive desktop resize (`Phaser.Scale.RESIZE`)
- Deck Z up/down (+ add deck)
- **Shared footprint rule:** every deck uses the same X×Y size; resize applies to all decks; new decks inherit that size

## Run locally

```bash
npm install
npm run dev
```

Open `http://localhost:3000`.

## Build (Static Export for OpenGame)

```bash
npm install
npm run build
```

Writes the static bundle to `out/` (`out/index.html`).

## Stack

- Next.js 15 (App Router, `output: 'export'`) + React 19
- Phaser `^3.70` (client-only dynamic mount)
- TypeScript (strict) with `@/*` → `src/*`
