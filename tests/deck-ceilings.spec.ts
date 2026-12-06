import { test, expect } from '@playwright/test';
import { DeckManager } from '@/core/DeckManager';
import type { RoomInstance } from '@/sim/types';

function sealRect(deck: DeckManager, x0: number, y0: number, x1: number, y1: number, z = 0): void {
  for (let x = x0; x <= x1; x++) {
    deck.addWall(x, y0, 0, z);
    deck.addWall(x, y1, 2, z);
  }
  for (let y = y0; y <= y1; y++) {
    deck.addWall(x0, y, 3, z);
    deck.addWall(x1, y, 1, z);
  }
  // Punch a door into the aft wall so the room is walls+doors enclosed.
  deck.toggleDoor(x0 + Math.floor((x1 - x0) / 2), y1, 2, z);
}

function room(id: string, z: number, cells: { x: number; y: number }[], typeId: RoomInstance['typeId'] = 'cabin'): RoomInstance {
  return {
    id, code: id, typeId, x: cells[0].x, y: cells[0].y, z, cells,
    cleanliness: 100, broken: false,
  };
}

/** Mirrors ShipRenderer.showCeilingDecks visibility. */
function ceilingVisible(z: number, activeDeck: number, showAllCeilings: boolean): boolean {
  return showAllCeilings ? z <= activeDeck : z < activeDeck;
}

test('isRoomEnclosed requires a full wall/door perimeter', () => {
  const deck = new DeckManager(10, 6, 2);
  const cells = [{ x: 2, y: 2 }, { x: 3, y: 2 }, { x: 2, y: 3 }, { x: 3, y: 3 }];
  expect(deck.isRoomEnclosed(cells, 0)).toBe(false);

  sealRect(deck, 2, 2, 3, 3, 0);
  expect(deck.isRoomEnclosed(cells, 0)).toBe(true);

  // Open one exterior edge → open-air.
  deck.toggleWall(2, 2, 0, 0);
  expect(deck.hasBarrier(2, 2, 0, 0)).toBe(false);
  expect(deck.isRoomEnclosed(cells, 0)).toBe(false);
});

test('ceiling eligibility skips open-air rooms; visibility defaults to lower decks only', () => {
  const deck = new DeckManager(10, 6, 3);
  sealRect(deck, 1, 1, 2, 2, 0);
  sealRect(deck, 1, 1, 2, 2, 1);
  sealRect(deck, 1, 1, 2, 2, 2);

  const rooms = [
    room('d0', 0, [{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 1, y: 2 }, { x: 2, y: 2 }]),
    room('d1', 1, [{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 1, y: 2 }, { x: 2, y: 2 }]),
    room('d2', 2, [{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 1, y: 2 }, { x: 2, y: 2 }]),
    room('pool', 2, [{ x: 5, y: 1 }, { x: 6, y: 1 }], 'swimming_pool'),
  ];

  const enclosed = rooms.filter((r) => deck.isRoomEnclosed(r.cells, r.z));
  expect(enclosed.map((r) => r.id)).toEqual(['d0', 'd1', 'd2']);

  const activeDeck = 2;
  expect(enclosed.filter((r) => ceilingVisible(r.z, activeDeck, false)).map((r) => r.id)).toEqual(['d0', 'd1']);
  expect(enclosed.filter((r) => ceilingVisible(r.z, activeDeck, true)).map((r) => r.id)).toEqual(['d0', 'd1', 'd2']);
});
