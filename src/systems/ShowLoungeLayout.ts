import type { PlacementRotation } from '@/sim/types';
import type { BuiltWallQuery, WallEdge } from '@/systems/FurnitureOrientation';

type Cell = { x: number; y: number };
const INWARD = [{ x: 0, y: 1 }, { x: -1, y: 0 }, { x: 0, y: -1 }, { x: 1, y: 0 }];
export const SHOW_STAGE_HEIGHT = 0.065;

export interface ShowStageLayout {
  cell: Cell;
  position: Cell;
  width: number;
  depth: number;
  rotation: PlacementRotation;
}

/** One continuous stage, centered along a side of the room. R selects the next side. */
export function showLoungeStage(
  cells: readonly Cell[],
  rotation: PlacementRotation = 0,
  doorsFor: (cell: Cell) => readonly WallEdge[] = () => [],
  hasWall?: BuiltWallQuery
): ShowStageLayout | null {
  if (!cells.length) return null;
  const occupied = new Set(cells.map(c => `${c.x},${c.y}`));
  const doors = new Set(cells.filter(c => doorsFor(c).length > 0 && cells.length > 1).map(c => `${c.x},${c.y}`));
  const minX = Math.min(...cells.map(c => c.x)), maxX = Math.max(...cells.map(c => c.x));
  const minY = Math.min(...cells.map(c => c.y)), maxY = Math.max(...cells.map(c => c.y));
  const center = { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
  const perimeter = (cell: Cell, edge: number) => {
    const v = INWARD[edge];
    return !occupied.has(`${cell.x - v.x},${cell.y - v.y}`);
  };
  // Begin against a real bulkhead when present. Manual turns can face any side.
  const scores = INWARD.map((_, edge) => cells.filter(c => perimeter(c, edge) && !doors.has(`${c.x},${c.y}`)
    && (!hasWall || hasWall(c, edge as WallEdge))).length);
  if (Math.max(...scores) === 0) {
    for (let edge = 0; edge < 4; edge++) scores[edge] = cells.filter(c => perimeter(c, edge) && !doors.has(`${c.x},${c.y}`)).length;
  }
  const base = scores.indexOf(Math.max(...scores));
  for (let turn = 0; turn < 4; turn++) {
    const edge = ((base + rotation + turn) % 4) as PlacementRotation;
    const inward = INWARD[edge], horizontal = edge % 2 === 0;
    const span = horizontal ? maxY - minY + 1 : maxX - minX + 1;
    const desiredDepth = Math.max(1, Math.min(span - 1, Math.round(span * 0.28)));
    for (let depthCells = desiredDepth; depthCells >= 1; depthCells--) {
      const rows = new Map<number, Cell[]>();
      for (const cell of cells) {
        if (!perimeter(cell, edge)) continue;
        if (Array.from({ length: depthCells }, (_, i) => `${cell.x + inward.x * i},${cell.y + inward.y * i}`)
          .some(key => !occupied.has(key) || doors.has(key))) continue;
        const line = horizontal ? cell.y : cell.x;
        const row = rows.get(line) ?? [];
        row.push(cell); rows.set(line, row);
      }
      const candidates: { cells: Cell[]; distance: number }[] = [];
      for (const row of rows.values()) {
        row.sort((a, b) => horizontal ? a.x - b.x : a.y - b.y);
        let run: Cell[] = [];
        for (const cell of row) {
          const last = run[run.length - 1];
          if (last && (horizontal ? cell.x - last.x : cell.y - last.y) > 1) { addRun(run); run = []; }
          run.push(cell);
        }
        addRun(run);
        function addRun(runCells: Cell[]) {
          if (!runCells.length) return;
          const first = runCells[0], last = runCells[runCells.length - 1];
          candidates.push({ cells: runCells, distance: Math.hypot((first.x + last.x) / 2 - center.x,
            (first.y + last.y) / 2 - center.y) });
        }
      }
      candidates.sort((a, b) => b.cells.length - a.cells.length || a.distance - b.distance);
      const run = candidates[0]?.cells;
      if (!run) continue;
      const first = run[0], last = run[run.length - 1];
      const width = Math.min(run.length - 0.16, Math.max(0.78, run.length * 0.72));
      const depth = depthCells - 0.16;
      const across = horizontal ? center.x : center.y;
      const start = (horizontal ? first.x : first.y) - 0.42 + width / 2;
      const end = (horizontal ? last.x : last.y) + 0.42 - width / 2;
      const mid = Math.max(start, Math.min(end, across));
      const offset = (depthCells - 1) / 2;
      const position = horizontal ? { x: mid, y: first.y + inward.y * offset }
        : { x: first.x + inward.x * offset, y: mid };
      const cell = cells.reduce((a, b) => Math.hypot(a.x - position.x, a.y - position.y)
        <= Math.hypot(b.x - position.x, b.y - position.y) ? a : b);
      return { cell, position, width, depth, rotation: edge };
    }
  }
  return null;
}

/** Includes the apron/steps and chair clearance so seating cannot overlap the stage. */
export function showStageOccupies(stage: ShowStageLayout, cell: Cell): boolean {
  const dx = cell.x - stage.position.x, dy = cell.y - stage.position.y;
  const angle = stage.rotation * Math.PI / 2;
  const x = dx * Math.cos(angle) + dy * Math.sin(angle);
  const z = -dx * Math.sin(angle) + dy * Math.cos(angle);
  return Math.abs(x) < stage.width / 2 + 0.4 && z > -stage.depth / 2 - 0.4 && z < stage.depth / 2 + 0.5;
}

export function showPerformerPost(stage: ShowStageLayout, index: number, count: number): Cell {
  const columns = Math.max(1, Math.floor((stage.width - 0.2) / 0.36));
  const rows = Math.max(1, Math.floor((stage.depth - 0.2) / 0.3));
  const columnCount = Math.min(count, columns);
  const row = Math.floor(index / columns) % rows;
  const x = ((index % columns) - (columnCount - 1) / 2) * Math.min(0.42, (stage.width - 0.3) / columnCount);
  const z = Math.min(0.12, stage.depth / 2 - 0.25) - row * 0.3;
  const angle = -stage.rotation * Math.PI / 2;
  return { x: stage.position.x + x * Math.cos(angle) + z * Math.sin(angle),
    y: stage.position.y - x * Math.sin(angle) + z * Math.cos(angle) };
}
