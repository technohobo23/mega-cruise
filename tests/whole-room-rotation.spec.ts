import { expect, test } from '@playwright/test';
import * as THREE from 'three';
import { DeckManager } from '@/core/DeckManager';
import { GameSim } from '@/sim/GameSim';
import { ROOM_CATALOG } from '@/sim/data/catalog';
import type { RoomInstance, RoomTypeId } from '@/sim/types';
import { furnitureKind } from '@/systems/FurnitureOrientation';
import { ShipRenderer } from '@/systems/ShipRenderer';
import { ThreeAssets } from '@/systems/ThreeAssets';

class GeometryAssets extends ThreeAssets {
  override surface<T extends THREE.Material>(key: string, create: () => T): T {
    return key.startsWith('deck/') || key.startsWith('casino/art/')
      ? super.surface<THREE.Material>(key, () => new THREE.MeshStandardMaterial()) as T
      : super.surface(key, create);
  }
}

const furnishedTypes = (Object.keys(ROOM_CATALOG) as RoomTypeId[])
  .filter(type => furnitureKind(type) !== 'none' && !ROOM_CATALOG[type].fixedFootprint);

for (const type of furnishedTypes) test(`${type}: rotating all room contents preserves irregular footprints, walls, doors and neighboring rooms`, () => {
  const deck = new DeckManager(10, 6, 1), assets = new GeometryAssets();
  deck.clearAllWallsAndDoors();
  deck.addWall(3, 1, 0, 0, 'window_wall');
  deck.addWall(2, 1, 1, 0, 'glass');
  deck.toggleDoor(5, 1, 0, 0);
  const renderer = new ShipRenderer(new THREE.Scene(), assets);
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {},
    onRoomsChanged: () => renderer.redrawRooms(deck, sim.getSnapshot()) });
  const room: RoomInstance = { id: 'room-1', code: '1A', typeId: type, x: 3, y: 1, z: 0, rotation: 2,
    cells: [{ x: 3, y: 1 }, { x: 4, y: 1, rotation: 3 }, { x: 5, y: 1 }, { x: 3, y: 2 }, { x: 4, y: 2 }],
    cleanliness: 71, broken: false };
  const neighbor: RoomInstance = { ...room, id: 'room-2', typeId: 'bunk', x: 3, y: 3, cells: [{ x: 3, y: 3 }] };
  const props = () => renderer.root.getObjectByName('deck-rooms-0')!.children
    .filter(prop => prop.userData.furnitureCell).map(prop => ({ name: prop.name,
      cell: prop.userData.furnitureCell, position: prop.position.toArray(), rotation: prop.rotation.y }));
  try {
    sim.importSaveData({ ...sim.exportSaveData(), rooms: [room, neighbor], nextRoomSeq: 3 });
    renderer.redrawRooms(deck, sim.getSnapshot());
    const before = structuredClone(sim.getSnapshot().rooms[0]), originalProps = props();
    const walls = deck.exportAllWalls(), doors = deck.exportAllDoors(), revision = deck.getLayoutRevision();
    const funds = sim.getSnapshot().funds;
    for (let turn = 1; turn <= 4; turn++) {
      expect(sim.rotateRoomContents(room.id)).toEqual({ ok: true });
      const current = sim.getSnapshot().rooms[0];
      expect(current).toEqual({ ...before, rotation: (2 + turn) % 4,
        cells: before.cells.map(cell => ({ ...cell,
          ...(cell.rotation === undefined ? {} : { rotation: (cell.rotation + turn) % 4 }) })) });
      expect(sim.getSnapshot().rooms[1]).toEqual(neighbor);
      expect(sim.getSnapshot().funds).toBe(funds);
      expect(deck.exportAllWalls()).toEqual(walls);
      expect(deck.exportAllDoors()).toEqual(doors);
      expect(deck.getLayoutRevision()).toBe(revision);
      if (type !== 'show_lounge' && type !== 'theater') {
        const after = props();
        expect(after).toHaveLength(originalProps.length);
        after.forEach((prop, index) => {
          expect(prop.position).toEqual(originalProps[index].position);
          expect(prop.cell).toEqual(originalProps[index].cell);
          const own = before.cells.some(cell => cell.x === prop.cell.x && cell.y === prop.cell.y);
          const expected = originalProps[index].rotation - (own ? turn * Math.PI / 2 : 0);
          expect(Math.cos(prop.rotation - expected)).toBeCloseTo(1);
          expect(Math.sin(prop.rotation - expected)).toBeCloseTo(0);
        });
      }
    }
    expect(props()).toEqual(originalProps);
    const restored = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
    expect(restored.importSaveData(JSON.parse(JSON.stringify(sim.exportSaveData())))).toBe(true);
    expect(restored.getSnapshot().rooms).toEqual(sim.getSnapshot().rooms);
  } finally { renderer.dispose(); assets.dispose(); }
});

test('room-content rotation rejects fixed attractions, missing rooms and sailing without changing the layout', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  expect(sim.placeRoom('bunk', 0, 1, 0).ok).toBe(true);
  expect(sim.rotateRoomContents('missing').ok).toBe(false);
  const before = structuredClone(sim.exportSaveData());
  expect(sim.startVoyage().ok).toBe(true);
  const sailing = structuredClone(sim.exportSaveData());
  expect(sim.rotateRoomContents(sim.getRoomAt(0, 1, 0)!.id).ok).toBe(false);
  expect(sim.exportSaveData()).toEqual(sailing);
  const attraction = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  attraction.importSaveData({ ...before, vesselClassId: 'party_ferry', hullWidth: 14, hullHeight: 9,
    rooms: [{ id: 'park', code: '1B', typeId: 'waterslide', x: 1, y: 1, z: 0, rotation: 0,
      cells: Array.from({ length: 30 }, (_, index) => ({ x: 1 + index % 5, y: 1 + Math.floor(index / 5) })),
      cleanliness: 100, broken: false }] });
  const park = structuredClone(attraction.exportSaveData());
  expect(attraction.rotateRoomContents('park').ok).toBe(false);
  expect(attraction.exportSaveData()).toEqual(park);
});
