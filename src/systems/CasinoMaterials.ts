import * as THREE from 'three';
import { CabinMaterials } from '@/systems/CabinMaterials';
import { ThreeAssets } from '@/systems/ThreeAssets';

/** Fleet-wide finishes and original display artwork, generated once without asset downloads. */
export class CasinoMaterials {
  private readonly fabrics: CabinMaterials;
  constructor(private readonly a: ThreeAssets) { this.fabrics = new CabinMaterials(a); }

  get shell(): THREE.MeshStandardMaterial { return this.a.material(0x151c28, 0.48, 0.27); }
  get trim(): THREE.MeshStandardMaterial { return this.a.material(0xc9ad78, 0.78, 0.27); }
  get chrome(): THREE.MeshStandardMaterial { return this.a.material(0x929fac, 0.88, 0.23); }
  get rubber(): THREE.MeshStandardMaterial { return this.a.material(0x111820, 0.02, 0.85); }
  get leather(): THREE.MeshStandardMaterial { return this.fabrics.finish('linen', 0x523b53); }
  get wood(): THREE.MeshStandardMaterial { return this.fabrics.finish('wood', 0x49312e); }
  get felt(): THREE.MeshStandardMaterial { return this.fabrics.finish('linen', 0x175c59); }
  get white(): THREE.MeshStandardMaterial { return this.a.material(0xf4edda, 0, 0.72); }

  light(color: 'teal' | 'gold'): THREE.MeshStandardMaterial {
    return this.a.surface(`casino/light/${color}`, () => new THREE.MeshStandardMaterial({
      color: color === 'teal' ? 0x74e7e0 : 0xffdfa1,
      emissive: color === 'teal' ? 0x18cabc : 0xffbb59,
      emissiveIntensity: 1.25, roughness: 0.3, metalness: 0.15,
    }));
  }

  private artwork(key: string, width: number, height: number,
    draw: (ctx: CanvasRenderingContext2D) => void, luminous = false): THREE.MeshStandardMaterial {
    return this.a.surface(`casino/art/${key}`, () => {
      const canvas = document.createElement('canvas');
      canvas.width = width; canvas.height = height;
      draw(canvas.getContext('2d')!);
      const map = this.a.texture(canvas);
      map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping;
      return new THREE.MeshStandardMaterial({
        map, emissiveMap: luminous ? map : null, emissive: luminous ? 0xffffff : 0,
        emissiveIntensity: luminous ? 0.72 : 0, roughness: luminous ? 0.23 : 0.94,
        metalness: luminous ? 0.08 : 0, envMapIntensity: luminous ? 0.25 : 0.4,
      });
    });
  }

  screen(theme: number): THREE.MeshStandardMaterial {
    const index = theme % 2;
    return this.artwork(`screen-${index}`, 512, 768, ctx => {
      const violet = index === 1, accent = violet ? '#e7aaff' : '#69f5dc';
      const background = ctx.createLinearGradient(0, 0, 512, 768);
      background.addColorStop(0, violet ? '#361c60' : '#063f50');
      background.addColorStop(0.55, '#080f22'); background.addColorStop(1, '#192541');
      ctx.fillStyle = background; ctx.fillRect(0, 0, 512, 768);
      for (let i = 0; i < 65; i++) {
        ctx.fillStyle = i % 3 ? '#8f919c' : '#ffe3a4';
        ctx.beginPath(); ctx.arc((i * 173 + 29) % 512, (i * 97 + 13) % 460, i % 3 ? 1 : 2, 0, Math.PI * 2); ctx.fill();
      }
      ctx.strokeStyle = '#c8a96c'; ctx.lineWidth = 2;
      ctx.strokeRect(14, 14, 484, 740); ctx.strokeRect(21, 21, 470, 726);
      ctx.textAlign = 'center';
      ctx.font = '500 17px sans-serif'; ctx.fillStyle = '#e5d7b6'; ctx.fillText('M E G A   C R U I S E', 256, 58);
      ctx.fillStyle = accent; ctx.font = 'bold 51px Georgia, serif'; ctx.fillText(violet ? 'MIDNIGHT' : 'OCEAN', 256, 126);
      ctx.fillStyle = '#ffdf99'; ctx.font = 'bold 53px Georgia, serif'; ctx.fillText(violet ? 'ROYAL' : 'FORTUNE', 256, 183);
      ctx.fillStyle = '#19263b'; ctx.fillRect(70, 215, 372, 80);
      ctx.strokeStyle = '#b29258'; ctx.strokeRect(70, 215, 372, 80);
      ctx.fillStyle = '#e4c68b'; ctx.font = '16px sans-serif'; ctx.fillText('GRAND JACKPOT', 256, 239);
      ctx.fillStyle = '#fff0bb'; ctx.font = 'bold 35px sans-serif'; ctx.fillText('$ 128,450.00', 256, 279);
      for (let reel = 0; reel < 3; reel++) {
        const x = 41 + reel * 146, gradient = ctx.createLinearGradient(0, 330, 0, 551);
        gradient.addColorStop(0, '#84959e'); gradient.addColorStop(0.2, '#fff8da');
        gradient.addColorStop(0.7, '#fffbe7'); gradient.addColorStop(1, '#8597a5');
        ctx.fillStyle = gradient; ctx.fillRect(x, 330, 138, 221);
        ctx.strokeStyle = '#e5c88a'; ctx.lineWidth = 4; ctx.strokeRect(x, 330, 138, 221);
        ctx.fillStyle = '#907a5c'; ctx.font = '30px Georgia, serif'; ctx.fillText('◆', x + 69, 366);
        ctx.fillStyle = violet ? '#a22a61' : '#156f84'; ctx.font = 'bold 116px Georgia, serif'; ctx.fillText('7', x + 69, 475);
        ctx.font = '28px Georgia, serif'; ctx.fillStyle = '#907a5c'; ctx.fillText('♠', x + 69, 535);
      }
      ctx.strokeStyle = '#f7d678'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(30, 428); ctx.lineTo(482, 428); ctx.stroke();
      ctx.fillStyle = accent; ctx.font = 'bold 23px sans-serif'; ctx.fillText('777  ·  WIN BIG', 256, 597);
      ctx.fillStyle = '#080f1d'; ctx.fillRect(40, 625, 432, 86);
      ctx.fillStyle = '#b8d2d6'; ctx.font = '14px sans-serif'; ctx.fillText('CREDIT                  BET                  WIN', 256, 650);
      ctx.fillStyle = '#fff0bf'; ctx.font = 'bold 23px sans-serif'; ctx.fillText('250.00          2.50          175.00', 256, 685);
    }, true);
  }

  get marquee(): THREE.MeshStandardMaterial {
    return this.artwork('marquee', 512, 128, ctx => {
      ctx.fillStyle = '#102538'; ctx.fillRect(0, 0, 512, 128);
      ctx.strokeStyle = '#d7b475'; ctx.lineWidth = 5; ctx.strokeRect(5, 5, 502, 118);
      ctx.textAlign = 'center'; ctx.fillStyle = '#ffdf9f'; ctx.font = 'bold 32px Georgia, serif'; ctx.fillText('OCEAN CLUB', 256, 56);
      ctx.fillStyle = '#9df6df'; ctx.font = '17px sans-serif'; ctx.fillText('SLOTS  ·  MEGA CRUISE', 256, 93);
    }, true);
  }

  get table(): THREE.MeshStandardMaterial {
    return this.a.surface('casino/table-felt', () => {
      const material = this.artwork('table-layout', 1024, 768, ctx => {
        ctx.fillStyle = '#175c59'; ctx.fillRect(0, 0, 1024, 768);
        for (let y = 0; y < 768; y += 2) for (let x = 0; x < 1024; x += 3) {
          ctx.fillStyle = (x + y) % 5 ? 'rgba(220,240,215,0.035)' : 'rgba(0,15,22,0.09)'; ctx.fillRect(x, y, 1, 1);
        }
        ctx.textAlign = 'center'; ctx.fillStyle = '#d9c694';
        ctx.font = '24px sans-serif'; ctx.fillText('M E G A   C R U I S E', 512, 205);
        ctx.font = 'bold 66px Georgia, serif'; ctx.fillText('BLACKJACK', 512, 291);
        ctx.font = 'bold 25px sans-serif'; ctx.fillText('PAYS 3 TO 2', 512, 338);
        ctx.font = '18px sans-serif'; ctx.fillText('DEALER STANDS ON 17  ·  INSURANCE PAYS 2 TO 1', 512, 382);
        ctx.strokeStyle = '#cfbf8d'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.ellipse(512, 240, 405, 327, 0, 0.14, Math.PI - 0.14); ctx.stroke();
        for (const [x, y] of [[226, 452], [512, 561], [798, 452]]) {
          ctx.beginPath(); ctx.ellipse(x, y, 53, 49, 0, 0, Math.PI * 2); ctx.stroke();
          ctx.font = '17px sans-serif'; ctx.fillText('BET', x, y + 6);
        }
      }).clone();
      material.bumpMap = this.felt.bumpMap; material.bumpScale = 0.001;
      material.roughnessMap = this.felt.roughnessMap;
      return material;
    });
  }

  card(rank: 'A' | 'K'): THREE.MeshStandardMaterial {
    return this.artwork(`card-${rank}`, 128, 192, ctx => {
      ctx.fillStyle = '#fff7e7'; ctx.fillRect(0, 0, 128, 192);
      ctx.strokeStyle = '#c9c5b6'; ctx.lineWidth = 4; ctx.strokeRect(2, 2, 124, 188);
      ctx.fillStyle = rank === 'A' ? '#b7354b' : '#192938';
      ctx.textAlign = 'center'; ctx.font = 'bold 31px Georgia, serif'; ctx.fillText(rank, 21, 34);
      ctx.font = '23px Georgia, serif'; ctx.fillText(rank === 'A' ? '♥' : '♠', 21, 59);
      ctx.font = '65px Georgia, serif'; ctx.fillText(rank === 'A' ? '♥' : '♠', 65, 120);
      ctx.translate(128, 192); ctx.rotate(Math.PI);
      ctx.font = 'bold 31px Georgia, serif'; ctx.fillText(rank, 21, 34);
    });
  }

  chip(color: 'red' | 'blue' | 'gold'): THREE.MeshStandardMaterial {
    return this.artwork(`chip-${color}`, 128, 128, ctx => {
      const colors = { red: '#b73b58', blue: '#287c9d', gold: '#c39b4e' };
      ctx.fillStyle = colors[color]; ctx.fillRect(0, 0, 128, 128); ctx.translate(64, 64);
      for (let i = 0; i < 8; i++) { ctx.rotate(Math.PI / 4); ctx.fillStyle = '#f3e9d5'; ctx.fillRect(41, -8, 23, 16); }
      ctx.strokeStyle = '#e9dcc3'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(0, 0, 37, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = '#f8edd8'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = 'bold 36px Georgia, serif'; ctx.fillText(color === 'red' ? '5' : color === 'blue' ? '25' : '100', 0, 2);
    });
  }
}
