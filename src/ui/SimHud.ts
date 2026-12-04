import {
  CRUISE_LENGTH_ORDER,
  CRUISE_LENGTHS,
  ROOM_CATALOG,
  ROOM_ORDER,
  STAFF_ROLE_INFO,
  TECH_CATALOG,
} from '@/sim/data/catalog';
import { FLAG_CATALOG, FLAG_ORDER } from '@/sim/data/flags';
import { getPortById, HOME_PORT, PORT_CATALOG } from '@/sim/data/ports';
import { LOAN_OFFERS, VESSEL_CLASSES, VESSEL_ORDER } from '@/sim/data/vessels';
import { GameSim } from '@/sim/GameSim';
import { CruiseLengthId, FlagId, RoomTypeId, SimSnapshot, StaffRole, VesselClassId } from '@/sim/types';

export type HudToolMode = 'select' | 'wall' | 'build' | 'demolish';
type SidebarTab = 'build' | 'unlocks' | 'crew' | 'ports';

export interface HudBridge {
  getDeckInfo: () => { activeDeck: number; deckCount: number; width: number; height: number };
  onDeckUp: () => void;
  onDeckDown: () => void;
  onSelectTool: (mode: HudToolMode, roomType?: RoomTypeId) => void;
  getSelectedCell: () => { x: number; y: number } | null;
}

export class SimHud {
  private activeTab: SidebarTab = 'build';
  private toolMode: HudToolMode = 'select';
  private selectedBuildRoom: RoomTypeId = 'bunk';
  private lastSnap: SimSnapshot | null = null;
  private lastPanelSignature = '';
  private lastModalKey = '';
  private lastTopLogId = -1;
  private domTextCache = new Map<string, string>();
  private toastTimeout: number | null = null;
  private abort = new AbortController();

  constructor(
    private readonly sim: GameSim,
    private readonly bridge: HudBridge
  ) {
    this.wireStaticControls();
    this.sim.subscribe((snap) => this.render(snap));
  }

  dispose(): void {
    this.abort.abort();
    if (this.toastTimeout !== null) window.clearTimeout(this.toastTimeout);
  }

  setToolState(mode: HudToolMode, roomType?: RoomTypeId): void {
    this.toolMode = mode;
    if (roomType) this.selectedBuildRoom = roomType;
    this.lastPanelSignature = '';
    if (this.lastSnap) this.render(this.lastSnap);
  }

  forceRefresh(): void {
    this.lastPanelSignature = '';
    if (this.lastSnap) this.render(this.lastSnap);
  }

  showToast(message: string, tone: 'ok' | 'err' = 'ok'): void {
    const el = document.getElementById('hud-toast');
    if (!el) return;
    el.textContent = message;
    el.className = `toast visible ${tone}`;
    if (this.toastTimeout !== null) window.clearTimeout(this.toastTimeout);
    this.toastTimeout = window.setTimeout(() => {
      el.className = 'toast';
    }, 3200);
  }

  private wireStaticControls(): void {
    const { signal } = this.abort;
    const tabs: SidebarTab[] = ['build', 'unlocks', 'crew', 'ports'];
    for (const tab of tabs) {
      document.getElementById(`tab-${tab}`)?.addEventListener(
        'click',
        () => {
          this.activeTab = tab;
          this.lastPanelSignature = '';
          if (this.lastSnap) this.render(this.lastSnap);
        },
        { signal }
      );
    }

    document.getElementById('btn-sail')?.addEventListener(
      'click',
      () => {
        const res = this.sim.startVoyage();
        if (!res.ok && res.message) this.showToast(res.message, 'err');
      },
      { signal }
    );

    document.getElementById('btn-return-now')?.addEventListener(
      'click',
      () => this.sim.returnToDockNow(),
      { signal }
    );

    document.getElementById('btn-speed-0')?.addEventListener('click', () => this.sim.setSpeed(0), { signal });
    document.getElementById('btn-speed-1')?.addEventListener('click', () => this.sim.setSpeed(1), { signal });
    document.getElementById('btn-speed-2')?.addEventListener('click', () => this.sim.setSpeed(2), { signal });
  }

  private render(snap: SimSnapshot): void {
    this.lastSnap = snap;
    this.renderTopBar(snap);
    this.renderLogTicker(snap);
    this.renderModals(snap);

    // Avoid rebuilding sidebar DOM every tick during sailing (preserves open dropdowns!)
    const deck = this.bridge.getDeckInfo();
    const sel = this.bridge.getSelectedCell();
    const sig = JSON.stringify({
      tab: this.activeTab,
      phase: snap.phase,
      tool: this.toolMode,
      buildRoom: this.selectedBuildRoom,
      deck,
      sel,
      stars: snap.stars,
      voyage: snap.voyageNumber,
      vessel: snap.vesselClassId,
      hullW: snap.hullWidth,
      hullH: snap.hullHeight,
      decks: snap.deckCount,
      debtBucket: Math.floor(snap.debtBalance / 10),
      fundsBucket: Math.floor(snap.funds / 10),
      milestonesDone: snap.milestones.filter((m) => m.completed).length,
      smUnlocked: snap.smartManagerUnlocked,
      smEnabled: snap.smartManagerEnabled,
      route: snap.selectedRoute,
      maxStops: snap.maxRouteStops,
      cruiseLen: snap.selectedCruiseLength,
      unlockedLens: snap.unlockedCruiseLengths,
      activeFlag: snap.activeFlag,
      ownedFlags: snap.ownedFlags,
      hotSwap: snap.canHotSwapFlags,
      heatBucket: Math.floor(snap.maritimeHeat / 5),
      tech: snap.unlockedTech,
      refits: snap.completedRefits,
      roomSig: snap.rooms.map((r) => `${r.id}:${r.code}:${r.cells.length}:${r.broken ? 1 : 0}:${Math.round(r.cleanliness / 10)}`),
      staffSig: snap.staff.map((s) => `${s.id}:${s.assignedRoomId}:${s.activeRoomId}:${s.tipsEarned}`),
    });

    if (sig !== this.lastPanelSignature) {
      this.lastPanelSignature = sig;
      this.renderSidebarTabs(snap);
    }
  }

  private renderTopBar(snap: SimSnapshot): void {
    const setText = (id: string, text: string) => {
      if (this.domTextCache.get(id) === text) return;
      this.domTextCache.set(id, text);
      const el = document.getElementById(id);
      if (el) el.textContent = text;
    };

    setText('top-ship-class', `${'★'.repeat(snap.stars)} ${snap.shipClassName}`);
    setText('top-rep', snap.debtBalance > 0 ? `Debt $${snap.debtBalance.toLocaleString()} · Rep ${snap.reputation}` : `Rep ${snap.reputation}`);
    setText('top-funds', `$${snap.funds.toLocaleString()}`);
    setText(
      'top-passengers',
      snap.phase === 'sailing'
        ? `${snap.passengers} / ${snap.capacity} aboard`
        : `Berths ${snap.capacity}/${snap.maxCapacity}`
    );

    const flagDef = FLAG_CATALOG[snap.activeFlag];
    const flagPill = document.getElementById('top-flag-pill');
    if (flagPill) {
      flagPill.textContent = `${flagDef.emoji} ${flagDef.shortName}${snap.maritimeHeat > 0 ? ` · 🔥${snap.maritimeHeat}` : ''}`;
      flagPill.style.borderColor = flagDef.color;
    }

    const intlPill = document.getElementById('top-intl-pill');
    if (intlPill) {
      intlPill.style.display = snap.inInternationalWaters ? 'inline-flex' : 'none';
    }

    const phaseEl = document.getElementById('top-phase-pill');
    if (phaseEl) {
      if (snap.phase === 'drydock') {
        const lenLabel = CRUISE_LENGTHS[snap.selectedCruiseLength].shortLabel;
        const routeNames = snap.selectedRoute.map((id) => getPortById(id)?.name ?? id).join(' → ');
        phaseEl.textContent = `DRYDOCK · ${lenLabel} → ${routeNames || 'Pick Port'}`;
        phaseEl.className = 'phase-pill drydock';
      } else if (snap.phase === 'sailing') {
        if (snap.isPerpetualVoyage) {
          phaseEl.textContent = `∞ PERPETUAL CASINO · Day ${snap.cruiseDay}`;
        } else {
          const dest = getPortById(snap.selectedRoute[snap.currentLegIndex] ?? '')?.name ?? 'At Sea';
          phaseEl.textContent = `VOYAGE #${snap.voyageNumber} · Day ${snap.cruiseDay} · ${dest}`;
        }
        phaseEl.className = 'phase-pill sailing';
      } else {
        phaseEl.textContent = `DOCKED · Voyage #${snap.voyageNumber} Complete`;
        phaseEl.className = 'phase-pill docked';
      }
    }

    const progressWrap = document.getElementById('voyage-progress-wrap');
    const progressFill = document.getElementById('voyage-progress-fill');
    if (progressWrap && progressFill) {
      progressWrap.style.display = snap.phase === 'sailing' ? 'flex' : 'none';
      progressFill.style.width = `${Math.round(snap.legProgress * 100)}%`;
    }

    const sailBtn = document.getElementById('btn-sail') as HTMLButtonElement | null;
    const returnNowBtn = document.getElementById('btn-return-now') as HTMLButtonElement | null;
    const speedControls = document.getElementById('speed-controls');
    if (sailBtn) {
      sailBtn.style.display = snap.phase === 'drydock' ? 'inline-flex' : 'none';
      sailBtn.disabled = snap.capacity <= 0 || snap.selectedRoute.length === 0;
    }
    if (returnNowBtn) {
      returnNowBtn.style.display = snap.phase === 'sailing' ? 'inline-flex' : 'none';
      returnNowBtn.textContent = snap.isPerpetualVoyage ? '⚓ End & Dock' : '⚓ Return to Dock';
    }
    if (speedControls) {
      speedControls.style.display = snap.phase === 'sailing' ? 'inline-flex' : 'none';
    }
    for (const sp of [0, 1, 2] as const) {
      document.getElementById(`btn-speed-${sp}`)?.classList.toggle('active', snap.speed === sp);
    }

    this.setNeedBar('stat-happiness', snap.stats.happiness);
    this.setNeedBar('stat-hunger', snap.stats.hunger);
    this.setNeedBar('stat-boredom', snap.stats.boredom);
    this.setNeedBar('stat-health', snap.stats.health);
  }

  private setNeedBar(prefix: string, val: number): void {
    const fill = document.getElementById(`${prefix}-fill`);
    const label = document.getElementById(`${prefix}-val`);
    if (label) label.textContent = `${val}%`;
    if (fill) {
      fill.style.width = `${val}%`;
      fill.className =
        val < 35 ? 'need-fill crit' : val < 60 ? 'need-fill warn' : 'need-fill good';
    }
  }

  private renderSidebarTabs(snap: SimSnapshot): void {
    const tabs: SidebarTab[] = ['build', 'unlocks', 'crew', 'ports'];
    for (const t of tabs) {
      document.getElementById(`tab-${t}`)?.classList.toggle('active', this.activeTab === t);
    }

    // Badge on Unlocks tab if player can afford a new unlock
    const affordableUnlocks = TECH_CATALOG.filter(
      (t) =>
        !snap.unlockedTech.includes(t.id) &&
        snap.voyageNumber >= t.minVoyages &&
        snap.stars >= t.minStars &&
        snap.funds >= t.cost
    ).length;
    const unlockTabEl = document.getElementById('tab-unlocks');
    if (unlockTabEl) {
      unlockTabEl.textContent = affordableUnlocks > 0 ? `Unlocks (${affordableUnlocks})` : 'Unlocks';
    }

    const body = document.getElementById('sidebar-body');
    if (!body) return;

    if (this.activeTab === 'build') body.innerHTML = this.buildTabHtml(snap);
    else if (this.activeTab === 'unlocks') body.innerHTML = this.unlocksTabHtml(snap);
    else if (this.activeTab === 'crew') body.innerHTML = this.crewTabHtml(snap);
    else body.innerHTML = this.portsTabHtml(snap);

    this.bindDynamicSidebarHandlers(body, snap);
  }

  private buildTabHtml(snap: SimSnapshot): string {
    const deck = this.bridge.getDeckInfo();
    const sel = this.bridge.getSelectedCell();
    const selectedRoom = sel
      ? snap.rooms.find(
          (r) => r.z === deck.activeDeck && r.cells.some((c) => c.x === sel.x && c.y === sel.y)
        )
      : null;
    const inDrydock = snap.phase === 'drydock';

    const roomCards = ROOM_ORDER.map((typeId) => {
      const def = ROOM_CATALOG[typeId];
      const unlocked = !def.requiredTech || snap.unlockedTech.includes(def.requiredTech);
      const active = this.toolMode === 'build' && this.selectedBuildRoom === typeId;
      const canAfford = snap.funds >= Math.min(def.cost, def.costPerCell);
      if (!unlocked) {
        return `
          <div class="card locked">
            <div class="card-head">
              <strong>${def.name}</strong>
              <span class="pill locked-pill">Locked</span>
            </div>
            <div class="card-sub">Unlock in <em>Unlocks</em> tab · ${def.chaosHint}</div>
          </div>`;
      }
      const statLine = [
        def.staffCapacity > 0
          ? `+${def.staffCapacity} crew bunks / room`
          : def.countMode === 'per_room'
            ? `+${def.capacity} pax / room`
            : `Serves ${def.servePerCell} / cell (+$${def.costPerCell}/tile)`,
        def.spendPerGuest > 0 ? `$${def.spendPerGuest}/guest` : null,
      ]
        .filter(Boolean)
        .join(' · ');

      return `
        <button type="button" class="card clickable ${active ? 'selected' : ''} ${!inDrydock || !canAfford ? 'dim' : ''}"
          data-build-room="${typeId}" ${!inDrydock ? 'disabled' : ''}>
          <div class="card-head">
            <span class="swatch" style="background:#${def.color.toString(16).padStart(6, '0')}"></span>
            <strong>${def.name}</strong>
            <span class="price">$${def.cost}</span>
          </div>
          <div class="card-meta">${statLine} · -$${def.upkeepPerLeg}/leg</div>
          <div class="card-sub">${def.description}</div>
        </button>`;
    }).join('');

    const currentVessel = VESSEL_CLASSES[snap.vesselClassId];
    const nextVesselId = VESSEL_ORDER[VESSEL_ORDER.indexOf(snap.vesselClassId) + 1];
    const nextVessel = nextVesselId ? VESSEL_CLASSES[nextVesselId] : null;
    const canWiden =
      inDrydock &&
      (snap.hullWidth < currentVessel.maxWidth || snap.hullHeight < currentVessel.maxHeight) &&
      snap.funds >= currentVessel.widenHullCost;
    const canStampDeck =
      inDrydock && snap.deckCount < currentVessel.maxDecks && snap.funds >= currentVessel.stampDeckCost;

    const hullFootprintMaxed =
      snap.hullWidth >= currentVessel.maxWidth && snap.hullHeight >= currentVessel.maxHeight;
    const decksMaxed = snap.deckCount >= currentVessel.maxDecks;

    const nextVesselHtml = nextVessel
      ? (() => {
          const netCost = Math.max(0, nextVessel.purchaseCost - currentVessel.tradeInValue);
          const reqOk = snap.stars >= nextVessel.minStars && snap.voyageNumber >= nextVessel.minVoyages;
          const canBuy = inDrydock && reqOk && snap.funds >= netCost;
          return `
            <div class="card refit-card">
              <div class="card-head">
                <strong>Commission: ${nextVessel.name}</strong>
                <span class="price">$${netCost.toLocaleString()} net</span>
              </div>
              <div class="card-meta">Starts ${nextVessel.baseWidth}×${nextVessel.baseHeight} (${nextVessel.baseDecks}d) → Max ${nextVessel.maxWidth}×${nextVessel.maxHeight} (${nextVessel.maxDecks}d · ${nextVessel.maxCapacity} berths)</div>
              <div class="card-sub">${nextVessel.tagline} (Includes $${currentVessel.tradeInValue.toLocaleString()} trade-in!)</div>
              ${!reqOk ? `<div class="card-req">Requires ${nextVessel.minStars}★ & ${nextVessel.minVoyages} voyage(s)</div>` : ''}
              <button type="button" class="primary-btn" data-upgrade-vessel="${nextVessel.id}" ${!canBuy ? 'disabled' : ''}>
                ${!inDrydock ? 'Return to Drydock' : snap.funds < netCost ? `Need $${netCost.toLocaleString()} (Loans in Unlocks tab)` : `Trade In & Commission ($${netCost.toLocaleString()})`}
              </button>
            </div>`;
        })()
      : `<div class="hint">Flagship Mega-Cruise Leviathan commissioned!</div>`;

    const refitHtml = `
      <div class="card ${snap.hullAtMaxStats ? 'owned' : ''}">
        <div class="card-head">
          <strong>${currentVessel.name} Hull Limits</strong>
          ${snap.hullAtMaxStats ? '<span class="pill warn-pill">MAXED OUT</span>' : `<span class="pill ok-pill">Tier ${currentVessel.tier}</span>`}
        </div>
        <div class="card-meta">
          Footprint ${snap.hullWidth}×${snap.hullHeight} / ${currentVessel.maxWidth}×${currentVessel.maxHeight} ·
          Decks ${snap.deckCount}/${currentVessel.maxDecks} ·
          Berths ${snap.capacity}/${currentVessel.maxCapacity}
        </div>
        <div class="row" style="margin-top:4px;">
          <button type="button" style="flex:1;" data-widen-hull ${!canWiden ? 'disabled' : ''}>
            ${hullFootprintMaxed ? 'Hull Maxed' : `Widen ($${currentVessel.widenHullCost})`}
          </button>
          <button type="button" style="flex:1;" data-stamp-deck ${!canStampDeck ? 'disabled' : ''}>
            ${decksMaxed ? 'Decks Maxed' : `+Deck ($${currentVessel.stampDeckCost})`}
          </button>
        </div>
      </div>
      ${nextVesselHtml}
    `;

    const nextMilestone = snap.milestones.find((m) => !m.completed);
    const milestoneHtml = nextMilestone
      ? `
        <div class="card sm-card">
          <div class="card-head">
            <strong>Milestone: ${nextMilestone.title}</strong>
            <span class="price">+$${nextMilestone.rewardFunds}</span>
          </div>
          <div class="card-sub">${nextMilestone.detail}</div>
        </div>`
      : `<div class="card owned"><div class="card-head"><strong>All Milestones Complete!</strong><span class="pill ok-pill">TYCOON</span></div></div>`;

    const selHtml = selectedRoom
      ? (() => {
          const def = ROOM_CATALOG[selectedRoom.typeId];
          const assigned = snap.staff.filter((s) => s.assignedRoomId === selectedRoom.id);
          const capDesc =
            def.staffCapacity > 0
              ? `${selectedRoom.cells.length} cell(s) · Houses ${def.staffCapacity} crew/room`
              : def.countMode === 'per_room'
                ? `${selectedRoom.cells.length} cell(s) · Fixed ${def.capacity} pax/room`
                : `${selectedRoom.cells.length} cell(s) · Serves ${selectedRoom.cells.length * def.servePerCell} pax (${def.servePerCell}/cell)`;
          return `
            <div class="selected-box">
              <strong>Room ${selectedRoom.code} — ${def.name}</strong>
              <div>${capDesc}</div>
              <div>Cleanliness: ${Math.round(selectedRoom.cleanliness)}% ${selectedRoom.broken ? '· ⚠ CLOGGED' : ''}</div>
              <div>Manual Staff: ${assigned.length > 0 ? assigned.map((a) => `★ ${a.name} (+30%)`).join(', ') : 'None (assign in Crew tab)'}</div>
            </div>`;
        })()
      : sel
        ? `<div class="hint">Selected empty tile (${sel.x}, ${sel.y}) on Deck ${deck.activeDeck + 1}</div>`
        : `<div class="hint">Click adjacent cells to grow Dining/Casino zones · Shift+click to enlarge a Cabin · Q/E decks</div>`;

    const sc = snap.serviceCapacity;
    const capTarget = Math.max(1, snap.capacity);
    const serviceBalanceHtml = `
      <div class="card">
        <div class="card-head">
          <strong>Sink-or-Float Capacity Check</strong>
          <span class="pill ok-pill">${snap.capacity} Berths</span>
        </div>
        <div class="card-meta">
          Food: <strong style="color:${sc.food < capTarget ? '#ffb74d' : '#6bcf8e'}">${sc.food}/${snap.capacity}</strong> ·
          Fun: <strong style="color:${sc.fun < capTarget ? '#ffb74d' : '#6bcf8e'}">${sc.fun}/${snap.capacity}</strong> ·
          Heads: <strong style="color:${sc.utility < capTarget ? '#ef6c6c' : '#6bcf8e'}">${sc.utility}/${snap.capacity}</strong>
        </div>
        <div class="card-sub">Paint extra floor cells on Food, Casino & Head zones so service throughput matches your Cabin berths!</div>
      </div>
    `;

    return `
      <div class="panel-section">
        <h3>Next Milestone (${snap.milestones.filter((m) => m.completed).length}/${snap.milestones.length})</h3>
        ${milestoneHtml}
      </div>

      <div class="panel-section">
        <h3>Deck Navigation & Tools</h3>
        <div class="row space-between">
          <span class="stat-strong">Deck ${deck.activeDeck + 1} / ${deck.deckCount} (${deck.width}×${deck.height})</span>
          <div class="row">
            <button type="button" id="dyn-deck-down" title="Deck Down (Q)">▼</button>
            <button type="button" id="dyn-deck-up" title="Deck Up (E)">▲</button>
          </div>
        </div>
        <div class="row tool-row">
          <button type="button" class="${this.toolMode === 'select' ? 'active' : ''}" data-tool="select">Select</button>
          <button type="button" class="${this.toolMode === 'wall' ? 'active' : ''}" data-tool="wall">Wall</button>
          <button type="button" class="${this.toolMode === 'demolish' ? 'active' : ''}" data-tool="demolish" ${!inDrydock ? 'disabled' : ''}>Demolish</button>
        </div>
        ${selHtml}
      </div>

      <div class="panel-section">
        <h3>Shipyard: Vessel Stats & Upgrades</h3>
        ${refitHtml}
        ${serviceBalanceHtml}
      </div>

      <div class="panel-section">
        <h3>Zone Rooms ${inDrydock ? '(Click or drag a rectangle on deck!)' : '(Locked while sailing)'}</h3>
        <div class="card-list">${roomCards}</div>
      </div>
    `;
  }

  private unlocksTabHtml(snap: SimSnapshot): string {
    const loanCards = LOAN_OFFERS.map((offer) => {
      return `
        <div class="card">
          <div class="card-head">
            <strong>${offer.name}</strong>
            <span class="price">+$${offer.principal.toLocaleString()}</span>
          </div>
          <div class="card-meta">${Math.round(offer.interestRate * 100)}% interest · $${offer.paymentPerLeg}/leg payment</div>
          <div class="card-sub">${offer.description}</div>
          <button type="button" class="primary-btn" data-take-loan="${offer.id}">
            Borrow $${offer.principal.toLocaleString()} (Always Available)
          </button>
        </div>`;
    }).join('');

    const cards = TECH_CATALOG.map((tech) => {
      const owned = snap.unlockedTech.includes(tech.id);
      const reqOk = snap.voyageNumber >= tech.minVoyages && snap.stars >= tech.minStars;
      const canBuy = !owned && reqOk && snap.funds >= tech.cost;
      return `
        <div class="card ${owned ? 'owned' : !reqOk ? 'locked' : ''}">
          <div class="card-head">
            <strong>${tech.name}</strong>
            ${owned ? '<span class="pill ok-pill">Unlocked</span>' : `<span class="price">$${tech.cost.toLocaleString()}</span>`}
          </div>
          <div class="card-sub">${tech.description}</div>
          <div class="card-meta">${tech.unlocksText}</div>
          ${
            !owned
              ? !reqOk
                ? `<div class="card-req">Requires ${tech.minStars}★ & ${tech.minVoyages} completed voyage(s)</div>`
                : `<button type="button" class="primary-btn" data-unlock-tech="${tech.id}" ${!canBuy ? 'disabled' : ''}>Unlock ($${tech.cost})</button>`
              : ''
          }
        </div>`;
    }).join('');

    return `
      <div class="panel-section">
        <h3>Balance Sheet & Maritime Bank Loans</h3>
        <div class="card">
          <div class="card-head">
            <strong>Net Equity: $${snap.netEquity.toLocaleString()}</strong>
            <span class="pill ${snap.debtBalance > 0 ? 'warn-pill' : 'ok-pill'}">Debt: $${snap.debtBalance.toLocaleString()}</span>
          </div>
          <div class="card-meta">Cash: $${snap.funds.toLocaleString()} · Debt Service: $${snap.debtPaymentPerLeg}/leg</div>
          ${
            snap.debtBalance > 0
              ? `<div class="row" style="margin-top:4px;">
                  <button type="button" style="flex:1;" data-pay-debt="500" ${snap.funds < Math.min(500, snap.debtBalance) ? 'disabled' : ''}>Pay $500</button>
                  <button type="button" style="flex:1;" data-pay-debt="${snap.debtBalance}" ${snap.funds < snap.debtBalance ? 'disabled' : ''}>Pay Off All</button>
                </div>`
              : `<div class="card-sub">Need capital to commission a bigger vessel? Take a loan & balance the sheet via fares!</div>`
          }
        </div>
        <div class="card-list">${loanCards}</div>
      </div>

      <div class="panel-section">
        <h3>Progression & Unlocks</h3>
        <p class="hint">Build your ship up gradually: Hotdog Shack → Buffet + Busboys → Restaurant + Chefs & Waiters!</p>
        <div class="card-list">${cards}</div>
      </div>
    `;
  }

  private crewTabHtml(snap: SimSnapshot): string {
    const smBanner = snap.smartManagerUnlocked
      ? `
        <div class="card sm-card">
          <div class="card-head">
            <strong>Smart Manager (Chief Purser AI)</strong>
            <button type="button" class="${snap.smartManagerEnabled ? 'active' : ''}" id="dyn-toggle-sm">
              ${snap.smartManagerEnabled ? 'AUTO: ON' : 'AUTO: OFF'}
            </button>
          </div>
          <div class="card-sub">Unassigned crew auto-dispatch to dirty/urgent rooms. Manually assign anyone below to a specific room for the <strong>+30% Hands-On perk + VIP tips!</strong></div>
        </div>`
      : `
        <div class="card locked">
          <div class="card-head"><strong>Smart Manager</strong><span class="pill locked-pill">Early Unlock</span></div>
          <div class="card-sub">Complete 1 voyage to unlock the Chief Purser AI ($700 in Unlocks) — or keep manually assigning crew to specific rooms for +30% speed & tips!</div>
        </div>`;

    const roles: StaffRole[] = ['janitor', 'busboy', 'chef', 'waiter', 'dealer', 'medic'];
    const hireButtons = roles
      .map((role) => {
        const info = STAFF_ROLE_INFO[role];
        const unlocked = !info.requiredTech || snap.unlockedTech.includes(info.requiredTech);
        const canHire = unlocked && snap.funds >= info.hireCost;
        return `
          <div class="card ${!unlocked ? 'locked' : ''}">
            <div class="card-head">
              <strong>Hire ${info.label}</strong>
              <span class="price">$${info.hireCost}</span>
            </div>
            <div class="card-sub">${info.perkSummary}</div>
            <div class="card-meta">Wage: $${info.wagePerLeg}/leg</div>
            <button type="button" class="primary-btn" data-hire-role="${role}" ${!canHire ? 'disabled' : ''}>
              ${unlocked ? `Hire ${info.label}` : 'Unlock Required'}
            </button>
          </div>`;
      })
      .join('');

    const roomOptions = snap.rooms
      .map((r) => `<option value="${r.id}">Room ${r.code} — ${ROOM_CATALOG[r.typeId].name} (Deck ${r.z + 1})</option>`)
      .join('');

    const roster =
      snap.staff.length === 0
        ? `<div class="hint">No crew hired yet.</div>`
        : snap.staff
            .map((member) => {
              const assignedRoom = snap.rooms.find((r) => r.id === member.assignedRoomId);
              const activeRoom = snap.rooms.find((r) => r.id === member.activeRoomId);
              const badge = assignedRoom
                ? `<span class="pill micro-pill">★ Hands-On +30% (${assignedRoom.code})</span>`
                : snap.smartManagerEnabled
                  ? `<span class="pill ok-pill">Smart Auto${activeRoom ? ` → ${activeRoom.code}` : ''}</span>`
                  : `<span class="pill warn-pill">Unassigned (35%)</span>`;

              const optionsWithSelected =
                `<option value="" ${member.assignedRoomId === null ? 'selected' : ''}>${snap.smartManagerEnabled ? 'Auto (Smart Manager)' : 'Unassigned (Roam)'}</option>` +
                roomOptions.replace(
                  `value="${member.assignedRoomId}"`,
                  `value="${member.assignedRoomId}" selected`
                );

              return `
                <div class="card staff-card">
                  <div class="card-head">
                    <strong>${member.name}</strong>
                    <span class="card-meta">${STAFF_ROLE_INFO[member.role].label} · $${member.wagePerLeg}/leg</span>
                  </div>
                  <div class="row space-between">
                    ${badge}
                    ${member.tipsEarned > 0 ? `<span class="tip-badge">Tips: $${member.tipsEarned}</span>` : ''}
                  </div>
                  <label class="assign-label">
                    Station:
                    <select data-assign-staff="${member.id}">${optionsWithSelected}</select>
                  </label>
                  <button type="button" class="danger-link" data-fire-staff="${member.id}">Release Crew</button>
                </div>`;
            })
            .join('');

    return `
      <div class="panel-section">
        <h3>Management Mode</h3>
        ${smBanner}
      </div>
      <div class="panel-section">
        <h3>Crew Roster (${snap.staff.length} / ${snap.staffCapacity} Staff Cabin bunks)</h3>
        ${snap.staff.length >= snap.staffCapacity ? `<div class="card-req">Crew quarters full! Zone another Staff Cabin (+2 crew bunks) in Build tab to hire more.</div>` : ''}
        <div class="card-list">${roster}</div>
      </div>
      <div class="panel-section">
        <h3>Recruit Crew</h3>
        <div class="card-list">${hireButtons}</div>
      </div>
    `;
  }

  private portsTabHtml(snap: SimSnapshot): string {
    const inDrydock = snap.phase === 'drydock';

    // Build stylized SVG maritime route map
    const routePoints = [
      { x: HOME_PORT.mapX, y: HOME_PORT.mapY },
      ...snap.selectedRoute
        .map((id) => getPortById(id))
        .filter((p): p is NonNullable<typeof p> => Boolean(p))
        .map((p) => ({ x: p.mapX, y: p.mapY })),
      { x: HOME_PORT.mapX, y: HOME_PORT.mapY },
    ];
    const polyPts = routePoints.map((p) => `${p.x},${p.y}`).join(' ');

    const portNodesSvg = PORT_CATALOG.map((p) => {
      const unlocked = snap.stars >= p.minStars && snap.voyageNumber >= p.minVoyages;
      const stopIdx = snap.selectedRoute.indexOf(p.id);
      const selected = stopIdx >= 0;
      const fill = !unlocked ? '#405064' : selected ? '#ffd54f' : '#4fc3f7';
      return `
        <g class="map-node ${unlocked ? 'unlocked' : 'locked'}" data-map-port="${p.id}">
          <circle cx="${p.mapX}" cy="${p.mapY}" r="${selected ? 4.4 : 3.2}" fill="${fill}" stroke="#0b1420" stroke-width="1.2" />
          ${selected ? `<text x="${p.mapX}" y="${p.mapY + 1.4}" text-anchor="middle" font-size="3.4" font-weight="700" fill="#0b1420">${stopIdx + 1}</text>` : ''}
          <text x="${p.mapX}" y="${p.mapY - 5.2}" text-anchor="middle" font-size="3.5" fill="${unlocked ? '#e8eef4' : '#6c7e93'}">${p.name.split(' ')[0]}</text>
        </g>`;
    }).join('');

    const portCards = PORT_CATALOG.map((p) => {
      const unlocked = snap.stars >= p.minStars && snap.voyageNumber >= p.minVoyages;
      const stopIdx = snap.selectedRoute.indexOf(p.id);
      const selected = stopIdx >= 0;
      return `
        <button type="button" class="card clickable ${selected ? 'selected' : ''} ${!unlocked ? 'locked' : ''}"
          data-toggle-port="${p.id}" ${!unlocked || !inDrydock ? 'disabled' : ''}>
          <div class="card-head">
            <strong>${selected ? `#${stopIdx + 1} ` : ''}${p.name}</strong>
            <span class="price">${unlocked ? `×${p.ticketMultiplier.toFixed(2)} fares` : `${p.minStars}★ / ${p.minVoyages}v`}</span>
          </div>
          <div class="card-meta">${p.crowdType} · Fee $${p.portFee} · Chaos ${'☠'.repeat(p.chaosRating)}</div>
          <div class="card-sub">${p.description}</div>
        </button>`;
    }).join('');

    const flagCards = FLAG_ORDER.map((flagId) => {
      const f = FLAG_CATALOG[flagId];
      const owned = snap.ownedFlags.includes(flagId);
      const active = snap.activeFlag === flagId;
      const canSwapNow = inDrydock || snap.canHotSwapFlags;
      const statsText = [
        f.wageMultiplier < 1 ? `${Math.round((1 - f.wageMultiplier) * 100)}% cheaper wages` : 'Standard wages',
        f.portFeeMultiplier < 1 ? `${Math.round((1 - f.portFeeMultiplier) * 100)}% lower port fees` : null,
        f.intlSpendBonus > 0 ? `+${Math.round(f.intlSpendBonus * 100)}% Intl Waters spend` : null,
        f.heatPerLeg > 0 ? `+${f.heatPerLeg} Heat/leg` : `${f.heatPerLeg} Heat/leg`,
      ]
        .filter(Boolean)
        .join(' · ');

      if (!owned) {
        const canBuy = snap.funds >= f.unlockCost;
        return `
          <div class="card">
            <div class="card-head">
              <strong>${f.emoji} ${f.name}</strong>
              <span class="price">$${f.unlockCost}</span>
            </div>
            <div class="card-meta">${statsText}</div>
            <div class="card-sub">${f.description}</div>
            <button type="button" class="primary-btn" data-buy-flag="${flagId}" ${!canBuy ? 'disabled' : ''}>Register Flag ($${f.unlockCost})</button>
          </div>`;
      }

      return `
        <div class="card ${active ? 'selected' : ''}">
          <div class="card-head">
            <strong>${f.emoji} ${f.name}</strong>
            ${active ? '<span class="pill ok-pill">FLYING</span>' : `<button type="button" data-hoist-flag="${flagId}" ${!canSwapNow ? 'disabled' : ''}>${inDrydock ? 'Hoist' : 'Hot-Swap'}</button>`}
          </div>
          <div class="card-meta">${statsText}</div>
          <div class="card-sub">${f.description}</div>
        </div>`;
    }).join('');

    const lengthCards = CRUISE_LENGTH_ORDER.map((id) => {
      const def = CRUISE_LENGTHS[id];
      const unlocked = snap.unlockedCruiseLengths.includes(id);
      const selected = snap.selectedCruiseLength === id;
      const reqOk = snap.stars >= def.minStars && snap.voyageNumber >= def.minVoyages;

      if (!unlocked) {
        const canBuy = reqOk && snap.funds >= def.unlockCost;
        return `
          <div class="card ${!reqOk ? 'locked' : id === 'perpetual' ? 'refit-card' : ''}">
            <div class="card-head">
              <strong>${def.name}</strong>
              <span class="price">$${def.unlockCost.toLocaleString()}</span>
            </div>
            <div class="card-meta">×${def.fareMultiplier.toFixed(2)} fares · ${def.days === null ? '∞ Endless until Return to Dock' : `${def.days} day run`}</div>
            <div class="card-sub">${def.description}</div>
            ${
              !reqOk
                ? `<div class="card-req">Requires ${def.minStars}★ & ${def.minVoyages} voyage(s)</div>`
                : `<button type="button" class="primary-btn" data-buy-length="${id}" ${!canBuy ? 'disabled' : ''}>Unlock Endurance ($${def.unlockCost.toLocaleString()})</button>`
            }
          </div>`;
      }

      return `
        <button type="button" class="card clickable ${selected ? 'selected' : ''}" data-select-length="${id}" ${!inDrydock ? 'disabled' : ''}>
          <div class="card-head">
            <strong>${def.name}</strong>
            ${selected ? '<span class="pill ok-pill">ACTIVE</span>' : `<span class="price">×${def.fareMultiplier.toFixed(2)} fares</span>`}
          </div>
          <div class="card-sub">${def.description}</div>
        </button>`;
    }).join('');

    return `
      <div class="panel-section">
        <h3>Cruise Duration & Perpetual Endgame</h3>
        <div class="card-list">${lengthCards}</div>
      </div>

      <div class="panel-section">
        <h3>Ship Registry & False Flags · Maritime Heat: ${snap.maritimeHeat}/100</h3>
        <p class="hint">
          ${snap.canHotSwapFlags ? 'Velcro Flag Locker active! Swap flags mid-voyage (fly legit at port, flip offshore in International Waters).' : 'Buy a Flag of Convenience to dodge fees & boost offshore casinos — or unlock Velcro Flag Locker to hot-swap mid-voyage!'}
        </p>
        <div class="card-list">${flagCards}</div>
      </div>

      <div class="panel-section">
        <h3>Voyage Itinerary (${snap.selectedRoute.length} / ${snap.maxRouteStops} stops)</h3>
        <div class="route-map-wrap">
          <svg viewBox="0 0 100 90" class="route-map">
            <rect x="0" y="0" width="100" height="90" fill="#0c1b2a" rx="4" />
            <path d="M 0,18 Q 22,12 18,44 T 10,85 L 0,90 Z" fill="#1b332d" opacity="0.85" />
            <circle cx="66" cy="36" r="6" fill="#1e3b34" opacity="0.7" />
            <circle cx="80" cy="72" r="5" fill="#1e3b34" opacity="0.7" />
            <polyline points="${polyPts}" fill="none" stroke="#ffd54f" stroke-width="1.3" stroke-dasharray="2.5 2" opacity="0.85" />
            <circle cx="${HOME_PORT.mapX}" cy="${HOME_PORT.mapY}" r="3.6" fill="#6bcf8e" stroke="#0b1420" stroke-width="1.2" />
            <text x="${HOME_PORT.mapX}" y="${HOME_PORT.mapY + 8}" text-anchor="middle" font-size="3.4" fill="#6bcf8e">Home Pier</text>
            ${portNodesSvg}
          </svg>
        </div>
        <p class="hint">
          ${snap.maxRouteStops === 1 ? 'Early game: 1 port per voyage. Unlock Multi-Port Itinerary later to chain stops!' : `Multi-Port active! Click up to ${snap.maxRouteStops} ports to chain your route.`}
        </p>
        <div class="card-list">${portCards}</div>
      </div>
    `;
  }

  private bindDynamicSidebarHandlers(container: HTMLElement, snap: SimSnapshot): void {
    container.querySelector('#dyn-deck-down')?.addEventListener('click', () => this.bridge.onDeckDown());
    container.querySelector('#dyn-deck-up')?.addEventListener('click', () => this.bridge.onDeckUp());

    container.querySelectorAll<HTMLElement>('[data-tool]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.tool as HudToolMode;
        this.toolMode = mode;
        this.bridge.onSelectTool(mode);
        this.forceRefresh();
      });
    });

    container.querySelectorAll<HTMLElement>('[data-build-room]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const roomType = btn.dataset.buildRoom as RoomTypeId;
        this.toolMode = 'build';
        this.selectedBuildRoom = roomType;
        this.bridge.onSelectTool('build', roomType);
        this.forceRefresh();
      });
    });

    container.querySelector('[data-widen-hull]')?.addEventListener('click', () => {
      const res = this.sim.widenVesselHull();
      if (!res.ok && res.message) this.showToast(res.message, 'err');
      else this.showToast('Hull widened!', 'ok');
    });

    container.querySelector('[data-stamp-deck]')?.addEventListener('click', () => {
      const res = this.sim.stampVesselDeck();
      if (!res.ok && res.message) this.showToast(res.message, 'err');
      else this.showToast('New deck stamped!', 'ok');
    });

    container.querySelectorAll<HTMLElement>('[data-upgrade-vessel]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const res = this.sim.upgradeVesselClass(btn.dataset.upgradeVessel as VesselClassId);
        if (!res.ok && res.message) this.showToast(res.message, 'err');
        else this.showToast('New Vessel Class commissioned!', 'ok');
      });
    });

    container.querySelectorAll<HTMLElement>('[data-take-loan]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const res = this.sim.takeLoan(btn.dataset.takeLoan!);
        if (!res.ok && res.message) this.showToast(res.message, 'err');
        else this.showToast('Loan funded! Balance the sheet on voyages.', 'ok');
      });
    });

    container.querySelectorAll<HTMLElement>('[data-pay-debt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const res = this.sim.payDownDebt(Number(btn.dataset.payDebt));
        if (!res.ok && res.message) this.showToast(res.message, 'err');
      });
    });

    container.querySelectorAll<HTMLElement>('[data-unlock-tech]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const res = this.sim.unlockTech(btn.dataset.unlockTech as Parameters<GameSim['unlockTech']>[0]);
        if (!res.ok && res.message) this.showToast(res.message, 'err');
        else this.showToast('Unlock purchased!', 'ok');
      });
    });

    container.querySelector('#dyn-toggle-sm')?.addEventListener('click', () => {
      this.sim.toggleSmartManager();
    });

    container.querySelectorAll<HTMLElement>('[data-hire-role]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const res = this.sim.hireStaff(btn.dataset.hireRole as StaffRole);
        if (!res.ok && res.message) this.showToast(res.message, 'err');
      });
    });

    container.querySelectorAll<HTMLSelectElement>('[data-assign-staff]').forEach((sel) => {
      sel.addEventListener('change', () => {
        const staffId = sel.dataset.assignStaff!;
        this.sim.assignStaffToRoom(staffId, sel.value ? sel.value : null);
      });
    });

    container.querySelectorAll<HTMLElement>('[data-fire-staff]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.sim.fireStaff(btn.dataset.fireStaff!);
      });
    });

    const onPortToggle = (portId: string) => {
      if (snap.phase !== 'drydock') return;
      const res = this.sim.toggleRoutePort(portId);
      if (!res.ok && res.message) this.showToast(res.message, 'err');
    };

    container.querySelectorAll<HTMLElement>('[data-toggle-port]').forEach((btn) => {
      btn.addEventListener('click', () => onPortToggle(btn.dataset.togglePort!));
    });
    container.querySelectorAll<SVGElement>('[data-map-port]').forEach((node) => {
      node.addEventListener('click', () => onPortToggle(node.dataset.mapPort!));
    });
    container.querySelectorAll<HTMLElement>('[data-buy-flag]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const res = this.sim.buyFlag(btn.dataset.buyFlag as FlagId);
        if (!res.ok && res.message) this.showToast(res.message, 'err');
      });
    });
    container.querySelectorAll<HTMLElement>('[data-hoist-flag]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const res = this.sim.hoistFlag(btn.dataset.hoistFlag as FlagId);
        if (!res.ok && res.message) this.showToast(res.message, 'err');
      });
    });
    container.querySelectorAll<HTMLElement>('[data-buy-length]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const res = this.sim.buyCruiseLength(btn.dataset.buyLength as CruiseLengthId);
        if (!res.ok && res.message) this.showToast(res.message, 'err');
      });
    });
    container.querySelectorAll<HTMLElement>('[data-select-length]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const res = this.sim.selectCruiseLength(btn.dataset.selectLength as CruiseLengthId);
        if (!res.ok && res.message) this.showToast(res.message, 'err');
      });
    });
  }

  private renderLogTicker(snap: SimSnapshot): void {
    const topId = snap.logs[0]?.id ?? 0;
    if (topId === this.lastTopLogId) return;
    this.lastTopLogId = topId;
    const list = document.getElementById('captain-log-list');
    if (!list) return;
    list.innerHTML = snap.logs
      .slice(0, 7)
      .map((entry) => `<div class="log-entry ${entry.tone}">${entry.text}</div>`)
      .join('');
  }

  private renderModals(snap: SimSnapshot): void {
    const overlay = document.getElementById('modal-overlay');
    if (!overlay) return;

    const modalKey = snap.activeEvent
      ? `event:${snap.activeEvent.def.id}:${snap.activeEvent.triggeredAtLeg}`
      : snap.phase === 'docked' && snap.lastSummary
        ? `docked:${snap.lastSummary.voyageNumber}`
        : 'none';

    if (modalKey === this.lastModalKey) return;
    this.lastModalKey = modalKey;

    if (snap.activeEvent) {
      const { def, portName } = snap.activeEvent;
      const choicesHtml = def.choices
        .map((choice) => {
          const available = this.sim.isChoiceAvailable(choice);
          const lockReason = !available
            ? choice.requiresRoom
              ? `Requires ${ROOM_CATALOG[choice.requiresRoom].name}`
              : choice.requiresTech
                ? `Requires Smart Manager`
                : choice.requiresRole
                  ? `Requires ${STAFF_ROLE_INFO[choice.requiresRole].label}`
                  : choice.requiresOwnedFlag
                    ? `Requires ${FLAG_CATALOG[choice.requiresOwnedFlag].name}`
                    : 'Locked'
            : '';
          return `
            <button type="button" class="choice-btn ${!available ? 'locked-choice' : ''}" data-choice-id="${choice.id}" ${!available ? 'disabled' : ''}>
              <div class="choice-title">${choice.label} ${lockReason ? `<span class="pill locked-pill">${lockReason}</span>` : ''}</div>
              <div class="choice-sub">${choice.sublabel}</div>
            </button>`;
        })
        .join('');

      overlay.className = 'modal-overlay open';
      overlay.innerHTML = `
        <div class="modal-card severity-${def.severity}">
          <div class="modal-badges">
            <span class="sev-badge ${def.severity}">${def.badge}</span>
            <span class="source-badge">Triggered by: ${def.triggerSource} · Near ${portName}</span>
          </div>
          <h2>${def.title}</h2>
          <p class="modal-body">${def.body}</p>
          <div class="choice-list">${choicesHtml}</div>
        </div>`;

      overlay.querySelectorAll<HTMLElement>('[data-choice-id]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.sim.resolveEventChoice(btn.dataset.choiceId!);
        });
      });
      return;
    }

    if (snap.phase === 'docked' && snap.lastSummary) {
      const s = snap.lastSummary;
      const hintsHtml =
        s.newlyUnlockedHints.length > 0
          ? `<div class="unlock-callout">${s.newlyUnlockedHints.map((h) => `<div>★ ${h}</div>`).join('')}</div>`
          : '';
      overlay.className = 'modal-overlay open';
      overlay.innerHTML = `
        <div class="modal-card debrief-card">
          <div class="modal-badges">
            <span class="sev-badge funny">${s.wasPerpetual ? `∞ PERPETUAL CASINO · ${s.daysAtSea} DAYS` : `VOYAGE #${s.voyageNumber} · ${s.daysAtSea} DAY(S)${s.returnedEarly ? ' · EARLY DOCK' : ''}`}</span>
            <span class="source-badge">${s.routeNames.join(' → ')} · ${s.passengers} Passengers</span>
          </div>
          <h2>Returned to Pier 9 Drydock</h2>
          ${hintsHtml}
          <div class="ledger">
            <div><span>Ticket Fares</span><span class="pos">+$${s.ticketRevenue.toLocaleString()}</span></div>
            <div><span>Onboard Spend (Food & Casino)</span><span class="pos">+$${s.onboardRevenue.toLocaleString()}</span></div>
            <div><span>Hands-On Micro Tips</span><span class="pos">+$${s.microTips.toLocaleString()}</span></div>
            <div><span>Story Events +/-</span><span class="${s.eventFundsDelta >= 0 ? 'pos' : 'neg'}">${s.eventFundsDelta >= 0 ? '+' : ''}$${s.eventFundsDelta.toLocaleString()}</span></div>
            <div><span>Port Fees</span><span class="neg">-$${s.portFees.toLocaleString()}</span></div>
            <div><span>Room Upkeep</span><span class="neg">-$${s.roomUpkeep.toLocaleString()}</span></div>
            <div><span>Crew Wages</span><span class="neg">-$${s.staffWages.toLocaleString()}</span></div>
            ${s.loanPayments > 0 ? `<div><span>Bank Loan Payments</span><span class="neg">-$${s.loanPayments.toLocaleString()}</span></div>` : ''}
            <div class="ledger-total">
              <span>Net Voyage Profit</span>
              <span class="${s.netProfit >= 0 ? 'pos' : 'neg'}">${s.netProfit >= 0 ? '+' : ''}$${s.netProfit.toLocaleString()}</span>
            </div>
          </div>
          <div class="debrief-meta">
            Avg Happiness: <strong>${s.avgHappiness}%</strong> · Avg Health: <strong>${s.avgHealth}%</strong> · Reputation: <strong>${s.reputationDelta >= 0 ? '+' : ''}${s.reputationDelta}</strong>
          </div>
          ${s.eventsFaced.length > 0 ? `<div class="hint">Incidents survived: ${s.eventsFaced.join(' · ')}</div>` : ''}
          <button type="button" class="primary-btn big-cta" id="btn-return-drydock">Enter Drydock & Upgrade Ship</button>
        </div>`;

      overlay.querySelector('#btn-return-drydock')?.addEventListener('click', () => {
        this.sim.returnToDrydock();
      });
      return;
    }

    overlay.className = 'modal-overlay';
    overlay.innerHTML = '';
  }
}
