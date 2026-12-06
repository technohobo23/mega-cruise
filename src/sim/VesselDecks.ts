import type { VesselClassId } from '@/sim/types';
import { TIAMAT_STERN, tiamatSternProfile, tiamatSternRows } from '@/sim/DeckLayout';

export { TIAMAT_STERN } from '@/sim/DeckLayout';

export function isVesselDeckCell(vessel: VesselClassId, width: number, height: number, decks: number,
  x: number, y: number, z: number): boolean {
  if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(z) ||
    x < 0 || y < 0 || z < 0 || x >= width || y >= height || z >= decks) return false;
  if (vessel !== 'tiamat') return true;
  if (z >= TIAMAT_STERN.canyonStartDeck && x < TIAMAT_STERN.canyonLength + tiamatSternRows(z) &&
    y >= TIAMAT_STERN.wingWidth && y < height - TIAMAT_STERN.wingWidth) return false;
  const stern = tiamatSternProfile(height, z);
  // Test the whole tile against the quadratic corners, including the canyon's inner returns.
  const roundedEdge = (distance: number): number => stern.x + stern.radius *
    Math.pow(1 - Math.sqrt(Math.max(0, Math.min(stern.radius, distance)) / stern.radius), 2);
  for (const side of [-0.5, 0.5]) {
    const row = y + side;
    let edge = roundedEdge(Math.min(row + 0.72, height - 0.28 - row));
    if (z >= TIAMAT_STERN.canyonStartDeck && x < TIAMAT_STERN.canyonLength + tiamatSternRows(z)) {
      const inner = y < TIAMAT_STERN.wingWidth ? TIAMAT_STERN.wingWidth - 0.5 - row
        : row - (height - TIAMAT_STERN.wingWidth - 0.5);
      edge = Math.max(edge, roundedEdge(inner));
    }
    if (x - 0.5 < edge - 1e-8) return false;
  }
  return true;
}
