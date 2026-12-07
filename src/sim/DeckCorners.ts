/** A quarter-circle and its inward-facing quadrant, in construction-grid coordinates. */
export interface DeckCorner {
  x: number;
  y: number;
  inwardX: number;
  inwardY: number;
}

/** Curved wall orientation: top-left, top-right, bottom-right, bottom-left. */
export function curvedWallCorner(wall: { x: number; y: number; edge: number }): DeckCorner {
  return { x: wall.x, y: wall.y, inwardX: wall.edge === 0 || wall.edge === 3 ? 1 : -1,
    inwardY: wall.edge < 2 ? 1 : -1 };
}

export function deckCorner(width: number, height: number, x: number, y: number): DeckCorner | null {
  if (width < 2 || height < 2 || (x !== 0 && x !== width - 1) || (y !== 0 && y !== height - 1)) return null;
  return { x, y, inwardX: x === 0 ? 1 : -1, inwardY: y === 0 ? 1 : -1 };
}

export function deckCorners(width: number, height: number): DeckCorner[] {
  return [[0, 0], [width - 1, 0], [width - 1, height - 1], [0, height - 1]]
    .flatMap(([x, y]) => deckCorner(width, height, x, y) ?? []);
}

export function isCornerExteriorEdge(corner: DeckCorner, edge: number): boolean {
  return edge === (corner.inwardX > 0 ? 3 : 1) || edge === (corner.inwardY > 0 ? 0 : 2);
}

/** Arc endpoints meet the adjacent straight panels exactly at the tile boundaries. */
export function cornerArc(corner: DeckCorner, segments = 24): { x: number; y: number }[] {
  const cx = corner.x + corner.inwardX * 0.5, cy = corner.y + corner.inwardY * 0.5;
  return Array.from({ length: segments + 1 }, (_, i) => {
    const angle = i / segments * Math.PI / 2;
    return { x: cx - corner.inwardX * Math.cos(angle), y: cy - corner.inwardY * Math.sin(angle) };
  });
}

/** Convex floor polygon, in deck X/Y coordinates. */
export function cornerFloor(corner: DeckCorner): { x: number; y: number }[] {
  return [{ x: corner.x + corner.inwardX * 0.5, y: corner.y + corner.inwardY * 0.5 }, ...cornerArc(corner)];
}
