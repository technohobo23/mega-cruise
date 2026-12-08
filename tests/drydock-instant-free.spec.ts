import { expect, test } from '@playwright/test';
import { FILTHY_CLEANLINESS_THRESHOLD } from '@/sim/data/catalog';
import { GameSim } from '@/sim/GameSim';
import type { RoomInstance, StaffMember } from '@/sim/types';

test('auto (unassigned) janitor/HK clean whole role pool in drydock; Mechanic repairs', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({
    ...sim.exportSaveData(),
    funds: 200000,
    staff: [],
  });
  expect(sim.placeZoneRect('snack', 1, 3, 3, 4, 0).ok).toBe(true);
  expect(sim.placeRoom('bunk', 8, 1, 0).ok).toBe(true);
  expect(sim.placeRoom('toilet', 5, 1, 0).ok).toBe(true);
  const snackId = sim.getRoomAt(1, 3, 0)!.id;
  const cabinId = sim.getRoomAt(8, 1, 0)!.id;
  const toiletId = sim.getRoomAt(5, 1, 0)!.id;

  const autoJanitor: StaffMember = {
    id: 'j1',
    name: 'Jan',
    role: 'janitor',
    wagePerDay: 120,
    assignedRoomId: null,
    assignedRoomIds: [],
    activeRoomId: null,
    tipsEarned: 0,
  };
  const autoHk: StaffMember = {
    id: 'h1',
    name: 'Hank',
    role: 'housekeeping',
    wagePerDay: 100,
    assignedRoomId: null,
    assignedRoomIds: [],
    activeRoomId: null,
    tipsEarned: 0,
  };
  const mechanic: StaffMember = {
    id: 'm1',
    name: 'Mac',
    role: 'mechanic',
    wagePerDay: 300,
    assignedRoomId: null,
    assignedRoomIds: [],
    activeRoomId: null,
    tipsEarned: 0,
  };

  const save = sim.exportSaveData();
  sim.importSaveData({
    ...save,
    rooms: (save.rooms as RoomInstance[]).map((r) => {
      if (r.id === snackId) {
        return { ...r, cleanliness: 10, broken: true };
      }
      if (r.id === toiletId) {
        return { ...r, cleanliness: 5, broken: false };
      }
      if (r.id === cabinId) {
        return { ...r, cleanliness: 20, broken: false };
      }
      return r;
    }),
    // Auto cleaners only — no hand stations; ignore voyage locks (none in drydock).
    // importSaveData applies timeless drydock work immediately (no tick).
    staff: [autoJanitor, autoHk],
  });

  expect(sim.getSnapshot().rooms.find((r) => r.id === snackId)!.cleanliness).toBe(100);
  expect(sim.getSnapshot().rooms.find((r) => r.id === toiletId)!.cleanliness).toBe(100);
  expect(sim.getSnapshot().rooms.find((r) => r.id === cabinId)!.cleanliness).toBe(100);
  // Clean but still broken without Mechanic.
  expect(sim.getSnapshot().rooms.find((r) => r.id === snackId)!.broken).toBe(true);

  const mid = sim.exportSaveData();
  sim.importSaveData({
    ...mid,
    staff: [autoJanitor, autoHk, mechanic],
  });
  expect(sim.getSnapshot().rooms.find((r) => r.id === snackId)!.broken).toBe(false);
});

test('idle drydock with cleaners/mechanics drains no wages over time', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  const staff: StaffMember[] = [
    {
      id: 'j1',
      name: 'Jan',
      role: 'janitor',
      wagePerDay: 500,
      assignedRoomId: null,
      assignedRoomIds: [],
      activeRoomId: null,
      tipsEarned: 0,
    },
    {
      id: 'm1',
      name: 'Mac',
      role: 'mechanic',
      wagePerDay: 800,
      assignedRoomId: null,
      assignedRoomIds: [],
      activeRoomId: null,
      tipsEarned: 0,
    },
  ];
  sim.importSaveData({
    ...sim.exportSaveData(),
    funds: 100000,
    staff,
  });
  expect(sim.placeZoneRect('snack', 1, 3, 3, 4, 0).ok).toBe(true);
  expect(sim.placeRoom('bunk', 8, 1, 0).ok).toBe(true);

  const fundsBefore = sim.getSnapshot().funds;
  sim.setSpeed(1);
  for (let i = 0; i < 40; i++) sim.tick(0.25); // 10s at 1×
  expect(sim.getSnapshot().phase).toBe('drydock');
  expect(sim.getSnapshot().funds).toBe(fundsBefore);
});

test('no cleaner → no drydock clean; Mechanic alone cannot clear filthy broken', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({
    ...sim.exportSaveData(),
    funds: 200000,
    staff: [],
  });
  expect(sim.placeZoneRect('snack', 1, 3, 3, 4, 0).ok).toBe(true);
  expect(sim.placeRoom('bunk', 8, 1, 0).ok).toBe(true);
  const snackId = sim.getRoomAt(1, 3, 0)!.id;
  const cabinId = sim.getRoomAt(8, 1, 0)!.id;

  const mechanic: StaffMember = {
    id: 'm1',
    name: 'Mac',
    role: 'mechanic',
    wagePerDay: 300,
    assignedRoomId: null,
    assignedRoomIds: [],
    activeRoomId: null,
    tipsEarned: 0,
  };
  const save = sim.exportSaveData();
  sim.importSaveData({
    ...save,
    rooms: (save.rooms as RoomInstance[]).map((r) =>
      r.id === snackId
        ? { ...r, cleanliness: FILTHY_CLEANLINESS_THRESHOLD, broken: true }
        : r.id === cabinId
          ? { ...r, cleanliness: 40, broken: false }
          : r
    ),
    staff: [mechanic],
  });
  // Mechanic alone cannot clean filthy cabin dirt or repair filthy broken.
  expect(sim.getSnapshot().rooms.find((r) => r.id === snackId)!.cleanliness).toBe(
    FILTHY_CLEANLINESS_THRESHOLD
  );
  expect(sim.getSnapshot().rooms.find((r) => r.id === snackId)!.broken).toBe(true);
  expect(sim.getSnapshot().rooms.find((r) => r.id === cabinId)!.cleanliness).toBe(40);
});
