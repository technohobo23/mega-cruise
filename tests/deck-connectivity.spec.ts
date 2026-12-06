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

test('stairs, footprint, vessel and layout import invalidate corridor graphs', () => {
  const deck = new DeckManager(10, 6, 2);
  for (const edge of [0, 1, 2, 3] as WallEdge[]) deck.addWall(2, 2, edge, 1);
  const reachable = () => deck.computeHallwayConnectivity([], 1).reachableHallwayKeys;
  expect(reachable().has('2,2')).toBe(false);
  deck.setStair(2, 2, 'column', 1);
  expect(reachable().has('2,2')).toBe(true);
  deck.clearStair(2, 2, 1);
  expect(reachable().has('2,2')).toBe(false);
  deck.clearAllWallsAndDoors();
  expect(reachable().has('2,2')).toBe(true);
  expect(reachable().has('11,2')).toBe(false);
  deck.resizeFootprint(12, 6);
  expect(reachable().has('11,2')).toBe(true);
  deck.importAllWalls(10, 6, 2, [0, 1, 2, 3].map(edge => ({ x: 2, y: 2, z: 1, edge: edge as WallEdge })));
  expect(reachable().has('2,2')).toBe(false);
  expect(reachable().has('11,2')).toBe(false);
  deck.importAllWalls(70, 12, 12, []);
  expect(deck.computeHallwayConnectivity([], 11).reachableHallwayKeys.has('5,5')).toBe(true);
  deck.setVesselClass('tiamat');
  expect(deck.computeHallwayConnectivity([], 11).reachableHallwayKeys.has('5,5')).toBe(false);
  deck.addDeck();
  expect(deck.computeHallwayConnectivity([], 12).reachableHallwayKeys.size).toBeGreaterThan(0);
});
