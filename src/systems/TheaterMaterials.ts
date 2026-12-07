import * as THREE from 'three';
import { ThreeAssets } from '@/systems/ThreeAssets';

/** Shared, seamless finishes keep a growing auditorium within one material budget. */
export class TheaterMaterials {
  constructor(private readonly a: ThreeAssets) {}

  private finish(kind: 'velvet' | 'wood', color: number): THREE.MeshStandardMaterial {
    return this.a.surface(`theater/${kind}/${color}`, () => {
      const size = 128, data = new Uint8Array(size * size * 4);
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const grain = ((x * 37 + y * 17 + x * y * 13) % 19) / 19;
        const value = kind === 'velvet' ? 221 + grain * 26 + (x % 2 ? 4 : 0)
          : 202 + 24 * Math.sin(x * Math.PI / 8 + 0.55 * Math.sin(y * Math.PI / 32)) + grain * 15;
        const i = (y * size + x) * 4;
        data[i] = data[i + 1] = data[i + 2] = value; data[i + 3] = 255;
      }
      const map = this.a.dataTexture(data, size, true);
      const bumpMap = this.a.dataTexture(data, size);
      return new THREE.MeshStandardMaterial({ color, map, bumpMap, bumpScale: 0.003,
        roughness: kind === 'velvet' ? 0.93 : 0.42, metalness: 0 });
    });
  }

  get velvet(): THREE.MeshStandardMaterial { return this.finish('velvet', 0x8c2945); }
  get velvetShade(): THREE.MeshStandardMaterial { return this.finish('velvet', 0x571d32); }
  get wood(): THREE.MeshStandardMaterial { return this.finish('wood', 0x946345); }
  get brass(): THREE.MeshStandardMaterial { return this.a.material(0xd5ad67, 0.72, 0.28); }
  get shell(): THREE.MeshStandardMaterial { return this.a.material(0x20212d, 0.22, 0.39); }
  get black(): THREE.MeshStandardMaterial { return this.a.material(0x0e1321, 0.05, 0.88); }
  get lacquer(): THREE.MeshStandardMaterial { return this.a.material(0x171c29, 0.32, 0.19); }
  get ivory(): THREE.MeshStandardMaterial { return this.a.material(0xf5e8cc, 0.05, 0.37); }
  light(cool = false): THREE.MeshStandardMaterial {
    return this.a.surface(`theater/light/${cool}`, () => new THREE.MeshStandardMaterial({
      color: cool ? 0xb7caff : 0xffe4aa, emissive: cool ? 0x748fff : 0xffbf67,
      emissiveIntensity: cool ? 0.65 : 0.8, roughness: 0.4,
    }));
  }
}
