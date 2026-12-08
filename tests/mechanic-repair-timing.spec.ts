import { expect, test } from '@playwright/test';
import {
  BROKEN_ROOM_POPUP_CURVE_SAMPLES,
  CRUISE_LENGTHS,
  FILTHY_CLEANLINESS_THRESHOLD,
  RANDOM_ROOM_BREAKDOWN_EVENT_ID,
  brokenRoomPopupShare,
  mechanicDensity,
} from '@/sim/data/catalog';
import { EVENT_CATALOG } from '@/sim/data/events';
import { GameSim } from '@/sim/GameSim';
import type { RoomInstance, StaffMember } from '@/sim/types';

const DAY_SEC = CRUISE_LENGTHS.weekend.secondsPerDay;

function advanceSail(sim: GameSim, seconds: number): void {
  let sailed = 0;
  let guard = 0;
  while (sailed < seconds - 1e-6 && guard < 40000) {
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

test('broken-room pop-up share: Mechanics÷decks (exact samples)', () => {
  expect(mechanicDensity(0, 2)).toBe(0);
  expect(mechanicDensity(1, 2)).toBe(0.5);
  expect(mechanicDensity(2, 1)).toBe(2);
  expect(mechanicDensity(1, 0)).toBe(1); // decks floored at 1

  // share = 0.18 / (1 + density)² — ~2% at 2/deck; 18% ceiling at 0.
  expect(brokenRoomPopupShare(0)).toBeCloseTo(0.18, 6);
  expect(brokenRoomPopupShare(0.5)).toBeCloseTo(0.18 / 2.25, 6);
  expect(brokenRoomPopupShare(1)).toBeCloseTo(0.18 / 4, 6);
  expect(brokenRoomPopupShare(1.5)).toBeCloseTo(0.18 / 6.25, 6);
  expect(brokenRoomPopupShare(2)).toBeCloseTo(0.02, 6);
  expect(brokenRoomPopupShare(3)).toBeCloseTo(0.18 / 16, 6);

  expect(BROKEN_ROOM_POPUP_CURVE_SAMPLES.map((s) => s.density)).toEqual([0, 0.5, 1, 1.5, 2, 3]);
  expect(EVENT_CATALOG.some((e) => e.id === RANDOM_ROOM_BREAKDOWN_EVENT_ID)).toBe(true);
});

test('drydock: any janitor cleans role pool; Mechanic repairs; no staff = nothing', () => {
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

  // No staff → nothing.
  let save = sim.exportSaveData();
  sim.importSaveData({
    ...save,
    rooms: (save.rooms as RoomInstance[]).map((r) =>
      r.id === snackId
        ? { ...r, cleanliness: 20, broken: true }
        : r.id === cabinId
          ? { ...r, cleanliness: 30, broken: false }
          : r
    ),
    staff: [],
  });
  // No staff on load → timeless drydock does nothing.
  expect(sim.getSnapshot().rooms.find((r) => r.id === snackId)!.cleanliness).toBe(20);
  expect(sim.getSnapshot().rooms.find((r) => r.id === snackId)!.broken).toBe(true);
  expect(sim.getSnapshot().rooms.find((r) => r.id === cabinId)!.cleanliness).toBe(30);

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

  // Auto janitor on load: cleans snack (role pool), not cabin; still broken until Mechanic.
  save = sim.exportSaveData();
  sim.importSaveData({
    ...save,
    rooms: (save.rooms as RoomInstance[]).map((r) =>
      r.id === snackId
        ? { ...r, cleanliness: FILTHY_CLEANLINESS_THRESHOLD, broken: true }
        : r.id === cabinId
          ? { ...r, cleanliness: 30, broken: false }
          : r
    ),
    staff: [autoJanitor],
  });
  expect(sim.getSnapshot().rooms.find((r) => r.id === snackId)!.cleanliness).toBe(100);
  expect(sim.getSnapshot().rooms.find((r) => r.id === snackId)!.broken).toBe(true);
  expect(sim.getSnapshot().rooms.find((r) => r.id === cabinId)!.cleanliness).toBe(30);

  // Mechanic aboard: instant repair now that clean.
  save = sim.exportSaveData();
  sim.importSaveData({
    ...save,
    staff: [autoJanitor, mechanic],
  });
  expect(sim.getSnapshot().rooms.find((r) => r.id === snackId)!.broken).toBe(false);
});

test('at sea: clean broken takes 1 voyage-day with Mechanic; filthy broken waits for clean', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({
    ...sim.exportSaveData(),
    funds: 300000,
    selectedCruiseLength: 'weekend',
    unlockedCruiseLengths: ['day_trip', 'weekend'],
    staff: [],
  });
  expect(sim.placeZoneRect('snack', 1, 3, 3, 4, 0).ok).toBe(true);
  expect(sim.placeRoom('bunk', 8, 1, 0).ok).toBe(true);
  const id = sim.getRoomAt(1, 3, 0)!.id;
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
  const janitor: StaffMember = {
    id: 'j1',
    name: 'Jan',
    role: 'janitor',
    wagePerDay: 120,
    assignedRoomId: id,
    assignedRoomIds: [id],
    activeRoomId: id,
    tipsEarned: 0,
  };

  // Filthy + Mechanic only: drydock can't repair filthy; at sea still blocked.
  const save = sim.exportSaveData();
  sim.importSaveData({
    ...save,
    rooms: (save.rooms as RoomInstance[]).map((r) =>
      r.id === id
        ? {
            ...r,
            cleanliness: FILTHY_CLEANLINESS_THRESHOLD,
            broken: true,
            mechanicRepairProgressSec: 0,
          }
        : r
    ),
    staff: [mechanic],
  });
  expect(sim.getSnapshot().rooms.find((r) => r.id === id)!.broken).toBe(true);
  expect(sim.startVoyage().ok).toBe(true);
  // Isolate repair timing from voyage pop-ups (breakdown can re-roll every pick).
  Object.assign(sim, { legEventCheckpoints: [] });
  advanceSail(sim, DAY_SEC + 1);
  expect(sim.getSnapshot().rooms.find((r) => r.id === id)!.broken).toBe(true);

  // Fresh voyage with janitor+mechanic; break the room underway (avoid drydock instant repair on load).
  const mid = sim.exportSaveData();
  sim.importSaveData({
    ...mid,
    rooms: (mid.rooms as RoomInstance[]).map((r) =>
      r.id === id ? { ...r, cleanliness: 100, broken: false, mechanicRepairProgressSec: 0 } : r
    ),
    staff: [mechanic, janitor],
    selectedCruiseLength: 'weekend',
    unlockedCruiseLengths: ['day_trip', 'weekend'],
  });
  expect(sim.startVoyage().ok).toBe(true);
  Object.assign(sim, { legEventCheckpoints: [] });
  const live = (sim as unknown as { rooms: RoomInstance[] }).rooms.find((r) => r.id === id)!;
  live.broken = true;
  live.cleanliness = 80;
  live.mechanicRepairProgressSec = 0;
  advanceSail(sim, DAY_SEC * 0.9);
  expect(sim.getSnapshot().rooms.find((r) => r.id === id)!.broken).toBe(true);
  advanceSail(sim, DAY_SEC * 0.2);
  expect(sim.getSnapshot().rooms.find((r) => r.id === id)!.broken).toBe(false);
});

test('snapshot exposes Mechanics÷decks broken-room pop-up share for UI', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({
    ...sim.exportSaveData(),
    funds: 200000,
    deckCount: 2,
    staff: [
      {
        id: 'm1',
        name: 'Mac',
        role: 'mechanic',
        wagePerDay: 300,
        assignedRoomId: null,
        assignedRoomIds: [],
        activeRoomId: null,
        tipsEarned: 0,
      },
    ],
  });
  const popup = sim.getSnapshot().brokenRoomPopup;
  expect(popup.measure).toBe('mechanics_per_deck');
  expect(popup.mechanics).toBe(1);
  expect(popup.decks).toBe(2);
  expect(popup.density).toBe(0.5);
  expect(popup.share).toBeCloseTo(brokenRoomPopupShare(0.5), 6);
  expect(popup.curve.length).toBeGreaterThanOrEqual(4);
});

test('toilet story choices still break without density gate', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  const mechanics = Array.from({ length: 8 }, (_, i) => ({
    id: `m${i}`,
    name: `Mac${i}`,
    role: 'mechanic' as const,
    wagePerDay: 300,
    assignedRoomId: null,
    assignedRoomIds: [],
    activeRoomId: null,
    tipsEarned: 0,
  }));
  sim.importSaveData({
    ...sim.exportSaveData(),
    funds: 200000,
    vesselClassId: 'mega_leviathan',
    hullWidth: 30,
    hullHeight: 12,
    deckCount: 4,
    staff: mechanics,
  });
  expect(sim.placeRoom('toilet', 2, 2, 0).ok).toBe(true);
  expect(sim.placeRoom('bunk', 8, 1, 0).ok).toBe(true);
  const toiletId = sim.getRoomAt(2, 2, 0)!.id;
  // 8 Mechanics / 4 decks = 2/deck — density no longer gates toilet story breaks.
  expect(sim.getSnapshot().brokenRoomPopup.density).toBe(2);

  const clog = EVENT_CATALOG.find((e) => e.id === 'clogged_head_code_brown')!;
  Object.assign(sim, {
    activeEvent: { def: clog, triggeredAtLeg: 0, portName: 'Test' },
  });
  sim.resolveEventChoice('mop_and_pray');
  expect(sim.getSnapshot().rooms.find((r) => r.id === toiletId)!.broken).toBe(true);
});

test('queued random_room_breakdown breaks a clean unbroken room (non-filthy)', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({
    ...sim.exportSaveData(),
    funds: 300000,
    selectedCruiseLength: 'weekend',
    unlockedCruiseLengths: ['day_trip', 'weekend'],
    staff: [],
  });
  expect(sim.placeZoneRect('snack', 1, 3, 3, 4, 0).ok).toBe(true);
  expect(sim.placeRoom('bunk', 8, 1, 0).ok).toBe(true);
  const snackId = sim.getRoomAt(1, 3, 0)!.id;
  const save = sim.exportSaveData();
  sim.importSaveData({
    ...save,
    rooms: (save.rooms as RoomInstance[]).map((r) =>
      r.id === snackId ? { ...r, cleanliness: 90, broken: false } : r
    ),
    staff: [],
  });
  Object.assign(sim, { queuedEventIds: [RANDOM_ROOM_BREAKDOWN_EVENT_ID] });
  expect(sim.startVoyage().ok).toBe(true);

  let guard = 0;
  while (!sim.getSnapshot().activeEvent && sim.getSnapshot().phase === 'sailing' && guard < 40000) {
    sim.tick(0.25);
    guard++;
  }
  const evt = sim.getSnapshot().activeEvent;
  expect(evt?.def.id).toBe(RANDOM_ROOM_BREAKDOWN_EVENT_ID);
  const broken = sim.getSnapshot().rooms.filter((r) => r.broken);
  expect(broken).toHaveLength(1);
  expect(broken[0].cleanliness).toBeGreaterThan(FILTHY_CLEANLINESS_THRESHOLD);
});
