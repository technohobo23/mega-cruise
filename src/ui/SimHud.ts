import { isGlassWall, isSlantedWall, isTintedWall, isWindowWall, StairMode, WallStyle, type WallSegment } from '@/core/DeckManager';
import type { RailingStyle, RailingTermination } from '@/core/DeckManager';
import { cornerArc, curvedWallCorner } from '@/sim/DeckCorners';
import { ACHIEVEMENT_CATALOG } from '@/sim/data/achievements';
import {
  CRUISE_LENGTH_ORDER,
  CRUISE_LENGTHS,
  FILTHY_CLEANLINESS_THRESHOLD,
  HOUSEKEEPING_BUDGET,
  JANITOR_CELL_BUDGET,
  PROGRESSION_TIERS,
  ROOM_CATALOG,
  STAFF_BUNK_RULE_LABEL,
  STAFF_ROLE_INFO,
  TECH_CATALOG,
  staffBunksForRoom,
} from '@/sim/data/catalog';
import {
  eligibleAssignmentHint,
  getAssignedRoomIds,
  getCabinSizeFit,
  getEligibleRoomsForRole,
  housekeepingBudgetRemaining,
  housekeepingCellCostForRoom,
  isStaffAssignedToRoom,
  janitorBudgetRemaining,
  janitorCellCostForRoom,
} from '@/sim/staffing';
import { FLAG_CATALOG, FLAG_ORDER } from '@/sim/data/flags';
import { registryFlagSvg } from '@/systems/FlagArtwork';
import { getPortById, HOME_PORT, PORT_CATALOG } from '@/sim/data/ports';
import { LOAN_OFFERS, MAX_BERTHS, VESSEL_CLASSES, VESSEL_ORDER, vesselSaleValue } from '@/sim/data/vessels';
import { DeckOverlayData, getOverlayTileStyle } from '@/sim/DeckOverlays';
import { GameSim } from '@/sim/GameSim';
import {
  CruiseLengthId,
  FlagId,
  OverlayMode,
  RoomTypeId,
  SimSnapshot,
  StaffRole,
  VesselClassId,
  VoyageSummary,
} from '@/sim/types';
import { OPS_TIER_LABEL, type OpsSatisfactionTier } from '@/sim/opsSatisfaction';
import { isVesselDeckCell, isVesselStructureCell } from '@/sim/VesselDecks';
import { cornerFloor, deckCorner, isCornerExteriorEdge } from '@/sim/DeckCorners';
import { soundFx } from '@/systems/SoundFx';
import { hudIconMarkup, HudIconName } from '@/ui/hudIcons';
import { FOOD_VENUE_IDS } from '@/sim/data/foodVenues';
import { SHIP_LIGHT_COLORS, SHIP_LIGHT_STYLES, type ShipLightOptions, type ShipLightStyle } from '@/sim/ShipLights';

export type HudToolMode = 'select' | 'wall' | 'railing' | 'light' | 'door' | 'stairs' | 'balcony' | 'build' | 'demolish' | 'copy';
type TopMenuId = 'shipyard' | 'finance' | 'crew' | 'voyage' | 'flags' | 'milestones' | 'settings';
const FLEET_ICONS: Record<VesselClassId, HudIconName> = {
  coastal_bucket: 'boat-starter', party_ferry: 'boat-party', resort_liner: 'boat-liner', mega_leviathan: 'boat-mega',
  tiamat: 'boat-mega',
};
type BottomMenuId =
  | 'lights'
  | 'walls'
  | 'railings'
  | 'cabins'
  | 'food'
  | 'fun'
  | 'ops'
  | 'stairs'
  | 'crew'
  | 'voyage'
  | 'unlocks'
  | 'achievements'
  | 'log';

const BUILD_MENUS = new Set<BottomMenuId>(['walls', 'railings', 'lights', 'stairs', 'cabins', 'food', 'fun', 'ops']);

const STAIR_OPTIONS: {
  id: StairMode;
  name: string;
  accent: string;
  detail: string;
}[] = [
  {
    id: 'single',
    name: 'Single Stair',
    accent: '#c9b06a',
    detail: 'Connects this deck to the deck above, or to the deck below when on the top deck. Both cells must be clear.',
  },
  {
    id: 'column',
    name: 'Stair Column',
    accent: '#d3ac58',
    detail: 'Builds a staircase connecting every current deck on the targeted cell. Blocked if any deck in the column already has a room there.',
  },
];

const WALL_OPTIONS: { id: WallStyle; name: string; accent: string; detail: string }[] = [
  { id: 'solid', name: 'Solid Wall', accent: '#e7e4d7', detail: 'Painted bulkhead with brass trim. Separates rooms and blocks passage.' },
  { id: 'slanted_solid', name: 'Slanted Wall', accent: '#e7e4d7', detail: 'A solid bulkhead leaning inward at the same angle as slanted glass, with level brass trim.' },
  { id: 'window_wall', name: 'Tinted Glass Wall', accent: '#e7e4d7', detail: 'Painted bulkhead with a smoke-tinted inset window and slim brass frame.' },
  { id: 'untinted_window_wall', name: 'Untinted Glass Wall', accent: '#e7e4d7', detail: 'Painted bulkhead with a clear inset window and slim brass frame.' },
  { id: 'glass', name: 'Full Glass', accent: '#8ccbd6', detail: 'Low, clear frameless glass with slim brass top and bottom edges.' },
  { id: 'slanted_glass', name: 'Slanted Glass', accent: '#5bafc5', detail: 'Low, sloping frameless glass. Matching glass end pieces automatically enclose each run.' },
  { id: 'tinted_glass', name: 'Tinted Full Glass', accent: '#294d60', detail: 'Low, frameless glass with a dark blue smoke tint and slim brass edges.' },
  { id: 'slanted_tinted_glass', name: 'Slanted Tinted Glass', accent: '#294d60', detail: 'Low, sloping smoke-tinted glass with matching tinted end pieces. No interior bars.' },
];

const ROOM_GROUPS: Record<'cabins' | 'food' | 'fun' | 'ops', { title: string; sub: string; ids: RoomTypeId[] }> = {
  cabins: {
    title: 'Cabins & Crew Quarters (Drag Zone → Upgrade In-Place!)',
    sub: 'Drag any rectangle to zone a cabin. Click any zoned cabin later to upgrade Single → Double → Deluxe Suite in-place!',
    ids: ['bunk', 'staff_cabin'],
  },
  food: {
    title: 'Food, Bars & Restaurants',
    sub: 'Start with one kiosk. Expand the zone to grow a connected service counter and full kitchen with dining space. Restaurants unlock at Tier 2; R rotates furniture.',
    ids: [...FOOD_VENUE_IDS],
  },
  fun: {
    title: 'Entertainment, Shows & Water Parks',
    sub: 'Build a Pool for swimming and place Pool Deck loungers or shaded Cabanas around it or anywhere else. Click or drag to expand from 1 tile.',
    ids: ['slots', 'show_lounge', 'swimming_pool', 'square_pool', 'beach_pool', 'pool', 'cabana', 'waterslide', 'flowrider'],
  },
  ops: {
    title: 'Utilities & Ship Ops (Per-Cell Coverage)',
    sub: 'Keep plumbing, medical bays, and security scaled up as passenger count grows. Hallways are free walkway zones — paint them so guests and crew can find a route.',
    ids: ['toilet', 'changing_room', 'medbay', 'brig', 'hallway'],
  },
};

export interface HudBridge {
  getDeckInfo: () => { activeDeck: number; deckCount: number; width: number; height: number; layoutRevision?: number };
  isBuildableCell?: (x: number, y: number, z: number) => boolean;
  onDeckUp: () => void;
  onDeckDown: () => void;
  onSelectDeck: (z: number) => void;
  onSelectTool: (mode: HudToolMode, roomType?: RoomTypeId, stairMode?: StairMode, wallStyle?: WallStyle, wallShape?: 'curved',
    railing?: { style: RailingStyle; termination: RailingTermination }, light?: ShipLightOptions) => void;
  getSelectedCell: () => { x: number; y: number } | null;
  getOverlayMode: () => OverlayMode;
  onSetOverlay: (mode: OverlayMode) => void;
  getOverlayData: () => DeckOverlayData;
  getWallSegments: (z: number) => WallSegment[];
  onResetShip: () => void;
  /** Human-readable copied ghost contents, or null when placement is inactive. */
  getClipboardInfo: () => string | null;
  onCopyRoom: () => void;
  onCancelCopy: () => void;
  /** Roof enclosed rooms on the viewed deck as well as lower decks (default off). */
  getShowAllCeilings: () => boolean;
  onToggleShowAllCeilings: () => void;
}

export class SimHud {
  private openTopMenu: TopMenuId | null = null;
  private openBottomMenu: BottomMenuId | null = null;
  private toolMode: HudToolMode = 'select';
  private selectedBuildRoom: RoomTypeId = 'bunk';
  private selectedStairMode: StairMode = 'single';
  private selectedWallStyle: WallStyle = 'solid';
  private selectedWallShape: 'curved' | undefined;
  private selectedRailingStyle: RailingStyle = 'metal';
  private selectedLight: ShipLightOptions = { style: 'neon_strip', color: '#00e5ff', intensity: 1 };
  private selectedRailingTermination: RailingTermination = 'regular';

  private lastSnap: SimSnapshot | null = null;
  private expandedCrew = new Set<string>();
  private lastDrawerSig = '';
  private lastLeftRailSig = '';
  private lastMinimapSig = '';
  private lastInspectorSig = '';
  private lastFleetSelectorSig = '';
  private lastModalKey = '';
  private lastTopLogId = -1;
  private lastAchievementSeq = 0;
  private domTextCache = new Map<string, string>();
  private toastTimeout: number | null = null;
  private achTimeout: number | null = null;
  private abort = new AbortController();
  private unsubscribe: (() => void) | null = null;
  private stairPlacementHint: string | null = null;

  constructor(
    private readonly sim: GameSim,
    private readonly bridge: HudBridge
  ) {
    this.wireStaticControls();
    this.unsubscribe = this.sim.subscribe((snap) => this.render(snap));
  }

  dispose(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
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

  setToolState(mode: HudToolMode, roomType?: RoomTypeId, stairMode?: StairMode): void {
    this.toolMode = mode;
    this.stairPlacementHint = null;
    if (roomType) this.selectedBuildRoom = roomType;
    if (stairMode) this.selectedStairMode = stairMode;
    this.lastDrawerSig = '';
    this.lastInspectorSig = '';
    if (this.lastSnap) this.render(this.lastSnap);
  }

  forceRefresh(): void {
    this.lastDrawerSig = '';
    this.lastInspectorSig = '';
    this.lastMinimapSig = '';
    if (this.lastSnap) this.render(this.lastSnap);
  }

  setStairPlacementHint(hint: string | null): void {
    if (hint === this.stairPlacementHint) return;
    this.stairPlacementHint = hint;
    if (this.lastSnap) this.renderBottomDockChrome(this.lastSnap);
  }

  private stairDeckHint(mode: StairMode): string {
    const { activeDeck: z, deckCount } = this.bridge.getDeckInfo();
    if (mode === 'single') {
      if (deckCount === 1) return 'Add another deck to connect';
      const neighbor = z + 1 < deckCount ? z + 1 : z - 1;
      return `Deck ${Math.min(z, neighbor) + 1} ↔ Deck ${Math.max(z, neighbor) + 1} only`;
    }
    const decks = Array.from({ length: deckCount }, (_, z) => z + 1);
    return `Requires clear cells on Decks ${decks.join(', ')}`;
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
    if (BUILD_MENUS.has(menu) && this.sim.getSnapshot().phase !== 'drydock') return;
    this.openTopMenu = null;
    this.openBottomMenu = this.openBottomMenu === menu ? null : menu;
    this.lastDrawerSig = '';
    if (this.lastSnap) this.render(this.lastSnap);
  }

  private wireStaticControls(): void {
    const { signal } = this.abort;
    const soundButton = document.getElementById('btn-mute');
    if (soundButton) this.renderSoundButton(soundButton, soundFx.isMuted());
    // Top bar management menu buttons
    document.getElementById('top-btn-shipyard')?.addEventListener('click', () => this.toggleTopMenu('shipyard'), { signal });
    document.getElementById('top-btn-finance')?.addEventListener('click', () => this.toggleTopMenu('finance'), { signal });
    document.getElementById('top-btn-crew')?.addEventListener('click', () => this.toggleTopMenu('crew'), { signal });
    document.getElementById('ops-crew-card')?.addEventListener('click', () => this.toggleTopMenu('crew'), { signal });
    document.getElementById('top-btn-voyage')?.addEventListener('click', () => this.toggleTopMenu('voyage'), { signal });
    document.getElementById('top-btn-flags')?.addEventListener('click', () => this.toggleTopMenu('flags'), { signal });
    document.getElementById('top-btn-settings')?.addEventListener('click', () => this.toggleTopMenu('settings'), { signal });
    // Bottom-right clickable Captain's Log ticker
    document.getElementById('live-ticker')?.addEventListener('click', () => this.toggleBottomMenu('log'), { signal });

    // Bottom dock tools & deck switcher
    document.getElementById('dock-tool-select')?.addEventListener('click', () => {
      this.toolMode = 'select';
      this.bridge.onSelectTool('select');
      this.forceRefresh();
    }, { signal });

    document.getElementById('dock-tool-door')?.addEventListener('click', () => {
      this.toolMode = 'door';
      this.openTopMenu = null;
      this.openBottomMenu = null;
      this.bridge.onSelectTool('door');
      this.forceRefresh();
    }, { signal });

    // Stairs button also has data-bottom-menu="stairs"; the shared bottom-menu
    // handler opens the popup. Keep a dedicated listener only for tool chrome.

    document.getElementById('dock-tool-demolish')?.addEventListener('click', () => {
      this.toolMode = 'demolish';
      this.openTopMenu = null;
      this.openBottomMenu = null;
      this.bridge.onSelectTool('demolish');
      this.forceRefresh();
    }, { signal });

    document.getElementById('dock-tool-hallway')?.addEventListener('click', () => {
      this.toolMode = 'build';
      this.selectedBuildRoom = 'hallway';
      this.openTopMenu = null;
      this.openBottomMenu = null;
      this.bridge.onSelectTool('build', 'hallway');
      this.forceRefresh();
    }, { signal });

    document.getElementById('dock-tool-copy')?.addEventListener('click', () => {
      this.bridge.onCopyRoom();
      this.forceRefresh();
    }, { signal });

    document.getElementById('active-tool-cancel')?.addEventListener('click', () => {
      this.bridge.onCancelCopy();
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
        if (!res.ok && res.message) {
          this.showToast(res.message, 'err');
          soundFx.playAlert();
        } else {
          soundFx.playFoghorn();
        }
      },
      { signal }
    );

    document.getElementById('btn-return-now')?.addEventListener('click', () => this.sim.returnToDockNow(), { signal });
    document.getElementById('btn-speed-0')?.addEventListener('click', () => this.sim.setSpeed(0), { signal });
    document.getElementById('btn-speed-1')?.addEventListener('click', () => this.sim.setSpeed(1), { signal });
    document.getElementById('btn-speed-2')?.addEventListener('click', () => this.sim.setSpeed(2), { signal });

    // Audio Mute & Fresh Ship Reset buttons
    document.getElementById('btn-mute')?.addEventListener(
      'click',
      (e) => {
        const muted = soundFx.toggleMute();
        this.renderSoundButton(e.currentTarget as HTMLElement, muted);
        if (this.openTopMenu === 'settings') this.forceRefresh();
      },
      { signal }
    );
    document.getElementById('btn-reset-ship')?.addEventListener(
      'click',
      () => {
        if (window.confirm('Start a brand-new blank Coastal Bucket? (Clears your saved ship)')) {
          this.bridge.onResetShip();
        }
      },
      { signal }
    );

    // Top-Right Oxygen-Not-Included Overlay lens buttons
    document.querySelectorAll<HTMLElement>('[data-overlay]').forEach((btn) => {
      btn.addEventListener(
        'click',
        () => {
          this.bridge.onSetOverlay(btn.dataset.overlay as OverlayMode);
        },
        { signal }
      );
    });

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

  private renderSoundButton(button: HTMLElement, muted: boolean): void {
    button.innerHTML = hudIconMarkup(muted ? 'muted' : 'sound');
    button.setAttribute('aria-pressed', String(muted));
    button.setAttribute('aria-label', `${muted ? 'Unmute' : 'Mute'} ship sound effects`);
  }

  private render(snap: SimSnapshot): void {
    this.lastSnap = snap;
    if (snap.phase !== 'drydock') {
      if (this.openBottomMenu && BUILD_MENUS.has(this.openBottomMenu)) this.openBottomMenu = null;
      if (this.toolMode !== 'select') {
        this.toolMode = 'select';
        this.bridge.onSelectTool('select');
      }
    }
    this.renderTopBar(snap);
    this.renderBottomDockChrome(snap);
    this.renderLiveTicker(snap);
    this.renderMinimapAndOverlays(snap);
    this.renderRoomInspector(snap);
    this.renderAchievementBanner(snap);
    this.renderModals(snap);

    const railSig = JSON.stringify({
      phase: snap.phase,
      speed: snap.speed,
      vessel: snap.vesselClassId,
      activeShipId: snap.activeShipId,
      fleet: snap.fleet,
      hull: `${snap.hullWidth}x${snap.hullHeight}x${snap.deckCount}`,
      cap: `${snap.capacity}/${snap.maxCapacity}`,
      sc: snap.serviceCapacity,
      staff: `${snap.staff.length}/${snap.staffCapacity}`,
      funds: Math.floor(snap.funds / 10),
      stars: snap.stars,
      rep: snap.reputation,
      tier: snap.progressionTier,
      voyage: snap.voyageNumber,
      hall: snap.hallwayReport.disconnectedRoomCodes.join(','),
      stairs: `${snap.hallwayReport.stairsConnectAllDecks}:${snap.hallwayReport.unreachableDeckZs.join(',')}`,
      pl: `${snap.projectedPL.estNetProfit}:${snap.projectedPL.blockers.length}:${snap.projectedPL.warnings.length}`,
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
      stairMode: this.selectedStairMode,
      wallStyle: this.selectedWallStyle,
      wallShape: this.selectedWallShape,
      railingStyle: this.selectedRailingStyle,
      railingTermination: this.selectedRailingTermination,
      deck,
      stars: snap.stars,
      voyage: snap.voyageNumber,
      vessel: snap.vesselClassId,
      activeShip: snap.activeShipId,
      fleetShips: snap.fleet,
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
      builderDiscount: snap.builderDiscountPct,
      expandedCrew: [...this.expandedCrew].sort(),
      rooms: snap.rooms.map((r) => `${r.id}:${r.typeId}:${r.code}:${r.cells.length}:${r.broken ? 1 : 0}`),
      logTop: snap.logs[0]?.id ?? 0,
    });

    if (drawerSig !== this.lastDrawerSig) {
      this.lastDrawerSig = drawerSig;
      this.renderDrawers(snap);
    }
    // After drawers exist: animate vessel on the Voyage Planner map every frame.
    this.updateVoyagePlannerShip(snap);
  }

  private renderTopBar(snap: SimSnapshot): void {
    document.getElementById('topbar')?.classList.toggle('underway', snap.phase === 'sailing');
    this.setTextCached('top-ship-class', `Upgrades (${'★'.repeat(snap.stars)})`);
    this.setTextCached('top-funds', `$${snap.funds.toLocaleString()}`);
    const guestsText =
      snap.phase === 'sailing'
        ? `${snap.passengers}/${snap.capacity}`
        : `0/${snap.capacity}`;
    this.setTextCached('top-passengers', guestsText);
    this.setTextCached('top-rep', `${snap.stars}★`);
    const guestFill = document.getElementById('stat-guests-fill');
    if (guestFill) {
      const pct = snap.capacity > 0 ? Math.round((snap.passengers / snap.capacity) * 100) : 0;
      const w = `${Math.max(0, Math.min(100, pct))}%`;
      if (guestFill.style.width !== w) guestFill.style.width = w;
      // Occupancy only turns red/green while sailing; an empty drydock bar is neutral.
      const cls =
        snap.phase !== 'sailing'
          ? 'need-fill'
          : pct < 35
            ? 'need-fill crit'
            : pct < 60
              ? 'need-fill warn'
              : 'need-fill good';
      if (guestFill.className !== cls) guestFill.className = cls;
    }
    this.setTextCached('top-crew-pill', `${snap.staff.length}/${snap.staffCapacity}`);

    const ops = snap.opsSatisfaction;
    this.setTextCached('ops-food', OPS_TIER_LABEL[ops.food.tier]);
    this.setTextCached('ops-fun', OPS_TIER_LABEL[ops.entertainment.tier]);
    this.setTextCached('ops-hygiene', OPS_TIER_LABEL[ops.hygiene.tier]);
    {
      const popup = snap.brokenRoomPopup;
      const sharePct = Math.round(popup.share * 1000) / 10;
      this.setTextCached(
        'ops-crew',
        `${ops.staffing.covering} / ${ops.staffing.required} · breakdown ${sharePct}%`
      );
      const crewCard = document.getElementById('ops-crew-card');
      if (crewCard) {
        crewCard.title = `Broken-room pop-up share ${sharePct}% of voyage event pool (${popup.mechanics} Mechanics ÷ ${popup.decks} decks = ${popup.density.toFixed(2)}/deck). Curve: 0→18%, 0.5→8%, 1→4.5%, 2→2%. Independent of dirt.`;
      }
    }
    const setOpsTier = (id: string, tier: OpsSatisfactionTier) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.classList.remove('ready', 'short', 'critical', 'abundant', 'sufficient', 'lacking', 'nonexistent');
      el.classList.add(tier);
      // Keep legacy readiness aliases for existing CSS hooks.
      if (tier === 'abundant' || tier === 'sufficient') el.classList.add('ready');
      else if (tier === 'lacking') el.classList.add('short');
      else el.classList.add('critical');
    };
    setOpsTier('ops-food-card', ops.food.tier);
    setOpsTier('ops-fun-card', ops.entertainment.tier);
    setOpsTier('ops-hygiene-card', ops.hygiene.tier);
    {
      const crewCard = document.getElementById('ops-crew-card');
      if (crewCard) {
        const { covering, required } = ops.staffing;
        const state = required <= 0 || covering >= required ? 'ready' : covering <= 0 ? 'critical' : 'short';
        crewCard.classList.remove('ready', 'short', 'critical', 'abundant', 'sufficient', 'lacking', 'nonexistent');
        crewCard.classList.add(state);
      }
    }
    const firstPortName = getPortById(snap.selectedRoute[0] ?? '')?.name ?? 'Route';
    this.setTextCached(
      'top-route-pill',
      snap.phase === 'drydock' || snap.phase === 'docked'
        ? HOME_PORT.shortName
        : snap.selectedRoute.length > 1 ? `${snap.selectedRoute.length} Stops` : firstPortName
    );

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
    const flagArt = document.getElementById('top-flag-art');
    if (flagArt && flagArt.dataset.flagId !== snap.activeFlag) {
      flagArt.innerHTML = registryFlagSvg(snap.activeFlag);
      flagArt.dataset.flagId = snap.activeFlag;
    }
    const flagText =
      snap.activeFlag === 'domestic' && snap.maritimeHeat === 0
        ? 'Flags'
        : `${flagDef.shortName}${snap.maritimeHeat > 0 ? ` 🔥${snap.maritimeHeat}` : ''}`;
    this.setTextCached('top-flag-pill', flagText);

    const intlPill = document.getElementById('top-intl-pill');
    if (intlPill) intlPill.style.display = snap.inInternationalWaters ? 'inline-flex' : 'none';

    const topMap: Record<TopMenuId, string> = {
      shipyard: 'top-btn-shipyard',
      finance: 'top-btn-finance',
      crew: 'top-btn-crew',
      voyage: 'top-btn-voyage',
      flags: 'top-btn-flags',
      milestones: 'top-btn-milestones',
      settings: 'top-btn-settings',
    };
    (Object.keys(topMap) as TopMenuId[]).forEach((k) => {
      document.getElementById(topMap[k])?.classList.toggle('open', this.openTopMenu === k);
      document.getElementById(topMap[k])?.setAttribute('aria-expanded', String(this.openTopMenu === k));
    });

    const phaseEl = document.getElementById('top-phase-pill');
    if (phaseEl) {
      phaseEl.style.display = 'inline-flex';
      if (snap.phase === 'drydock') {
        this.setTextCached('top-phase-pill', 'Time stopped');
        if (phaseEl.className !== 'phase-pill docked') phaseEl.className = 'phase-pill docked';
      } else {
        const phaseCls = snap.phase === 'sailing' ? 'phase-pill sailing' : 'phase-pill docked';
        const phaseText =
          snap.phase === 'sailing'
            ? snap.isPerpetualVoyage
              ? `∞ Day ${snap.cruiseDay}`
              : `Day ${snap.cruiseDay}`
            : 'DOCKED';
        this.setTextCached('top-phase-pill', phaseText);
        if (phaseEl.className !== phaseCls) phaseEl.className = phaseCls;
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
      this.setTextCached('btn-return-now', snap.isPerpetualVoyage ? '⚓ End & Dock' : '⚓ Return to Dock');
    }
    if (speedControls) {
      // Drydock/docked are timeless — hide pause/speed; voyage-only controls.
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
    const dock = document.getElementById('bottom-dock');
    if (dock) dock.style.display = snap.phase === 'drydock' ? '' : 'none';

    const deck = this.bridge.getDeckInfo();
    this.setTextCached('dock-deck-num', `Deck ${deck.activeDeck + 1}/${deck.deckCount}`);
    this.setTextCached('dock-deck-size', `${deck.width}×${deck.height}`);

    document.getElementById('dock-tool-select')?.classList.toggle('active', this.toolMode === 'select');
    document.getElementById('dock-tool-wall')?.classList.toggle('active', this.toolMode === 'wall' || this.openBottomMenu === 'walls');
    document.getElementById('dock-tool-railing')?.classList.toggle('active', this.toolMode === 'railing' || this.openBottomMenu === 'railings');
    document.getElementById('dock-tool-light')?.classList.toggle('active', this.toolMode === 'light' || this.openBottomMenu === 'lights');
    document.getElementById('dock-tool-door')?.classList.toggle('active', this.toolMode === 'door');
    document
      .getElementById('dock-tool-stairs')
      ?.classList.toggle('active', this.toolMode === 'stairs' || this.toolMode === 'balcony' || this.openBottomMenu === 'stairs');
    document
      .getElementById('dock-tool-hallway')
      ?.classList.toggle('active', this.toolMode === 'build' && this.selectedBuildRoom === 'hallway');
    const demBtn = document.getElementById('dock-tool-demolish') as HTMLButtonElement | null;
    if (demBtn) {
      demBtn.classList.toggle('active', this.toolMode === 'demolish');
      demBtn.disabled = false;
    }

    const clipInfo = this.bridge.getClipboardInfo();
    const copyBtn = document.getElementById('dock-tool-copy') as HTMLButtonElement | null;
    if (copyBtn) {
      copyBtn.classList.toggle('active', this.toolMode === 'copy');
      copyBtn.title = 'Copy zones — drag a box to grab whole zones + walls/doors (Ctrl+C)';
    }
    document.querySelectorAll<HTMLElement>('[data-bottom-menu]').forEach((btn) => {
      const id = btn.dataset.bottomMenu as BottomMenuId;
      btn.classList.toggle('open', this.openBottomMenu === id);
    });

    // Badges on Tiers, Crew & Awards buttons
    const uBadge = document.getElementById('badge-unlocks');
    if (uBadge) {
      uBadge.style.display = 'inline-flex';
      this.setTextCached('badge-unlocks', `T${snap.progressionTier}/5`);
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
    const cancelBtn = document.getElementById('active-tool-cancel') as HTMLButtonElement | null;
    if (pill) {
      if (this.toolMode === 'build') {
        const def = ROOM_CATALOG[this.selectedBuildRoom];
        const minimumCost = this.sim.getDrydockCost(def.cost + (def.minFootprint || def.fixedFootprint || def.id === 'medbay' ? (def.minCells - 1) * def.costPerCell : 0));
        const rule =
          def.fixedFootprint
            ? `top deck only · fixed ${def.fixedFootprint.width} × ${def.fixedFootprint.height}`
            : def.id === 'hallway'
            ? 'free walkway · keeps rooms connected'
            : def.id === 'medbay'
            ? '2 spaces minimum · 1 nurse\'s station + 1 bed'
            : def.staffCapacity > 0
              ? STAFF_BUNK_RULE_LABEL
              : def.countMode === 'per_room'
                  ? `+${def.capacity} passengers/room`
                  : `${def.servePerCell} passengers/cell`;
        pill.className = 'active-tool-pill visible';
        this.setTextCached(
          'active-tool-text',
          def.fixedFootprint
            ? `Place ${def.name} ($${minimumCost} · ${rule}) — click to place · R: rotate footprint · Esc to finish`
            : `Zoning: ${def.name} (${minimumCost > 0 ? `$${minimumCost} · ` : ''}${rule}) — ${def.minFootprint ? 'drag rectangle' : 'click or drag rectangle'} · R: rotate furniture / dragged footprint · drag from inside a zone to extend it · Esc to finish`
        );
      } else if (this.toolMode === 'copy') {
        pill.className = 'active-tool-pill visible';
        this.setTextCached(
          'active-tool-text',
          'Copy — drag a box to grab whole zones + walls/doors · click a zone to grab it · Esc cancels'
        );
      } else if (this.toolMode === 'select' && clipInfo) {
        pill.className = 'active-tool-pill visible';
        this.setTextCached('active-tool-text', `Copied ${clipInfo} — click to place · R to rotate · Esc or right-click to finish`);
      } else if (this.toolMode === 'wall') {
        pill.className = 'active-tool-pill visible';
        const name = WALL_OPTIONS.find((option) => option.id === this.selectedWallStyle)!.name;
        this.setTextCached('active-tool-text', this.selectedWallShape === 'curved'
          ? `Curved ${name} — click a tile to place · R: rotate · hull corners align to the edge · Shift+click or Clear to delete`
          : `${name} — click start & end for a straight run · place over a wall to change its panel · Shift+click or Clear to delete`);
      } else if (this.toolMode === 'railing') {
        pill.className = 'active-tool-pill visible';
        this.setTextCached('active-tool-text', `${this.selectedRailingStyle === 'glass' ? 'Glass panel' : 'Classic'} railing · ${this.selectedRailingTermination === 'sloped' ? 'Sloped down ends' : 'Regular ends'} — click start & end · Shift+click or Clear to delete · Esc to finish`);
      } else if (this.toolMode === 'light') {
        pill.className = 'active-tool-pill visible';
        this.setTextCached('active-tool-text', `${SHIP_LIGHT_STYLES.find(style => style.id === this.selectedLight.style)!.name} · ${this.selectedLight.mount === 'underwater' ? 'Underwater hull · ' : ''}${this.selectedLight.color} · Click to place or recolor · R: rotate · Shift-click: remove · Esc: finish`);
      } else if (this.toolMode === 'door') {
        pill.className = 'active-tool-pill visible';
        this.setTextCached(
          'active-tool-text',
          'Doors — click an edge to place a cabin door · rooms stay separate · crew can walk through · Clear removes doors'
        );
      } else if (this.toolMode === 'stairs') {
        const opt = STAIR_OPTIONS.find((o) => o.id === this.selectedStairMode) ?? STAIR_OPTIONS[0];
        pill.className = 'active-tool-pill visible';
        this.setTextCached(
          'active-tool-text',
          `Stairs: ${opt.name} — ${this.stairPlacementHint ?? this.stairDeckHint(opt.id)} · R to rotate · Esc to finish`
        );
      } else if (this.toolMode === 'balcony') {
        pill.className = 'active-tool-pill visible';
        this.setTextCached('active-tool-text', 'Balcony — click or drag to remove decking · Shift-drag to restore · rooms, stairs and Gangway protected · Esc to finish');
      } else if (this.toolMode === 'demolish') {
        pill.className = 'active-tool-pill visible';
        this.setTextCached('active-tool-text', 'Clear Tool — drag to clear walls, doors, stairs, balconies and whole rooms · restores balcony decking · Esc to finish');
      } else {
        pill.className = 'active-tool-pill';
      }
      if (cancelBtn) {
        cancelBtn.style.display = this.toolMode === 'copy' || this.toolMode === 'select' && clipInfo ? 'inline-flex' : 'none';
      }
    }
  }

  /** Route polyline waypoints for the Voyage Planner map (timed includes Home; perpetual cycles ports). */
  private getVoyageRoutePoints(snap: SimSnapshot): { x: number; y: number }[] {
    const ports = snap.selectedRoute
      .map((id) => getPortById(id))
      .filter((p): p is NonNullable<typeof p> => Boolean(p))
      .map((p) => ({ x: p.mapX, y: p.mapY }));
    if (ports.length === 0) {
      return [{ x: HOME_PORT.mapX, y: HOME_PORT.mapY }];
    }
    if (snap.selectedCruiseLength === 'perpetual' || snap.isPerpetualVoyage) {
      // Closed port-to-port cycle (every stop, not home→first only).
      return [...ports, ports[0]];
    }
    return [
      { x: HOME_PORT.mapX, y: HOME_PORT.mapY },
      ...ports,
      { x: HOME_PORT.mapX, y: HOME_PORT.mapY },
    ];
  }

  /** Live vessel marker inside the Voyage Planner popup (routing lives there only). */
  private updateVoyagePlannerShip(snap: SimSnapshot): void {
    if (this.openTopMenu !== 'voyage' && this.openBottomMenu !== 'voyage') return;
    const ship = document.getElementById('vp-ship');
    if (!ship) return;

    const points = this.getVoyageRoutePoints(snap);
    let pos = points[0] ?? { x: HOME_PORT.mapX, y: HOME_PORT.mapY };
    let heading = 0;

    if (snap.phase === 'sailing' && points.length >= 2) {
      const t = Math.max(0, Math.min(1, snap.legProgress));
      if (snap.isPerpetualVoyage) {
        const n = Math.max(1, snap.selectedRoute.length);
        const fromIdx = (snap.currentLegIndex - 1 + n) % n;
        const toIdx = snap.currentLegIndex % n;
        const from = points[fromIdx] ?? points[0];
        const to = points[toIdx] ?? from;
        pos = { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
        heading = Math.atan2(to.y - from.y, to.x - from.x) * (180 / Math.PI);
      } else {
        // Timed: points = [Home, ...ports, Home]; currentLegIndex targets ports[leg] from previous.
        const from = points[snap.currentLegIndex] ?? points[0];
        const to = points[snap.currentLegIndex + 1] ?? from;
        pos = { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
        heading = Math.atan2(to.y - from.y, to.x - from.x) * (180 / Math.PI);
      }
    }

    ship.setAttribute(
      'transform',
      `translate(${pos.x.toFixed(2)} ${pos.y.toFixed(2)}) rotate(${heading.toFixed(1)})`
    );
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

    const pl = snap.projectedPL;
    const hall = snap.hallwayReport;
    const hasCabins = snap.capacity > 0;
    const hallOk = hall.disconnectedRoomCodes.length === 0;
    const stairsOk = hall.stairsConnectAllDecks;
    const multiDeck = snap.deckCount > 1;

    // 1. Voyage Forecast — Food/Toilet readiness lives on the center ops tips, not here.
    const plVerdictColor =
      pl.blockers.length > 0 ? '#ffe500' : pl.estNetProfit >= 0 ? '#00e98c' : '#ff7b7b';
    const plVerdictText =
      pl.blockers.length > 0
        ? 'SETUP'
        : pl.estNetProfit >= 0
          ? `+$${pl.estNetProfit.toLocaleString()}`
          : `-$${Math.abs(pl.estNetProfit).toLocaleString()}`;

    const readinessChipsHtml = `
      <div class="ready-grid">
        <span class="ready-chip ${!hallOk ? 'bad' : snap.rooms.length > 0 ? 'ok' : ''}" title="Keep empty walkway tiles connecting every room to the Gangway">
          ${!hallOk ? '✕' : snap.rooms.length > 0 ? '✓' : '·'} Hallway
        </span>
        <button type="button" class="ready-chip ${!stairsOk ? 'bad' : multiDeck ? 'ok' : ''}" data-open-bottom="stairs" title="Place unobstructed stairs so every deck links to the Gangway">
          ${!stairsOk ? '✕' : multiDeck ? '✓' : '·'} Stairs
        </button>
        <button type="button" class="ready-chip ${hasCabins ? 'ok' : ''}" data-open-bottom="cabins" title="Zone Passenger Cabins in Bottom Dock">
          ${hasCabins ? '✓' : '○'} Cabins ${snap.capacity > 0 ? `(${snap.capacity})` : ''}
        </button>
      </div>`;

    const forecastNote = !hallOk
      ? `<div class="guide-err">Room ${hall.disconnectedRoomCodes.join(', ')} needs an open Hallway to Gangway.</div>`
      : !stairsOk
        ? `<div class="guide-err">Place stairs linking ${hall.unreachableDeckZs.map((z) => `Deck ${z + 1}`).join(', ') || 'every deck'} to the Gangway — the boarding cell is not a stair shaft.</div>`
        : !hasCabins
        ? `<div class="card-sub">Use the bottom bar to place Cabins, Food &amp; Toilets, then click Set Sail!</div>`
        : pl.warnings.length > 0
          ? `<div class="guide-warn">⚠ ${pl.warnings[0]}</div>`
          : `<div class="card-sub" style="color:#6bcf8e;">Ready to sail — projected to profit!</div>`;

    const forecastHtml = inDrydock
      ? `
        <div class="rail-block ${pl.blockers.length === 0 && pl.estNetProfit >= 0 ? 'green-edge' : 'accent-edge'}">
          <div class="rail-title">
            <span>Voyage Forecast</span>
            <strong style="color:${plVerdictColor};">${plVerdictText}</strong>
          </div>
          ${readinessChipsHtml}
          ${
            hasCabins
              ? `<div class="pl-mini-grid">
                  <span>Est. Passengers</span><strong>${pl.estPassengers}</strong>
                  <span>Est. Revenue</span><strong class="pos">+$${pl.estGrossRevenue.toLocaleString()}</strong>
                  <span>Est. Expenses</span><strong class="neg">-$${pl.estTotalExpenses.toLocaleString()}</strong>
                </div>`
              : ''
          }
          ${forecastNote}
        </div>`
      : '';

    // 2. SimTower Star Rating & Tier Ladder
    const nextTier = PROGRESSION_TIERS.find((t) => t.tier === snap.progressionTier + 1);
    const starPct =
      snap.nextStarRep !== null
        ? Math.min(100, Math.round((snap.reputation / Math.max(1, snap.nextStarRep)) * 100))
        : 100;

    const tierLabels = ['1.Starter', '2.Party', '3.Liner', '4.Mega', '5.Tiamat'];
    const ladderHtml = VESSEL_ORDER.map((id, i) => {
      const cls =
        i < nextIdx - 1 ? 'done' : id === snap.vesselClassId ? 'current' : '';
      return `<div class="tier-pip ${cls}">${tierLabels[i]}</div>`;
    }).join('');

    const hullPct = Math.round(((snap.hullWidth * snap.hullHeight) / (v.maxWidth * v.maxHeight)) * 100);
    const berthPct = Math.round((snap.capacity / Math.max(1, v.maxCapacity)) * 100);
    const starPips = `${'★'.repeat(Math.max(0, Math.min(5, snap.stars)))}${'☆'.repeat(Math.max(0, 5 - snap.stars))}`;

    const nextVesselHint = nextV
      ? (() => {
          const net = Math.max(0, nextV.purchaseCost - v.tradeInValue);
          const reqOk = snap.stars >= nextV.minStars && snap.voyageNumber >= nextV.minVoyages;
          const lockReason =
            snap.voyageNumber < nextV.minVoyages
              ? `Finish ${nextV.minVoyages} voyage`
              : `Need ${nextV.minStars}★ rating`;
          return `<div class="card-sub">Next vessel: ${nextV.name} - ${
            reqOk ? `$${net.toLocaleString()} net` : lockReason
          } — open Ship Upgrades</div>`;
        })()
      : `<div class="hint" style="color:#6bcf8e;">Flagship ${v.name} unlocked!</div>`;

    const achievementIcons: HudIconName[] = ['sail', 'wrench', 'cabins', 'star', 'gift', 'fun', 'crew', 'chat', 'chat', 'trophy'];
    const achDots = ACHIEVEMENT_CATALOG.map((a, index) => {
      const earned = snap.unlockedAchievements.includes(a.id);
      return `<button type="button" class="ach-dot ${earned ? 'earned' : ''}" data-open-bottom="achievements" aria-label="${a.title}" title="${a.title}: ${a.description} (${earned ? 'Unlocked!' : `+$${a.rewardFunds}`})">${hudIconMarkup(achievementIcons[index] ?? 'trophy')}</button>`;
    }).join('');

    body.innerHTML = `
      ${forecastHtml}

      <div class="rail-block gold-edge progress-card">
        <div class="progress-hero">
          <div class="progress-hero-main">
            <span class="progress-kicker">FLAGSHIP · TIER ${snap.progressionTier}</span>
            <strong class="progress-vessel">${v.name}</strong>
            <span class="star-pips" title="${snap.stars} of 5 stars">${starPips}</span>
          </div>
          <button type="button" class="mini-act progress-cta" data-open-top="shipyard">${hudIconMarkup('wrench')} Upgrades</button>
        </div>

        <div class="progress-stats">
          <div class="progress-stat"><span>Guests</span><strong>${snap.capacity}<em>/${v.maxCapacity}</em></strong></div>
          <div class="progress-stat"><span>Tier</span><strong>${snap.progressionTier}<em>/5</em></strong></div>
          <div class="progress-stat"><span>Rep</span><strong>${snap.reputation}<em>${snap.nextStarRep !== null ? `/${snap.nextStarRep}` : ''}</em></strong></div>
        </div>

        <div class="progress-meter">
          <div class="meter-head">
            <span>${snap.nextStarRep !== null ? `Next star · ${snap.stars + 1}★` : 'Star rating · MAX'}</span>
            <span>${snap.nextStarRep !== null ? `${snap.reputation}/${snap.nextStarRep} rep` : 'MAX'}</span>
          </div>
          <div class="mini-progress"><div style="width:${starPct}%"></div></div>
        </div>

        <div class="progress-meter">
          <div class="meter-head">
            <span>Hull &amp; berths</span>
            <span>${snap.hullWidth}×${snap.hullHeight} · ${snap.deckCount}d</span>
          </div>
          <div class="mini-progress"><div style="width:${Math.min(100, Math.max(hullPct, berthPct))}%"></div></div>
        </div>

        <div class="tier-ladder">${ladderHtml}</div>
        ${nextVesselHint}
        ${nextTier ? `<div class="card-sub progress-next">Next unlock: <strong>${nextTier.name}</strong></div>` : ''}
        <div class="card-sub">Hull, decks, vessels &amp; tech live in Ship Upgrades. Loans live in Finance.</div>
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
    const selector = document.getElementById('fleet-selector');
    const selectorSig = JSON.stringify([snap.activeShipId, snap.phase, snap.fleet]);
    if (selector && selectorSig !== this.lastFleetSelectorSig) {
      this.lastFleetSelectorSig = selectorSig;
      const emptyBerth = Array.from({ length: MAX_BERTHS }, (_, i) => i).find((i) => !snap.fleet.some((ship) => ship.berth === i));
      const activeShip = snap.fleet.find((ship) => ship.id === snap.activeShipId)!;
      selector.innerHTML = `
        <div class="fleet-selector-head">Active boat <span>${snap.fleet.length}/${MAX_BERTHS} berths</span></div>
        <div class="boat-selector-list" role="group" aria-label="Select active boat">
          ${snap.fleet.map((ship) => `<button type="button" class="boat-select-btn${ship.id === snap.activeShipId ? ' active' : ''}" data-select-ship="${ship.id}"
            aria-label="${VESSEL_CLASSES[ship.vesselClassId].name}, Berth ${ship.berth + 1}" aria-pressed="${ship.id === snap.activeShipId}"
            title="Berth ${ship.berth + 1} · ${VESSEL_CLASSES[ship.vesselClassId].name}" ${!inDrydock ? 'disabled' : ''}>
            ${hudIconMarkup(FLEET_ICONS[ship.vesselClassId])}<span class="boat-berth-number">${ship.berth + 1}</span>
          </button>`).join('')}
        </div>
        <div class="fleet-current-name">${VESSEL_CLASSES[activeShip.vesselClassId].name} · Berth ${activeShip.berth + 1}</div>
        <div class="fleet-hint">${inDrydock ? `${emptyBerth === undefined ? 'All five berths occupied' : `Berth ${emptyBerth + 1} empty`} · Select a boat to activate it` : 'Return to drydock to switch boats'}</div>`;
      selector.querySelectorAll<HTMLButtonElement>('[data-select-ship]').forEach((button) => {
        button.addEventListener('click', () => {
          const result = this.sim.selectShip(button.dataset.selectShip!);
          if (!result.ok && result.message) this.showToast(result.message, 'err');
        });
      });
    }
  }

  private renderLiveTicker(snap: SimSnapshot): void {
    const top = snap.logs[0];
    const topId = top?.id ?? 0;
    if (topId === this.lastTopLogId) return;
    this.lastTopLogId = topId;
    const ticker = document.getElementById('live-ticker');
    if (ticker && top) {
      ticker.replaceChildren();
      ticker.insertAdjacentHTML('afterbegin', hudIconMarkup('log'));
      const message = document.createElement('span');
      message.textContent = top.text;
      ticker.append(message);
      ticker.className = `live-ticker ${top.tone}`;
    }
  }

  private renderMinimapAndOverlays(snap: SimSnapshot): void {
    const body = document.getElementById('minimap-body');
    if (!body) return;
    const mode = this.bridge.getOverlayMode();
    const deck = this.bridge.getDeckInfo();
    const walls = this.bridge.getWallSegments(deck.activeDeck);
    const roomsOnDeck = snap.rooms.filter((r) => r.z === deck.activeDeck);

    document.querySelectorAll<HTMLElement>('[data-overlay]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.overlay === mode);
      btn.setAttribute('aria-pressed', String(btn.dataset.overlay === mode));
    });

    const sig = `${snap.activeShipId}|${snap.phase}|${mode}|${deck.activeDeck}/${deck.deckCount}|${deck.width}x${deck.height}|w${walls.length}|${deck.layoutRevision}|` +
      roomsOnDeck.map((r) => `${r.id}:${r.typeId}:${r.cells.length}:${r.broken ? 1 : 0}:${Math.round(r.cleanliness / 10)}`).join(',') +
      `|s${snap.staff.length}|d${snap.hallwayReport.disconnectedRoomIds.join(',')}|st${snap.hallwayReport.stairCells.map((c) => `${c.x},${c.y},${c.z}`).join(';')}`;
    if (sig === this.lastMinimapSig) return;
    this.lastMinimapSig = sig;

    const data = this.bridge.getOverlayData();
    const roomAtCell = new Map<string, (typeof roomsOnDeck)[number]>();
    for (const r of roomsOnDeck) {
      for (const c of r.cells) roomAtCell.set(`${c.x},${c.y}`, r);
    }
    const discSet = new Set(snap.hallwayReport.disconnectedRoomIds);
    const gw = this.sim.getGangwayCell(deck.activeDeck);
    const showEntry = deck.activeDeck > 0 || snap.phase === 'drydock';

    const cellPx = Math.max(8, Math.min(20, Math.floor(208 / Math.max(deck.width, 1))));
    const svgW = deck.width * cellPx + 2;
    const svgH = deck.height * cellPx + 2;

    let rectsSvg = '';
    for (let y = 0; y < deck.height; y++) {
      for (let x = 0; x < deck.width; x++) {
        if (!isVesselDeckCell(snap.vesselClassId, deck.width, deck.height, deck.deckCount, x, y, deck.activeDeck)) continue;
        if (this.bridge.isBuildableCell?.(x, y, deck.activeDeck) === false) continue;
        const room = roomAtCell.get(`${x},${y}`);
        const idx = y * deck.width + x;
        let fill = '#001724';

        if (mode === 'normal') {
          const isStair = snap.hallwayReport.stairCells.some(
            (s) => s.x === x && s.y === y && s.z === deck.activeDeck
          );
          if (isStair) fill = '#2b6cb0';
          else if (showEntry && x === gw.x && y === gw.y) fill = deck.activeDeck === 0 ? '#ff8c24' : '#2b6cb0';
          else if (room) {
            const category = ROOM_CATALOG[room.typeId].category;
            fill = room.broken
              ? '#b91c1c'
              : category === 'food' || category === 'fun'
                ? `url(#mm-${category})`
                : `#${ROOM_CATALOG[room.typeId].color.toString(16).padStart(6, '0')}`;
          }
        } else if (mode === 'flow') {
          if (room) {
            const st = snap.roomStaffing[room.id];
            fill = discSet.has(room.id)
              ? '#ff3d5a'
              : st?.status === 'closed'
                ? '#ef4444'
                : st?.status === 'understaffed'
                  ? '#f59e0b'
                  : '#22c55e';
          } else {
            fill = '#38bdf8';
          }
        } else {
          const val =
            mode === 'view'
              ? data.oceanView[idx]
              : mode === 'noise'
                ? data.noise[idx]
                : data.hygiene[idx];
          const st = getOverlayTileStyle(mode, val);
          fill = `#${st.color.toString(16).padStart(6, '0')}`;
        }

        if (isVesselStructureCell(snap.vesselClassId, deck.deckCount, x, y, deck.activeDeck, deck.width)) fill = '#63b5d3';
        const corner = deckCorner(deck.width, deck.height, x, y);
        const shape = corner ? `<polygon points="${cornerFloor(corner).map(p => `${1 + (p.x + 0.5) * cellPx},${1 + (p.y + 0.5) * cellPx}`).join(' ')}"`
          : `<rect x="${1 + x * cellPx}" y="${1 + y * cellPx}" width="${cellPx}" height="${cellPx}"`;
        rectsSvg += `${shape} stroke="#073449" stroke-width="0.5" fill="${corner && !room ? '#506777' : fill}" fill-opacity="${room || mode !== 'normal' ? '0.92' : '0.65'}">${corner ? '<title>Rounded corner — hallway carpet only</title>' : ''}</${corner ? 'polygon' : 'rect'}>`;
      }
    }

    // Crisp wall lines on exact tile edges
    let wallsSvg = '';
    for (const seg of walls) {
      if (seg.shape === 'curved') {
        const points = cornerArc(curvedWallCorner(seg)).map(p => `${1 + (p.x + 0.5) * cellPx},${1 + (p.y + 0.5) * cellPx}`);
        wallsSvg += `<polyline points="${points.join(' ')}" fill="none" stroke="#f6e2b8" stroke-width="1.5"/>`;
        continue;
      }
      const x0 = 1 + seg.x * cellPx;
      const y0 = 1 + seg.y * cellPx;
      let lx1 = x0;
      let ly1 = y0;
      let lx2 = x0;
      let ly2 = y0;
      if (seg.edge === 0) {
        lx2 = x0 + cellPx;
      } else if (seg.edge === 1) {
        lx1 = x0 + cellPx;
        lx2 = x0 + cellPx;
        ly2 = y0 + cellPx;
      } else if (seg.edge === 2) {
        ly1 = y0 + cellPx;
        lx2 = x0 + cellPx;
        ly2 = y0 + cellPx;
      } else {
        ly2 = y0 + cellPx;
      }
      const corner = deckCorner(deck.width, deck.height, seg.x, seg.y);
      if (!corner || !isCornerExteriorEdge(corner, seg.edge)) wallsSvg += `<line x1="${lx1}" y1="${ly1}" x2="${lx2}" y2="${ly2}" stroke="#f1f5f9" stroke-width="1.8" stroke-linecap="round" />`;
    }

    const gwCx = 1 + gw.x * cellPx + cellPx / 2;
    const gwCy = 1 + gw.y * cellPx + cellPx / 2;
    const gwMark = showEntry
      ? `<circle cx="${gwCx}" cy="${gwCy}" r="${Math.max(2.5, cellPx * 0.24)}" fill="${deck.activeDeck === 0 ? '#ff8c24' : '#ffd54f'}" stroke="#0b131e" stroke-width="1" />`
      : '';

    const deckTabs = Array.from({ length: deck.deckCount }, (_, z) => {
      const cnt = snap.rooms.filter((r) => r.z === z).length;
      return `<button type="button" class="mm-deck-tab ${z === deck.activeDeck ? 'active' : ''}" data-mm-deck="${z}" aria-label="Deck ${z + 1}, ${cnt} rooms">D${z + 1}<span>(${cnt})</span></button>`;
    }).join('');

    const legendByMode: Record<OverlayMode, string> = {
      normal:
        deck.activeDeck > 0
          ? 'Blueprint · Blue/Gold = Stairs'
          : showEntry
            ? 'Blueprint · Orange = Gangway · Blue = Stairs · Rounded corners = carpet only'
            : 'Blueprint · Blue = Stairs',
      view: '🌊 Ocean View: Cyan hull edges = +15%..+35% Cabin Fare!',
      noise: '🔊 Noise (dB): Red = Loud · Walls cut -42 dB!',
      hygiene: '🦠 Hygiene: Green = Smell/Clogs · Walls block odor!',
      flow: '🚶 Flow: Cyan = Hallway · Green = OK · Red = Blocked/Closed',
    };

    body.innerHTML = `
      <div class="mm-svg-wrap">
        <svg viewBox="0 0 ${svgW} ${svgH}" class="mm-svg" preserveAspectRatio="none" role="img" aria-label="Deck ${deck.activeDeck + 1} blueprint">
          <defs>
            <linearGradient id="mm-food" x2="0" y2="1"><stop stop-color="#ffe887"/><stop offset=".55" stop-color="#ff9b00"/><stop offset="1" stop-color="#ff5a00"/></linearGradient>
            <linearGradient id="mm-fun" x2="1" y2="0"><stop stop-color="#ff9af6"/><stop offset=".4" stop-color="#f000ea"/><stop offset="1" stop-color="#aa00ba"/></linearGradient>
          </defs>
          <rect x="0" y="0" width="${svgW}" height="${svgH}" rx="1" fill="#00121c" />
          ${rectsSvg}
          ${wallsSvg}
          ${gwMark}
        </svg>
      </div>
      <div class="mm-decks${deck.deckCount > 6 ? ' mm-decks-many' : ''}">${deckTabs}</div>
      <div class="mm-legend">${legendByMode[mode]}</div>
    `;

    body.querySelectorAll<HTMLElement>('[data-mm-deck]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.bridge.onSelectDeck(Number(btn.dataset.mmDeck));
      });
    });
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

    const stInfo = room ? snap.roomStaffing[room.id] : undefined;
    const envInfo = room ? snap.roomEnv[room.id] : undefined;
    const sig = room
      ? `${snap.activeShipId}:${room.id}:${room.typeId}:${room.rotation ?? 0}:${sel?.x},${sel?.y}:${room.cells.length}:${Math.round(room.cleanliness / 5)}:${room.broken ? 1 : 0}:${stInfo?.dirtCovered ? 1 : 0}:${snap.phase}:${snap.progressionTier}:${snap.hallwayReport.disconnectedRoomIds.includes(room.id) ? 1 : 0}:${stInfo?.status ?? ''}:${Math.round((stInfo?.multiplier ?? 1) * 100)}:${envInfo?.fareViewBonusPct ?? 0}:${envInfo?.noiseDb ?? 0}:${envInfo?.isSmelly ? 1 : 0}:${Math.floor(snap.funds / 10)}:${snap.staff.map((s) => `${s.id}:${s.assignedRoomId}`).join(',')}`
      : 'closed';
    if (sig === this.lastInspectorSig) return;
    this.lastInspectorSig = sig;

    if (!room) {
      el.className = 'room-inspector';
      el.setAttribute('aria-hidden', 'true');
      return;
    }

    const def = ROOM_CATALOG[room.typeId];
    const isDisconnected = snap.hallwayReport.disconnectedRoomIds.includes(room.id);
    const bunks = staffBunksForRoom(room.typeId, room.cells.length);
    const capDesc =
      bunks > 0
        ? `${room.cells.length} cell(s) · +${bunks} crew bunk${bunks === 1 ? '' : 's'} (${STAFF_BUNK_RULE_LABEL})`
        : def.countMode === 'per_room'
          ? `${room.cells.length} cell(s) · Fixed +${def.capacity} passengers/room`
          : stInfo
            ? `${room.cells.length} cell(s) · Handles ${stInfo.effectiveCapacity}/${stInfo.rawCapacity} passengers (${Math.round(stInfo.multiplier * 100)}%)`
            : `${room.cells.length} cell(s) · Serves ${room.cells.length * def.servePerCell} passengers`;

    const sizeFit = getCabinSizeFit(room);
    const sizeFitHtml =
      sizeFit?.hint
        ? `<div class="guide-warn">⚠ ${sizeFit.hint}</div>`
        : '';

    const staffingBadgeHtml =
      stInfo && (stInfo.requiredStaffCount > 0 || def.optionalCrew)
        ? stInfo.status === 'closed'
          ? `<div class="guide-err">⛔ ${stInfo.label} — Earns $0 until crewed! <button type="button" class="mini-act" id="insp-open-crew" style="margin-left:4px;">Hire Crew</button></div>`
          : stInfo.status === 'understaffed'
            ? `<div class="guide-warn">⚠ ${stInfo.label} <button type="button" class="mini-act" id="insp-open-crew" style="margin-left:4px;">Hire Crew</button></div>`
            : `<div class="pill ok-pill" style="align-self:flex-start;">${stInfo.label}</div>`
        : '';

    // In-place Zone Upgrade section (tied cleanly to SimTower Progression Tier!)
    let upgradeHtml = '';
    const upgradeChoices = def.upgradeOptions ?? (def.upgradesTo ? [def.upgradesTo] : []);
    if (upgradeChoices.length > 0) {
      const inDrydock = snap.phase === 'drydock';
      upgradeHtml = `<div class="upgrade-choice"><div class="assign-label">Choose this room's next specialty:</div>${upgradeChoices.map((targetId) => {
        const nextDef = ROOM_CATALOG[targetId];
        const reqTier = nextDef.requiredTier ?? 1;
        const tierDef = PROGRESSION_TIERS.find((t) => t.tier === reqTier);
        const tierOk = snap.progressionTier >= reqTier;
        const techDef = nextDef.requiredTech
          ? TECH_CATALOG.find((t) => t.id === nextDef.requiredTech)
          : undefined;
        const techOk = !nextDef.requiredTech || snap.unlockedTech.includes(nextDef.requiredTech);
        const unlocked = tierOk && techOk;
        const cost = this.sim.getDrydockCost(def.upgradeCosts?.[targetId] ?? def.upgradeCost ?? 0);
        const canUpgrade = inDrydock && unlocked && snap.funds >= cost;
        const label = !tierOk
          ? `${nextDef.shortLabel} · ${tierDef?.requirementLabel ?? `Tier ${reqTier}`}`
          : !techOk
            ? `${nextDef.shortLabel} · buy ${techDef?.name ?? 'license'} in Ship Upgrades`
            : !inDrydock
              ? `${nextDef.shortLabel} · upgrade in Drydock`
              : `⬆ ${nextDef.name} · $${cost.toLocaleString()}`;
        const licenseHint =
          tierOk && !techOk
            ? `<button type="button" class="mini-act" data-insp-open-unlocks>Open Ship Upgrades → Licenses</button>`
            : '';
        return `<button type="button" class="primary-btn" data-upgrade-zone="${targetId}" ${!canUpgrade ? 'disabled' : ''}>${label}</button>${licenseHint}`;
      }).join('')}</div>`;
    } else if (def.upgradeOnly) {
      upgradeHtml = `<div class="pill ok-pill" style="align-self:flex-start;">★ Max Tier Zone</div>`;
    }

    const assigned = snap.staff.filter((s) => isStaffAssignedToRoom(s, room.id));
    const eligibleStaff = snap.staff.filter((s) =>
      getEligibleRoomsForRole(s.role, snap.rooms).some((r) => r.id === room.id)
    );
    const staffPicker =
      eligibleStaff.length > 0
        ? `
          <div class="assign-label">
            Station eligible crew here (+30% Hands-On):
            <div class="assign-hint">Only roles that can work this room are shown.</div>
            <div class="assign-chip-row">
              ${eligibleStaff
                .map((s) => {
                  const on = isStaffAssignedToRoom(s, room.id);
                  const cellCost =
                    s.role === 'housekeeping'
                      ? housekeepingCellCostForRoom(room)
                      : s.role === 'janitor'
                        ? janitorCellCostForRoom(room)
                        : 0;
                  const remaining =
                    s.role === 'housekeeping'
                      ? housekeepingBudgetRemaining(s, snap.rooms)
                      : s.role === 'janitor'
                        ? janitorBudgetRemaining(s, snap.rooms)
                        : 0;
                  const dim =
                    (s.role === 'housekeeping' || s.role === 'janitor') &&
                    !on &&
                    cellCost > remaining;
                  const budgetTag =
                    s.role === 'housekeeping'
                      ? ` · ${remaining}/${HOUSEKEEPING_BUDGET} cells`
                      : s.role === 'janitor'
                        ? ` · ${remaining}/${JANITOR_CELL_BUDGET} cells`
                        : '';
                  return `<button type="button" class="assign-chip ${on ? 'selected' : ''} ${dim ? 'dimmed' : ''}" data-insp-toggle-staff="${s.id}" data-room="${room.id}" ${dim ? 'disabled' : ''}>
                    ${on ? '★ ' : ''}${s.name} · ${STAFF_ROLE_INFO[s.role].label}${budgetTag}
                  </button>`;
                })
                .join('')}
            </div>
          </div>`
        : snap.staff.length > 0
          ? `<div class="assign-hint">No hired crew can station in this room type — hire the right role in Crew.</div>`
          : '';

    const envChipsHtml = envInfo
      ? `<div class="env-chip-row">
          ${def.category === 'cabin' ? `<span class="pill ${envInfo.hasOceanView ? 'ok-pill' : 'locked-pill'}">${envInfo.hasOceanView ? `🌊 Ocean View +${envInfo.fareViewBonusPct}%` : '📦 Inside Cabin'}</span>` : ''}
          <span class="pill ${envInfo.isNoisy ? 'warn-pill' : 'locked-pill'}">${envInfo.isNoisy ? `🔊 ${envInfo.noiseDb} dB Noisy` : `🔇 ${envInfo.noiseDb} dB`}</span>
          ${envInfo.isSmelly ? `<span class="pill warn-pill">🦠 Odor (${envInfo.hygieneScore}%)</span>` : ''}
        </div>`
      : '';

    el.className = 'room-inspector open';
    el.setAttribute('aria-hidden', 'false');
    el.innerHTML = `
      <div class="card-head">
        <span class="swatch" style="background:#${def.color.toString(16).padStart(6, '0')}"></span>
        <strong>Room ${room.code} — ${def.name}</strong>
      </div>
      <div class="card-meta">${capDesc}</div>
      ${snap.phase === 'drydock'
        ? `<div class="card-sub">${def.fixedFootprint
          ? `R: rotate footprint · ${(room.rotation ?? 0) * 90}°`
          : 'R: rotate hovered or selected furniture · Shift+R: rotate all room contents · Walls and doors stay fixed'}</div>`
        : ''}
      ${envChipsHtml}
      ${staffingBadgeHtml}
      ${sizeFitHtml}
      ${isDisconnected ? `<div class="guide-err">⚠ No Hallway access from Gangway! Leave an empty corridor tile or delete a blocking wall.</div>` : ''}
      <div>Cleanliness: <strong>${Math.round(room.cleanliness)}%</strong> ${
        room.broken
          ? room.cleanliness <= FILTHY_CLEANLINESS_THRESHOLD
            ? '<span class="pill warn-pill">⚠ BROKEN — needs cleaning first, then Mechanic</span>'
            : '<span class="pill warn-pill">⚠ BROKEN — needs Mechanic</span>'
          : room.cleanliness <= FILTHY_CLEANLINESS_THRESHOLD
            ? stInfo?.dirtCovered
              ? '<span class="pill micro-pill">Filthy — recovering</span>'
              : '<span class="pill warn-pill">⚠ Filthy — may break</span>'
            : ''
      }</div>
      <div class="card-sub">Stationed: ${assigned.length > 0 ? assigned.map((a) => `★ ${a.name}`).join(', ') : 'Auto / Unassigned'}</div>
      ${upgradeHtml}
      ${staffPicker}
    `;

    el.querySelectorAll<HTMLElement>('[data-upgrade-zone]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const res = this.sim.upgradeRoomZone(room.id, btn.dataset.upgradeZone as RoomTypeId);
        if (!res.ok && res.message) this.showToast(res.message, 'err');
        else {
          this.showToast(`Room ${room.code} upgraded!`, 'ok');
          soundFx.playUpgrade();
        }
      });
    });
    el.querySelectorAll<HTMLElement>('[data-insp-open-unlocks]').forEach((btn) => {
      btn.addEventListener('click', () => this.toggleTopMenu('shipyard'));
    });
    el.querySelector('#insp-open-crew')?.addEventListener('click', () => {
      this.toggleTopMenu('crew');
    });
    el.querySelectorAll<HTMLElement>('[data-insp-toggle-staff]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const staffId = btn.dataset.inspToggleStaff!;
        const member = snap.staff.find((s) => s.id === staffId);
        if (!member) return;
        if (isStaffAssignedToRoom(member, room.id)) {
          if (member.role === 'housekeeping') {
            const res = this.sim.toggleHousekeepingRoom(staffId, room.id);
            if (!res.ok && res.message) this.showToast(res.message, 'err');
          } else if (member.role === 'janitor') {
            const res = this.sim.toggleJanitorRoom(staffId, room.id);
            if (!res.ok && res.message) this.showToast(res.message, 'err');
          } else {
            this.sim.assignStaffToRoom(staffId, null);
          }
        } else {
          this.sim.assignStaffToRoom(staffId, room.id);
        }
      });
    });
  }

  private renderDrawers(snap: SimSnapshot): void {
    const topDrawer = document.getElementById('top-drawer');
    const bottomDrawer = document.getElementById('bottom-drawer');
    if (!topDrawer || !bottomDrawer) return;

    if (this.openTopMenu) {
      topDrawer.className =
        this.openTopMenu === 'milestones' || this.openTopMenu === 'settings'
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
    if (ticker) ticker.style.display = this.openBottomMenu ? 'none' : '';
  }

  // ── TOP POPOVER SUBMENUS ───────────────────────────────────────────────────────────────

  /** Cash license cards (TECH_CATALOG). Stars/tier never auto-grant these. */
  private renderTechLicenseCards(snap: SimSnapshot): string {
    return TECH_CATALOG.map((t) => {
      const owned = snap.unlockedTech.includes(t.id);
      const reqOk = snap.voyageNumber >= t.minVoyages && snap.stars >= t.minStars;
      const canBuy = !owned && reqOk && snap.funds >= t.cost;
      const reqLabel = `${t.minStars}★ · ${t.minVoyages} voyage${t.minVoyages === 1 ? '' : 's'}`;
      return `
        <div class="card ${owned ? 'owned' : ''}">
          <div class="card-head">
            <strong>${t.name}</strong>
            <span class="${owned ? 'pill ok-pill' : 'price'}">${owned ? 'OWNED' : `$${t.cost}`}</span>
          </div>
          <div class="card-meta">${reqLabel}</div>
          <div class="card-sub">${t.description} <strong>${t.unlocksText}</strong></div>
          <button type="button" class="primary-btn" data-unlock-tech="${t.id}" ${!canBuy ? 'disabled' : ''}>
            ${owned ? 'Licensed' : !reqOk ? `Requires ${reqLabel}` : snap.funds < t.cost ? `Need $${t.cost}` : `Buy License ($${t.cost})`}
          </button>
        </div>`;
    }).join('');
  }

  private renderTopMenuHtml(snap: SimSnapshot, menu: TopMenuId): string {
    if (menu === 'settings') {
      const allCeilings = this.bridge.getShowAllCeilings();
      return `
        <div class="drawer-header">
          <h3>Settings</h3>
          <button type="button" class="drawer-close" data-close-drawer aria-label="Close settings">✕</button>
        </div>
        <div class="settings-options">
          <div class="row space-between"><span>Ship sound effects</span><button type="button" data-toggle-sound aria-pressed="${!soundFx.isMuted()}">${soundFx.isMuted() ? 'Off' : 'On'}</button></div>
          <div class="row space-between"><span>Show all deck ceilings</span><button type="button" data-toggle-ceilings aria-pressed="${allCeilings}" title="Default: ceilings only on lower decks to hide rake gaps. On: also roof enclosed rooms on the viewed deck.">${allCeilings ? 'On' : 'Off'}</button></div>
        </div>
        <p class="hint">Right-drag to pan · Alt/middle-drag to orbit · Scroll to zoom<br />V: reset view · R: rotate hovered or selected furniture or stairs in drydock<br />Shift+R: rotate all room contents · Walls and doors stay fixed<br />Ctrl+Z / Cmd+Z: undo the last 10 build moves in drydock<br />Q / E: switch decks · Esc: select<br />Space: pause · 1 / 2: sailing speed</p>`;
    }
    if (menu === 'crew' || menu === 'voyage') {
      return this.renderBottomMenuHtml(snap, menu);
    }
    const inDrydock = snap.phase === 'drydock';

    if (menu === 'shipyard') {
      const v = VESSEL_CLASSES[snap.vesselClassId];
      const nextId = VESSEL_ORDER[VESSEL_ORDER.indexOf(snap.vesselClassId) + 1];
      const nextV = nextId ? VESSEL_CLASSES[nextId] : null;
      const hullMaxed = snap.hullWidth >= v.maxWidth && snap.hullHeight >= v.maxHeight;
      const decksMaxed = snap.deckCount >= v.maxDecks;
      const widenCost = this.sim.getDrydockCost(v.widenHullCost);
      const deckCost = this.sim.getDrydockCost(v.stampDeckCost);
      const canWiden = inDrydock && !hullMaxed && snap.funds >= widenCost;
      const canStamp = inDrydock && !decksMaxed && snap.funds >= deckCost;

      const nextCard = nextV
        ? (() => {
            const net = this.sim.getDrydockCost(Math.max(0, nextV.purchaseCost - v.tradeInValue));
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
        : `<div class="card owned"><div class="card-head"><strong>${v.name} Commissioned!</strong><span class="pill ok-pill">MAX CLASS</span></div><div class="card-sub">Delivered at full size. No structural upgrades.</div></div>`;

      const berthsFull = snap.fleet.length >= MAX_BERTHS;
      const purchaseCards = VESSEL_ORDER.map((id) => {
        const ship = VESSEL_CLASSES[id];
        const cost = this.sim.getDrydockCost(ship.purchaseCost);
        const reqOk = snap.stars >= ship.minStars && snap.voyageNumber >= ship.minVoyages;
        const canBuy = inDrydock && !berthsFull && reqOk && snap.funds >= cost;
        return `<div class="card refit-card${ship.tier === 5 ? ' card-span-two' : ''}" data-purchase-card="${id}">
          <div class="card-head"><strong>${ship.name}</strong><span class="price">$${cost.toLocaleString()}</span></div>
          <div class="card-meta">${ship.baseWidth}×${ship.baseHeight} · ${ship.baseDecks} decks · Up to ${ship.maxCapacity} guests</div>
          <div class="card-sub">${ship.tagline}</div>
          <div class="card-sub">${berthsFull ? 'All five berths are occupied. Sell a ship below to free a berth, or trade in an existing ship to commission another class.' : `Keep your fleet. This boat becomes active in an empty berth (${snap.fleet.length}/${MAX_BERTHS} occupied).`}</div>
          ${!reqOk ? `<div class="card-req">Requires ${ship.minStars} stars &amp; ${ship.minVoyages} voyage(s)</div>` : ''}
          <button type="button" class="primary-btn" data-purchase-vessel="${id}" ${!canBuy ? 'disabled' : ''}>
            ${!inDrydock ? 'Return to Drydock' : berthsFull ? 'All 5 Berths Occupied' : `Purchase ($${cost.toLocaleString()})`}
          </button>
        </div>`;
      }).join('');

      const saleCards = snap.fleet.map((ship) => {
        const vessel = VESSEL_CLASSES[ship.vesselClassId];
        const proceeds = vesselSaleValue(ship.vesselClassId);
        const canSell = inDrydock && snap.fleet.length > 1;
        return `<div class="card">
          <div class="card-head"><strong>${vessel.name}</strong><span class="price">+$${proceeds.toLocaleString()}</span></div>
          <div class="card-meta">Berth ${ship.berth + 1}${ship.id === snap.activeShipId ? ' · Active ship' : ''} · ${ship.hullWidth}×${ship.hullHeight} · ${ship.deckCount} decks</div>
          <div class="card-sub">${proceeds === 0 ? 'Free Starter Boats have no cash resale value.' : 'Hull resale value; rooms and upgrades add no extra payout.'}</div>
          <button type="button" data-sell-ship="${ship.id}" ${!canSell ? 'disabled' : ''}>
            ${!inDrydock ? 'Return to Drydock' : snap.fleet.length <= 1 ? 'Keep at least one ship' : `Sell Ship (+$${proceeds.toLocaleString()})`}
          </button>
        </div>`;
      }).join('');

      const tierCards = PROGRESSION_TIERS.map((t) => {
        const unlocked = snap.progressionTier >= t.tier;
        const current = snap.progressionTier === t.tier;
        const itemsHtml = t.unlocks.map((u) => `<li>${unlocked ? '✅' : '🔒'} ${u}</li>`).join('');
        return `
          <div class="card ${current ? 'selected' : unlocked ? 'owned' : 'locked'}${t.tier === 5 ? ' card-span-two' : ''}" data-tier-card="${t.tier}">
            <div class="card-head">
              <strong>${t.name}</strong>
              <span class="pill ${unlocked ? 'ok-pill' : 'locked-pill'}">${current ? 'ACTIVE' : unlocked ? 'UNLOCKED' : `TIER ${t.tier}`}</span>
            </div>
            <div class="card-meta">${t.requirementLabel}</div>
            <ul class="tier-unlock-list">${itemsHtml}</ul>
          </div>`;
      }).join('');
      const techCards = this.renderTechLicenseCards(snap);

      return `
        <div class="drawer-header">
          <div>
            <h3>🔧 Ship Upgrades &amp; Star Unlocks · ${v.name} (${'★'.repeat(snap.stars)})</h3>
            <p class="drawer-sub">${v.fixedStructure ? 'Tiamat includes its complete hull and all decks. Build rooms on any deck; select a lower deck to work inside the ship.' : '1) Expand your hull or buy a bigger ship · 2) Buy room licenses below · 3) Click a room on deck to upgrade Lv 1 → Lv 2 → Lv 3 in Drydock.'}</p>
          </div>
          <button type="button" class="drawer-close" data-close-drawer>✕</button>
        </div>
        <div class="submenu-grid wide">
          <div class="card ${snap.hullAtMaxStats ? 'owned' : ''}">
            <div class="card-head">
              <strong>Current Ship: ${v.name}</strong>
              ${v.fixedStructure ? '<span class="pill ok-pill">Tier 5 · Full Size</span>' : snap.hullAtMaxStats ? '<span class="pill warn-pill">MAXED OUT</span>' : `<span class="pill ok-pill">Tier ${v.tier}/5</span>`}
            </div>
            <div class="card-meta">
              Top Deck ${snap.hullWidth}×${snap.hullHeight} (max ${v.maxWidth}×${v.maxHeight}) · ${snap.deckCount}/${v.maxDecks} Decks · ${snap.capacity}/${v.maxCapacity} Max Guests
            </div>
            <div class="card-sub">${v.tagline} ${v.fixedStructure ? 'Build across the solid stern terraces, deck wings and lower aft promenade. The open stern canyon stays clear on Decks 4–12.' : 'Each new top deck starts empty at the base size. Every lower deck gains one buildable stern balcony row, keeping existing rooms, walls and stairs together.'}</div>
            ${v.fixedStructure ? '<div class="card-sub">No structural upgrades — the complete hull and all 12 decks are included.</div>' : `<div class="row" style="margin-top:6px;">
              <button type="button" style="flex:1;" data-widen-hull ${!canWiden ? 'disabled' : ''}>
                ${hullMaxed ? 'Hull Maxed' : `Widen Hull ($${widenCost.toLocaleString()}${snap.builderDiscountPct > 0 ? ` · -${snap.builderDiscountPct}%` : ''})`}
              </button>
              <button type="button" style="flex:1;" data-stamp-deck ${!canStamp ? 'disabled' : ''}>
                ${decksMaxed ? 'Decks Maxed' : `+Add Upper Deck ($${deckCost.toLocaleString()}${snap.builderDiscountPct > 0 ? ` · -${snap.builderDiscountPct}%` : ''})`}
              </button>
            </div>`}
          </div>
          ${nextCard}
        </div>
        <div class="sub-section-title">Buy a New Ship</div>
        <p class="drawer-sub">Keep every existing boat, layout and crew. Only the selected boat operates; switch boats in Ship Progress while in drydock.</p>
        <div class="submenu-grid wide">${purchaseCards}</div>
        <div class="sub-section-title">Sell a Ship</div>
        <p class="drawer-sub">Free a berth and receive the listed cash payout. Selling removes that ship's rooms, crew and layout. Keep at least one ship; selling your active ship activates another boat.</p>
        <div class="submenu-grid wide">${saleCards}</div>
        ${snap.builderDiscountPct > 0 ? `<div class="guide-ok">👷 Builders on retainer: ${snap.builderDiscountPct}% off every Drydock construction and refit price shown above.</div>` : ''}
        <div class="sub-section-title">Licenses &amp; Tech (cash — required before room Upgrade)</div>
        <p class="drawer-sub">Stars/Tier only raise the ceiling. Buy each room license here, then click an existing zone on the deck to upgrade it in Drydock.</p>
        <div class="submenu-grid wide">${techCards}</div>
        <div class="sub-section-title">Tier Milestones (stars raise the ceiling; licenses cost cash above)</div>
        <div class="submenu-grid wide">${tierCards}</div>`;
    }

    if (menu === 'finance') {
      const loanCards = LOAN_OFFERS.map((offer) => `
        <div class="card">
          <div class="card-head">
            <strong>${offer.name}</strong>
            <span class="price">+$${offer.principal.toLocaleString()}</span>
          </div>
          <div class="card-meta">${Math.round(offer.interestRate * 100)}% interest · $${offer.paymentPerDay}/day</div>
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
            <span class="pill ${snap.debtBalance > 0 ? 'warn-pill' : 'ok-pill'}">Total Debt: $${snap.debtBalance.toLocaleString()} ($${snap.debtPaymentPerDay}/day)</span>
          </div>
          ${
            snap.debtBalance > 0
              ? `<div class="row" style="margin-top:4px;">
                  <button type="button" data-pay-debt="1000" ${snap.funds < Math.min(1000, snap.debtBalance) ? 'disabled' : ''}>Pay Down $1,000</button>
                  <button type="button" data-pay-debt="${snap.debtBalance}" ${snap.funds < snap.debtBalance ? 'disabled' : ''}>Pay Off All ($${snap.debtBalance.toLocaleString()})</button>
                </div>`
              : `<div class="card-sub">Currently 100% debt-free.</div>`
          }
          ${this.renderProfitHistoryHtml(snap.voyageHistory)}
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
                ${registryFlagSvg(flagId)}<strong>${f.name}</strong>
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
              ${registryFlagSvg(flagId)}<strong>${f.name}</strong>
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
            <p class="drawer-sub">${snap.canHotSwapFlags ? 'Velcro Multi-Flag Locker active! Hot-swap flags mid-voyage!' : 'Buy Velcro Multi-Flag Locker in Ship Upgrades → Licenses to hot-swap flags in International Waters.'}</p>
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

    if (menu === 'lights') {
      const { color, intensity, style, mount } = this.selectedLight;
      return `<div class="drawer-header"><div><h3>Ship Lights</h3>
        <p class="drawer-sub">Place inside, on the bow and stern decks, or below the waterline. Interiors light automatically. Decorative lights brighten at night.</p></div>
        <button type="button" class="drawer-close" data-close-drawer aria-label="Close lights">×</button></div>
        <div class="light-controls"><div class="light-palette" role="group" aria-label="Light color presets">
        ${SHIP_LIGHT_COLORS.map(preset => `<button type="button" class="light-swatch ${color === preset.color ? 'selected' : ''}" data-light-color="${preset.color}"
          style="--light-color:${preset.color}" title="${preset.name}" aria-label="${preset.name}" aria-pressed="${color === preset.color}" ${inDrydock ? '' : 'disabled'}></button>`).join('')}</div>
        <label class="light-setting">Mounting <select data-light-mount aria-label="Light mounting" ${inDrydock ? '' : 'disabled'}>
          <option value="deck" ${mount !== 'underwater' ? 'selected' : ''}>Decks (including bow &amp; stern)</option>
          <option value="underwater" ${mount === 'underwater' ? 'selected' : ''}>Underwater hull</option>
        </select></label>
        <label class="light-setting">Custom color <input type="color" data-light-custom aria-label="Custom light color" value="${color}" ${inDrydock ? '' : 'disabled'}></label>
        <label class="light-setting">Brightness <select data-light-intensity aria-label="Light brightness" ${inDrydock ? '' : 'disabled'}>
          ${[[0.5, 'Soft'], [1, 'Standard'], [2, 'Vivid']].map(([value, label]) => `<option value="${value}" ${Number(value) === intensity ? 'selected' : ''}>${label}</option>`).join('')}</select></label></div>
        <div class="submenu-grid">${SHIP_LIGHT_STYLES.map(option => `<button type="button" class="card clickable ${this.toolMode === 'light' && style === option.id ? 'selected' : ''}"
          data-build-light="${option.id}" ${inDrydock ? '' : 'disabled'}>
          <div class="light-fixture-preview ${option.id}" style="--light-color:${color}"><i></i></div>
          <div class="card-head"><strong>${option.name}</strong><span class="price">FREE</span></div><div class="card-sub">${option.detail}</div></button>`).join('')}</div>
        <p class="drawer-sub">${mount === 'underwater' ? 'Click along the hull perimeter to mount below the waterline. ' : ''}Click to place or recolor. Shift-click with the Lights tool to remove a fixture. R rotates; Esc returns to Select.</p>`;
    }

    if (menu === 'railings') {
      const sloped = this.selectedRailingTermination === 'sloped';
      const cards = (['metal', 'glass'] as const).map(style => `<button type="button"
        class="card clickable ${this.toolMode === 'railing' && this.selectedRailingStyle === style ? 'selected' : ''}"
        data-build-railing="${style}" ${inDrydock ? '' : 'disabled'}>
        <svg viewBox="0 0 140 70" width="140" height="70" aria-hidden="true" style="display:block;margin:0 auto 8px">
          <path d="M10 60H130" stroke="#567875" stroke-width="3"/>
          ${style === 'glass' ? `<path d="${sloped ? 'M12 57L42 17H98L128 57Z' : 'M12 57V17H128V57Z'}" fill="#8ccbd6" fill-opacity=".4" stroke="#a5dbe4"/>`
            : `<path d="${sloped ? 'M12 60L42 38H98L128 60' : 'M12 38H128'}" fill="none" stroke="#e2e4d7" stroke-width="3"/>`}
          <path d="${sloped ? 'M12 60L42 16H98L128 60' : 'M12 16H128'}" fill="none" stroke="#d0b682" stroke-width="4"/>
          <path d="${sloped ? 'M42 17V60M70 17V60M98 17V60' : 'M12 17V60M42 17V60M70 17V60M98 17V60M128 17V60'}" stroke="#e2e4d7" stroke-width="3"/>
        </svg>
        <div class="card-head"><strong>${style === 'metal' ? 'Classic Railing' : 'Glass Panel Railing'}</strong><span class="price">FREE</span></div>
        <div class="card-sub">${style === 'metal' ? 'The current brass handrail, pale posts and middle rail.' : 'Clear glass panels with a brass handrail and pale posts.'} ${sloped ? 'Open ends slope down to the deck.' : 'Open ends finish with a full-height upright.'}</div>
      </button>`).join('');
      return `<div class="drawer-header"><div><h3>Railings</h3><p class="drawer-sub">Choose the ends and style, then click the start and end of a run. Connected sections join together.</p></div>
        <button type="button" class="drawer-close" data-close-drawer>✕</button></div>
        <div style="display:flex;gap:8px;margin-bottom:12px;">
          <button type="button" class="card clickable ${sloped ? '' : 'selected'}" data-railing-termination="regular" aria-pressed="${!sloped}" ${inDrydock ? '' : 'disabled'}>Regular termination</button>
          <button type="button" class="card clickable ${sloped ? 'selected' : ''}" data-railing-termination="sloped" aria-pressed="${sloped}" ${inDrydock ? '' : 'disabled'}>Sloped down termination</button>
        </div><div class="submenu-grid">${cards}</div>`;
    }

    if (menu === 'walls') {
      const cards = WALL_OPTIONS.map((opt) => {
        const window = isWindowWall(opt.id);
        const glass = isGlassWall(opt.id) && !window;
        const slant = isSlantedWall(opt.id);
        const tinted = isTintedWall(opt.id);
        return `<button type="button" class="card clickable ${this.toolMode === 'wall' && this.selectedWallStyle === opt.id ? 'selected' : ''} ${!inDrydock ? 'dim' : ''}"
          data-build-wall="${opt.id}" ${!inDrydock ? 'disabled' : ''}>
          <svg viewBox="0 0 140 70" width="140" height="70" aria-hidden="true" style="display:block;margin:0 auto 8px">
            ${this.selectedWallShape === 'curved' ? `<path d="M20 40Q64 72 116 40V${slant ? 18 : 8}Q64 ${slant ? 50 : 40} ${slant ? 36 : 20} ${slant ? 18 : 8}Z" fill="${opt.accent}" fill-opacity="${glass ? '.6' : '1'}" stroke="#d0b47c" stroke-width="3"/>` : `
            <path d="M15 62H126L109 68H4Z" fill="#567875" opacity=".3"/>
            <path d="M20 60L${slant ? 36 : 20} ${glass ? 28 : 8}H${slant ? 122 : 106}L106 60Z" fill="${opt.accent}" fill-opacity="${glass ? tinted ? '.85' : '.4' : '1'}"/>
            ${window ? `<rect x="36" y="21" width="54" height="23" fill="${tinted ? '#294d60' : '#8ccbd6'}" fill-opacity="${tinted ? '.9' : '.4'}" stroke="#d0b47c" stroke-width="2"/>` : ''}
            <path d="M${slant ? 36 : 20} ${glass ? 28 : 8}H${slant ? 122 : 106}" stroke="#d0b47c" stroke-width="3"/>
            <path d="M20 60H106" stroke="#d0b47c" stroke-width="5"/>
            `}
          </svg>
          <div class="card-head"><span class="swatch" style="background:${opt.accent}"></span><strong>${this.selectedWallShape === 'curved' ? 'Curved ' : ''}${opt.name}</strong><span class="price">FREE</span></div>
          <div class="card-sub">${opt.detail}</div></button>`;
      }).join('');
      return `<div class="drawer-header"><div><h3>Walls &amp; Glass Panels</h3>
        <p class="drawer-sub">${inDrydock ? this.selectedWallShape === 'curved'
          ? 'Choose a finish, then click a tile to place a curved section. R rotates it; ship corners align to the hull. Curves are placed only by you.'
          : 'Choose a panel, then click the start and end of a straight wall. Glass panels also block passage.' : 'Return to Drydock to build walls and windows.'}</p></div>
        <button type="button" class="drawer-close" data-close-drawer>✕</button></div>
        <div style="display:flex;gap:8px;margin-bottom:12px;">
          <button type="button" class="card clickable ${!this.selectedWallShape ? 'selected' : ''}" data-wall-shape="straight" aria-pressed="${!this.selectedWallShape}">Straight sections</button>
          <button type="button" class="card clickable ${this.selectedWallShape === 'curved' ? 'selected' : ''}" data-wall-shape="curved" aria-pressed="${this.selectedWallShape === 'curved'}">Curved sections</button>
        </div>
        <div class="submenu-grid">${cards}</div>`;
    }

    if (menu === 'stairs') {
      const { deckCount } = this.bridge.getDeckInfo();
      const cards = STAIR_OPTIONS.map((opt) => {
        const active = this.toolMode === 'stairs' && this.selectedStairMode === opt.id;
        const unavailable = opt.id === 'single' && deckCount === 1;
        return `
          <button type="button" class="card clickable ${active ? 'selected' : ''} ${!inDrydock || unavailable ? 'dim' : ''}"
            data-build-stair="${opt.id}" ${!inDrydock || unavailable ? 'disabled' : ''}>
            <div class="card-head">
              <span class="swatch" style="background:${opt.accent}"></span>
              <strong>${opt.name}</strong>
              <span class="price">FREE</span>
            </div>
            <div class="card-meta">${this.stairDeckHint(opt.id)}</div>
            <div class="card-sub">${opt.detail}</div>
          </button>`;
      }).join('');
      return `
        <div class="drawer-header">
          <div>
            <h3>Stairs, Balconies &amp; Deck Links</h3>
            <p class="drawer-sub">${inDrydock
              ? 'Pick a stair type, then click a deck cell. Stairs must link every deck to the Gangway for Set Sail — the boarding cell is not a stair shaft.'
              : 'Return to Drydock to place or remodel stairs.'}</p>
          </div>
          <button type="button" class="drawer-close" data-close-drawer>✕</button>
        </div>
        <div class="submenu-grid">${cards}
          <button type="button" class="card clickable ${this.toolMode === 'balcony' ? 'selected' : ''} ${!inDrydock ? 'dim' : ''}"
            data-build-balcony ${!inDrydock ? 'disabled' : ''}>
            <div class="card-head"><span class="swatch" style="background:#73c9cd"></span><strong>Balcony</strong><span class="price">FREE</span></div>
            <div class="card-meta">Remove decking</div>
            <div class="card-sub">Click or drag to cut an opening in this deck. Use Clear or Shift-drag to restore decking. Clear rooms first; stairs and the Gangway stay protected.</div>
          </button>
        </div>`;
    }

    if (menu === 'cabins' || menu === 'food' || menu === 'fun' || menu === 'ops') {
      const group = ROOM_GROUPS[menu];
      const cards = group.ids
        .map((typeId) => {
          const def = ROOM_CATALOG[typeId];
          const reqTier = def.requiredTier ?? 1;
          const tierDef = PROGRESSION_TIERS.find((t) => t.tier === reqTier);
          const tierOk = snap.progressionTier >= reqTier;
          const techDef = def.requiredTech
            ? TECH_CATALOG.find((t) => t.id === def.requiredTech)
            : undefined;
          const techOk = !def.requiredTech || snap.unlockedTech.includes(def.requiredTech);
          const unlocked = tierOk && techOk;
          const active = this.toolMode === 'build' && this.selectedBuildRoom === typeId;
          const displayCost = this.sim.getDrydockCost(def.cost + (def.minFootprint || def.fixedFootprint || def.id === 'medbay' ? (def.minCells - 1) * def.costPerCell : 0));
          const displayCellCost = this.sim.getDrydockCost(def.costPerCell);
          const canAfford = snap.funds >= (def.minFootprint || def.fixedFootprint ? displayCost : Math.min(displayCost, displayCellCost));
          const wrongDeck = def.topDeckOnly && this.bridge.getDeckInfo().activeDeck !== snap.deckCount - 1;

          if (!unlocked) {
            return `
              <div class="card locked">
                <div class="card-head">
                  <span class="swatch" style="background:#${def.color.toString(16).padStart(6, '0')}"></span>
                  <strong>${def.name}</strong>
                  <span class="pill locked-pill">${tierOk ? 'LICENSE' : `Tier ${reqTier}`}</span>
                </div>
                <div class="card-sub">${
                  tierOk
                    ? `Buy the <strong>${techDef?.name ?? 'license'}</strong> in Ship Upgrades → Licenses ($${techDef?.cost ?? 0}).`
                    : `Unlocks at <strong>${tierDef?.requirementLabel ?? `Tier ${reqTier}`}</strong>${techDef ? ` + ${techDef.name} license` : ''}.`
                } ${def.chaosHint}</div>
              </div>`;
          }

          const statLine = [
            typeId === 'medbay' ? '2 spaces minimum · 1 nurse\'s station + 1 bed' : null,
            typeId === 'swimming_pool' || typeId === 'square_pool' || typeId === 'cabana' ? '1 tile minimum · Drag to resize' : null,
            def.topDeckOnly ? `Top deck only · ${def.fixedFootprint ? `Fixed ${def.fixedFootprint.width} × ${def.fixedFootprint.height}` : `${def.minFootprint!.width} × ${def.minFootprint!.height} minimum`}${wrongDeck ? ` · Switch to Deck ${snap.deckCount}` : ''}` : null,
            def.fixedFootprint ? 'Click to place · R rotates footprint · cannot resize' : typeId === 'hallway'
              ? 'Free walkway · keeps rooms connected'
              : def.staffCapacity > 0
                ? STAFF_BUNK_RULE_LABEL
                : def.countMode === 'per_room'
                  ? `+${def.capacity} passengers/room`
                  : `Serves ${def.servePerCell}/cell (+$${displayCellCost}/tile)`,
            def.spendPerRoom > 0
              ? def.countMode === 'per_room'
                ? `$${def.spendPerRoom}/room`
                : `$${def.spendPerRoom}/guest`
              : null,
          ].filter(Boolean).join(' · ');

          return `
            <button type="button" class="card clickable ${active ? 'selected' : ''} ${!inDrydock || !canAfford || wrongDeck ? 'dim' : ''}"
              data-build-room="${typeId}" ${!inDrydock || wrongDeck ? 'disabled' : ''}>
              <div class="card-head">
                <span class="swatch" style="background:#${def.color.toString(16).padStart(6, '0')}"></span>
                <strong>${def.name}</strong>
                <span class="price">${displayCost > 0 ? `$${displayCost}${snap.builderDiscountPct > 0 ? ` (-${snap.builderDiscountPct}%)` : ''}` : 'FREE'}</span>
              </div>
              <div class="card-meta">${statLine}${def.upkeepPerDay > 0 ? ` · -$${def.upkeepPerDay}/day` : ''}</div>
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
            <div class="card-head"><strong>Smart Manager (Chief Purser AI)</strong><span class="pill locked-pill">License Required</span></div>
            <div class="card-sub">Buy the Smart Manager license in Ship Upgrades → Licenses to auto-dispatch crew. Meanwhile, assign crew to specific rooms for +30% speed &amp; revenue-linked tips!</div>
          </div>`;

      const roles: StaffRole[] = [
        'janitor',
        'housekeeping',
        'short_order_cook',
        'bartender',
        'entertainer',
        'builder',
        'mechanic',
        'dealer',
        'chef',
        'waiter',
        'medic',
      ];
      const roleIcon: Record<StaffRole, string> = {
        janitor: '🧹',
        housekeeping: '🧼',
        short_order_cook: '🍳',
        bartender: '🍸',
        entertainer: '🎩',
        builder: '👷',
        mechanic: '🔧',
        dealer: '🎲',
        chef: '👨‍🍳',
        waiter: '🍽️',
        medic: '🩺',
      };

      const staffingRows = snap.rooms
        .map((room) => ({ room, staffing: snap.roomStaffing[room.id], def: ROOM_CATALOG[room.typeId] }))
        .filter(
          ({ staffing, def }) =>
            (staffing?.requiredStaffCount ?? 0) > 0 || Boolean(def.optionalCrew)
        )
        .sort((a, b) => {
          const aOpt = a.def.optionalCrew ? 1 : 0;
          const bOpt = b.def.optionalCrew ? 1 : 0;
          const aShort =
            !a.def.optionalCrew && a.staffing.coveringStaffCount < a.staffing.requiredStaffCount
              ? 0
              : 1;
          const bShort =
            !b.def.optionalCrew && b.staffing.coveringStaffCount < b.staffing.requiredStaffCount
              ? 0
              : 1;
          return aShort - bShort || aOpt - bOpt || a.room.code.localeCompare(b.room.code);
        })
        .map(({ room, staffing, def }) => {
          const role = staffing.primaryRole;
          const roleLabel = role ? STAFF_ROLE_INFO[role].label : 'crew';
          const supplied = Math.floor(staffing.coveringStaffCount);
          const required = Math.ceil(staffing.requiredStaffCount);
          const ready = def.optionalCrew || supplied >= required;
          const assigned = snap.staff
            .filter((member) => isStaffAssignedToRoom(member, room.id))
            .map((member) => member.name)
            .join(', ');
          const coverage = def.optionalCrew
            ? supplied > 0
              ? `${roleLabel} on floor · drink spend up`
              : `${roleLabel} optional · full Fun unattended`
            : `${supplied}/${required} ${roleLabel}`;
          return `<div class="staffing-row ${ready ? 'ready' : 'short'}">
            <strong>${room.code} · ${def.shortLabel}</strong>
            <span>${coverage}</span>
            <em>${assigned || (snap.smartManagerEnabled ? 'Auto-dispatch' : def.optionalCrew ? 'Optional' : 'Needs assignment')}</em>
          </div>`;
        })
        .join('');

      const staffingGuide = `
        <div class="card staffing-plan">
          <div class="card-head"><strong>Staffing plan</strong><span class="pill ${staffingRows ? 'micro-pill' : 'ok-pill'}">Room by room</span></div>
          <div class="staffing-steps"><b>1</b> Hire a position <b>2</b> Tap that person <b>3</b> Pick a room code</div>
          ${snap.phase === 'drydock' ? `<div class="guide-ok">Drydock is timeless (clock stopped). Any HK/Janitor instantly cleans their whole role pool on enter/hire/assign; any Mechanic instantly repairs clean broken rooms. Free — no wage drain.</div>` : ''}
          ${snap.builderDiscountPct > 0 ? `<div class="guide-ok">Shipyard Builders active: ${snap.builderDiscountPct}% off room construction, upgrades, hull work, and refits.</div>` : ''}
          <div class="guide-ok">Fed / Fun / Health: each open room adds its catalog hungerRelief / boredomRelief / healthRelief × throughput (cells × servePerCell × clean × staff). Bars raise Fed. Cooks/chefs/bartenders/dealers/entertainers/medics still add role boosts.</div>
          ${(() => {
            const popup = snap.brokenRoomPopup;
            const pct = (n: number) => `${Math.round(n * 1000) / 10}%`;
            const curve = popup.curve
              .map((p) => `${p.density}/deck → ${pct(p.share)}`)
              .join(' · ');
            return `<div class="guide-ok">Broken-room pop-up stays in every voyage event pick (incl. perpetual) at Mechanics÷decks share: you ${popup.mechanics} Mech / ${popup.decks} deck${popup.decks === 1 ? '' : 's'} = ${popup.density.toFixed(2)} → <strong>${pct(popup.share)}</strong>. Curve: ${curve}. Independent of dirt; toilet story choices unchanged.</div>`;
          })()}
          <div class="staffing-queue">${staffingRows || '<div class="pos-empty">No crew rooms built yet. Slot Floors & Pool Decks run full Fun unattended (Waiter optional for drink spend).</div>'}</div>
        </div>`;

      const positionCards = roles
        .map((role) => {
          const info = STAFF_ROLE_INFO[role];
          const tierOk = snap.progressionTier >= info.requiredTier;
          const techDef = info.requiredTech
            ? TECH_CATALOG.find((t) => t.id === info.requiredTech)
            : undefined;
          const techOk = !info.requiredTech || snap.unlockedTech.includes(info.requiredTech);
          const unlocked = tierOk && techOk;
          const hasBunk = snap.staff.length < snap.staffCapacity;
          const canHire = unlocked && hasBunk && snap.funds >= info.hireCost;
          const members = snap.staff.filter((m) => m.role === role);

          if (!unlocked) {
            return `
              <div class="pos-card locked">
                <div class="pos-head">
                  <span class="pos-icon">${roleIcon[role]}</span>
                  <div class="pos-id">
                    <strong>${info.label}</strong>
                    <span class="pos-meta">$${info.hireCost} hire · $${info.wagePerDay}/day</span>
                  </div>
                  <span class="pill locked-pill">${tierOk ? 'LICENSE' : `Tier ${info.requiredTier}`}</span>
                </div>
                <div class="pos-perk">${info.perkSummary}</div>
                <div class="pos-people"><div class="pos-empty">${
                  tierOk
                    ? `Buy the ${techDef?.name ?? 'license'} in Ship Upgrades → Licenses ($${techDef?.cost ?? 0}).`
                    : `Unlocks at Tier ${info.requiredTier}${techDef ? ` + ${techDef.name} license` : ''}.`
                }</div></div>
              </div>`;
          }

          const hireLabel = !hasBunk
            ? 'No bunk'
            : snap.funds < info.hireCost
              ? `Need $${info.hireCost}`
              : 'Hire';
          const people =
            members.length === 0
              ? `<div class="pos-empty">No one hired yet.</div>`
              : members
                  .map((m) => {
                    const assignedIds = getAssignedRoomIds(m);
                    const assignedRooms = assignedIds
                      .map((id) => snap.rooms.find((r) => r.id === id))
                      .filter(Boolean);
                    const active = snap.rooms.find((r) => r.id === m.activeRoomId);
                    const badge =
                      assignedRooms.length > 0
                        ? `<span class="pill micro-pill">★ +30% (${assignedRooms.map((r) => r!.code).join(', ')})</span>`
                        : snap.smartManagerEnabled
                          ? `<span class="pill ok-pill">Auto${active ? ` → ${active.code}` : ''}</span>`
                          : `<span class="pill warn-pill">Roam (35%)</span>`;
                    const eligible = getEligibleRoomsForRole(m.role, snap.rooms);
                    const remaining =
                      m.role === 'housekeeping'
                        ? housekeepingBudgetRemaining(m, snap.rooms)
                        : m.role === 'janitor'
                          ? janitorBudgetRemaining(m, snap.rooms)
                          : 0;
                    const budgetHint =
                      m.role === 'housekeeping'
                        ? ` · Cells left: ${remaining}/${HOUSEKEEPING_BUDGET}`
                        : m.role === 'janitor'
                          ? ` · Cells left: ${remaining}/${JANITOR_CELL_BUDGET}`
                          : '';
                    const chips =
                      eligible.length === 0
                        ? `<div class="assign-hint">${eligibleAssignmentHint(m.role, 0)}</div>`
                        : `<div class="assign-hint">${eligibleAssignmentHint(m.role, eligible.length)}${budgetHint}</div>
                          <div class="assign-chip-row">
                            <button type="button" class="assign-chip ${assignedIds.length === 0 ? 'selected' : ''}" data-assign-clear="${m.id}">
                              ${snap.smartManagerEnabled ? 'Auto' : 'Unassigned'}
                            </button>
                            ${eligible
                              .map((r) => {
                                const on = isStaffAssignedToRoom(m, r.id);
                                const cells =
                                  m.role === 'housekeeping'
                                    ? housekeepingCellCostForRoom(r)
                                    : m.role === 'janitor'
                                      ? janitorCellCostForRoom(r)
                                      : 0;
                                const dim =
                                  (m.role === 'housekeeping' || m.role === 'janitor') &&
                                  !on &&
                                  cells > remaining;
                                const costTag =
                                  m.role === 'housekeeping' || m.role === 'janitor'
                                    ? ` · ${cells}c`
                                    : '';
                                return `<button type="button" class="assign-chip ${on ? 'selected' : ''} ${dim ? 'dimmed' : ''}" data-assign-room="${m.id}" data-room="${r.id}" ${dim ? 'disabled' : ''}>
                                  ${on ? '★ ' : ''}${r.code} ${ROOM_CATALOG[r.typeId].shortLabel}${costTag}
                                </button>`;
                              })
                              .join('')}
                          </div>`;
                    const expanded = this.expandedCrew.has(m.id);
                    return `
                      <div class="pos-person ${expanded ? 'expanded' : ''}">
                        <div class="pos-person-head">
                          <button type="button" class="pos-person-toggle" data-toggle-crew="${m.id}" aria-expanded="${expanded}">
                            <span class="pos-person-name">${m.name}</span>
                            ${badge}
                            ${m.tipsEarned > 0 ? `<span class="tip-badge">Tips: $${m.tipsEarned}</span>` : ''}
                            <span class="pos-person-action">${assignedIds.length > 0 ? 'Change' : 'Station'}</span>
                            <span class="pos-caret">${expanded ? '▴' : '▾'}</span>
                          </button>
                          <button type="button" class="crew-release" data-fire-staff="${m.id}" title="Release ${m.name}">✕</button>
                        </div>
                        ${expanded ? `<div class="pos-person-station">${chips}</div>` : ''}
                      </div>`;
                  })
                  .join('');

          return `
            <div class="pos-card">
              <div class="pos-head">
                <span class="pos-icon">${roleIcon[role]}</span>
                <div class="pos-id">
                  <strong>${info.label}</strong>
                  <span class="pos-meta">$${info.hireCost} hire · $${info.wagePerDay}/day</span>
                </div>
                <span class="pill ${members.length > 0 ? 'ok-pill' : 'micro-pill'}">${members.length} hired</span>
                <button type="button" class="primary-btn crew-hire" data-hire-role="${role}" ${!canHire ? 'disabled' : ''}>
                  ${hireLabel}
                </button>
              </div>
              <div class="pos-perk">${info.perkSummary}</div>
              <div class="pos-people">${people}</div>
            </div>`;
        })
        .join('');

      return `
        <div class="drawer-header">
          <div>
            <h3>Crew & Smart Manager (${snap.staff.length} / ${snap.staffCapacity} Crew Cabin Bunks)</h3>
            <p class="drawer-sub">${snap.staff.length >= snap.staffCapacity ? 'Crew quarters full! Zone or enlarge a Crew Cabin (1 bunk per cell) in 🛏 Cabins to hire more.' : 'Tap a crew member to open their stationing options (+30%); housekeeping multi-selects cabins until the cell budget is spent.'}</p>
          </div>
          <button type="button" class="drawer-close" data-close-drawer>✕</button>
        </div>
        ${smBanner}
        ${staffingGuide}
        <div class="sub-section-title">Crew Positions</div>
        <div class="pos-grid">${positionCards}</div>`;
    }

    if (menu === 'voyage') {
      const lengthCards = CRUISE_LENGTH_ORDER.map((id) => {
        const def = CRUISE_LENGTHS[id];
        const unlocked = snap.unlockedCruiseLengths.includes(id);
        const selected = snap.selectedCruiseLength === id;
        if (!unlocked) {
          const reqTier = def.minStars;
          const tierDef = PROGRESSION_TIERS.find((t) => t.tier === reqTier);
          return `
            <div class="card locked">
              <div class="card-head">
                <strong>${def.name}</strong>
                <span class="pill locked-pill">Tier ${reqTier}</span>
              </div>
              <div class="card-meta">×${def.fareMultiplier.toFixed(2)} fares</div>
              <div class="card-sub">${def.description}</div>
              <div class="card-req">Auto-unlocks at ${tierDef?.requirementLabel ?? `Tier ${reqTier}`}</div>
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

      const routePoints = this.getVoyageRoutePoints(snap);
      const polyPts = routePoints.map((p) => `${p.x},${p.y}`).join(' ');
      const showHomeNode = snap.selectedCruiseLength !== 'perpetual' && !snap.isPerpetualVoyage;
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

      const durationHint =
        snap.selectedCruiseLength === 'day_trip'
          ? 'Day Tripper: 1 port'
          : snap.selectedCruiseLength === 'weekend'
            ? 'Weekend: up to 2 ports'
            : snap.selectedCruiseLength === 'week_liner'
              ? '5-Day Week: up to 4 ports'
              : 'Perpetual: cycles every port on your itinerary (up to 4)';

      return `
        <div class="drawer-header">
          <div>
            <h3>Voyage Planner · Ports (${snap.selectedRoute.length}/${snap.maxRouteStops} stops) & Cruise Duration</h3>
            <p class="drawer-sub">Ports unlock with longer duration — ${durationHint}. Endgame Perpetual Casino cycles the full route!</p>
          </div>
          <button type="button" class="drawer-close" data-close-drawer>✕</button>
        </div>
        <div class="submenu-split">
          <div>
            <div class="route-map-wrap">
              <svg viewBox="0 0 100 90" class="route-map" id="vp-route-map">
                <rect x="0" y="0" width="100" height="90" fill="#0c1b2a" rx="4" />
                <path d="M 0,18 Q 22,12 18,44 T 10,85 L 0,90 Z" fill="#1b332d" opacity="0.85" />
                <circle cx="66" cy="36" r="6" fill="#1e3b34" opacity="0.7" />
                <circle cx="80" cy="72" r="5" fill="#1e3b34" opacity="0.7" />
                <polyline points="${polyPts}" fill="none" stroke="#ffd54f" stroke-width="1.3" stroke-dasharray="2.5 2" opacity="0.85" />
                ${
                  showHomeNode
                    ? `<circle cx="${HOME_PORT.mapX}" cy="${HOME_PORT.mapY}" r="3.6" fill="#6bcf8e" stroke="#0b1420" stroke-width="1.2" />
                <text x="${HOME_PORT.mapX}" y="${HOME_PORT.mapY + 8}" text-anchor="middle" font-size="3.4" fill="#6bcf8e">Home Pier</text>`
                    : ''
                }
                ${portNodesSvg}
                <g id="vp-ship">
                  <path d="M-3.2,1.1 L3.2,1.1 L2.2,2.8 L-2.2,2.8 Z" fill="#ffd54f" stroke="#0b1420" stroke-width="0.55" />
                  <path d="M0,0.4 L0,-3.4 L2.2,-0.2 Z" fill="#ffffff" opacity="0.95" />
                </g>
              </svg>
            </div>
            <div class="sub-section-title">Cruise Duration & Endgame</div>
            <div class="submenu-grid" style="grid-template-columns:1fr;">${lengthCards}</div>
          </div>
          <div>
            <div class="sub-section-title" style="margin-top:0;">Ports of Call · ${durationHint}</div>
            <div class="submenu-grid">${portCards}</div>
          </div>
        </div>`;
    }

    if (menu === 'unlocks') {
      const cards = PROGRESSION_TIERS.map((t) => {
        const unlocked = snap.progressionTier >= t.tier;
        const current = snap.progressionTier === t.tier;
        const itemsHtml = t.unlocks.map((u) => `<li>${unlocked ? '✅' : '🔒'} ${u}</li>`).join('');
        return `
          <div class="card ${current ? 'selected' : unlocked ? 'owned' : 'locked'}${t.tier === 5 ? ' card-span-two' : ''}" data-tier-card="${t.tier}">
            <div class="card-head">
              <strong>${t.name}</strong>
              <span class="pill ${unlocked ? 'ok-pill' : 'locked-pill'}">${current ? 'CURRENT TIER' : unlocked ? 'UNLOCKED' : `TIER ${t.tier}`}</span>
            </div>
            <div class="card-meta">${t.requirementLabel}</div>
            <div class="card-sub">${t.summary}</div>
            <ul class="tier-unlock-list">${itemsHtml}</ul>
          </div>`;
      }).join('');

      return `
        <div class="drawer-header">
          <div>
            <h3>SimTower Progression Ladder · Currently Tier ${snap.progressionTier}/5 (${'★'.repeat(snap.stars)} · Rep ${snap.reputation}${snap.nextStarRep !== null ? `/${snap.nextStarRep}` : ''})</h3>
            <p class="drawer-sub">Stars raise your Tier ceiling. Room &amp; crew licenses are separate cash purchases below — no free auto-grants. Prefer top-bar <strong>Upgrades</strong> for the same license list.</p>
          </div>
          <button type="button" class="drawer-close" data-close-drawer>✕</button>
        </div>
        <div class="submenu-grid wide">${cards}</div>
        <div class="sub-section-title">Licenses &amp; Tech (cash purchases)</div>
        <div class="submenu-grid wide">${this.renderTechLicenseCards(snap)}</div>`;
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
    container.querySelector('[data-toggle-sound]')?.addEventListener('click', () => {
      const muted = soundFx.toggleMute();
      const button = document.getElementById('btn-mute');
      if (button) this.renderSoundButton(button, muted);
      this.forceRefresh();
    });
    container.querySelector('[data-toggle-ceilings]')?.addEventListener('click', () => {
      this.bridge.onToggleShowAllCeilings();
      this.forceRefresh();
    });
    container.querySelectorAll<HTMLElement>('[data-open-bottom]').forEach((btn) => {
      btn.addEventListener('click', () => this.toggleBottomMenu(btn.dataset.openBottom as BottomMenuId));
    });
    container.querySelectorAll<HTMLElement>('[data-open-top]').forEach((btn) => {
      btn.addEventListener('click', () => this.toggleTopMenu(btn.dataset.openTop as TopMenuId));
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

    container.querySelectorAll<HTMLElement>('[data-build-stair]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.buildStair as StairMode;
        this.stairPlacementHint = null;
        this.toolMode = 'stairs';
        this.selectedStairMode = mode;
        this.openBottomMenu = null;
        this.bridge.onSelectTool('stairs', undefined, mode);
        this.forceRefresh();
      });
    });

    container.querySelectorAll<HTMLElement>('[data-build-balcony]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.toolMode = 'balcony';
        this.openBottomMenu = null;
        this.bridge.onSelectTool('balcony');
        this.forceRefresh();
      });
    });

    container.querySelectorAll<HTMLElement>('[data-railing-termination]').forEach(btn => {
      btn.addEventListener('click', () => {
        this.selectedRailingTermination = btn.dataset.railingTermination as RailingTermination;
        if (this.toolMode === 'railing') this.bridge.onSelectTool('railing', undefined, undefined, undefined, undefined,
          { style: this.selectedRailingStyle, termination: this.selectedRailingTermination });
        this.forceRefresh();
      });
    });

    container.querySelectorAll<HTMLElement>('[data-build-railing]').forEach(btn => {
      btn.addEventListener('click', () => {
        this.selectedRailingStyle = btn.dataset.buildRailing as RailingStyle;
        this.toolMode = 'railing';
        this.openBottomMenu = null;
        this.bridge.onSelectTool('railing', undefined, undefined, undefined, undefined,
          { style: this.selectedRailingStyle, termination: this.selectedRailingTermination });
        this.forceRefresh();
      });
    });

    const updateLight = () => {
      if (this.toolMode === 'light') this.bridge.onSelectTool('light', undefined, undefined, undefined, undefined, undefined, this.selectedLight);
      this.forceRefresh();
    };
    container.querySelectorAll<HTMLElement>('[data-light-color]').forEach(btn => btn.addEventListener('click', () => {
      this.selectedLight = { ...this.selectedLight, color: btn.dataset.lightColor! }; updateLight();
    }));
    container.querySelector<HTMLInputElement>('[data-light-custom]')?.addEventListener('change', event => {
      this.selectedLight = { ...this.selectedLight, color: (event.target as HTMLInputElement).value }; updateLight();
    });
    container.querySelector<HTMLSelectElement>('[data-light-mount]')?.addEventListener('change', event => {
      this.selectedLight = { ...this.selectedLight, mount: (event.target as HTMLSelectElement).value as ShipLightOptions['mount'] };
      updateLight();
    });
    container.querySelector<HTMLSelectElement>('[data-light-intensity]')?.addEventListener('change', event => {
      this.selectedLight = { ...this.selectedLight, intensity: Number((event.target as HTMLSelectElement).value) }; updateLight();
    });
    container.querySelectorAll<HTMLElement>('[data-build-light]').forEach(btn => btn.addEventListener('click', () => {
      this.selectedLight = { ...this.selectedLight, style: btn.dataset.buildLight as ShipLightStyle };
      this.toolMode = 'light'; this.openBottomMenu = null;
      this.bridge.onSelectTool('light', undefined, undefined, undefined, undefined, undefined, this.selectedLight);
      this.forceRefresh();
    }));

    container.querySelectorAll<HTMLElement>('[data-build-wall]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectedWallStyle = btn.dataset.buildWall as WallStyle;
        this.toolMode = 'wall';
        this.openBottomMenu = null;
        this.bridge.onSelectTool('wall', undefined, undefined, this.selectedWallStyle, this.selectedWallShape);
        this.forceRefresh();
      });
    });

    container.querySelectorAll<HTMLElement>('[data-wall-shape]').forEach(btn => {
      btn.addEventListener('click', () => {
        this.selectedWallShape = btn.dataset.wallShape === 'curved' ? 'curved' : undefined;
        this.forceRefresh();
      });
    });

    container.querySelector('[data-widen-hull]')?.addEventListener('click', () => {
      const res = this.sim.widenVesselHull();
      if (!res.ok && res.message) this.showToast(res.message, 'err');
      else {
        this.showToast('Hull widened!', 'ok');
        soundFx.playUpgrade();
      }
    });

    container.querySelector('[data-stamp-deck]')?.addEventListener('click', () => {
      const res = this.sim.stampVesselDeck();
      if (!res.ok && res.message) this.showToast(res.message, 'err');
      else {
        this.showToast('New deck stamped!', 'ok');
        soundFx.playUpgrade();
      }
    });

    container.querySelectorAll<HTMLElement>('[data-upgrade-vessel]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const res = this.sim.upgradeVesselClass(btn.dataset.upgradeVessel as VesselClassId);
        if (!res.ok && res.message) this.showToast(res.message, 'err');
        else {
          this.showToast('New Vessel Class commissioned!', 'ok');
          soundFx.playUpgrade();
        }
      });
    });

    container.querySelectorAll<HTMLElement>('[data-purchase-vessel]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const res = this.sim.purchaseVessel(btn.dataset.purchaseVessel as VesselClassId);
        if (!res.ok && res.message) this.showToast(res.message, 'err');
        else {
          this.showToast('Ship purchased! Your other boats are safely berthed.', 'ok');
          soundFx.playUpgrade();
        }
      });
    });

    container.querySelectorAll<HTMLButtonElement>('[data-sell-ship]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const ship = this.sim.getOwnedShips().find((owned) => owned.id === btn.dataset.sellShip);
        if (!ship) return;
        const proceeds = vesselSaleValue(ship.vesselClassId);
        if (!window.confirm(`Sell ${VESSEL_CLASSES[ship.vesselClassId].name} in Berth ${ship.berth + 1} for $${proceeds.toLocaleString()}? Its rooms, crew and layout will be removed. This cannot be undone.`)) return;
        const res = this.sim.sellShip(ship.id);
        if (!res.ok) {
          if (res.message) this.showToast(res.message, 'err');
        } else {
          this.showToast(`Ship sold for $${proceeds.toLocaleString()}! Berth ${ship.berth + 1} is available.`, 'ok');
          soundFx.playCash();
        }
      });
    });

    container.querySelectorAll<HTMLElement>('[data-take-loan]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const res = this.sim.takeLoan(btn.dataset.takeLoan!);
        if (!res.ok && res.message) this.showToast(res.message, 'err');
        else {
          this.showToast('Loan funded!', 'ok');
          soundFx.playCash();
        }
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
        const role = btn.dataset.hireRole as StaffRole;
        const res = this.sim.hireStaff(role);
        if (!res.ok && res.message) this.showToast(res.message, 'err');
        else {
          const eligible = getEligibleRoomsForRole(role, snap.rooms).length;
          this.showToast(
            `Hired ${STAFF_ROLE_INFO[role].label}! ${eligibleAssignmentHint(role, eligible)}`,
            'ok'
          );
        }
      });
    });

    container.querySelectorAll<HTMLElement>('[data-assign-clear]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.sim.assignStaffToRoom(btn.dataset.assignClear!, null);
      });
    });

    container.querySelectorAll<HTMLElement>('[data-assign-room]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const staffId = btn.dataset.assignRoom!;
        const roomId = btn.dataset.room!;
        const member = snap.staff.find((s) => s.id === staffId);
        if (!member) return;
        if (member.role === 'housekeeping') {
          const res = this.sim.toggleHousekeepingRoom(staffId, roomId);
          if (!res.ok && res.message) this.showToast(res.message, 'err');
        } else if (member.role === 'janitor') {
          const res = this.sim.toggleJanitorRoom(staffId, roomId);
          if (!res.ok && res.message) this.showToast(res.message, 'err');
        } else if (isStaffAssignedToRoom(member, roomId)) {
          this.sim.assignStaffToRoom(staffId, null);
        } else {
          this.sim.assignStaffToRoom(staffId, roomId);
        }
      });
    });

    container.querySelectorAll<HTMLElement>('[data-fire-staff]').forEach((btn) => {
      btn.addEventListener('click', () => this.sim.fireStaff(btn.dataset.fireStaff!));
    });

    container.querySelectorAll<HTMLElement>('[data-toggle-crew]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const staffId = btn.dataset.toggleCrew!;
        if (this.expandedCrew.has(staffId)) this.expandedCrew.delete(staffId);
        else this.expandedCrew.add(staffId);
        this.lastDrawerSig = '';
        if (this.lastSnap) this.render(this.lastSnap);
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
      soundFx.playAlert();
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
      soundFx.playDockBell();
      const s = snap.lastSummary;
      const floated = s.netProfit >= 0;
      const hintsHtml =
        s.newlyUnlockedHints.length > 0
          ? `<div class="unlock-callout">${s.newlyUnlockedHints.map((h) => `<div>★ ${h}</div>`).join('')}</div>`
          : '';
      const diagHtml = s.diagnosis.map((d) => `<li>${d}</li>`).join('');
      const starProgressPct =
        snap.nextStarRep !== null
          ? Math.min(100, Math.round((snap.reputation / Math.max(1, snap.nextStarRep)) * 100))
          : 100;

      overlay.className = 'modal-overlay open';
      overlay.innerHTML = `
        <div class="modal-card debrief-card balance-sheet-modal">
          <div class="bs-header">
            <div>
              <div class="modal-badges">
                <span class="sev-badge funny">${s.wasPerpetual ? `∞ PERPETUAL CASINO · ${s.daysAtSea} DAYS` : `VOYAGE #${s.voyageNumber} · ${s.daysAtSea} DAY(S)${s.returnedEarly ? ' · EARLY DOCK' : ''}`}</span>
                <span class="source-badge">${s.routeNames.join(' → ')} · ${s.passengers} Paying Guests</span>
              </div>
              <h2>End-of-Voyage Balance Sheet</h2>
            </div>
            <div class="bs-verdict-group">
              <div class="bs-stamp ${floated ? 'float' : 'sink'}">
                ${floated ? 'FLOATED' : 'SANK'}
                <span>${floated ? '+' : '-'}$${Math.abs(s.netProfit).toLocaleString()}</span>
              </div>
              <div class="bs-grade grade-${s.grade.toLowerCase()}">
                <small>GRADE</small>
                <strong>${s.grade}</strong>
              </div>
            </div>
          </div>

          ${hintsHtml}

          <div class="bs-columns">
            <div class="bs-col">
              <div class="bs-col-title">INCOME STATEMENT (P&amp;L)</div>
              <div class="ledger">
                <div class="ledger-sec">REVENUE</div>
                <div><span>Ticket Fares (${s.passengers} guests)</span><span class="pos">+$${s.ticketRevenue.toLocaleString()}</span></div>
                <div><span>Onboard Spend (Food &amp; Fun)</span><span class="pos">+$${s.onboardRevenue.toLocaleString()}</span></div>
                <div><span>Crew Hands-On VIP Tips</span><span class="pos">+$${s.microTips.toLocaleString()}</span></div>
                ${s.eventFundsDelta > 0 ? `<div><span>Voyage Event Windfalls</span><span class="pos">+$${s.eventFundsDelta.toLocaleString()}</span></div>` : ''}
                <div class="ledger-sub"><span>Gross Revenue</span><span class="pos">+$${s.grossRevenue.toLocaleString()}</span></div>

                <div class="ledger-sec" style="margin-top:6px;">OPERATING EXPENSES</div>
                <div><span>Port Docking Fees</span><span class="neg">-$${s.portFees.toLocaleString()}</span></div>
                <div><span>Deck &amp; Room Upkeep</span><span class="neg">-$${s.roomUpkeep.toLocaleString()}</span></div>
                <div><span>Crew Wages</span><span class="neg">-$${s.staffWages.toLocaleString()}</span></div>
                ${s.eventFundsDelta < 0 ? `<div><span>Voyage Incident Costs</span><span class="neg">-$${Math.abs(s.eventFundsDelta).toLocaleString()}</span></div>` : ''}
                ${s.loanPayments > 0 ? `<div><span>Bank Loan Payments</span><span class="neg">-$${s.loanPayments.toLocaleString()}</span></div>` : ''}
                <div class="ledger-sub"><span>Total Expenses</span><span class="neg">-$${s.totalExpenses.toLocaleString()}</span></div>

                <div class="ledger-total">
                  <span>NET VOYAGE PROFIT</span>
                  <span class="${floated ? 'pos' : 'neg'}">${floated ? '+' : '-'}$${Math.abs(s.netProfit).toLocaleString()}</span>
                </div>
              </div>
            </div>

            <div class="bs-col">
              <div class="bs-col-title">BALANCE SHEET &amp; RATING</div>
              <div class="ledger">
                <div class="ledger-sec">ASSETS &amp; LIABILITIES</div>
                <div><span>Cash on Hand</span><strong>$${s.cashAfter.toLocaleString()}</strong></div>
                <div><span>Hull Trade-In Value</span><span>$${s.vesselAssetValue.toLocaleString()}</span></div>
                <div><span>Installed Rooms Value</span><span>$${s.roomsAssetValue.toLocaleString()}</span></div>
                <div><span>Maritime Bank Debt</span><span class="${s.debtAfter > 0 ? 'neg' : ''}">${s.debtAfter > 0 ? `-$${s.debtAfter.toLocaleString()}` : '$0'}</span></div>
                <div class="ledger-total">
                  <span>TOTAL NET WORTH</span>
                  <span class="${s.netWorth >= 0 ? 'pos' : 'neg'}">$${s.netWorth.toLocaleString()}</span>
                </div>
              </div>

              <div class="bs-rating-box">
                <div class="mini-bar-row">
                  <span>Ship Rating: <strong>${'★'.repeat(s.starAfter)}</strong> (Tier ${s.tierAfter}/5)</span>
                  <strong class="${s.reputationDelta >= 0 ? 'pos' : 'neg'}">Rep ${s.reputationDelta >= 0 ? '+' : ''}${s.reputationDelta}</strong>
                </div>
                <div class="mini-progress"><div style="width:${starProgressPct}%"></div></div>
                <div class="bs-stats-grid">
                  <div><span>Happy</span><strong>${s.avgHappiness}%</strong></div>
                  <div><span>Fed</span><strong>${s.avgHunger}%</strong></div>
                  <div><span>Fun</span><strong>${s.avgBoredom}%</strong></div>
                  <div><span>Health</span><strong>${s.avgHealth}%</strong></div>
                </div>
              </div>
            </div>
          </div>

          <div class="bs-diag-box">
            <div class="bs-col-title" style="margin-bottom:4px;">CAPTAIN&apos;S VOYAGE DIAGNOSIS</div>
            <ul>${diagHtml}</ul>
          </div>
          ${this.renderProfitHistoryHtml(snap.voyageHistory)}

          ${s.eventsFaced.length > 0 ? `<div class="hint">Incidents weathered: ${s.eventsFaced.join(' · ')}</div>` : ''}
          <button type="button" class="primary-btn big-cta" id="btn-return-drydock">Enter Drydock &amp; Reinvest →</button>
        </div>`;

      overlay.querySelector('#btn-return-drydock')?.addEventListener('click', () => {
        this.sim.returnToDrydock();
      });
      return;
    }

    overlay.className = 'modal-overlay';
    overlay.innerHTML = '';
  }

  private renderProfitHistoryHtml(history: VoyageSummary[]): string {
    if (history.length < 2) return '';
    const maxAbs = Math.max(100, ...history.map((h) => Math.abs(h.netProfit)));
    const bars = history
      .map((h) => {
        const pct = Math.max(12, Math.round((Math.abs(h.netProfit) / maxAbs) * 100));
        const cls = h.netProfit >= 0 ? 'pos-bar' : 'neg-bar';
        return `
          <div class="hist-col" title="Voyage #${h.voyageNumber}: ${h.netProfit >= 0 ? '+' : '-'}$${Math.abs(h.netProfit).toLocaleString()} (Grade ${h.grade})">
            <div class="hist-val">${h.netProfit >= 0 ? '+' : '-'}$${Math.abs(h.netProfit)}</div>
            <div class="hist-track"><div class="hist-bar ${cls}" style="height:${pct}%"></div></div>
            <div class="hist-lbl">V${h.voyageNumber}</div>
          </div>`;
      })
      .join('');
    return `
      <div class="hist-wrap">
        <div class="bs-col-title" style="margin-bottom:4px;">VOYAGE PROFIT TREND (LAST ${history.length} RUNS)</div>
        <div class="hist-chart">${bars}</div>
      </div>`;
  }
}
