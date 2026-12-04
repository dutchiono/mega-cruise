import { ACHIEVEMENT_CATALOG } from '@/sim/data/achievements';
import {
  CRUISE_LENGTH_ORDER,
  CRUISE_LENGTHS,
  ROOM_CATALOG,
  STAFF_ROLE_INFO,
  TECH_CATALOG,
} from '@/sim/data/catalog';
import { FLAG_CATALOG, FLAG_ORDER } from '@/sim/data/flags';
import { getPortById, HOME_PORT, PORT_CATALOG } from '@/sim/data/ports';
import { LOAN_OFFERS, VESSEL_CLASSES, VESSEL_ORDER } from '@/sim/data/vessels';
import { GameSim } from '@/sim/GameSim';
import {
  CruiseLengthId,
  FlagId,
  RoomTypeId,
  SimSnapshot,
  StaffRole,
  VesselClassId,
} from '@/sim/types';

export type HudToolMode = 'select' | 'wall' | 'build' | 'demolish';
type TopMenuId = 'shipyard' | 'finance' | 'flags' | 'milestones';
type BottomMenuId =
  | 'cabins'
  | 'food'
  | 'fun'
  | 'ops'
  | 'crew'
  | 'voyage'
  | 'unlocks'
  | 'achievements'
  | 'log';

const ROOM_GROUPS: Record<'cabins' | 'food' | 'fun' | 'ops', { title: string; sub: string; ids: RoomTypeId[] }> = {
  cabins: {
    title: 'Cabins & Crew Quarters (Drag Zone → Upgrade In-Place!)',
    sub: 'Drag any rectangle to zone a cabin. Click any zoned cabin later to upgrade Single → Double → Deluxe Suite in-place!',
    ids: ['bunk', 'staff_cabin'],
  },
  food: {
    title: 'Food Areas (Drag Zone → Upgrade In-Place!)',
    sub: 'Start with a Hotdog Shack (2 pax/cell), then click the zone to upgrade → Seafood Buffet → Michelin Restaurant!',
    ids: ['snack'],
  },
  fun: {
    title: 'Entertainment & Pools (Drag Zone → Upgrade In-Place!)',
    sub: 'Zone an Entertainment floor (Slot Floor → Blackjack → Grand Theater) or add an open-air Lido Pool Deck.',
    ids: ['slots', 'pool'],
  },
  ops: {
    title: 'Utilities & Ship Ops (Per-Cell Coverage)',
    sub: 'Keep plumbing, medical bays, and security scaled up as passenger count grows.',
    ids: ['toilet', 'medbay', 'brig'],
  },
};

export interface HudBridge {
  getDeckInfo: () => { activeDeck: number; deckCount: number; width: number; height: number };
  onDeckUp: () => void;
  onDeckDown: () => void;
  onSelectTool: (mode: HudToolMode, roomType?: RoomTypeId) => void;
  getSelectedCell: () => { x: number; y: number } | null;
}

export class SimHud {
  private openTopMenu: TopMenuId | null = null;
  private openBottomMenu: BottomMenuId | null = null;
  private toolMode: HudToolMode = 'select';
  private selectedBuildRoom: RoomTypeId = 'bunk';

  private lastSnap: SimSnapshot | null = null;
  private lastDrawerSig = '';
  private lastLeftRailSig = '';
  private lastInspectorSig = '';
  private lastModalKey = '';
  private lastTopLogId = -1;
  private lastAchievementSeq = 0;
  private domTextCache = new Map<string, string>();
  private toastTimeout: number | null = null;
  private achTimeout: number | null = null;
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
    if (this.achTimeout !== null) window.clearTimeout(this.achTimeout);
  }

  closeMenus(): boolean {
    if (!this.openTopMenu && !this.openBottomMenu) return false;
    this.openTopMenu = null;
    this.openBottomMenu = null;
    this.lastDrawerSig = '';
    if (this.lastSnap) this.render(this.lastSnap);
    return true;
  }

  setToolState(mode: HudToolMode, roomType?: RoomTypeId): void {
    this.toolMode = mode;
    if (roomType) this.selectedBuildRoom = roomType;
    this.lastDrawerSig = '';
    this.lastInspectorSig = '';
    if (this.lastSnap) this.render(this.lastSnap);
  }

  forceRefresh(): void {
    this.lastDrawerSig = '';
    this.lastInspectorSig = '';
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

  private toggleTopMenu(menu: TopMenuId): void {
    this.openBottomMenu = null;
    this.openTopMenu = this.openTopMenu === menu ? null : menu;
    this.lastDrawerSig = '';
    if (this.lastSnap) this.render(this.lastSnap);
  }

  private toggleBottomMenu(menu: BottomMenuId): void {
    this.openTopMenu = null;
    this.openBottomMenu = this.openBottomMenu === menu ? null : menu;
    this.lastDrawerSig = '';
    if (this.lastSnap) this.render(this.lastSnap);
  }

  private wireStaticControls(): void {
    const { signal } = this.abort;

    // Top bar popover menu buttons
    document.getElementById('top-btn-shipyard')?.addEventListener('click', () => this.toggleTopMenu('shipyard'), { signal });
    document.getElementById('top-btn-finance')?.addEventListener('click', () => this.toggleTopMenu('finance'), { signal });
    document.getElementById('top-btn-flags')?.addEventListener('click', () => this.toggleTopMenu('flags'), { signal });
    document.getElementById('top-btn-milestones')?.addEventListener('click', () => this.toggleTopMenu('milestones'), { signal });

    // Bottom dock tools & deck switcher
    document.getElementById('dock-tool-select')?.addEventListener('click', () => {
      this.toolMode = 'select';
      this.bridge.onSelectTool('select');
      this.forceRefresh();
    }, { signal });

    document.getElementById('dock-tool-wall')?.addEventListener('click', () => {
      this.toolMode = 'wall';
      this.openTopMenu = null;
      this.openBottomMenu = null;
      this.bridge.onSelectTool('wall');
      this.forceRefresh();
    }, { signal });

    document.getElementById('dock-tool-demolish')?.addEventListener('click', () => {
      this.toolMode = 'demolish';
      this.openTopMenu = null;
      this.openBottomMenu = null;
      this.bridge.onSelectTool('demolish');
      this.forceRefresh();
    }, { signal });

    document.getElementById('dock-deck-down')?.addEventListener('click', () => this.bridge.onDeckDown(), { signal });
    document.getElementById('dock-deck-up')?.addEventListener('click', () => this.bridge.onDeckUp(), { signal });

    // Bottom dock submenu category buttons
    document.querySelectorAll<HTMLElement>('[data-bottom-menu]').forEach((btn) => {
      btn.addEventListener(
        'click',
        () => this.toggleBottomMenu(btn.dataset.bottomMenu as BottomMenuId),
        { signal }
      );
    });

    // Voyage controls
    document.getElementById('btn-sail')?.addEventListener(
      'click',
      () => {
        this.openTopMenu = null;
        this.openBottomMenu = null;
        const res = this.sim.startVoyage();
        if (!res.ok && res.message) this.showToast(res.message, 'err');
      },
      { signal }
    );

    document.getElementById('btn-return-now')?.addEventListener('click', () => this.sim.returnToDockNow(), { signal });
    document.getElementById('btn-speed-0')?.addEventListener('click', () => this.sim.setSpeed(0), { signal });
    document.getElementById('btn-speed-1')?.addEventListener('click', () => this.sim.setSpeed(1), { signal });
    document.getElementById('btn-speed-2')?.addEventListener('click', () => this.sim.setSpeed(2), { signal });

    // Collapsible Left Progression Rail
    const setRailCollapsed = (collapsed: boolean) => {
      document.getElementById('left-rail')?.classList.toggle('collapsed', collapsed);
      const fab = document.getElementById('btn-expand-rail');
      if (fab) fab.style.display = collapsed ? 'inline-flex' : 'none';
    };
    document.getElementById('btn-toggle-rail')?.addEventListener('click', () => setRailCollapsed(true), { signal });
    document.getElementById('btn-expand-rail')?.addEventListener('click', () => setRailCollapsed(false), { signal });
  }

  private setTextCached(id: string, text: string): void {
    if (this.domTextCache.get(id) === text) return;
    this.domTextCache.set(id, text);
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  }

  private render(snap: SimSnapshot): void {
    this.lastSnap = snap;
    this.renderTopBar(snap);
    this.renderVoyageTracker(snap);
    this.renderBottomDockChrome(snap);
    this.renderLiveTicker(snap);
    this.renderRoomInspector(snap);
    this.renderAchievementBanner(snap);
    this.renderModals(snap);

    const railSig = JSON.stringify({
      phase: snap.phase,
      vessel: snap.vesselClassId,
      hull: `${snap.hullWidth}x${snap.hullHeight}x${snap.deckCount}`,
      cap: `${snap.capacity}/${snap.maxCapacity}`,
      sc: snap.serviceCapacity,
      staff: `${snap.staff.length}/${snap.staffCapacity}`,
      funds: Math.floor(snap.funds / 10),
      stars: snap.stars,
      voyage: snap.voyageNumber,
      tech: snap.unlockedTech,
      ms: snap.milestones.filter((m) => m.completed).length,
      ach: snap.unlockedAchievements.length,
      rooms: snap.rooms.map((r) => `${r.id}:${r.typeId}`).join(','),
    });
    if (railSig !== this.lastLeftRailSig) {
      this.lastLeftRailSig = railSig;
      this.renderLeftRail(snap);
    }

    const deck = this.bridge.getDeckInfo();
    const drawerSig = JSON.stringify({
      top: this.openTopMenu,
      bottom: this.openBottomMenu,
      phase: snap.phase,
      tool: this.toolMode,
      buildRoom: this.selectedBuildRoom,
      deck,
      stars: snap.stars,
      voyage: snap.voyageNumber,
      vessel: snap.vesselClassId,
      hull: `${snap.hullWidth}x${snap.hullHeight}x${snap.deckCount}`,
      funds: Math.floor(snap.funds / 10),
      debt: Math.floor(snap.debtBalance / 10),
      sm: `${snap.smartManagerUnlocked}:${snap.smartManagerEnabled}`,
      route: snap.selectedRoute,
      len: `${snap.selectedCruiseLength}:${snap.unlockedCruiseLengths.join(',')}`,
      flag: `${snap.activeFlag}:${snap.ownedFlags.join(',')}:${snap.canHotSwapFlags}:${Math.floor(snap.maritimeHeat / 5)}`,
      tech: snap.unlockedTech,
      ms: snap.milestones.filter((m) => m.completed).length,
      staff: snap.staff.map((s) => `${s.id}:${s.assignedRoomId}:${s.activeRoomId}:${s.tipsEarned}`),
      rooms: snap.rooms.map((r) => `${r.id}:${r.typeId}:${r.code}:${r.cells.length}:${r.broken ? 1 : 0}`),
      logTop: snap.logs[0]?.id ?? 0,
    });

    if (drawerSig !== this.lastDrawerSig) {
      this.lastDrawerSig = drawerSig;
      this.renderDrawers(snap);
    }
  }

  private renderTopBar(snap: SimSnapshot): void {
    this.setTextCached('top-ship-class', `${'★'.repeat(snap.stars)} ${snap.shipClassName}`);
    this.setTextCached('top-funds', `$${snap.funds.toLocaleString()}`);
    this.setTextCached(
      'top-passengers',
      snap.phase === 'sailing'
        ? `${snap.passengers}/${snap.capacity} aboard`
        : `${snap.capacity}/${snap.maxCapacity} berths`
    );
    this.setTextCached('top-rep', `· Rep ${snap.reputation}`);

    const debtTag = document.getElementById('top-debt-tag');
    if (debtTag) {
      if (snap.debtBalance > 0) {
        debtTag.style.display = 'inline-block';
        this.setTextCached('top-debt-tag', `-$${snap.debtBalance.toLocaleString()}`);
      } else {
        debtTag.style.display = 'none';
      }
    }

    const flagDef = FLAG_CATALOG[snap.activeFlag];
    const flagText = `${flagDef.emoji} ${flagDef.shortName}${snap.maritimeHeat > 0 ? ` 🔥${snap.maritimeHeat}` : ''}`;
    this.setTextCached('top-flag-pill', flagText);

    const intlPill = document.getElementById('top-intl-pill');
    if (intlPill) intlPill.style.display = snap.inInternationalWaters ? 'inline-flex' : 'none';

    const topMap: Record<TopMenuId, string> = {
      shipyard: 'top-btn-shipyard',
      finance: 'top-btn-finance',
      flags: 'top-btn-flags',
      milestones: 'top-btn-milestones',
    };
    (Object.keys(topMap) as TopMenuId[]).forEach((k) => {
      document.getElementById(topMap[k])?.classList.toggle('open', this.openTopMenu === k);
    });

    const phaseEl = document.getElementById('top-phase-pill');
    if (phaseEl) {
      let phaseText = '';
      let phaseCls = 'phase-pill drydock';
      if (snap.phase === 'drydock') {
        phaseText = `DRYDOCK`;
      } else if (snap.phase === 'sailing') {
        phaseCls = 'phase-pill sailing';
        phaseText = snap.isPerpetualVoyage ? `∞ Day ${snap.cruiseDay}` : `Day ${snap.cruiseDay}`;
      } else {
        phaseCls = 'phase-pill docked';
        phaseText = `DOCKED`;
      }
      this.setTextCached('top-phase-pill', phaseText);
      if (phaseEl.className !== phaseCls) phaseEl.className = phaseCls;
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
      this.setTextCached('btn-return-now', snap.isPerpetualVoyage ? '⚓ End & Dock' : '⚓ Return to Dock');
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
    this.setTextCached(`${prefix}-val`, `${val}%`);
    const fill = document.getElementById(`${prefix}-fill`);
    if (fill) {
      const w = `${val}%`;
      if (fill.style.width !== w) fill.style.width = w;
      const cls = val < 35 ? 'need-fill crit' : val < 60 ? 'need-fill warn' : 'need-fill good';
      if (fill.className !== cls) fill.className = cls;
    }
  }

  private renderBottomDockChrome(snap: SimSnapshot): void {
    const deck = this.bridge.getDeckInfo();
    this.setTextCached('dock-deck-num', `Deck ${deck.activeDeck + 1}/${deck.deckCount}`);
    this.setTextCached('dock-deck-size', `${deck.width}×${deck.height}`);

    document.getElementById('dock-tool-select')?.classList.toggle('active', this.toolMode === 'select');
    document.getElementById('dock-tool-wall')?.classList.toggle('active', this.toolMode === 'wall');
    const demBtn = document.getElementById('dock-tool-demolish') as HTMLButtonElement | null;
    if (demBtn) {
      demBtn.classList.toggle('active', this.toolMode === 'demolish');
      demBtn.disabled = false;
    }

    document.querySelectorAll<HTMLElement>('[data-bottom-menu]').forEach((btn) => {
      const id = btn.dataset.bottomMenu as BottomMenuId;
      btn.classList.toggle('open', this.openBottomMenu === id);
    });

    // Badges on Unlocks & Crew buttons
    const affordableUnlocks = TECH_CATALOG.filter(
      (t) =>
        !snap.unlockedTech.includes(t.id) &&
        snap.voyageNumber >= t.minVoyages &&
        snap.stars >= t.minStars &&
        snap.funds >= t.cost
    ).length;
    const uBadge = document.getElementById('badge-unlocks');
    if (uBadge) {
      uBadge.style.display = affordableUnlocks > 0 ? 'inline-flex' : 'none';
      this.setTextCached('badge-unlocks', String(affordableUnlocks));
    }

    const cBadge = document.getElementById('badge-crew');
    if (cBadge) {
      cBadge.style.display = 'inline-flex';
      this.setTextCached('badge-crew', `${snap.staff.length}/${snap.staffCapacity}`);
    }

    const aBadge = document.getElementById('badge-awards');
    if (aBadge) {
      aBadge.style.display = 'inline-flex';
      this.setTextCached('badge-awards', `${snap.unlockedAchievements.length}/${ACHIEVEMENT_CATALOG.length}`);
    }

    // Active tool floating indicator pill (shows when actively zoning, placing walls, or clearing)
    const pill = document.getElementById('active-tool-pill');
    if (pill) {
      if (this.toolMode === 'build') {
        const def = ROOM_CATALOG[this.selectedBuildRoom];
        const rule =
          def.staffCapacity > 0
            ? `+${def.staffCapacity} crew/room`
            : def.countMode === 'per_room'
              ? `+${def.capacity} pax/room`
              : `${def.servePerCell} pax/cell`;
        pill.className = 'active-tool-pill visible';
        this.setTextCached(
          'active-tool-pill',
          `Zoning: ${def.name} ($${def.cost} · ${rule}) — click or drag rectangle · Esc to finish`
        );
      } else if (this.toolMode === 'wall') {
        pill.className = 'active-tool-pill visible';
        this.setTextCached('active-tool-pill', 'Wall Tool — click start & end for straight wall · Shift+click wall (or use Clear) to delete');
      } else if (this.toolMode === 'demolish') {
        pill.className = 'active-tool-pill visible';
        this.setTextCached('active-tool-pill', 'Clear Tool — click any red-highlighted wall edge to delete wall, or click a room tile to remove · Esc to finish');
      } else {
        pill.className = 'active-tool-pill';
      }
    }
  }

  private renderVoyageTracker(snap: SimSnapshot): void {
    const marker = document.getElementById('vt-ship-marker');
    const destPort = getPortById(snap.selectedRoute[snap.currentLegIndex] ?? snap.selectedRoute[0] ?? '');
    const destName = destPort?.name ?? 'Bait Bay';
    const lenLabel = CRUISE_LENGTHS[snap.selectedCruiseLength].shortLabel;

    if (snap.phase === 'drydock') {
      this.setTextCached('vt-status', '⚓ Moored at Pier 9 Drydock');
      this.setTextCached('vt-dest', `Route: ${destName} (${lenLabel})`);
      if (marker) marker.style.left = '3%';
      return;
    }

    if (snap.phase === 'docked') {
      this.setTextCached('vt-status', `🏁 Returned to Pier 9 · Voyage #${snap.voyageNumber}`);
      this.setTextCached('vt-dest', 'Review Debrief');
      if (marker) marker.style.left = '97%';
      return;
    }

    // Actively sailing!
    const pct = Math.round(snap.legProgress * 100);
    const leftPct = Math.max(4, Math.min(96, 4 + snap.legProgress * 92));
    if (marker) marker.style.left = `${leftPct.toFixed(1)}%`;

    if (snap.isPerpetualVoyage) {
      this.setTextCached('vt-status', `🌊 OPEN SEA · ∞ Perpetual Casino (Day ${snap.cruiseDay})`);
      this.setTextCached('vt-dest', `${snap.passengers} trapped guests · ${pct}%`);
    } else if (snap.inInternationalWaters) {
      this.setTextCached('vt-status', `🌊 International Waters (12nm+) · Day ${snap.cruiseDay}`);
      this.setTextCached('vt-dest', `→ ${destName} (${pct}%)`);
    } else if (snap.legProgress < 0.22) {
      this.setTextCached('vt-status', `⛵ Departing Pier 9 · Day ${snap.cruiseDay}`);
      this.setTextCached('vt-dest', `→ ${destName} (${pct}%)`);
    } else {
      this.setTextCached('vt-status', `⚓ Approaching ${destName} · Day ${snap.cruiseDay}`);
      this.setTextCached('vt-dest', `${pct}% complete`);
    }
  }

  private renderAchievementBanner(snap: SimSnapshot): void {
    const latest = snap.latestAchievement;
    if (!latest || latest.seq <= this.lastAchievementSeq) return;
    this.lastAchievementSeq = latest.seq;
    const el = document.getElementById('achievement-banner');
    if (!el) return;
    el.innerHTML = `
      <div style="font-size:0.68rem;color:#ffd54f;font-weight:800;letter-spacing:0.08em;">🏆 ACHIEVEMENT UNLOCKED</div>
      <div><strong>${latest.icon} ${latest.title}</strong> <span style="color:#6bcf8e;font-weight:700;">+$${latest.rewardFunds}</span></div>
    `;
    el.className = 'achievement-banner visible';
    if (this.achTimeout !== null) window.clearTimeout(this.achTimeout);
    this.achTimeout = window.setTimeout(() => {
      el.className = 'achievement-banner';
    }, 4500);
  }

  private renderLeftRail(snap: SimSnapshot): void {
    const body = document.getElementById('left-rail-body');
    if (!body) return;

    const inDrydock = snap.phase === 'drydock';
    const v = VESSEL_CLASSES[snap.vesselClassId];
    const nextIdx = VESSEL_ORDER.indexOf(snap.vesselClassId) + 1;
    const nextV = nextIdx < VESSEL_ORDER.length ? VESSEL_CLASSES[VESSEL_ORDER[nextIdx]] : null;
    const hullMaxed = snap.hullWidth >= v.maxWidth && snap.hullHeight >= v.maxHeight;
    const decksMaxed = snap.deckCount >= v.maxDecks;
    const canWiden = inDrydock && !hullMaxed && snap.funds >= v.widenHullCost;
    const canStamp = inDrydock && !decksMaxed && snap.funds >= v.stampDeckCost;

    const tierLabels = ['1.Bucket', '2.Ferry', '3.Liner', '4.Mega'];
    const ladderHtml = VESSEL_ORDER.map((id, i) => {
      const cls =
        i < nextIdx - 1 ? 'done' : id === snap.vesselClassId ? 'current' : '';
      return `<div class="tier-pip ${cls}">${tierLabels[i]}</div>`;
    }).join('');

    const hullPct = Math.round(((snap.hullWidth * snap.hullHeight) / (v.maxWidth * v.maxHeight)) * 100);
    const berthPct = Math.round((snap.capacity / Math.max(1, v.maxCapacity)) * 100);

    const nextVesselBtn = nextV
      ? (() => {
          const net = Math.max(0, nextV.purchaseCost - v.tradeInValue);
          const reqOk = snap.stars >= nextV.minStars && snap.voyageNumber >= nextV.minVoyages;
          const canBuy = inDrydock && reqOk && snap.funds >= net;
          return `
            <button type="button" class="primary-btn rail-btn-sm" data-upgrade-vessel="${nextV.id}" ${!canBuy ? 'disabled' : ''}>
              ${!reqOk ? `Next: ${nextV.name} (${nextV.minStars}★/${nextV.minVoyages}v)` : `Upgrade → ${nextV.name} ($${net.toLocaleString()})`}
            </button>`;
        })()
      : `<div class="hint" style="color:#6bcf8e;">Flagship Mega-Cruise unlocked!</div>`;

    // Next Milestone + Next Available Tech Upgrade
    const nextMs = snap.milestones.find((m) => !m.completed);
    const nextTech = TECH_CATALOG.find(
      (t) =>
        !snap.unlockedTech.includes(t.id) &&
        snap.voyageNumber >= t.minVoyages &&
        snap.stars >= t.minStars
    );
    const nextUpgradeHtml = nextTech
      ? `
        <div class="rail-block accent-edge">
          <div class="rail-title">
            <span>Next Upgrade</span>
            <span class="price">$${nextTech.cost}</span>
          </div>
          <div style="font-size:0.78rem;font-weight:700;">${nextTech.name}</div>
          <div class="card-sub">${nextTech.unlocksText}</div>
          <div class="row">
            <button type="button" class="primary-btn rail-btn-sm" style="flex:1;" data-unlock-tech="${nextTech.id}" ${snap.funds < nextTech.cost ? 'disabled' : ''}>
              ${snap.funds >= nextTech.cost ? `Unlock ($${nextTech.cost})` : `Need $${nextTech.cost}`}
            </button>
            <button type="button" class="rail-btn-sm" data-open-bottom="unlocks">All</button>
          </div>
        </div>`
      : '';

    const sc = snap.serviceCapacity;
    const capTarget = Math.max(1, snap.capacity);

    const achDots = ACHIEVEMENT_CATALOG.map((a) => {
      const earned = snap.unlockedAchievements.includes(a.id);
      return `<button type="button" class="ach-dot ${earned ? 'earned' : ''}" data-open-bottom="achievements" title="${a.title}: ${a.description} (${earned ? 'Unlocked!' : `+$${a.rewardFunds}`})">${a.icon}</button>`;
    }).join('');

    body.innerHTML = `
      <div class="rail-block gold-edge">
        <div class="rail-title">
          <span>Boat Upgrade Path</span>
          <span style="color:#ffd54f;">Class ${v.tier}/4</span>
        </div>
        <div class="tier-ladder">${ladderHtml}</div>
        <div class="mini-bar-row"><span>Hull Footprint</span><strong>${snap.hullWidth}×${snap.hullHeight} / ${v.maxWidth}×${v.maxHeight}</strong></div>
        <div class="mini-progress"><div style="width:${Math.min(100, hullPct)}%"></div></div>
        <div class="mini-bar-row"><span>Decks · Berths</span><strong>${snap.deckCount}/${v.maxDecks}d · ${snap.capacity}/${v.maxCapacity}p</strong></div>
        <div class="mini-progress"><div style="width:${Math.min(100, berthPct)}%"></div></div>
        <div class="row">
          <button type="button" class="rail-btn-sm" style="flex:1;" data-widen-hull ${!canWiden ? 'disabled' : ''}>${hullMaxed ? 'Hull Max' : `Widen $${v.widenHullCost}`}</button>
          <button type="button" class="rail-btn-sm" style="flex:1;" data-stamp-deck ${!canStamp ? 'disabled' : ''}>${decksMaxed ? 'Deck Max' : `+Deck $${v.stampDeckCost}`}</button>
        </div>
        ${nextVesselBtn}
        <button type="button" class="rail-btn-sm" data-take-loan="starter_loan" title="Always available if you need cash!">🏦 Quick Loan +$1,500</button>
      </div>

      ${
        nextMs
          ? `<div class="rail-block">
              <div class="rail-title">
                <span>Current Goal</span>
                <span class="price">+$${nextMs.rewardFunds}</span>
              </div>
              <div style="font-size:0.79rem;font-weight:700;">${nextMs.title}</div>
              <div class="card-sub">${nextMs.detail}</div>
            </div>`
          : ''
      }

      ${nextUpgradeHtml}

      <div class="rail-block">
        <div class="rail-title">
          <span>Capacity Balance</span>
          <span>Crew ${snap.staff.length}/${snap.staffCapacity}</span>
        </div>
        <div class="card-meta">
          Food <strong style="color:${sc.food < capTarget ? '#ffb74d' : '#6bcf8e'}">${sc.food}/${snap.capacity}</strong> ·
          Fun <strong style="color:${sc.fun < capTarget ? '#ffb74d' : '#6bcf8e'}">${sc.fun}/${snap.capacity}</strong> ·
          Heads <strong style="color:${sc.utility < capTarget ? '#ef6c6c' : '#6bcf8e'}">${sc.utility}/${snap.capacity}</strong>
        </div>
      </div>

      <div class="rail-block">
        <div class="rail-title">
          <span>Achievements</span>
          <span style="color:#ffd54f;">${snap.unlockedAchievements.length}/${ACHIEVEMENT_CATALOG.length}</span>
        </div>
        <div class="ach-strip">${achDots}</div>
      </div>
    `;

    this.bindDrawerHandlers(body, snap);
  }

  private renderLiveTicker(snap: SimSnapshot): void {
    const top = snap.logs[0];
    const topId = top?.id ?? 0;
    if (topId === this.lastTopLogId) return;
    this.lastTopLogId = topId;
    const ticker = document.getElementById('live-ticker');
    if (ticker && top) {
      ticker.textContent = `📜 ${top.text}`;
      ticker.className = `live-ticker ${top.tone}`;
    }
  }

  private renderRoomInspector(snap: SimSnapshot): void {
    const el = document.getElementById('room-inspector');
    if (!el) return;
    const deck = this.bridge.getDeckInfo();
    const sel = this.bridge.getSelectedCell();
    const room =
      sel && this.toolMode === 'select' && !this.openTopMenu
        ? snap.rooms.find(
            (r) => r.z === deck.activeDeck && r.cells.some((c) => c.x === sel.x && c.y === sel.y)
          )
        : null;

    const sig = room
      ? `${room.id}:${room.typeId}:${room.cells.length}:${Math.round(room.cleanliness / 5)}:${room.broken ? 1 : 0}:${snap.phase}:${Math.floor(snap.funds / 10)}:${snap.unlockedTech.join(',')}:${snap.staff.map((s) => `${s.id}:${s.assignedRoomId}`).join(',')}`
      : 'closed';
    if (sig === this.lastInspectorSig) return;
    this.lastInspectorSig = sig;

    if (!room) {
      el.className = 'room-inspector';
      el.setAttribute('aria-hidden', 'true');
      return;
    }

    const def = ROOM_CATALOG[room.typeId];
    const capDesc =
      def.staffCapacity > 0
        ? `${room.cells.length} cell(s) · +${def.staffCapacity} crew bunks`
        : def.countMode === 'per_room'
          ? `${room.cells.length} cell(s) · Fixed +${def.capacity} pax/room`
          : `${room.cells.length} cell(s) · Serves ${room.cells.length * def.servePerCell} pax`;

    // In-place Zone Upgrade section!
    let upgradeHtml = '';
    if (def.upgradesTo && def.upgradeCost) {
      const nextDef = ROOM_CATALOG[def.upgradesTo];
      const techUnlocked = !nextDef.requiredTech || snap.unlockedTech.includes(nextDef.requiredTech);
      const inDrydock = snap.phase === 'drydock';
      const canUpgrade = inDrydock && techUnlocked && snap.funds >= def.upgradeCost;
      if (!techUnlocked) {
        upgradeHtml = `
          <div class="card locked" style="padding:6px 8px;">
            <div class="card-head">
              <strong>⬆ Next: ${nextDef.name}</strong>
              <span class="pill locked-pill">Locked</span>
            </div>
            <button type="button" class="rail-btn-sm" id="insp-open-unlocks">Unlock in 🔓 Upgrades</button>
          </div>`;
      } else {
        upgradeHtml = `
          <button type="button" class="primary-btn" id="insp-upgrade-zone" ${!canUpgrade ? 'disabled' : ''}>
            ${!inDrydock ? `Upgrade in Drydock → ${nextDef.shortLabel}` : `⬆ Upgrade → ${nextDef.name} ($${def.upgradeCost})`}
          </button>`;
      }
    } else if (def.upgradeOnly) {
      upgradeHtml = `<div class="pill ok-pill" style="align-self:flex-start;">★ Max Tier Zone</div>`;
    }

    const assigned = snap.staff.filter((s) => s.assignedRoomId === room.id);
    const staffPicker =
      snap.staff.length > 0
        ? `
          <label class="assign-label">
            Quick-Assign Crew (+30% Hands-On):
            <select id="insp-assign-staff">
              <option value="">— Pick staffer to station here —</option>
              ${snap.staff
                .map(
                  (s) =>
                    `<option value="${s.id}">${s.name} (${STAFF_ROLE_INFO[s.role].label})${s.assignedRoomId === room.id ? ' ★ here' : ''}</option>`
                )
                .join('')}
            </select>
          </label>`
        : '';

    el.className = 'room-inspector open';
    el.setAttribute('aria-hidden', 'false');
    el.innerHTML = `
      <div class="card-head">
        <span class="swatch" style="background:#${def.color.toString(16).padStart(6, '0')}"></span>
        <strong>Room ${room.code} — ${def.name}</strong>
      </div>
      <div class="card-meta">${capDesc}</div>
      <div>Cleanliness: <strong>${Math.round(room.cleanliness)}%</strong> ${room.broken ? '<span class="pill warn-pill">⚠ CLOGGED</span>' : ''}</div>
      <div class="card-sub">Stationed: ${assigned.length > 0 ? assigned.map((a) => `★ ${a.name}`).join(', ') : 'Auto / Unassigned'}</div>
      ${upgradeHtml}
      ${staffPicker}
    `;

    el.querySelector('#insp-upgrade-zone')?.addEventListener('click', () => {
      const res = this.sim.upgradeRoomZone(room.id);
      if (!res.ok && res.message) this.showToast(res.message, 'err');
      else this.showToast(`Room ${room.code} upgraded!`, 'ok');
    });
    el.querySelector('#insp-open-unlocks')?.addEventListener('click', () => {
      this.toggleBottomMenu('unlocks');
    });
    el.querySelector<HTMLSelectElement>('#insp-assign-staff')?.addEventListener('change', (e) => {
      const val = (e.target as HTMLSelectElement).value;
      if (val) this.sim.assignStaffToRoom(val, room.id);
    });
  }

  private renderDrawers(snap: SimSnapshot): void {
    const topDrawer = document.getElementById('top-drawer');
    const bottomDrawer = document.getElementById('bottom-drawer');
    if (!topDrawer || !bottomDrawer) return;

    if (this.openTopMenu) {
      topDrawer.className =
        this.openTopMenu === 'milestones'
          ? 'floating-drawer top-drawer align-right open'
          : 'floating-drawer top-drawer open';
      topDrawer.setAttribute('aria-hidden', 'false');
      topDrawer.innerHTML = this.renderTopMenuHtml(snap, this.openTopMenu);
      this.bindDrawerHandlers(topDrawer, snap);
    } else {
      topDrawer.className = 'floating-drawer top-drawer';
      topDrawer.setAttribute('aria-hidden', 'true');
      topDrawer.innerHTML = '';
    }

    if (this.openBottomMenu) {
      bottomDrawer.className = 'floating-drawer bottom-drawer open';
      bottomDrawer.setAttribute('aria-hidden', 'false');
      bottomDrawer.innerHTML = this.renderBottomMenuHtml(snap, this.openBottomMenu);
      this.bindDrawerHandlers(bottomDrawer, snap);
    } else {
      bottomDrawer.className = 'floating-drawer bottom-drawer';
      bottomDrawer.setAttribute('aria-hidden', 'true');
      bottomDrawer.innerHTML = '';
    }

    const ticker = document.getElementById('live-ticker');
    if (ticker) ticker.style.display = this.openBottomMenu ? 'none' : 'block';
  }

  // ── TOP POPOVER SUBMENUS ───────────────────────────────────────────────────────────────

  private renderTopMenuHtml(snap: SimSnapshot, menu: TopMenuId): string {
    const inDrydock = snap.phase === 'drydock';

    if (menu === 'shipyard') {
      const v = VESSEL_CLASSES[snap.vesselClassId];
      const nextId = VESSEL_ORDER[VESSEL_ORDER.indexOf(snap.vesselClassId) + 1];
      const nextV = nextId ? VESSEL_CLASSES[nextId] : null;
      const hullMaxed = snap.hullWidth >= v.maxWidth && snap.hullHeight >= v.maxHeight;
      const decksMaxed = snap.deckCount >= v.maxDecks;
      const canWiden = inDrydock && !hullMaxed && snap.funds >= v.widenHullCost;
      const canStamp = inDrydock && !decksMaxed && snap.funds >= v.stampDeckCost;

      const nextCard = nextV
        ? (() => {
            const net = Math.max(0, nextV.purchaseCost - v.tradeInValue);
            const reqOk = snap.stars >= nextV.minStars && snap.voyageNumber >= nextV.minVoyages;
            const canBuy = inDrydock && reqOk && snap.funds >= net;
            return `
              <div class="card refit-card">
                <div class="card-head">
                  <strong>Commission: ${nextV.name}</strong>
                  <span class="price">$${net.toLocaleString()} net</span>
                </div>
                <div class="card-meta">Starts ${nextV.baseWidth}×${nextV.baseHeight} (${nextV.baseDecks}d) → Max ${nextV.maxWidth}×${nextV.maxHeight} (${nextV.maxDecks}d · ${nextV.maxCapacity} berths)</div>
                <div class="card-sub">${nextV.tagline} (Includes $${v.tradeInValue.toLocaleString()} trade-in!)</div>
                ${!reqOk ? `<div class="card-req">Requires ${nextV.minStars}★ & ${nextV.minVoyages} voyage(s)</div>` : ''}
                <button type="button" class="primary-btn" data-upgrade-vessel="${nextV.id}" ${!canBuy ? 'disabled' : ''}>
                  ${!inDrydock ? 'Return to Drydock' : snap.funds < net ? `Need $${net.toLocaleString()} (Borrow in $ Finance)` : `Trade In & Commission ($${net.toLocaleString()})`}
                </button>
              </div>`;
          })()
        : `<div class="card owned"><div class="card-head"><strong>Flagship Leviathan Commissioned!</strong><span class="pill ok-pill">MAX CLASS</span></div></div>`;

      return `
        <div class="drawer-header">
          <div>
            <h3>Shipyard · Vessel Hull Limits & Upgrades</h3>
            <p class="drawer-sub">Expand your current vessel up to its structural cap, then trade it in for a bigger class.</p>
          </div>
          <button type="button" class="drawer-close" data-close-drawer>✕</button>
        </div>
        <div class="submenu-grid wide">
          <div class="card ${snap.hullAtMaxStats ? 'owned' : ''}">
            <div class="card-head">
              <strong>Current: ${v.name}</strong>
              ${snap.hullAtMaxStats ? '<span class="pill warn-pill">MAXED OUT</span>' : `<span class="pill ok-pill">Class ${v.tier}</span>`}
            </div>
            <div class="card-meta">
              Hull ${snap.hullWidth}×${snap.hullHeight} / ${v.maxWidth}×${v.maxHeight} · Decks ${snap.deckCount}/${v.maxDecks} · Berths ${snap.capacity}/${v.maxCapacity}
            </div>
            <div class="card-sub">${v.tagline}</div>
            <div class="row" style="margin-top:6px;">
              <button type="button" style="flex:1;" data-widen-hull ${!canWiden ? 'disabled' : ''}>
                ${hullMaxed ? 'Hull Maxed' : `Widen Hull ($${v.widenHullCost})`}
              </button>
              <button type="button" style="flex:1;" data-stamp-deck ${!canStamp ? 'disabled' : ''}>
                ${decksMaxed ? 'Decks Maxed' : `+Stamp Deck ($${v.stampDeckCost})`}
              </button>
            </div>
          </div>
          ${nextCard}
        </div>`;
    }

    if (menu === 'finance') {
      const loanCards = LOAN_OFFERS.map((offer) => `
        <div class="card">
          <div class="card-head">
            <strong>${offer.name}</strong>
            <span class="price">+$${offer.principal.toLocaleString()}</span>
          </div>
          <div class="card-meta">${Math.round(offer.interestRate * 100)}% interest · $${offer.paymentPerLeg}/leg</div>
          <div class="card-sub">${offer.description}</div>
          <button type="button" class="primary-btn" data-take-loan="${offer.id}">Borrow $${offer.principal.toLocaleString()}</button>
        </div>`).join('');

      return `
        <div class="drawer-header">
          <div>
            <h3>Maritime Balance Sheet & Unlimited Loans</h3>
            <p class="drawer-sub">You can always take out another loan to build bigger—balance the sheet via cruise fares & casinos!</p>
          </div>
          <button type="button" class="drawer-close" data-close-drawer>✕</button>
        </div>
        <div class="card" style="margin-bottom:10px;">
          <div class="card-head">
            <strong>Cash: $${snap.funds.toLocaleString()} · Net Equity: $${snap.netEquity.toLocaleString()}</strong>
            <span class="pill ${snap.debtBalance > 0 ? 'warn-pill' : 'ok-pill'}">Total Debt: $${snap.debtBalance.toLocaleString()} ($${snap.debtPaymentPerLeg}/leg)</span>
          </div>
          ${
            snap.debtBalance > 0
              ? `<div class="row" style="margin-top:4px;">
                  <button type="button" data-pay-debt="500" ${snap.funds < Math.min(500, snap.debtBalance) ? 'disabled' : ''}>Pay Down $500</button>
                  <button type="button" data-pay-debt="${snap.debtBalance}" ${snap.funds < snap.debtBalance ? 'disabled' : ''}>Pay Off All ($${snap.debtBalance.toLocaleString()})</button>
                </div>`
              : `<div class="card-sub">Currently 100% debt-free.</div>`
          }
        </div>
        <div class="submenu-grid">${loanCards}</div>`;
    }

    if (menu === 'flags') {
      const flagCards = FLAG_ORDER.map((flagId) => {
        const f = FLAG_CATALOG[flagId];
        const owned = snap.ownedFlags.includes(flagId);
        const active = snap.activeFlag === flagId;
        const canSwap = inDrydock || snap.canHotSwapFlags;
        const statsText = [
          f.wageMultiplier < 1 ? `${Math.round((1 - f.wageMultiplier) * 100)}% cheaper wages` : 'Standard wages',
          f.portFeeMultiplier < 1 ? `${Math.round((1 - f.portFeeMultiplier) * 100)}% lower fees` : null,
          f.intlSpendBonus > 0 ? `+${Math.round(f.intlSpendBonus * 100)}% Intl spend` : null,
          `${f.heatPerLeg > 0 ? '+' : ''}${f.heatPerLeg} Heat/leg`,
        ].filter(Boolean).join(' · ');

        if (!owned) {
          return `
            <div class="card">
              <div class="card-head">
                <strong>${f.emoji} ${f.name}</strong>
                <span class="price">$${f.unlockCost}</span>
              </div>
              <div class="card-meta">${statsText}</div>
              <div class="card-sub">${f.description}</div>
              <button type="button" class="primary-btn" data-buy-flag="${flagId}" ${snap.funds < f.unlockCost ? 'disabled' : ''}>Register ($${f.unlockCost})</button>
            </div>`;
        }
        return `
          <div class="card ${active ? 'selected' : ''}">
            <div class="card-head">
              <strong>${f.emoji} ${f.name}</strong>
              ${active ? '<span class="pill ok-pill">FLYING</span>' : `<button type="button" data-hoist-flag="${flagId}" ${!canSwap ? 'disabled' : ''}>${inDrydock ? 'Hoist' : 'Hot-Swap'}</button>`}
            </div>
            <div class="card-meta">${statsText}</div>
            <div class="card-sub">${f.description}</div>
          </div>`;
      }).join('');

      return `
        <div class="drawer-header">
          <div>
            <h3>Ship Registry, False Flags & Maritime Heat (${snap.maritimeHeat}/100)</h3>
            <p class="drawer-sub">${snap.canHotSwapFlags ? 'Velcro Multi-Flag Locker active! Hot-swap flags mid-voyage!' : 'Unlock Velcro Multi-Flag Locker in Unlocks to hot-swap flags in International Waters.'}</p>
          </div>
          <button type="button" class="drawer-close" data-close-drawer>✕</button>
        </div>
        <div class="submenu-grid">${flagCards}</div>`;
    }

    // milestones + sink-or-float capacity check
    const sc = snap.serviceCapacity;
    const capTarget = Math.max(1, snap.capacity);
    const msCards = snap.milestones
      .map(
        (m) => `
        <div class="card ${m.completed ? 'owned' : ''}">
          <div class="card-head">
            <strong>${m.completed ? '✓ ' : ''}${m.title}</strong>
            <span class="${m.completed ? 'pill ok-pill' : 'price'}">${m.completed ? 'DONE' : `+$${m.rewardFunds}`}</span>
          </div>
          <div class="card-sub">${m.detail}</div>
        </div>`
      )
      .join('');

    return `
      <div class="drawer-header">
        <div>
          <h3>Sink-or-Float Capacity & Progression Milestones</h3>
          <p class="drawer-sub">Keep Food, Fun, and Ship Head serve capacities matched to your Cabin berths!</p>
        </div>
        <button type="button" class="drawer-close" data-close-drawer>✕</button>
      </div>
      <div class="card sm-card" style="margin-bottom:10px;">
        <div class="card-head">
          <strong>Live Service Throughput vs. ${snap.capacity} Passenger Berths</strong>
          <span class="pill ok-pill">Crew Housing: ${snap.staff.length}/${snap.staffCapacity}</span>
        </div>
        <div class="card-meta">
          Food Cap: <strong style="color:${sc.food < capTarget ? '#ffb74d' : '#6bcf8e'}">${sc.food}/${snap.capacity}</strong> ·
          Fun Cap: <strong style="color:${sc.fun < capTarget ? '#ffb74d' : '#6bcf8e'}">${sc.fun}/${snap.capacity}</strong> ·
          Heads Cap: <strong style="color:${sc.utility < capTarget ? '#ef6c6c' : '#6bcf8e'}">${sc.utility}/${snap.capacity}</strong> ·
          Medical Cap: <strong>${sc.medical}</strong>
        </div>
      </div>
      <div class="submenu-grid">${msCards}</div>`;
  }

  // ── BOTTOM POP-UP SUBMENUS ─────────────────────────────────────────────────────────────

  private renderBottomMenuHtml(snap: SimSnapshot, menu: BottomMenuId): string {
    const inDrydock = snap.phase === 'drydock';

    if (menu === 'cabins' || menu === 'food' || menu === 'fun' || menu === 'ops') {
      const group = ROOM_GROUPS[menu];
      const cards = group.ids
        .map((typeId) => {
          const def = ROOM_CATALOG[typeId];
          const unlocked = !def.requiredTech || snap.unlockedTech.includes(def.requiredTech);
          const active = this.toolMode === 'build' && this.selectedBuildRoom === typeId;
          const canAfford = snap.funds >= Math.min(def.cost, def.costPerCell);

          if (!unlocked) {
            return `
              <div class="card locked">
                <div class="card-head">
                  <span class="swatch" style="background:#${def.color.toString(16).padStart(6, '0')}"></span>
                  <strong>${def.name}</strong>
                  <span class="pill locked-pill">Locked</span>
                </div>
                <div class="card-sub">Unlock in <strong>🔓 Unlocks</strong> · ${def.chaosHint}</div>
              </div>`;
          }

          const statLine = [
            def.staffCapacity > 0
              ? `+${def.staffCapacity} crew/room`
              : def.countMode === 'per_room'
                ? `+${def.capacity} pax/room`
                : `Serves ${def.servePerCell}/cell (+$${def.costPerCell}/tile)`,
            def.spendPerGuest > 0 ? `$${def.spendPerGuest}/guest` : null,
          ].filter(Boolean).join(' · ');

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
        })
        .join('');

      return `
        <div class="drawer-header">
          <div>
            <h3>${group.title}</h3>
            <p class="drawer-sub">${inDrydock ? group.sub : 'Return to Drydock to zone or remodel rooms.'}</p>
          </div>
          <button type="button" class="drawer-close" data-close-drawer>✕</button>
        </div>
        <div class="submenu-grid">${cards}</div>`;
    }

    if (menu === 'crew') {
      const smBanner = snap.smartManagerUnlocked
        ? `
          <div class="card sm-card" style="margin-bottom:10px;">
            <div class="card-head">
              <strong>Smart Manager (Chief Purser AI)</strong>
              <button type="button" class="${snap.smartManagerEnabled ? 'active' : ''}" id="dyn-toggle-sm">
                ${snap.smartManagerEnabled ? 'AUTO: ON' : 'AUTO: OFF'}
              </button>
            </div>
            <div class="card-sub">Unassigned crew auto-dispatch. Manually assign anyone below to a specific room for the <strong>+30% Hands-On perk + VIP tips!</strong></div>
          </div>`
        : `
          <div class="card locked" style="margin-bottom:10px;">
            <div class="card-head"><strong>Smart Manager</strong><span class="pill locked-pill">Early Unlock ($700 in Unlocks)</span></div>
            <div class="card-sub">Complete 1 voyage to unlock auto-dispatch—or micromanage any room directly for +30% speed & tips!</div>
          </div>`;

      const roomOptions = snap.rooms
        .map((r) => `<option value="${r.id}">Room ${r.code} — ${ROOM_CATALOG[r.typeId].name} (D${r.z + 1})</option>`)
        .join('');

      const roster =
        snap.staff.length === 0
          ? `<div class="hint">No crew hired yet.</div>`
          : snap.staff
              .map((m) => {
                const assigned = snap.rooms.find((r) => r.id === m.assignedRoomId);
                const active = snap.rooms.find((r) => r.id === m.activeRoomId);
                const badge = assigned
                  ? `<span class="pill micro-pill">★ +30% (${assigned.code})</span>`
                  : snap.smartManagerEnabled
                    ? `<span class="pill ok-pill">Auto${active ? ` → ${active.code}` : ''}</span>`
                    : `<span class="pill warn-pill">Roam (35%)</span>`;
                const opts =
                  `<option value="" ${m.assignedRoomId === null ? 'selected' : ''}>${snap.smartManagerEnabled ? 'Auto (Smart Manager)' : 'Unassigned'}</option>` +
                  roomOptions.replace(`value="${m.assignedRoomId}"`, `value="${m.assignedRoomId}" selected`);
                return `
                  <div class="card">
                    <div class="card-head">
                      <strong>${m.name}</strong>
                      <span class="card-meta">${STAFF_ROLE_INFO[m.role].label} · $${m.wagePerLeg}/leg</span>
                    </div>
                    <div class="row space-between">
                      ${badge}
                      ${m.tipsEarned > 0 ? `<span class="tip-badge">Tips: $${m.tipsEarned}</span>` : ''}
                    </div>
                    <label class="assign-label">
                      Station:
                      <select data-assign-staff="${m.id}">${opts}</select>
                    </label>
                    <button type="button" class="danger-link" data-fire-staff="${m.id}">Release</button>
                  </div>`;
              })
              .join('');

      const roles: StaffRole[] = ['janitor', 'busboy', 'chef', 'waiter', 'dealer', 'medic'];
      const recruitCards = roles
        .map((role) => {
          const info = STAFF_ROLE_INFO[role];
          const unlocked = !info.requiredTech || snap.unlockedTech.includes(info.requiredTech);
          const hasBunk = snap.staff.length < snap.staffCapacity;
          const canHire = unlocked && hasBunk && snap.funds >= info.hireCost;
          return `
            <div class="card ${!unlocked ? 'locked' : ''}">
              <div class="card-head">
                <strong>${info.label}</strong>
                <span class="price">$${info.hireCost}</span>
              </div>
              <div class="card-meta">$${info.wagePerLeg}/leg</div>
              <div class="card-sub">${info.perkSummary}</div>
              <button type="button" class="primary-btn" data-hire-role="${role}" ${!canHire ? 'disabled' : ''}>
                ${!unlocked ? 'Unlock Required' : !hasBunk ? 'Need Staff Cabin' : `Hire ($${info.hireCost})`}
              </button>
            </div>`;
        })
        .join('');

      return `
        <div class="drawer-header">
          <div>
            <h3>Crew & Smart Manager (${snap.staff.length} / ${snap.staffCapacity} Staff Cabin Bunks)</h3>
            <p class="drawer-sub">${snap.staff.length >= snap.staffCapacity ? 'Crew quarters full! Zone another Staff Cabin in 🛏 Cabins to hire more.' : 'Station crew onto specific rooms for +30% speed & VIP tips, or let Smart Manager auto-dispatch.'}</p>
          </div>
          <button type="button" class="drawer-close" data-close-drawer>✕</button>
        </div>
        ${smBanner}
        <div class="sub-section-title">Active Roster</div>
        <div class="submenu-grid">${roster}</div>
        <div class="sub-section-title">Recruit Crew</div>
        <div class="submenu-grid">${recruitCards}</div>`;
    }

    if (menu === 'voyage') {
      const lengthCards = CRUISE_LENGTH_ORDER.map((id) => {
        const def = CRUISE_LENGTHS[id];
        const unlocked = snap.unlockedCruiseLengths.includes(id);
        const selected = snap.selectedCruiseLength === id;
        const reqOk = snap.stars >= def.minStars && snap.voyageNumber >= def.minVoyages;
        if (!unlocked) {
          return `
            <div class="card ${!reqOk ? 'locked' : id === 'perpetual' ? 'refit-card' : ''}">
              <div class="card-head">
                <strong>${def.name}</strong>
                <span class="price">$${def.unlockCost.toLocaleString()}</span>
              </div>
              <div class="card-meta">×${def.fareMultiplier.toFixed(2)} fares</div>
              <div class="card-sub">${def.description}</div>
              ${
                !reqOk
                  ? `<div class="card-req">Requires ${def.minStars}★ & ${def.minVoyages} voyage(s)</div>`
                  : `<button type="button" class="primary-btn" data-buy-length="${id}" ${snap.funds < def.unlockCost ? 'disabled' : ''}>Unlock ($${def.unlockCost.toLocaleString()})</button>`
              }
            </div>`;
        }
        return `
          <button type="button" class="card clickable ${selected ? 'selected' : ''}" data-select-length="${id}" ${!inDrydock ? 'disabled' : ''}>
            <div class="card-head">
              <strong>${def.name}</strong>
              ${selected ? '<span class="pill ok-pill">ACTIVE</span>' : `<span class="price">×${def.fareMultiplier.toFixed(2)}</span>`}
            </div>
            <div class="card-sub">${def.description}</div>
          </button>`;
      }).join('');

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
              <span class="price">${unlocked ? `×${p.ticketMultiplier.toFixed(2)}` : `${p.minStars}★/${p.minVoyages}v`}</span>
            </div>
            <div class="card-meta">${p.crowdType} · Fee $${p.portFee} · ${'☠'.repeat(p.chaosRating)}</div>
            <div class="card-sub">${p.description}</div>
          </button>`;
      }).join('');

      return `
        <div class="drawer-header">
          <div>
            <h3>Voyage Planner · Ports (${snap.selectedRoute.length}/${snap.maxRouteStops} stops) & Cruise Duration</h3>
            <p class="drawer-sub">Start with 1-port runs; unlock longer endurance, multi-port routes, and the Endgame Perpetual Casino!</p>
          </div>
          <button type="button" class="drawer-close" data-close-drawer>✕</button>
        </div>
        <div class="submenu-split">
          <div>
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
            <div class="sub-section-title">Cruise Endurance & Endgame</div>
            <div class="submenu-grid" style="grid-template-columns:1fr;">${lengthCards}</div>
          </div>
          <div>
            <div class="sub-section-title" style="margin-top:0;">Ports of Call</div>
            <div class="submenu-grid">${portCards}</div>
          </div>
        </div>`;
    }

    if (menu === 'unlocks') {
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
                  ? `<div class="card-req">Requires ${tech.minStars}★ & ${tech.minVoyages} voyage(s)</div>`
                  : `<button type="button" class="primary-btn" data-unlock-tech="${tech.id}" ${!canBuy ? 'disabled' : ''}>Unlock ($${tech.cost})</button>`
                : ''
            }
          </div>`;
      }).join('');

      return `
        <div class="drawer-header">
          <div>
            <h3>Progression Upgrades & Tech Tree</h3>
            <p class="drawer-sub">Unlock rooms, culinary crew, casino dealers, Smart Manager, and false-flag gear as you grow!</p>
          </div>
          <button type="button" class="drawer-close" data-close-drawer>✕</button>
        </div>
        <div class="submenu-grid wide">${cards}</div>`;
    }

    if (menu === 'achievements') {
      const cards = ACHIEVEMENT_CATALOG.map((ach) => {
        const earned = snap.unlockedAchievements.includes(ach.id);
        return `
          <div class="card ${earned ? 'owned' : ''}">
            <div class="card-head">
              <strong>${ach.icon} ${ach.title}</strong>
              <span class="${earned ? 'pill ok-pill' : 'price'}">${earned ? 'UNLOCKED' : `+$${ach.rewardFunds}`}</span>
            </div>
            <div class="card-sub">${ach.description}</div>
          </div>`;
      }).join('');
      return `
        <div class="drawer-header">
          <div>
            <h3>Cruise Achievements (${snap.unlockedAchievements.length} / ${ACHIEVEMENT_CATALOG.length})</h3>
            <p class="drawer-sub">Earn cash bonuses & bragging rights as you expand from a coastal bucket to an endless floating casino!</p>
          </div>
          <button type="button" class="drawer-close" data-close-drawer>✕</button>
        </div>
        <div class="submenu-grid wide">${cards}</div>`;
    }

    // Captain's Log drawer
    const logsHtml = snap.logs
      .map((entry) => `<div class="log-entry ${entry.tone}">${entry.text}</div>`)
      .join('');
    return `
      <div class="drawer-header">
        <div>
          <h3>Captain&apos;s Log</h3>
          <p class="drawer-sub">Live voyage history, tips, clogs, and maritime incidents.</p>
        </div>
        <button type="button" class="drawer-close" data-close-drawer>✕</button>
      </div>
      <div class="log-list-full">${logsHtml || '<div class="hint">No log entries yet.</div>'}</div>`;
  }

  private bindDrawerHandlers(container: HTMLElement, snap: SimSnapshot): void {
    container.querySelector('[data-close-drawer]')?.addEventListener('click', () => this.closeMenus());
    container.querySelectorAll<HTMLElement>('[data-open-bottom]').forEach((btn) => {
      btn.addEventListener('click', () => this.toggleBottomMenu(btn.dataset.openBottom as BottomMenuId));
    });

    container.querySelectorAll<HTMLElement>('[data-build-room]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const roomType = btn.dataset.buildRoom as RoomTypeId;
        this.toolMode = 'build';
        this.selectedBuildRoom = roomType;
        // Auto-close the submenu so you get an unobstructed full-screen view to drag-zone!
        this.openBottomMenu = null;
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
        else this.showToast('Loan funded!', 'ok');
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

    container.querySelector('#dyn-toggle-sm')?.addEventListener('click', () => this.sim.toggleSmartManager());

    container.querySelectorAll<HTMLElement>('[data-hire-role]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const res = this.sim.hireStaff(btn.dataset.hireRole as StaffRole);
        if (!res.ok && res.message) this.showToast(res.message, 'err');
      });
    });

    container.querySelectorAll<HTMLSelectElement>('[data-assign-staff]').forEach((sel) => {
      sel.addEventListener('change', () => {
        this.sim.assignStaffToRoom(sel.dataset.assignStaff!, sel.value ? sel.value : null);
      });
    });

    container.querySelectorAll<HTMLElement>('[data-fire-staff]').forEach((btn) => {
      btn.addEventListener('click', () => this.sim.fireStaff(btn.dataset.fireStaff!));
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
