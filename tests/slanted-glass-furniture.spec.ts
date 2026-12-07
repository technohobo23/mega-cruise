import { expect, test } from '@playwright/test';
import * as THREE from 'three';
import { DeckManager, type WallEdge, type WallStyle } from '@/core/DeckManager';
import type { RoomInstance } from '@/sim/types';
import { ShipRenderer } from '@/systems/ShipRenderer';
import { ThreeAssets } from '@/systems/ThreeAssets';

/** These geometry checks do not need the DOM canvas used to paint deck textures. */
class GeometryAssets extends ThreeAssets {
  override surface<T extends THREE.Material>(key: string, create: () => T): T {
    return key.startsWith('deck/') || key.startsWith('casino/art/')
      ? super.surface<THREE.Material>(key, () => new THREE.MeshStandardMaterial()) as T
      : super.surface(key, create);
  }
}

test('slanted glass clears only its own furniture square on every edge and deck, including style replacement', () => {
  const deck = new DeckManager(10, 6, 2);
  deck.clearAllWallsAndDoors();
  const assets = new GeometryAssets(), renderer = new ShipRenderer(new THREE.Scene(), assets);
  const rooms: RoomInstance[] = [0, 1].map(z => ({ id: `room-${z}`, code: `${z + 1}A`, typeId: 'bunk',
    x: 3, y: 2, z, rotation: 1, cells: [{ x: 3, y: 2 }, { x: 4, y: 2, rotation: 3 }, { x: 5, y: 2 }],
    cleanliness: 100, broken: false }));
  const original = structuredClone(rooms);
  const refresh = () => renderer.redrawRooms(deck, { rooms });
  const prop = (name: string, z: number) => renderer.root.getObjectByName(`deck-rooms-${z}`)!.getObjectByName(name);
  try {
    for (const z of [0, 1]) for (const edge of [0, 1, 2, 3] as WallEdge[]) {
      for (const style of ['glass', 'slanted_glass', 'tinted_glass', 'slanted_tinted_glass', 'solid'] as WallStyle[]) {
        deck.addWall(4, 2, edge, z, style);
        refresh();
        const blocked = style.startsWith('slanted_');
        expect(Boolean(prop('cabin-vanity-bunk', z))).toBe(!blocked);
        expect(prop('cabin-interior-bunk', z)).toBeDefined();
        expect(prop('cabin-lounge-bunk', z)).toBeDefined();
        expect(prop('cabin-vanity-bunk', 1 - z)).toBeDefined();
      }
      deck.toggleWall(4, 2, edge, z);
      refresh();
      expect(prop('cabin-vanity-bunk', z)).toBeDefined();
    }
    expect(rooms).toEqual(original);
  } finally { renderer.dispose(); assets.dispose(); }
});

test('slanted glass suppresses complete furniture stamps in existing rooms and placement previews, even on a single tile', () => {
  const deck = new DeckManager(10, 6, 1);
  deck.clearAllWallsAndDoors();
  const assets = new GeometryAssets(), renderer = new ShipRenderer(new THREE.Scene(), assets);
  const room: RoomInstance = { id: 'room-1', code: '1A', typeId: 'bunk', x: 3, y: 2, z: 0,
    cells: [{ x: 3, y: 2, rotation: 2 }], cleanliness: 100, broken: false };
  try {
    for (const typeId of ['bunk', 'staff_cabin', 'cabin', 'deluxe_cabin', 'snack', 'blackjack', 'toilet'] as const) {
      room.typeId = typeId;
      deck.addWall(3, 2, 0, 0, 'glass');
      renderer.redrawRooms(deck, { rooms: [room] });
      const group = () => renderer.root.getObjectByName('deck-rooms-0')!;
      const stampCount = () => group().children.filter(child => child instanceof THREE.Group).length;
      expect(stampCount()).toBeGreaterThan(0);
      renderer.highlight([], [], false, [{ typeId, rotation: 3, cells: room.cells }]);
      expect(renderer.root.getObjectByName('furniture-preview')!.children.length).toBeGreaterThan(0);
      renderer.highlight([], [{ x: 3, y: 2, edge: 0, style: 'slanted_glass' }], false,
        [{ typeId, rotation: 3, cells: room.cells }]);
      expect(renderer.root.getObjectByName('furniture-preview')!.children).toHaveLength(0);
      deck.addWall(3, 2, 0, 0, 'slanted_tinted_glass');
      renderer.redrawRooms(deck, { rooms: [room] });
      expect(stampCount()).toBe(0);
      renderer.highlight([], [], false, [{ typeId, rotation: 3, cells: room.cells }]);
      expect(renderer.root.getObjectByName('furniture-preview')!.children).toHaveLength(0);
    }
  } finally { renderer.dispose(); assets.dispose(); }
});
