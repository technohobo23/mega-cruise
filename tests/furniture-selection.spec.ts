import { expect, test } from '@playwright/test';
import * as THREE from 'three';
import { DeckManager, type WallEdge } from '@/core/DeckManager';
import { GameSim } from '@/sim/GameSim';
import { ROOM_CATALOG } from '@/sim/data/catalog';
import type { RoomInstance, RoomTypeId } from '@/sim/types';
import { furnitureKind, planRoomProps } from '@/systems/FurnitureOrientation';
import { ShipRenderer } from '@/systems/ShipRenderer';
import { deckElevation, ThreeAssets } from '@/systems/ThreeAssets';

class GeometryAssets extends ThreeAssets {
  override surface<T extends THREE.Material>(key: string, create: () => T): T {
    return key.startsWith('deck/') || key.startsWith('casino/art/')
      ? super.surface<THREE.Material>(key, () => new THREE.MeshStandardMaterial()) as T
      : super.surface(key, create);
  }
}

function room(typeId: RoomTypeId, z = 0): RoomInstance {
  return { id: 'room-1', code: '1A', typeId, rotation: 2, x: 3, y: 2, z,
    cells: Array.from({ length: 6 }, (_, i) => ({ x: 3 + i % 3, y: 2 + Math.floor(i / 3) })),
    cleanliness: 100, broken: false };
}

function props(renderer: ShipRenderer, z = 0) {
  return renderer.root.getObjectByName(`deck-rooms-${z}`)!.children.filter(prop => prop.userData.furnitureCell);
}

const furnishedTypes = (Object.keys(ROOM_CATALOG) as RoomTypeId[])
  .filter(type => furnitureKind(type) !== 'none' && !ROOM_CATALOG[type].fixedFootprint);

for (const typeId of furnishedTypes) test(`${typeId}: every multi-space furniture variant rotates independently and persists`, () => {
  const deck = new DeckManager(10, 6, 1);
  const assets = new GeometryAssets(), renderer = new ShipRenderer(new THREE.Scene(), assets);
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {},
    onRoomsChanged: () => renderer.redrawRooms(deck, sim.getSnapshot()) });
  try {
    sim.importSaveData({ ...sim.exportSaveData(), rooms: [room(typeId)], nextRoomSeq: 2 });
    renderer.redrawRooms(deck, sim.getSnapshot());
    const originals = props(renderer).map(prop => ({ cell: prop.userData.furnitureCell, rotation: prop.rotation.y,
      position: prop.position.toArray(), variant: prop.userData.furnitureVariant, module: prop.name }));
    expect(originals.length).toBeGreaterThan(1);
    for (const selected of originals) {
      const before = structuredClone(sim.getSnapshot().rooms[0]);
      const orientations = props(renderer).map(prop => prop.rotation.y);
      expect(sim.rotateFurniture(before.id, selected.cell.x, selected.cell.y).ok).toBe(true);
      const current = props(renderer);
      expect(current.length).toBe(originals.length);
      current.forEach((prop, index) => {
        const original = originals[index];
        expect(prop.position.toArray()).toEqual(original.position);
        expect(prop.userData.furnitureVariant).toBe(original.variant);
        expect(prop.name).toBe(original.module);
        const expected = orientations[index] - (original === selected ? Math.PI / 2 : 0);
        const delta = prop.rotation.y - expected;
        expect(Math.cos(delta)).toBeCloseTo(1);
        expect(Math.sin(delta)).toBeCloseTo(0);
      });
      const after = sim.getSnapshot().rooms[0];
      expect(after.rotation).toBe(before.rotation);
      expect(after.cells).toEqual(before.cells.map(cell => cell.x === selected.cell.x && cell.y === selected.cell.y
        ? { ...cell, rotation: ((cell.rotation ?? before.rotation ?? 0) + 1) % 4 } : cell));
    }
    const stored = structuredClone(sim.getSnapshot().rooms[0]);
    const restored = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
    expect(restored.importSaveData(JSON.parse(JSON.stringify(sim.exportSaveData())))).toBe(true);
    expect(restored.getSnapshot().rooms[0]).toEqual(stored);
  } finally { renderer.dispose(); assets.dispose(); }
});

test('raised furniture selects its own cell after batching, deck changes and moving the ship', () => {
  const deck = new DeckManager(10, 6, 2);
  const assets = new GeometryAssets(), renderer = new ShipRenderer(new THREE.Scene(), assets);
  const rooms = [room('slots'), room('slots', 1)];
  rooms[1].id = 'room-2';
  try {
    renderer.redrawRooms(deck, { rooms });
    renderer.root.position.set(24, 0, -17);
    renderer.root.updateWorldMatrix(true, true);
    for (const z of [0, 1]) {
      const prop = props(renderer, z)[0];
      const cell = prop.userData.furnitureCell;
      const top = prop.localToWorld(new THREE.Vector3(0.213, 0.5, -0.3));
      const ray = new THREE.Ray(top.clone().add(new THREE.Vector3(5, 3, -5)),
        new THREE.Vector3(-5, -3, 5).normalize());
      const floor = ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -deckElevation(z)), new THREE.Vector3())!;
      expect(floor.distanceTo(top)).toBeGreaterThan(0.5);
      expect(renderer.pickFurniture(ray, z)).toEqual(cell);
    }
    const topOnly = props(renderer, 1)[0];
    const top = topOnly.localToWorld(new THREE.Vector3(0.213, 0.5, -0.3));
    const upward = new THREE.Ray(top.clone().add(new THREE.Vector3(0, -0.1, 0)), new THREE.Vector3(0, 1, 0));
    expect(renderer.pickFurniture(upward, 0)).toBeNull();
    renderer.redrawRooms(deck, { rooms: [] });
    expect(renderer.pickFurniture(upward, 1)).toBeNull();
  } finally { renderer.dispose(); assets.dispose(); }
});

test('multi-space bathroom doors retain stalls and sinks on every side and fixtures remain independently rotatable', () => {
  for (const [width, height] of [[1, 2], [2, 2], [3, 2]]) {
    const cells: RoomInstance['cells'] = Array.from({ length: width * height }, (_, i) => ({ x: 3 + i % width, y: 2 + Math.floor(i / width) }));
    const original = planRoomProps('toilet', cells, () => [], 'toilet');
    for (const selected of original) for (const edge of [0, 1, 2, 3] as WallEdge[]) for (const replaceWall of [false, true]) {
      const deck = new DeckManager(10, 6, 1);
      const assets = new GeometryAssets(), renderer = new ShipRenderer(new THREE.Scene(), assets);
      const bathroom = { ...room('toilet'), rotation: 0 as const, cells: cells.map(cell => ({ ...cell })) };
      const before = structuredClone(bathroom);
      try {
        if (replaceWall) deck.addWall(selected.cell.x, selected.cell.y, edge);
        renderer.redrawRooms(deck, { rooms: [bathroom] });
        const fixtures = () => props(renderer).map(prop => ({ cell: prop.userData.furnitureCell, variant: prop.userData.furnitureVariant }));
        const initial = fixtures();
        expect(initial.some(prop => prop.variant === 'toilet_stall')).toBe(true);
        deck.toggleDoor(selected.cell.x, selected.cell.y, edge);
        renderer.redrawRooms(deck, { rooms: [bathroom] });
        expect(fixtures()).toEqual(initial);
        expect(bathroom).toEqual(before);
        const target = props(renderer).find(prop => prop.userData.furnitureCell.x === selected.cell.x && prop.userData.furnitureCell.y === selected.cell.y);
        if (target) {
          const rotation = target.rotation.y;
          bathroom.cells.find(cell => cell.x === selected.cell.x && cell.y === selected.cell.y)!.rotation = 1;
          renderer.redrawRooms(deck, { rooms: [bathroom] });
          const turned = props(renderer).find(prop => prop.userData.furnitureCell.x === selected.cell.x && prop.userData.furnitureCell.y === selected.cell.y)!;
          expect(Math.sin(turned.rotation.y - rotation)).toBeCloseTo(-1);
        }
      } finally { renderer.dispose(); assets.dispose(); }
    }
  }
});
