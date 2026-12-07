import type { VesselClassId } from '@/sim/types';
import { TIAMAT_BRIDGE, TIAMAT_CROSSWAY, TIAMAT_STACKS, TIAMAT_STERN, tiamatSternProfile } from '@/sim/DeckLayout';
import { deckCorner } from '@/sim/DeckCorners';

export { TIAMAT_STERN } from '@/sim/DeckLayout';

export function isVesselStructureCell(vessel: VesselClassId, decks: number, x: number, y: number, z: number, width: number): boolean {
  return vessel === 'tiamat' && z === decks - 1 && (
    (x >= width - TIAMAT_BRIDGE.aftColumns && x < width) ||
    (x >= TIAMAT_STACKS.minX && x <= TIAMAT_STACKS.maxX && y >= TIAMAT_STACKS.minY && y <= TIAMAT_STACKS.maxY));
}

export function isVesselDeckCell(vessel: VesselClassId, width: number, height: number, decks: number,
  x: number, y: number, z: number): boolean {
  if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(z) ||
    x < 0 || y < 0 || z < 0 || x >= width || y >= height || z >= decks) return false;
  if (vessel !== 'tiamat') return true;
  if (z === TIAMAT_CROSSWAY.deck && x === TIAMAT_CROSSWAY.walkColumn &&
    y >= TIAMAT_STERN.wingWidth - 1 && y <= height - TIAMAT_STERN.wingWidth) return true;
  // Canyon uses shared-grid columns (no per-level stern-row growth).
  if (z >= TIAMAT_STERN.canyonStartDeck && x < TIAMAT_STERN.canyonLength &&
    y >= TIAMAT_STERN.wingWidth && y < height - TIAMAT_STERN.wingWidth &&
    !(z === TIAMAT_CROSSWAY.deck && x === TIAMAT_CROSSWAY.walkColumn)) return false;
  // Partial rounded tiles carry carpet and foot traffic; construction reserves them separately.
  if (deckCorner(width, height, x, y)) return true;
  const stern = tiamatSternProfile(height, z);
  // Test the whole tile against the quadratic corners, including the canyon's inner returns.
  const roundedEdge = (distance: number): number => stern.x + stern.radius *
    Math.pow(1 - Math.sqrt(Math.max(0, Math.min(stern.radius, distance)) / stern.radius), 2);
  for (const side of [-0.5, 0.5]) {
    const row = y + side;
    let edge = roundedEdge(Math.min(row + 0.72, height - 0.28 - row));
    if (z >= TIAMAT_STERN.canyonStartDeck && x < TIAMAT_STERN.canyonLength) {
      const inner = y < TIAMAT_STERN.wingWidth ? TIAMAT_STERN.wingWidth - 0.5 - row
        : row - (height - TIAMAT_STERN.wingWidth - 0.5);
      edge = Math.max(edge, roundedEdge(inner));
    }
    if (x - 0.5 < edge - 1e-8) return false;
  }
  return true;
}
