import type { VesselClassId } from '@/sim/types';
import { deckElevation } from '@/systems/ThreeAssets';
import { deckShellOffsetX } from '@/sim/DeckLayout';

export const hasForwardBridge = (vessel: VesselClassId): boolean =>
  vessel === 'resort_liner' || vessel === 'mega_leviathan';

/** Shared anchors keep detailed wheelhouses and berthed placeholders in the same place. */
export function bridgePlacement(vessel: VesselClassId, width: number, height: number, decks: number) {
  const offset = deckShellOffsetX(decks - 1, vessel);
  return {
    name: vessel === 'tiamat' ? 'tiamat-bridge' : hasForwardBridge(vessel) ? 'forward-bridge' : 'stern-bridge',
    x: offset + (vessel === 'tiamat' ? width - 1.55 : hasForwardBridge(vessel) ? width + 0.35 : -1.05),
    y: deckElevation(decks), z: (height - 1) / 2,
  };
}
