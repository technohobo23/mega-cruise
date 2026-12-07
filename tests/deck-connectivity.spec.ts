import { expect, test } from '@playwright/test';
import { DeckManager, type WallEdge } from '@/core/DeckManager';

test('connectivity reuses an unchanged layout and reports remain safe to mutate', () => {
  const deck = new DeckManager(10, 6, 2);
  const rooms = [{ id: 'cabin', typeId: 'bunk', cells: [{ x: 2, y: 2 }] }];
  const hasWall = deck.hasWall.bind(deck);
  let wallQueries = 0;
  deck.hasWall = (...args) => { wallQueries++; return hasWall(...args); };
  const first = deck.computeHallwayConnectivity(rooms, 0);
  const expected = structuredClone(first), queries = wallQueries;
  expect(queries).toBeGreaterThan(100);
  first.reachableHallwayKeys.clear(); first.connectedRoomIds.length = 0;
  first.disconnectedRoomIds.push('invalid'); first.gangway.x = -99;
  deck.setActiveDeck(1);
  expect(deck.computeHallwayConnectivity(structuredClone(rooms), 0)).toEqual(expected);
  expect(wallQueries).toBe(queries);
  const cached = deck.computeHallwayConnectivity(rooms, 0);
  cached.reachableHallwayKeys.clear(); cached.gangway.y = -99;
  expect(deck.computeHallwayConnectivity(rooms, 0)).toEqual(expected);
});

test('walls, doors and room edits immediately update cached connectivity', () => {
  const deck = new DeckManager(10, 6, 1);
  const rooms = [{ id: 'cabin', typeId: 'bunk', cells: [{ x: 2, y: 2 }] }];
  const connected = () => deck.computeHallwayConnectivity(rooms).connectedRoomIds;
  expect(connected()).toEqual(['cabin']);
  for (const edge of [0, 1, 2, 3] as WallEdge[]) deck.addWall(2, 2, edge);
  expect(connected()).toEqual([]);
  deck.toggleDoor(2, 2, 1);
  expect(connected()).toEqual(['cabin']);
  deck.removeDoor(2, 2, 1);
  expect(connected()).toEqual(['cabin']);
  deck.toggleWall(2, 2, 1);
  expect(connected()).toEqual([]);
  rooms[0].cells = [{ x: 6, y: 2 }];
  expect(connected()).toEqual(['cabin']);
  rooms[0].cells = [{ x: 2, y: 2 }];
  rooms[0].typeId = 'hallway';
  expect(deck.computeHallwayConnectivity(rooms).disconnectedRoomIds).toEqual([]);
  rooms[0].typeId = 'bunk';
  expect(deck.computeHallwayConnectivity(rooms).disconnectedRoomIds).toEqual(['cabin']);
});

test('player stairs link decks from the gangway; empty mid-bow is not a stair shaft', () => {
  const deck = new DeckManager(10, 6, 2);
  const reachable = (z: number) => deck.computeHallwayConnectivity([], z).reachableHallwayKeys;
  const ship = () => deck.computeShipAccessConnectivity([]);

  // Upper deck has no invisible gangway seed — unreachable until stairs link down.
  expect(reachable(1).size).toBe(0);
  expect(ship().stairsConnectAllDecks).toBe(false);
  expect(ship().unreachableDeckZs).toEqual([1]);

  // Stair only on the upper deck cannot climb from the gangway.
  deck.setStair(2, 2, 'down', 1);
  expect(ship().stairsConnectAllDecks).toBe(false);
  expect(reachable(1).size).toBe(0);

  // Paired up/down stairs open an unobstructed path from D0 → D1.
  deck.setStair(3, 2, 'up', 0);
  expect(ship().stairsConnectAllDecks).toBe(true);
  expect(reachable(1).has('2,2')).toBe(true);
  expect(reachable(0).has('3,2')).toBe(true);

  // Walling off the stair from the gangway on D0 blocks vertical access.
  for (const edge of [0, 1, 2, 3] as WallEdge[]) deck.addWall(3, 2, edge, 0);
  expect(ship().stairsConnectAllDecks).toBe(false);
  expect(reachable(1).size).toBe(0);

  // Remove the bulkheads (clearAllWallsAndDoors also wipes stairs).
  for (const edge of [0, 1, 2, 3] as WallEdge[]) deck.toggleWall(3, 2, edge, 0);
  expect(ship().stairsConnectAllDecks).toBe(true);

  deck.clearStair(3, 2, 0);
  deck.clearStair(2, 2, 1);
  expect(ship().stairsConnectAllDecks).toBe(false);

  // Column through both decks also links.
  deck.setStair(5, 1, 'column', 0);
  deck.setStair(4, 1, 'column', 1);
  expect(ship().stairsConnectAllDecks).toBe(true);
  expect(reachable(1).has('4,1')).toBe(true);
});

test('footprint, vessel and layout import invalidate corridor graphs', () => {
  const deck = new DeckManager(10, 6, 2);
  deck.setStair(3, 2, 'column', 0);
  deck.setStair(2, 2, 'column', 1);
  const reachable = () => deck.computeHallwayConnectivity([], 1).reachableHallwayKeys;
  expect(reachable().has('2,2')).toBe(true);

  for (const edge of [0, 1, 2, 3] as WallEdge[]) deck.addWall(3, 2, edge, 0);
  expect(reachable().has('2,2')).toBe(false);

  for (const edge of [0, 1, 2, 3] as WallEdge[]) deck.toggleWall(3, 2, edge, 0);
  expect(reachable().has('2,2')).toBe(true);
  expect(reachable().has('11,2')).toBe(false);
  deck.resizeFootprint(12, 6);
  expect(reachable().has('11,2')).toBe(true);

  deck.importAllWalls(10, 6, 2, []);
  // Import wipes stairs — upper deck is unreachable again (no gangway-as-stairs).
  expect(deck.computeShipAccessConnectivity([]).stairsConnectAllDecks).toBe(false);
  expect(reachable().size).toBe(0);

  deck.importAllWalls(70, 12, 12, []);
  // D0 gangway still seeds deck 0 on a blank mega hull.
  expect(deck.computeHallwayConnectivity([], 0).reachableHallwayKeys.size).toBeGreaterThan(0);
  expect(deck.computeHallwayConnectivity([], 11).reachableHallwayKeys.size).toBe(0);
  deck.setVesselClass('tiamat');
  expect(deck.computeHallwayConnectivity([], 11).reachableHallwayKeys.has('5,5')).toBe(false);
  deck.addDeck();
  // New top deck also starts unreachable until stairs are placed.
  expect(deck.computeHallwayConnectivity([], 12).reachableHallwayKeys.size).toBe(0);
  expect(deck.computeShipAccessConnectivity([]).unreachableDeckZs.length).toBeGreaterThan(0);
});
