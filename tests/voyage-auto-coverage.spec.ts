import { expect, test } from '@playwright/test';
import { CRUISE_LENGTHS, DIRT_FULL_SWING } from '@/sim/data/catalog';
import { GameSim } from '@/sim/GameSim';
import type { RoomInstance, StaffMember } from '@/sim/types';

function advanceSail(sim: GameSim, seconds: number): void {
  let sailed = 0;
  let guard = 0;
  while (sailed < seconds - 1e-6 && guard < 20000) {
    const snap = sim.getSnapshot();
    if (snap.phase !== 'sailing') break;
    if (snap.activeEvent) {
      sim.resolveEventChoice(snap.activeEvent.def.choices[0].id);
    } else {
      sim.tick(0.25);
      sailed += 0.25;
    }
    guard++;
  }
}

function bigHull(sim: GameSim, extra: Record<string, unknown> = {}): void {
  sim.importSaveData({
    ...sim.exportSaveData(),
    funds: 400000,
    reputation: 100,
    vesselClassId: 'mega_leviathan',
    hullWidth: 30,
    hullHeight: 12,
    deckCount: 1,
    unlockedTech: ['smart_manager', 'unlock_buffet', 'unlock_restaurant'],
    smartManagerEnabled: true,
    staff: [],
    ...extra,
  });
}

test('voyage-locked auto Janitor counts as real dirt coverage', () => {
  const daySec = CRUISE_LENGTHS.day_trip.secondsPerDay;
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  bigHull(sim);
  expect(sim.placeZoneRect('buffet', 2, 2, 3, 3, 0).ok).toBe(true);
  expect(sim.placeRoom('bunk', 8, 1, 0).ok).toBe(true);
  const buffetId = sim.getRoomAt(2, 2, 0)!.id;

  const janitor: StaffMember = {
    id: 'j1',
    name: 'Jan',
    role: 'janitor',
    wagePerDay: 120,
    assignedRoomId: null,
    assignedRoomIds: [],
    activeRoomId: null,
    tipsEarned: 0,
  };
  const save = sim.exportSaveData();
  sim.importSaveData({
    ...save,
    rooms: (save.rooms as RoomInstance[]).map((r) =>
      r.id === buffetId ? { ...r, cleanliness: 40, broken: false } : r
    ),
    staff: [janitor],
    smartManagerEnabled: true,
    unlockedTech: ['smart_manager', 'unlock_buffet', 'unlock_restaurant'],
  });

  expect(sim.startVoyage().ok).toBe(true);
  const before = sim.getSnapshot().rooms.find((r) => r.id === buffetId)!.cleanliness;
  advanceSail(sim, daySec * 0.25);
  const after = sim.getSnapshot().rooms.find((r) => r.id === buffetId)!.cleanliness;
  // Covered rooms climb toward 100; uncovered would fall.
  expect(after).toBeGreaterThan(before);
  expect(after - before).toBeCloseTo((DIRT_FULL_SWING / daySec) * (daySec * 0.25), 0);
});

test('auto first-come spreads one like-room before doubling', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  bigHull(sim);
  expect(sim.placeZoneRect('snack', 1, 3, 3, 4, 0).ok).toBe(true);
  expect(sim.placeZoneRect('snack', 5, 3, 7, 4, 0).ok).toBe(true);
  expect(sim.placeRoom('bunk', 12, 1, 0).ok).toBe(true);
  const a = sim.getRoomAt(1, 3, 0)!.id;
  const b = sim.getRoomAt(5, 3, 0)!.id;
  expect(a).not.toBe(b);

  const cook1: StaffMember = {
    id: 'c1',
    name: 'Cook A',
    role: 'short_order_cook',
    wagePerDay: 80,
    assignedRoomId: null,
    assignedRoomIds: [],
    activeRoomId: null,
    tipsEarned: 0,
  };
  const cook2: StaffMember = {
    id: 'c2',
    name: 'Cook B',
    role: 'short_order_cook',
    wagePerDay: 80,
    assignedRoomId: null,
    assignedRoomIds: [],
    activeRoomId: null,
    tipsEarned: 0,
  };
  const save = sim.exportSaveData();
  sim.importSaveData({
    ...save,
    staff: [cook1, cook2],
    smartManagerEnabled: true,
    unlockedTech: ['smart_manager', 'unlock_buffet', 'unlock_restaurant'],
  });
  expect(sim.startVoyage().ok).toBe(true);

  const staffing = sim.computeRoomStaffingMap();
  // Each snack should get one voyage-locked cook before either doubles.
  expect(staffing[a].coveringStaffCount).toBeGreaterThanOrEqual(1);
  expect(staffing[b].coveringStaffCount).toBeGreaterThanOrEqual(1);
});

test('hand-stationed stays; auto fills around claimed rooms', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  bigHull(sim);
  expect(sim.placeZoneRect('snack', 1, 3, 3, 4, 0).ok).toBe(true);
  expect(sim.placeZoneRect('snack', 5, 3, 7, 4, 0).ok).toBe(true);
  expect(sim.placeRoom('bunk', 12, 1, 0).ok).toBe(true);
  const a = sim.getRoomAt(1, 3, 0)!.id;
  const b = sim.getRoomAt(5, 3, 0)!.id;

  const hand: StaffMember = {
    id: 'c1',
    name: 'Hand Cook',
    role: 'short_order_cook',
    wagePerDay: 80,
    assignedRoomId: a,
    assignedRoomIds: [a],
    activeRoomId: a,
    tipsEarned: 0,
  };
  const auto: StaffMember = {
    id: 'c2',
    name: 'Auto Cook',
    role: 'short_order_cook',
    wagePerDay: 80,
    assignedRoomId: null,
    assignedRoomIds: [],
    activeRoomId: null,
    tipsEarned: 0,
  };
  const save = sim.exportSaveData();
  sim.importSaveData({
    ...save,
    staff: [hand, auto],
    smartManagerEnabled: true,
    unlockedTech: ['smart_manager', 'unlock_buffet', 'unlock_restaurant'],
  });
  expect(sim.startVoyage().ok).toBe(true);

  const staffing = sim.computeRoomStaffingMap();
  expect(staffing[a].coveringStaffCount).toBeGreaterThanOrEqual(1);
  expect(staffing[b].coveringStaffCount).toBeGreaterThanOrEqual(1);
  expect(sim.getSnapshot().staff.find((s) => s.id === 'c1')!.assignedRoomId).toBe(a);
});
