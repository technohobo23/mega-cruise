import * as THREE from 'three';
import { ShipLighting } from '@/systems/ShipLighting';
import { NavigationLights } from '@/systems/NavigationLights';
import type { ShipLight } from '@/sim/ShipLights';
import { deckOutsideBand, openDeckPlate, type DeckOutsideBandLayout } from '@/systems/DeckOpenings';
import { conformDeckBoundary, conformDeckOutline } from '@/systems/DeckFacade';
import { clipDeckSurfaceRail } from '@/systems/DeckSurface';
import { curvedWallStyles, DeckManager, isSlantedWall, isWindowWall, StairCell, WallSegment } from '@/core/DeckManager';
import { ROOM_CATALOG, staffBunksForRoom } from '@/sim/data/catalog';
import { isFoodVenue } from '@/sim/data/foodVenues';
import { DeckOverlayData, getOverlayTileStyle } from '@/sim/DeckOverlays';
import { OverlayMode, PlacementRotation, RoomInstance, RoomTypeId, SimSnapshot, VesselClassId } from '@/sim/types';
import { DeckMaterials } from '@/systems/DeckMaterials';
import { RoomModels } from '@/systems/RoomModels';
import { CABIN_PALETTES, isCabinType } from '@/systems/CabinMaterials';
import { DECK_CLEAR_HEIGHT, DECK_PLATE_THICKNESS, deckElevation, deckOffsetX, ThreeAssets } from '@/systems/ThreeAssets';
import { PanelEnds, slantedPanelEnds, WallPanels } from '@/systems/WallPanels';
import { slantedWallCuts, trimWallAtCurve, trimWallMeshes } from '@/systems/WallClipping';
import { HULL_WATERLINE_Y, shipOutline, underwaterHullGeometry } from '@/systems/ShipHull';
import { buildBowMooring } from '@/systems/BowMooring';
import { buildSternBridge } from '@/systems/SternBridge';
import { buildForwardBridge, hasForwardBridge } from '@/systems/ForwardBridge';
import { BOARDING_WIDTH, SHIP_RAIL_Z } from '@/systems/BoardingRamp';
import { balconyRailSegments, connectedRailRuns, railRunLayout, railSegmentRuns, railingRailGaps, wallRailGaps } from '@/systems/ShipRails';
import { RAIL_HEIGHT, RAIL_MID_HEIGHT, RAIL_POST_THICKNESS, RAIL_POST_SPACING, RAIL_THICKNESS } from '@/systems/RailingDimensions';
import { buildPlacedRailings, railingSegments } from '@/systems/PlacedRailings';
import type { RailingSegment } from '@/core/DeckManager';
import { ShipStairs, STAIR_OPENING_HALF, STAIR_OPENING_HALF_WIDTH } from '@/systems/ShipStairs';
import { ParkRoomLayout, parkPoolConnection } from '@/systems/WaterslideLayout';
import { isSwimmingPool, poolShapeForType } from '@/systems/PoolLayout';
import {
  doorEdgesForCell,
  planRoomProps,
  PropPlacement,
} from '@/systems/FurnitureOrientation';
import { tiamatDeckOutline } from '@/systems/TiamatStructure';
import { buildTiamatStern } from '@/systems/TiamatStern';
import { buildTiamatStacks } from '@/systems/TiamatStacks';
import { buildTiamatBridge } from '@/systems/TiamatBridge';
import { deckColumnOffsetX, deckEdgeRemainder, deckShellOffsetX, sternExtension, TIAMAT_CROSSWAY, TIAMAT_STERN } from '@/sim/DeckLayout';
import type { ShowStageLayout } from '@/systems/ShowLoungeLayout';
import type { FlagId } from '@/sim/types';
import { updateBridgeFlag } from '@/systems/BridgeFlag';
import { cornerArc, cornerFloor, curvedWallCorner, deckCorner, deckCorners } from '@/sim/DeckCorners';
import { buildCornerPiece, cornerPanelJoin, cornerStyles, cornerTopShift, resolvedWallCurves } from '@/systems/CornerPieces';

type FloorRect = { x0: number; x1: number; y0: number; y1: number };

/** Intersect a rounded tile with the surviving rectangles beside an established stair shaft. */
function clipFloorPolygon(input: { x: number; y: number }[], rect: FloorRect): { x: number; y: number }[] {
  let polygon = input;
  for (const [axis, edge, sign] of [['x', rect.x0, 1], ['x', rect.x1, -1], ['y', rect.y0, 1], ['y', rect.y1, -1]] as const) {
    const clipped: { x: number; y: number }[] = [];
    for (let i = 0; i < polygon.length; i++) {
      const a = polygon[i], b = polygon[(i + 1) % polygon.length];
      const insideA = (a[axis] - edge) * sign >= -1e-9, insideB = (b[axis] - edge) * sign >= -1e-9;
      if (insideA) clipped.push(a);
      if (insideA !== insideB) {
        const t = (edge - a[axis]) / (b[axis] - a[axis]);
        clipped.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      }
    }
    polygon = clipped;
  }
  return polygon;
}
type StairCutaway = { x: number; y: number; halfX: number; halfY: number };

interface FurnitureTarget {
  cell: { x: number; y: number };
  deck: number;
  bounds: THREE.Box3;
  parts: THREE.Box3[];
}

export type EdgeCell = WallSegment;
export interface HighlightCell { x: number; y: number; color: number }
export interface PlacementPreview {
  typeId: RoomTypeId;
  /** Footprint rotation for fixed templates, or quarter-turn offset for planned props. */
  rotation: PlacementRotation;
  cells: { x: number; y: number; rotation?: PlacementRotation }[];
  /** Full zone geometry for wall/door rules when ghosting a partial extend. */
  layoutCells?: { x: number; y: number; rotation?: PlacementRotation }[];
  /** Stable seed namespace for ghost RNG (defaults to typeId). */
  seedKey?: string;
}

/** Real 3D hull, deck cutaways, room furnishings, bulkheads, and build previews. */
export class ShipRenderer {
  readonly root = new THREE.Group();
  private readonly shipLighting: ShipLighting;
  private readonly navigationLights: NavigationLights;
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
  private stairModels: ShipStairs;
  private structureSignature = '';
  private floorSignature = '';
  private wallsSignature = '';
  private boundDeck: DeckManager | null = null;
  private outsideBands = new Map<number, DeckOutsideBandLayout>();
  private hullRailPosts = new Set<string>();
  /** Bound memory while retaining the most recently visited hull cutaways. */
  private readonly hullViews = new Map<number, THREE.Group>();
  private roomSignature = '';
  private ceilingSignature = '';
  private labelSignature = '';
  private floorGeometry = new THREE.PlaneGeometry(1, 1);
  private transparentMaterials = new Map<string, THREE.MeshBasicMaterial>();
  private ghostMaterials = new Map<THREE.Material, THREE.Material>();
  private elevation = deckElevation(0);
  private forwardOffset = 0;
  private activeGlazing: EdgeCell[] = [];
  private activeRooms: RoomInstance[] = [];
  private activeDeck = 0;
  private deckCount = 1;
  /** When true, also roof enclosed rooms on the viewed deck (default: only lower decks). */
  private showAllCeilings = false;
  private tiamat = false;
  private vesselClassId: VesselClassId = 'coastal_bucket';
  private activeFlag: FlagId = 'domestic';
  private hasDoor: (x: number, y: number, edge: 0 | 1 | 2 | 3, z: number) => boolean = () => false;
  private hasWall: (x: number, y: number, edge: 0 | 1 | 2 | 3, z: number) => boolean = () => false;
  private slantedGlassCells = new Set<string>();
  private furnitureTargets: FurnitureTarget[] = [];
  private showStages = new Map<string, ShowStageLayout>();

  getShowStage(roomId: string): ShowStageLayout | null { return this.showStages.get(roomId) ?? null; }

  constructor(scene: THREE.Scene, private readonly assets: ThreeAssets, private readonly exteriorOnly = false) {
    this.shipLighting = new ShipLighting(this.root, assets);
    this.navigationLights = new NavigationLights(this.root, assets);
    this.materials = new DeckMaterials(assets);
    this.models = new RoomModels(assets);
    this.panels = new WallPanels(assets);
    this.stairModels = new ShipStairs(assets);
    this.floorGeometry.rotateX(-Math.PI / 2);
    this.gangway.name = 'gangway-marker';
    this.root.name = 'ship-renderer';
    this.root.userData.exteriorOnly = exteriorOnly;
    this.hull.name = 'ship-hull';
    this.floors.name = 'ship-floors';
    this.rooms.name = 'ship-rooms';
    this.ceilings.name = 'ship-ceilings';
    this.walls.name = 'ship-walls';
    this.preview.name = 'ship-preview';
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

  redraw(deck: DeckManager, snap: Pick<SimSnapshot, 'vesselClassId' | 'rooms' | 'phase'> & Partial<Pick<SimSnapshot, 'activeFlag'>>): void {
    this.tiamat = snap.vesselClassId === 'tiamat';
    this.vesselClassId = snap.vesselClassId;
    this.deckCount = deck.getDeckCount();
    this.bindDeckQueries(deck);
    this.elevation = deckElevation(deck.getActiveDeck());
    this.forwardOffset = deckOffsetX(deck.getActiveDeck(), this.vesselClassId);
    this.prepareHullView(deck);
    this.setFlag(snap.activeFlag ?? this.activeFlag);
    updateBridgeFlag(this.hull, this.assets, this.activeFlag);
    this.buildFloor(deck);
    this.redrawRooms(deck, snap);
    this.redrawCeilings(deck, snap);
    this.redrawWalls(deck);
    this.navigationLights.sync(deck);
    this.refreshLighting(deck, snap.rooms);
    this.gangway.visible = !this.exteriorOnly && deck.getActiveDeck() === 0 && snap.phase === 'drydock';
  }

  refreshLighting(deck: DeckManager, rooms: readonly RoomInstance[]): void { this.shipLighting.sync(deck, rooms); }
  updateLighting(timeOfDay: number): void {
    this.shipLighting.update(timeOfDay);
    this.navigationLights.update(timeOfDay);
  }
  pickLight(ray: THREE.Ray, z: number): ShipLight | undefined { return this.shipLighting.pickLight(ray, z); }

  highlightLight(light: ShipLight, invalid = false): void {
    this.highlight(light.mount === 'underwater' ? [] :
      [{ x: light.x, y: light.y, color: invalid ? 0xe57373 : Number(light.color.replace('#', '0x')) }]);
    const group = new THREE.Group();
    group.userData.lightPreview = true;
    if (this.boundDeck) {
      this.shipLighting.positionFixture(group, this.boundDeck, light);
      group.position.sub(this.preview.position);
    }
    this.preview.add(group);
    this.shipLighting.buildFixture(group, { ...light, color: invalid ? '#ef665b' : light.color }, true);
  }

  setFlag(id: FlagId): void {
    if (id === this.activeFlag) return;
    this.activeFlag = id;
    for (const hull of this.hullViews.values()) updateBridgeFlag(hull, this.assets, id);
  }

  private bindDeckQueries(deck: DeckManager): void {
    if (this.boundDeck !== deck) {
      this.boundDeck = deck;
      this.structureSignature = this.floorSignature = this.wallsSignature = this.roomSignature = this.ceilingSignature = '';
    }
    this.hasDoor = (x, y, edge, z) => deck.hasDoor(x, y, edge, z);
    this.hasWall = (x, y, edge, z) => deck.hasWall(x, y, edge, z);
    // A leaning panel occupies its owning square, rather than the square across its shared edge.
    this.slantedGlassCells = new Set(deck.exportAllWalls().filter(wall => isSlantedWall(wall.style) || wall.shape === 'curved')
      .map(wall => `${wall.z}:${wall.x},${wall.y}`));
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
      .map((wall) => `${wall.z},${wall.x},${wall.y},${wall.edge},${wall.style ?? 'solid'}`)
      .sort()
      .join(';');
    const signature = `${doorSig}|${wallSig}|` + rooms.map((r) =>
      `${r.id}:${r.z}:${r.typeId}:${r.rotation ?? 0}:${r.cells.map((c) => `${c.x},${c.y},${c.rotation ?? r.rotation ?? 0}`).join('/')}`
    ).join(';');
    if (signature === this.roomSignature) { this.showDecks(this.rooms, this.activeDeck); return; }
    this.roomSignature = signature;
    this.furnitureTargets = [];
    this.showStages.clear();
    this.assets.clear(this.rooms);
    this.rooms.position.y = 0;
    const deckGroups = new Map<number, THREE.Group>();
    const tiles = new Map<string, { parent: THREE.Group; type: RoomTypeId; cells: { x: number; y: number }[] }>();
    // Carpet continues across room boundaries, including different carpet colorways.
    const carpetCells = new Set(rooms.filter(room => this.materials.room(room.typeId).name.startsWith('carpet/'))
      .flatMap(room => room.cells.map(cell => `${room.z}:${cell.x},${cell.y}`)));
    for (const room of rooms) {
      const cutaways = this.stairCutaways(deck, room.z);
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
      if (room.typeId === 'beach_pool') this.models.buildBeachPool(parent, room.cells, room.rotation ?? 0);
      const cabinType = isCabinType(room.typeId) ? room.typeId : null;
      const carpet = this.materials.room(room.typeId).name.startsWith('carpet/');
      room.cells.forEach((cell) => {
        if (isSwimmingPool(room.typeId) || room.typeId === 'beach_pool') return;
        if (deck.isCornerCell(cell.x, cell.y, room.z)) return;
        for (const [dx, dy, edge] of [[0, -1, 0], [1, 0, 1], [0, 1, 2], [-1, 0, 3]]) {
          if (!cells.has(`${cell.x + dx},${cell.y + dy}`)
            && !(carpet && carpetCells.has(`${room.z}:${cell.x + dx},${cell.y + dy}`))) {
            const x = cell.x + dx * 0.48;
            const z = cell.y + dy * 0.48;
            const horizontal = edge === 0 || edge === 2;
            const trim = cabinType ? CABIN_PALETTES[cabinType].trim
              : room.typeId === 'waterslide' ? 0x6aada8 : ROOM_CATALOG[room.typeId].accentColor;
            const thickness = cabinType ? 0.022 : 0.035;
            const width = horizontal ? 0.99 : thickness, depth = horizontal ? thickness : 0.99;
            for (const part of this.stairFloorPieces({ x0: x - width / 2, x1: x + width / 2, y0: z - depth / 2, y1: z + depth / 2 }, cutaways)) {
              this.assets.box(parent!, (part.x0 + part.x1) / 2, 0.035, (part.y0 + part.y1) / 2,
                part.x1 - part.x0, cabinType ? 0.03 : 0.055, part.y1 - part.y0, trim, cabinType ? 0.3 : 0);
            }
          }
        }
      });
      if (!isSwimmingPool(room.typeId) && room.typeId !== 'beach_pool' && room.typeId !== 'waterslide' && room.typeId !== 'flowrider') {
        const stage = this.stampRoomProps(parent!, room.typeId, room.cells, room.z, room.typeId, room.rotation ?? 0);
        if (stage) this.showStages.set(room.id, stage);
      }
    }
    for (const [z, parent] of deckGroups) {
      const connections = rooms.filter(r => r.typeId === 'waterslide' && r.z === z)
        .flatMap(r => { const connection = parkPoolConnection(r, rooms); return connection ? [connection] : []; });
      for (const type of ['swimming_pool', 'square_pool'] as const) {
        const poolCells = tiles.get(`${z}:${type}`)?.cells;
        if (poolCells) this.models.buildPool(parent, poolCells, connections, poolShapeForType(type));
      }
    }
    for (const parent of deckGroups.values()) {
      this.captureFurnitureTargets(parent);
      this.assets.batch(parent);
    }
    for (const { parent, type, cells } of tiles.values()) if (!isSwimmingPool(type) && type !== 'beach_pool') {
      this.addTiles(parent, cells, this.materials.room(type), 0.018, this.stairCutaways(deck, Number(parent.userData.deck)));
    }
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
    roomCells: readonly { x: number; y: number; rotation?: PlacementRotation }[],
    z: number,
    seedKey: string,
    rotation: PlacementRotation = 0,
    onlyCells?: Set<string>,
    blockedCells: ReadonlySet<string> = this.slantedGlassCells
  ): ShowStageLayout | null {
    const theater = typeId === 'theater';
    const cabinType = isCabinType(typeId) ? typeId : null;
    const rotations = new Map(roomCells.map(cell => [`${cell.x},${cell.y}`, cell.rotation ?? rotation]));
    // Keep furniture seeds on the original core coordinates when stern rows move a room.
    const sternRows = sternExtension(this.deckCount, z, undefined, this.vesselClassId);
    const plan: PropPlacement[] = planRoomProps(
      typeId,
      roomCells.filter(cell => (typeId !== 'show_lounge' && !theater && !isFoodVenue(typeId) && typeId !== 'medbay') || !blockedCells.has(`${z}:${cell.x},${cell.y}`))
        .map(cell => ({ ...cell, x: cell.x - sternRows })),
      (cell) => doorEdgesForCell(cell.x + sternRows, cell.y, z, this.hasDoor),
      seedKey,
      (cell, edge) => this.hasWall(cell.x + sternRows, cell.y, edge, z),
      rotation
    );
    let showStage: ShowStageLayout | null = null;
    for (const slot of plan) {
      slot.cell = { ...slot.cell, x: slot.cell.x + sternRows };
      if (blockedCells.has(`${z}:${slot.cell.x},${slot.cell.y}`)) continue;
      if (onlyCells && typeId !== 'show_lounge' && !theater && !onlyCells.has(`${slot.cell.x},${slot.cell.y}`)) continue;
      const showOffset = ((rotations.get(`${slot.cell.x},${slot.cell.y}`) ?? rotation) - rotation + 4) % 4;
      const propRotation = (typeId === 'show_lounge' || theater ? (slot.rotation + showOffset) % 4
        : (slot.rotation + (rotations.get(`${slot.cell.x},${slot.cell.y}`) ?? rotation)) % 4) as PlacementRotation;
      // A stage is one multi-tile piece. Turning its design keeps its occupied rectangle fixed.
      const stageSize = slot.stage && showOffset % 2 ? { ...slot.stage, width: slot.stage.depth, depth: slot.stage.width } : slot.stage;
      if (stageSize) showStage = { ...stageSize, cell: slot.cell, rotation: propRotation,
        position: { x: stageSize.position.x + sternRows, y: stageSize.position.y } };
      const firstChild = parent.children.length;
      if (cabinType && slot.moduleIndex && slot.moduleIndex > 0) {
        this.models.buildCabinAnnex(cabinType, parent, slot.cell.x, slot.cell.y, propRotation, slot.moduleIndex);
      } else {
        this.models.build(typeId, parent, slot.stage ? slot.stage.position.x + sternRows : slot.cell.x,
          slot.stage?.position.y ?? slot.cell.y, propRotation, slot.variant, stageSize, slot.foodService);
      }
      const prop = parent.children[firstChild];
      if (prop) {
        prop.userData.furnitureCell = { x: slot.cell.x, y: slot.cell.y };
        prop.userData.furnitureVariant = slot.variant;
      }
    }
    return showStage;
  }

  /** Save small hit bounds before static batching removes the individual meshes. */
  private captureFurnitureTargets(parent: THREE.Group): void {
    parent.updateWorldMatrix(true, true);
    const inverse = this.root.matrixWorld.clone().invert();
    for (const prop of parent.children) {
      const cell = prop.userData.furnitureCell as FurnitureTarget['cell'] | undefined;
      if (!cell) continue;
      const parts: THREE.Box3[] = [];
      const bounds = new THREE.Box3();
      prop.traverse(object => {
        if (!(object instanceof THREE.Mesh)) return;
        if (!object.geometry.boundingBox) object.geometry.computeBoundingBox();
        const part = object.geometry.boundingBox!.clone().applyMatrix4(
          new THREE.Matrix4().multiplyMatrices(inverse, object.matrixWorld));
        bounds.union(part);
        parts.push(part);
      });
      if (parts.length) this.furnitureTargets.push({ cell, deck: Number(parent.userData.deck), bounds, parts });
    }
  }

  /** Uses the rendered prop plan, including empty and glass-cleared room tiles. */
  hasFurniture(x: number, y: number, deck: number): boolean {
    return this.furnitureTargets.some(target => target.deck === deck && target.cell.x === x && target.cell.y === y);
  }

  /** Select the visible furnishing, including its raised surfaces, on the active deck. */
  pickFurniture(worldRay: THREE.Ray, deck: number): { x: number; y: number } | null {
    this.root.updateWorldMatrix(true, false);
    const ray = worldRay.clone().applyMatrix4(this.root.matrixWorld.clone().invert());
    const point = new THREE.Vector3();
    let nearest: FurnitureTarget | undefined;
    let distance = Infinity;
    for (const target of this.furnitureTargets) {
      if (target.deck !== deck || !ray.intersectsBox(target.bounds)) continue;
      for (const part of target.parts) {
        if (!ray.intersectBox(part, point)) continue;
        const next = point.distanceToSquared(ray.origin);
        if (next < distance) { nearest = target; distance = next; }
      }
    }
    return nearest ? { ...nearest.cell } : null;
  }

  private floorBoundary(z: number, height = 0): { x: number; y: number }[] | null {
    const deck = this.boundDeck;
    if (!deck) return null;
    const edge = deckEdgeRemainder(z, this.vesselClassId);
    const original = deckCorners(deck.getWidth(z), deck.getHeight())
      .flatMap(corner => cornerArc(corner).map(p => ({ x: p.x + edge, y: p.y })));
    const cx = (deck.getWidth(z) - 1) / 2 + edge, cy = (deck.getHeight() - 1) / 2;
    original.sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
    const fitted = conformDeckBoundary(deck, this.vesselClassId, z, original, deckOffsetX(z, this.vesselClassId), height);
    return this.tiamat && fitted === original ? null : fitted;
  }

  private addTiles(parent: THREE.Group, cells: { x: number; y: number }[], material: THREE.Material, y: number,
    cutaways: StairCutaway[] = []): void {
    const whole: { x: number; y: number }[] = [], positions: number[] = [], uvs: number[] = [];
    const corners: number[] = [], cornerUvs: number[] = [];
    const z = Number(parent.userData.deck ?? this.activeDeck);
    const edge = deckEdgeRemainder(z, this.vesselClassId);
    const boundary = this.floorBoundary(z, y);
    const appendPolygon = (polygon: { x: number; y: number }[], cell: { x: number; y: number }, offset = 0) => {
      const points = polygon.filter((p, i) => i === 0 || Math.hypot(p.x - polygon[i - 1].x, p.y - polygon[i - 1].y) > 1e-8)
        .map(p => new THREE.Vector2(p.x, p.y));
      for (const triangle of THREE.ShapeUtils.triangulateShape(points, [])) {
        const [a, b, c] = triangle.map(i => points[i]);
        const ordered = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x) > 0 ? [a, c, b] : [a, b, c];
        for (const p of ordered) {
          corners.push(p.x, y, p.y);
          cornerUvs.push(p.x - cell.x - offset + 0.5, 0.5 - (p.y - cell.y));
        }
      }
    };
    for (const cell of cells) {
      const corner = this.boundDeck && deckCorner(this.boundDeck.getWidth(z), this.boundDeck.getHeight(), cell.x, cell.y);
      if (corner && (!boundary || material !== this.materials.teak)) {
        // A fitted corner carpet follows the curved facade, including the half
        // strip beyond the last full square on alternating decks.
        const pieces = this.stairFloorPieces({ x0: cell.x - 0.5, x1: cell.x + 0.5 + edge,
          y0: cell.y - 0.5, y1: cell.y + 0.5 }, cutaways);
        const fitted = boundary ?? cornerFloor(corner);
        for (const piece of pieces) {
          const polygon = clipFloorPolygon(fitted, piece);
          appendPolygon(polygon, cell, edge);
        }
        continue;
      }
      if (boundary) {
        const rect = { x0: cell.x - 0.5, x1: cell.x + 0.5, y0: cell.y - 0.5, y1: cell.y + 0.5 };
        if (edge && material !== this.materials.teak && cell.x === 1 && this.boundDeck
          && (cell.y === 0 || cell.y === this.boundDeck.getHeight() - 1)
          && cells.some(c => c.x === 0 && c.y === cell.y)) rect.x0 += edge;
        const polygon = clipFloorPolygon(boundary, rect);
        // Interior tiles stay unit squares. Only the curved/half edge strips
        // and stair surrounds need individual triangles.
        const full = rect.x1 - rect.x0 === 1 && polygon.length >= 4 && [[rect.x0, rect.y0], [rect.x0, rect.y1], [rect.x1, rect.y0], [rect.x1, rect.y1]]
          .every(([x, y]) => polygon.some(p => Math.abs(p.x - x) < 1e-7 && Math.abs(p.y - y) < 1e-7));
        if (!full) {
          for (const piece of this.stairFloorPieces(rect, cutaways)) {
            const clipped = clipFloorPolygon(polygon, piece);
            appendPolygon(clipped, cell);
          }
          continue;
        }
      }
      const pieces = this.stairFloorPieces({ x0: cell.x - 0.5, x1: cell.x + 0.5, y0: cell.y - 0.5, y1: cell.y + 0.5 }, cutaways);
      if (pieces.length === 1 && pieces[0].x0 === cell.x - 0.5 && pieces[0].x1 === cell.x + 0.5
        && pieces[0].y0 === cell.y - 0.5 && pieces[0].y1 === cell.y + 0.5) {
        whole.push(cell);
        continue;
      }
      for (const { x0, x1, y0, y1 } of pieces) for (const [x, z] of [[x0, y0], [x0, y1], [x1, y0], [x0, y1], [x1, y1], [x1, y0]]) {
        positions.push(x, y, z);
        uvs.push(x - cell.x + 0.5, 0.5 - (z - cell.y));
      }
    }
    const mesh = new THREE.InstancedMesh(this.floorGeometry, material, whole.length);
    const matrix = new THREE.Matrix4();
    whole.forEach((cell, index) => {
      matrix.makeTranslation(cell.x, y, cell.y);
      mesh.setMatrixAt(index, matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    if (corners.length) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(corners, 3));
      geometry.setAttribute('uv', new THREE.Float32BufferAttribute(cornerUvs, 2));
      geometry.computeVertexNormals();
      const curved = new THREE.Mesh(geometry, material);
      curved.name = 'rounded-corner-floor';
      curved.userData.ownedGeometry = true;
      curved.receiveShadow = true;
      parent.add(curved);
    }
    if (positions.length) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geometry.computeVertexNormals();
      const surround = new THREE.Mesh(geometry, material);
      surround.name = 'stair-opening-surround';
      surround.userData.ownedGeometry = true;
      surround.receiveShadow = true;
      parent.add(surround);
    }
  }

  private stairFloorPieces(rect: FloorRect, cutaways: StairCutaway[]): FloorRect[] {
    let pieces = [rect];
    for (const cut of cutaways) {
      pieces = pieces.flatMap(piece => {
        const x0 = Math.max(piece.x0, cut.x - cut.halfX), x1 = Math.min(piece.x1, cut.x + cut.halfX);
        const y0 = Math.max(piece.y0, cut.y - cut.halfY), y1 = Math.min(piece.y1, cut.y + cut.halfY);
        if (x0 >= x1 || y0 >= y1) return [piece];
        return [
          { ...piece, x1: x0 }, { ...piece, x0: x1 },
          { x0, x1, y0: piece.y0, y1: y0 }, { x0, x1, y0: y1, y1: piece.y1 },
        ].filter(part => part.x1 - part.x0 > 1e-6 && part.y1 - part.y0 > 1e-6);
      });
    }
    return pieces;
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
    const cutaways = [...this.stairCutaways(deck, z), ...deck.getDeckCutouts(z).map(cell => ({ ...cell, halfX: 0.5, halfY: 0.5 }))];
    const cells: { x: number; y: number }[] = [];
    for (let x = 0; x < width; x++) for (let y = 0; y < height; y++) {
      if (!deck.isWalkableCell(x, y, z)) continue;
      cells.push({ x, y });
    }
    // The other half square is at the bow; it has no full construction cell.
    if (deckEdgeRemainder(z, this.vesselClassId)) for (let y = 0; y < height; y++) {
      if (!deck.hasDeckOpening(width, y, z)) cells.push({ x: width, y });
    }
    this.addTiles(floor, cells, this.materials.teak, 0, cutaways);
    if (this.exteriorOnly) return;
    // Thin grid seams keep construction readable without dominating the deck artwork.
    const vertices: number[] = [];
    const edge = deckEdgeRemainder(z, this.vesselClassId);
    for (const { x, y } of cells) {
      if (deck.isCornerCell(x, y, z) || (edge && (x === 1 || x === width) && (y === 0 || y === height - 1))) continue;
      const left = Math.max(x - 0.5, edge - 0.5), right = Math.min(x + 0.5, width - 0.5 + edge);
      if (left >= right) continue;
      vertices.push(left, 0.008, y - 0.5, right, 0.008, y - 0.5,
        left, 0.008, y - 0.5, left, 0.008, y + 0.5);
      if (!deck.isWalkableCell(x + 1, y, z) || deck.isCornerCell(x + 1, y, z)) {
        vertices.push(right, 0.008, y - 0.5, right, 0.008, y + 0.5);
      }
      if (!deck.isWalkableCell(x, y + 1, z) || deck.isCornerCell(x, y + 1, z)) {
        vertices.push(left, 0.008, y + 0.5, right, 0.008, y + 0.5);
      }
    }
    const geometry = new THREE.BufferGeometry();
    const boundary = this.floorBoundary(z);
    const seams = this.clipStairSeams(vertices, cutaways), fittedSeams: number[] = [];
    if (boundary) for (let i = 0; i < seams.length; i += 6) {
      for (const [a, b] of clipDeckSurfaceRail({ x: seams[i], y: seams[i + 2] }, { x: seams[i + 3], y: seams[i + 5] }, boundary))
        fittedSeams.push(a.x, seams[i + 1], a.y, b.x, seams[i + 4], b.y);
    }
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(boundary ? fittedSeams : seams, 3));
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
    // Full-height companionways connect the existing deck cutouts.
    for (const stair of deck.getStairsOnDeck(z)) {
      if (!this.stairHasDownAccess(stair.graphic, z)) this.cell(floor, stair.x, stair.y, 0xd3ac58, 0.28, 0.023);
      this.drawStair(floor, { ...stair, z }, deckCount);
    }
  }

  private drawStair(parent: THREE.Group, stair: StairCell, deckCount: number): THREE.Group {
    const group = new THREE.Group();
    group.name = `stair-${stair.x}-${stair.y}`;
    group.position.set(stair.x, 0, stair.y);
    group.rotation.y = -(stair.rotation ?? 0) * Math.PI / 2;
    parent.add(group);
    if (this.stairHasDownAccess(stair.graphic, stair.z)) {
      const opening = new THREE.Group();
      opening.name = 'stair-opening';
      // Compensate in deck space, independently of the stair's facing.
      opening.position.set(this.stairCutawayPosition(stair).x - stair.x, 0, 0)
        .applyAxisAngle(new THREE.Vector3(0, 1, 0), -group.rotation.y);
      group.add(opening);
      this.stairModels.buildOpening(opening);
    }
    if (this.stairShowsAscending(stair.graphic, stair.z, deckCount)) this.stairModels.buildFlight(group);
    return group;
  }

  previewStair(stair: StairCell, invalid: boolean): void {
    const color = invalid ? 0xe57373 : 0xd3ac58;
    this.highlight([{ x: stair.x, y: stair.y, color }]);
    const group = this.drawStair(this.preview, stair, this.deckCount);
    group.traverse((object) => {
      if (object instanceof THREE.Mesh) {
        object.material = this.transparent(color, 0.6);
        object.castShadow = false;
        object.renderOrder = 6;
      }
    });
  }

  /** Down access opens a shaft on this deck — do not imply a climb with floating treads. */
  private stairHasDownAccess(graphic: 'column' | 'up_down' | 'up' | 'down', z: number): boolean {
    if (z <= 0) return false;
    return graphic === 'down' || graphic === 'up_down' || graphic === 'column';
  }

  /** Project the lower flight into this deck's aligned construction grid. */
  private stairCutawayPosition(stair: StairCell): { x: number; y: number } {
    const below = stair.z - 1;
    return { x: stair.x + deckColumnOffsetX(stair.z, this.vesselClassId) - deckColumnOffsetX(below, this.vesselClassId)
      + deckOffsetX(below, this.vesselClassId) - deckOffsetX(stair.z, this.vesselClassId), y: stair.y };
  }

  private stairCutaways(deck: DeckManager, z: number): StairCutaway[] {
    return deck.getStairsOnDeck(z).filter(stair => this.stairHasDownAccess(stair.graphic, z))
      .map(stair => ({ ...this.stairCutawayPosition({ ...stair, z }),
        halfX: (stair.rotation ?? 0) % 2 ? STAIR_OPENING_HALF : STAIR_OPENING_HALF_WIDTH,
        halfY: (stair.rotation ?? 0) % 2 ? STAIR_OPENING_HALF_WIDTH : STAIR_OPENING_HALF }));
  }

  private clipStairSeams(vertices: number[], cutaways: StairCutaway[]): number[] {
    if (!cutaways.length) return vertices;
    const clipped: number[] = [];
    for (let i = 0; i < vertices.length; i += 6) {
      const [x, y, z, nx, , nz] = vertices.slice(i, i + 6);
      const vertical = x === nx, fixed = vertical ? x : z;
      let spans = [[vertical ? z : x, vertical ? nz : nx]];
      for (const cut of cutaways) {
        if (Math.abs(fixed - (vertical ? cut.x : cut.y)) >= (vertical ? cut.halfX : cut.halfY)) continue;
        const half = vertical ? cut.halfY : cut.halfX;
        const from = (vertical ? cut.y : cut.x) - half, to = from + half * 2;
        spans = spans.flatMap(([start, end]) => {
          if (end <= from || start >= to) return [[start, end]];
          return [[start, Math.max(start, from)], [Math.min(end, to), end]].filter(([a, b]) => b - a > 1e-6);
        });
      }
      for (const [start, end] of spans) {
        if (vertical) clipped.push(fixed, y, start, fixed, y, end);
        else clipped.push(start, y, fixed, end, y, fixed);
      }
    }
    return clipped;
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

  /** Punch rectangular holes in a deck-plate outline so stair shafts open through the structure. */
  private punchStairCutawayHoles(shape: THREE.Shape, cells: StairCutaway[]): void {
    for (const { x, y, halfX, halfY } of cells) {
      const hole = new THREE.Path();
      // Shape Y is −world Z (same convention as shipOutline / tiamatDeckOutline).
      hole.moveTo(x - halfX, -(y - halfY));
      hole.lineTo(x - halfX, -(y + halfY));
      hole.lineTo(x + halfX, -(y + halfY));
      hole.lineTo(x + halfX, -(y - halfY));
      hole.closePath();
      shape.holes.push(hole);
    }
  }

  private shell(shape: THREE.Shape, base: number, height: number, color: number, bevel = true, offsetX = 0,
    openings: { x: number; y: number }[] = []): void {
    const geometry = openings.length ? openDeckPlate(shape, height, openings) : new THREE.ExtrudeGeometry(shape, {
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
    this.outsideBands.clear(); this.hullRailPosts.clear();
    const outlines = new Map<number, THREE.Shape>();
    const outline = (z: number) => {
      let shape = outlines.get(z);
      if (!shape) {
        const original = this.tiamat ? tiamatDeckOutline(width, height, z) : shipOutline(deckManager.getWidth(z), height, z);
        shape = conformDeckOutline(deckManager, this.vesselClassId, z, original);
        outlines.set(z, shape);
      }
      return shape.clone();
    };
    const shape = outline(0);
    const underwater = new THREE.Mesh(underwaterHullGeometry(width, height, shape, baseOffset), a.material(0xa54332, 0.08, 0.65));
    underwater.name = 'red-underwater-hull';
    underwater.castShadow = underwater.receiveShadow = true;
    underwater.userData.ownedGeometry = true;
    this.hull.add(underwater);
    // The navy boot top meets the red antifouling paint at the actual water surface.
    const baseOpenings = deckManager.getDeckCutouts(0);
    this.shell(shape, HULL_WATERLINE_Y + 0.035, 0.2 - (HULL_WATERLINE_Y + 0.035), 0x193b50, true, baseOffset, baseOpenings);
    this.shell(shape, 0.19, 0.055, this.tiamat ? 0xf0f4f5 : 0xc5a264, true, baseOffset, baseOpenings);
    this.shell(shape, 0.26, 0.55, this.tiamat ? 0x3588bc : 0xe4e4d5, true, baseOffset, baseOpenings);
    this.shell(shape, 0.79, 0.06, this.tiamat ? 0xf0f4f5 : 0xc4ae87, true, baseOffset, baseOpenings);
    this.buildDeckOutsideBand(deckManager, 0, shape);
    // Identical scale on every level: lower each plate onto the existing wall height.
    for (let z = 1; z <= activeDeck; z++) {
      const plate = outline(z);
      const edge = deckEdgeRemainder(z, this.vesselClassId);
      this.punchStairCutawayHoles(plate, this.stairCutaways(deckManager, z).map(cut => ({ ...cut, x: cut.x - edge })));
      // Leave room for the teak finish, avoiding coplanar plate/floor flicker.
      this.shell(plate, deckElevation(z) - DECK_PLATE_THICKNESS,
        DECK_PLATE_THICKNESS - 0.01, this.tiamat ? 0xf0f4f5 : 0xd6c39d, false, deckShellOffsetX(z, this.vesselClassId),
        deckManager.getDeckCutouts(z).map(cell => ({ ...cell, x: cell.x - edge })));
      this.buildDeckOutsideBand(deckManager, z, outline(z));
    }
    if (this.tiamat) {
      for (let z = 0; z <= activeDeck; z++) {
        const plate = outline(z);
        if (z > 0) {
          this.punchStairCutawayHoles(plate, this.stairCutaways(deckManager, z));
        }
        this.shell(plate, deckElevation(z) - 0.009, 0.005, 0xffffff, false, deckOffsetX(z, this.vesselClassId), deckManager.getDeckCutouts(z));
      }
    }
    // Keep the exposed foredeck enclosed even when an upper cutaway is selected.
    this.outlineRails(shape, deckElevation(0), deckManager.getGangwayCell().x, deckManager.getWallSegments(0), baseOffset);
    for (let z = 1; z <= activeDeck; z++) {
      this.outlineRails(outline(z), deckElevation(z), null, deckManager.getWallSegments(z), deckShellOffsetX(z, this.vesselClassId), height, z);
    }
    for (let z = 0; z <= activeDeck; z++) this.balconyRails(deckManager, z);
    // The wheelhouse belongs to the top deck; lower cutaways have no bridge geometry.
    if (activeDeck === deckManager.getDeckCount() - 1) {
      if (this.tiamat) {
        buildTiamatBridge(this.hull, a, deckManager.getWidth(activeDeck), height, deckManager.getDeckCount());
      } else if (hasForwardBridge(this.vesselClassId)) {
        buildForwardBridge(this.hull, a, deckManager.getWidth(activeDeck), height, deckManager.getDeckCount());
      } else {
        buildSternBridge(this.hull, a, height, deckManager.getDeckCount());
      }
    }
    buildBowMooring(this.hull, a, width, height, baseOffset);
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

  private buildDeckOutsideBand(deck: DeckManager, z: number, shape: THREE.Shape): void {
    if (!deck.getDeckOpenings(z).length) return;
    const edge = deckEdgeRemainder(z, this.vesselClassId);
    const base = z === 0 ? 0.79 : deckElevation(z) - DECK_PLATE_THICKNESS;
    const geometry = deckOutsideBand(shape, z === 0 ? 0.06 : DECK_PLATE_THICKNESS - 0.01,
      deck.getDeckCutouts(z).map(cell => ({ ...cell, x: cell.x - edge })));
    if (!geometry.getAttribute('position').count) { geometry.dispose(); return; }
    const layout = geometry.userData.outsideBand as DeckOutsideBandLayout;
    this.outsideBands.set(z, { paths: layout.paths.map(path => path.map(p => ({ x: p.x + edge, y: -p.y }))),
      exteriorCells: layout.exteriorCells.map(p => ({ x: p.x + edge, y: p.y })) });
    geometry.rotateX(-Math.PI / 2);
    const color = this.tiamat ? 0xf0f4f5 : z === 0 ? 0xc4ae87 : 0xd6c39d;
    const material = this.assets.surface(`deck-outside-band/${color}`, () => new THREE.MeshStandardMaterial({
      color, metalness: 0.08, roughness: 0.48,
    }));
    const trim = new THREE.Mesh(geometry, material);
    trim.name = `deck-outside-band-${z}`;
    trim.position.set(deckShellOffsetX(z, this.vesselClassId), base, 0);
    trim.userData.ownedGeometry = true;
    trim.castShadow = trim.receiveShadow = true;
    this.hull.add(trim);
  }

  private outlineRails(shape: THREE.Shape, elevation: number, gateX: number | null, walls: WallSegment[], offsetX = 0, height = 0, deck = 0): void {
    const gaps = wallRailGaps(walls);
    if (this.boundDeck) {
      gaps.push(...railingRailGaps(this.boundDeck, deck));
      const edge = deckEdgeRemainder(deck, this.vesselClassId);
      for (const cell of this.boundDeck.getDeckCutouts(deck)) gaps.push({
        minX: cell.x - edge - 0.5, maxX: cell.x - edge + 0.5, minZ: cell.y - 0.5, maxZ: cell.y + 0.5,
      });
    }
    if (this.boundDeck) for (const corner of deckCorners(this.boundDeck.getWidth(deck), this.boundDeck.getHeight())) {
      // Only a built facade replaces the perimeter rail; bare corners stay one connected run.
      if (!cornerStyles(this.boundDeck, corner, deck).some(Boolean)) continue;
      gaps.push({ minX: corner.x - 0.5, maxX: corner.x + 0.5, minZ: corner.y - 0.75, maxZ: corner.y + 0.75 });
    }
    if (this.tiamat && Math.abs(elevation - deckElevation(TIAMAT_CROSSWAY.deck)) < 0.001) {
      // Both landings meet the existing wing floors without railings across their entrances.
      for (const z of [TIAMAT_STERN.wingWidth - 0.5, height - TIAMAT_STERN.wingWidth - 0.5]) {
        gaps.push({ minX: TIAMAT_CROSSWAY.minX - offsetX, maxX: TIAMAT_CROSSWAY.maxX - offsetX,
          minZ: z - 0.015, maxZ: z + 0.015 });
      }
    }
    if (gateX !== null) gaps.push({ minX: gateX - BOARDING_WIDTH / 2, maxX: gateX + BOARDING_WIDTH / 2,
      minZ: SHIP_RAIL_Z - 0.01, maxZ: SHIP_RAIL_Z + 0.01 });
    const path = shape.getPoints(32).map(p => new THREE.Vector2(p.x, -p.y));
    const runs = connectedRailRuns(path, gaps);
    const edge = deckEdgeRemainder(deck, this.vesselClassId);
    const joins = this.outsideBands.get(deck)?.paths.flatMap(points => [points[0], points[points.length - 1]])
      .map(p => new THREE.Vector2(p.x - edge, p.y)) ?? [];
    // Explicit upright ends also keep the adjoining automatic rail upright.
    if (this.boundDeck) for (const segment of this.boundDeck.getRailings(deck)) {
      if (segment.termination !== 'regular') continue;
      for (const points of railingSegments(this.boundDeck, deck, segment, shape))
        joins.push(...points.map(p => new THREE.Vector2(p.x - edge, p.y)));
    }
    // Aft terraces, Tiamat's stern canyon and the gangway retain full-height rail ends.
    const sternLimit = this.tiamat ? (deck >= TIAMAT_STERN.canyonStartDeck ? TIAMAT_STERN.canyonLength - 0.5 : -0.5)
      : sternExtension(this.deckCount, deck, undefined, this.vesselClassId) - 0.5;
    for (const run of runs) {
      const layout = railRunLayout(run, point => joins.some(join => join.distanceToSquared(point) < 1e-8) || point.x <= sternLimit || (gateX !== null
        && Math.abs(point.y - SHIP_RAIL_Z) < 1e-6 && Math.abs(point.x - gateX) <= BOARDING_WIDTH / 2 + 1e-6));
      for (let i = 1; i < layout.topRail.length; i++) {
        const from = layout.topRail[i - 1].clone().add(new THREE.Vector3(offsetX, elevation, 0));
        const to = layout.topRail[i].clone().add(new THREE.Vector3(offsetX, elevation, 0));
        this.rail(from, to, 0xd0b682);
        from.y = elevation + (from.y - elevation) / 2;
        to.y = elevation + (to.y - elevation) / 2;
        this.rail(from, to, 0xe2e4d7);
      }
      for (const point of layout.posts) {
        if (point.y < 1e-8) continue;
        const x = point.x + offsetX, z = point.z;
        this.addRailPost(this.hull, x, z, elevation, point.y);
      }
    }
  }

  private balconyRails(deck: DeckManager, z: number): void {
    const segments = balconyRailSegments(deck, z, this.outsideBands.get(z));
    if (!segments.length) return;
    const group = new THREE.Group();
    group.name = `balcony-rails-${z}`;
    group.position.set(deckOffsetX(z, this.vesselClassId), deckElevation(z), 0);
    group.userData.staticBatch = false;
    this.hull.add(group);
    group.userData.contours = this.outsideBands.get(z)?.paths;
    for (const run of railSegmentRuns(segments)) {
      for (const curve of run.curves) {
        const from = curve.getPoint(0), to = curve.getPoint(1);
        for (const [height, color] of [[RAIL_HEIGHT, 0xd0b682], [RAIL_MID_HEIGHT, 0xe2e4d7]]) {
          this.rail(new THREE.Vector3(from.x, height, from.y), new THREE.Vector3(to.x, height, to.y), color, group);
        }
      }
      const points = run.getSpacedPoints(Math.max(1, Math.ceil(run.getLength() / RAIL_POST_SPACING)));
      for (let i = 1; i < run.curves.length; i++) {
        if (run.curves[i - 1].getTangent(1).dot(run.curves[i].getTangent(0)) < 0.98) points.push(run.curves[i].getPoint(0));
      }
      for (const point of points) this.addRailPost(group, point.x, point.y, 0, RAIL_HEIGHT);
    }
    this.assets.batch(group);
  }

  private addRailPost(parent: THREE.Group, x: number, z: number, elevation: number, height: number): void {
    const key = `${Math.round((x + parent.position.x) * 1e6)},${Math.round((z + parent.position.z) * 1e6)},${Math.round((elevation + parent.position.y) * 1e6)}`;
    if (this.hullRailPosts.has(key)) return;
    this.hullRailPosts.add(key);
    this.assets.box(parent, x, elevation + (height - 0.02) / 2, z, RAIL_POST_THICKNESS, height + 0.02, RAIL_POST_THICKNESS, 0xe2e4d7, 0.35);
  }

  private rail(from: THREE.Vector3, to: THREE.Vector3, color: number, parent: THREE.Object3D = this.hull): void {
    const direction = to.clone().sub(from), midpoint = from.clone().add(to).multiplyScalar(0.5);
    const rail = this.assets.box(parent, midpoint.x, midpoint.y, midpoint.z,
      direction.length() + RAIL_POST_THICKNESS, RAIL_THICKNESS, RAIL_THICKNESS, color, 0.35);
    rail.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), direction.normalize());
  }

  redrawWalls(deck: DeckManager): void {
    this.bindDeckQueries(deck);
    this.prepareHullView(deck);
    // A facade edit also changes the fitted floor and rim immediately.
    this.buildFloor(deck);
    this.activeGlazing = this.glazingInFrame(deck.getWallSegments(), deck.getActiveDeck());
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
      const allSegments = deck.getWallSegments(z);
      const curves = resolvedWallCurves(deck, z);
      const segments = [...allSegments.filter(segment => {
        if (segment.shape === 'curved') return false;
        const curve = curves.find(wall => wall.x === segment.x && wall.y === segment.y);
        return !curve || segment.edge !== curve.edge && segment.edge !== (curve.edge + 3) % 4;
      }), ...curves];
      const facade = new THREE.Group();
      facade.name = `deck-facade-${z}`;
      facade.userData.deck = z;
      facade.position.x = deckEdgeRemainder(z, this.vesselClassId);
      level.add(facade);
      const exterior = (segment: EdgeCell) => this.isExteriorWall(segment, z);
      // Both batches must see every pane, expressed in their own parent frame.
      const glazing = this.glazingInFrame(segments, z);
      const facadeGlazing = this.glazingInFrame(segments, z, facade.position.x);
      this.wallRun(level, segments.filter(segment => !exterior(segment)), false, false, undefined, glazing);
      this.wallRun(facade, segments.filter(exterior), false, false, undefined, facadeGlazing);
      for (const segment of deck.getDoorSegments(z)) this.wall(exterior(segment) ? facade : level, segment,
        true, false, undefined, undefined, exterior(segment) ? facadeGlazing : glazing);
      const railings = new THREE.Group();
      railings.name = `placed-railings-${z}`;
      railings.userData.staticBatch = false;
      level.add(railings);
      buildPlacedRailings(railings, this.assets, deck, z, deck.getRailings(z));
      this.assets.batch(level);
    }
    this.showDecks(this.walls, deck.getActiveDeck());
  }

  private isExteriorWall(segment: EdgeCell, z: number): boolean {
    if (segment.shape === 'curved') {
      const corner = this.boundDeck && deckCorner(this.boundDeck.getWidth(z), this.boundDeck.getHeight(), segment.x, segment.y);
      const direction = curvedWallCorner(segment);
      return Boolean(corner && corner.inwardX === direction.inwardX && corner.inwardY === direction.inwardY);
    }
    return Boolean(this.boundDeck && (segment.edge === 0 && segment.y === 0 && segment.x < this.boundDeck.getWidth(z)
      || segment.edge === 1 && segment.x === this.boundDeck.getWidth(z) - 1
      || segment.edge === 2 && segment.y === this.boundDeck.getHeight() - 1 && segment.x < this.boundDeck.getWidth(z)
      || segment.edge === 3 && segment.x === 0));
  }

  /** Glass placement follows the facade; partitions stay on the construction grid. */
  private glazingInFrame(segments: EdgeCell[], z: number, offsetX = 0): EdgeCell[] {
    const remainder = deckEdgeRemainder(z, this.vesselClassId);
    return segments.filter(segment => segment.shape !== 'curved' && isSlantedWall(segment.style)).map(segment => ({ ...segment,
      x: segment.x + (this.isExteriorWall(segment, z) ? remainder : 0) - offsetX,
    }));
  }

  private curvesInFrame(z: number, offsetX = 0, extra: EdgeCell[] = []): EdgeCell[] {
    const curves = new Map<string, EdgeCell>();
    for (const curve of this.boundDeck ? resolvedWallCurves(this.boundDeck, z, extra) : extra) if (curve.shape === 'curved')
      curves.set(`${curve.x},${curve.y}`, { ...curve, x: curve.x
        + (this.isExteriorWall(curve, z) ? deckEdgeRemainder(z, this.vesselClassId) : 0) - offsetX });
    return [...curves.values()];
  }

  private wallRun(parent: THREE.Group, segments: EdgeCell[], door = false, ghost = false, color = 0x70d5c5,
    glazing: EdgeCell[] = segments): void {
    const keys = new Set(segments.filter((s) => s.shape !== 'curved' && isSlantedWall(s.style)).map((s) => `${s.x},${s.y},${s.edge}`));
    if (ghost) glazing = [...this.activeGlazing, ...this.glazingInFrame(segments, this.activeDeck)];
    for (const segment of segments) {
      if (segment.shape === 'curved') {
        const corner = curvedWallCorner(segment);
        if (ghost && this.isExteriorWall(segment, this.activeDeck)) corner.x += deckEdgeRemainder(this.activeDeck, this.vesselClassId);
        const firstChild = parent.children.length;
        buildCornerPiece(parent, this.assets, this.panels, corner, curvedWallStyles(segment));
        if (ghost) parent.children[firstChild]?.traverse(object => {
          if (object instanceof THREE.Mesh) object.material = this.transparent(color, 0.52);
        });
        continue;
      }
      const ends = slantedPanelEnds(segment, keys);
      const join = this.boundDeck ? cornerPanelJoin(this.boundDeck, segment, Number(parent.userData.deck ?? this.activeDeck), ends)
        : { ends, cuts: [] };
      this.wall(parent, segment, door, ghost, color, join.ends, glazing, segments.filter(s => s.shape === 'curved'));
    }
  }

  private wall(parent: THREE.Group, segment: EdgeCell, door = false, ghost = false, ghostColor = 0x70d5c5,
    ends?: PanelEnds, glazing: EdgeCell[] = [], previewCurves: EdgeCell[] = []): void {
    const x = segment.x + (segment.edge === 1 ? 0.5 : segment.edge === 3 ? -0.5 : 0);
    const z = segment.y + (segment.edge === 2 ? 0.5 : segment.edge === 0 ? -0.5 : 0);
    const zDeck = Number(parent.userData.deck ?? this.activeDeck);
    const group = new THREE.Group();
    group.position.set(x, 0, z);
    const remainder = deckEdgeRemainder(zDeck, this.vesselClassId);
    const exterior = this.boundDeck && this.isExteriorWall(segment, zDeck);
    if (ghost && this.boundDeck && exterior) group.position.x += remainder;
    group.rotation.y = [Math.PI, Math.PI / 2, 0, -Math.PI / 2][segment.edge];
    parent.add(group);
    const a = this.assets;
    if (door) {
      for (const dx of [-0.4, 0.4]) a.box(group, dx, 0.38, 0, 0.19, 0.76, 0.09, 0xe7e3cf);
      a.box(group, 0, 0.77, 0, 1.02, 0.12, 0.11, 0xd3b87b);
      a.box(group, 0, 0.02, 0, 0.58, 0.035, 0.12, 0x66a699);
    } else this.panels.build(group, segment.style ?? 'solid', ends);
    const placedSegment = { ...segment, x: segment.x + group.position.x - x };
    const curves = this.curvesInFrame(zDeck, parent.name.startsWith('deck-facade-') ? parent.position.x : 0, previewCurves);
    const joinCuts = this.boundDeck ? cornerPanelJoin(this.boundDeck, placedSegment, zDeck,
      ends ?? { left: true, right: true }, curves).cuts : [];
    const endStripCuts: THREE.Plane[] = [];
    if (this.boundDeck && deckEdgeRemainder(zDeck, this.vesselClassId) > 0
      && (segment.edge === 0 || segment.edge === 2)) {
      if (segment.x === 0) {
        endStripCuts.push(new THREE.Plane(new THREE.Vector3(exterior ? 1 : -1, 0, 0),
          (exterior ? -1 : 1) * placedSegment.x));
      } else if (segment.x === this.boundDeck.getWidth(zDeck)) {
        endStripCuts.push(new THREE.Plane(new THREE.Vector3(1, 0, 0), -placedSegment.x));
      }
    }
    trimWallMeshes(group, [...slantedWallCuts(placedSegment, glazing), ...joinCuts, ...endStripCuts]);
    for (const curve of curves) {
      const corner = curvedWallCorner(curve), styles = curvedWallStyles(curve);
      trimWallAtCurve(group, corner, cornerTopShift(corner, styles), curve.style === undefined || curve.style === 'solid' || curve.style === 'slanted_solid' || isWindowWall(curve.style));
    }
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
      if (this.boundDeck && !this.boundDeck.isWalkableCell(x, y, this.activeDeck)) continue;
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
      furniture.name = 'furniture-preview';
      this.preview.add(furniture);
      const blockedCells = new Set([...this.slantedGlassCells,
        ...walls.filter(wall => isSlantedWall(wall.style) || wall.shape === 'curved').map(wall => `${this.activeDeck}:${wall.x},${wall.y}`)]);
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
        else if (isSwimmingPool(type)) this.models.buildPool(furniture, placement.cells, connections, poolShapeForType(type));
        else if (type === 'beach_pool') this.models.buildBeachPool(furniture, placement.cells, placement.rotation);
        else if (type === 'flowrider') this.models.buildFlowRider(furniture, placement.cells, placement.rotation);
        else {
          const preview = new Set(placement.cells.map((c) => `${c.x},${c.y}`));
          this.stampRoomProps(furniture, type, layoutCells, this.activeDeck, seedBase, placement.rotation, preview, blockedCells);
        }
      }
      furniture.traverse((object) => {
        if (!(object instanceof THREE.Mesh) || !(object.material instanceof THREE.MeshStandardMaterial
          || object.material instanceof THREE.ShaderMaterial)) return;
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
          if (ghost instanceof THREE.ShaderMaterial) {
            ghost.fragmentShader = ghost.fragmentShader.replace('gl_FragColor=vec4(color,1.0)', 'gl_FragColor=vec4(color,0.5)');
          }
          this.ghostMaterials.set(object.material, ghost);
        }
        object.material = ghost;
      });
      this.assets.batch(furniture);
      furniture.traverse((object) => {
        object.castShadow = false;
        object.renderOrder = 6 + (object instanceof THREE.Mesh && !Array.isArray(object.material) ? object.material.userData.renderOrder ?? 0 : 0);
      });
    }
  }

  select(cell: { x: number; y: number } | null): void {
    this.assets.clear(this.selection);
    this.selection.position.x = this.forwardOffset;
    if (!cell) return;
    this.cell(this.selection, cell.x, cell.y, 0xffd475, 0.38, this.elevation + 0.055);
    const room = this.activeRooms.find(room => room.z === this.activeDeck
      && room.cells.some(c => c.x === cell.x && c.y === cell.y));
    if (!room) return;

    const occupied = new Set(room.cells.map(c => `${c.x},${c.y}`));
    const vertices: number[] = [];
    for (const c of room.cells) {
      const corner = this.boundDeck && deckCorner(this.boundDeck.getWidth(this.activeDeck), this.boundDeck.getHeight(), c.x, c.y);
      const polygon = corner ? cornerFloor(corner) : [
        { x: c.x - 0.5, y: c.y - 0.5 }, { x: c.x + 0.5, y: c.y - 0.5 },
        { x: c.x + 0.5, y: c.y + 0.5 }, { x: c.x - 0.5, y: c.y + 0.5 },
      ];
      for (let i = 0; i < polygon.length; i++) {
        const a = polygon[i], b = polygon[(i + 1) % polygon.length];
        // Shared tile edges stay invisible; curved deck corners follow the floor.
        if (a.x === b.x && occupied.has(`${c.x + Math.sign(a.x - c.x)},${c.y}`)) continue;
        if (a.y === b.y && occupied.has(`${c.x},${c.y + Math.sign(a.y - c.y)}`)) continue;
        vertices.push(a.x, this.elevation + 0.065, a.y, b.x, this.elevation + 0.065, b.y);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    const material = this.assets.surface('selected-room-border', () => new THREE.LineBasicMaterial({
      color: 0xa6ddff, transparent: true, opacity: 0.55, depthTest: false, depthWrite: false, toneMapped: false,
    }));
    const border = new THREE.LineSegments(geometry, material);
    border.name = 'selected-room-border';
    border.userData.ownedGeometry = true;
    border.renderOrder = 7;
    this.selection.add(border);
  }

  highlightRailings(railings: RailingSegment[], demolish = false): void {
    this.highlight([]);
    if (this.boundDeck) buildPlacedRailings(this.preview, this.assets, this.boundDeck, this.activeDeck,
      railings, demolish ? 0xf27765 : 0x70d5c5);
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
    const corner = this.boundDeck && deckCorner(this.boundDeck.getWidth(this.activeDeck), this.boundDeck.getHeight(), x, z);
    const geometry = corner ? new THREE.ShapeGeometry(new THREE.Shape(cornerFloor(corner)
      .map(p => new THREE.Vector2(p.x - x, -(p.y - z))))).rotateX(-Math.PI / 2) : this.floorGeometry;
    const mesh = new THREE.Mesh(geometry, this.transparent(color, alpha));
    if (corner) mesh.userData.ownedGeometry = true;
    mesh.position.set(x, y, z);
    mesh.scale.setScalar(0.975);
    mesh.renderOrder = 5;
    parent.add(mesh);
    return mesh;
  }

  dispose(): void {
    this.shipLighting.dispose();
    this.navigationLights.dispose();
    this.showStages.clear();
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
