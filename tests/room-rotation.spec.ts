import { test, expect } from '@playwright/test';
import { GameSim } from '@/sim/GameSim';

test('rotating all furnishings in place preserves independent offsets and the room footprint', () => {
  let redraws = 0, saves = 0;
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {},
    onRoomsChanged: () => redraws++, onSaveRequested: () => saves++ });
  sim.importSaveData({ ...sim.exportSaveData(), rooms: [{ id: 'room-1', code: '1A', typeId: 'bunk',
    x: 0, y: 1, z: 0, cells: [{ x: 0, y: 1 }, { x: 1, y: 1, rotation: 3 }, { x: 0, y: 2, rotation: 1 }],
    cleanliness: 61, broken: true }], nextRoomSeq: 2 });
  const original = structuredClone(sim.getRoomAt(0, 1, 0)!);
  const funds = sim.getSnapshot().funds;
  const counts = { redraws, saves };
  for (const rotation of [1, 2, 3, 0]) {
    expect(sim.rotateRoom(original.id)).toEqual({ ok: true });
    const room = sim.getRoomAt(0, 1, 0)!;
    expect(room.rotation).toBe(rotation);
    expect(room.cells).toEqual(original.cells.map(cell => ({ ...cell,
      ...(cell.rotation === undefined ? {} : { rotation: (cell.rotation + rotation) % 4 }),
    })));
  }
  original.rotation = 0;
  expect(sim.getRoomAt(0, 1, 0)).toEqual(original);
  expect(sim.getSnapshot().funds).toBe(funds);
  expect(redraws).toBe(counts.redraws + 4);
  expect(saves).toBe(counts.saves + 4);
});

test('bed and desk rotate independently, inherit room orientation and persist across reload and copy', () => {
  let redraws = 0, saves = 0;
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {},
    onRoomsChanged: () => redraws++, onSaveRequested: () => saves++ });
  sim.importSaveData({ ...sim.exportSaveData(), rooms: [{ id: 'room-1', code: '1A', typeId: 'bunk',
    rotation: 2, x: 0, y: 1, z: 0,
    cells: [{ x: 0, y: 1 }, { x: 1, y: 1, rotation: 3 }, { x: 0, y: 2, rotation: 1 }],
    cleanliness: 61, broken: true }], nextRoomSeq: 2 });
  const original = structuredClone(sim.getRoomAt(0, 1, 0)!);
  const funds = sim.getSnapshot().funds;
  const counts = { redraws, saves };
  for (const rotation of [3, 0, 1, 2]) {
    expect(sim.rotateFurniture(original.id, 0, 1)).toEqual({ ok: true });
    expect(sim.getRoomAt(0, 1, 0)).toEqual({ ...original,
      cells: [{ ...original.cells[0], rotation }, ...original.cells.slice(1)],
    });
  }
  expect(sim.rotateFurniture(original.id, 1, 1)).toEqual({ ok: true });
  const rotated = structuredClone(sim.getRoomAt(0, 1, 0)!);
  expect(rotated.rotation).toBe(2);
  expect(rotated.cells.map(cell => cell.rotation)).toEqual([2, 0, 1]);
  expect(sim.getSnapshot().funds).toBe(funds);
  expect(redraws).toBe(counts.redraws + 5);
  expect(saves).toBe(counts.saves + 5);

  const restored = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  expect(restored.importSaveData(JSON.parse(JSON.stringify(sim.exportSaveData())))).toBe(true);
  expect(restored.getRoomAt(0, 1, 0)).toEqual(rotated);
  expect(restored.placeRoomCells('bunk', rotated.cells.map(cell => ({ ...cell, x: cell.x + 5 })), 0, rotated.rotation).ok).toBe(true);
  expect(restored.getRoomAt(5, 1, 0)!.cells.map(cell => cell.rotation)).toEqual([2, 0, 1]);
  expect(restored.getRoomAt(0, 1, 0)).toEqual(rotated);
});

test('individual rotation rejects missing cells, whole-footprint attractions and sailing without edits', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  expect(sim.placeRoom('bunk', 0, 1, 0).ok).toBe(true);
  sim.importSaveData({ ...sim.exportSaveData(), rooms: [...sim.getSnapshot().rooms,
    { id: 'room-pool', code: '1B', typeId: 'swimming_pool', x: 4, y: 1, z: 0,
      cells: [{ x: 4, y: 1 }], cleanliness: 100, broken: false }],
  });
  const room = sim.getRoomAt(0, 1, 0)!;
  const before = structuredClone(sim.exportSaveData());
  expect(sim.rotateFurniture('missing-room', 0, 1).ok).toBe(false);
  expect(sim.rotateFurniture(room.id, 9, 5).ok).toBe(false);
  expect(sim.rotateFurniture(sim.getRoomAt(4, 1, 0)!.id, 4, 1).ok).toBe(false);
  expect(sim.exportSaveData()).toEqual(before);
  expect(sim.startVoyage().ok).toBe(true);
  const sailing = structuredClone(sim.exportSaveData());
  expect(sim.rotateFurniture(room.id, 0, 1)).toEqual({ ok: false, message: 'Return to Drydock to rotate furniture.' });
  expect(sim.exportSaveData()).toEqual(sailing);
});

test('room rotation rejects missing rooms and cannot edit a ship while sailing', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  expect(sim.placeRoom('bunk', 0, 1, 0).ok).toBe(true);
  const before = structuredClone(sim.exportSaveData());
  expect(sim.rotateRoom('missing-room').ok).toBe(false);
  expect(sim.exportSaveData()).toEqual(before);
  expect(sim.startVoyage().ok).toBe(true);
  const sailing = structuredClone(sim.exportSaveData());
  expect(sim.rotateRoom(sim.getRoomAt(0, 1, 0)!.id)).toEqual({ ok: false, message: 'Return to Drydock to rotate rooms.' });
  expect(sim.exportSaveData()).toEqual(sailing);
});
