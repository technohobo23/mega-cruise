import { expect, test } from '@playwright/test';
import { GameSim, type DeckSyncCallbacks } from '@/sim/GameSim';
import { ACHIEVEMENT_CATALOG } from '@/sim/data/achievements';
import { ROOM_CATALOG } from '@/sim/data/catalog';

const rectangle = (x: number, y: number, width: number, height: number) =>
  Array.from({ length: width * height }, (_, i) => ({ x: x + i % width, y: y + Math.floor(i / width) }));

function simulation(callbacks: Partial<DeckSyncCallbacks> = {}): GameSim {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {}, ...callbacks });
  sim.importSaveData({ ...sim.exportSaveData(), funds: 100_000, reputation: 100,
    hullWidth: 14, hullHeight: 9, deckCount: 2, vesselClassId: 'party_ferry', rooms: [],
    completedMilestones: sim.getSnapshot().milestones.map(m => m.id),
    unlockedAchievements: ACHIEVEMENT_CATALOG.map(a => a.id), completedRefits: ['hull_8x6'],
  });
  return sim;
}

function expectNoOverlaps(sim: GameSim): void {
  const cells = sim.getSnapshot().rooms.flatMap(room => room.cells.map(cell => `${room.z}:${cell.x},${cell.y}`));
  expect(new Set(cells).size).toBe(cells.length);
  for (const room of sim.getSnapshot().rooms) {
    expect(room.cells).not.toHaveLength(0);
    expect(room.cells).toContainEqual(expect.objectContaining({ x: room.x, y: room.y }));
  }
}

for (const method of ['click', 'drag', 'paste'] as const) {
  test(`${method} placement replaces only covered hallway carpet and survives reload`, () => {
    const sim = simulation();
    expect(sim.placeZoneRect('hallway', 1, 1, 4, 3, 0).ok).toBe(true);
    expect(sim.placeZoneRect('hallway', 1, 1, 4, 3, 1).ok).toBe(true);
    const hall = structuredClone(sim.getRoomAt(1, 1, 0)!);
    const upstairs = structuredClone(sim.getRoomAt(1, 1, 1)!);
    const funds = sim.getSnapshot().funds;
    const covered = method === 'click' ? [{ x: 1, y: 1 }] : rectangle(1, 1, 2, 2);
    const result = method === 'click' ? sim.placeRoom('bunk', 1, 1, 0, false, 1)
      : method === 'drag' ? sim.placeZoneRect('bunk', 1, 1, 2, 2, 0, false, { x: 1, y: 1 }, 1)
        : sim.placeRoomCells('bunk', covered.map(cell => ({ ...cell, rotation: 2 as const })), 0, 1);
    expect(result.ok).toBe(true);
    expect(sim.getRoomAt(1, 1, 0)).toMatchObject({ typeId: 'bunk', rotation: 1, cells: expect.arrayContaining(covered.map(cell =>
      method === 'paste' ? { ...cell, rotation: 2 } : cell)) });
    expect(sim.getRoomAt(1, 1, 0)!.cells).toHaveLength(covered.length);
    const remaining = sim.getSnapshot().rooms.find(room => room.id === hall.id)!;
    expect(remaining.cells).toEqual(hall.cells.filter(cell => !covered.some(c => c.x === cell.x && c.y === cell.y)));
    expect(sim.getRoomAt(1, 1, 1)).toEqual(upstairs);
    expect(sim.getSnapshot().funds).toBe(funds - ROOM_CATALOG.bunk.cost - (covered.length - 1) * ROOM_CATALOG.bunk.costPerCell);
    expectNoOverlaps(sim);
    const restored = simulation();
    expect(restored.importSaveData(JSON.parse(JSON.stringify(sim.exportSaveData())))).toBe(true);
    expect(restored.getSnapshot().rooms).toEqual(sim.getSnapshot().rooms);
    expectNoOverlaps(restored);
  });
}

test('drag placement clears multiple carpet zones, removes exhausted hallways and keeps gaps clear after demolition', () => {
  const sim = simulation();
  expect(sim.placeRoom('hallway', 1, 1, 0).ok).toBe(true);
  expect(sim.placeRoom('hallway', 3, 1, 0).ok).toBe(true);
  const halls = sim.getSnapshot().rooms.map(room => room.id);
  expect(sim.placeZoneRect('bunk', 1, 1, 3, 2, 0).ok).toBe(true);
  expect(sim.getRoomAt(2, 2, 0)?.typeId).toBe('bunk');
  expect(sim.getSnapshot().rooms.some(room => halls.includes(room.id))).toBe(false);
  expectNoOverlaps(sim);
  expect(sim.removeRoom(1, 1, 0).ok).toBe(true);
  expect(sim.getSnapshot().rooms).toEqual([]);
});

for (const method of ['shift-click', 'extend-drag', 'adjacent-click', 'adjacent-drag'] as const) {
  test(`${method} expansion replaces carpet and charges only for added cells`, () => {
    const sim = simulation();
    const type = method.startsWith('adjacent') ? 'snack' : 'bunk';
    expect(sim.placeRoom(type, 1, 1, 0).ok).toBe(true);
    expect(sim.placeZoneRect('hallway', 2, 1, 3, 1, 0).ok).toBe(true);
    const original = sim.getRoomAt(1, 1, 0)!;
    const funds = sim.getSnapshot().funds;
    const result = method === 'shift-click' ? sim.placeRoom(type, 2, 1, 0, true)
      : method === 'adjacent-click' ? sim.placeRoom(type, 2, 1, 0)
        : sim.placeZoneRect(type, method === 'extend-drag' ? 1 : 2, 1, 3, 1, 0, false,
          method === 'extend-drag' ? { x: 1, y: 1 } : undefined);
    expect(result.ok).toBe(true);
    expect(sim.getRoomAt(2, 1, 0)?.id).toBe(original.id);
    const added = method.endsWith('click') ? 1 : 2;
    expect(original.cells).toHaveLength(1 + added);
    expect(sim.getSnapshot().funds).toBe(funds - added * ROOM_CATALOG[type].costPerCell);
    expectNoOverlaps(sim);
  });
}

test('fixed-size attractions replace carpet across their entire rotated footprint', () => {
  const sim = simulation();
  expect(sim.placeZoneRect('hallway', 1, 1, 7, 7, 1).ok).toBe(true);
  expect(sim.placeRoom('waterslide', 1, 1, 1, false, 1).ok).toBe(true);
  expect(sim.getRoomAt(1, 1, 1)?.cells).toHaveLength(30);
  expect(sim.getRoomAt(6, 5, 1)?.typeId).toBe('waterslide');
  expect(sim.getRoomAt(7, 7, 1)?.typeId).toBe('hallway');
  expectNoOverlaps(sim);
});

test('failed placements preserve carpet, existing rooms, funds and save data', () => {
  let blockedByWall = false;
  const sim = simulation({ hasInteriorWallInRect: () => blockedByWall });
  expect(sim.placeZoneRect('hallway', 1, 1, 4, 3, 0).ok).toBe(true);
  expect(sim.placeRoom('bunk', 5, 2, 0).ok).toBe(true);
  const unchanged = (place: () => { ok: boolean }) => {
    const before = structuredClone(sim.exportSaveData());
    expect(place().ok).toBe(false);
    expect(sim.exportSaveData()).toEqual(before);
  };
  unchanged(() => sim.placeZoneRect('bunk', 1, 1, 5, 2, 0));
  unchanged(() => sim.placeRoomCells('bunk', rectangle(1, 1, 5, 2), 0));
  unchanged(() => sim.placeRoom('hallway', 5, 2, 0));
  unchanged(() => sim.placeZoneRect('bunk', 1, 0, 7, 2, 0)); // Gangway.
  unchanged(() => sim.placeRoom('waterslide', 1, 1, 0)); // Lower deck.
  blockedByWall = true;
  unchanged(() => sim.placeZoneRect('bunk', 1, 1, 2, 2, 0));
  blockedByWall = false;
  sim.importSaveData({ ...sim.exportSaveData(), funds: 0 });
  unchanged(() => sim.placeRoom('bunk', 1, 1, 0));
  unchanged(() => sim.placeZoneRect('bunk', 1, 1, 2, 2, 0));
  unchanged(() => sim.placeRoomCells('bunk', rectangle(1, 1, 2, 2), 0));
});
