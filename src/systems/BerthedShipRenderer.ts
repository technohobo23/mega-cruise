import * as THREE from 'three';
import { DeckManager, type SavedWallSegment } from '@/core/DeckManager';
import type { OwnedShip, RoomTypeId } from '@/sim/types';
import { ShipRenderer } from '@/systems/ShipRenderer';
import { ThreeAssets } from '@/systems/ThreeAssets';

type ExteriorLayout = { walls: SavedWallSegment[]; doors: ReturnType<DeckManager['exportAllDoors']>;
  lights?: ReturnType<DeckManager['getLights']>;
  railings?: ReturnType<DeckManager['exportAllRailings']>;
  deckOpenings?: ReturnType<DeckManager['exportDeckOpenings']> };
const OUTDOOR_ROOMS = new Set<RoomTypeId>(['waterslide', 'flowrider', 'swimming_pool', 'square_pool', 'beach_pool', 'pool', 'cabana', 'changing_room']);

/** Actual ship exteriors, with interiors and construction details omitted while berthed. */
export class BerthedShipRenderer {
  readonly root: THREE.Group;
  private readonly renderer: ShipRenderer;
  private signature = '';

  constructor(scene: THREE.Scene, assets: ThreeAssets) {
    this.renderer = new ShipRenderer(scene, assets, true);
    this.root = this.renderer.root;
  }

  redraw(ship: OwnedShip, layout?: ExteriorLayout): void {
    this.renderer.setFlag(ship.activeFlag);
    const { hullWidth: width, hullHeight: height, deckCount: decks, vesselClassId: vessel } = ship;
    const rooms = ship.rooms.filter(room => room.z === decks - 1 && OUTDOOR_ROOMS.has(room.typeId));
    const signature = JSON.stringify([vessel, width, height, decks, layout?.walls, layout?.doors, layout?.deckOpenings, layout?.railings, layout?.lights,
      rooms.map(room => [room.id, room.typeId, room.rotation, room.cells])]);
    if (signature === this.signature) return;
    this.signature = signature;
    const deck = new DeckManager(width, height, decks, vessel);
    if (layout) deck.importAllWalls(width, height, decks, layout.walls, layout.doors);
    deck.importDeckOpenings(layout?.deckOpenings);
    deck.importRailings(layout?.railings);
    deck.importLights(layout?.lights);
    deck.setActiveDeck(decks - 1);
    this.renderer.redraw(deck, { vesselClassId: vessel, rooms, phase: 'drydock', activeFlag: ship.activeFlag });
  }

  dispose(): void { this.renderer.dispose(); }
  updateLighting(timeOfDay: number): void { this.renderer.updateLighting(timeOfDay); }
}
