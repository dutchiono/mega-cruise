'use client';

import { useEffect } from 'react';

export function MegaCruiseApp() {
  useEffect(() => {
    let cancelled = false;
    let instance: { getPhaserGame: () => { destroy: (removeCanvas: boolean) => void } } | null = null;

    // Dynamically import Phaser on the client only so Next.js SSR never touches window/canvas.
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
    <>
      <div id="shell">
        <header id="topbar">
          <div className="brand-group">
            <span className="brand-title">MEGA CRUISE</span>
            <span className="ship-badge" id="top-ship-class">★ Coastal Bucket</span>
            <span className="ship-badge" id="top-flag-pill" title="Active Ship Flag & Maritime Heat">
              ⚓ HOME
            </span>
            <span
              className="ship-badge"
              id="top-intl-pill"
              style={{ display: 'none', color: '#e68ae0', borderColor: '#e68ae0' }}
            >
              🌊 INTL WATERS
            </span>
            <span className="funds-box" id="top-funds">$1,450</span>
            <span className="rep-box" id="top-rep">Rep 5</span>
            <span className="pax-box" id="top-passengers">Cap 6 berths</span>
          </div>

          <div className="needs-group" title="Passenger Needs">
            <div className="need-item">
              <div className="need-head">
                <span>Happy</span>
                <span id="stat-happiness-val">78%</span>
              </div>
              <div className="need-bar">
                <div id="stat-happiness-fill" className="need-fill good" style={{ width: '78%' }} />
              </div>
            </div>
            <div className="need-item">
              <div className="need-head">
                <span>Fed</span>
                <span id="stat-hunger-val">82%</span>
              </div>
              <div className="need-bar">
                <div id="stat-hunger-fill" className="need-fill good" style={{ width: '82%' }} />
              </div>
            </div>
            <div className="need-item">
              <div className="need-head">
                <span>Fun</span>
                <span id="stat-boredom-val">76%</span>
              </div>
              <div className="need-bar">
                <div id="stat-boredom-fill" className="need-fill good" style={{ width: '76%' }} />
              </div>
            </div>
            <div className="need-item">
              <div className="need-head">
                <span>Health</span>
                <span id="stat-health-val">88%</span>
              </div>
              <div className="need-bar">
                <div id="stat-health-fill" className="need-fill good" style={{ width: '88%' }} />
              </div>
            </div>
          </div>

          <div className="voyage-controls">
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

        <aside id="sidebar">
          <nav id="sidebar-tabs">
            <button type="button" id="tab-build" className="active">Build</button>
            <button type="button" id="tab-unlocks">Unlocks</button>
            <button type="button" id="tab-crew">Crew</button>
            <button type="button" id="tab-ports">Ports</button>
          </nav>
          <div id="sidebar-body" />
        </aside>

        <main id="viewport">
          <div id="game-container" />
          <div id="hud-toast" className="toast" />
          <div id="captain-log">
            <h4>Captain&apos;s Log</h4>
            <div id="captain-log-list" />
          </div>
        </main>
      </div>

      <div id="modal-overlay" className="modal-overlay" />
    </>
  );
}
