import { expect, test } from '@playwright/test';
import {
  furnitureKind,
  furnitureSeedKey,
  perimeterEdges,
  planCabinModules,
  planRoomProps,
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

test('crew cabin wall-spans bunks on one wall and lockers on another', () => {
  // 3×2 crew room — long walls on ±Y.
  const roomCells = [
    { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 },
    { x: 0, y: 1 }, { x: 1, y: 1 }, { x: 2, y: 1 },
  ];
  const plan = planRoomProps('staff_cabin', roomCells, () => [], 'crew-room');
  const bunks = plan.filter((p) => p.variant === 'crew_bunk');
  const lockers = plan.filter((p) => p.variant === 'locker');
  expect(bunks.length).toBeGreaterThanOrEqual(2);
  expect(lockers.length).toBeGreaterThanOrEqual(2);
  // All bunks share one wall facing; lockers share a different wall.
  expect(new Set(bunks.map((p) => p.rotation)).size).toBe(1);
  expect(new Set(lockers.map((p) => p.rotation)).size).toBe(1);
  expect(bunks[0].rotation).not.toBe(lockers[0].rotation);
  // No cell gets both.
  const keys = plan.map((p) => `${p.cell.x},${p.cell.y}`);
  expect(new Set(keys).size).toBe(keys.length);
});

test('randomized crew layouts include the designed vanity and lounge alongside their bunks', () => {
  for (const [width, height] of [[2, 2], [3, 2], [6, 4]]) {
    const cells = Array.from({ length: width * height }, (_, i) => ({ x: i % width, y: Math.floor(i / width) }));
    const plan = planRoomProps('staff_cabin', cells, () => [], 'crew-reference');
    expect(plan.some(slot => slot.variant === 'crew_bunk')).toBe(true);
    expect(plan.filter(slot => slot.moduleIndex === 1)).toHaveLength(1);
    expect(plan.filter(slot => slot.moduleIndex === 2)).toHaveLength(1);
    expect(new Set(plan.map(slot => `${slot.cell.x},${slot.cell.y}`)).size).toBe(plan.length);
    expect(planRoomProps('staff_cabin', cells, () => [], 'crew-reference')).toEqual(plan);
  }
});

test('toilet wall-spans stalls and sinks on separate walls', () => {
  const roomCells = [
    { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 },
    { x: 0, y: 1 }, { x: 1, y: 1 }, { x: 2, y: 1 },
  ];
  const plan = planRoomProps('toilet', roomCells, () => [], 'heads');
  expect(plan.some((p) => p.variant === 'toilet_stall')).toBe(true);
  expect(plan.some((p) => p.variant === 'sink')).toBe(true);
});

test('show lounge has one continuous centered stage and seats face it', () => {
  const roomCells = [
    { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 },
    { x: 0, y: 1 }, { x: 1, y: 1 }, { x: 2, y: 1 },
    { x: 0, y: 2 }, { x: 1, y: 2 }, { x: 2, y: 2 },
  ];
  const plan = planRoomProps('show_lounge', roomCells, () => [], 'cabaret');
  const stages = plan.filter((p) => p.variant === 'show_stage');
  const seats = plan.filter((p) => p.variant === 'show_seats');
  expect(stages).toHaveLength(1);
  expect(stages[0].stage?.position).toEqual({ x: 1, y: 0 });
  expect(stages[0].stage?.width).toBeGreaterThan(2);
  expect(seats).toHaveLength(6);
  // Seats share the stage wall-back yaw so local −Z (chair front) aims at the stage.
  expect(new Set(seats.map((p) => p.rotation))).toEqual(new Set(stages.map((p) => p.rotation)));
});

test('show lounge wall-span prefers built walls and never the open side', () => {
  // 2×2 with bulkheads on edges 0,1,3 — edge 2 is the wall-less opening.
  const roomCells = [
    { x: 0, y: 0 }, { x: 1, y: 0 },
    { x: 0, y: 1 }, { x: 1, y: 1 },
  ];
  const built = new Set(['0,0:0', '1,0:0', '0,0:3', '0,1:3', '1,0:1', '1,1:1']);
  const hasBuiltWall = (cell: { x: number; y: number }, edge: WallEdge) =>
    built.has(`${cell.x},${cell.y}:${edge}`);
  const plan = planRoomProps('show_lounge', roomCells, () => [], 'cabaret-2x2', hasBuiltWall);
  const stages = plan.filter((p) => p.variant === 'show_stage');
  const seats = plan.filter((p) => p.variant === 'show_seats');
  expect(stages.length).toBeGreaterThanOrEqual(1);
  // Stage backs a real wall — never the open +Y edge (2).
  expect(stages.every((p) => p.rotation !== 2)).toBe(true);
  expect([0, 1, 3]).toContain(stages[0].rotation);
  // Seats face the stage (local −Z toward stage wall / stage centroid).
  for (const seat of seats) {
    expect(seat.rotation).toBe(stages[0].rotation);
  }
});

test('snack counters wall-span; round tables intermittently fill leftover cells', () => {
  const roomCells = [
    { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 },
    { x: 0, y: 1 }, { x: 1, y: 1 }, { x: 2, y: 1 },
  ];
  const plan = planRoomProps('snack', roomCells, () => [], 'snack-bar');
  const counters = plan.filter((p) => p.variant === 'snack_counter');
  const tables = plan.filter((p) => p.variant === 'round_table');
  expect(counters.length).toBeGreaterThanOrEqual(2);
  expect(tables.length).toBeGreaterThan(0);
  expect(tables.length).toBeLessThan(roomCells.length - counters.length + 1);
});

test('buffet can wall-span or back-to-back span; tables fill leftovers', () => {
  const roomCells = [
    { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 },
    { x: 0, y: 1 }, { x: 1, y: 1 }, { x: 2, y: 1 },
  ];
  const plan = planRoomProps('buffet', roomCells, () => [], 'seafood');
  expect(plan.some((p) => p.variant === 'buffet_counter')).toBe(true);
});

test('slots wall-span and may add back-to-back banks on leftovers', () => {
  const roomCells = [
    { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 },
    { x: 0, y: 1 }, { x: 1, y: 1 }, { x: 2, y: 1 },
    { x: 0, y: 2 }, { x: 1, y: 2 }, { x: 2, y: 2 },
  ];
  const plan = planRoomProps('slots', roomCells, () => [], 'slot-floor');
  expect(plan.length).toBeGreaterThanOrEqual(3);
  expect(plan.every((p) => p.variant === 'slots')).toBe(true);
  // Wall banks share a facing; a back-to-back pair (if present) uses opposite facings.
  const rotations = [...new Set(plan.map((p) => p.rotation))];
  expect(rotations.length).toBeGreaterThanOrEqual(1);
});

test('slots with built walls keep a wall bank and can back-to-back inside', () => {
  const roomCells = [
    { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 },
    { x: 0, y: 1 }, { x: 1, y: 1 }, { x: 2, y: 1 },
  ];
  // Built bulkhead only on −Y (edge 0).
  const hasBuiltWall = (cell: { x: number; y: number }, edge: WallEdge) =>
    edge === 0 && cell.y === 0;
  const plan = planRoomProps('slots', roomCells, () => [], 'slot-walled', hasBuiltWall);
  const wallBank = plan.filter((p) => p.cell.y === 0 && p.rotation === 0);
  expect(wallBank.length).toBe(3);
  // Leftover row can form a back-to-back partner (backs toward the wall bank).
  const inner = plan.filter((p) => p.cell.y === 1);
  expect(inner.length).toBeGreaterThan(0);
  expect(inner.every((p) => p.rotation === 2)).toBe(true);
});
