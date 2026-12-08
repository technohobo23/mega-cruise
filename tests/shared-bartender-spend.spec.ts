import { expect, test } from '@playwright/test';
import { ROOM_CATALOG } from '@/sim/data/catalog';
import { GameSim } from '@/sim/GameSim';
import {
  eligibleAssignmentHint,
  roomSpendStaffFactor,
  roomWantsSharedServiceRole,
} from '@/sim/staffing';
import type { StaffMember } from '@/sim/types';

test('Cocktail / Cabana / Bar join shared Bartender pool with Theater show-bar', () => {
  expect(roomWantsSharedServiceRole('cocktail_bar', 'bartender')).toBe(true);
  expect(roomWantsSharedServiceRole('cabana', 'bartender')).toBe(true);
  expect(roomWantsSharedServiceRole('bar', 'bartender')).toBe(true);
  expect(roomWantsSharedServiceRole('theater', 'bartender')).toBe(true);
  expect(roomWantsSharedServiceRole('slots', 'waiter')).toBe(true);
  expect(roomWantsSharedServiceRole('pool', 'waiter')).toBe(true);
});

test('one floating Bartender cannot fully staff cocktail AND fully bump theater spend', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({
    ...sim.exportSaveData(),
    funds: 500000,
    reputation: 100,
    vesselClassId: 'mega_leviathan',
    hullWidth: 30,
    hullHeight: 12,
    deckCount: 1,
    unlockedTech: ['unlock_theater'],
    voyageNumber: 8,
    staff: [],
  });
  expect(sim.placeZoneRect('cocktail_bar', 1, 3, 3, 4, 0).ok).toBe(true);
  expect(sim.placeZoneRect('show_lounge', 5, 1, 8, 4, 0).ok).toBe(true);
  const lounge = sim.getRoomAt(5, 1, 0)!;
  expect(sim.upgradeRoomZone(lounge.id, 'theater')).toEqual({ ok: true });
  expect(sim.placeRoom('bunk', 12, 1, 0).ok).toBe(true);
  const cocktailId = sim.getRoomAt(1, 3, 0)!.id;
  const theaterId = sim.getRoomAt(5, 1, 0)!.id;
  expect(sim.getSnapshot().rooms.find((r) => r.id === theaterId)!.typeId).toBe('theater');

  const bartender: StaffMember = {
    id: 'b1',
    name: 'Floater',
    role: 'bartender',
    wagePerDay: 180,
    assignedRoomId: null,
    assignedRoomIds: [],
    activeRoomId: null,
    tipsEarned: 0,
  };
  sim.importSaveData({ ...sim.exportSaveData(), staff: [bartender] });

  const map = sim.computeRoomStaffingMap();
  const cocktail = map[cocktailId];
  const theater = map[theaterId];

  // Split share — neither room gets a full 1.0 covering from one floater.
  expect(cocktail.coveringStaffCount).toBeGreaterThan(0);
  expect(cocktail.coveringStaffCount).toBeLessThan(1);
  expect(theater.spendCoveringStaffCount ?? 0).toBeGreaterThan(0);
  expect(theater.spendCoveringStaffCount ?? 0).toBeLessThan(1);

  const theaterSpend = roomSpendStaffFactor('theater', theater);
  expect(theaterSpend).toBeGreaterThan(1);
  expect(theaterSpend).toBeLessThan(ROOM_CATALOG.theater.spendStaffBonus!);
});

test('spend bump is proportional to covering share', () => {
  const bonus = ROOM_CATALOG.slots.spendStaffBonus!;
  expect(roomSpendStaffFactor('slots', { coveringStaffCount: 0, multiplier: 1 })).toBe(1);
  expect(roomSpendStaffFactor('slots', { coveringStaffCount: 1, multiplier: 1 })).toBe(bonus);
  expect(
    roomSpendStaffFactor('slots', { coveringStaffCount: 0.5, multiplier: 1 })
  ).toBeCloseTo(1 + (bonus - 1) * 0.5, 5);
});

test('Bartender hints drop Pool Deck; Waiter hints include Pool Deck + Blackjack', () => {
  expect(eligibleAssignmentHint('bartender', 0)).not.toMatch(/Pool Deck/i);
  expect(eligibleAssignmentHint('bartender', 0)).toMatch(/Cocktail Bar/i);
  expect(eligibleAssignmentHint('waiter', 0)).toMatch(/Pool Deck/i);
  expect(eligibleAssignmentHint('waiter', 0)).toMatch(/Blackjack/i);
  expect(eligibleAssignmentHint('waiter', 3)).toMatch(/Pool Deck/i);
});
