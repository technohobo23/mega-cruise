import * as THREE from 'three';
import type { FoodVenueId } from '@/sim/types';
import { FOOD_VENUES } from '@/sim/data/foodVenues';
import { ThreeAssets } from '@/systems/ThreeAssets';
import type { FoodServiceSection } from '@/systems/FoodVenueLayout';

const STEEL = 0xbac5c5, DARK = 0x252d30, GOLD = 0xc6a25b, CREAM = 0xf2e5ca;
const WOOD = 0x704a32, RED = 0xb84132, JADE = 0x477c67;

/** Editable, deck-scale furnishings. All geometry, finishes and signs share the ship asset cache. */
export class FoodVenueModels {
  constructor(private readonly a: ThreeAssets) {}

  build(type: FoodVenueId, g: THREE.Group, dining = false, service?: FoodServiceSection): void {
    g.name = `food-${type}-${dining ? 'dining' : 'counter'}`;
    g.userData.foodVenue = type;
    if (service) g.userData.foodService = service;
    if (dining) {
      this.dining(type, g);
      return;
    }
    if (service && service.role !== 'main') {
      this.serviceSection(type, g, service);
      return;
    }
    switch (type) {
      case 'hot_dog_stand': this.hotDogs(g); break;
      case 'pizza_stand': this.pizzaStand(g); break;
      case 'sushi_bar': this.sushiBar(g); break;
      case 'bar': this.bar(g); break;
      case 'hibachi': this.hibachi(g, true); break;
      case 'steakhouse': this.steakhouse(g); break;
      case 'mexican_restaurant': this.mexican(g); break;
      case 'italian_restaurant': this.italian(g); break;
      case 'thai_restaurant': this.thai(g); break;
      case 'chinese_restaurant': this.chinese(g); break;
    }
  }

  private group(parent: THREE.Object3D, name: string, x = 0, y = 0, z = 0): THREE.Group {
    const g = new THREE.Group();
    g.name = name; g.position.set(x, y, z); parent.add(g);
    return g;
  }

  private oval(g: THREE.Object3D, x: number, y: number, z: number,
    w: number, h: number, d: number, color: number): THREE.Mesh {
    const mesh = this.a.sphere(g, x, y, z, 1, color);
    mesh.scale.set(w, h, d);
    return mesh;
  }

  private rod(g: THREE.Object3D, x: number, y: number, z: number,
    length: number, diameter: number, color: number, axis: 'x' | 'z' = 'x'): THREE.Mesh {
    const mesh = this.a.cylinder(g, x, y, z, diameter, length, color, 0.6);
    if (axis === 'x') mesh.rotation.z = Math.PI / 2;
    else mesh.rotation.x = Math.PI / 2;
    return mesh;
  }

  private ring(g: THREE.Object3D, x: number, y: number, z: number,
    radius: number, tube: number, color: number): THREE.Mesh {
    const geometry = this.a.geometry('food/ring', () => new THREE.TorusGeometry(1, 0.12, 6, 20));
    const mesh = new THREE.Mesh(geometry, this.a.material(color, 0.25));
    mesh.position.set(x, y, z); mesh.rotation.x = -Math.PI / 2;
    mesh.scale.set(radius, radius, tube / 0.12);
    mesh.castShadow = true; mesh.receiveShadow = true; g.add(mesh);
    return mesh;
  }

  private wood(g: THREE.Object3D, x: number, y: number, z: number,
    w: number, h: number, d: number, color = WOOD): THREE.Mesh {
    const mesh = this.a.box(g, x, y, z, w, h, d, color);
    mesh.material = this.a.surface(`food/wood/${color}`, () => {
      const data = new Uint8Array(32 * 32 * 4);
      for (let i = 0; i < 32 * 32; i++) {
        const x = i % 32, y = Math.floor(i / 32);
        const value = Math.round(210 + 26 * Math.sin(x * 2.4 + Math.sin(y * 0.25)) + ((i * 31) % 17));
        data.set([value, value, value, 255], i * 4);
      }
      return new THREE.MeshStandardMaterial({ color, map: this.a.dataTexture(data, 32, true), roughness: 0.63 });
    });
    return mesh;
  }

  private glow(g: THREE.Object3D, x: number, y: number, z: number,
    w: number, h: number, d: number, color = 0xffd890): void {
    const mesh = this.a.box(g, x, y, z, w, h, d, color);
    mesh.material = this.a.surface(`food/glow/${color}`, () => new THREE.MeshStandardMaterial({
      color, emissive: color, emissiveIntensity: 0.7, roughness: 0.45,
    }));
  }

  private sign(g: THREE.Object3D, title: string, lines: string[], x: number, y: number, z: number,
    w: number, h: number, background = '#243b35', ink = '#f7e5bb'): void {
    const material = this.a.surface(`food/sign/${title}/${lines.join('/')}/${background}/${ink}`, () => {
      if (typeof document === 'undefined') return new THREE.MeshStandardMaterial({ color: background });
      const canvas = document.createElement('canvas'); canvas.width = 512; canvas.height = 256;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = background; ctx.fillRect(0, 0, 512, 256);
      ctx.strokeStyle = ink; ctx.lineWidth = 3; ctx.strokeRect(10, 10, 492, 236);
      ctx.fillStyle = ink; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = 'bold 46px Georgia'; ctx.fillText(title, 256, lines.length ? 62 : 130, 465);
      ctx.font = '25px Segoe UI';
      lines.forEach((line, i) => ctx.fillText(line, 256, 124 + i * 44, 460));
      return new THREE.MeshStandardMaterial({ map: this.a.texture(canvas), roughness: 0.8, side: THREE.DoubleSide });
    });
    const mesh = new THREE.Mesh(this.a.planeGeometry, material);
    mesh.name = `food-sign-${title}`; mesh.position.set(x, y, z); mesh.scale.set(w, h, 1); g.add(mesh);
  }

  private cabinet(g: THREE.Object3D, color: number, top = CREAM): void {
    const a = this.a;
    const connected = this.connected(g), hibachi = g.userData.foodVenue === 'hibachi';
    const z = hibachi ? -0.09 : -0.19, front = hibachi ? 0.16 : 0.03;
    a.box(g, 0, 0.185, z, connected ? 0.99 : 0.88, 0.31, hibachi ? 0.49 : 0.43, color);
    a.box(g, 0, 0.04, z, connected ? 0.95 : 0.82, 0.035, hibachi ? 0.44 : 0.38, DARK);
    a.box(g, 0, 0.357, hibachi ? -0.09 : -0.18, connected ? 1 : 0.93, 0.035,
      hibachi ? 0.62 : 0.47, top, top === STEEL ? 0.65 : 0);
    for (const x of [-0.28, 0, 0.28]) {
      a.box(g, x, 0.185, front, 0.265, 0.25, 0.015, color);
      a.box(g, x, 0.255, front + 0.013, 0.075, 0.012, 0.014, GOLD, 0.7);
    }
    this.a.box(g, 0, 0.05, front + 0.015, connected ? 0.99 : 0.86, 0.015, 0.014, GOLD, 0.5);
  }

  private connected(g: THREE.Object3D): boolean {
    const service = g.userData.foodService as FoodServiceSection | undefined;
    return Boolean(service && service.format !== 'kiosk');
  }

  /** These are working sections of one kitchen: no extra kiosk, roof, sign, oven or till. */
  private serviceSection(type: FoodVenueId, g: THREE.Group, service: FoodServiceSection): void {
    g.name = `food-${type}-service-${service.role}-${service.index}`;
    const colors: Record<FoodVenueId, [number, number]> = {
      hot_dog_stand: [RED, STEEL], pizza_stand: [CREAM, 0xddc9a5], sushi_bar: [0x354d45, 0xb29365],
      bar: [0x294654, 0x6e4d37], hibachi: [0x563b30, 0x986f42], steakhouse: [0x49322d, DARK],
      mexican_restaurant: [0xbb7247, 0xe0bf89], italian_restaurant: [0x64704a, CREAM],
      thai_restaurant: [0x655539, 0x9a8761], chinese_restaurant: [0x993d32, DARK],
    };
    const a = this.a, [base, top] = colors[type];
    this.cabinet(g, base, service.role === 'wash' ? STEEL : top);
    a.box(g, 0, 0.408, -0.405, 1, 0.075, 0.014, top, top === STEEL ? 0.6 : 0);
    if (type === 'mexican_restaurant') this.tileApron(g, [0x398a94, 0xe5b54c, 0xbb5540]);
    if (type === 'bar' || type === 'sushi_bar') {
      this.wood(g, 0, 0.48, -0.41, 0.99, 0.29, 0.02, type === 'bar' ? 0x3b302b : 0x9f8758);
      for (const y of [0.4, 0.52, 0.625]) this.wood(g, 0, y, -0.36, 1, 0.015, 0.12, top);
      if (type === 'bar') for (let i = 0; i < 6; i++)
        this.bottle(g, -0.38 + i * 0.15, 0.535, -0.355, i % 2 ? JADE : 0xae7943, 0.75);
      else for (let i = 0; i < 5; i++) this.bowl(g, -0.35 + i * 0.17, 0.555, -0.35, 0.065, CREAM, DARK);
      this.glow(g, 0, 0.51, -0.40, 0.94, 0.008, 0.008);
      for (const x of [-0.26, 0.26]) this.stool(g, x, 0.28, type === 'bar' ? 0x975b4d : 0x3e6760, type === 'bar');
      this.rod(g, 0, 0.115, 0.15, 0.98, 0.018, GOLD);
    }
    if (service.role === 'wash') {
      const wash = this.group(g, 'food-kitchen-wash-station');
      for (const x of [-0.22, 0.12]) {
        a.box(wash, x, 0.379, -0.18, 0.29, 0.012, 0.25, STEEL, 0.7);
        a.box(wash, x, 0.385, -0.18, 0.245, 0.007, 0.205, 0x536568, 0.45);
        a.cylinder(wash, x, 0.391, -0.18, 0.023, 0.004, DARK, 0.6);
      }
      a.cylinder(wash, -0.05, 0.452, -0.32, 0.012, 0.15, STEEL, 0.8);
      this.rod(wash, -0.05, 0.525, -0.27, 0.12, 0.012, STEEL, 'z');
      for (let i = 0; i < 5; i++) this.plate(wash, 0.35, 0.383 + i * 0.012, -0.08, 0.15);
      a.box(wash, 0.35, 0.392, -0.29, 0.12, 0.025, 0.08, 0xa6bb98);
      return;
    }
    if (service.role === 'prep') {
      const prep = this.group(g, 'food-kitchen-preparation');
      this.wood(prep, -0.14, 0.385, -0.13, 0.46, 0.016, 0.25, 0xc0a16a);
      const knife = a.box(prep, -0.19, 0.4, -0.04, 0.13, 0.007, 0.023, STEEL, 0.7);
      knife.rotation.y = -0.25;
      this.rod(prep, -0.28, 0.40, -0.02, 0.065, 0.012, DARK);
      if (type === 'pizza_stand' || type === 'italian_restaurant') {
        for (let i = 0; i < 3; i++) this.oval(prep, -0.29 + i * 0.14, 0.416, -0.17, 0.09, 0.045, 0.08, CREAM);
        this.rod(prep, -0.14, 0.41, -0.3, 0.33, 0.023, WOOD);
        this.bowl(prep, 0.25, 0.411, -0.22, 0.15, RED);
        this.bottle(prep, 0.4, 0.377, -0.29, JADE, 0.75);
      } else if (type === 'sushi_bar') {
        for (let i = 0; i < 3; i++) a.box(prep, -0.28 + i * 0.13, 0.411, -0.17, 0.10, 0.022, 0.085,
          i % 2 ? 0xb95760 : 0xe49a79);
        this.bowl(prep, 0.25, 0.42, -0.18, 0.17, CREAM, DARK);
        this.bottle(prep, 0.4, 0.377, -0.3, DARK, 0.75);
      } else if (type === 'bar') {
        for (const x of [-0.25, -0.08]) a.cylinder(prep, x, 0.41, -0.17, 0.09, 0.012, 0xe8bc55);
        for (const x of [0.11, 0.24, 0.37]) this.wineGlass(prep, x, 0.385, -0.13);
      } else {
        for (let i = 0; i < 4; i++) this.oval(prep, -0.3 + i * 0.1, 0.415, -0.16,
          0.07, 0.035, 0.09, type === 'steakhouse' || type === 'hibachi' ? 0x9c5a45 : i % 2 ? RED : JADE);
        for (let i = 0; i < 3; i++) this.bowl(prep, 0.18 + i * 0.11, 0.403, -0.24, 0.08,
          [0xd8bd6e, JADE, RED][i], CREAM);
      }
      // Refrigeration and utensil storage belong to the connected kitchen, below the worktop.
      for (const x of [-0.24, 0.24]) {
        a.box(prep, x, 0.19, 0.044, 0.45, 0.23, 0.012, STEEL, 0.55);
        a.box(prep, x + 0.14, 0.22, 0.053, 0.012, 0.085, 0.014, DARK);
      }
      return;
    }
    const pickup = this.group(g, 'food-kitchen-pickup');
    a.box(pickup, 0, 0.382, -0.14, 0.82, 0.014, 0.28, type === 'bar' ? DARK : STEEL, 0.45);
    for (const x of [-0.25, 0, 0.25]) {
      if (type === 'hot_dog_stand') { this.plate(pickup, x, 0.393, -0.14, 0.20); this.hotDog(pickup, x, 0.402, -0.14); }
      else if (type === 'pizza_stand') this.pizza(pickup, x, 0.402, -0.14, 0.20);
      else if (type === 'italian_restaurant') this.pasta(pickup, x, 0.398, -0.14);
      else if (type === 'sushi_bar') this.sushi(pickup, x, 0.4, -0.14);
      else if (type === 'bar') this.wineGlass(pickup, x, 0.395, -0.14);
      else if (type === 'steakhouse' || type === 'hibachi') {
        this.plate(pickup, x, 0.393, -0.14, 0.18); this.steak(pickup, x, 0.402, -0.14);
      } else if (type === 'mexican_restaurant') {
        this.plate(pickup, x, 0.393, -0.14, 0.18, 0xe0b34e); this.taco(pickup, x, 0.402, -0.14);
      } else this.bowl(pickup, x, 0.425, -0.14, 0.15, type === 'thai_restaurant' ? 0xb1b96b : 0xd1bb83,
        type === 'thai_restaurant' ? 0x5d897c : CREAM);
    }
    for (let i = 0; i < 4; i++) this.plate(pickup, 0.34, 0.39 + i * 0.012, -0.32, 0.11);
    a.box(pickup, -0.34, 0.415, -0.32, 0.10, 0.065, 0.07, CREAM);
  }

  private register(g: THREE.Object3D, x = 0.32, z = 0.005): void {
    const a = this.a;
    a.box(g, x, 0.39, z, 0.1, 0.028, 0.085, DARK);
    a.box(g, x, 0.427, z - 0.015, 0.075, 0.07, 0.017, DARK);
    const screen = a.box(g, x, 0.432, z - 0.004, 0.059, 0.045, 0.005, 0x8abdb0);
    screen.rotation.x = -0.18;
  }

  private bottle(g: THREE.Object3D, x: number, y: number, z: number, color: number, scale = 1): void {
    const b = this.group(g, 'food-bottle', x, y, z); b.scale.setScalar(scale);
    this.a.cylinder(b, 0, 0.039, 0, 0.027, 0.075, color, 0.15);
    this.a.cylinder(b, 0, 0.085, 0, 0.012, 0.035, color, 0.15);
    this.a.cylinder(b, 0, 0.104, 0, 0.014, 0.007, GOLD, 0.5);
    this.a.box(b, 0, 0.043, 0.014, 0.019, 0.028, 0.003, CREAM);
  }

  private plate(g: THREE.Object3D, x: number, y: number, z: number, diameter = 0.14, color = 0xf7f0df): void {
    this.a.cylinder(g, x, y, z, diameter, 0.009, color);
    this.ring(g, x, y + 0.005, z, diameter * 0.43, 0.003, color);
  }

  private bowl(g: THREE.Object3D, x: number, y: number, z: number, diameter: number,
    food: number, ceramic = CREAM): void {
    this.oval(g, x, y, z, diameter, diameter * 0.5, diameter, ceramic);
    this.a.cylinder(g, x, y + diameter * 0.14, z, diameter * 0.85, 0.008, food);
    this.ring(g, x, y + diameter * 0.16, z, diameter * 0.46, 0.003, ceramic);
  }

  private stool(g: THREE.Object3D, x: number, z: number, color: number, back = false): void {
    const a = this.a;
    a.cylinder(g, x, 0.028, z, 0.14, 0.018, DARK, 0.6);
    a.cylinder(g, x, 0.135, z, 0.022, 0.22, STEEL, 0.7);
    this.ring(g, x, 0.105, z, 0.055, 0.005, GOLD);
    a.cylinder(g, x, 0.253, z, 0.155, 0.035, color);
    if (back) a.box(g, x, 0.32, z + 0.055, 0.14, 0.13, 0.025, color);
  }

  private chair(g: THREE.Object3D, x: number, z: number, color: number, rotation = 0): void {
    const c = this.group(g, 'food-dining-chair', x, 0, z); c.rotation.y = rotation;
    for (const dx of [-0.061, 0.061]) for (const dz of [-0.061, 0.061])
      this.wood(c, dx, 0.105, dz, 0.017, 0.16, 0.017);
    this.a.box(c, 0, 0.195, 0, 0.17, 0.04, 0.17, color);
    this.wood(c, 0, 0.29, 0.077, 0.17, 0.18, 0.027);
    this.a.box(c, 0, 0.29, 0.094, 0.13, 0.125, 0.014, color);
  }

  private plant(g: THREE.Object3D, x: number, z: number, color = JADE): void {
    this.a.cylinder(g, x, 0.085, z, 0.12, 0.12, 0xbc7955);
    for (let i = 0; i < 5; i++) {
      const leaf = this.oval(g, x + Math.sin(i * 2.4) * 0.035, 0.20 + i * 0.018,
        z + Math.cos(i * 2.4) * 0.035, 0.07, 0.18, 0.035, color);
      leaf.rotation.z = Math.sin(i * 2.4) * 0.55;
    }
  }

  private hotDog(g: THREE.Object3D, x: number, y: number, z: number, size = 1): void {
    const d = this.group(g, 'food-hot-dog', x, y, z); d.scale.setScalar(size);
    this.oval(d, 0, 0.016, -0.019, 0.15, 0.039, 0.04, 0xe3ae5d);
    this.oval(d, 0, 0.016, 0.019, 0.15, 0.039, 0.04, 0xeac078);
    this.oval(d, 0, 0.028, 0, 0.157, 0.024, 0.027, 0xad4932);
    for (let i = 0; i < 7; i++) this.oval(d, -0.055 + i * 0.018, 0.041,
      Math.sin(i * 2) * 0.007, 0.024, 0.006, 0.006, 0xf5cb43);
  }

  private hotDogs(g: THREE.Group): void {
    const a = this.a;
    this.cabinet(g, RED, STEEL);
    const grill = this.group(g, 'hot-dog-roller-grill');
    a.box(grill, -0.17, 0.388, -0.13, 0.37, 0.038, 0.24, DARK);
    for (let i = 0; i < 7; i++) this.rod(grill, -0.17, 0.415, -0.225 + i * 0.031, 0.31, 0.019, STEEL);
    for (const z of [-0.19, -0.1]) for (const x of [-0.24, -0.09])
      this.oval(grill, x, 0.436, z, 0.125, 0.024, 0.027, 0xb75a37);
    for (const x of [-0.28, -0.18, -0.08]) a.cylinder(grill, x, 0.385, 0.006, 0.018, 0.009, RED);
    for (let i = 0; i < 2; i++) {
      const x = 0.1 + i * 0.085;
      a.cylinder(g, x, 0.409, -0.16, 0.045, 0.065, i ? 0xe6bd3f : RED);
      a.cylinder(g, x, 0.455, -0.16, 0.016, 0.027, i ? 0xe6bd3f : RED);
    }
    a.box(g, 0.11, 0.382, -0.015, 0.2, 0.012, 0.11, CREAM);
    this.hotDog(g, 0.11, 0.39, -0.015);
    const fridge = this.group(g, 'hot-dog-drinks-cabinet', 0.31, 0, -0.23);
    a.box(fridge, 0, 0.464, 0, 0.18, 0.17, 0.18, 0xe1d5b7);
    a.box(fridge, 0, 0.465, 0.094, 0.15, 0.13, 0.008, 0x254655, 0.3);
    for (let i = 0; i < 3; i++) a.cylinder(fridge, -0.048 + i * 0.047, 0.448, 0.102, 0.029, 0.065,
      [0xd26445, 0x6cae9f, 0xe9bb48][i], 0.4);
    for (const x of [-0.43, 0.43]) a.box(g, x, 0.49, -0.32, 0.018, 0.28, 0.018, STEEL, 0.7);
    if (!this.connected(g)) {
      const canopy = this.group(g, 'hot-dog-striped-canopy');
      for (let i = 0; i < 10; i++) {
        const x = -0.414 + i * 0.092;
        const panel = a.box(canopy, x, 0.627, -0.235, 0.091, 0.018, 0.29, i % 2 ? CREAM : RED);
        panel.rotation.x = 0.12;
        a.box(canopy, x, 0.602, -0.09, 0.091, 0.045, 0.012, i % 2 ? CREAM : RED);
      }
    }
    this.sign(g, 'HOT DOGS', ['GRILLED FRESH'], 0, 0.603, this.connected(g) ? -0.31 : -0.077, 0.53, 0.08, '#a93427');
    this.register(g, 0.35, 0.016);
  }

  private pizza(g: THREE.Object3D, x: number, y: number, z: number, diameter = 0.2): void {
    const p = this.group(g, 'food-pepperoni-pizza', x, y, z);
    this.a.cylinder(p, 0, 0, 0, diameter, 0.016, 0xd5a15c);
    this.a.cylinder(p, 0, 0.011, 0, diameter * 0.85, 0.007, 0xeac474);
    this.ring(p, 0, 0.01, 0, diameter * 0.445, 0.009, 0xd69c50);
    for (let i = 0; i < 7; i++) {
      const angle = i * 2.4, radius = diameter * (i === 0 ? 0 : 0.27);
      this.a.cylinder(p, Math.sin(angle) * radius, 0.018, Math.cos(angle) * radius,
        diameter * 0.13, 0.005, RED);
    }
    for (let i = 0; i < 3; i++) this.oval(p, Math.sin(i * 2.1) * diameter * 0.26, 0.023,
      Math.cos(i * 2.1) * diameter * 0.26, diameter * 0.13, 0.004, diameter * 0.05, JADE);
  }

  private oven(g: THREE.Object3D, x: number, z: number, stone = 0xb66b49): void {
    const o = this.group(g, 'food-brick-pizza-oven', x, 0.37, z), a = this.a;
    a.box(o, 0, -0.015, 0, 0.43, 0.03, 0.29, stone);
    this.oval(o, 0, 0.09, -0.04, 0.43, 0.3, 0.18, stone);
    const cavity = a.geometry('food/oven-cavity', () => {
      const shape = new THREE.Shape();
      shape.moveTo(-0.14, 0); shape.lineTo(-0.14, 0.065);
      shape.absarc(0, 0.065, 0.14, Math.PI, 0, true); shape.lineTo(0.14, 0); shape.closePath();
      return new THREE.ShapeGeometry(shape, 16);
    });
    const shadow = new THREE.Mesh(cavity, a.material(DARK));
    shadow.position.set(0, 0, 0.061); o.add(shadow);
    const arch = a.geometry('food/oven-arch', () => {
      const shape = new THREE.Shape();
      shape.moveTo(-0.18, 0); shape.lineTo(-0.18, 0.07);
      shape.absarc(0, 0.07, 0.18, Math.PI, 0, true); shape.lineTo(0.18, 0); shape.closePath();
      const hole = new THREE.Path();
      hole.moveTo(-0.13, 0.005); hole.lineTo(0.13, 0.005); hole.lineTo(0.13, 0.065);
      hole.absarc(0, 0.065, 0.13, 0, Math.PI, false); hole.closePath(); shape.holes.push(hole);
      return new THREE.ExtrudeGeometry(shape, { depth: 0.12, bevelEnabled: false, curveSegments: 16 });
    });
    const mouth = new THREE.Mesh(arch, a.material(0xd7ab7b));
    mouth.position.set(0, 0.0, 0.06); o.add(mouth);
    a.box(o, 0, 0.002, 0.155, 0.41, 0.019, 0.11, 0x66534b);
    for (const dx of [-0.07, 0.04]) {
      this.rod(o, dx, 0.022, 0.11, 0.105, 0.025, WOOD);
      const fire = this.oval(o, dx, 0.054, 0.12, 0.037, 0.065, 0.03, 0xffab3d);
      fire.material = a.surface('food/oven-flame', () => new THREE.MeshStandardMaterial({
        color: 0xffb250, emissive: 0xff631c, emissiveIntensity: 1.5,
      }));
    }
    a.box(o, 0.115, 0.209, -0.065, 0.075, 0.11, 0.075, 0x4f4943);
    a.box(o, 0.115, 0.265, -0.065, 0.10, 0.017, 0.10, STEEL, 0.6);
    for (let row = 0; row < 3; row++) for (let col = 0; col < 5; col++) {
      const px = -0.18 + col * 0.086 + (row % 2) * 0.02;
      if (Math.abs(px) > 0.19) continue;
      a.box(o, px, 0.065 + row * 0.045, -0.14, 0.073, 0.032, 0.009, row % 2 ? 0xc4855c : stone);
    }
  }

  private pizzaStand(g: THREE.Group): void {
    const a = this.a;
    this.cabinet(g, CREAM, 0xddc9a5);
    const tiles = this.group(g, 'pizza-counter-tiles');
    for (let row = 0; row < 3; row++) for (let col = 0; col < 10; col++)
      a.box(tiles, -0.405 + col * 0.09, 0.095 + row * 0.08, 0.043, 0.084, 0.071, 0.008,
        (row + col) % 2 ? CREAM : 0x557454);
    this.oven(g, -0.18, -0.24);
    this.plate(g, 0.2, 0.383, -0.14, 0.23, STEEL);
    this.pizza(g, 0.2, 0.394, -0.14);
    for (let i = 0; i < 3; i++) {
      a.box(g, 0.25, 0.39 + i * 0.025, -0.34, 0.22, 0.02, 0.17, CREAM);
      a.box(g, 0.25, 0.402 + i * 0.025, -0.34, 0.09, 0.003, 0.06, RED);
    }
    this.sign(g, 'PIZZA', ['WOOD FIRED'], 0.21, 0.57, -0.345, 0.32, 0.12, '#933d2c');
    const peel = this.group(g, 'pizza-oven-peel', -0.34, 0, 0.01);
    a.box(peel, 0, 0.382, 0, 0.12, 0.008, 0.12, STEEL, 0.7);
    this.rod(peel, 0.10, 0.383, 0, 0.15, 0.012, WOOD);
    this.register(g);
  }

  private sushi(g: THREE.Object3D, x: number, y: number, z: number): void {
    const s = this.group(g, 'food-sushi-platter', x, y, z), a = this.a;
    this.wood(s, 0, 0, 0, 0.20, 0.012, 0.10, 0xb28e56);
    for (let i = 0; i < 3; i++) {
      const px = -0.062 + i * 0.06;
      this.oval(s, px, 0.018, -0.015, 0.048, 0.024, 0.029, 0xf1ead4);
      const fish = a.box(s, px, 0.035, -0.015, 0.05, 0.011, 0.033, i === 1 ? 0xba4d53 : 0xef9a77);
      fish.rotation.z = -0.08;
      for (const dx of [-0.012, 0.009]) a.box(s, px + dx, 0.042, -0.015, 0.003, 0.002, 0.032, CREAM);
      a.cylinder(s, px, 0.022, 0.027, 0.032, 0.028, 0x263d2c);
      a.cylinder(s, px, 0.037, 0.027, 0.026, 0.003, 0xf0ead3);
      a.cylinder(s, px, 0.04, 0.027, 0.012, 0.004, i % 2 ? 0x8ab85d : 0xee9470);
    }
  }

  private sushiBar(g: THREE.Group): void {
    const a = this.a;
    this.cabinet(g, 0x354d45, 0xb29365);
    const slats = this.group(g, 'sushi-bamboo-screen');
    for (let i = 0; i < 15; i++) this.wood(slats, -0.42 + i * 0.06, 0.43, -0.4, 0.024, 0.43, 0.023, 0x9f8758);
    this.sushi(g, -0.25, 0.385, -0.14); this.sushi(g, 0.0, 0.385, -0.14);
    const glass = a.surface('food/display-glass', () => new THREE.MeshStandardMaterial({
      color: 0xc9eeee, transparent: true, opacity: 0.23, roughness: 0.12,
      metalness: 0.08, depthWrite: false, side: THREE.DoubleSide,
    }));
    const display = this.group(g, 'sushi-glass-display');
    for (const x of [-0.39, 0.15]) {
      const side = a.box(display, x, 0.455, -0.15, 0.009, 0.15, 0.22, STEEL); side.material = glass;
      a.box(display, x, 0.455, -0.045, 0.01, 0.16, 0.01, GOLD, 0.6);
    }
    const front = a.box(display, -0.12, 0.457, -0.04, 0.55, 0.14, 0.008, STEEL); front.material = glass;
    const top = a.box(display, -0.12, 0.53, -0.145, 0.56, 0.008, 0.23, STEEL); top.material = glass;
    this.glow(display, -0.12, 0.525, -0.235, 0.49, 0.008, 0.008);
    for (let i = 0; i < 5; i++) {
      a.box(g, -0.34 + i * 0.17, 0.615, -0.39, 0.155, 0.075, 0.014, i % 2 ? 0x2f6765 : 0x336f6b);
      a.box(g, -0.34 + i * 0.17, 0.616, -0.38, 0.025, 0.035, 0.004, CREAM);
    }
    this.sign(g, 'SUSHI', ['NIGIRI  ·  MAKI'], 0, 0.553, -0.374, 0.42, 0.07);
    this.wood(g, 0.285, 0.385, -0.15, 0.20, 0.015, 0.19, 0xc8af7e);
    this.rod(g, 0.28, 0.4, -0.15, 0.12, 0.008, STEEL);
    this.bowl(g, 0.27, 0.405, -0.30, 0.065, 0x8ab75d);
    this.bottle(g, 0.38, 0.375, -0.3, DARK, 0.7);
    for (const x of [-0.29, 0, 0.29]) this.stool(g, x, 0.27, 0x3e6760);
    this.rod(g, 0, 0.11, 0.15, 0.82, 0.014, GOLD);
  }

  private wineGlass(g: THREE.Object3D, x: number, y: number, z: number): void {
    const a = this.a;
    a.cylinder(g, x, y, z, 0.028, 0.004, STEEL, 0.25);
    a.cylinder(g, x, y + 0.023, z, 0.006, 0.045, STEEL, 0.25);
    this.oval(g, x, y + 0.052, z, 0.035, 0.04, 0.035, 0xd9c8ae);
    a.cylinder(g, x, y + 0.06, z, 0.029, 0.007, 0x893840);
  }

  private bar(g: THREE.Group): void {
    const a = this.a;
    this.cabinet(g, 0x294654, 0x6e4d37);
    const shelves = this.group(g, 'bar-illuminated-bottle-shelves');
    this.wood(shelves, 0, 0.49, -0.4, 0.88, 0.31, 0.025, 0x3b302b);
    for (const y of [0.385, 0.5, 0.615]) {
      this.wood(shelves, 0, y, -0.355, 0.87, 0.016, 0.11, 0x4a352b);
      this.glow(shelves, 0, y + 0.01, -0.40, 0.82, 0.007, 0.01);
      if (y < 0.6) for (let i = 0; i < 9; i++) this.bottle(shelves, -0.35 + i * 0.086, y + 0.013,
        -0.35, [0x3d755b, 0xb88d44, 0x5b8694, 0x8a4543][i % 4], 0.82);
    }
    this.sign(g, 'THE DECK BAR', [], 0, 0.634, -0.378, 0.48, 0.045, '#273f49');
    const taps = this.group(g, 'bar-brass-beer-taps');
    a.cylinder(taps, -0.17, 0.429, -0.09, 0.025, 0.11, GOLD, 0.75);
    this.rod(taps, -0.17, 0.484, -0.09, 0.22, 0.024, GOLD);
    for (const x of [-0.25, -0.17, -0.09]) {
      this.rod(taps, x, 0.471, -0.065, 0.065, 0.013, GOLD, 'z');
      a.cylinder(taps, x, 0.497, -0.065, 0.013, 0.057, DARK);
      a.box(taps, x, 0.526, -0.065, 0.025, 0.025, 0.019, CREAM);
    }
    a.box(g, -0.17, 0.38, -0.02, 0.26, 0.008, 0.07, DARK);
    for (let i = 0; i < 7; i++) a.box(g, -0.275 + i * 0.034, 0.387, -0.02, 0.008, 0.003, 0.055, STEEL, 0.7);
    this.wineGlass(g, 0.13, 0.38, -0.01); this.wineGlass(g, 0.23, 0.38, -0.12);
    a.cylinder(g, 0.31, 0.421, -0.08, 0.04, 0.085, STEEL, 0.8);
    a.cylinder(g, 0.31, 0.466, -0.08, 0.025, 0.012, STEEL, 0.8);
    for (const x of [-0.29, 0, 0.29]) this.stool(g, x, 0.29, 0x975b4d, true);
    this.rod(g, 0, 0.115, 0.15, 0.84, 0.018, GOLD);
  }

  private hood(g: THREE.Object3D, color = STEEL): void {
    const h = this.group(g, 'food-extraction-hood'), a = this.a;
    a.box(h, 0, 0.576, -0.21, 0.73, 0.046, 0.36, color, 0.65);
    a.box(h, 0, 0.618, -0.27, 0.47, 0.043, 0.20, color, 0.65);
    a.box(h, 0, 0.647, -0.30, 0.16, 0.025, 0.12, color, 0.65);
    for (let i = 0; i < 9; i++) a.box(h, -0.29 + i * 0.073, 0.55, -0.18,
      0.016, 0.008, 0.24, DARK);
    this.glow(h, 0, 0.55, -0.035, 0.57, 0.008, 0.012);
  }

  private hibachi(g: THREE.Group, kitchen: boolean): void {
    const a = this.a;
    const grill = this.group(g, 'hibachi-teppanyaki-grill');
    this.wood(grill, 0, 0.17, -0.09, this.connected(g) ? 0.99 : 0.71, 0.28, 0.49, 0x563b30);
    this.wood(grill, 0, 0.325, -0.09, this.connected(g) ? 1 : 0.86, 0.035, 0.62, 0x986f42);
    a.box(grill, 0, 0.348, -0.11, 0.53, 0.016, 0.34, STEEL, 0.75);
    a.box(grill, 0, 0.359, -0.11, 0.46, 0.006, 0.28, 0x575b54, 0.65);
    for (let i = 0; i < 5; i++) a.box(grill, -0.18 + i * 0.085, 0.365, -0.19, 0.05, 0.022, 0.055,
      i % 2 ? 0xb47742 : 0x7c9954);
    const onion = this.group(grill, 'hibachi-onion-volcano', 0.09, 0.366, -0.055);
    for (let i = 0; i < 4; i++) this.ring(onion, 0, i * 0.018, 0, 0.046 - i * 0.009, 0.008, CREAM);
    this.glow(onion, 0, 0.049, 0, 0.014, 0.055, 0.014, 0xffaa42);
    const spatula = a.box(grill, -0.17, 0.372, -0.025, 0.04, 0.006, 0.055, STEEL, 0.75);
    spatula.rotation.y = -0.3;
    this.rod(grill, -0.18, 0.37, 0.027, 0.065, 0.008, DARK, 'z');
    for (const x of [-0.26, 0.26]) {
      this.plate(g, x, 0.35, 0.15, 0.10, 0xd8c7a6);
      this.bowl(g, x, 0.368, 0.15, 0.045, 0x3f3025, RED);
    }
    for (const x of [-0.27, 0.27]) this.stool(g, x, 0.35, 0x6d3e32);
    if (kitchen) {
      this.hood(g, 0x81786a);
      for (const x of [-0.36, 0.36]) a.box(g, x, 0.46, -0.36, 0.014, 0.36, 0.014, DARK, 0.7);
      this.sign(g, 'HIBACHI', [], 0, 0.605, -0.02, 0.38, 0.055, '#50362d');
    } else {
      for (const x of [-0.26, 0.26]) for (const dx of [-0.018, -0.005])
        this.rod(g, x + dx, 0.35, 0.2, 0.065, 0.004, WOOD, 'z');
    }
  }

  private steak(g: THREE.Object3D, x: number, y: number, z: number): void {
    const s = this.group(g, 'food-grilled-steak', x, y, z);
    this.oval(s, 0, 0.012, 0, 0.105, 0.026, 0.07, 0x81452d);
    for (let i = 0; i < 4; i++) {
      const mark = this.a.box(s, -0.031 + i * 0.02, 0.026, 0, 0.005, 0.002, 0.054, 0x432b21);
      mark.rotation.y = 0.35;
    }
    for (let i = 0; i < 3; i++) this.a.box(s, -0.025 + i * 0.023, 0.015, 0.058, 0.009, 0.012, 0.07, JADE);
    this.oval(s, 0.07, 0.012, 0.02, 0.035, 0.025, 0.04, 0xd5b267);
  }

  private steakhouse(g: THREE.Group): void {
    const a = this.a;
    this.cabinet(g, 0x49322d, DARK);
    const grill = this.group(g, 'steakhouse-charbroiler', -0.12, 0, -0.2);
    a.box(grill, 0, 0.39, 0, 0.48, 0.03, 0.27, DARK);
    this.glow(grill, 0, 0.409, 0, 0.43, 0.007, 0.21, 0xc16b32);
    for (let i = 0; i < 12; i++) this.rod(grill, -0.21 + i * 0.038, 0.42, 0, 0.23, 0.008, DARK, 'z');
    this.steak(grill, -0.065, 0.425, 0); this.steak(grill, 0.105, 0.425, -0.02);
    this.hood(g, 0xa67d50);
    const wine = this.group(g, 'steakhouse-wine-rack', 0.32, 0, -0.30);
    this.wood(wine, 0, 0.47, 0, 0.16, 0.19, 0.14, 0x4c332b);
    for (const y of [0.42, 0.49]) for (const x of [-0.038, 0.038]) {
      const b = a.cylinder(wine, x, y, 0.04, 0.045, 0.12, 0x3c6046, 0.1); b.rotation.x = Math.PI / 2;
      this.rod(wine, x, y, 0.11, 0.02, 0.02, 0xa98b56, 'z');
    }
    this.plate(g, 0.18, 0.38, -0.015, 0.18); this.steak(g, 0.18, 0.39, -0.015);
    this.sign(g, 'STEAK HOUSE', [], 0, 0.602, -0.02, 0.5, 0.06, '#442e29');
  }

  private tileApron(g: THREE.Object3D, colors: number[]): void {
    const tiles = this.group(g, 'food-decorative-tile-apron');
    for (let row = 0; row < 3; row++) for (let col = 0; col < 11; col++) {
      const x = -0.4 + col * 0.08, y = 0.10 + row * 0.08;
      const color = colors[(row + col) % colors.length];
      this.a.box(tiles, x, y, 0.044, 0.074, 0.072, 0.01, color);
      const inset = this.a.box(tiles, x, y, 0.051, 0.032, 0.032, 0.004, CREAM);
      inset.rotation.z = Math.PI / 4;
      this.a.box(tiles, x, y, 0.054, 0.009, 0.009, 0.003, color);
    }
  }

  private taco(g: THREE.Object3D, x: number, y: number, z: number): void {
    const t = this.group(g, 'food-taco', x, y, z);
    this.oval(t, 0, 0.015, -0.015, 0.075, 0.047, 0.016, 0xe4ba61);
    this.oval(t, 0, 0.015, 0.015, 0.075, 0.047, 0.016, 0xf0ca75);
    this.a.box(t, 0, 0.025, 0, 0.06, 0.018, 0.022, 0x855331);
    for (let i = 0; i < 4; i++) {
      this.oval(t, -0.025 + i * 0.016, 0.038, Math.sin(i) * 0.006, 0.02, 0.012, 0.018, JADE);
      this.a.box(t, -0.017 + i * 0.012, 0.042, 0.002, 0.008, 0.008, 0.008, RED);
    }
  }

  private mexican(g: THREE.Group): void {
    const a = this.a;
    this.cabinet(g, 0xbb7247, 0xe0bf89); this.tileApron(g, [0x398a94, 0xe5b54c, 0xbb5540]);
    const griddle = this.group(g, 'mexican-tortilla-griddle');
    a.box(griddle, -0.2, 0.394, -0.23, 0.35, 0.04, 0.27, DARK);
    for (const x of [-0.28, -0.14]) a.cylinder(griddle, x, 0.418, -0.23, 0.11, 0.005, 0xe6c487);
    for (let i = 0; i < 3; i++) this.bowl(g, 0.07 + i * 0.11, 0.406, -0.26, 0.08,
      [RED, 0x6c9d53, 0xeac36b][i], [0x3e9eae, 0xf1be4f, 0xcd6847][i]);
    a.box(g, 0.12, 0.383, -0.01, 0.28, 0.014, 0.12, 0x458e96);
    for (const x of [0.03, 0.13, 0.23]) this.taco(g, x, 0.395, -0.01);
    const flags = this.group(g, 'mexican-papel-picado');
    for (const x of [-0.43, 0.43]) a.box(flags, x, 0.49, -0.38, 0.014, 0.31, 0.014, WOOD);
    this.rod(flags, 0, 0.643, -0.38, 0.88, 0.007, CREAM);
    for (let i = 0; i < 7; i++) {
      const x = -0.36 + i * 0.12, y = 0.594 - 0.018 * Math.sin(i * Math.PI / 6);
      a.box(flags, x, y, -0.38, 0.095, 0.075, 0.005, [0xce5a8b, 0x40a9a2, 0xf1be4a][i % 3]);
      for (const dx of [-0.02, 0.02]) {
        const cutout = a.box(flags, x + dx, y, -0.375, 0.015, 0.02, 0.002, CREAM); cutout.rotation.z = Math.PI / 4;
      }
    }
    this.sign(g, 'MEXICAN', ['TACOS  ·  SALSA'], 0, 0.48, -0.374, 0.42, 0.10, '#267c7f');
    this.register(g, 0.35, 0.005);
  }

  private pasta(g: THREE.Object3D, x: number, y: number, z: number): void {
    const p = this.group(g, 'food-pasta-plate', x, y, z);
    this.plate(p, 0, 0, 0, 0.14);
    for (let i = 0; i < 4; i++) this.ring(p, Math.sin(i * 2) * 0.014, 0.011 + i * 0.005,
      Math.cos(i * 2) * 0.009, 0.027 - i * 0.003, 0.004, 0xeac471);
    this.a.cylinder(p, 0, 0.033, 0, 0.04, 0.006, 0xb34d32);
    this.oval(p, 0.012, 0.039, 0, 0.025, 0.005, 0.012, JADE);
  }

  private italian(g: THREE.Group): void {
    const a = this.a;
    this.cabinet(g, 0x64704a, CREAM); this.oven(g, -0.18, -0.24, 0xbfa37a);
    const pasta = this.group(g, 'italian-pasta-preparation');
    this.wood(pasta, 0.24, 0.385, -0.2, 0.24, 0.012, 0.24, 0xbe9b61);
    for (let i = 0; i < 7; i++) a.box(pasta, 0.17 + i * 0.024, 0.395, -0.2, 0.012, 0.004, 0.12, 0xe7cb85);
    this.rod(pasta, 0.24, 0.408, -0.3, 0.20, 0.022, WOOD);
    this.pasta(g, 0.21, 0.38, 0.005);
    this.bottle(g, 0.37, 0.375, -0.3, JADE, 0.8);
    this.bowl(g, 0.35, 0.401, -0.12, 0.06, RED);
    this.sign(g, 'ITALIAN', ['PASTA  ·  FORNO'], 0.21, 0.56, -0.33, 0.33, 0.13, '#526342');
    for (const x of [-0.4, 0.4]) this.wood(g, x, 0.19, 0.046, 0.024, 0.25, 0.018);
    this.register(g, -0.34, 0.02);
  }

  private wok(g: THREE.Object3D, x: number, z: number, food: number): void {
    const w = this.group(g, 'food-wok-range', x, 0, z), a = this.a;
    a.cylinder(w, 0, 0.382, 0, 0.18, 0.02, DARK, 0.7);
    this.glow(w, 0, 0.396, 0, 0.09, 0.01, 0.09, 0xe8a04c);
    this.bowl(w, 0, 0.43, 0, 0.17, food, DARK);
    this.rod(w, 0.115, 0.446, 0, 0.10, 0.013, WOOD);
    for (let i = 0; i < 7; i++) this.oval(w, Math.sin(i * 2.4) * 0.045, 0.463,
      Math.cos(i * 2.4) * 0.045, 0.024, 0.008, 0.015, i % 2 ? JADE : 0xe6bd7b);
  }

  private lattice(g: THREE.Object3D, color: number): void {
    const l = this.group(g, 'food-carved-lattice-screen');
    for (const x of [-0.43, 0.43]) this.wood(l, x, 0.49, -0.4, 0.025, 0.34, 0.025, color);
    for (const y of [0.35, 0.48, 0.64]) this.wood(l, 0, y, -0.4, 0.88, 0.016, 0.025, color);
    for (let i = 0; i < 8; i++) {
      const x = -0.35 + i * 0.1;
      this.wood(l, x, 0.49, -0.4, 0.012, 0.29, 0.02, color);
      const diamond = this.wood(l, x, 0.56, -0.383, 0.041, 0.041, 0.009, GOLD);
      diamond.rotation.z = Math.PI / 4;
    }
  }

  private orchid(g: THREE.Object3D, x: number, y: number, z: number): void {
    this.a.cylinder(g, x, y + 0.022, z, 0.035, 0.045, 0xd8b96f, 0.4);
    this.a.cylinder(g, x, y + 0.07, z, 0.004, 0.065, JADE);
    for (let i = 0; i < 4; i++) {
      const py = y + 0.084 + i * 0.009, px = x + Math.sin(i * 2.4) * 0.013;
      this.oval(g, px, py, z, 0.03, 0.013, 0.027, 0xbc75a0);
      this.a.sphere(g, px, py + 0.006, z, 0.008, 0xf4d88a);
    }
  }

  private thai(g: THREE.Group): void {
    const a = this.a;
    this.cabinet(g, 0x655539, 0x9a8761); this.lattice(g, 0x6e4e31);
    this.wok(g, -0.23, -0.2, 0xd1ac66);
    const pots = this.group(g, 'thai-curry-pots');
    for (const x of [0.06, 0.28]) {
      a.cylinder(pots, x, 0.417, -0.22, 0.14, 0.07, 0xb0a188, 0.7);
      a.cylinder(pots, x, 0.454, -0.22, 0.125, 0.006, x < 0.2 ? 0x9fba66 : 0xd9974a);
      for (const dx of [-0.087, 0.087]) this.rod(pots, x + dx, 0.437, -0.22, 0.035, 0.012, STEEL, 'z');
      this.rod(pots, x, 0.47, -0.21, 0.12, 0.005, STEEL, 'z');
    }
    this.bowl(g, 0.15, 0.399, -0.005, 0.14, 0xb1b96b, 0x5d897c);
    this.bowl(g, -0.02, 0.397, -0.01, 0.10, CREAM, 0x5d897c);
    this.orchid(g, -0.37, 0.375, -0.01);
    this.sign(g, 'THAI KITCHEN', ['CURRY  ·  NOODLES'], 0, 0.568, -0.371, 0.49, 0.12, '#536344');
    a.box(g, 0, 0.29, 0.044, 0.83, 0.01, 0.012, GOLD, 0.6);
    this.register(g);
  }

  private steamer(g: THREE.Object3D, x: number, y: number, z: number): void {
    const s = this.group(g, 'chinese-bamboo-steamers', x, y, z), a = this.a;
    for (let i = 0; i < 3; i++) {
      a.cylinder(s, 0, 0.018 + i * 0.036, 0, 0.15, 0.03, 0xc6a568);
      this.ring(s, 0, 0.035 + i * 0.036, 0, 0.071, 0.004, 0x98774b);
      for (let stripe = 0; stripe < 5; stripe++) a.box(s, -0.047 + stripe * 0.023, 0.034 + i * 0.036,
        0, 0.008, 0.003, 0.11, 0xe0bf83);
    }
    this.oval(s, 0, 0.12, 0, 0.15, 0.025, 0.15, 0xc6a568);
    a.box(s, 0, 0.135, 0, 0.039, 0.014, 0.015, WOOD);
  }

  private lantern(g: THREE.Object3D, x: number, z: number): void {
    const l = this.group(g, 'chinese-red-lantern', x, 0, z), a = this.a;
    a.cylinder(l, 0, 0.628, 0, 0.004, 0.055, GOLD);
    const body = this.oval(l, 0, 0.566, 0, 0.12, 0.13, 0.10, RED);
    body.material = a.surface('food/lantern-silk', () => new THREE.MeshStandardMaterial({
      color: RED, emissive: 0xae3a22, emissiveIntensity: 0.35, roughness: 0.8,
    }));
    for (const y of [0.506, 0.626]) a.cylinder(l, 0, y, 0, 0.053, 0.012, GOLD, 0.4);
    for (let i = 0; i < 4; i++) this.ring(l, 0, 0.525 + i * 0.027, 0,
      0.048 + Math.sin((i + 1) * Math.PI / 5) * 0.008, 0.002, 0xa74b32);
    a.cylinder(l, 0, 0.48, 0, 0.008, 0.04, GOLD);
  }

  private chinese(g: THREE.Group): void {
    this.cabinet(g, 0x993d32, DARK); this.lattice(g, 0x71362c);
    this.wok(g, -0.23, -0.21, 0xcfaa69);
    this.steamer(g, 0.23, 0.38, -0.24);
    this.lantern(g, -0.33, -0.33); this.lantern(g, 0.33, -0.33);
    const dumplings = this.group(g, 'chinese-dumpling-platter');
    this.plate(dumplings, 0.08, 0.38, -0.005, 0.19, 0xb4d2cb);
    for (let i = 0; i < 4; i++) {
      const x = 0.025 + i * 0.035;
      this.oval(dumplings, x, 0.402, -0.005, 0.038, 0.027, 0.045, 0xe7d7b2);
      for (let fold = 0; fold < 3; fold++) this.a.box(dumplings, x - 0.009 + fold * 0.009,
        0.417, -0.005, 0.003, 0.007, 0.022, 0xd1bf95);
    }
    this.sign(g, 'CHINESE', ['DIM SUM  ·  WOK'], 0, 0.57, -0.37, 0.36, 0.12, '#862e28');
    this.register(g, 0.35, 0.015);
  }

  private cloth(g: THREE.Object3D): void {
    const mesh = this.a.box(g, 0, 0.321, 0, 0.43, 0.012, 0.40, CREAM);
    mesh.material = this.a.surface('food/italian-gingham', () => {
      const data = new Uint8Array(32 * 32 * 4);
      for (let i = 0; i < 32 * 32; i++) {
        const c = ((Math.floor(i % 32 / 4) % 2) + (Math.floor(i / 32 / 4) % 2));
        data.set(c === 2 ? [170, 54, 44, 255] : c ? [219, 144, 124, 255] : [244, 231, 205, 255], i * 4);
      }
      return new THREE.MeshStandardMaterial({ map: this.a.dataTexture(data, 32, true), roughness: 0.95 });
    });
  }

  private dining(type: FoodVenueId, g: THREE.Group): void {
    if (type === 'hibachi') { this.hibachi(g, false); return; }
    const a = this.a, round = type === 'chinese_restaurant' || type === 'bar' || type === 'hot_dog_stand';
    const color = type === 'bar' ? WOOD : type === 'mexican_restaurant' ? 0x438e96
      : type === 'sushi_bar' || type === 'thai_restaurant' ? 0x9b8156 : type === 'steakhouse' ? 0x68412f : CREAM;
    const table = this.group(g, `${type}-dining-table`);
    a.cylinder(table, 0, 0.17, 0, 0.045, 0.27, DARK, 0.5);
    a.cylinder(table, 0, 0.035, 0, 0.22, 0.02, DARK, 0.5);
    if (round) a.cylinder(table, 0, 0.31, 0, 0.45, 0.025, color);
    else this.wood(table, 0, 0.31, 0, 0.43, 0.025, 0.40, color);
    if (type === 'italian_restaurant') this.cloth(table);
    const chairColor = type === 'steakhouse' ? 0x653d36 : type === 'sushi_bar' ? 0x46766b
      : type === 'thai_restaurant' ? 0xa58652 : type === 'mexican_restaurant' ? 0xb66e46 : RED;
    this.chair(g, 0, 0.33, chairColor); this.chair(g, 0, -0.33, chairColor, Math.PI);
    if (type === 'chinese_restaurant') {
      this.chair(g, -0.33, 0, RED, -Math.PI / 2); this.chair(g, 0.33, 0, RED, Math.PI / 2);
      const lazy = this.group(table, 'chinese-lazy-susan');
      a.cylinder(lazy, 0, 0.333, 0, 0.28, 0.016, 0xbea575);
      this.bowl(lazy, 0, 0.356, 0, 0.11, 0xb38c4c, 0xb7cfc3);
      this.plate(lazy, -0.095, 0.35, 0, 0.07);
      this.oval(lazy, -0.095, 0.363, 0, 0.04, 0.02, 0.03, CREAM);
      this.bowl(lazy, 0.09, 0.357, 0.01, 0.06, 0xa9b975, RED);
      for (const z of [-0.16, 0.16]) {
        this.bowl(table, 0, 0.343, z, 0.055, CREAM, 0xb7cfc3);
        for (const dx of [-0.05, -0.038]) this.rod(table, dx, 0.33, z, 0.07, 0.003, WOOD, 'z');
      }
    } else if (type === 'steakhouse') {
      for (const z of [-0.105, 0.105]) {
        this.plate(table, 0, 0.33, z, 0.14); this.steak(table, 0, 0.34, z);
        this.wineGlass(table, 0.13, 0.33, z); this.cutlery(table, -0.095, z);
      }
      this.bottle(table, -0.13, 0.327, 0, 0x385744, 0.8);
      this.candle(table);
    } else if (type === 'italian_restaurant') {
      for (const z of [-0.11, 0.11]) { this.pasta(table, 0, 0.337, z); this.wineGlass(table, 0.13, 0.337, z); }
      this.bottle(table, -0.14, 0.337, 0, 0x3f6149, 0.85); this.candle(table);
    } else if (type === 'mexican_restaurant') {
      for (const z of [-0.11, 0.11]) {
        this.plate(table, 0, 0.332, z, 0.15, 0xe0b34e);
        for (const x of [-0.035, 0.04]) this.taco(table, x, 0.345, z);
      }
      this.bowl(table, 0.13, 0.345, 0, 0.07, 0x7f9b49, 0xe1b548);
      this.bowl(table, -0.13, 0.345, 0, 0.07, RED, 0x367b8f);
    } else if (type === 'thai_restaurant') {
      for (const z of [-0.11, 0.11]) {
        this.bowl(table, 0, 0.349, z, 0.12, z < 0 ? 0xb6bd7b : 0xc7a368, 0x59867d);
        this.cutlery(table, -0.10, z);
      }
      this.orchid(table, 0.14, 0.327, 0);
    } else if (type === 'sushi_bar') {
      this.sushi(table, 0, 0.335, -0.09); this.sushi(table, 0, 0.335, 0.10);
      for (const z of [-0.09, 0.1]) this.bowl(table, -0.15, 0.348, z, 0.045, 0x453222, DARK);
      this.bottle(table, 0.15, 0.327, 0, 0xe2d5b7, 0.65);
    } else if (type === 'pizza_stand') {
      this.pizza(table, 0, 0.338, 0, 0.24);
      for (const z of [-0.13, 0.13]) a.cylinder(table, 0.15, 0.36, z, 0.04, 0.065, RED);
    } else if (type === 'bar') {
      for (const z of [-0.10, 0.10]) this.wineGlass(table, 0.04, 0.329, z);
      this.bowl(table, -0.09, 0.344, 0, 0.09, 0xbe9250, 0x54756f);
      this.candle(table);
    } else {
      for (const z of [-0.12, 0.12]) {
        a.box(table, -0.035, 0.333, z, 0.19, 0.008, 0.10, CREAM);
        this.hotDog(table, -0.035, 0.34, z, 0.85);
        a.cylinder(table, 0.15, 0.36, z, 0.038, 0.065, RED);
      }
      a.cylinder(table, 0, 0.353, 0, 0.029, 0.055, 0xe8bd48);
    }
    if (type === 'thai_restaurant' || type === 'italian_restaurant') this.plant(g, -0.35, -0.3);
    g.userData.venueLabel = FOOD_VENUES[type].name;
  }

  private cutlery(g: THREE.Object3D, x: number, z: number): void {
    for (const dx of [0, 0.025]) this.rod(g, x + dx, 0.333, z, 0.075, 0.004, STEEL, 'z');
  }

  private candle(g: THREE.Object3D): void {
    this.a.cylinder(g, 0, 0.339, 0, 0.026, 0.016, GOLD, 0.7);
    this.a.cylinder(g, 0, 0.37, 0, 0.017, 0.055, CREAM);
    this.glow(g, 0, 0.405, 0, 0.008, 0.014, 0.008);
  }
}
