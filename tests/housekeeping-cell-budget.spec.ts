import { expect, test } from '@playwright/test';
import { HOUSEKEEPING_BUDGET, JANITOR_CELL_BUDGET, STAFF_ROLE_INFO } from '@/sim/data/catalog';
import { GameSim } from '@/sim/GameSim';
import {
  eligibleAssignmentHint,
  housekeepingBudgetRemaining,
  housekeepingCellCostForRoom,
  housekeepingCellsUsed,
  janitorBudgetRemaining,
  janitorCellCostForRoom,
} from '@/sim/staffing';
import type { RoomInstance, StaffMember } from '@/sim/types';

function blankSim() {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({ ...sim.exportSaveData(), funds: 100_000, rooms: [], staff: [] });
  return sim;
}

function cabin(
  id: string,
  typeId: 'bunk' | 'cabin' | 'deluxe_cabin',
  cells: Array<{ x: number; y: number }>
): RoomInstance {
  return {
    id,
    code: id,
    typeId,
    x: cells[0].x,
    y: cells[0].y,
    z: 0,
    cells,
    cleanliness: 100,
    broken: false,
  };
}

test('housekeeping coverage costs cabin footprint cells, not tier weights', () => {
  const single1 = cabin('s1', 'bunk', [{ x: 0, y: 1 }]);
  const single6 = cabin('s6', 'bunk', [
    { x: 2, y: 1 },
    { x: 3, y: 1 },
    { x: 2, y: 2 },
    { x: 3, y: 2 },
    { x: 2, y: 3 },
    { x: 3, y: 3 },
  ]);
  const double2 = cabin('d2', 'cabin', [
    { x: 5, y: 1 },
    { x: 6, y: 1 },
  ]);
  const deluxe3 = cabin('x3', 'deluxe_cabin', [
    { x: 8, y: 1 },
    { x: 9, y: 1 },
    { x: 8, y: 2 },
  ]);

  expect(housekeepingCellCostForRoom(single1)).toBe(1);
  expect(housekeepingCellCostForRoom(single6)).toBe(6);
  expect(housekeepingCellCostForRoom(double2)).toBe(2);
  expect(housekeepingCellCostForRoom(deluxe3)).toBe(3);

  const keeper: StaffMember = {
    id: 'hk-1',
    name: 'Rosa',
    role: 'housekeeping',
    wagePerDay: 140,
    assignedRoomId: single6.id,
    assignedRoomIds: [single6.id, double2.id],
    activeRoomId: single6.id,
    tipsEarned: 0,
  };
  const rooms = [single1, single6, double2, deluxe3];
  expect(housekeepingCellsUsed(keeper, rooms)).toBe(8);
  expect(housekeepingBudgetRemaining(keeper, rooms)).toBe(HOUSEKEEPING_BUDGET - 8);
  expect(HOUSEKEEPING_BUDGET).toBe(12);

  const perk = STAFF_ROLE_INFO.housekeeping.perkSummary;
  expect(perk).toContain(`${HOUSEKEEPING_BUDGET} cells`);
  expect(perk).not.toMatch(/weight|Single 1|Double 2|Deluxe 3/);
  expect(eligibleAssignmentHint('housekeeping', 4)).toContain(
    `budget ${HOUSEKEEPING_BUDGET} cells by cabin size`
  );
});

test('toggleHousekeepingRoom enforces the 12-cell footprint budget', () => {
  const sim = blankSim();
  expect(sim.placeZoneRect('bunk', 0, 1, 2, 3, 0).ok).toBe(true); // 3×3 = 9 cells
  expect(sim.placeZoneRect('bunk', 4, 1, 5, 2, 0).ok).toBe(true); // 2×2 = 4 cells
  expect(sim.placeRoom('bunk', 7, 1, 0).ok).toBe(true); // 1 cell

  const rooms = sim.getRooms();
  const big = rooms.find((r) => r.cells.length === 9)!;
  const mid = rooms.find((r) => r.cells.length === 4)!;
  const tiny = rooms.find((r) => r.cells.length === 1)!;

  sim.importSaveData({
    ...sim.exportSaveData(),
    staff: [
      {
        id: 'hk-1',
        name: 'Rosa',
        role: 'housekeeping',
        wagePerDay: 140,
        assignedRoomId: null,
        assignedRoomIds: [],
        activeRoomId: null,
        tipsEarned: 0,
      },
    ],
    nextStaffSeq: 2,
  });

  expect(sim.toggleHousekeepingRoom('hk-1', big.id)).toEqual({ ok: true });
  expect(sim.toggleHousekeepingRoom('hk-1', mid.id)).toMatchObject({
    ok: false,
    message: expect.stringContaining('Need 4 cells'),
  });
  expect(sim.toggleHousekeepingRoom('hk-1', tiny.id)).toEqual({ ok: true });

  const member = sim.getSnapshot().staff[0];
  expect(housekeepingCellsUsed(member, sim.getRooms())).toBe(10);
  expect(housekeepingBudgetRemaining(member, sim.getRooms())).toBe(2);
});

test('janitor cell budget helpers stay independent of housekeeping', () => {
  const toilet: RoomInstance = {
    id: 't1',
    code: 'T1',
    typeId: 'toilet',
    x: 0,
    y: 1,
    z: 0,
    cells: [{ x: 0, y: 1 }],
    cleanliness: 100,
    broken: false,
  };
  const buffet: RoomInstance = {
    id: 'b1',
    code: 'B1',
    typeId: 'buffet',
    x: 2,
    y: 1,
    z: 0,
    cells: [
      { x: 2, y: 1 },
      { x: 3, y: 1 },
      { x: 4, y: 1 },
      { x: 2, y: 2 },
      { x: 3, y: 2 },
      { x: 4, y: 2 },
    ],
    cleanliness: 100,
    broken: false,
  };
  const janitor: StaffMember = {
    id: 'j-1',
    name: 'Carl',
    role: 'janitor',
    wagePerDay: 120,
    assignedRoomId: buffet.id,
    assignedRoomIds: [buffet.id],
    activeRoomId: buffet.id,
    tipsEarned: 0,
  };

  expect(janitorCellCostForRoom(toilet)).toBe(1);
  expect(janitorCellCostForRoom(buffet)).toBe(6);
  expect(janitorBudgetRemaining(janitor, [toilet, buffet])).toBe(JANITOR_CELL_BUDGET - 6);
  expect(JANITOR_CELL_BUDGET).toBe(35); // FlowRider 5×7
  expect(STAFF_ROLE_INFO.janitor.perkSummary).toContain(`${JANITOR_CELL_BUDGET} cells`);

  // One FlowRider (fixed 5×7) exactly fills the janitor cell budget.
  const flowCells: { x: number; y: number }[] = [];
  for (let y = 1; y <= 7; y++) for (let x = 1; x <= 5; x++) flowCells.push({ x, y });
  const flowrider: RoomInstance = {
    id: 'surf-1',
    code: 'SURF',
    typeId: 'flowrider',
    x: 1,
    y: 1,
    z: 1,
    cells: flowCells,
    cleanliness: 100,
    broken: false,
  };
  expect(flowrider.cells.length).toBe(35);
  expect(janitorCellCostForRoom(flowrider)).toBe(35);
  const onFlow: StaffMember = {
    ...janitor,
    assignedRoomId: flowrider.id,
    assignedRoomIds: [flowrider.id],
    activeRoomId: flowrider.id,
  };
  expect(janitorBudgetRemaining(onFlow, [flowrider])).toBe(0);
});
