'use client';

import { useEffect, useRef } from 'react';

export function MegaCruiseApp() {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let cancelled = false;
    let instance: { getPhaserGame: () => { destroy: (removeCanvas: boolean) => void } } | null = null;

    // Dynamically import Phaser on the client only so Next.js SSR / static export never touches window/canvas.
    void import('@/core/Game')
      .then(({ Game }) => {
        if (cancelled || !containerRef.current) return;
        instance = new Game(containerRef.current);
      })
      .catch((err) => {
        console.error('Mega Cruise Phaser boot failed:', err);
      });

    return () => {
      cancelled = true;
      if (instance) {
        instance.getPhaserGame().destroy(true);
        instance = null;
      }
      container.innerHTML = '';
    };
  }, []);

  return (
    <>
      {/* FULL-BLEED ISOMETRIC OCEAN & SHIP VIEWPORT */}
      <main id="viewport">
        <div id="game-container" ref={containerRef} />
      </main>

      {/* FLOATING TOP TELEMETRY BAR (click badges to open top submenus!) */}
      <header id="topbar">
        <div className="top-cluster">
          <span className="brand-title">MEGA CRUISE</span>
          <button
            type="button"
            className="top-menu-btn gold-tint"
            id="top-btn-shipyard"
            title="Open Shipyard: Hull Limits & Vessel Upgrades"
          >
            <span id="top-ship-class">★ Coastal Bucket</span>
            <span className="caret">▾</span>
          </button>
          <button
            type="button"
            className="top-menu-btn cash-tint"
            id="top-btn-finance"
            title="Open Balance Sheet & Unlimited Bank Loans"
          >
            <span id="top-funds">$1,450</span>
            <span id="top-debt-tag" className="mini-tag" style={{ display: 'none' }} />
            <span className="caret">▾</span>
          </button>
          <button
            type="button"
            className="top-menu-btn"
            id="top-btn-flags"
            title="Open Ship Registry, False Flags & Maritime Heat"
          >
            <span id="top-flag-pill">⚓ HOME</span>
            <span className="caret">▾</span>
          </button>
          <span
            className="intl-badge"
            id="top-intl-pill"
            style={{ display: 'none' }}
          >
            🌊 INTL WATERS
          </span>
        </div>

        <div className="top-cluster needs-cluster">
          <div className="need-chip" title="Passenger Happiness">
            <div className="need-head">
              <span>Happy</span>
              <span id="stat-happiness-val">78%</span>
            </div>
            <div className="need-bar">
              <div id="stat-happiness-fill" className="need-fill good" style={{ width: '78%' }} />
            </div>
          </div>
          <div className="need-chip" title="Passenger Hunger / Fed">
            <div className="need-head">
              <span>Fed</span>
              <span id="stat-hunger-val">82%</span>
            </div>
            <div className="need-bar">
              <div id="stat-hunger-fill" className="need-fill good" style={{ width: '82%' }} />
            </div>
          </div>
          <div className="need-chip" title="Passenger Entertainment / Fun">
            <div className="need-head">
              <span>Fun</span>
              <span id="stat-boredom-val">76%</span>
            </div>
            <div className="need-bar">
              <div id="stat-boredom-fill" className="need-fill good" style={{ width: '76%' }} />
            </div>
          </div>
          <div className="need-chip" title="Passenger Health">
            <div className="need-head">
              <span>Health</span>
              <span id="stat-health-val">88%</span>
            </div>
            <div className="need-bar">
              <div id="stat-health-fill" className="need-fill good" style={{ width: '88%' }} />
            </div>
          </div>
          <button
            type="button"
            className="top-menu-btn subtle"
            id="top-btn-milestones"
            title="View Milestones & Capacity Check"
          >
            <span id="top-passengers">2/20 pax</span>
            <span id="top-rep" className="muted-sep">· Rep 5</span>
            <span className="caret">▾</span>
          </button>
        </div>

        <div className="top-cluster voyage-cluster">
          <span id="top-phase-pill" className="phase-pill drydock">DRYDOCK</span>
          <div id="voyage-progress-wrap">
            <div id="voyage-progress-fill" />
          </div>
          <div id="speed-controls">
            <button type="button" id="btn-speed-0" title="Pause (Space)">⏸</button>
            <button type="button" id="btn-speed-1" className="active" title="1x Speed (1)">1x</button>
            <button type="button" id="btn-speed-2" title="2x Speed (2)">2x</button>
          </div>
          <button type="button" id="btn-return-now" title="Return to Home Pier Drydock">
            ⚓ Return to Dock
          </button>
          <button type="button" id="btn-sail">⛵ Set Sail!</button>
        </div>
      </header>

      {/* TOP POPOVER DRAWER (opens under top bar when clicking Shipyard / Finance / Flags / Milestones) */}
      <div id="top-drawer" className="floating-drawer top-drawer" aria-hidden="true" />

      {/* FLOATING SELECTED-ROOM INSPECTOR (only visible when a room is selected!) */}
      <div id="room-inspector" className="room-inspector" aria-hidden="true" />

      {/* FLOATING TOAST */}
      <div id="hud-toast" className="toast" />

      {/* ACTIVE TOOL PILL (shows when dragging zones or placing walls) */}
      <div id="active-tool-pill" className="active-tool-pill" />

      {/* BOTTOM POP-UP SUBMENU (opens cleanly right above the bottom command dock!) */}
      <div id="bottom-drawer" className="floating-drawer bottom-drawer" aria-hidden="true" />

      {/* FLOATING BOTTOM TYCOON COMMAND DOCK */}
      <footer id="bottom-dock">
        <div className="dock-group dock-tools">
          <button type="button" className="dock-btn active" id="dock-tool-select" title="Select / Inspect (Esc)">
            <span className="dock-ico">↖</span>
            <span className="dock-lbl">Select</span>
          </button>
          <button type="button" className="dock-btn" id="dock-tool-wall" title="Two-Click Orthogonal Walls">
            <span className="dock-ico">🧱</span>
            <span className="dock-lbl">Wall</span>
          </button>
          <button type="button" className="dock-btn" id="dock-tool-demolish" title="Shrink or Demolish Zone">
            <span className="dock-ico">🗑</span>
            <span className="dock-lbl">Clear</span>
          </button>
        </div>

        <div className="dock-divider" />

        <div className="dock-group dock-deck">
          <button type="button" className="deck-step-btn" id="dock-deck-down" title="Lower Deck (Q)">▼</button>
          <div className="deck-readout">
            <strong id="dock-deck-num">Deck 1/1</strong>
            <span id="dock-deck-size">6×4</span>
          </div>
          <button type="button" className="deck-step-btn" id="dock-deck-up" title="Upper Deck (E)">▲</button>
        </div>

        <div className="dock-divider" />

        <nav className="dock-group dock-categories" aria-label="Build and Management Menus">
          <button type="button" className="dock-btn" data-bottom-menu="cabins">
            <span className="dock-ico">🛏</span>
            <span className="dock-lbl">Cabins</span>
          </button>
          <button type="button" className="dock-btn" data-bottom-menu="food">
            <span className="dock-ico">🍔</span>
            <span className="dock-lbl">Food</span>
          </button>
          <button type="button" className="dock-btn" data-bottom-menu="fun">
            <span className="dock-ico">🎰</span>
            <span className="dock-lbl">Fun</span>
          </button>
          <button type="button" className="dock-btn" data-bottom-menu="ops">
            <span className="dock-ico">🏥</span>
            <span className="dock-lbl">Ops</span>
          </button>
          <button type="button" className="dock-btn" data-bottom-menu="crew">
            <span className="dock-ico">👷</span>
            <span className="dock-lbl">Crew</span>
            <span className="dock-badge" id="badge-crew" style={{ display: 'none' }} />
          </button>
          <button type="button" className="dock-btn" data-bottom-menu="voyage">
            <span className="dock-ico">🗺</span>
            <span className="dock-lbl">Voyage</span>
          </button>
          <button type="button" className="dock-btn" data-bottom-menu="unlocks">
            <span className="dock-ico">🔓</span>
            <span className="dock-lbl">Unlocks</span>
            <span className="dock-badge" id="badge-unlocks" style={{ display: 'none' }} />
          </button>
        </nav>

        <div className="dock-divider" />

        <div className="dock-group dock-log-wrap">
          <button type="button" className="dock-btn log-btn" data-bottom-menu="log" title="Captain's Log">
            <span className="dock-ico">📜</span>
            <span className="dock-lbl">Log</span>
          </button>
        </div>
      </footer>

      {/* COMPACT LIVE LOG TICKER PILL (bottom-right above dock) */}
      <div id="live-ticker" className="live-ticker" />

      {/* STORY EVENT & VOYAGE DEBRIEF MODALS */}
      <div id="modal-overlay" className="modal-overlay" />
    </>
  );
}
