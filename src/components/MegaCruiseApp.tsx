'use client';

import { useEffect } from 'react';

export function MegaCruiseApp() {
  useEffect(() => {
    let cancelled = false;
    let instance: { getPhaserGame: () => { destroy: (removeCanvas: boolean) => void } } | null = null;

    // Dynamically import Phaser on the client only so Next.js SSR / static export never touches window/canvas.
    void import('@/core/Game').then(({ Game }) => {
      if (cancelled) return;
      instance = new Game();
    });

    return () => {
      cancelled = true;
      if (instance) {
        instance.getPhaserGame().destroy(true);
        instance = null;
      }
    };
  }, []);

  return (
    <div id="app">
      <aside id="hud">
        <div>
          <h1>Mega Cruise</h1>
          <div className="tag">Iso deck scaffold (Next.js)</div>
        </div>

        <section>
          <h2>Deck (Z)</h2>
          <div className="stat" id="deck-label">Deck 1 / 3</div>
          <div className="row">
            <button type="button" id="deck-down" title="Lower deck">▼ Down</button>
            <button type="button" id="deck-up" title="Upper deck">▲ Up</button>
            <button type="button" id="add-deck">+ Deck</button>
          </div>
          <p className="hint">Each deck shares one X/Y footprint. New decks clone that size.</p>
        </section>

        <section>
          <h2>Footprint</h2>
          <div className="stat" id="footprint-label">12 × 8 (all decks)</div>
          <div className="row">
            <label>W <input id="footprint-w" type="number" min={1} max={40} defaultValue={12} /></label>
            <label>H <input id="footprint-h" type="number" min={1} max={40} defaultValue={8} /></label>
            <button type="button" id="resize-apply">Apply</button>
          </div>
          <div id="footprint-status" />
        </section>

        <section>
          <h2>Tools</h2>
          <div className="row">
            <button type="button" id="tool-select" className="active">Select</button>
            <button type="button" id="tool-wall">Wall</button>
          </div>
          <p className="hint" id="tool-tip">Select tool: click a cell. Right-drag pans · wheel zooms.</p>
          <div className="stat" id="selection-label">No cell selected</div>
        </section>

        <section>
          <h2>Controls</h2>
          <p className="hint">
            Left click — select / two-click wall<br />
            Esc or right-click — cancel wall<br />
            Right drag — pan<br />
            Wheel — zoom (0.5–2.0)
          </p>
        </section>
      </aside>

      <div id="game-container" />
    </div>
  );
}
