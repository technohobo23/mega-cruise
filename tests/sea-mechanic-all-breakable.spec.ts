import { expect, test } from '@playwright/test';
import { CRUISE_LENGTHS, FILTHY_CLEANLINESS_THRESHOLD, ROOM_CATALOG } from '@/sim/data/catalog';
import { EVENT_CATALOG } from '@/sim/data/events';
import { isNeverDirtyRoom } from '@/sim/staffing';
import { GameSim } from '@/sim/GameSim';
import type { RoomInstance, RoomTypeId, StaffMember } from '@/sim/types';

const DAY_SEC = CRUISE_LENGTHS.weekend.secondsPerDay;

/** One breakable room per category that can break at sea. */
const BREAKABLE_SAMPLES: { typeId: RoomTypeId; place: (sim: GameSim) => string }[] = [
  {
    typeId: 'bunk',
    place: (sim) => {
      expect(sim.placeRoom('bunk', 8, 1, 0).ok).toBe(true);
      return sim.getRoomAt(8, 1, 0)!.id;
    },
  },
  {
    typeId: 'snack',
    place: (sim) => {
      expect(sim.placeZoneRect('snack', 1, 3, 3, 4, 0).ok).toBe(true);
      return sim.getRoomAt(1, 3, 0)!.id;
    },
  },
  {
    typeId: 'toilet',
    place: (sim) => {
      expect(sim.placeRoom('toilet', 5, 1, 0).ok).toBe(true);
      return sim.getRoomAt(5, 1, 0)!.id;
    },
  },
  {
    typeId: 'slots',
    place: (sim) => {
      expect(sim.placeZoneRect('slots', 10, 2, 12, 4, 0).ok).toBe(true);
      return sim.getRoomAt(10, 2, 0)!.id;
    },
  },
  {
    typeId: 'medbay',
    place: (sim) => {
      expect(sim.placeZoneRect('medbay', 14, 2, 16, 3, 0).ok).toBe(true);
      return sim.getRoomAt(14, 2, 0)!.id;
    },
  },
];

function advanceSail(sim: GameSim, seconds: number): void {
  let sailed = 0;
  let guard = 0;
  while (sailed < seconds - 1e-6 && guard < 40000) {
    const snap = sim.getSnapshot();
    if (snap.phase !== 'sailing') break;
    if (snap.activeEvent) {
      const choice = snap.activeEvent.def.choices.find((c) => sim.isChoiceAvailable(c));
      if (choice) sim.resolveEventChoice(choice.id);
      else break;
    } else {
      sim.tick(0.25);
      sailed += 0.25;
    }
    guard++;
  }
}

function staffMember(
  id: string,
  role: StaffMember['role'],
  assignedRoomId: string | null = null
): StaffMember {
  return {
    id,
    name: id,
    role,
    wagePerDay: 200,
    assignedRoomId,
    assignedRoomIds: assignedRoomId ? [assignedRoomId] : [],
    activeRoomId: assignedRoomId,
    tipsEarned: 0,
  };
}

for (const sample of BREAKABLE_SAMPLES) {
  test(`sea Mechanic 1-day repair works for breakable ${sample.typeId} (${ROOM_CATALOG[sample.typeId].category})`, () => {
    expect(isNeverDirtyRoom(sample.typeId)).toBe(false);

    const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
    sim.importSaveData({
      ...sim.exportSaveData(),
      funds: 500000,
      reputation: 100,
      vesselClassId: 'mega_leviathan',
      hullWidth: 30,
      hullHeight: 12,
      deckCount: 1,
      selectedCruiseLength: 'weekend',
      unlockedCruiseLengths: ['day_trip', 'weekend'],
      unlockedTech: ['unlock_medbay', 'smart_manager'],
      staff: [],
    });
    // Always need a bunk for voyage boarding when sample isn't cabin.
    if (sample.typeId !== 'bunk') {
      expect(sim.placeRoom('bunk', 20, 1, 0).ok).toBe(true);
    }
    const id = sample.place(sim);
    const isCabin = ROOM_CATALOG[sample.typeId].category === 'cabin';
    // Dirt coverage keeps the room non-filthy so 1-day sea repair can finish.
    const cleaner = isCabin
      ? staffMember('hk1', 'housekeeping', id)
      : staffMember('j1', 'janitor', id);

    const save = sim.exportSaveData();
    sim.importSaveData({
      ...save,
      rooms: (save.rooms as RoomInstance[]).map((r) =>
        r.id === id
          ? {
              ...r,
              cleanliness: FILTHY_CLEANLINESS_THRESHOLD + 40,
              broken: true,
              mechanicRepairProgressSec: 0,
            }
          : r
      ),
      staff: [staffMember('m1', 'mechanic'), cleaner],
      selectedCruiseLength: 'weekend',
      unlockedCruiseLengths: ['day_trip', 'weekend'],
    });

    expect(sim.startVoyage().ok).toBe(true);
    advanceSail(sim, DAY_SEC * 0.9);
    expect(sim.getSnapshot().rooms.find((r) => r.id === id)!.broken).toBe(true);
    advanceSail(sim, DAY_SEC * 0.2);
    expect(sim.getSnapshot().rooms.find((r) => r.id === id)!.broken).toBe(false);
  });
}

test('toilet story choice skips break and rewords log when Ship Head already broken', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({
    ...sim.exportSaveData(),
    funds: 200000,
    staff: [],
  });
  expect(sim.placeRoom('toilet', 2, 2, 0).ok).toBe(true);
  expect(sim.placeRoom('bunk', 8, 1, 0).ok).toBe(true);
  const toiletId = sim.getRoomAt(2, 2, 0)!.id;

  const save = sim.exportSaveData();
  sim.importSaveData({
    ...save,
    rooms: (save.rooms as RoomInstance[]).map((r) =>
      r.id === toiletId
        ? { ...r, broken: true, cleanliness: 50, mechanicRepairProgressSec: 0 }
        : r
    ),
  });

  const clog = EVENT_CATALOG.find((e) => e.id === 'clogged_head_code_brown')!;
  Object.assign(sim, {
    activeEvent: { def: clog, triggeredAtLeg: 0, portName: 'Test' },
  });
  sim.resolveEventChoice('mop_and_pray');

  const toilet = sim.getSnapshot().rooms.find((r) => r.id === toiletId)!;
  expect(toilet.broken).toBe(true);
  // cleanlinessDelta still applies ship-wide; breakRandomToilet itself was skipped (no min-10 clamp).
  expect(toilet.cleanliness).toBe(32);
  const log = sim.getSnapshot().logs[0]?.text ?? '';
  expect(log).toContain('already out of order');
});
