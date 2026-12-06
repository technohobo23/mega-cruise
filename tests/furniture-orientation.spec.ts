import { expect, test } from '@playwright/test';
import {
  furnitureKind,
  furnitureSeedKey,
  perimeterEdges,
  planCabinModules,
  resolveFurniture,
  WallEdge,
} from '@/systems/FurnitureOrientation';

test('directed props prefer a solid wall back and stay stable for the same seed', () => {
  const roomCells = [
    { x: 2, y: 2 },
    { x: 3, y: 2 },
    { x: 2, y: 3 },
    { x: 3, y: 3 },
  ];
  // Corner cell with walls on -Y and -X.
  expect(perimeterEdges({ x: 2, y: 2 }, roomCells).sort()).toEqual([0, 3]);
  const a = resolveFurniture({
    typeId: 'theater',
    cell: { x: 2, y: 2 },
    cellIndex: 0,
    roomCells,
    doorEdges: [],
    seedKey: furnitureSeedKey('theater', { x: 2, y: 2 }),
  });
  const b = resolveFurniture({
    typeId: 'theater',
    cell: { x: 2, y: 2 },
    cellIndex: 0,
    roomCells,
    doorEdges: [],
    seedKey: furnitureSeedKey('theater', { x: 2, y: 2 }),
  });
  expect(a.place).toBe(true);
  expect([0, 3]).toContain(a.rotation);
  expect(b).toEqual(a);
});

test('door-adjacent cells clear in multi-cell rooms but still decorate 1×1 rooms', () => {
  const multi = resolveFurniture({
    typeId: 'cabin',
    cell: { x: 1, y: 1 },
    cellIndex: 0,
    roomCells: [{ x: 1, y: 1 }, { x: 2, y: 1 }],
    doorEdges: [2],
    seedKey: 'room-door',
  });
  expect(multi.place).toBe(false);

  const single = resolveFurniture({
    typeId: 'cabin',
    cell: { x: 4, y: 4 },
    cellIndex: 0,
    roomCells: [{ x: 4, y: 4 }],
    doorEdges: [1],
    seedKey: 'room-1x1',
  });
  expect(single.place).toBe(true);
  // Prefer a solid (non-door) wall when the 1×1 exception applies.
  expect(single.rotation).not.toBe(1);
});

test('undirected tables can fill interior cells; directed props cannot', () => {
  const interior = [
    { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 },
    { x: 0, y: 1 }, { x: 1, y: 1 }, { x: 2, y: 1 },
    { x: 0, y: 2 }, { x: 1, y: 2 }, { x: 2, y: 2 },
  ];
  expect(perimeterEdges({ x: 1, y: 1 }, interior)).toEqual([]);
  expect(furnitureKind('blackjack')).toBe('undirected');
  expect(furnitureKind('slots')).toBe('directed');

  const table = resolveFurniture({
    typeId: 'blackjack',
    cell: { x: 1, y: 1 },
    cellIndex: 0,
    roomCells: interior,
    doorEdges: [],
    seedKey: 'casino-center',
  });
  expect(table.place).toBe(true);

  const slots = resolveFurniture({
    typeId: 'slots',
    cell: { x: 1, y: 1 },
    cellIndex: 0,
    roomCells: interior,
    doorEdges: [],
    seedKey: 'slots-center',
  });
  expect(slots.place).toBe(false);
});

test('hallways and waterslide parks skip per-cell furniture', () => {
  expect(furnitureKind('hallway')).toBe('none');
  expect(furnitureKind('waterslide')).toBe('none');
  expect(resolveFurniture({
    typeId: 'hallway',
    cell: { x: 0, y: 0 },
    cellIndex: 0,
    roomCells: [{ x: 0, y: 0 }],
    seedKey: 'hall',
  }).place).toBe(false);
});

test('2×2 cabins pack bed/vanity/lounge onto door-clear cells regardless of door corner', () => {
  // Paint order: (0,0)=idx0, (0,1)=idx1, (1,0)=idx2, (1,1)=idx3
  const roomCells = [{ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 0 }, { x: 1, y: 1 }];
  const doorsOn = (doorCell: { x: number; y: number }, edge: WallEdge = 2) =>
    (cell: { x: number; y: number }) =>
      cell.x === doorCell.x && cell.y === doorCell.y ? [edge] as WallEdge[] : [];

  // Door on former lounge index (1,0) — old code dropped the armchair; packing keeps all three.
  const doorOnLoungeCorner = planCabinModules(roomCells, doorsOn({ x: 1, y: 0 }));
  expect(doorOnLoungeCorner.map((s) => s.module)).toEqual(['bed', 'vanity', 'lounge']);
  expect(doorOnLoungeCorner.map((s) => `${s.cell.x},${s.cell.y}`)).toEqual(['0,0', '0,1', '1,1']);

  // Door on former empty index (1,1) — still three modules on the other corners.
  const doorOnEmptyCorner = planCabinModules(roomCells, doorsOn({ x: 1, y: 1 }));
  expect(doorOnEmptyCorner.map((s) => s.module)).toEqual(['bed', 'vanity', 'lounge']);
  expect(doorOnEmptyCorner.map((s) => `${s.cell.x},${s.cell.y}`)).toEqual(['0,0', '0,1', '1,0']);
});
