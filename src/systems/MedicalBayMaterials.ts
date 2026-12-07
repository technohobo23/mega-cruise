import * as THREE from 'three';
import { CabinMaterials } from '@/systems/CabinMaterials';
import { ThreeAssets } from '@/systems/ThreeAssets';

/** Shared clinical finishes and original instrument artwork for every treatment station. */
export class MedicalBayMaterials {
  private readonly fabrics: CabinMaterials;
  constructor(private readonly a: ThreeAssets) { this.fabrics = new CabinMaterials(a); }

  get enamel(): THREE.MeshStandardMaterial { return this.a.material(0xe5eeea, 0.12, 0.32); }
  get teal(): THREE.MeshStandardMaterial { return this.a.material(0x287c80, 0.16, 0.39); }
  get steel(): THREE.MeshStandardMaterial { return this.a.material(0xa3b8bd, 0.78, 0.25); }
  get dark(): THREE.MeshStandardMaterial { return this.a.material(0x263c47, 0.25, 0.42); }
  get rubber(): THREE.MeshStandardMaterial { return this.a.material(0x34464a, 0, 0.88); }
  get red(): THREE.MeshStandardMaterial { return this.a.material(0xe85b58, 0.04, 0.43); }
  get linen(): THREE.MeshStandardMaterial { return this.fabrics.finish('linen', 0xf1f5ed); }
  get blanket(): THREE.MeshStandardMaterial { return this.fabrics.finish('linen', 0x75b3ac); }

  get vinyl(): THREE.MeshStandardMaterial {
    return this.a.surface('medical/vinyl', () => {
      const size = 128, grain = new Uint8Array(size * size * 4);
      for (let i = 0; i < size * size; i++) {
        const value = 160 + ((Math.imul(i + 71, 1597334677) >>> 24) % 30);
        grain.set([value, value, value, 255], i * 4);
      }
      const map = this.a.dataTexture(grain, size);
      return new THREE.MeshStandardMaterial({color: 0xb7d6ce, roughness: 0.58,
        bumpMap: map, bumpScale: 0.0007, roughnessMap: map});
    });
  }

  get fluid(): THREE.MeshStandardMaterial {
    // An opaque tinted bag avoids transparency sorting when neighboring stations batch together.
    return this.a.material(0xb7deda, 0.08, 0.24);
  }

  get light(): THREE.MeshStandardMaterial {
    return this.a.surface('medical/task-light', () => new THREE.MeshStandardMaterial({
      color: 0xe6fff5, emissive: 0xb9e4da, emissiveIntensity: 0.65, roughness: 0.38,
    }));
  }

  private artwork(key: string, width: number, height: number,
    draw: (ctx: CanvasRenderingContext2D) => void, luminous = false): THREE.MeshStandardMaterial {
    return this.a.surface(`medical/art/${key}`, () => {
      if (typeof document === 'undefined') return new THREE.MeshStandardMaterial({color: luminous ? 0x12343f : 0x287c80});
      const canvas = document.createElement('canvas');
      canvas.width = width; canvas.height = height;
      draw(canvas.getContext('2d')!);
      const map = this.a.texture(canvas);
      map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping;
      return new THREE.MeshStandardMaterial({map, roughness: luminous ? 0.28 : 0.7,
        emissiveMap: luminous ? map : null, emissive: luminous ? 0xffffff : 0,
        emissiveIntensity: luminous ? 0.65 : 0, metalness: luminous ? 0.08 : 0});
    });
  }

  get monitor(): THREE.MeshStandardMaterial {
    return this.artwork('vitals', 512, 320, ctx => {
      ctx.fillStyle = '#071b23'; ctx.fillRect(0, 0, 512, 320);
      ctx.fillStyle = '#153540'; ctx.fillRect(0, 0, 512, 37);
      ctx.fillStyle = '#c0dfdf'; ctx.font = 'bold 17px sans-serif';
      ctx.fillText('MEGA CRUISE  /  PATIENT MONITOR', 15, 25);
      ctx.strokeStyle = '#15333b'; ctx.lineWidth = 1;
      for (let x = 14; x < 348; x += 16) { ctx.beginPath(); ctx.moveTo(x, 48); ctx.lineTo(x, 288); ctx.stroke(); }
      for (let y = 48; y < 290; y += 16) { ctx.beginPath(); ctx.moveTo(14, y); ctx.lineTo(345, y); ctx.stroke(); }
      const trace = (y: number, color: string, ecg: boolean) => {
        ctx.strokeStyle = color; ctx.lineWidth = 3; ctx.lineJoin = 'round'; ctx.beginPath();
        for (let x = 14; x < 345; x++) {
          const t = ((x - 14) % 110) / 110;
          const pulse = ecg
            ? -7 * Math.exp(-Math.pow((t - 0.18) / 0.045, 2)) + 12 * Math.exp(-Math.pow((t - 0.37) / 0.018, 2))
              - 45 * Math.exp(-Math.pow((t - 0.41) / 0.017, 2)) + 19 * Math.exp(-Math.pow((t - 0.45) / 0.023, 2))
              - 10 * Math.exp(-Math.pow((t - 0.68) / 0.095, 2))
            : Math.sin(t * Math.PI * 2) * 12 + Math.sin(t * Math.PI * 4) * 4;
          if (x === 14) ctx.moveTo(x, y + pulse); else ctx.lineTo(x, y + pulse);
        }
        ctx.stroke();
      };
      trace(108, '#80f1ad', true); trace(208, '#69d6e8', false);
      ctx.fillStyle = '#80f1ad'; ctx.font = '14px sans-serif'; ctx.fillText('ECG  II', 17, 63);
      ctx.fillStyle = '#69d6e8'; ctx.fillText('PLETH', 17, 164);
      for (const [label, value, color, y] of [
        ['HR', '72', '#80f1ad', 62], ['SpO2', '98', '#69d6e8', 157],
      ] as const) {
        ctx.fillStyle = color; ctx.font = 'bold 17px sans-serif'; ctx.fillText(label, 365, y);
        ctx.font = 'bold 64px sans-serif'; ctx.fillText(value, 361, y + 60);
      }
      ctx.fillStyle = '#cbdcd5'; ctx.font = '16px sans-serif'; ctx.fillText('NIBP   120 / 80', 18, 284);
      ctx.fillStyle = '#e6cc91'; ctx.fillText('TEMP  36.8', 365, 284);
      ctx.fillStyle = '#24554f'; ctx.fillRect(0, 300, 512, 20);
      ctx.fillStyle = '#a8ded0'; ctx.font = '12px sans-serif'; ctx.fillText('MONITORING   /   ADULT', 16, 315);
    }, true);
  }

  get sign(): THREE.MeshStandardMaterial {
    return this.artwork('medical-sign', 512, 128, ctx => {
      ctx.fillStyle = '#216d73'; ctx.fillRect(0, 0, 512, 128);
      ctx.strokeStyle = '#75bbb4'; ctx.lineWidth = 3; ctx.strokeRect(5, 5, 502, 118);
      ctx.fillStyle = '#e85b58'; ctx.fillRect(34, 52, 65, 24); ctx.fillRect(55, 31, 24, 66);
      ctx.fillStyle = '#edfaf3';
      ctx.font = 'bold 38px sans-serif'; ctx.fillText('MEDICAL', 125, 63);
      ctx.fillStyle = '#c0e5db'; ctx.font = '17px sans-serif'; ctx.fillText('TREATMENT STATION', 128, 94);
    });
  }

  get salineLabel(): THREE.MeshStandardMaterial {
    return this.artwork('saline-label', 128, 192, ctx => {
      ctx.fillStyle = '#f0f6eb'; ctx.fillRect(0, 0, 128, 192);
      ctx.fillStyle = '#287c80'; ctx.fillRect(0, 0, 128, 26);
      ctx.fillStyle = '#284b51'; ctx.font = 'bold 22px sans-serif'; ctx.fillText('NaCl', 13, 61);
      ctx.font = 'bold 29px sans-serif'; ctx.fillText('0.9%', 13, 96);
      ctx.font = '14px sans-serif'; ctx.fillText('500 mL', 14, 122);
      for (let i = 0; i < 24; i++) ctx.fillRect(14 + i * 4, 143, i % 3 ? 1 : 2, 26);
    });
  }

  get nurseSign(): THREE.MeshStandardMaterial {
    return this.artwork('nurses-sign', 512, 128, ctx => {
      ctx.fillStyle = '#216d73'; ctx.fillRect(0, 0, 512, 128);
      ctx.strokeStyle = '#75bbb4'; ctx.lineWidth = 3; ctx.strokeRect(5, 5, 502, 118);
      ctx.fillStyle = '#e85b58'; ctx.fillRect(27, 52, 57, 21); ctx.fillRect(45, 34, 21, 57);
      ctx.fillStyle = '#edfaf3'; ctx.font = 'bold 30px sans-serif'; ctx.fillText('NURSES\' STATION', 108, 61);
      ctx.fillStyle = '#c0e5db'; ctx.font = '17px sans-serif'; ctx.fillText('MEGA CRUISE  /  MEDICAL BAY', 109, 93);
    });
  }

  get workstation(): THREE.MeshStandardMaterial {
    return this.artwork('nursing-workstation', 512, 320, ctx => {
      ctx.fillStyle = '#112c37'; ctx.fillRect(0, 0, 512, 320);
      ctx.fillStyle = '#286d73'; ctx.fillRect(0, 0, 512, 52);
      ctx.fillStyle = '#e9faf0'; ctx.font = 'bold 23px sans-serif'; ctx.fillText('PATIENT OVERVIEW', 22, 34);
      ctx.fillStyle = '#a7cfcc'; ctx.font = '14px sans-serif'; ctx.fillText('BAY     PATIENT                     STATUS', 24, 82);
      for (let i = 0; i < 4; i++) {
        const y = 99 + i * 46;
        ctx.fillStyle = i % 2 ? '#183e48' : '#204a53'; ctx.fillRect(16, y, 480, 40);
        ctx.fillStyle = '#e0efea'; ctx.font = '18px sans-serif'; ctx.fillText(`0${i + 1}`, 28, y + 26);
        ctx.fillStyle = '#9dbfbc'; ctx.fillRect(100, y + 11, 152 - i * 15, 7); ctx.fillRect(100, y + 24, 90, 4);
        ctx.fillStyle = '#93d9bb'; ctx.fillText(i === 3 ? 'AVAILABLE' : 'MONITORING', 329, y + 26);
      }
      ctx.fillStyle = '#a8d4c7'; ctx.font = '14px sans-serif'; ctx.fillText('SHIPBOARD NURSING  /  CLINICAL RECORDS', 22, 303);
    }, true);
  }

  get floor(): THREE.MeshStandardMaterial {
    return this.a.surface('medical/floor', () => {
      const size = 256, color = new Uint8Array(size * size * 4), relief = new Uint8Array(color.length);
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const i = (y * size + x) * 4, noise = (Math.imul(x + y * size + 31, 1597334677) >>> 24) / 255;
        const joint = x < 1 || y < 1, fleck = noise > 0.97 ? -17 : noise * 5;
        const value = joint ? -16 : fleck;
        color.set([211 + value, 225 + value, 221 + value, 255], i);
        const height = joint ? 105 : 180 + noise * 8;
        relief.set([height, height, height, 255], i);
      }
      return new THREE.MeshStandardMaterial({map: this.a.dataTexture(color, size, true),
        bumpMap: this.a.dataTexture(relief, size), bumpScale: 0.0008, roughness: 0.69});
    });
  }
}
