import type { VesselClassId } from '@/sim/types';
import { deckElevation } from '@/systems/ThreeAssets';
import { deckColumnOffsetX, deckShellOffsetX } from '@/sim/DeckLayout';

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

/** Protect decking beneath the wheelhouse and platform, including exterior aprons. */
export function isBridgeDeckCell(vessel: VesselClassId, width: number, height: number, decks: number,
  x: number, y: number, z: number): boolean {
  if (z !== decks - 1) return false;
  const anchor = bridgePlacement(vessel, width, height, decks);
  const centerX = anchor.x - deckColumnOffsetX(z, vessel);
  const forward = hasForwardBridge(vessel);
  const minX = centerX - (vessel === 'tiamat' ? 2.2 : forward ? 0.98 : 0.7);
  const maxX = centerX + (vessel === 'tiamat' ? 2.8 : forward ? 1.06 : 0.7);
  const halfBeam = vessel === 'tiamat' || forward ? height / 2 + 0.7 : Math.max(1.7, height * 0.45) / 2 + 0.2;
  return x + 0.5 > minX && x - 0.5 < maxX && y + 0.5 > anchor.z - halfBeam && y - 0.5 < anchor.z + halfBeam;
}
