import * as THREE from 'three';
import { DeckManager, isSlantedWall, WallSegment } from '@/core/DeckManager';
import { ROOM_CATALOG, staffBunksForRoom } from '@/sim/data/catalog';
import { DeckOverlayData, getOverlayTileStyle } from '@/sim/DeckOverlays';
import { OverlayMode, PlacementRotation, RoomInstance, RoomTypeId, SimSnapshot, VesselClassId } from '@/sim/types';
import { DeckMaterials } from '@/systems/DeckMaterials';
import { RoomModels } from '@/systems/RoomModels';
import { CABIN_PALETTES, isCabinType } from '@/systems/CabinMaterials';
import { DECK_CLEAR_HEIGHT, DECK_PLATE_THICKNESS, deckElevation, deckOffsetX, ThreeAssets } from '@/systems/ThreeAssets';
import { PanelEnds, slantedPanelEnds, WallPanels } from '@/systems/WallPanels';
import { slantedWallCuts, trimWallMeshes } from '@/systems/WallClipping';
import { bowLength, HULL_WATERLINE_Y, shipOutline, underwaterHullGeometry } from '@/systems/ShipHull';
import { buildSternBridge } from '@/systems/SternBridge';
import { buildForwardBridge, hasForwardBridge } from '@/systems/ForwardBridge';
import { BOARDING_WIDTH, SHIP_RAIL_Z } from '@/systems/BoardingRamp';
import { glazingRailGaps, visibleRailSegments } from '@/systems/ShipRails';
import { ParkRoomLayout, parkPoolConnection } from '@/systems/WaterslideLayout';
import {
  doorEdgesForCell,
  planRoomProps,
  PropPlacement,
} from '@/systems/FurnitureOrientation';
import { tiamatDeckOutline } from '@/systems/TiamatStructure';
import { buildTiamatStern } from '@/systems/TiamatStern';
import { buildTiamatStacks } from '@/systems/TiamatStacks';
import { buildTiamatBridge } from '@/systems/TiamatBridge';
import { isVesselDeckCell } from '@/sim/VesselDecks';
import { TIAMAT_CROSSWAY, TIAMAT_STERN } from '@/sim/DeckLayout';

export type EdgeCell = WallSegment;
export interface HighlightCell { x: number; y: number; color: number }
export interface PlacementPreview {
  typeId: RoomTypeId;
  /** Footprint rotation for fixed templates (waterslide); ignored for proc-gen props. */
  rotation: PlacementRotation;
  cells: { x: number; y: number; rotation?: PlacementRotation }[];
  /** Full zone geometry for wall/door rules when ghosting a partial extend. */
  layoutCells?: { x: number; y: number }[];
  /** Stable seed namespace for ghost RNG (defaults to typeId). */
  seedKey?: string;
}

/** Real 3D hull, deck cutaways, room furnishings, bulkheads, and build previews. */
export class ShipRenderer {
  readonly root = new THREE.Group();
  private hull = new THREE.Group();
  private floors = new THREE.Group();
  private gangway = new THREE.Group();
  private rooms = new THREE.Group();
  private ceilings = new THREE.Group();
  private walls = new THREE.Group();
  private overlays = new THREE.Group();
  private labels = new THREE.Group();
  private preview = new THREE.Group();
  private selection = new THREE.Group();
  private materials: DeckMaterials;
  private models: RoomModels;
  private panels: WallPanels;
  private structureSignature = '';
  private floorSignature = '';
  private wallsSignature = '';
  private boundDeck: DeckManager | null = null;
  /** Bound memory while retaining the most recently visited hull cutaways. */
  private readonly hullViews = new Map<number, THREE.Group>();
  private roomSignature = '';
  private ceilingSignature = '';
  private labelSignature = '';
  private floorGeometry = new THREE.PlaneGeometry(1, 1);
  private transparentMaterials = new Map<string, THREE.MeshBasicMaterial>();
  private ghostMaterials = new Map<THREE.MeshStandardMaterial, THREE.MeshStandardMaterial>();
  private elevation = deckElevation(0);
  private forwardOffset = 0;
  private activeGlazing: EdgeCell[] = [];
  private activeRooms: RoomInstance[] = [];
  private activeDeck = 0;
  /** When true, also roof enclosed rooms on the viewed deck (default: only lower decks). */
  private showAllCeilings = false;
  private tiamat = false;
  private vesselClassId: VesselClassId = 'coastal_bucket';
  private hasDoor: (x: number, y: number, edge: 0 | 1 | 2 | 3, z: number) => boolean = () => false;
  private hasWall: (x: number, y: number, edge: 0 | 1 | 2 | 3, z: number) => boolean = () => false;

  constructor(scene: THREE.Scene, private readonly assets: ThreeAssets, private readonly exteriorOnly = false) {
    this.materials = new DeckMaterials(assets);
    this.models = new RoomModels(assets);
    this.panels = new WallPanels(assets);
    this.floorGeometry.rotateX(-Math.PI / 2);
    this.gangway.name = 'gangway-marker';
    this.root.name = 'ship-renderer';
    this.root.userData.exteriorOnly = exteriorOnly;
    this.hull.name = 'ship-hull';
    this.floors.name = 'ship-floors';
    this.rooms.name = 'ship-rooms';
    this.ceilings.name = 'ship-ceilings';
    this.walls.name = 'ship-walls';
    // Furnishings and editor overlays are hidden beneath the deck from a water reflection.
    for (const group of [this.rooms, this.ceilings, this.labels, this.overlays, this.preview, this.selection, this.gangway]) {
      group.userData.oceanCapture = false;
    }
    this.root.add(this.hull, this.floors, this.rooms, this.ceilings, this.walls, this.overlays, this.labels, this.preview, this.selection, this.gangway);
    scene.add(this.root);
  }

  /** Settings toggle: roof enclosed rooms on the viewed deck as well as lower decks. */
  setShowAllCeilings(show: boolean): void {
    if (this.showAllCeilings === show) return;
    this.showAllCeilings = show;
    this.showCeilingDecks(this.activeDeck);
  }

  getShowAllCeilings(): boolean {
    return this.showAllCeilings;
  }

  redraw(deck: DeckManager, snap: Pick<SimSnapshot, 'vesselClassId' | 'rooms' | 'phase'>): void {
    this.tiamat = snap.vesselClassId === 'tiamat';
    this.vesselClassId = snap.vesselClassId;
    this.bindDeckQueries(deck);
    this.elevation = deckElevation(deck.getActiveDeck());
    this.forwardOffset = deckOffsetX(deck.getActiveDeck(), this.vesselClassId);
    this.prepareHullView(deck);
    this.buildFloor(deck);
    this.redrawRooms(deck, snap);
    this.redrawCeilings(deck, snap);
    this.redrawWalls(deck);
    this.gangway.visible = !this.exteriorOnly && deck.getActiveDeck() === 0 && snap.phase === 'drydock';
  }

  private bindDeckQueries(deck: DeckManager): void {
    if (this.boundDeck !== deck) {
      this.boundDeck = deck;
      this.structureSignature = this.floorSignature = this.wallsSignature = this.roomSignature = this.ceilingSignature = '';
    }
    this.hasDoor = (x, y, edge, z) => deck.hasDoor(x, y, edge, z);
    this.hasWall = (x, y, edge, z) => deck.hasWall(x, y, edge, z);
  }

  private clearHullViews(): void {
    for (const group of this.hullViews.values()) { group.removeFromParent(); this.assets.clear(group); }
    this.hullViews.clear();
  }

  private prepareHullView(deck: DeckManager): void {
    const signature = `${this.vesselClassId}:${deck.getCoreWidth()}:${deck.getHeight()}:${deck.getDeckCount()}:${deck.getLayoutRevision()}`;
    if (signature !== this.structureSignature) {
      this.clearHullViews();
      this.structureSignature = signature;
      this.floorSignature = this.wallsSignature = this.roomSignature = this.ceilingSignature = this.labelSignature = '';
    }
    const level = deck.getActiveDeck();
    let view = this.hullViews.get(level);
    if (!view) {
      this.hull.removeFromParent();
      view = new THREE.Group(); view.name = 'ship-hull';
      this.hull = view; this.root.add(view);
      this.buildHull(deck);
      this.hullViews.set(level, view);
      if (this.hullViews.size > 3) {
        const oldest = this.hullViews.keys().next().value!;
        const evicted = this.hullViews.get(oldest)!;
        this.hullViews.delete(oldest); evicted.removeFromParent(); this.assets.clear(evicted);
      }
    } else {
      if (view !== this.hull) { this.hull.removeFromParent(); this.hull = view; this.root.add(view); }
      this.hullViews.delete(level); this.hullViews.set(level, view);
    }
    this.root.userData.cachedHullViews = this.hullViews.size;
  }

  private showDecks(group: THREE.Group, active: number): void {
    for (const child of group.children) child.visible = Number(child.userData.deck ?? 0) <= active;
  }

  /**
   * Default: ceilings only on decks below the cutaway (hide rake gaps).
   * Toggle: also roof enclosed rooms on the viewed deck.
   */
  private showCeilingDecks(active: number): void {
    for (const child of this.ceilings.children) {
      const z = Number(child.userData.deck ?? 0);
      child.visible = this.showAllCeilings ? z <= active : z < active;
    }
  }

  redrawRooms(deck: DeckManager, snap: Pick<SimSnapshot, 'rooms'>): void {
    this.bindDeckQueries(deck);
    this.elevation = deckElevation(deck.getActiveDeck());
    this.activeRooms = snap.rooms;
    this.activeDeck = deck.getActiveDeck();
    const rooms = snap.rooms;
    // Doors and built walls affect prop placement/orientation — rebuild when either changes.
    const doorSig = deck.exportAllDoors()
      .map((door) => `${door.z},${door.x},${door.y},${door.edge}`)
      .sort()
      .join(';');
    const wallSig = deck.exportAllWalls()
      .map((wall) => `${wall.z},${wall.x},${wall.y},${wall.edge}`)
      .sort()
      .join(';');
    const signature = `${doorSig}|${wallSig}|` + rooms.map((r) =>
      `${r.id}:${r.z}:${r.typeId}:${r.rotation ?? 0}:${r.cells.map((c) => `${c.x},${c.y}`).join('/')}`
    ).join(';');
    if (signature === this.roomSignature) { this.showDecks(this.rooms, this.activeDeck); return; }
    this.roomSignature = signature;
    this.assets.clear(this.rooms);
    this.rooms.position.y = 0;
    const deckGroups = new Map<number, THREE.Group>();
    const tiles = new Map<string, { parent: THREE.Group; type: RoomTypeId; cells: { x: number; y: number }[] }>();
    for (const room of rooms) {
      let parent = deckGroups.get(room.z);
      if (!parent) {
        parent = new THREE.Group();
        parent.name = `deck-rooms-${room.z}`;
        parent.userData.deck = room.z;
        parent.position.set(deckOffsetX(room.z, this.vesselClassId), deckElevation(room.z), 0);
        this.rooms.add(parent);
        deckGroups.set(room.z, parent);
      }
      const key = `${room.z}:${room.typeId}`;
      let floor = tiles.get(key);
      if (!floor) tiles.set(key, floor = { parent, type: room.typeId, cells: [] });
      floor.cells.push(...room.cells);
      const cells = new Set(room.cells.map((cell) => `${cell.x},${cell.y}`));
      if (room.typeId === 'waterslide') this.models.buildWaterslide(parent, room.cells, room.rotation ?? 0, Boolean(parkPoolConnection(room, rooms)));
      if (room.typeId === 'flowrider') this.models.buildFlowRider(parent, room.cells, room.rotation ?? 0);
      const cabinType = isCabinType(room.typeId) ? room.typeId : null;
      room.cells.forEach((cell) => {
        if (room.typeId === 'swimming_pool') return;
        for (const [dx, dy, edge] of [[0, -1, 0], [1, 0, 1], [0, 1, 2], [-1, 0, 3]]) {
          if (!cells.has(`${cell.x + dx},${cell.y + dy}`)) {
            const x = cell.x + dx * 0.48;
            const z = cell.y + dy * 0.48;
            const horizontal = edge === 0 || edge === 2;
            const trim = cabinType ? CABIN_PALETTES[cabinType].trim
              : room.typeId === 'waterslide' ? 0x6aada8 : ROOM_CATALOG[room.typeId].accentColor;
            const thickness = cabinType ? 0.022 : 0.035;
            this.assets.box(parent!, x, 0.035, z, horizontal ? 0.99 : thickness, cabinType ? 0.03 : 0.055,
              horizontal ? thickness : 0.99, trim, cabinType ? 0.3 : 0);
          }
        }
      });
      if (room.typeId !== 'swimming_pool' && room.typeId !== 'waterslide' && room.typeId !== 'flowrider') {
        this.stampRoomProps(parent!, room.typeId, room.cells, room.z, room.typeId);
      }
    }
    for (const [z, parent] of deckGroups) {
      const poolCells = tiles.get(`${z}:swimming_pool`)?.cells;
      if (!poolCells) continue;
      const connections = rooms.filter(r => r.typeId === 'waterslide' && r.z === z)
        .flatMap(r => { const connection = parkPoolConnection(r, rooms); return connection ? [connection] : []; });
      this.models.buildPool(parent, poolCells, connections);
    }
    for (const parent of deckGroups.values()) this.assets.batch(parent);
    for (const { parent, type, cells } of tiles.values()) if (type !== 'swimming_pool') this.addTiles(parent, cells, this.materials.room(type), 0.018);
    this.showDecks(this.rooms, this.activeDeck);
  }

  /**
   * Simple plaster plates over enclosed rooms (and open-border clusters that seal together).
   * Open-air zones stay uncapped. Deck rake leaves half-cell cutouts on lower decks; ceilings fill those gaps.
   */
  redrawCeilings(deck: DeckManager, snap: Pick<SimSnapshot, 'rooms'>): void {
    this.activeDeck = deck.getActiveDeck();
    if (this.exteriorOnly) {
      this.assets.clear(this.ceilings);
      this.ceilingSignature = '';
      return;
    }
    const rooms = snap.rooms;
    const doorSig = deck.exportAllDoors()
      .map((door) => `${door.z},${door.x},${door.y},${door.edge}`)
      .sort()
      .join(';');
    const wallSig = deck.exportAllWalls()
      .map((wall) => `${wall.z},${wall.x},${wall.y},${wall.edge}`)
      .sort()
      .join(';');
    const signature = `${doorSig}|${wallSig}|` + rooms.map((r) =>
      `${r.id}:${r.z}:${r.cells.map((c) => `${c.x},${c.y}`).join('/')}`
    ).join(';');
    if (signature === this.ceilingSignature) {
      this.showCeilingDecks(this.activeDeck);
      return;
    }
    this.ceilingSignature = signature;
    this.assets.clear(this.ceilings);
    const deckGroups = new Map<number, THREE.Group>();
    const ceilingY = DECK_CLEAR_HEIGHT - 0.02;
    const cappedIds = deck.enclosedCeilingRoomIds(rooms);
    for (const room of rooms) {
      if (!cappedIds.has(room.id)) continue;
      let parent = deckGroups.get(room.z);
      if (!parent) {
        parent = new THREE.Group();
        parent.name = `deck-ceilings-${room.z}`;
        parent.userData.deck = room.z;
        parent.position.set(deckOffsetX(room.z, this.vesselClassId), deckElevation(room.z), 0);
        this.ceilings.add(parent);
        deckGroups.set(room.z, parent);
      }
      this.addTiles(parent, room.cells, this.materials.ceiling, ceilingY);
    }
    this.showCeilingDecks(this.activeDeck);
  }

  /**
   * Stamp planned props for a room (wall-span packs, cabin modules, legacy density).
   * Optional `onlyCells` limits ghosts to the painted subset of an extend preview.
   */
  private stampRoomProps(
    parent: THREE.Group,
    typeId: RoomTypeId,
    roomCells: readonly { x: number; y: number }[],
    z: number,
    seedKey: string,
    onlyCells?: Set<string>
  ): void {
    const cabinType = isCabinType(typeId) ? typeId : null;
    const plan: PropPlacement[] = planRoomProps(
      typeId,
      roomCells,
      (cell) => doorEdgesForCell(cell.x, cell.y, z, this.hasDoor),
      seedKey,
      (cell, edge) => this.hasWall(cell.x, cell.y, edge, z)
    );
    for (const slot of plan) {
      if (onlyCells && !onlyCells.has(`${slot.cell.x},${slot.cell.y}`)) continue;
      if (cabinType && slot.moduleIndex && slot.moduleIndex > 0) {
        this.models.buildCabinAnnex(cabinType, parent, slot.cell.x, slot.cell.y, slot.rotation, slot.moduleIndex);
      } else {
        this.models.build(typeId, parent, slot.cell.x, slot.cell.y, slot.rotation, slot.variant);
      }
    }
  }

  private addTiles(parent: THREE.Group, cells: { x: number; y: number }[], material: THREE.Material, y: number): void {
    const mesh = new THREE.InstancedMesh(this.floorGeometry, material, cells.length);
    const matrix = new THREE.Matrix4();
    cells.forEach((cell, index) => {
      matrix.makeTranslation(cell.x, y, cell.y);
      mesh.setMatrixAt(index, matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
  }

  private buildFloor(deck: DeckManager): void {
    if (this.floorSignature !== this.structureSignature) {
      this.assets.clear(this.floors); this.assets.clear(this.gangway);
      this.floorSignature = this.structureSignature;
    }
    this.floors.position.y = 0;
    this.gangway.position.x = this.forwardOffset;
    this.gangway.position.y = this.elevation;
    for (let z = 0; z <= deck.getActiveDeck(); z++) if (!this.floors.getObjectByName(`deck-floor-${z}`)) this.buildDeckFloor(deck, z);
    this.showDecks(this.floors, deck.getActiveDeck());
  }

  private buildDeckFloor(deck: DeckManager, z: number): void {
    const floor = new THREE.Group();
    floor.name = `deck-floor-${z}`;
    floor.userData.deck = z;
    floor.position.set(deckOffsetX(z, this.vesselClassId), deckElevation(z), 0);
    this.floors.add(floor);
    const width = deck.getWidth(z), height = deck.getHeight();
    const deckCount = deck.getDeckCount();
    const downCutaways = new Set<string>();
    for (const stair of deck.getStairsOnDeck(z)) {
      if (this.stairHasDownAccess(stair.graphic, z)) downCutaways.add(`${stair.x},${stair.y}`);
    }
    const cells: { x: number; y: number }[] = [];
    for (let x = 0; x < width; x++) for (let y = 0; y < height; y++) {
      if (!deck.isBuildableCell(x, y, z)) continue;
      if (downCutaways.has(`${x},${y}`)) continue;
      cells.push({ x, y });
    }
    this.addTiles(floor, cells, this.materials.teak, 0);
    if (this.exteriorOnly) return;
    // Thin grid seams keep construction readable without dominating the deck artwork.
    const vertices: number[] = [];
    if (this.tiamat) {
      for (const { x, y } of cells) {
        vertices.push(x - 0.5, 0.008, y - 0.5, x + 0.5, 0.008, y - 0.5,
          x - 0.5, 0.008, y - 0.5, x - 0.5, 0.008, y + 0.5);
        if (!deck.isBuildableCell(x + 1, y, z) || downCutaways.has(`${x + 1},${y}`)) {
          vertices.push(x + 0.5, 0.008, y - 0.5, x + 0.5, 0.008, y + 0.5);
        }
        if (!deck.isBuildableCell(x, y + 1, z) || downCutaways.has(`${x},${y + 1}`)) {
          vertices.push(x - 0.5, 0.008, y + 0.5, x + 0.5, 0.008, y + 0.5);
        }
      }
    } else if (downCutaways.size === 0) {
      for (let x = 0; x <= width; x++) vertices.push(x - 0.5, 0.008, -0.5, x - 0.5, 0.008, height - 0.5);
      for (let y = 0; y <= height; y++) vertices.push(-0.5, 0.008, y - 0.5, width - 0.5, 0.008, y - 0.5);
    } else {
      // Keep seams off stair shafts so lines do not float across open cutaways.
      for (const { x, y } of cells) {
        vertices.push(x - 0.5, 0.008, y - 0.5, x + 0.5, 0.008, y - 0.5,
          x - 0.5, 0.008, y - 0.5, x - 0.5, 0.008, y + 0.5);
        if (!deck.isBuildableCell(x + 1, y, z) || downCutaways.has(`${x + 1},${y}`)) {
          vertices.push(x + 0.5, 0.008, y - 0.5, x + 0.5, 0.008, y + 0.5);
        }
        if (!deck.isBuildableCell(x, y + 1, z) || downCutaways.has(`${x},${y + 1}`)) {
          vertices.push(x - 0.5, 0.008, y + 0.5, x + 0.5, 0.008, y + 0.5);
        }
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    const lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: 0x8e7658, transparent: true, opacity: 0.27 }));
    lines.userData.ownedGeometry = lines.userData.ownedMaterial = true;
    floor.add(lines);
    const gangway = deck.getGangwayCell(z);
    // #24: orange drydock-only gangway marker on D0 (separate group, toggled by phase).
    if (z === 0) {
      this.cell(this.gangway, gangway.x, gangway.y, 0xff8c24, 0.65, 0.08).renderOrder = 6;
      const label = this.assets.label('GANGWAY', '#ffad5c', 1.15);
      label.position.set(gangway.x, 0.4, gangway.y);
      this.gangway.add(label);
      this.cell(floor, gangway.x, gangway.y, 0xd3ac58, 0.28, 0.023);
    }
    // Player stairs: cut away floor for down access; seat ascending treads in the cell.
    for (const stair of deck.getStairsOnDeck(z)) {
      const hasDown = this.stairHasDownAccess(stair.graphic, z);
      const drawUp = this.stairShowsAscending(stair.graphic, z, deckCount);
      if (hasDown) this.drawStairCutaway(floor, stair.x, stair.y);
      else this.cell(floor, stair.x, stair.y, 0xd3ac58, 0.28, 0.023);
      if (drawUp) this.drawStairMesh(floor, stair.x, stair.y, stair.graphic);
    }
  }

  /** Down access opens a shaft on this deck — do not imply a climb with floating treads. */
  private stairHasDownAccess(graphic: 'column' | 'up_down' | 'up' | 'down', z: number): boolean {
    if (z <= 0) return false;
    return graphic === 'down' || graphic === 'up_down' || graphic === 'column';
  }

  private stairShowsAscending(
    graphic: 'column' | 'up_down' | 'up' | 'down',
    z: number,
    deckCount: number
  ): boolean {
    if (graphic === 'down') return false;
    if (graphic === 'up' || graphic === 'up_down') return true;
    // Column: climb visual on every deck that still has a level above.
    return z < deckCount - 1;
  }

  /**
   * Mark a down-stair shaft: floor tile already omitted. Rim + short rails only —
   * never a solid black fill (that read as a void sticker on the deck).
   */
  private drawStairCutaway(parent: THREE.Group, x: number, y: number): void {
    // Thin landing lip around the open cell so the hole seats in surrounding teak.
    this.assets.box(parent, x, 0.012, y - 0.46, 0.92, 0.025, 0.06, 0xb89a6a, 0.15);
    this.assets.box(parent, x, 0.012, y + 0.46, 0.92, 0.025, 0.06, 0xb89a6a, 0.15);
    this.assets.box(parent, x - 0.46, 0.012, y, 0.06, 0.025, 0.86, 0xb89a6a, 0.15);
    this.assets.box(parent, x + 0.46, 0.012, y, 0.06, 0.025, 0.86, 0xb89a6a, 0.15);
    // Short rail stubs on the long sides so the opening reads as intentional.
    for (const dx of [-0.4, 0.4]) {
      this.assets.box(parent, x + dx, 0.18, y - 0.28, 0.035, 0.32, 0.035, 0xcfc8b4, 0.25);
      this.assets.box(parent, x + dx, 0.18, y + 0.28, 0.035, 0.32, 0.035, 0xcfc8b4, 0.25);
      this.assets.box(parent, x + dx, 0.34, y, 0.03, 0.035, 0.62, 0xd8d2c0, 0.2);
    }
  }

  /**
   * Ascending flight with landings. A straight run that keeps entry/exit landings
   * inside one cell is steeper than DECK_CLEAR_HEIGHT allows, so we shape a 180°
   * switchback (mid landing between decks) instead of filling the whole tile.
   */
  private drawStairMesh(parent: THREE.Group, x: number, y: number, _graphic: 'column' | 'up_down' | 'up' | 'down'): void {
    void _graphic;
    const landingDepth = 0.2;
    const usableRun = 1 - 2 * landingDepth;
    // Climb toward the next deck plate; leave a hair under the soffit.
    const climb = DECK_CLEAR_HEIGHT - 0.06;
    const maxStraightSlope = 0.78;
    if (climb / usableRun > maxStraightSlope) {
      this.drawSwitchbackStairs(parent, x, y, climb);
      return;
    }
    this.drawStraightStairs(parent, x, y, climb, usableRun, landingDepth);
  }

  /** Straight flight with bottom (viewed deck) and top (deck-above) landings. */
  private drawStraightStairs(
    parent: THREE.Group,
    x: number,
    y: number,
    climb: number,
    usableRun: number,
    landingDepth: number
  ): void {
    const steps = 7;
    const treadW = 0.58;
    const rise = climb / steps;
    const run = usableRun / steps;
    const baseZ = y - 0.5 + landingDepth;
    this.assets.box(parent, x, 0.02, y - 0.5 + landingDepth * 0.5, 0.84, 0.04, landingDepth - 0.02, 0xcfc6ae, 0.15);
    this.assets.box(parent, x - 0.26, climb * 0.5, y, 0.05, climb + 0.04, usableRun + 0.06, 0x8a7a5c, 0.2);
    this.assets.box(parent, x + 0.26, climb * 0.5, y, 0.05, climb + 0.04, usableRun + 0.06, 0x8a7a5c, 0.2);
    for (let i = 0; i < steps; i++) {
      const stepY = i * rise + rise * 0.45;
      const stepZ = baseZ + i * run + run * 0.45;
      this.assets.box(parent, x, stepY, stepZ, treadW, 0.04, run * 0.8, 0xd4cbb3, 0.12);
      this.assets.box(parent, x, stepY + 0.018, stepZ + run * 0.25, treadW * 0.9, 0.012, 0.025, 0xb7aa8e, 0.18);
    }
    this.assets.box(parent, x, climb + 0.02, y + 0.5 - landingDepth * 0.5, 0.7, 0.04, landingDepth - 0.02, 0xcfc6ae, 0.15);
  }

  /**
   * 180° switchback: bottom landing on this deck, mid landing between decks,
   * top landing for the deck above. Flights are half-cell wide so landings stay readable.
   */
  private drawSwitchbackStairs(parent: THREE.Group, x: number, y: number, climb: number): void {
    const midH = climb * 0.5;
    const steps = 5;
    const treadW = 0.34;
    const flightRun = 0.52;
    // Bottom landing — walk-on space on the viewed deck.
    this.assets.box(parent, x, 0.02, y - 0.38, 0.84, 0.04, 0.2, 0xcfc6ae, 0.15);
    // Lower flight (port / −X), climbing toward +Z.
    this.drawStairFlight(parent, x - 0.22, y - 0.28, flightRun, 0.04, midH, steps, 1, treadW);
    // Mid landing — turnaround between decks.
    this.assets.box(parent, x, midH + 0.02, y + 0.38, 0.84, 0.04, 0.2, 0xcfc6ae, 0.15);
    // Upper flight (starboard / +X), climbing back toward −Z.
    this.drawStairFlight(parent, x + 0.22, y + 0.28, flightRun, midH + 0.04, climb, steps, -1, treadW);
    // Top landing — arrival space for the deck above.
    this.assets.box(parent, x + 0.22, climb + 0.02, y - 0.34, treadW + 0.08, 0.04, 0.22, 0xcfc6ae, 0.15);
  }

  /** One run of seated treads + a stringer. `dir` is +1/−1 along world Z. */
  private drawStairFlight(
    parent: THREE.Group,
    x: number,
    zStart: number,
    runLen: number,
    y0: number,
    y1: number,
    steps: number,
    dir: 1 | -1,
    treadW: number
  ): void {
    const rise = (y1 - y0) / steps;
    const run = runLen / steps;
    const midY = (y0 + y1) * 0.5;
    const midZ = zStart + dir * (runLen * 0.5);
    this.assets.box(parent, x, midY, midZ, 0.05, Math.abs(y1 - y0) + 0.05, runLen + 0.05, 0x8a7a5c, 0.2);
    for (let i = 0; i < steps; i++) {
      const stepY = y0 + i * rise + rise * 0.45;
      const stepZ = zStart + dir * (i * run + run * 0.45);
      this.assets.box(parent, x, stepY, stepZ, treadW, 0.04, run * 0.78, 0xd4cbb3, 0.12);
      this.assets.box(parent, x, stepY + 0.018, stepZ + dir * run * 0.22, treadW * 0.9, 0.012, 0.025, 0xb7aa8e, 0.18);
    }
  }

  /** Punch rectangular holes in a deck-plate outline so stair shafts open through the structure. */
  private punchStairCutawayHoles(shape: THREE.Shape, cells: { x: number; y: number }[]): void {
    const half = 0.47;
    for (const { x, y } of cells) {
      const hole = new THREE.Path();
      // Shape Y is −world Z (same convention as shipOutline / tiamatDeckOutline).
      hole.moveTo(x - half, -(y - half));
      hole.lineTo(x - half, -(y + half));
      hole.lineTo(x + half, -(y + half));
      hole.lineTo(x + half, -(y - half));
      hole.closePath();
      shape.holes.push(hole);
    }
  }

  private shell(shape: THREE.Shape, base: number, height: number, color: number, bevel = true, offsetX = 0): void {
    const geometry = new THREE.ExtrudeGeometry(shape, {
      depth: height,
      bevelEnabled: bevel && shape.holes.length === 0,
      bevelSegments: 2,
      steps: 1,
      bevelSize: 0.045,
      bevelThickness: 0.035,
      curveSegments: 12,
    });
    geometry.rotateX(-Math.PI / 2);
    geometry.translate(offsetX, base, 0);
    const mesh = new THREE.Mesh(geometry, this.assets.material(color, 0.08, 0.48));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.ownedGeometry = true;
    this.hull.add(mesh);
  }

  private buildHull(deckManager: DeckManager): void {
    const width = this.tiamat ? deckManager.getCoreWidth() : deckManager.getWidth(0), height = deckManager.getHeight();
    const baseOffset = deckOffsetX(0, this.vesselClassId);
    const activeDeck = deckManager.getActiveDeck();
    const a = this.assets;
    a.clear(this.hull);
    const outline = (z: number) => this.tiamat ? tiamatDeckOutline(width, height, z) : shipOutline(deckManager.getWidth(z), height, z);
    const shape = outline(0);
    const underwater = new THREE.Mesh(underwaterHullGeometry(width, height, shape, baseOffset), a.material(0xa54332, 0.08, 0.65));
    underwater.name = 'red-underwater-hull';
    underwater.castShadow = underwater.receiveShadow = true;
    underwater.userData.ownedGeometry = true;
    this.hull.add(underwater);
    // The navy boot top meets the red antifouling paint at the actual water surface.
    this.shell(shape, HULL_WATERLINE_Y + 0.035, 0.2 - (HULL_WATERLINE_Y + 0.035), 0x193b50, true, baseOffset);
    this.shell(shape, 0.19, 0.055, this.tiamat ? 0xf0f4f5 : 0xc5a264, true, baseOffset);
    this.shell(shape, 0.26, 0.55, this.tiamat ? 0x3588bc : 0xe4e4d5, true, baseOffset);
    this.shell(shape, 0.79, 0.06, this.tiamat ? 0xf0f4f5 : 0xc4ae87, true, baseOffset);
    // Identical scale on every level: lower each plate onto the existing wall height.
    for (let z = 1; z <= activeDeck; z++) {
      const plate = outline(z);
      const cutaways = deckManager.getStairsOnDeck(z)
        .filter((s) => this.stairHasDownAccess(s.graphic, z))
        .map((s) => ({ x: s.x, y: s.y }));
      this.punchStairCutawayHoles(plate, cutaways);
      // Leave room for the teak finish, avoiding coplanar plate/floor flicker.
      this.shell(plate, deckElevation(z) - DECK_PLATE_THICKNESS,
        DECK_PLATE_THICKNESS - 0.01, this.tiamat ? 0xf0f4f5 : 0xd6c39d, false, deckOffsetX(z, this.vesselClassId));
    }
    if (this.tiamat) {
      for (let z = 0; z <= activeDeck; z++) {
        const plate = outline(z);
        if (z > 0) {
          const cutaways = deckManager.getStairsOnDeck(z)
            .filter((s) => this.stairHasDownAccess(s.graphic, z))
            .map((s) => ({ x: s.x, y: s.y }));
          this.punchStairCutawayHoles(plate, cutaways);
        }
        this.shell(plate, deckElevation(z) - 0.009, 0.005, 0xffffff, false, deckOffsetX(z, this.vesselClassId));
      }
    }
    // Keep the exposed foredeck enclosed even when an upper cutaway is selected.
    this.outlineRails(shape, deckElevation(0), deckManager.getGangwayCell().x, deckManager.getWallSegments(0), baseOffset);
    for (let z = 1; z <= activeDeck; z++) {
      this.outlineRails(outline(z), deckElevation(z), null, deckManager.getWallSegments(z), deckOffsetX(z, this.vesselClassId), height);
    }
    // The wheelhouse belongs to the top deck; lower cutaways have no bridge geometry.
    const center = (height - 1) / 2;
    if (activeDeck === deckManager.getDeckCount() - 1) {
      if (this.tiamat) {
        buildTiamatBridge(this.hull, a, deckManager.getWidth(activeDeck), height, deckManager.getDeckCount());
      } else if (hasForwardBridge(this.vesselClassId)) {
        buildForwardBridge(this.hull, a, deckManager.getWidth(activeDeck), height, deckManager.getDeckCount());
      } else {
        buildSternBridge(this.hull, a, height, deckManager.getDeckCount());
      }
    }
    // Bow bollards, a brass capstan, and a recessed blue foredeck accent.
    const foredeckLength = bowLength(height);
    a.cylinder(this.hull, width + foredeckLength * 0.34, deckElevation(0) + 0.09, center, 0.3, 0.18, 0x9c8150, 0.55);
    for (const dz of [-0.5, 0.5]) {
      a.cylinder(this.hull, width + foredeckLength * 0.17, deckElevation(0) + 0.1, center + dz, 0.1, 0.2, 0x334f5a, 0.4);
      a.box(this.hull, width + foredeckLength * 0.17, deckElevation(0) + 0.22, center + dz, 0.21, 0.045, 0.08, 0x334f5a, 0.4);
    }
    // Hull fenders and portholes sit beneath the playable floor.
    for (let x = 0; x < width; x += 2) for (const z of [-0.79, height - 0.21]) {
      const porthole = a.cylinder(this.hull, x, 0.53, z, 0.24, 0.055, 0xbba16d, 0.6);
      porthole.rotation.x = Math.PI / 2;
      const glass = a.cylinder(this.hull, x, 0.53, z + (z < 0 ? -0.035 : 0.035), 0.16, 0.02, 0x2b5c70, 0.3);
      glass.rotation.x = Math.PI / 2;
    }
    if (this.tiamat) buildTiamatStern(this.hull, a, height, activeDeck, width, this.materials.teak);
    if (this.tiamat && activeDeck === deckManager.getDeckCount() - 1) {
      buildTiamatStacks(this.hull, a, height, deckManager.getDeckCount());
    }
    a.batch(this.hull);
    const name = a.label(this.tiamat ? 'TIAMAT' : 'MEGA CRUISE', '#fff3ce', this.tiamat ? 3.2 : 2.1, true);
    name.position.set(width * 0.44, 0.34, height - 0.05);
    this.hull.add(name);
  }

  private outlineRails(shape: THREE.Shape, elevation: number, gateX: number | null, walls: WallSegment[], offsetX = 0, height = 0): void {
    const posts = new Set<string>();
    const runs: THREE.CurvePath<THREE.Vector2>[] = [];
    let previousEnd: THREE.Vector2 | undefined;
    const gaps = glazingRailGaps(walls);
    if (this.tiamat && Math.abs(elevation - deckElevation(TIAMAT_CROSSWAY.deck)) < 0.001) {
      // Both landings meet the existing wing floors without railings across their entrances.
      for (const z of [TIAMAT_STERN.wingWidth - 0.5, height - TIAMAT_STERN.wingWidth - 0.5]) {
        gaps.push({ minX: TIAMAT_CROSSWAY.minX - offsetX, maxX: TIAMAT_CROSSWAY.maxX - offsetX,
          minZ: z - 0.015, maxZ: z + 0.015 });
      }
    }
    if (gateX !== null) gaps.push({ minX: gateX - BOARDING_WIDTH / 2, maxX: gateX + BOARDING_WIDTH / 2,
      minZ: SHIP_RAIL_Z - 0.01, maxZ: SHIP_RAIL_Z + 0.01 });
    const path = shape.getPoints(32);
    for (let i = 0; i < path.length - 1; i++) {
      const p = path[i], q = path[i + 1];
      for (const [from, to] of visibleRailSegments(new THREE.Vector2(p.x, -p.y), new THREE.Vector2(q.x, -q.y), gaps)) {
        if (from.distanceToSquared(to) < 1e-12) continue;
        if (!previousEnd || previousEnd.distanceToSquared(from) > 1e-12) runs.push(new THREE.CurvePath<THREE.Vector2>());
        runs[runs.length - 1].add(new THREE.LineCurve(from, to));
        this.rail(from.x + offsetX, from.y, to.x + offsetX, to.y, elevation);
        previousEnd = to;
      }
    }
    // Space uprights along continuous runs, retaining end posts at every gate/glazing cut.
    for (const run of runs) {
      for (const point of run.getSpacedPoints(Math.max(1, Math.ceil(run.getLength() / 0.7)))) {
        const x = point.x + offsetX, z = point.y;
        const key = `${Math.round(x * 1e6)},${Math.round(z * 1e6)}`;
        if (posts.has(key)) continue;
        posts.add(key);
        this.assets.box(this.hull, x, elevation + 0.19, z, 0.027, 0.38, 0.027, 0xe2e4d7, 0.35);
      }
    }
  }

  private rail(x: number, z: number, nx: number, nz: number, elevation: number): void {
    const length = Math.hypot(nx - x, nz - z);
    const yaw = -Math.atan2(nz - z, nx - x);
    for (const h of [0.19, 0.38]) {
      const rail = this.assets.box(this.hull, (x + nx) / 2, elevation + h, (z + nz) / 2, length + 0.025, 0.026, 0.026, h > 0.3 ? 0xd0b682 : 0xe2e4d7, 0.35);
      rail.rotation.y = yaw;
    }
  }

  redrawWalls(deck: DeckManager): void {
    this.bindDeckQueries(deck);
    this.prepareHullView(deck);
    this.activeGlazing = deck.getWallSegments().filter((segment) => isSlantedWall(segment.style));
    if (this.wallsSignature !== this.structureSignature) {
      this.assets.clear(this.walls); this.wallsSignature = this.structureSignature;
    }
    this.walls.position.y = 0;
    for (let z = 0; z <= deck.getActiveDeck(); z++) {
      if (this.walls.getObjectByName(`deck-walls-${z}`)) continue;
      const level = new THREE.Group();
      level.name = `deck-walls-${z}`;
      level.userData.deck = z;
      level.position.set(deckOffsetX(z, this.vesselClassId), deckElevation(z), 0);
      this.walls.add(level);
      // Retain the authored wall/window shell, including facades inset from the grid edge.
      const segments = deck.getWallSegments(z);
      this.wallRun(level, segments);
      for (const segment of deck.getDoorSegments(z)) this.wall(level, segment, true, false, undefined, undefined, segments);
      this.assets.batch(level);
    }
    this.showDecks(this.walls, deck.getActiveDeck());
  }

  private wallRun(parent: THREE.Group, segments: EdgeCell[], door = false, ghost = false, color = 0x70d5c5): void {
    const keys = new Set(segments.filter((s) => isSlantedWall(s.style)).map((s) => `${s.x},${s.y},${s.edge}`));
    const glazing = ghost ? [...this.activeGlazing, ...segments] : segments;
    for (const segment of segments) this.wall(parent, segment, door, ghost, color, slantedPanelEnds(segment, keys), glazing);
  }

  private wall(parent: THREE.Group, segment: EdgeCell, door: boolean, ghost = false, ghostColor = 0x70d5c5, ends?: PanelEnds, glazing: EdgeCell[] = []): void {
    const x = segment.x + (segment.edge === 1 ? 0.5 : segment.edge === 3 ? -0.5 : 0);
    const z = segment.y + (segment.edge === 2 ? 0.5 : segment.edge === 0 ? -0.5 : 0);
    const group = new THREE.Group();
    group.position.set(x, 0, z);
    group.rotation.y = [Math.PI, Math.PI / 2, 0, -Math.PI / 2][segment.edge];
    parent.add(group);
    const a = this.assets;
    if (door) {
      for (const dx of [-0.4, 0.4]) a.box(group, dx, 0.38, 0, 0.19, 0.76, 0.09, 0xe7e3cf);
      a.box(group, 0, 0.77, 0, 1.02, 0.12, 0.11, 0xd3b87b);
      a.box(group, 0, 0.02, 0, 0.58, 0.035, 0.12, 0x66a699);
    } else this.panels.build(group, segment.style ?? 'solid', ends);
    trimWallMeshes(group, slantedWallCuts(segment, glazing));
    if (ghost) group.traverse((object) => {
      if (object instanceof THREE.Mesh) object.material = this.transparent(ghostColor, 0.52);
    });
  }

  updateLabels(deck: DeckManager, snap: SimSnapshot, focusIds: Set<string>): void {
    const z = deck.getActiveDeck();
    this.labels.position.x = deckOffsetX(z, this.vesselClassId);
    this.gangway.visible = z === 0 && snap.phase === 'drydock';
    const rooms = snap.rooms.filter((room) => room.z === z);
    const disconnected = new Set(snap.hallwayReport.disconnectedRoomIds);
    const stairsSig = deck
      .getStairsOnDeck(z)
      .map((s) => `${s.x},${s.y},${s.graphic}`)
      .sort()
      .join(';');
    const signature = `${z}|${stairsSig}|${[...focusIds].join(',')}|` + rooms.map((r) => `${r.id}:${r.code}:${r.typeId}:${r.cells.length}:${r.broken}:${Math.floor(r.cleanliness / 5)}:${disconnected.has(r.id)}:${snap.roomStaffing[r.id]?.status}:${snap.roomStaffing[r.id]?.multiplier}:${snap.roomStaffing[r.id]?.requiredStaffCount}:${snap.roomStaffing[r.id]?.coveringStaffCount}`).join(';') + snap.staff.map((s) => `${s.id}:${s.assignedRoomId}:${s.assignedRoomIds?.join(',')}`).join(';');
    if (signature === this.labelSignature) return;
    this.labelSignature = signature;
    this.assets.clear(this.labels);
    for (const room of rooms) {
      const focused = focusIds.has(room.id);
      const staffing = snap.roomStaffing[room.id];
      let detail = '';
      if (focused) {
        const member = snap.staff.find((s) => s.assignedRoomId === room.id || s.assignedRoomIds?.includes(room.id));
        const bunks = staffBunksForRoom(room.typeId, room.cells.length);
        detail = disconnected.has(room.id) ? ' / NO HALL' : room.broken ? ' / BLOCKED' :
          staffing?.status === 'closed' ? ' / NO CREW' : member ? ` / ${member.name.split(' ')[0]}` :
          bunks ? ` / +${bunks} bunks` : staffing?.status === 'understaffed' ? ` / ${Math.round(staffing.multiplier * 100)}% crew` : ` / ${ROOM_CATALOG[room.typeId].shortLabel}`;
      }
      const warning = disconnected.has(room.id) || room.broken || staffing?.status === 'closed';
      const required = staffing?.requiredStaffCount ?? 0;
      const covering = Math.min(required, Math.round((staffing?.coveringStaffCount ?? 0) * 10) / 10);
      const needsCrew = required > 0 && staffing?.status !== 'staffed' && staffing?.status !== 'boosted';
      const staffTag = required > 0 ? ` ${needsCrew ? '! ' : ''}${covering}/${required}` : '';
      const label = this.assets.label(`${room.code}${staffTag}${detail}`, warning ? '#ffb3a0' : needsCrew ? '#ffd08a' : '#fff5dc', focused ? 2.2 : staffTag ? 1.35 : 0.85);
      const center = room.cells.reduce((p, c) => ({ x: p.x + c.x, y: p.y + c.y }), { x: 0, y: 0 });
      label.position.set(center.x / room.cells.length, this.elevation + (focused ? 1.15 : 0.98), center.y / room.cells.length);
      this.labels.add(label);
      if (room.cleanliness < 85 || warning) for (const cell of room.cells) {
        this.cell(this.labels, cell.x, cell.y, warning ? 0xe56c57 : 0xd9b45b, 0.16, this.elevation + 0.032);
      }
    }
    // Player stair labels only — gangway-aligned decks no longer fake a STAIRS shaft.
    for (const stair of deck.getStairsOnDeck(z)) {
      const text =
        stair.graphic === 'up'
          ? 'UP'
          : stair.graphic === 'down'
            ? 'DOWN'
            : stair.graphic === 'up_down'
              ? 'UP/DN'
              : 'STAIRS';
      const label = this.assets.label(text, '#ffe3a0', 0.85);
      label.position.set(stair.x, this.elevation + 0.4, stair.y);
      this.labels.add(label);
    }
  }

  overlay(mode: OverlayMode, data: DeckOverlayData, rooms: RoomInstance[], snap: SimSnapshot, reachable: Set<string>): void {
    this.assets.clear(this.overlays);
    this.overlays.position.x = this.forwardOffset;
    if (mode === 'normal') return;
    const roomAt = new Map<string, RoomInstance>();
    rooms.forEach((r) => r.cells.forEach((c) => roomAt.set(`${c.x},${c.y}`, r)));
    for (let y = 0; y < data.height; y++) for (let x = 0; x < data.width; x++) {
      if (this.tiamat && !isVesselDeckCell('tiamat', data.width, data.height, this.activeDeck + 1, x, y, this.activeDeck)) continue;
      let color: number;
      let alpha: number;
      if (mode === 'flow') {
        const zone = roomAt.get(`${x},${y}`);
        const room = zone?.typeId === 'hallway' ? undefined : zone;
        color = room ? snap.hallwayReport.disconnectedRoomIds.includes(room.id) || snap.roomStaffing[room.id]?.status === 'closed' ? 0xff5252 : snap.roomStaffing[room.id]?.status === 'understaffed' ? 0xffb74d : 0x22c55e : reachable.has(`${x},${y}`) ? 0x38bdf8 : 0x475569;
        alpha = 0.5;
      } else {
        const values = mode === 'view' ? data.oceanView : mode === 'noise' ? data.noise : data.hygiene;
        ({ color, alpha } = getOverlayTileStyle(mode, values[y * data.width + x]));
      }
      this.cell(this.overlays, x, y, color, alpha, this.elevation + 0.045);
    }
  }

  /**
   * Build / wall / door / demolish / paste preview.
   * 4th arg is either demolish (boolean) from Clear tool, or placement furniture ghosts from #17 rotation.
   */
  highlight(
    cells: HighlightCell[],
    walls: EdgeCell[] = [],
    door = false,
    demolishOrPlacements: boolean | PlacementPreview[] = false,
    doors: EdgeCell[] = []
  ): void {
    this.assets.clear(this.preview);
    this.preview.position.set(this.forwardOffset, this.elevation, 0);
    for (const cell of cells) this.cell(this.preview, cell.x, cell.y, cell.color, 0.4, 0.065);
    const demolish = demolishOrPlacements === true;
    const placements = Array.isArray(demolishOrPlacements) ? demolishOrPlacements : [];
    const ghostColor = demolish ? 0xf27765 : 0x70d5c5;
    this.wallRun(this.preview, walls, door, true, ghostColor);
    for (const segment of doors) this.wall(this.preview, segment, true, true, ghostColor, undefined, this.activeGlazing);
    if (placements.length) {
      const furniture = new THREE.Group();
      const layouts: ParkRoomLayout[] = [...this.activeRooms,
        ...placements.map(p => ({ ...p, z: this.activeDeck }))];
      const connections = layouts.filter(r => r.typeId === 'waterslide' && r.z === this.activeDeck)
        .flatMap(r => { const connection = parkPoolConnection(r, layouts); return connection ? [connection] : []; });
      for (const placement of placements) {
        const type = placement.typeId;
        const layoutCells = placement.layoutCells ?? placement.cells;
        const seedBase = placement.seedKey ?? `ghost:${type}`;
        if (type === 'waterslide') this.models.buildWaterslide(furniture, placement.cells, placement.rotation,
          Boolean(parkPoolConnection({ ...placement, z: this.activeDeck }, layouts)));
        else if (type === 'swimming_pool') this.models.buildPool(furniture, placement.cells, connections);
        else if (type === 'flowrider') this.models.buildFlowRider(furniture, placement.cells, placement.rotation);
        else {
          const preview = new Set(placement.cells.map((c) => `${c.x},${c.y}`));
          this.stampRoomProps(furniture, type, layoutCells, this.activeDeck, seedBase, preview);
        }
      }
      furniture.traverse((object) => {
        if (!(object instanceof THREE.Mesh) || !(object.material instanceof THREE.MeshStandardMaterial)) return;
        let ghost = this.ghostMaterials.get(object.material);
        if (!ghost) {
          ghost = object.material.clone();
          if (object.material.userData.waterslideTime) {
            ghost.userData.waterslideTime = object.material.userData.waterslideTime;
            ghost.onBeforeCompile = object.material.onBeforeCompile;
            ghost.customProgramCacheKey = object.material.customProgramCacheKey;
          }
          ghost.transparent = true;
          ghost.opacity = 0.5;
          ghost.depthWrite = false;
          this.ghostMaterials.set(object.material, ghost);
        }
        object.material = ghost;
      });
      this.assets.batch(furniture);
      furniture.traverse((object) => {
        object.castShadow = false;
        object.renderOrder = 6 + (object instanceof THREE.Mesh && !Array.isArray(object.material) ? object.material.userData.renderOrder ?? 0 : 0);
      });
      this.preview.add(furniture);
    }
  }

  select(cell: { x: number; y: number } | null): void {
    this.assets.clear(this.selection);
    this.selection.position.x = this.forwardOffset;
    if (cell) this.cell(this.selection, cell.x, cell.y, 0xffd475, 0.38, this.elevation + 0.055);
  }

  private transparent(color: number, opacity: number): THREE.MeshBasicMaterial {
    const key = `${color}:${opacity}`;
    let material = this.transparentMaterials.get(key);
    if (!material) {
      material = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
      this.transparentMaterials.set(key, material);
    }
    return material;
  }

  private cell(parent: THREE.Group, x: number, z: number, color: number, alpha: number, y: number): THREE.Mesh {
    const mesh = new THREE.Mesh(this.floorGeometry, this.transparent(color, alpha));
    mesh.position.set(x, y, z);
    mesh.scale.setScalar(0.975);
    mesh.renderOrder = 5;
    parent.add(mesh);
    return mesh;
  }

  dispose(): void {
    this.clearHullViews();
    [this.hull, this.floors, this.rooms, this.ceilings, this.walls, this.overlays, this.labels, this.preview, this.selection, this.gangway].forEach((group) => this.assets.clear(group));
    this.root.removeFromParent();
    this.materials.dispose();
    this.panels.dispose();
    this.floorGeometry.dispose();
    this.transparentMaterials.forEach((material) => material.dispose());
    this.ghostMaterials.forEach((material) => material.dispose());
  }

  /** Leave an inactive ship free of construction previews, overlays and selection labels. */
  clearInteraction(): void {
    [this.overlays, this.labels, this.preview, this.selection].forEach((group) => this.assets.clear(group));
    this.labelSignature = '';
  }
}
