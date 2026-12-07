import * as THREE from 'three';
import { RoomTypeId } from '@/sim/types';
import { ThreeAssets } from '@/systems/ThreeAssets';
import { CabinMaterials, isCabinType } from '@/systems/CabinMaterials';
import { cruiseCarpet } from '@/systems/CarpetMaterials';
import { isFoodVenue } from '@/sim/data/foodVenues';
import { foodVenueFloor } from '@/systems/FoodVenueFloors';
import { MedicalBayMaterials } from '@/systems/MedicalBayMaterials';

const FLOOR_COLORS: Record<RoomTypeId, [string, string]> = {
  bunk: ['#567b83', '#668c92'], staff_cabin: ['#657b69', '#738a76'],
  cabin: ['#478888', '#589a96'], deluxe_cabin: ['#816586', '#9a809c'],
  snack: ['#eedbc0', '#a96e59'], cocktail_bar: ['#405969', '#597481'],
  buffet: ['#e7d7b9', '#cfbf9e'], restaurant: ['#e7deca', '#8da6a0'],
  hot_dog_stand: ['#f1dfbd', '#ba5746'], pizza_stand: ['#eedbb8', '#af5140'],
  sushi_bar: ['#d0c4a3', '#778c75'], bar: ['#594331', '#83684b'],
  hibachi: ['#51423b', '#a18464'], steakhouse: ['#664635', '#916c4e'],
  mexican_restaurant: ['#d6a46e', '#479a9c'], italian_restaurant: ['#e6d8b6', '#a96952'],
  thai_restaurant: ['#8b7050', '#bfad78'], chinese_restaurant: ['#e1c8a0', '#af6551'],
  toilet: ['#e1ebe2', '#a7c5bd'], medbay: ['#dce8db', '#b0d0bd'],
  slots: ['#564363', '#6d5477'], blackjack: ['#325f55', '#3b7365'],
  pool: ['#3da5b1', '#6cc8ce'], show_lounge: ['#6f3b87', '#9c5bb2'],
  cabana: ['#ba956a', '#f4e9d2'],
  swimming_pool: ['#22b8d2', '#8bdfeb'],
  square_pool: ['#22b8d2', '#8bdfeb'],
  beach_pool: ['#eddfbb', '#7bd7cc'],
  changing_room: ['#e3dbca', '#c4d7d0'],
  waterslide: ['#e5d6b4', '#b6c8bd'],
  flowrider: ['#e5d6b4', '#b6c8bd'],
  theater: ['#743d57', '#8b5268'], brig: ['#83908e', '#9ca7a1'],
  hallway: ['#7d8a99', '#a8b8c4'],
};

/** Top-down textures are independent of camera angle; the old isometric atlas is unnecessary. */
export class DeckMaterials {
  readonly teak: THREE.MeshStandardMaterial;
  private rooms = new Map<RoomTypeId, THREE.MeshStandardMaterial>();
  private readonly cabins: CabinMaterials;

  /** Soft plaster underside / roof plate for enclosed rooms. */
  readonly ceiling: THREE.MeshStandardMaterial;

  constructor(private readonly assets: ThreeAssets) {
    this.cabins = new CabinMaterials(assets);
    this.teak = assets.surface('deck/teak', () => this.createTeak());
    this.ceiling = assets.surface('deck/ceiling', () => new THREE.MeshStandardMaterial({
      color: 0xe4dfd4, roughness: 0.88, metalness: 0.02, side: THREE.DoubleSide,
    }));
  }

  private createTeak(): THREE.MeshStandardMaterial {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#ba956a';
    ctx.fillRect(0, 0, 256, 256);
    for (let plank = 0; plank < 8; plank++) {
      const x = plank * 32;
      const light = 55 + ((plank * 17) % 12);
      ctx.fillStyle = `hsl(33, 34%, ${light}%)`;
      ctx.fillRect(x + 1, 0, 30, 256);
      ctx.fillStyle = '#80654c';
      ctx.fillRect(x, 0, 1, 256);
      for (let i = 0; i < 38; i++) {
        ctx.strokeStyle = `rgba(91,58,30,${0.025 + (i % 4) * 0.012})`;
        ctx.beginPath();
        ctx.moveTo(x + 3 + i * 0.7, 0);
        ctx.bezierCurveTo(x + 5 + i * 0.6, 70, x + i * 0.75, 150, x + 3 + i * 0.7, 256);
        ctx.stroke();
      }
      const joint = (plank * 89) % 230 + 12;
      ctx.fillRect(x, joint, 32, 1);
    }
    return new THREE.MeshStandardMaterial({ map: this.assets.texture(canvas), roughness: 0.82, color: 0xffefd4 });
  }

  room(type: RoomTypeId): THREE.MeshStandardMaterial {
    if (isFoodVenue(type)) return foodVenueFloor(this.assets, type);
    if (type === 'pool' || type === 'cabana') return this.teak;
    if (type === 'medbay') return new MedicalBayMaterials(this.assets).floor;
    if (isCabinType(type)) return this.cabins.floor(type);
    if (type === 'hallway') return cruiseCarpet(this.assets, 'promenade');
    if (type === 'cocktail_bar') return cruiseCarpet(this.assets, 'lounge');
    if (type === 'slots' || type === 'blackjack') return cruiseCarpet(this.assets, 'casino');
    if (type === 'show_lounge' || type === 'theater') return cruiseCarpet(this.assets, 'theater');
    let material = this.rooms.get(type);
    if (material) return material;
    material = this.assets.surface(`deck/room/${type}`, () => this.createRoom(type));
    this.rooms.set(type, material);
    return material;
  }

  private createRoom(type: RoomTypeId): THREE.MeshStandardMaterial {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    const colors = FLOOR_COLORS[type];
    ctx.fillStyle = colors[0];
    ctx.fillRect(0, 0, 128, 128);
    if (['snack', 'hot_dog_stand', 'pizza_stand', 'mexican_restaurant', 'italian_restaurant',
      'chinese_restaurant', 'toilet', 'medbay', 'restaurant', 'buffet', 'waterslide'].includes(type)) {
      for (let x = 0; x < 4; x++) for (let y = 0; y < 4; y++) {
        ctx.fillStyle = colors[(x + y) % 2];
        ctx.fillRect(x * 32 + 1, y * 32 + 1, 30, 30);
      }
    } else {
      ctx.strokeStyle = colors[1];
      ctx.lineWidth = 1;
      for (let i = 0; i < 128; i += 8) {
        ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, 128); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(128, i); ctx.stroke();
      }
      ctx.strokeStyle = '#d0b47a';
      ctx.strokeRect(7, 7, 114, 114);
      ctx.strokeStyle = colors[1];
      ctx.strokeRect(10, 10, 108, 108);
    }
    return new THREE.MeshStandardMaterial({
      map: this.assets.texture(canvas), roughness: 0.78, metalness: 0,
    });
  }

  dispose(): void {
    // Shared floor finishes and textures are owned by ThreeAssets across ship selections.
    this.rooms.clear();
  }
}
