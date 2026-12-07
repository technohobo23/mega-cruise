import { DeckManager, type StairCell, type StairMode } from '@/core/DeckManager';
import { ROOM_CATALOG } from '@/sim/data/catalog';
import type { RoomInstance } from '@/sim/types';

/** Shared by the hover preview and click so a clear upper deck gets the same verdict. */
export function evaluateStairPlacement(
  deck: DeckManager, rooms: readonly RoomInstance[], mode: StairMode,
  x: number, y: number, z: number,
): { plan: StairCell[] | null; error?: string } {
  const plan = deck.planStairPlacement(mode, x, y, z);
  if (!plan) {
    const error = mode === 'single' && deck.getDeckCount() === 1
      ? 'Single Stair needs another deck. Add a deck first.'
      : 'Stairs need solid decking on every affected deck; this position reaches an edge, opening or fixed structure (including rounded corners).';
    return { plan, error };
  }
  for (const cell of plan) {
    const room = rooms.find(room => room.z === cell.z && room.cells.some(c => c.x === cell.x && c.y === cell.y));
    if (!room) continue;
    const neighbor = z + 1 < deck.getDeckCount() ? z + 1 : z - 1;
    const hint = mode === 'column' && neighbor >= 0 && cell.z !== z && cell.z !== neighbor
      ? ` Choose Single Stair to connect only Decks ${Math.min(z, neighbor) + 1} and ${Math.max(z, neighbor) + 1}.`
      : ' Choose another cell or clear that room first.';
    return { plan, error: `Blocked by ${ROOM_CATALOG[room.typeId].name} (${room.code}) on Deck ${cell.z + 1}.${hint}` };
  }
  return { plan };
}
