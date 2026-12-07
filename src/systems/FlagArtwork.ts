import type { FlagId } from '@/sim/types';

type Point = readonly [number, number];
type Mark = { color: string; points: readonly Point[] } | { color: string; circle: readonly [number, number, number] };
type Artwork = { field: string; marks: readonly Mark[] };

// One set of vector artwork supplies both the registry cards and the ship's cloth texture.
// Coordinates describe a 3:2 maritime ensign, independent of browser fonts or emoji support.
const ARTWORK: Record<FlagId, Artwork> = {
  domestic: {
    field: '#123a61', marks: [
      { color: '#48b9dc', points: [[0, 76], [180, 76], [180, 120], [0, 120]] },
      { color: '#f4ead0', points: [[0, 88], [180, 88], [180, 100], [0, 100]] },
      { color: '#f4ead0', circle: [90, 51, 34] },
      { color: '#123a61', circle: [90, 51, 29] },
      { color: '#f1c65a', circle: [90, 30, 8] },
      { color: '#123a61', circle: [90, 30, 4] },
      { color: '#f1c65a', points: [[87, 36], [93, 36], [93, 63], [102, 60], [108, 52], [102, 52], [111, 44], [115, 57], [111, 55], [107, 66], [90, 74], [73, 66], [69, 55], [65, 57], [69, 44], [78, 52], [72, 52], [78, 60], [87, 63]] },
      { color: '#f1c65a', points: [[77, 41], [103, 41], [103, 47], [77, 47]] },
    ],
  },
  tax_haven: {
    field: '#087d86', marks: [
      { color: '#f4cf62', circle: [126, 35, 21] },
      { color: '#35b9c5', points: [[0, 80], [36, 74], [72, 81], [108, 74], [144, 81], [180, 74], [180, 120], [0, 120]] },
      { color: '#fff0c6', points: [[0, 99], [36, 93], [72, 100], [108, 93], [144, 100], [180, 93], [180, 102], [144, 109], [108, 102], [72, 109], [36, 102], [0, 108]] },
      { color: '#f4cf62', points: [[30, 88], [50, 80], [71, 83], [84, 90], [30, 90]] },
      { color: '#fff0c6', points: [[48, 83], [57, 52], [60, 37], [65, 38], [64, 55], [57, 84]] },
      { color: '#fff0c6', points: [[62, 37], [42, 32], [28, 40], [41, 21], [57, 26], [48, 11], [65, 20], [68, 29], [82, 17], [96, 24], [79, 27], [70, 36], [89, 39], [98, 53], [76, 45], [66, 40], [69, 61], [58, 49]] },
    ],
  },
  sealand_offshore: {
    field: '#bd3849', marks: [
      { color: '#192634', points: [[0, 120], [180, 0], [180, 120]] },
      { color: '#f4eddc', points: [[0, 101], [152, 0], [180, 0], [180, 19], [28, 120], [0, 120]] },
      { color: '#f1c65a', points: [[28, 20], [39, 31], [49, 15], [59, 31], [71, 20], [66, 45], [33, 45]] },
      { color: '#f1c65a', points: [[34, 49], [65, 49], [65, 54], [34, 54]] },
    ],
  },
  false_cargo: {
    field: '#ad4c37', marks: [
      { color: '#203e52', points: [[0, 0], [180, 0], [180, 14], [0, 14]] },
      { color: '#203e52', points: [[0, 106], [180, 106], [180, 120], [0, 120]] },
      { color: '#f4dfab', points: [[90, 20], [144, 60], [90, 100], [36, 60]] },
      { color: '#203e52', points: [[62, 55], [86, 55], [86, 78], [62, 78]] },
      { color: '#203e52', points: [[94, 55], [118, 55], [118, 78], [94, 78]] },
      { color: '#203e52', points: [[78, 29], [102, 29], [102, 50], [78, 50]] },
      { color: '#ad4c37', points: [[87, 29], [93, 29], [93, 38], [87, 38]] },
      { color: '#ad4c37', points: [[71, 55], [77, 55], [77, 65], [71, 65]] },
      { color: '#ad4c37', points: [[103, 55], [109, 55], [109, 65], [103, 65]] },
    ],
  },
};

export function registryFlagSvg(id: FlagId): string {
  const art = ARTWORK[id];
  const marks = art.marks.map(mark => 'circle' in mark
    ? `<circle fill="${mark.color}" cx="${mark.circle[0]}" cy="${mark.circle[1]}" r="${mark.circle[2]}"/>`
    : `<polygon fill="${mark.color}" points="${mark.points.map(p => p.join(',')).join(' ')}"/>`).join('');
  return `<svg class="registry-flag" data-flag-art="${id}" viewBox="0 0 180 120" aria-hidden="true"><path fill="${art.field}" d="M0 0h180v120H0z"/>${marks}</svg>`;
}

function contains(mark: Mark, x: number, y: number): boolean {
  if ('circle' in mark) return (x - mark.circle[0]) ** 2 + (y - mark.circle[1]) ** 2 <= mark.circle[2] ** 2;
  let inside = false;
  const points = mark.points;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [ax, ay] = points[i], [bx, by] = points[j];
    if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}

/** Rasterize the same simple vectors without DOM, async image loading, or external assets. */
export function registryFlagPixels(id: FlagId, size = 256): Uint8Array {
  const art = ARTWORK[id];
  const rgb = (hex: string) => [1, 3, 5].map(start => parseInt(hex.slice(start, start + 2), 16));
  const background = rgb(art.field), marks = art.marks.map(mark => ({ mark, rgb: rgb(mark.color) }));
  const data = new Uint8Array(size * size * 4);
  for (let row = 0; row < size; row++) for (let col = 0; col < size; col++) {
    const x = (col + 0.5) / size * 180, y = (1 - (row + 0.5) / size) * 120;
    let color = background;
    for (const entry of marks) if (contains(entry.mark, x, y)) color = entry.rgb;
    const offset = (row * size + col) * 4;
    data.set(color, offset); data[offset + 3] = 255;
  }
  return data;
}
