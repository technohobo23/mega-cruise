import * as THREE from 'three';
import { RoomType } from '@/config/rooms';
import { DeckManager, DeckOpening, GridRect, SavedWallSegment, StairCell, StairMode, WallEdge, WallStyle, type WallSegment } from '@/core/DeckManager';
import type { RailingSegment, RailingStyle, RailingTermination, SavedRailingSegment } from '@/core/DeckManager';
import { deckCorner } from '@/sim/DeckCorners';
import { evaluateStairPlacement } from '@/core/StairPlacement';
import { isRoomTooSmall, ROOM_CATALOG, STARTING_FOOTPRINT } from '@/sim/data/catalog';
import { computeDeckOverlayData, DeckOverlayData } from '@/sim/DeckOverlays';
import { GameSim } from '@/sim/GameSim';
import { deckEdgeRemainder, savedSternBalconyRows, STERN_BALCONY_VERSION, TIAMAT_STERN_VERSION } from '@/sim/DeckLayout';
import { tiamatHullBounds } from '@/systems/TiamatStructure';
import { OverlayMode, OwnedShip, PlacementRotation, RoomTypeId, VesselClassId } from '@/sim/types';
import { CameraController } from '@/systems/CameraController';
import { GridInteraction, GridPointer } from '@/systems/GridInteraction';
import { ShipRenderer, HighlightCell, PlacementPreview } from '@/systems/ShipRenderer';
import { BerthedShipRenderer } from '@/systems/BerthedShipRenderer';
import { ShipAgents } from '@/systems/ShipAgents';
import { parkPathBlockers } from '@/systems/WaterslideLayout';
import { OceanRenderer } from '@/systems/OceanRenderer';
import { EnvironmentLighting } from '@/systems/EnvironmentLighting';
import { createFleetDrydockLayout } from '@/systems/DrydockLayout';
import { deckElevation, deckOffsetX, ThreeAssets } from '@/systems/ThreeAssets';
import { soundFx } from '@/systems/SoundFx';
import { HudToolMode, SimHud } from '@/ui/SimHud';
import type { ShipLight, ShipLightOptions } from '@/sim/ShipLights';
import { UNDERWATER_LIGHT_PROFILE } from '@/systems/ShipHull';

const SAVE_STORAGE_KEY = 'mega_cruise_save_v2';

interface ShipLayout {
  lights?: ShipLight[];
  walls: SavedWallSegment[];
  railings?: SavedRailingSegment[];
  doors: ReturnType<DeckManager['exportAllDoors']>;
  stairs: ReturnType<DeckManager['exportAllStairs']>;
  deckOpenings?: DeckOpening[];
  activeDeck: number;
}

/** Engine-independent game controller; Three.js owns the viewport, the simulation owns the rules. */
export class ShipDeckScene {
  private deckManager: DeckManager;
  private sim!: GameSim;
  private hud!: SimHud;
  private renderer: ShipRenderer;
  private agents: ShipAgents;
  private ocean: OceanRenderer;
  private shipLayouts = new Map<string, ShipLayout>();
  private inactiveRenderers = new Map<string, BerthedShipRenderer>();
  private overlayMode: OverlayMode = 'normal';
  private saveTimer: number | null = null;
  private isHydratingSave = false;
  private resetting = false;
  private hoveredCell: { x: number; y: number } | null = null;
  private hoverPointer: PointerEvent | null = null;
  private hoveredEdge: WallSegment | null = null;
  private selectedCell: { x: number; y: number } | null = null;
  private toolMode: HudToolMode = 'select';
  private lightOptions: ShipLightOptions = { style: 'neon_strip', color: '#00e5ff', intensity: 1 };
  private lightRotation: PlacementRotation = 0;
  private buildRoomType: RoomTypeId = 'bunk';
  private stairMode: StairMode = 'single';
  private stairRotation: PlacementRotation = 0;
  private wallStyle: WallStyle = 'solid';
  private wallShape: 'curved' | undefined;
  private railingStyle: RailingStyle = 'metal';
  private railingTermination: RailingTermination = 'regular';
  private wallCurveRotation: WallEdge = 0;
  private placementRotation: PlacementRotation = 0;
  private zoneTurns = 0;
  private zoneDragStart: { x: number; y: number } | null = null;
  private zoneDragEnd: { x: number; y: number } | null = null;
  private balconyRestore = false;
  private demolishDragging = false;
  private demolishedRoomIds = new Set<string>();
  private demolishedWallKeys = new Set<string>();
  private wallStart: { x: number; y: number; edge: WallEdge } | null = null;
  private wallPreviewEnd: { x: number; y: number } | null = null;
  /** Copied zone footprint(s) + their walls/doors, anchored at the union's top-left cell. */
  private clipboard: {
    width: number;
    height: number;
    rooms: { typeId: RoomTypeId; rotation: PlacementRotation; cells: { dx: number; dy: number; rotation?: PlacementRotation }[] }[];
    walls: { dx: number; dy: number; edge: WallEdge; style?: WallStyle; shape?: 'curved' }[];
    doors: { dx: number; dy: number; edge: WallEdge }[];
  } | null = null;
  private clipboardPlacementActive = false;
  /** Active drag box while the Copy tool is highlighting zones. */
  private copyBoxStart: { x: number; y: number } | null = null;
  private copyBoxEnd: { x: number; y: number } | null = null;

  private roomRedrawAccum = 0;
  private inDrydock = true;
  private shipOffsetX = 0;
  private shipOffsetZ = 0;
  private keyAbort: AbortController | null = null;
  private inputAbort = new AbortController();

  constructor(private readonly canvas: HTMLCanvasElement, private readonly scene: THREE.Scene,
    private readonly cameraController: CameraController, private readonly assets: ThreeAssets, private readonly lighting: EnvironmentLighting) {
    this.deckManager = new DeckManager(STARTING_FOOTPRINT.width, STARTING_FOOTPRINT.height, STARTING_FOOTPRINT.decks);
    this.renderer = new ShipRenderer(scene, assets);
    this.agents = new ShipAgents(scene, assets);
    this.agents.setDoorQuery((x, y, edge, z) => this.deckManager.hasDoor(x, y, edge, z));
    this.agents.setWallQuery((x, y, edge, z) => this.deckManager.hasMovementBarrier(x, y, edge, z));
    this.agents.setShowStageQuery(room => this.renderer.getShowStage(room.id));
    this.agents.setWalkableQuery((x, y, z) => this.deckManager.isDeckingCell(x, y, z) && !this.deckManager.hasDeckOpening(x, y, z));
    this.ocean = new OceanRenderer(scene, assets);
    // Blank slate: no preinstalled perimeter walls — players build every bulkhead.
    this.sim = new GameSim({
      captureBuildLayout: () => this.captureLayout(),
      restoreBuildLayout: (layout) => {
        // Restore live data exactly; save import also applies legacy layout migrations.
        this.deckManager.clearAllWallsAndDoors();
        for (const wall of layout.walls)
          this.deckManager.addWall(wall.x, wall.y, wall.edge, wall.z, wall.style, wall.bowWindow, wall.shape);
        for (const door of layout.doors)
          this.deckManager.toggleDoor(door.x, door.y, door.edge, door.z);
        for (const stair of layout.stairs)
          this.deckManager.setStair(stair.x, stair.y, stair.graphic, stair.z, stair.rotation);
        this.deckManager.importDeckOpenings(layout.deckOpenings);
        this.deckManager.importRailings(layout.railings);
        this.deckManager.importLights(layout.lights);
        this.deckManager.setActiveDeck(layout.activeDeck);
        this.agents.resetAgents();
        this.clearSelectionHover();
        this.updateActiveDeck();
        this.redraw();
      },
      onResizeFootprint: (w, h) => {
        this.deckManager.setVesselClass(this.sim.getSnapshot().vesselClassId);
        this.deckManager.resizeFootprint(w, h);
        this.centerGrid();
        this.redraw();
      },
      onAddDeck: () => {
        const newZ = this.deckManager.addDeck();
        this.agents.resetAgents();
        this.deckManager.setActiveDeck(newZ);
        this.centerGrid();
        this.updateActiveDeck();
        this.clearSelectionHover();
        this.redraw();
      },
      onRoomsChanged: () => {
        this.redrawRooms();
        this.redrawSelection();
        this.redrawOverlay();
      },
      hasInteriorWallInRect: (x0, y0, x1, y1, z) =>
        this.deckManager.hasInteriorWallInRect({ x0, y0, x1, y1 }, z),
      hasWall: (x, y, edge, z) => this.deckManager.hasWall(x, y, edge, z),
      hasWallBetween: (x, y, nx, ny, z) => this.deckManager.hasWallBetween(x, y, nx, ny, z),
      evaluateHallwayConnectivity: (roomsOnDeck, z) =>
        this.deckManager.computeHallwayConnectivity(roomsOnDeck, z),
      evaluateShipAccessConnectivity: (rooms) =>
        this.deckManager.computeShipAccessConnectivity(rooms),
      isReservedAccessCell: (x, y, z) => this.deckManager.isReservedAccessCell(x, y, z),
      isBuildableCell: (x, y, z) => this.deckManager.isWalkableCell(x, y, z),
      listStairCells: () =>
        this.deckManager.exportAllStairs().map(({ x, y, z }) => ({ x, y, z })),
      onSaveRequested: () => this.scheduleSave(),
      onShipChanging: (shipId) => {
        if (shipId) this.shipLayouts.set(shipId, this.captureLayout());
        this.renderer.clearInteraction();
      },
      onShipChanged: (ship) => {
        this.inactiveRenderers.get(ship.id)?.dispose();
        this.inactiveRenderers.delete(ship.id);
        const layout = this.shipLayouts.get(ship.id);
        this.deckManager = new DeckManager(ship.hullWidth, ship.hullHeight, ship.deckCount, ship.vesselClassId);
        if (layout) {
          this.deckManager.importAllWalls(ship.hullWidth, ship.hullHeight, ship.deckCount,
            layout.walls, layout.doors, layout.stairs);
          this.deckManager.importDeckOpenings(layout.deckOpenings);
          this.deckManager.importRailings(layout.railings);
          this.deckManager.importLights(layout.lights);
          this.deckManager.setActiveDeck(layout.activeDeck);
        } else if (ship.vesselClassId === 'tiamat') {
          this.deckManager.setActiveDeck(ship.deckCount - 1);
        }
        this.toolMode = 'select';
        this.cancelGesture();
        this.cancelWallPlacement();
        this.clearSelectionHover();
        this.agents.resetAgents();
        this.redraw();
        this.centerGrid();
        this.hud?.setToolState('select');
      },
      onShipSold: (shipId) => {
        this.shipLayouts.delete(shipId);
        this.redraw();
      },
      onClearLayout: () => {
        this.deckManager.clearAllWallsAndDoors();
        this.deckManager.clearAllRoomCellTags();
        this.deckManager.setActiveDeck(this.sim.getSnapshot().vesselClassId === 'tiamat' ? this.deckManager.getDeckCount() - 1 : 0);
        this.updateActiveDeck();
        this.clearSelectionHover();
        this.agents.resetAgents();
        this.redraw();
        this.hud?.forceRefresh();
      },
    });


    this.tryLoadSavedShip();
    this.centerGrid(true);
    this.redraw();
    this.hud = new SimHud(this.sim, {
      getDeckInfo: () => ({
        activeDeck: this.deckManager.getActiveDeck(),
        deckCount: this.deckManager.getDeckCount(),
        width: this.deckManager.getWidth(),
        height: this.deckManager.getHeight(),
        layoutRevision: this.deckManager.getLayoutRevision(),
      }),
      isBuildableCell: (x, y, z) => this.deckManager.isWalkableCell(x, y, z),
      onDeckUp: () => this.stepDeck(1),
      onDeckDown: () => this.stepDeck(-1),
      onSelectDeck: (z) => this.selectDeck(z),
      onSelectTool: (mode, roomType, stairMode, wallStyle, wallShape, railing, light) => {
        if (mode !== this.toolMode || roomType && roomType !== this.buildRoomType) this.placementRotation = 0;
        this.zoneDragStart = this.zoneDragEnd = null;
        this.toolMode = mode;
        this.clipboardPlacementActive = false;
        if (roomType) this.buildRoomType = roomType;
        if (stairMode) this.stairMode = stairMode;
        if (wallStyle) this.wallStyle = wallStyle;
        if (mode === 'wall') this.wallShape = wallShape;
        if (railing) { this.railingStyle = railing.style; this.railingTermination = railing.termination; }
        if (light) {
          this.lightOptions = { ...light };
          if (light.mount === 'underwater') this.selectDeck(0);
        }
        this.cancelWallPlacement();
        this.cancelDemolishDrag();
        if (mode !== 'copy') {
          this.copyBoxStart = null;
          this.copyBoxEnd = null;
        }
        // Drop sticky yellow cell highlight when leaving Select / after any tool switch.
        this.selectedCell = null;
        this.hoveredEdge = null;
        this.redrawSelection();
        this.redrawHover();
        this.hud.forceRefresh();
      },
      getSelectedCell: () => this.selectedCell,
      getOverlayMode: () => this.overlayMode,
      onSetOverlay: (mode) => {
        this.overlayMode = mode;
        this.redrawOverlay();
        this.hud.forceRefresh();
      },
      getOverlayData: () => this.computeActiveDeckOverlay(),
      getWallSegments: (z) => this.deckManager.getWallSegments(z),
      onResetShip: () => this.resetToNewShip(),
      getClipboardInfo: () => {
        if (!this.clipboard || !this.clipboardPlacementActive || this.sim.getSnapshot().phase !== 'drydock') return null;
        const rooms = this.clipboard.rooms;
        const label =
          rooms.length === 1
            ? ROOM_CATALOG[rooms[0].typeId].name
            : `${rooms.length} zones`;
        return `${label} (${this.clipboard.width}×${this.clipboard.height})`;
      },
      onCopyRoom: () => this.enterCopyMode(),
      onCancelCopy: () => this.cancelCopyMode(),
      getShowAllCeilings: () => this.renderer.getShowAllCeilings(),
      onToggleShowAllCeilings: () => {
        this.renderer.setShowAllCeilings(!this.renderer.getShowAllCeilings());
        this.hud.forceRefresh();
      },
    });


    this.wireKeyboardShortcuts();
    const options = { signal: this.inputAbort.signal };
    canvas.addEventListener('pointerdown', (event) => {
      this.hoverPointer = event;
      if (event.button === 0 && !event.altKey) canvas.setPointerCapture(event.pointerId);
      this.onPointerDown(this.pointer(event));
    }, options);
    canvas.addEventListener('pointermove', (event) => {
      this.hoverPointer = event;
      this.onPointerMove(this.pointer(event));
    }, options);
    canvas.addEventListener('pointerup', (event) => this.onPointerUp(this.pointer(event)), options);
    canvas.addEventListener('pointercancel', () => this.cancelGesture(), options);
    canvas.addEventListener('lostpointercapture', () => this.cancelGesture(), options);
    canvas.addEventListener('pointerleave', () => {
      this.hoverPointer = null;
      if (!this.zoneDragStart && !this.demolishDragging) { this.hoveredCell = this.hoveredEdge = null; this.redrawHover(); }
    }, options);
    window.addEventListener('pagehide', () => this.saveNow(), options);
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.saveNow(); }, options);
    this.scheduleSave();
  }

  private pointer(event: PointerEvent): GridPointer {
    const rect = this.canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top, event, isDown: event.buttons !== 0,
      leftButtonDown: () => (event.buttons & 1) !== 0, rightButtonDown: () => (event.buttons & 2) !== 0 };
  }

  private cancelGesture(): void {
    this.zoneDragStart = this.zoneDragEnd = null;
    this.copyBoxStart = this.copyBoxEnd = null;
    this.cancelDemolishDrag();
    this.redrawHover();
  }

  update(dt: number): void {
    this.cameraController.update(dt);
    this.sim.tick(dt);
    const snap = this.sim.getSnapshot();
    this.renderer.setFlag(snap.activeFlag);
    if (this.inDrydock !== (snap.phase === 'drydock')) {
      this.inDrydock = snap.phase === 'drydock';
      this.syncShipPosition();
      this.inactiveRenderers.forEach((renderer) => { renderer.root.visible = this.inDrydock; });
      this.zoneDragStart = this.zoneDragEnd = null;
      this.refreshRoomLabelFocus();
      this.redrawHover();
    }
    this.lighting.update(dt, snap, this.shipOffsetX, this.shipOffsetZ);
    this.renderer.updateLighting(snap.timeOfDay);
    this.inactiveRenderers.forEach(renderer => renderer.updateLighting(snap.timeOfDay));
    const blocked = parkPathBlockers(snap.rooms);
    const dressedBlocked = parkPathBlockers(snap.rooms, true);
    this.agents.update(dt, snap, this.deckManager.getActiveDeck(), this.deckManager.getWidth(), this.deckManager.getHeight(),
      (sx, sy, tx, ty, z, swimwear) => this.deckManager.findTilePath(sx, sy, tx, ty, z, (swimwear ? blocked : dressedBlocked).get(z)));
    this.ocean.update(dt, snap, this.deckManager.getWidth(0), this.deckManager.getHeight(), this.lighting.state);
    this.roomRedrawAccum += dt;
    if (this.roomRedrawAccum >= 0.25) {
      this.roomRedrawAccum = 0;
      this.redrawRooms();
      if (this.overlayMode !== 'normal') this.redrawOverlay();
    }
  }

  prepareOcean(renderer: THREE.WebGLRenderer): void {
    this.ocean.render(renderer,this.cameraController.camera);
  }

  resetOcean(): void { this.ocean.reset(); }

  dispose(): void {
    if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
    this.saveTimer = null;
    this.saveNow();
    this.inputAbort.abort();
    this.keyAbort?.abort();
    this.hud.dispose();
    this.agents.dispose();
    this.ocean.dispose();
    this.renderer.dispose();
    this.inactiveRenderers.forEach((renderer) => renderer.dispose());
  }

  private centerGrid(reset = false): void {
    const height = this.deckManager.getHeight();
    const bounds = this.sim.getSnapshot().vesselClassId === 'tiamat' ? tiamatHullBounds(this.deckManager.getCoreWidth(), height) : undefined;
    this.cameraController.frame(this.deckManager.getWidth(0), height, deckElevation(this.deckManager.getActiveDeck()), reset, bounds);
  }

  private updateActiveDeck(): void {
    this.cameraController.setDeck(deckElevation(this.deckManager.getActiveDeck()));
  }

  private stepDeck(delta: number): void { this.selectDeck(this.deckManager.getActiveDeck() + delta); }

  private selectDeck(z: number): void {
    const previous = this.deckManager.getActiveDeck();
    if (this.deckManager.setActiveDeck(z) === previous) return;
    this.updateActiveDeck();
    this.cancelWallPlacement();
    this.clearSelectionHover();
    this.redraw();
    this.hud.forceRefresh();
  }

  private wireKeyboardShortcuts(): void {
    this.keyAbort?.abort();
    this.keyAbort = new AbortController();
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement || (e.target instanceof HTMLElement && e.target.isContentEditable)) return;
        const key = e.key.toLowerCase();

        if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && key === 'z') {
          e.preventDefault();
          if (e.repeat) return;
          this.cancelGesture();
          this.cancelWallPlacement();
          const result = this.sim.undoBuildAction();
          this.redrawHover();
          this.hud.forceRefresh();
          this.hud.showToast(result.ok ? 'Undid last move.' : result.message!, result.ok ? 'ok' : 'err');
          return;
        }

        // Clipboard tools for rooms + their walls/doors (don't steal normal text copy).
        if ((e.ctrlKey || e.metaKey) && key === 'c') {
          if (window.getSelection()?.toString()) return;
          e.preventDefault();
          this.enterCopyMode();
          return;
        }
        if ((e.ctrlKey || e.metaKey) && key === 'v') {
          e.preventDefault();
          this.pasteClipboard();
          return;
        }
        if (e.ctrlKey || e.metaKey || e.altKey) return;

        if (key === 'q' || e.key === 'PageDown') {
          this.stepDeck(-1);
        } else if (key === 'e' || e.key === 'PageUp') {
          this.stepDeck(1);
        } else if (key === 'escape') {
          if (this.wallStart) {
            this.cancelWallPlacement();
          } else if (this.hud.closeMenus()) {
            // Closed open top/bottom submenu drawer
          } else if (this.toolMode === 'copy' || this.clipboardPlacementActive) {
            this.cancelCopyMode();
          } else {
            this.toolMode = 'select';
            this.zoneDragStart = null;
            this.zoneDragEnd = null;
            this.cancelDemolishDrag();
            this.selectedCell = null;
            this.hud.setToolState('select');
            this.redrawSelection();
            this.redrawHover();
            this.hud.forceRefresh();
          }
        } else if (key === ' ') {
          const snap = this.sim.getSnapshot();
          if (snap.phase === 'sailing' && !snap.activeEvent) {
            e.preventDefault();
            this.sim.setSpeed(snap.speed === 0 ? 1 : 0);
          }
        } else if (key === '1') {
          if (this.sim.getSnapshot().phase === 'sailing') this.sim.setSpeed(1);
        } else if (key === '2') {
          if (this.sim.getSnapshot().phase === 'sailing') this.sim.setSpeed(2);
        } else if (key === 'v') {
          e.preventDefault();
          this.centerGrid(true);
        } else if (key === 'r' && !e.repeat) {
          e.preventDefault();
          this.rotateRoomOrPlacement(e.shiftKey);
        } else if (key === 'o') {
          const modes: OverlayMode[] = ['normal', 'view', 'noise', 'hygiene', 'flow'];
          const next = modes[(modes.indexOf(this.overlayMode) + 1) % modes.length];
          this.overlayMode = next;
          this.redrawOverlay();
          this.hud.forceRefresh();
        }
      },
      { signal: this.keyAbort.signal }
    );
  }

  private computeActiveDeckOverlay(): DeckOverlayData {
    const z = this.deckManager.getActiveDeck();
    const roomsOnDeck = this.sim.getSnapshot().rooms.filter((r) => r.z === z);
    const accessCells: { x: number; y: number }[] = this.deckManager
      .getStairsOnDeck(z)
      .map((s) => ({ x: s.x, y: s.y }));
    if (z === 0) {
      const gw = this.deckManager.getGangwayCell();
      if (!accessCells.some((c) => c.x === gw.x && c.y === gw.y)) accessCells.push(gw);
    }
    return computeDeckOverlayData(
      this.deckManager.getWidth(),
      this.deckManager.getHeight(),
      z,
      roomsOnDeck,
      (x, y, edge, dz) => this.deckManager.hasWall(x, y, edge, dz),
      accessCells
    );
  }

  private getZoneRect(): GridRect | null {
    const fixed = ROOM_CATALOG[this.buildRoomType].fixedFootprint;
    const anchor = this.zoneDragStart ?? (this.toolMode === 'build' && fixed ? this.hoveredCell : null);
    if (fixed && anchor) {
      const width = this.placementRotation % 2 ? fixed.height : fixed.width;
      const height = this.placementRotation % 2 ? fixed.width : fixed.height;
      return { x0: anchor.x, y0: anchor.y, x1: anchor.x + width - 1, y1: anchor.y + height - 1 };
    }
    if (!this.zoneDragStart || !this.zoneDragEnd) return null;
    const rect = DeckManager.normalizeRect(this.zoneDragStart, this.zoneDragEnd);
    return this.zoneTurns % 2 ? {
      x0: rect.x0, y0: rect.y0,
      x1: rect.x0 + rect.y1 - rect.y0,
      y1: rect.y0 + rect.x1 - rect.x0,
    } : rect;
  }

  private rotateRoomOrPlacement(wholeRoom = false): void {
    if (this.sim.getSnapshot().phase !== 'drydock') return;
    // Camera and layout changes can move a different furnishing under a stationary pointer.
    if (this.toolMode === 'select' && this.hoverPointer) this.updateHover(this.pointer(this.hoverPointer));
    const z = this.deckManager.getActiveDeck();
    const canRotate = (cell: { x: number; y: number } | null) => {
      if (!cell) return false;
      const room = this.sim.getRoomAt(cell.x, cell.y, z);
      return this.deckManager.hasStair(cell.x, cell.y, z) || Boolean(room && (wholeRoom
        || ROOM_CATALOG[room.typeId].fixedFootprint || this.renderer.hasFurniture(cell.x, cell.y, z)));
    };
    const targetCell = this.toolMode === 'select' && !this.clipboardPlacementActive
      ? canRotate(this.hoveredCell) ? this.hoveredCell : this.selectedCell : null;
    const targetRoom = targetCell
      ? this.sim.getRoomAt(targetCell.x, targetCell.y, z)
      : undefined;
    if (targetRoom) {
      const individual = !wholeRoom && !ROOM_CATALOG[targetRoom.typeId].fixedFootprint;
      if (individual && !this.renderer.hasFurniture(targetCell!.x, targetCell!.y, z)) {
        this.hud.showToast('Select or hover over a piece of furniture to rotate it.', 'err');
        return;
      }
      const result = wholeRoom ? this.sim.rotateRoomContents(targetRoom.id)
        : individual ? this.sim.rotateFurniture(targetRoom.id, targetCell!.x, targetCell!.y)
        : this.sim.rotateRoom(targetRoom.id);
      if (!result.ok) {
        if (result.message) this.hud.showToast(result.message, 'err');
        return;
      }
      this.hud.showToast(individual
        ? `Furniture rotated · Shift+R rotates all room contents`
        : `Room ${targetRoom.code} contents: ${(targetRoom.rotation ?? 0) * 90}°`, 'ok');
    } else if (targetCell && this.deckManager.hasStair(targetCell.x, targetCell.y, z)) {
      const rotation = this.sim.withBuildAction(() => this.deckManager.rotateStair(targetCell.x, targetCell.y, z))!;
      this.sim.notifyLayoutChanged();
      this.redraw();
      this.hud.showToast(`Stairs: ${rotation * 90}° · R to rotate`, 'ok');
    } else if (this.toolMode === 'wall' && this.wallShape === 'curved') {
      this.wallCurveRotation = ((this.wallCurveRotation + 1) % 4) as WallEdge;
      this.hud.showToast(`Curved wall: ${this.wallCurveRotation * 90}° · R to rotate`, 'ok');
    } else if (this.toolMode === 'light') {
      this.lightRotation = ((this.lightRotation + 1) % 4) as PlacementRotation;
      this.hud.showToast(`Light: ${this.lightRotation * 90}° · R to rotate`, 'ok');
    } else if (this.toolMode === 'stairs') {
      this.stairRotation = ((this.stairRotation + 1) % 4) as PlacementRotation;
      this.hud.showToast(`Stairs: ${this.stairRotation * 90}° · R to rotate`, 'ok');
    } else if (this.toolMode === 'build') {
      const def = ROOM_CATALOG[this.buildRoomType];
      this.placementRotation = ((this.placementRotation + 1) % 4) as PlacementRotation;
      if (this.zoneDragStart) this.zoneTurns = (this.zoneTurns + 1) % 4;
      this.hud.showToast(`${def.name}: ${this.placementRotation * 90}° · R to rotate`, 'ok');
    } else if (this.toolMode === 'select' && this.clipboardPlacementActive && this.clipboard) {
      const clip = this.clipboard;
      const rotateCell = (cell: { dx: number; dy: number }) => ({ dx: clip.height - 1 - cell.dy, dy: cell.dx });
      this.clipboard = {
        width: clip.height, height: clip.width,
        rooms: clip.rooms.map((room) => ({ ...room,
          rotation: ((room.rotation + 1) % 4) as PlacementRotation,
          cells: room.cells.map((cell) => ({ ...rotateCell(cell),
            ...(cell.rotation === undefined ? {} : { rotation: ((cell.rotation + 1) % 4) as PlacementRotation }),
          })),
        })),
        walls: clip.walls.map((wall) => ({ ...rotateCell(wall), edge: ((wall.edge + 1) % 4) as WallEdge, ...(wall.style ? { style: wall.style } : {}), ...(wall.shape ? { shape: wall.shape } : {}) })),
        doors: clip.doors.map((door) => ({ ...rotateCell(door), edge: ((door.edge + 1) % 4) as WallEdge })),
      };
      this.hud.showToast(`Rotated copied rooms · ${this.clipboard.width}×${this.clipboard.height} · R to rotate`, 'ok');
    } else return;
    this.redrawHover();
    this.hud.forceRefresh();
  }

  private scheduleSave(): void {
    if (this.isHydratingSave || typeof window === 'undefined') return;
    if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      this.saveNow();
    }, 300);
  }

  private saveNow(): void {
      if (this.resetting || this.isHydratingSave) return;
      try {
        const activeShipId = this.sim.getSnapshot().activeShipId;
        if (activeShipId) this.shipLayouts.set(activeShipId, this.captureLayout());
        const payload = {
          sim: this.sim.exportSaveData(),
          walls: this.deckManager.exportAllWalls(),
          railings: this.deckManager.exportAllRailings(),
          lights: this.deckManager.getLights(),
          doors: this.deckManager.exportAllDoors(),
          stairs: this.deckManager.exportAllStairs(),
          deckOpenings: this.deckManager.exportDeckOpenings(),
          bowGlazingVersion: 1,
          shipLayouts: Object.fromEntries(this.shipLayouts),
        };
        window.localStorage.setItem(SAVE_STORAGE_KEY, JSON.stringify(payload));
      } catch {
        // Ignore private-browsing quota errors
      }
  }

  private tryLoadSavedShip(): void {
    if (typeof window === 'undefined') return;
    try {
      const raw = window.localStorage.getItem(SAVE_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as {
        sim?: Record<string, unknown>;
        walls?: SavedWallSegment[];
        railings?: SavedRailingSegment[];
        lights?: ShipLight[];
        doors?: { x: number; y: number; edge: WallEdge; z: number }[];
        stairs?: StairCell[];
        deckOpenings?: DeckOpening[];
        bowGlazingVersion?: number;
        shipLayouts?: Record<string, ShipLayout>;
      };
      if (!parsed?.sim || !Array.isArray(parsed.walls)) return;
      this.isHydratingSave = true;
      this.shipLayouts = new Map(Object.entries(parsed.shipLayouts ?? {}));
      const w = Number(parsed.sim.hullWidth ?? STARTING_FOOTPRINT.width);
      const h = Number(parsed.sim.hullHeight ?? STARTING_FOOTPRINT.height);
      const d = Number(parsed.sim.deckCount ?? STARTING_FOOTPRINT.decks);
      this.deckManager.setVesselClass((parsed.sim.vesselClassId as VesselClassId) ?? 'coastal_bucket');
      const previousSternRows = savedSternBalconyRows(parsed.sim);
      const previousSternVersion = Number(parsed.sim.sternBalconyVersion ?? 0);
      const previousTiamatSternVersion = Number(parsed.sim.tiamatSternVersion ?? 0);
      this.deckManager.importAllWalls(w, h, d, parsed.walls, parsed.doors ?? [], parsed.stairs ?? [], false, previousSternRows, previousTiamatSternVersion, previousSternVersion);
      this.deckManager.importDeckOpenings(parsed.deckOpenings);
      this.deckManager.importRailings(parsed.railings);
      this.deckManager.importLights(parsed.lights);
      this.sim.importSaveData(parsed.sim);
      const loaded = this.sim.getSnapshot();
      if (w !== loaded.hullWidth || h !== loaded.hullHeight) {
        // Extend existing Tiamats as well as new purchases, keeping authored cells intact.
        this.deckManager.resizeFootprint(loaded.hullWidth, loaded.hullHeight);
      }
      if (parsed.sim.vesselClassId === 'tiamat') {
        const shipId = this.sim.getSnapshot().activeShipId;
        this.deckManager.setActiveDeck((shipId ? this.shipLayouts.get(shipId)?.activeDeck : undefined) ?? d - 1);
      }
      // Apply the same stern-row conversion to each berthed ship's partitions and access cells.
      const savedShips = Array.isArray(parsed.sim.inactiveShips) ? parsed.sim.inactiveShips as OwnedShip[] : [];
      for (const ship of this.sim.getOwnedShips()) {
        const previous = savedShips.find(saved => saved?.id === ship.id);
        const layout = this.shipLayouts.get(ship.id);
        if (!previous || !layout) continue;
        const currentGrid = ship.vesselClassId === 'tiamat' ? previousTiamatSternVersion === TIAMAT_STERN_VERSION
          : previousSternVersion === STERN_BALCONY_VERSION;
        if (currentGrid && previous.hullWidth === ship.hullWidth) continue;
        const deck = new DeckManager(previous.hullWidth, ship.hullHeight, ship.deckCount, ship.vesselClassId);
        deck.importAllWalls(previous.hullWidth, ship.hullHeight, ship.deckCount, layout.walls, layout.doors, layout.stairs, false, previousSternRows, previousTiamatSternVersion, previousSternVersion);
        deck.importDeckOpenings(layout.deckOpenings);
        deck.importRailings(layout.railings);
        deck.importLights(layout.lights);
        deck.resizeFootprint(ship.hullWidth, ship.hullHeight);
        layout.walls = deck.exportAllWalls();
        layout.railings = deck.exportAllRailings();
        layout.lights = deck.getLights();
        layout.doors = deck.exportAllDoors();
        layout.stairs = deck.exportAllStairs();
        layout.deckOpenings = deck.exportDeckOpenings();
      }
    } catch {
      // Ignore corrupt save and start fresh
    } finally {
      this.isHydratingSave = false;
    }
  }

  private resetToNewShip(): void {
    if (typeof window !== 'undefined') {
      this.resetting = true;
      if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
      try {
        window.localStorage.removeItem(SAVE_STORAGE_KEY);
      } catch {
        // ignore
      }
      window.location.reload();
    }
  }


  private redraw(): void {
    this.syncShipPosition();
    this.redrawInactiveShips();
    this.syncDeckManagerRoomTypes(this.sim.getSnapshot().rooms);
    this.renderer.redraw(this.deckManager, this.sim.getSnapshot());
    this.redrawOverlay(); this.redrawSelection(); this.redrawHover();
    this.refreshRoomLabelFocus();
  }

  /** Move the vessel, its people, and the camera together; build/save coordinates stay local. */
  private syncShipPosition(): void {
    const snap = this.sim.getSnapshot();
    if (!snap.activeShipId) {
      this.renderer.root.visible = false;
      this.agents.root.visible = false;
      this.renderer.root.userData.shipId = null;
      this.renderer.root.userData.active = false;
      return;
    }
    this.renderer.root.visible = true;
    this.agents.root.visible = true;
    const position = snap.phase === 'drydock'
      ? createFleetDrydockLayout(snap.fleet).ships.find((ship) => ship.id === snap.activeShipId) : undefined;
    const x = position?.x ?? 0, z = position?.z ?? 0;
    this.renderer.root.userData.shipId = snap.activeShipId;
    this.renderer.root.userData.active = true;
    if (x === this.shipOffsetX && z === this.shipOffsetZ) return;
    this.shipOffsetX = x;
    this.shipOffsetZ = z;
    this.renderer.root.position.x = x;
    this.renderer.root.position.z = z;
    this.agents.root.position.x = x;
    this.agents.root.position.z = z;
    this.cameraController.setWorldOffset(x, z);
  }

  private captureLayout(): ShipLayout {
    return { walls: this.deckManager.exportAllWalls(), doors: this.deckManager.exportAllDoors(),
      railings: this.deckManager.exportAllRailings(),
      lights: this.deckManager.getLights(),
      stairs: this.deckManager.exportAllStairs(), deckOpenings: this.deckManager.exportDeckOpenings(),
      activeDeck: this.deckManager.getActiveDeck() };
  }

  private redrawInactiveShips(): void {
    const snap = this.sim.getSnapshot();
    const ships = this.sim.getOwnedShips();
    for (const [id, renderer] of this.inactiveRenderers) {
      if (id === snap.activeShipId || !ships.some((ship) => ship.id === id)) {
        renderer.dispose();
        this.inactiveRenderers.delete(id);
      }
    }
    const layout = createFleetDrydockLayout(snap.fleet);
    for (const ship of ships) {
      if (ship.id === snap.activeShipId) continue;
      let renderer = this.inactiveRenderers.get(ship.id);
      if (!renderer) {
        renderer = new BerthedShipRenderer(this.scene, this.assets);
        renderer.root.name = `berthed-${ship.id}`;
        renderer.root.userData.shipId = ship.id;
        renderer.root.userData.active = false;
        this.inactiveRenderers.set(ship.id, renderer);
      }
      const position = layout.ships.find((entry) => entry.id === ship.id)!;
      renderer.root.position.set(position.x, 0, position.z);
      renderer.root.visible = snap.phase === 'drydock';
      renderer.redraw(ship, this.shipLayouts.get(ship.id));
    }
  }

  private redrawRooms(_force = false): void {
    const snap = this.sim.getSnapshot();
    this.syncDeckManagerRoomTypes(snap.rooms);
    this.renderer.redrawRooms(this.deckManager, snap);
    // Walls/doors gate enclosure — refresh ceilings whenever room meshes rebuild.
    this.renderer.redrawCeilings(this.deckManager, snap);
    this.renderer.refreshLighting(this.deckManager, snap.rooms);
    this.refreshRoomLabelFocus();
  }

  private redrawWalls(): void { this.renderer.redrawWalls(this.deckManager); }
  private isEntryCell(cell: { x: number; y: number }): boolean {
    const entry = this.deckManager.getGangwayCell();
    return cell.x === entry.x && cell.y === entry.y;
  }

  private redrawSelection(): void {
    this.renderer.select(this.selectedCell && !this.isEntryCell(this.selectedCell) ? this.selectedCell : null);
    this.refreshRoomLabelFocus();
  }
  private refreshRoomLabelFocus(): void {
    this.renderer.updateLabels(this.deckManager, this.sim.getSnapshot(), this.getSelectFocusRoomIds(this.deckManager.getActiveDeck()));
  }

  private redrawOverlay(): void {
    const snap = this.sim.getSnapshot();
    const z = this.deckManager.getActiveDeck();
    const rooms = snap.rooms.filter((room) => room.z === z);
    const reachable = this.deckManager.computeShipAccessConnectivity(snap.rooms).reachableByDeck.get(z)
      ?? new Set<string>();
    this.renderer.overlay(this.overlayMode, this.computeActiveDeckOverlay(), rooms, snap, reachable);
  }

  private redrawHover(): void {
    if (this.toolMode === 'light' && this.sim.getSnapshot().phase === 'drydock') {
      const light = this.lightAtPointer();
      if (light) this.renderer.highlightLight(light, !this.deckManager.canPlaceLight(light));
      else this.renderer.highlight([]);
      return;
    }
    if (this.toolMode !== 'stairs' || !this.hoveredCell) this.hud?.setStairPlacementHint(null);
    if (this.toolMode === 'select') this.refreshRoomLabelFocus();
    if (this.sim.getSnapshot().phase !== 'drydock' && this.toolMode !== 'select') {
      this.renderer.highlight([]);
      return;
    }
    if (this.toolMode === 'railing') {
      const edges = this.getWallPreviewSegments();
      const segments = edges.length ? edges : this.hoveredEdge ? [this.hoveredEdge] : [];
      const invalid = segments.some(s => !this.deckManager.canPlaceRailing(s.x, s.y, s.edge));
      this.renderer.highlightRailings(segments.map(({ x, y, edge }) => ({ x, y, edge,
        style: this.railingStyle, termination: this.railingTermination })), invalid);
      return;
    }
    if (this.toolMode === 'wall' || this.toolMode === 'door') {
      if (this.toolMode === 'wall' && this.wallShape === 'curved') {
        const curve = this.getCurvePlacement();
        this.renderer.highlight([], curve ? [curve] : []);
        return;
      }
      const segments = this.toolMode === 'wall' ? this.getWallPreviewSegments() : [];
      const edges = segments.length ? segments : this.hoveredEdge ? [this.hoveredEdge] : [];
      this.renderer.highlight([], edges.map((edge) => ({ ...edge, style: this.wallStyle })), this.toolMode === 'door');
      return;
    }
    // Clear tool: ghost the targeted wall/door section (esp. shared walls between adjacent rooms).
    if (this.toolMode === 'demolish') {
      const light = this.demolishLightAtPointer();
      if (light) { this.renderer.highlightLight(light, true); return; }
      const railing = this.hoveredEdge && this.deckManager.getRailing(this.hoveredEdge.x, this.hoveredEdge.y, this.hoveredEdge.edge);
      if (railing) { this.renderer.highlightRailings([railing], true); return; }
      const cells: HighlightCell[] = [];
      const walls = this.hoveredEdge ? [{ ...this.hoveredEdge,
        style: this.hoveredEdge.shape === 'curved' ? this.hoveredEdge.style
          : this.deckManager.getWallStyle(this.hoveredEdge.x, this.hoveredEdge.y, this.hoveredEdge.edge) ?? 'solid' }] : [];
      if (!this.hoveredEdge && this.hoveredCell) {
        cells.push({ ...this.hoveredCell,
          color: this.deckManager.hasDeckOpening(this.hoveredCell.x, this.hoveredCell.y) ? 0x6bcf8e : 0xf27765 });
      }
      const doorGhost = Boolean(
        this.hoveredEdge &&
          this.deckManager.hasDoor(this.hoveredEdge.x, this.hoveredEdge.y, this.hoveredEdge.edge)
      );
      this.renderer.highlight(cells, walls, doorGhost, true);
      return;
    }
    const cells: HighlightCell[] = [];
    if (this.toolMode === 'select' && this.clipboardPlacementActive && this.clipboard && this.hoveredCell
      && this.sim.getSnapshot().phase === 'drydock') {
      const clip = this.clipboard, anchor = this.hoveredCell;
      const z = this.deckManager.getActiveDeck();
      const placements = clip.rooms.map((room) => ({ typeId: room.typeId, rotation: room.rotation,
        cells: room.cells.map((cell) => ({ x: anchor.x + cell.dx, y: anchor.y + cell.dy,
          ...(cell.rotation === undefined ? {} : { rotation: cell.rotation }),
        })),
      }));
      const invalid = placements.some((room) => this.sim.getRoomPlacementError(room.typeId, room.cells, z, room.rotation) || room.cells.some((cell) => {
        if (cell.x >= this.deckManager.getWidth() || cell.y >= this.deckManager.getHeight()) return true;
        if (this.deckManager.isReservedAccessCell(cell.x, cell.y, z) && room.typeId !== 'hallway') return true;
        return Boolean(this.sim.getRoomBlockingPlacement(room.typeId, cell.x, cell.y, z));
      }));
      for (const room of placements) for (const cell of room.cells) {
        const skipAccess = room.typeId === 'hallway' && this.deckManager.isReservedAccessCell(cell.x, cell.y, z);
        if (skipAccess) continue;
        cells.push({ ...cell, color: invalid ? 0xe57373 : 0x6bcf8e });
      }
      const edgeAtAnchor = (edge: { dx: number; dy: number; edge: WallEdge; style?: WallStyle; shape?: 'curved' }) => ({ x: anchor.x + edge.dx, y: anchor.y + edge.dy, edge: edge.edge, style: edge.style, shape: edge.shape });
      this.renderer.highlight(cells, clip.walls.map(edgeAtAnchor), false, invalid ? [] : placements, clip.doors.map(edgeAtAnchor));
      return;
    }
    if (this.toolMode === 'copy') {
      const z = this.deckManager.getActiveDeck();
      const rect = this.copyBoxStart
        ? DeckManager.normalizeRect(this.copyBoxStart, this.copyBoxEnd ?? this.copyBoxStart)
        : this.hoveredCell ? DeckManager.normalizeRect(this.hoveredCell, this.hoveredCell) : null;
      if (rect) {
        const touched = this.sim.getSnapshot().rooms.filter((room) => room.z === z && room.cells.some(
          (cell) => cell.x >= rect.x0 && cell.x <= rect.x1 && cell.y >= rect.y0 && cell.y <= rect.y1
        ));
        const highlights = new Map<string, HighlightCell>();
        if (this.copyBoxStart) for (let x = rect.x0; x <= rect.x1; x++) for (let y = rect.y0; y <= rect.y1; y++)
          highlights.set(`${x},${y}`, { x, y, color: 0x6bcf8e });
        for (const room of touched) for (const cell of room.cells)
          highlights.set(`${cell.x},${cell.y}`, { ...cell, color: 0x9ef0b8 });
        cells.push(...highlights.values());
      }
      this.renderer.highlight(cells);
      return;
    }
    if (this.toolMode === 'balcony') {
      const rect = this.getBalconyRect();
      const z = this.deckManager.getActiveDeck();
      if (rect) for (let x = rect.x0; x <= rect.x1; x++) for (let y = rect.y0; y <= rect.y1; y++) {
        const valid = this.balconyRestore ? this.deckManager.hasDeckOpening(x, y, z) : this.canRemoveDecking(x, y, z);
        cells.push({ x, y, color: valid ? this.balconyRestore ? 0x6bcf8e : 0x73c9cd : 0xe57373 });
      }
      this.renderer.highlight(cells);
      return;
    }
    if (this.toolMode === 'stairs' && this.hoveredCell) {
      const z = this.deckManager.getActiveDeck();
      const { plan, error } = evaluateStairPlacement(
        this.deckManager, this.sim.getSnapshot().rooms, this.stairMode,
        this.hoveredCell.x, this.hoveredCell.y, z
      );
      this.hud.setStairPlacementHint(error ?? null);
      const graphic = plan?.find(cell => cell.z === z)?.graphic
        ?? (this.stairMode === 'column' ? 'column' : z === 0 || z + 1 < this.deckManager.getDeckCount() ? 'up' : 'down');
      this.renderer.previewStair({ ...this.hoveredCell, z, graphic, rotation: this.stairRotation }, Boolean(error));
      return;
    } else if (this.toolMode === 'build' && this.getZoneRect()) {
      const rect = this.getZoneRect()!;
      const z = this.deckManager.getActiveDeck();
      const origin = this.zoneDragStart ?? this.hoveredCell!;
      const originRoom = this.sim.getRoomAt(origin.x, origin.y, z);
      const extendingId = !ROOM_CATALOG[this.buildRoomType].fixedFootprint && originRoom?.typeId === this.buildRoomType ? originRoom.id : null;
      let invalid = rect.x1 >= this.deckManager.getWidth() || rect.y1 >= this.deckManager.getHeight()
        || this.deckManager.hasInteriorWallInRect(rect, z);
      const count = (rect.x1 - rect.x0 + 1) * (rect.y1 - rect.y0 + 1);
      invalid ||= isRoomTooSmall(this.buildRoomType, count);
      const isHallway = this.buildRoomType === 'hallway';
      let placeableCount = 0;
      for (let x = rect.x0; x <= rect.x1; x++) for (let y = rect.y0; y <= rect.y1; y++) {
        const reserved = this.deckManager.isReservedAccessCell(x, y, z);
        if (reserved && isHallway) continue;
        const room = this.sim.getRoomBlockingPlacement(this.buildRoomType, x, y, z);
        invalid ||= Boolean(room && room.id !== extendingId) || reserved;
        placeableCount += 1;
      }
      if (isHallway && placeableCount === 0) invalid = true;
      const footprint = [];
      for (let x = rect.x0; x <= rect.x1; x++) for (let y = rect.y0; y <= rect.y1; y++) footprint.push({ x, y });
      const proposed = new Map((extendingId ? originRoom!.cells : []).map(c => [`${c.x},${c.y}`, c]));
      for (const cell of footprint) proposed.set(`${cell.x},${cell.y}`, cell);
      invalid ||= Boolean(this.sim.getRoomPlacementError(this.buildRoomType, [...proposed.values()], z, this.placementRotation));
      for (let x = rect.x0; x <= rect.x1; x++) for (let y = rect.y0; y <= rect.y1; y++) {
        const reserved = this.deckManager.isReservedAccessCell(x, y, z);
        if (reserved && isHallway) continue;
        cells.push({ x, y, color: invalid ? 0xe57373 : ROOM_CATALOG[this.buildRoomType].accentColor });
      }
    } else if (this.hoveredCell) {
      const z = this.deckManager.getActiveDeck();
      const occupied =
        this.sim.getRoomBlockingPlacement(this.buildRoomType, this.hoveredCell.x, this.hoveredCell.y, z) ||
        (this.toolMode === 'build' && (this.deckManager.isReservedAccessCell(this.hoveredCell.x, this.hoveredCell.y, z)
          || this.sim.getRoomPlacementError(this.buildRoomType, [this.hoveredCell], z)));
      const color = this.toolMode === 'build' ? occupied ? 0xe57373 : ROOM_CATALOG[this.buildRoomType].accentColor : 0xe8cc88;
      cells.push({ ...this.hoveredCell, color });
    }
    // Skip furniture ghosts on gangway/stairs (#24 entry guard + #25 reserved access).
    let placements: PlacementPreview[] = [];
    if (
      this.toolMode === 'build' &&
      cells.length &&
      !this.sim.getRoomPlacementError(this.buildRoomType, cells, this.deckManager.getActiveDeck(), this.placementRotation) &&
      !cells.some((cell) => this.deckManager.isReservedAccessCell(cell.x, cell.y, this.deckManager.getActiveDeck()))
    ) {
      const z = this.deckManager.getActiveDeck();
      const origin = this.zoneDragStart ?? this.hoveredCell;
      const originRoom = origin ? this.sim.getRoomAt(origin.x, origin.y, z) : undefined;
      const extending =
        originRoom &&
        !ROOM_CATALOG[this.buildRoomType].fixedFootprint &&
        originRoom.typeId === this.buildRoomType
          ? originRoom
          : undefined;
      const layoutCells = extending
        ? [...new Map([
            ...cells.map(c => ({ x: c.x, y: c.y, rotation: this.placementRotation })),
            ...extending.cells.map(c => ({ ...c, rotation: c.rotation ?? extending.rotation ?? 0 })),
          ].map(c => [`${c.x},${c.y}`, c])).values()]
        : cells.map((c) => ({ x: c.x, y: c.y }));
      placements = [{
        typeId: this.buildRoomType,
        rotation: this.placementRotation,
        cells,
        layoutCells,
        // Same type+cell seed the placed room will use in ShipRenderer.
        seedKey: this.buildRoomType,
      }];
    }
    this.renderer.highlight(cells, [], false, placements);
  }

  private getSelectFocusRoomIds(z: number): Set<string> {
    const ids = new Set<string>();
    const add = (cell: { x: number; y: number } | null) => {
      if (!cell) return;
      const room = this.sim.getRoomAt(cell.x, cell.y, z);
      if (room) ids.add(room.id);
    };
    add(this.selectedCell);
    if (this.toolMode === 'select') add(this.hoveredCell);
    return ids;
  }

  private getWallPreviewSegments(): { x: number; y: number; edge: WallEdge }[] {
    if (!this.wallStart || !this.wallPreviewEnd) return [];
    return this.wallRunSegments(this.wallStart, this.wallPreviewEnd);
  }

  private wallRunSegments(start: { x: number; y: number; edge: WallEdge }, end: { x: number; y: number }):
    { x: number; y: number; edge: WallEdge }[] {
    const width = this.deckManager.getWidth(), z = this.deckManager.getActiveDeck();
    const halfBow = deckEdgeRemainder(z, this.sim.getSnapshot().vesselClassId) > 0;
    return DeckManager.orthogonalWallLine(start, end.x, end.y, width + Number(halfBow), this.deckManager.getHeight())
      .filter(segment => {
        const partial = halfBow && segment.x === width && (segment.edge === 0 || segment.edge === 2);
        return (partial || this.deckManager.isWalkableCell(segment.x, segment.y))
          && (partial || !this.deckManager.isStructureCell(segment.x, segment.y));
      });
  }

  private readonly onPointerDown = (pointer: GridPointer): void => {
    if (pointer.rightButtonDown()) {
      if (this.toolMode === 'copy' || this.clipboardPlacementActive) {
        this.cancelCopyMode();
        return;
      }
      if (this.wallStart) this.cancelWallPlacement();
      if (this.zoneDragStart) {
        this.zoneDragStart = null;
        this.zoneDragEnd = null;
        this.redrawHover();
      }
      if (this.demolishDragging) {
        this.cancelDemolishDrag();
        this.redrawHover();
      }
      return;
    }
    if (!pointer.leftButtonDown() || pointer.event.altKey || this.cameraController.isPanning()) return;

    this.updateHover(pointer);

    if (this.toolMode === 'light') {
      if (this.sim.getSnapshot().phase !== 'drydock') return;
      const light = pointer.event.shiftKey
        ? this.renderer.pickLight(GridInteraction.pointerRay(pointer, this.cameraController.camera, this.canvas), this.deckManager.getActiveDeck()) ?? this.lightAtPointer()
        : this.lightAtPointer();
      if (!light) return;
      if (!pointer.event.shiftKey && !this.deckManager.canPlaceLight(light)) {
        this.hud.showToast(light.mount === 'underwater' ? 'Place underwater lights along the hull perimeter.' :
          light.style === 'wall_light' ? 'Wall lights need a bulkhead on the chosen edge. R rotates the mount.' : 'Keep stairs, openings and the Gangway clear.', 'err');
        return;
      }
      let changed = false;
      this.sim.withBuildAction(() => {
        changed = pointer.event.shiftKey ? this.deckManager.removeLight(light) : this.deckManager.placeLight(light);
        if (changed) this.sim.notifyLayoutChanged();
      });
      if (changed) { this.redraw(); this.scheduleSave(); soundFx.playBuild(); }
      this.redrawHover();
      return;
    }

    if (this.toolMode === 'railing') {
      this.handleRailingClick(pointer.event.shiftKey);
      return;
    }
    if (this.toolMode === 'wall') {
      const shiftHeld = Boolean((pointer.event as MouseEvent | undefined)?.shiftKey);
      const curve = this.hoveredCell && this.deckManager.getCurvedWall(this.hoveredCell.x, this.hoveredCell.y);
      if (shiftHeld && curve && (this.wallShape === 'curved' || this.hoveredEdge?.shape === 'curved')) {
        this.sim.withBuildAction(() => this.deckManager.removeCurvedWall(curve.x, curve.y));
        this.cancelWallPlacement();
        this.sim.notifyLayoutChanged(); this.redraw(); this.redrawHover();
        soundFx.playDemolish();
        return;
      }
      if (shiftHeld && this.hoveredEdge && this.deckManager.hasWall(this.hoveredEdge.x, this.hoveredEdge.y, this.hoveredEdge.edge)) {
        const edge = this.hoveredEdge;
        this.sim.withBuildAction(() => this.deckManager.toggleWall(edge.x, edge.y, edge.edge));
        this.cancelWallPlacement();
        this.redrawWalls();
        this.sim.notifyLayoutChanged();
        this.redrawRooms(true);
        this.redrawOverlay();
        this.redrawHover();
        soundFx.playDemolish();
        return;
      }
      this.handleWallClick();
      return;
    }

    if (this.toolMode === 'door') {
      if (this.hoveredEdge) {
        const edge = this.hoveredEdge;
        this.sim.withBuildAction(() => this.deckManager.toggleDoor(edge.x, edge.y, edge.edge));
        this.selectedCell = null;
        this.redrawWalls();
        this.sim.notifyLayoutChanged();
        this.redrawRooms(true);
        this.redrawOverlay();
        this.redrawSelection();
        this.redrawHover();
        soundFx.playWall();
      }
      return;
    }

    if (this.toolMode === 'stairs') {
      if (this.hoveredCell) this.placeStairsAt(this.hoveredCell.x, this.hoveredCell.y);
      return;
    }

    if (this.toolMode === 'balcony' && this.hoveredCell) {
      if (this.sim.getSnapshot().phase !== 'drydock') {
        this.hud.showToast('Return to Drydock before removing decking.', 'err');
        return;
      }
      this.balconyRestore = pointer.event.shiftKey;
      this.zoneDragStart = { ...this.hoveredCell };
      this.zoneDragEnd = { ...this.hoveredCell };
      this.redrawHover();
      return;
    }

    if (this.toolMode === 'copy') {
      if (this.hoveredCell) {
        this.copyBoxStart = { ...this.hoveredCell };
        this.copyBoxEnd = { ...this.hoveredCell };
        this.redrawHover();
      }
      return;
    }

    if (this.toolMode === 'build' && this.hoveredCell) {
      this.zoneTurns = 0;
      this.zoneDragStart = { ...this.hoveredCell };
      this.zoneDragEnd = { ...this.hoveredCell };
      this.redrawHover();
      return;
    }

    if (this.toolMode === 'demolish') {
      if (!this.demolishDragging) this.sim.beginBuildAction();
      this.demolishDragging = true;
      this.demolishedRoomIds.clear();
      this.demolishedWallKeys.clear();
      this.applyDemolishAtPointer();
      return;
    }

    if (this.toolMode === 'select') {
      if (this.clipboardPlacementActive && this.hoveredCell && this.sim.getSnapshot().phase === 'drydock') {
        this.pasteClipboard();
        return;
      }
      const furniture = this.renderer.pickFurniture(
        GridInteraction.pointerRay(pointer, this.cameraController.camera, this.canvas), this.deckManager.getActiveDeck());
      if (!furniture && !this.hoveredCell) return;
      this.selectedCell = { ...(furniture ?? this.hoveredCell!) };
      this.redrawSelection();
      this.hud.forceRefresh();
    }
  };

  private readonly onPointerUp = (pointer: GridPointer): void => {
    if (pointer.event.button !== 0 || pointer.event.altKey) return;
    if (this.toolMode === 'balcony' && this.zoneDragStart) {
      this.applyBalcony();
      return;
    }
    if (this.toolMode === 'copy' && this.copyBoxStart) {
      this.finalizeCopySelection();
      return;
    }
    if (this.demolishDragging) {
      this.cancelDemolishDrag();
      this.redrawHover();
      return;
    }

    if (this.toolMode === 'build' && this.zoneDragStart && this.zoneDragEnd) {
      const z = this.deckManager.getActiveDeck();
      const rect = this.getZoneRect()!;
      if (rect.x1 >= this.deckManager.getWidth() || rect.y1 >= this.deckManager.getHeight()) {
        this.hud.showToast('The rotated room must fit entirely on the deck.', 'err');
        this.zoneDragStart = this.zoneDragEnd = null;
        this.redrawHover();
        return;
      }
      if (this.deckManager.hasInteriorWallInRect(rect, z)) {
        this.hud.showToast(
          'Blocked by interior wall! Perimeter walls are OK, or clear the wall first.',
          'err'
        );
        this.zoneDragStart = null;
        this.zoneDragEnd = null;
        this.redrawHover();
        return;
      }
      const cellCount = (rect.x1 - rect.x0 + 1) * (rect.y1 - rect.y0 + 1);
      if (isRoomTooSmall(this.buildRoomType, cellCount)) {
        const min = ROOM_CATALOG[this.buildRoomType].minCells;
        this.hud.showToast(
          `${ROOM_CATALOG[this.buildRoomType].name} requires at least ${min} cells.`,
          'err'
        );
        this.zoneDragStart = null;
        this.zoneDragEnd = null;
        this.redrawHover();
        return;
      }
      const expandCabin = Boolean((pointer.event as MouseEvent | undefined)?.shiftKey);
      const res = this.sim.placeZoneRect(
        this.buildRoomType,
        rect.x0,
        rect.y0,
        rect.x1,
        rect.y1,
        z,
        expandCabin,
        { x: this.zoneDragStart.x, y: this.zoneDragStart.y },
        this.placementRotation
      );
      if (!res.ok && res.message) {
        this.hud.showToast(res.message, 'err');
      } else {
        // Placement done — never leave a sticky yellow cell highlight behind.
        this.selectedCell = null;
        this.redrawRooms(true);
        this.redrawOverlay();
        this.redrawSelection();
        this.hud.forceRefresh();
        soundFx.playBuild();
      }
      this.zoneDragStart = null;
      this.zoneDragEnd = null;
      this.redrawHover();
    }
  };

  private readonly onPointerMove = (pointer: GridPointer): void => {
    if (this.cameraController.isPanning()) return;
    this.updateHover(pointer);
    if (this.toolMode === 'copy' && this.copyBoxStart && this.hoveredCell) {
      if (
        !this.copyBoxEnd ||
        this.copyBoxEnd.x !== this.hoveredCell.x ||
        this.copyBoxEnd.y !== this.hoveredCell.y
      ) {
        this.copyBoxEnd = { ...this.hoveredCell };
        this.redrawHover();
      }
    }
    if (this.toolMode === 'build' && this.zoneDragStart && this.hoveredCell) {
      if (ROOM_CATALOG[this.buildRoomType].fixedFootprint) this.zoneDragStart = { ...this.hoveredCell };
      if (
        !this.zoneDragEnd ||
        this.zoneDragEnd.x !== this.hoveredCell.x ||
        this.zoneDragEnd.y !== this.hoveredCell.y
      ) {
        this.zoneDragEnd = { ...this.hoveredCell };
        this.redrawHover();
      }
    }
    if (this.toolMode === 'balcony') {
      this.balconyRestore = pointer.event.shiftKey;
      if (this.zoneDragStart && this.hoveredCell) this.zoneDragEnd = { ...this.hoveredCell };
      this.redrawHover();
    }
    if (this.toolMode === 'demolish' && this.demolishDragging && pointer.isDown) {
      this.applyDemolishAtPointer();
    }
  };

  /** Clear tool: restore balcony decking and remove rooms, walls, doors and stairs while dragging. */
  private applyDemolishAtPointer(): void {
    const z = this.deckManager.getActiveDeck();
    let changed = false;

    // Fixtures are removed first, leaving the room or wall beneath them intact.
    if (this.hoveredCell) {
      const light = this.demolishLightAtPointer();
      if (light) {
        const key = `light:${light.x},${light.y},${z}`;
        if (this.demolishedWallKeys.has(key)) return;
        this.demolishedWallKeys.add(key);
        this.deckManager.removeLight(light);
        this.sim.notifyLayoutChanged(); this.redraw(); this.scheduleSave(); this.redrawHover();
        return;
      }
      if (this.demolishedWallKeys.has(`light:${this.hoveredCell.x},${this.hoveredCell.y},${z}`)) return;
    }

    // Prefer the ghost-targeted wall/door so shared edges between adjacent rooms clear cleanly.
    if (this.hoveredEdge) {
      const wk = `${this.hoveredEdge.x},${this.hoveredEdge.y},${this.hoveredEdge.edge},${z}`;
      if (!this.demolishedWallKeys.has(wk)) {
        if (this.deckManager.removeRailing(this.hoveredEdge.x, this.hoveredEdge.y, this.hoveredEdge.edge)) {
          this.demolishedWallKeys.add(wk);
          changed = true;
        } else if (this.deckManager.hasDoor(this.hoveredEdge.x, this.hoveredEdge.y, this.hoveredEdge.edge)) {
          this.deckManager.removeDoor(this.hoveredEdge.x, this.hoveredEdge.y, this.hoveredEdge.edge);
          this.demolishedWallKeys.add(wk);
          changed = true;
        } else if (this.hoveredEdge.shape === 'curved') {
          changed = this.deckManager.removeCurvedWall(this.hoveredEdge.x, this.hoveredEdge.y, z);
          if (changed) this.demolishedWallKeys.add(wk);
        } else if (this.deckManager.hasWall(this.hoveredEdge.x, this.hoveredEdge.y, this.hoveredEdge.edge)) {
          this.deckManager.toggleWall(this.hoveredEdge.x, this.hoveredEdge.y, this.hoveredEdge.edge);
          this.demolishedWallKeys.add(wk);
          changed = true;
        }
      }
    } else if (this.hoveredCell) {
      if (this.deckManager.restoreDecking(this.hoveredCell.x, this.hoveredCell.y, z)) {
        this.agents.resetAgents();
        changed = true;
      }
      const stairKey = `stair:${this.hoveredCell.x},${this.hoveredCell.y},${z}`;
      if (
        this.deckManager.hasStair(this.hoveredCell.x, this.hoveredCell.y, z) &&
        !this.demolishedWallKeys.has(stairKey)
      ) {
        this.deckManager.clearStair(this.hoveredCell.x, this.hoveredCell.y, z);
        this.demolishedWallKeys.add(stairKey);
        changed = true;
      }
      const room = this.sim.getRoomAt(this.hoveredCell.x, this.hoveredCell.y, z);
      if (room && !this.demolishedRoomIds.has(room.id)) {
        const res = this.sim.removeRoom(this.hoveredCell.x, this.hoveredCell.y, z);
        if (res.ok && res.roomId) {
          this.demolishedRoomIds.add(res.roomId);
          changed = true;
        } else if (!res.ok && res.message && this.demolishedRoomIds.size === 0 && this.demolishedWallKeys.size === 0) {
          this.hud.showToast(res.message, 'err');
        }
      }
    }

    if (changed) {
      this.selectedCell = null;
      this.redrawWalls();
      this.sim.notifyLayoutChanged();
      this.redraw();
      this.redrawSelection();
      this.redrawHover();
      soundFx.playDemolish();
    }
  }

  private getBalconyRect(): GridRect | null {
    const start = this.zoneDragStart ?? this.hoveredCell;
    return start ? DeckManager.normalizeRect(start, this.zoneDragEnd ?? start) : null;
  }

  private canRemoveDecking(x: number, y: number, z: number): boolean {
    return this.deckManager.canRemoveDecking(x, y, z) && !this.sim.getRoomAt(x, y, z);
  }

  private applyBalcony(): void {
    return this.sim.withBuildAction(() => this.applyBalconyInternal());
  }

  private applyBalconyInternal(): void {
    const rect = this.getBalconyRect(), z = this.deckManager.getActiveDeck();
    let changed = 0;
    if (rect && this.sim.getSnapshot().phase === 'drydock') {
      for (let x = rect.x0; x <= rect.x1; x++) for (let y = rect.y0; y <= rect.y1; y++) {
        if (this.balconyRestore ? this.deckManager.restoreDecking(x, y, z)
          : this.canRemoveDecking(x, y, z) && this.deckManager.removeDecking(x, y, z)) changed++;
      }
    }
    this.zoneDragStart = this.zoneDragEnd = null;
    if (changed) {
      this.selectedCell = null;
      this.agents.resetAgents();
      this.sim.notifyLayoutChanged();
      this.redraw();
      this.hud.forceRefresh();
      soundFx.playDemolish();
      this.hud.showToast(`${this.balconyRestore ? 'Restored' : 'Removed'} ${changed} decking tile${changed === 1 ? '' : 's'}.`, 'ok');
    } else {
      this.hud.showToast(this.balconyRestore ? 'Drag over an opening to restore decking.'
        : 'Choose empty decking. Clear rooms first; stairs, the Gangway and fixed structures are protected.', 'err');
    }
    this.redrawHover();
  }

  /** Place stairs for the active stair mode at the targeted cell (multi-deck writes when needed). */
  private placeStairsAt(x: number, y: number): void {
    return this.sim.withBuildAction(() => this.placeStairsAtInternal(x, y));
  }

  private placeStairsAtInternal(x: number, y: number): void {
    if (this.sim.getSnapshot().phase !== 'drydock') {
      this.hud.showToast('Return to Drydock before placing stairs.', 'err');
      return;
    }
    const z = this.deckManager.getActiveDeck();
    const { plan, error } = evaluateStairPlacement(
      this.deckManager, this.sim.getSnapshot().rooms, this.stairMode, x, y, z
    );
    if (!plan || error) {
      this.hud.showToast(error ?? 'Cannot place stairs here.', 'err');
      return;
    }
    for (const cell of plan) {
      this.deckManager.setStair(cell.x, cell.y, cell.graphic, cell.z, this.stairRotation);
    }
    this.deckManager.rotateStair(x, y, z, this.stairRotation);
    this.selectedCell = null;
    this.sim.notifyLayoutChanged();
    this.redraw();
    this.redrawSelection();
    this.redrawHover();
    this.hud.forceRefresh();
    soundFx.playBuild();
    const label = this.stairMode === 'column' ? 'Stair Column' : 'Single Stair';
    this.hud.showToast(`Placed ${label} at (${x}, ${y}).`, 'ok');
  }

  private cancelDemolishDrag(): void {
    if (this.demolishDragging) this.sim.endBuildAction();
    this.demolishDragging = false;
    this.demolishedRoomIds.clear();
    this.demolishedWallKeys.clear();
  }

  /** Ctrl+C / Copy button: enter box-highlight mode so players can grab zones without over-dragging. */
  private enterCopyMode(): void {
    this.toolMode = 'copy';
    this.clipboardPlacementActive = false;
    this.copyBoxStart = null;
    this.copyBoxEnd = null;
    this.selectedCell = null;
    this.zoneDragStart = null;
    this.zoneDragEnd = null;
    this.cancelWallPlacement();
    this.cancelDemolishDrag();
    this.hud.setToolState('copy');
    this.redrawSelection();
    this.redrawHover();
    this.hud.showToast(
      'Copy mode — drag a box around whole zones (or click one), then click to place the ghost. Esc cancels.',
      'ok'
    );
  }

  /** Esc / Cancel button / right-click: stop copying or placing without changing the clipboard. */
  private cancelCopyMode(): void {
    this.copyBoxStart = null;
    this.copyBoxEnd = null;
    this.clipboardPlacementActive = false;
    this.toolMode = 'select';
    this.hud.setToolState('select');
    this.redrawHover();
    this.hud.forceRefresh();
  }

  /** Snapshot every zone touched by the copy box (whole zones) plus nearby walls & doors. */
  private finalizeCopySelection(): void {
    const start = this.copyBoxStart;
    const end = this.copyBoxEnd ?? start;
    this.copyBoxStart = null;
    this.copyBoxEnd = null;
    if (!start || !end) {
      this.redrawHover();
      return;
    }

    const z = this.deckManager.getActiveDeck();
    const rect = DeckManager.normalizeRect(start, end);
    const roomsOnDeck = this.sim.getSnapshot().rooms.filter((r) => r.z === z);
    const grabbed = roomsOnDeck.filter((room) =>
      room.cells.some(
        (c) => c.x >= rect.x0 && c.x <= rect.x1 && c.y >= rect.y0 && c.y <= rect.y1
      )
    );

    if (grabbed.length === 0) {
      this.redrawHover();
      this.hud.showToast('Copy box touched no zones — drag across a room or hallway.', 'err');
      return;
    }

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const room of grabbed) {
      for (const c of room.cells) {
        minX = Math.min(minX, c.x);
        maxX = Math.max(maxX, c.x);
        minY = Math.min(minY, c.y);
        maxY = Math.max(maxY, c.y);
      }
    }
    const inBox = (x: number, y: number) => x >= minX && x <= maxX && y >= minY && y <= maxY;

    this.clipboard = {
      width: maxX - minX + 1,
      height: maxY - minY + 1,
      rooms: grabbed.map((room) => ({
        typeId: room.typeId,
        rotation: room.rotation ?? 0,
        cells: room.cells.map((c) => ({ dx: c.x - minX, dy: c.y - minY,
          ...(c.rotation === undefined ? {} : { rotation: c.rotation }),
        })),
      })),
      walls: this.deckManager
        .getWallSegments(z)
        .filter((s) => inBox(s.x, s.y))
        .map((s) => ({ dx: s.x - minX, dy: s.y - minY, edge: s.edge, ...(s.style ? { style: s.style } : {}), ...(s.shape ? { shape: s.shape } : {}) })),
      doors: this.deckManager
        .getDoorSegments(z)
        .filter((s) => inBox(s.x, s.y))
        .map((s) => ({ dx: s.x - minX, dy: s.y - minY, edge: s.edge })),
    };

    this.toolMode = 'select';
    this.clipboardPlacementActive = true;
    this.hud.setToolState('select');
    this.selectedCell = null;
    this.redrawSelection();
    this.redrawHover();
    this.hud.forceRefresh();
    soundFx.playWall();
    const what =
      grabbed.length === 1
        ? ROOM_CATALOG[grabbed[0].typeId].name
        : `${grabbed.length} zones`;
    this.hud.showToast(
      `Copied ${what} (${this.clipboard.width}×${this.clipboard.height}) — click to place · R to rotate · Esc or right-click to finish.`,
      'ok'
    );
  }

  /** Click the ghost / Ctrl+V: rebuild the copied zones + walls/doors at the hovered tile. */
  private pasteClipboard(): void {
    return this.sim.withBuildAction(() => this.pasteClipboardInternal());
  }

  private pasteClipboardInternal(): void {
    const clip = this.clipboard;
    if (!clip) {
      this.hud.showToast('Clipboard is empty — copy a zone first (Ctrl+C).', 'err');
      return;
    }
    if (this.sim.getSnapshot().phase !== 'drydock') {
      this.hud.showToast('Return to Drydock before pasting rooms.', 'err');
      return;
    }
    const anchor = this.hoveredCell ?? this.selectedCell;
    if (!anchor) {
      this.hud.showToast('Hover an empty deck tile to paste.', 'err');
      return;
    }

    const deckWidth = this.deckManager.getWidth();
    const deckHeight = this.deckManager.getHeight();
    if (anchor.x + clip.width > deckWidth || anchor.y + clip.height > deckHeight) {
      this.hud.showToast(
        `Copied zones are ${clip.width}×${clip.height} — move the cursor so they fit on this deck.`,
        'err'
      );
      return;
    }

    const z = this.deckManager.getActiveDeck();
    const snap = this.sim.getSnapshot();

    // Preflight: don't spend money or place half a blueprint.
    if ([...clip.walls, ...clip.doors].some(c => !this.deckManager.isBuildableCell(anchor.x + c.dx, anchor.y + c.dy, z) ||
      this.deckManager.isStructureCell(anchor.x + c.dx, anchor.y + c.dy, z))) {
      this.hud.showToast('The blueprint must stay on buildable deck. Keep the stern canyon open.', 'err');
      return;
    }
    let totalCost = 0;
    const gangway = this.deckManager.getGangwayCell();
    for (const room of clip.rooms) {
      const def = ROOM_CATALOG[room.typeId];
      const isHallway = room.typeId === 'hallway';
      const placeCells = room.cells.filter((c) => {
        const x = anchor.x + c.dx;
        const y = anchor.y + c.dy;
        return !(isHallway && x === gangway.x && y === gangway.y);
      });
      const placementError = this.sim.getRoomPlacementError(room.typeId,
        placeCells.map(c => ({ x: anchor.x + c.dx, y: anchor.y + c.dy })), z, room.rotation);
      if (placementError) {
        this.hud.showToast(placementError, 'err');
        return;
      }
      if (isHallway && placeCells.length === 0) {
        this.hud.showToast('Boarding Gangway already serves as the entrance walkway.', 'err');
        return;
      }
      totalCost += this.sim.getDrydockCost(
        def.cost + Math.max(0, placeCells.length - 1) * def.costPerCell
      );
      for (const c of placeCells) {
        const x = anchor.x + c.dx;
        const y = anchor.y + c.dy;
        if (x === gangway.x && y === gangway.y && z === 0) {
          this.hud.showToast('Keep the boarding gangway clear.', 'err');
          return;
        }
        if (this.sim.getRoomBlockingPlacement(room.typeId, x, y, z)) {
          this.hud.showToast(
            `Can't paste — tile (${x}, ${y}) is occupied. Move the cursor to clear floor.`,
            'err'
          );
          return;
        }
      }
    }
    if (snap.funds < totalCost) {
      this.hud.showToast(
        `Need $${totalCost.toLocaleString()} to paste ${clip.rooms.length} zone(s) (have $${Math.round(snap.funds).toLocaleString()}).`,
        'err'
      );
      return;
    }

    let pasted = 0;
    for (const room of clip.rooms) {
      const cells = room.cells.map((c) => ({ x: anchor.x + c.dx, y: anchor.y + c.dy,
        ...(c.rotation === undefined ? {} : { rotation: c.rotation }),
      }));
      const res = this.sim.placeRoomCells(room.typeId, cells, z, room.rotation);
      if (!res.ok) {
        if (res.message) this.hud.showToast(res.message, 'err');
        break;
      }
      pasted += 1;
    }
    if (pasted === 0) return;

    const width = this.deckManager.getWidth();
    const height = this.deckManager.getHeight();
    for (const w of clip.walls) {
      const x = anchor.x + w.dx;
      const y = anchor.y + w.dy;
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      this.deckManager.addWall(x, y, w.edge, z, w.style, undefined, w.shape);
    }
    for (const d of clip.doors) {
      const x = anchor.x + d.dx;
      const y = anchor.y + d.dy;
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      if (!this.deckManager.hasDoor(x, y, d.edge, z)) {
        this.deckManager.toggleDoor(x, y, d.edge, z);
      }
    }

    this.selectedCell = { x: anchor.x, y: anchor.y };
    this.redrawWalls();
    this.sim.notifyLayoutChanged();
    this.redrawRooms(true);
    this.redrawOverlay();
    this.redrawSelection();
    this.redrawHover();
    this.hud.forceRefresh();
    soundFx.playBuild();
    this.hud.showToast(
      `Pasted ${pasted} zone${pasted === 1 ? '' : 's'} — walls & doors included.`,
      'ok'
    );
  }

  private handleRailingClick(remove: boolean): void {
    if (!this.hoveredEdge || this.sim.getSnapshot().phase !== 'drydock') return;
    const edge = this.hoveredEdge;
    if (remove) {
      this.sim.withBuildAction(() => this.deckManager.removeRailing(edge.x, edge.y, edge.edge));
      this.cancelWallPlacement();
    } else if (!this.wallStart) {
      this.wallStart = { ...edge };
      this.wallPreviewEnd = { x: edge.x, y: edge.y };
      this.redrawHover();
      return;
    } else {
      const segments: RailingSegment[] = this.getWallPreviewSegments().map(segment => ({ ...segment,
        style: this.railingStyle, termination: this.railingTermination }));
      if (!segments.length || segments.some(s => !this.deckManager.canPlaceRailing(s.x, s.y, s.edge))) {
        this.hud.showToast('Railings need clear deck edges. Keep interior walls, doors, stairs and the Gangway clear.', 'err');
        this.cancelWallPlacement();
        return;
      }
      this.sim.withBuildAction(() => {
        const previous = segments.length === 1 && this.deckManager.getRailing(segments[0].x, segments[0].y, segments[0].edge);
        if (previous && previous.style === this.railingStyle && previous.termination === this.railingTermination)
          this.deckManager.removeRailing(previous.x, previous.y, previous.edge);
        else for (const segment of segments) this.deckManager.addRailing(segment);
      });
      this.cancelWallPlacement();
    }
    this.agents.resetAgents();
    this.sim.notifyLayoutChanged();
    this.redraw();
    this.redrawHover();
    soundFx.playWall();
  }

  private handleWallClick(): void {
    return this.sim.withBuildAction(() => this.handleWallClickInternal());
  }

  private handleWallClickInternal(): void {
    if (this.wallShape === 'curved') {
      const curve = this.getCurvePlacement();
      if (!curve) return;
      const existing = this.deckManager.getCurvedWall(curve.x, curve.y);
      if (existing?.edge === curve.edge && (existing.style ?? 'solid') === this.wallStyle)
        this.deckManager.removeCurvedWall(curve.x, curve.y);
      else this.deckManager.addWall(curve.x, curve.y, curve.edge, this.deckManager.getActiveDeck(), this.wallStyle, undefined, 'curved');
      this.sim.notifyLayoutChanged(); this.redraw(); this.redrawHover();
      soundFx.playWall();
      return;
    }
    if (!this.wallStart) {
      if (!this.hoveredEdge) return;
      this.wallStart = { ...this.hoveredEdge };
      this.wallPreviewEnd = { x: this.hoveredEdge.x, y: this.hoveredEdge.y };
      this.redrawHover();
      return;
    }

    const end = this.wallPreviewEnd ?? this.hoveredCell;
    if (!end) return;

    const segs = this.wallRunSegments(this.wallStart, end);
    if (segs.length === 1 && this.deckManager.getWallStyle(segs[0].x, segs[0].y, segs[0].edge) === this.wallStyle) {
      // Clicking the same single edge twice toggles (lets you punch doorways or erase a wall!)
      this.deckManager.toggleWall(segs[0].x, segs[0].y, segs[0].edge);
    } else {
      for (const seg of segs) {
        this.deckManager.addWall(seg.x, seg.y, seg.edge, this.deckManager.getActiveDeck(), this.wallStyle);
      }
    }
    this.wallStart = null;
    this.wallPreviewEnd = null;
    this.redrawWalls();
    this.sim.notifyLayoutChanged();
    this.redrawRooms(true);
    this.redrawOverlay();
    this.redrawHover();
    soundFx.playWall();
  }

  private cancelWallPlacement(): void {
    if (!this.wallStart) return;
    this.wallStart = null;
    this.wallPreviewEnd = null;
    this.redrawHover();
  }

  private lightAtPointer(): ShipLight | null {
    return this.hoveredCell ? { ...this.hoveredCell, z: this.lightOptions.mount === 'underwater' ? 0 : this.deckManager.getActiveDeck(),
      ...this.lightOptions, rotation: this.lightRotation } : null;
  }

  private demolishLightAtPointer(): ShipLight | undefined {
    if (this.hoverPointer) {
      const light = this.renderer.pickLight(GridInteraction.pointerRay(this.pointer(this.hoverPointer), this.cameraController.camera, this.canvas),
        this.deckManager.getActiveDeck());
      if (light) return light;
    }
    const cell = this.hoveredCell;
    return cell ? this.deckManager.getLights(this.deckManager.getActiveDeck()).find(light => light.x === cell.x && light.y === cell.y
      && light.mount !== 'underwater'
      && (!this.hoveredEdge || light.rotation === this.hoveredEdge.edge || light.style === 'deck_lamp')) : undefined;
  }

  private getCurvePlacement(): WallSegment | null {
    const cell = this.hoveredCell;
    if (!cell || this.deckManager.hasStair(cell.x, cell.y) || this.deckManager.isReservedAccessCell(cell.x, cell.y)) return null;
    const corner = deckCorner(this.deckManager.getWidth(), this.deckManager.getHeight(), cell.x, cell.y);
    const edge: WallEdge = corner ? corner.inwardY > 0 ? corner.inwardX > 0 ? 0 : 1 : corner.inwardX > 0 ? 3 : 2 : this.wallCurveRotation;
    return { ...cell, edge, style: this.wallStyle, shape: 'curved' };
  }


  private updateHover(pointer: GridPointer): void {
    const underwater = this.toolMode === 'light' && this.lightOptions.mount === 'underwater';
    const elevation = underwater ? UNDERWATER_LIGHT_PROFILE.y : deckElevation(this.deckManager.getActiveDeck());
    const originX = this.shipOffsetX + deckOffsetX(underwater ? 0 : this.deckManager.getActiveDeck(), this.sim.getSnapshot().vesselClassId);
    const furniture = this.toolMode === 'select' && !this.clipboardPlacementActive
      ? this.renderer.pickFurniture(GridInteraction.pointerRay(pointer, this.cameraController.camera, this.canvas),
        this.deckManager.getActiveDeck())
      : null;
    let cell = furniture ?? GridInteraction.getCellAtPointer(pointer, this.cameraController.camera, this.canvas,
      this.deckManager.getWidth(), this.deckManager.getHeight(), elevation, originX, this.shipOffsetZ);
    const edgeTool = this.toolMode === 'wall' || this.toolMode === 'railing' || this.toolMode === 'door' || this.toolMode === 'demolish';
    const endOffset = deckEdgeRemainder(this.deckManager.getActiveDeck(), this.sim.getSnapshot().vesselClassId);
    const worldPoint = GridInteraction.worldPoint(pointer, this.cameraController.camera, this.canvas, elevation);
    const localPoint = worldPoint?.clone();
    if (localPoint) { localPoint.x -= originX; localPoint.z -= this.shipOffsetZ; }
    const halfWallTarget = this.toolMode === 'demolish'
      || this.toolMode === 'wall' && this.wallShape !== 'curved';
    const bowHalfCell = halfWallTarget && endOffset > 0 && localPoint
      ? (() => {
        const x = this.deckManager.getWidth(), y = Math.floor(localPoint.z + 0.5);
        return localPoint.x >= x - 0.5 && localPoint.x <= x && y >= 0 && y < this.deckManager.getHeight()
          && this.deckManager.isDeckingCell(x, y) ? { x, y } : null;
      })()
      : null;
    if (bowHalfCell) cell = bowHalfCell;
    const deckingTool = this.toolMode === 'balcony' || this.toolMode === 'demolish' || this.toolMode === 'light';
    if (deckingTool && localPoint) cell = { x: Math.floor(localPoint.x + 0.5), y: Math.floor(localPoint.z + 0.5) };
    const perimeter = edgeTool && !bowHalfCell && (endOffset || this.toolMode === 'railing' || this.toolMode === 'demolish') && localPoint
      ? GridInteraction.perimeterEdge(localPoint, this.deckManager.getWidth(), this.deckManager.getHeight(), endOffset) : null;
    if (perimeter) cell = { x: perimeter.x, y: perimeter.y };
    const pickedLight = this.toolMode === 'demolish'
      ? this.renderer.pickLight(GridInteraction.pointerRay(pointer, this.cameraController.camera, this.canvas), this.deckManager.getActiveDeck()) : undefined;
    if (pickedLight) cell = { x: pickedLight.x, y: pickedLight.y };
    const validCell = Boolean(bowHalfCell || cell && (underwater
      ? this.deckManager.getHullLightMount(cell.x, cell.y) !== null
      : deckingTool ? this.deckManager.isDeckingCell(cell.x, cell.y)
      : this.deckManager.isWalkableCell(cell.x, cell.y)));
    if (!cell || (!pickedLight && !validCell)
      || (!underwater && !bowHalfCell && this.deckManager.isStructureCell(cell.x, cell.y))) {
      if (this.hoveredCell || this.hoveredEdge) { this.hoveredCell = this.hoveredEdge = null; this.redrawHover(); }
      return;
    }
    let nextEdge: WallSegment | null = null;
    if (edgeTool && localPoint && !pickedLight) {
      const nearest = perimeter ?? GridInteraction.nearestEdge(cell, localPoint);
      const hasWall = this.deckManager.hasBarrier(cell.x, cell.y, nearest.edge);
      const hasRoom = Boolean(this.sim.getRoomAt(cell.x, cell.y, this.deckManager.getActiveDeck()));
      // Clear tool: allow wall targeting near shared edges between adjacent rooms (looser than 0.2).
      if ((!bowHalfCell || nearest.edge === 0 || nearest.edge === 2)
        && (this.toolMode !== 'demolish' || (hasWall && (!hasRoom || nearest.distance < 0.32)))) {
        nextEdge = { ...cell, edge: nearest.edge };
      }
      const curve = this.deckManager.getCurvedWall(cell.x, cell.y);
      if (curve && this.toolMode === 'demolish') nextEdge = curve;
    }
    const changed = !this.hoveredCell || this.hoveredCell.x !== cell.x || this.hoveredCell.y !== cell.y ||
      this.hoveredEdge?.edge !== nextEdge?.edge || this.hoveredEdge?.x !== nextEdge?.x || this.hoveredEdge?.y !== nextEdge?.y
      || this.hoveredEdge?.shape !== nextEdge?.shape;
    this.hoveredCell = cell;
    this.hoveredEdge = nextEdge;
    if ((this.toolMode === 'wall' || this.toolMode === 'railing') && this.wallStart) this.wallPreviewEnd = { ...cell };
    if (changed) this.redrawHover();
  }

  private syncDeckManagerRoomTypes(rooms: readonly { typeId: RoomTypeId; z: number; cells: { x: number; y: number }[] }[]): void {
    const h = this.deckManager.getHeight();
    const decks = this.deckManager.getDeckCount();
    const toDeckRoomType = (typeId: RoomTypeId): RoomType => {
      if (typeId === 'hallway') return 'hallway';
      if (typeId === 'staff_cabin') return 'staff';
      const cat = ROOM_CATALOG[typeId].category;
      if (cat === 'cabin') return 'passenger';
      if (cat === 'food') return 'food';
      if (cat === 'fun') return 'entertainment';
      return 'staff';
    };

    for (let z = 0; z < decks; z++) {
      const w = this.deckManager.getWidth(z);
      for (let x = 0; x < w; x++) {
        for (let y = 0; y < h; y++) {
          const prev = this.deckManager.getCell(x, y, z);
          if (prev?.roomType) this.deckManager.setCell(x, y, { ...prev, roomType: undefined }, z);
        }
      }
    }
    for (const room of rooms) {
      if (room.z >= decks) continue;
      const rt = toDeckRoomType(room.typeId);
      for (const c of room.cells) {
        if (c.x < this.deckManager.getWidth(room.z) && c.y < h) {
          const prev = this.deckManager.getCell(c.x, c.y, room.z) ?? {};
          this.deckManager.setCell(c.x, c.y, { ...prev, roomType: rt }, room.z);
        }
      }
    }
  }

  private clearSelectionHover(): void {
    this.selectedCell = null;
    this.hoveredCell = null;
    this.hoveredEdge = null;
    this.zoneDragStart = null;
    this.zoneDragEnd = null;
    this.copyBoxStart = null;
    this.copyBoxEnd = null;
    this.cancelDemolishDrag();
    this.refreshRoomLabelFocus();
  }
}
