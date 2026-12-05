# Mega Cruise

Greenfield **Next.js (App Router) + Phaser 3 + TypeScript** isometric cruise-ship SimTower game.

## What's in this build

- Isometric diamond deck grid, two-click orthogonal extruded walls, hover/select, right-drag pan & wheel zoom (`src/core/`, `src/systems/`, `src/scenes/`)
- Responsive desktop canvas (`Phaser.Scale.RESIZE`) + keyboard shortcuts (`Q`/`E` decks, `Space` pause, `1`/`2` speed, `Esc` cancel/select)
- Left-facing ship view by default; **Flip view** in the top bar switches left/right and remembers your choice. Right-drag pans and the mouse wheel zooms in either view.
- Decoupled pure-TypeScript game simulation (`src/sim/`):
  - **Build-the-boat-up progression:** start on a `6×4`, 1-deck *Coastal Bucket* and pay for Drydock hull stretches & upper decks
  - **Discrete voyage loops + Cruise Length upgrades + Endgame Perpetual Casino Cruise (`∞`)** with live **Return to Dock** button
  - **Two-gear staff management:** early **Smart Manager** auto-dispatch OR manual room assignment (e.g. *Carl → Room 2B*) for `+30%` Hands-On perk + VIP tips
  - **Flags of Convenience, False Flags, Maritime Heat & International Waters** (Velcro Multi-Flag hot-swapping!)
  - **32 tag-gated & chain-linked chaotic cruise events** (Poop Cruise / Norovirus chain, Jet-Ski Pirates, Pier Runners, PUA Bootcamp, Reddit Dock Crash, Perpetual Casino events, etc.)

## Run locally

```bash
npm install
npm run dev
```

Open `http://localhost:3000`.

## Build

```bash
npm install
npm run build
npm run start
```

## Stack

- Next.js 15 (App Router) + React 19
- Phaser `^3.70` (client-only dynamic mount)
- TypeScript (strict) with `@/*` → `src/*`
