import { expect, test } from '@playwright/test';
import { DeckManager } from '@/core/DeckManager';
import { evaluateStairPlacement } from '@/core/StairPlacement';
import type { RoomInstance } from '@/sim/types';
import { deckColumnOffsetX } from '@/sim/DeckLayout';

test('a single stair ignores a cabin below while a column identifies the actual blocker', () => {
  const deck = new DeckManager(14, 9, 3, 'party_ferry');
  const rooms: RoomInstance[] = [{ id: 'cabin', code: '1A', typeId: 'bunk', x: 3, y: 2, z: 0,
    cells: [{ x: 3, y: 2 }], cleanliness: 100, broken: false }];
  expect(evaluateStairPlacement(deck, rooms, 'single', 3, 2, 1)).toEqual({ plan: [
    { x: 3, y: 2, z: 1, graphic: 'up' }, { x: 2, y: 2, z: 2, graphic: 'down' },
  ] });
  const result = evaluateStairPlacement(deck, rooms, 'column', 3, 2, 1);
  expect(result.error).toContain('(1A) on Deck 1');
  expect(result.error).toContain('Choose Single Stair to connect only Decks 2 and 3');
  expect(deck.exportAllStairs()).toEqual([]);
});

test('adding flights at either landing preserves existing access through the whole ship', () => {
  for (const startDeck of [0, 2]) {
    const deck = new DeckManager(14, 9, 3, 'party_ferry');
    const initial = deck.planStairPlacement('single', 5 - deckColumnOffsetX(startDeck), 2, startDeck)!;
    for (const s of initial) deck.setStair(s.x, s.y, s.graphic, s.z, 3);
    expect(deck.computeShipAccessConnectivity([]).stairsConnectAllDecks).toBe(false);
    const nextDeck = startDeck === 0 ? 1 : 0;
    const next = deck.planStairPlacement('single', 5 - deckColumnOffsetX(nextDeck), 2, nextDeck)!;
    for (const s of next) deck.setStair(s.x, s.y, s.graphic, s.z);
    deck.rotateStair(5, 2, 1, 0);
    expect(deck.getStairGraphic(5, 2, 1)).toBe('up_down');
    expect(deck.exportAllStairs().map(s => s.rotation ?? 0)).toEqual([0, 0, 0]);
    expect(deck.computeShipAccessConnectivity([]).stairsConnectAllDecks).toBe(true);
  }
});

test('boundary and removed-decking failures describe the actual placement restriction', () => {
  const deck = new DeckManager(14, 9, 3, 'party_ferry');
  expect(evaluateStairPlacement(new DeckManager(10, 6, 1), [], 'single', 4, 2, 0).error).toContain('Add a deck first');
  expect(evaluateStairPlacement(deck, [], 'single', 0, 2, 1).error).toContain('edge, opening or fixed structure');
  deck.removeDecking(2, 2, 2);
  expect(evaluateStairPlacement(deck, [], 'single', 3, 2, 1).error).toContain('solid decking');
});

test('a single stair on the top deck connects only the deck below with the same blocker checks', () => {
  const deck = new DeckManager(14, 9, 3, 'party_ferry');
  const rooms: RoomInstance[] = [{ id: 'cabin', code: '1A', typeId: 'bunk', x: 5, y: 2, z: 0,
    cells: [{ x: 5, y: 2 }], cleanliness: 100, broken: false }];
  expect(evaluateStairPlacement(deck, rooms, 'single', 3, 2, 2)).toEqual({ plan: [
    { x: 3, y: 2, z: 2, graphic: 'down' }, { x: 4, y: 2, z: 1, graphic: 'up' },
  ] });
  const blocked = [{ ...rooms[0], code: '2A', x: 4, z: 1, cells: [{ x: 4, y: 2 }] }];
  const result = evaluateStairPlacement(deck, blocked, 'single', 3, 2, 2);
  expect(result.error).toContain('(2A) on Deck 2');
  expect(result.error).toContain('clear that room first');
  expect(deck.exportAllStairs()).toEqual([]);
});
