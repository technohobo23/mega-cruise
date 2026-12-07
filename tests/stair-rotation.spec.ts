import { expect, test } from '@playwright/test';
import { DeckManager } from '@/core/DeckManager';
import { deckColumnOffsetX } from '@/sim/DeckLayout';

test('stair rotation follows aligned flights and preserves access through four turns and deck growth', () => {
  const deck = new DeckManager(10, 6, 3);
  const plan = deck.planStairPlacement('column', 6, 2, 0)!;
  for (const cell of plan) deck.setStair(cell.x, cell.y, cell.graphic, cell.z);
  const connectivity = deck.computeShipAccessConnectivity([]);
  for (const rotation of [1, 2, 3, 0]) {
    expect(deck.rotateStair(6, 2, 1)).toBe(rotation);
    expect(deck.exportAllStairs()).toEqual(plan.map(cell => ({ ...cell, ...(rotation ? { rotation } : {}) })));
    expect(deck.computeShipAccessConnectivity([])).toEqual(connectivity);
  }
  deck.rotateStair(5, 2, 2);
  deck.addDeck();
  expect(deck.exportAllStairs()).toEqual(plan.map(cell => ({ ...cell, x: cell.x + 1, rotation: 1 })));
  expect(deck.rotateStair(0, 0, 0)).toBeNull();
});

test('rotation keeps separate flights in the same column independent and survives serialization', () => {
  const deck = new DeckManager(10, 6, 4);
  for (const z of [0, 1, 2, 3]) deck.setStair(6 - deckColumnOffsetX(z), 2, z % 2 ? 'down' : 'up', z);
  deck.rotateStair(6, 2, 1);
  expect(deck.exportAllStairs().map(cell => cell.rotation ?? 0)).toEqual([1, 1, 0, 0]);
  const stairs = JSON.parse(JSON.stringify(deck.exportAllStairs()));
  const restored = new DeckManager(1, 1, 1);
  restored.importAllWalls(10, 6, 4, [], [], stairs);
  expect(restored.exportAllStairs()).toEqual(stairs);
  expect(restored.getStairRotation(5, 2, 2)).toBe(0);
  restored.rotateStair(5, 2, 3);
  expect(restored.exportAllStairs().map(cell => cell.rotation ?? 0)).toEqual([1, 1, 1, 1]);
  restored.clearStair(6, 2, 0);
  restored.setStair(6, 2, 'up', 0);
  expect(restored.getStairRotation(6, 2, 0)).toBe(0);
});
