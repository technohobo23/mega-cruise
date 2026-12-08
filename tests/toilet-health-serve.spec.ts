import { expect, test } from '@playwright/test';
import { GameSim } from '@/sim/GameSim';
import type { RoomInstance } from '@/sim/types';

test('Toilet Health serve stays full without janitor while clean/unbroken', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({ ...sim.exportSaveData(), funds: 100000, staff: [] });
  expect(sim.placeZoneRect('toilet', 2, 3, 3, 3, 0).ok).toBe(true);
  const id = sim.getRoomAt(2, 3, 0)!.id;
  const info = sim.computeRoomStaffingMap()[id];
  expect(info.multiplier).toBe(1);
  expect(info.status).toBe('understaffed'); // dirt coverage missing — not a Health-serve cut
  expect(info.label.toLowerCase()).toContain('self-serve');
  expect(info.label.toLowerCase()).toContain('janitor');
});

test('Broken toilet drops Health serve to 0 (clog path, not missing-janitor serve cut)', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({ ...sim.exportSaveData(), funds: 100000, staff: [] });
  expect(sim.placeZoneRect('toilet', 2, 3, 3, 3, 0).ok).toBe(true);
  const id = sim.getRoomAt(2, 3, 0)!.id;
  const saved = sim.exportSaveData();
  const rooms = saved.rooms as RoomInstance[];
  sim.importSaveData({
    ...saved,
    rooms: rooms.map((r) => (r.id === id ? { ...r, cleanliness: 0, broken: true } : r)),
  });
  const info = sim.computeRoomStaffingMap()[id];
  expect(info.multiplier).toBe(0);
});
