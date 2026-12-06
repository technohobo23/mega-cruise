import { test, expect } from '@playwright/test';
import { GameSim } from '@/sim/GameSim';

test('selected freeform rooms no longer rotate furnishings via R', () => {
  let redraws = 0, saves = 0;
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {},
    onRoomsChanged: () => redraws++, onSaveRequested: () => saves++ });
  sim.importSaveData({ ...sim.exportSaveData(), rooms: [{ id: 'room-1', code: '1A', typeId: 'bunk',
    x: 0, y: 1, z: 0, cells: [{ x: 0, y: 1 }, { x: 1, y: 1, rotation: 3 }, { x: 0, y: 2, rotation: 1 }],
    cleanliness: 61, broken: true }], nextRoomSeq: 2 });
  const original = structuredClone(sim.getRoomAt(0, 1, 0)!);
  const funds = sim.getSnapshot().funds;
  const counts = { redraws, saves };
  expect(sim.rotateRoom(original.id)).toEqual({
    ok: false,
    message: 'Furniture faces walls automatically.',
  });
  expect(sim.getRoomAt(0, 1, 0)).toEqual(original);
  expect(sim.getSnapshot().funds).toBe(funds);
  expect(redraws).toBe(counts.redraws);
  expect(saves).toBe(counts.saves);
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
