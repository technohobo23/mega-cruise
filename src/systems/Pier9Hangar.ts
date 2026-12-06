import * as THREE from 'three';
import { DrydockMaterials } from '@/systems/DrydockMaterials';
import { ThreeAssets } from '@/systems/ThreeAssets';

const STEEL = 0x687b80;
const DARK = 0x28363d;
const YELLOW = 0xe4ac31;
const TRIM = 0xb8b6a4;
const DEPTH = 8.8;
const EAVE = 7;
const RISE = 1.65;
const RIB_PITCH = 0.2;
const RIB_STEP = RIB_PITCH / 4;
const ROOF_SEGMENTS = 14;
type HangarMaterials = Pick<DrydockMaterials, 'concrete' | 'wall' | 'hangarCladding' | 'hangarRoof'
  | 'glazing' | 'hangarSigns' | 'sign' | 'lamp' | 'glow'>;

/** Complete static workshop, authored in metres. Only its width follows hull refits. */
export function buildPier9Hangar(root: THREE.Group, assets: ThreeAssets, materials: HangarMaterials,
  left: number, right: number, front: number, base: number): void {
  const model = new HangarBuilder(root, assets, materials, left, right, front, base);
  model.build();
}

class HangarBuilder {
  // Architectural parts use flat faces; small rounded furniture remains shared with the yard.
  private readonly cube = new THREE.BoxGeometry();
  private readonly details = new THREE.Group();
  private readonly lights = new THREE.Group();

  constructor(private readonly root: THREE.Group, private readonly assets: ThreeAssets,
    private readonly materials: HangarMaterials, private readonly left: number, private readonly right: number,
    private readonly front: number, private readonly base: number) {}

  build(): void {
    this.root.name = 'pier-9-hangar';
    this.details.name = 'hangar-structure';
    this.lights.name = 'hangar-lighting';
    this.root.add(this.details, this.lights);
    this.shell();
    this.roof();
    this.frontage();
    this.workshops();
    this.gantry();
    this.utilities();
    this.assets.batch(this.details);
    this.assets.batch(this.lights);
    for (const mesh of this.details.children) {
      if (mesh instanceof THREE.Mesh && mesh.material === this.materials.glazing) mesh.castShadow = false;
    }
    this.cube.dispose();
  }

  private box(x: number, y: number, z: number, w: number, h: number, d: number,
    finish: number | THREE.Material = STEEL, metalness = 0.5): THREE.Mesh {
    const mesh = new THREE.Mesh(this.cube, typeof finish === 'number' ? this.assets.material(finish, metalness) : finish);
    mesh.position.set(x, y, z); mesh.scale.set(w, h, d);
    mesh.castShadow = mesh.receiveShadow = true;
    this.details.add(mesh);
    return mesh;
  }

  private geometry(geometry: THREE.BufferGeometry, material: THREE.Material, parent = this.details): THREE.Mesh {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = mesh.receiveShadow = parent !== this.lights;
    mesh.userData.ownedGeometry = true;
    parent.add(mesh);
    return mesh;
  }

  private beam(a: number[], b: number[], size = 0.07, color = STEEL): void {
    const from = new THREE.Vector3(...a), to = new THREE.Vector3(...b);
    const delta = to.clone().sub(from), mid = from.add(to).multiplyScalar(0.5);
    const mesh = this.box(mid.x, mid.y, mid.z, size, delta.length(), size, color);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize());
  }

  private pipe(points: number[][], radius = 0.055, color = TRIM): void {
    const path = new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p)), false, 'centripetal');
    this.geometry(new THREE.TubeGeometry(path, Math.max(8, points.length * 5), radius, 6, false), this.assets.material(color, 0.65));
  }

  private cylinder(x: number, y: number, z: number, diameter: number, height: number, color: number): THREE.Mesh {
    return this.assets.cylinder(this.details, x, y, z, diameter, height, color, 0.55);
  }

  private placard(index: number, x: number, y: number, z: number, width: number, height: number, yaw = Math.PI): void {
    const geometry = new THREE.PlaneGeometry(width, height);
    const uv = geometry.getAttribute('uv');
    const column = index % 4, row = Math.floor(index / 4);
    for (let i = 0; i < uv.count; i++) uv.setXY(i,
      (column + 0.015 + uv.getX(i) * 0.97) / 4, 1 - (row + 0.985 - uv.getY(i) * 0.97) / 4);
    const sign = this.geometry(geometry, this.materials.hangarSigns);
    sign.position.set(x, y, z); sign.rotation.y = yaw;
  }

  private roofY(t: number): number { return EAVE + Math.sin(t * Math.PI) * RISE; }

  /** Thin formed sheets over the existing solid backing; openings and framing stay intact. */
  private cladding(x: number, y: number, z: number, width: number, height: number, depth: number, yaw = 0): void {
    const backing = this.box(x, y, z, width, height, depth, this.materials.hangarCladding);
    backing.rotation.y = yaw;
    const phase = yaw ? -z : x;
    const positions: number[] = [], uvs: number[] = [], indices: number[] = [];
    const columns = [-width / 2];
    // Align samples globally so adjacent sheet edges share the same rib profile.
    for (let u = (Math.floor((phase - width / 2) / RIB_STEP) + 1) * RIB_STEP - phase;
      u < width / 2 - 0.0001; u += RIB_STEP) columns.push(u);
    columns.push(width / 2);
    for (const normal of [-1, 1]) {
      const offset = positions.length / 3;
      for (const u of columns) {
        const rib = 0.006 + (1 - Math.cos((u + phase) * Math.PI * 2 / RIB_PITCH)) * 0.018;
        for (const v of [-height / 2, height / 2]) {
          positions.push(u, v, normal * (depth / 2 + rib));
          uvs.push((u + phase) / 1.6, (v + y) / 3.2);
        }
      }
      for (let i = 0; i < columns.length - 1; i++) {
        const n = offset + i * 2;
        if (normal > 0) indices.push(n, n + 2, n + 1, n + 1, n + 2, n + 3);
        else indices.push(n, n + 1, n + 2, n + 1, n + 3, n + 2);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setIndex(indices); geometry.computeVertexNormals();
    const sheet = this.geometry(geometry, this.materials.hangarCladding);
    sheet.position.set(x, y, z); sheet.rotation.y = yaw;
  }

  private shell(): void {
    const { left: l, right: r, front: f, base: b } = this;
    const width = r - l, rear = f + DEPTH;
    const floor = this.geometry(new THREE.PlaneGeometry(width, DEPTH), this.materials.concrete);
    floor.position.set((l + r) / 2, b + 0.035, f + DEPTH / 2); floor.rotation.x = -Math.PI / 2;
    const uv = floor.geometry.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * width / 5, uv.getY(i) * DEPTH / 5);
    // Continuous plinths and separate panels leave actual window and door openings.
    for (const x of [l, r]) {
      this.box(x, b + 0.2, f + DEPTH / 2, 0.24, 0.4, DEPTH, this.materials.wall);
      this.cladding(x, b + 1.7, f + DEPTH / 2, DEPTH, 3, 0.16, Math.PI / 2);
      this.cladding(x, 6.78, f + DEPTH / 2, DEPTH, 0.44, 0.16, Math.PI / 2);
      for (let z = f; z < rear; z += 1.1) {
        this.box(x, 6.05, z + 0.55, 0.14, 0.95, 1.07, this.materials.glazing);
        this.box(x, 6.05, z, 0.22, 1.05, 0.045, TRIM);
      }
      this.box(x, 5.55, f + DEPTH / 2, 0.22, 0.1, DEPTH, TRIM);
      this.box(x, 6.55, f + DEPTH / 2, 0.22, 0.08, DEPTH, TRIM);
      // Curved gable infill closes the space beneath the barrel roof.
      const profile = new THREE.Shape();
      profile.moveTo(0, 0); profile.lineTo(DEPTH, 0);
      for (let i = 31; i >= 0; i--) {
        const t = i / 32;
        profile.lineTo(t * DEPTH, this.roofY(t) - EAVE);
      }
      profile.closePath();
      const gable = new THREE.ExtrudeGeometry(profile, { depth: 0.18, bevelEnabled: false, steps: 1 });
      gable.rotateY(-Math.PI / 2); gable.translate(x + 0.09, EAVE, f);
      this.geometry(gable, this.materials.hangarCladding);
      // Match the corrugated wall finish all the way up to the original curved edge.
      const gablePositions: number[] = [], gableUvs: number[] = [], gableIndices: number[] = [];
      const columns = Math.ceil(DEPTH / RIB_STEP);
      for (const normal of [-1, 1]) {
        const offset = gablePositions.length / 3;
        for (let i = 0; i <= columns; i++) {
          const t = i / columns, z = f + t * DEPTH;
          const rib = 0.006 + (1 - Math.cos(z * Math.PI * 2 / RIB_PITCH)) * 0.018;
          // Interpolate the existing 32-segment gable instead of changing its outline.
          const step = Math.min(31, Math.floor(t * 32)), fraction = t * 32 - step;
          const top = THREE.MathUtils.lerp(this.roofY(step / 32), this.roofY((step + 1) / 32), fraction);
          for (const y of [EAVE, top]) {
            gablePositions.push(x + normal * (0.09 + rib), y, z);
            gableUvs.push(z / 1.6, y / 3.2);
          }
        }
        for (let i = 0; i < columns; i++) {
          const n = offset + i * 2;
          if (normal > 0) gableIndices.push(n, n + 1, n + 2, n + 1, n + 3, n + 2);
          else gableIndices.push(n, n + 2, n + 1, n + 1, n + 2, n + 3);
        }
      }
      const gableSheet = new THREE.BufferGeometry();
      gableSheet.setAttribute('position', new THREE.Float32BufferAttribute(gablePositions, 3));
      gableSheet.setAttribute('uv', new THREE.Float32BufferAttribute(gableUvs, 2));
      gableSheet.setIndex(gableIndices); gableSheet.computeVertexNormals();
      this.geometry(gableSheet, this.materials.hangarCladding);
      for (const z of [f + 0.2, rear - 0.2]) {
        this.box(x, (b + EAVE) / 2, z, 0.3, EAVE - b, 0.25, STEEL);
        this.box(x, b + 0.06, z, 0.52, 0.12, 0.48, DARK);
      }
    }
    for (let x = l; x < r; x += 1.6) {
      const w = Math.min(1.6, r - x), center = x + w / 2;
      this.cladding(center, b + 1.6, rear, w, 3.2, 0.18);
      this.box(x, b + 1.6, rear + 0.11, 0.035, 3.2, 0.045, STEEL);
      this.cladding(center, 6.77, rear, w, 0.46, 0.18);
      this.window(center, 6.05, rear, w - 0.1, 0.95);
      this.box(x, 6.05, rear, 0.12, 1.07, 0.2, TRIM);
    }
    this.box((l + r) / 2, b + 0.18, rear + 0.03, width, 0.36, 0.25, this.materials.wall);
    for (let x = l; x <= r; x += 4) {
      this.box(x, (b + EAVE) / 2, rear - 0.16, 0.16, EAVE - b, 0.22, STEEL);
    }
  }

  private window(x: number, y: number, z: number, width: number, height: number): void {
    this.box(x, y, z, width, height, 0.1, this.materials.glazing);
    for (const sign of [-1, 1]) {
      this.box(x + sign * width / 2, y, z, 0.055, height + 0.1, 0.18, TRIM);
      this.box(x, y + sign * height / 2, z, width, 0.055, 0.18, TRIM);
    }
    this.box(x, y, z, 0.045, height, 0.16, STEEL);
  }

  private roof(): void {
    const { left: l, right: r, front: f, base: b } = this;
    const count = Math.ceil((r - l) / 4), step = (r - l) / count;
    const patch = (x0: number, x1: number, t0: number, t1: number, glass = false) => {
      const positions: number[] = [], uvs: number[] = [], indices: number[] = [];
      const across = Math.ceil((x1 - x0) / (glass ? 0.08 : RIB_STEP));
      const along = glass ? 24 : Math.max(2, Math.ceil((t1 - t0) * ROOF_SEGMENTS));
      for (let j = 0; j <= along; j++) for (let i = 0; i <= across; i++) {
        const x = THREE.MathUtils.lerp(x0, x1, i / across), t = THREE.MathUtils.lerp(t0, t1, j / along);
        const corrugation = glass ? 0.035 : Math.cos((x - l) * Math.PI * 2 / RIB_PITCH) * 0.022;
        positions.push(x, this.roofY(t) + corrugation, f + t * DEPTH);
        uvs.push((x - l) / (glass ? 2 : 1.6), t * DEPTH / (glass ? 2 : 3.2));
        if (i < across && j < along) {
          const n = j * (across + 1) + i;
          indices.push(n, n + across + 1, n + 1, n + 1, n + across + 1, n + across + 2);
        }
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geometry.setIndex(indices); geometry.computeVertexNormals();
      this.geometry(geometry, glass ? this.materials.glazing : this.materials.hangarRoof);
    };
    for (let i = 0; i < count; i++) {
      const x0 = l - 0.28 + i * (r - l + 0.56) / count;
      const x1 = l - 0.28 + (i + 1) * (r - l + 0.56) / count;
      if (i % 3 === 1) {
        patch(x0, x1, 0, 0.36); patch(x0, x1, 0.36, 0.62, true); patch(x0, x1, 0.62, 1);
        for (const t of [0.36, 0.49, 0.62]) this.box((x0 + x1) / 2, this.roofY(t) + 0.075,
          f + t * DEPTH, x1 - x0, 0.065, 0.06, TRIM);
      } else patch(x0, x1, 0, 1);
      // Narrow lapped courses follow the formed sheet, stopping at skylight openings.
      for (const t of [0.22, 0.5, 0.78]) {
        if (i % 3 === 1 && t === 0.5) continue;
        const positions: number[] = [], uvs: number[] = [], indices: number[] = [];
        const across = Math.ceil((x1 - x0) / RIB_STEP);
        for (let j = 0; j <= across; j++) {
          const x = THREE.MathUtils.lerp(x0, x1, j / across);
          const rib = Math.cos((x - l) * Math.PI * 2 / RIB_PITCH) * 0.022;
          for (const offset of [-0.003, 0.003]) {
            // Sit on the existing faceted roof, including the partial skylight patches.
            const start = i % 3 === 1 && t > 0.62 ? 0.62 : 0;
            const end = i % 3 === 1 && t < 0.36 ? 0.36 : 1;
            const segments = Math.ceil((end - start) * ROOF_SEGMENTS);
            const sample = (t + offset - start) / (end - start) * segments;
            const lower = Math.floor(sample), fraction = sample - lower;
            const y = THREE.MathUtils.lerp(this.roofY(start + lower / segments * (end - start)),
              this.roofY(start + (lower + 1) / segments * (end - start)), fraction);
            positions.push(x, y + rib + 0.008, f + (t + offset) * DEPTH);
            uvs.push((x - l) / 1.6, (t + offset) * DEPTH / 3.2);
          }
          if (j < across) { const n = j * 2; indices.push(n, n + 1, n + 2, n + 1, n + 3, n + 2); }
        }
        const lap = new THREE.BufferGeometry();
        lap.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        lap.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
        lap.setIndex(indices); lap.computeVertexNormals();
        this.geometry(lap, this.assets.material(0x7b888d, 0.65, 0.52));
      }
    }
    for (let i = 0; i <= count; i++) {
      const x = l + step * i;
      // Portal frames include real columns, base plates, tie beams and curved rafters.
      for (const z of [f + 0.28, f + DEPTH - 0.28]) {
        this.box(x, (b + EAVE) / 2, z, 0.12, EAVE - b, 0.24, STEEL);
        this.box(x, b + 0.08, z, 0.4, 0.16, 0.42, DARK);
        for (const dx of [-0.14, 0.14]) this.cylinder(x + dx, b + 0.18, z, 0.055, 0.055, TRIM);
      }
      this.beam([x, EAVE - 0.23, f + 0.28], [x, EAVE - 0.23, f + DEPTH - 0.28], 0.095);
      for (let j = 0; j < 24; j++) {
        const t = j / 24, nt = (j + 1) / 24;
        this.beam([x, this.roofY(t) + 0.045, f + t * DEPTH],
          [x, this.roofY(nt) + 0.045, f + nt * DEPTH], 0.075, TRIM);
        this.beam([x, this.roofY(t) - 0.18, f + t * DEPTH],
          [x, this.roofY(nt) - 0.18, f + nt * DEPTH], 0.09);
        if (j % 4 === 0) this.beam([x, EAVE - 0.23, f + t * DEPTH],
          [x, this.roofY(t) - 0.2, f + t * DEPTH], 0.045);
      }
    }
    for (const z of [f - 0.04, f + DEPTH + 0.04]) {
      this.box((l + r) / 2, EAVE - 0.04, z, r - l + 0.65, 0.16, 0.18, TRIM);
      this.box((l + r) / 2, EAVE - 0.17, z, r - l + 0.65, 0.14, 0.22, DARK);
    }
    // Raised extractors have roof curbs, louvers, fan housings and rain caps.
    for (let x = l + 2; x < r - 1; x += 8) {
      const z = f + DEPTH * 0.72, y = this.roofY(0.72);
      this.box(x, y + 0.12, z, 1.4, 0.28, 1.05, DARK);
      this.box(x, y + 0.48, z, 1.22, 0.6, 0.92, STEEL);
      for (let j = 0; j < 5; j++) this.box(x, y + 0.28 + j * 0.1, z - 0.48, 1.05, 0.035, 0.06, DARK);
      this.box(x, y + 0.82, z, 1.48, 0.09, 1.1, TRIM);
      this.cylinder(x, y + 0.89, z, 0.53, 0.09, DARK);
    }
  }

  private frontage(): void {
    const { left: l, right: r, front: f, base: b } = this;
    const bayCenters = [l + 2.5, l + 6.5, l + 10.5];
    // Build around openings instead of covering them with a wall or a false backplate.
    const openings = [...bayCenters.map(x => [x - 1.55, x + 1.55]), [22.15, 23.25], [24.75, 29.25]];
    let cursor = l;
    for (const [start, end] of openings) {
      if (start > cursor) this.cladding((cursor + start) / 2, b + 1.75, f, start - cursor, 3.5, 0.2);
      cursor = end;
    }
    this.cladding((cursor + r) / 2, b + 1.75, f, r - cursor, 3.5, 0.2);
    this.box((l + r) / 2, 5.98, f, r - l, 0.28, 0.24, STEEL);
    this.cladding((l + r) / 2, 6.83, f, r - l, 0.34, 0.2);
    for (let x = l + 0.8; x < r - 0.5; x += 1.6) {
      this.window(x, 6.39, f, 1.45, 0.5);
      this.box(x - 0.8, 6.39, f, 0.16, 0.6, 0.2, TRIM);
    }
    for (const x of bayCenters) {
      this.rollerDoor(x, 3.1, 3.5, true);
      this.lamp(x, b + 3.25, f - 0.3);
      this.marking(x, f + 1.8, 3.0, 3.4);
    }
    this.rollerDoor(27, 4.5, 3.5, false);
    this.lamp(27, b + 3.26, f - 0.3);
    this.personnelDoor(22.7, f, false);
    this.personnelDoor(this.right - 2, f + DEPTH, true);
    // The original Pier 9 identity stays in its existing central facade position.
    this.box(7.6, 4.9, f - 0.18, 4.9, 3.05, 0.12, DARK);
    const sign = this.geometry(new THREE.PlaneGeometry(4.7, 2.94), this.materials.sign);
    sign.position.set(7.6, 4.9, f - 0.25); sign.rotation.y = Math.PI;
    this.lamp(7.6, 6.55, f - 0.32);
    // Riveted panel seams, corner flashings and scuffed concrete kick plates.
    for (let x = l; x <= r; x += 1.6) {
      if (openings.some(([start, end]) => x > start - 0.08 && x < end + 0.08)) continue;
      this.box(x, b + 1.7, f - 0.12, 0.045, 3.35, 0.055, STEEL);
      for (const h of [0.18, 1.7, 3.3]) this.box(x, b + h, f - 0.16, 0.07, 0.055, 0.025, TRIM);
    }
    for (const [start, end] of [[l, l + 0.95], [l + 12.05, 22.15], [29.25, r]]) {
      this.box((start + end) / 2, b + 0.15, f - 0.04, end - start, 0.3, 0.25, this.materials.wall);
    }
  }

  private rollerDoor(x: number, width: number, height: number, open: boolean): void {
    const { front: f, base: b } = this;
    for (const side of [-1, 1]) {
      this.box(x + side * (width / 2 + 0.07), b + height / 2, f - 0.04, 0.14, height, 0.3, TRIM);
      this.box(x + side * (width / 2 + 0.15), b + height / 2, f + 0.18, 0.09, height, 0.13, DARK);
    }
    this.box(x, b + height - 0.14, f + 0.03, width + 0.3, 0.3, 0.48, DARK);
    const roll = this.cylinder(x, b + height - 0.13, f + 0.05, 0.32, width, STEEL);
    roll.rotation.z = Math.PI / 2;
    if (!open) {
      this.box(x, b + height / 2, f + 0.035, width, height, 0.1, STEEL);
      for (let h = 0.15; h < height; h += 0.12) this.box(x, b + h, f - 0.025, width - 0.08, 0.032, 0.055, TRIM);
      this.box(x, b + 0.09, f - 0.08, width, 0.12, 0.08, DARK);
      for (const dx of [-0.5, 0.5]) this.box(x + dx, b + 0.8, f - 0.09, 0.28, 0.055, 0.065, DARK);
    }
    this.box(x + width / 2 + 0.24, b + 1.15, f - 0.18, 0.14, 0.22, 0.12, DARK);
    this.box(x + width / 2 + 0.24, b + 1.2, f - 0.25, 0.055, 0.055, 0.025, 0x5eaa74);
    const paintedHeight = height - 0.24;
    for (const side of [-1, 1]) {
      this.cautionBand(x + side * (width / 2 + 0.15), b + 0.02 + paintedHeight / 2,
        f - 0.22, 0.26, paintedHeight, 0, Math.PI, side);
      // The paint returns into the opening, covering the exposed face of each jamb.
      this.cautionBand(x + side * (width / 2 + 0.016), b + 0.02 + paintedHeight / 2,
        f - 0.04, 0.3, paintedHeight, 0, -side * Math.PI / 2, side);
    }
    this.cautionBand(x, b + height - 0.1, f - 0.23, width + 0.56, 0.24);
    this.cautionBand(x, b + 0.05, f - 0.23, width, 0.44, -Math.PI / 2, 0);
  }

  /** Clip diagonal paint to each band so no stripe protrudes at an edge or corner. */
  private cautionBand(x: number, y: number, z: number, width: number, height: number,
    pitchRotation = 0, yaw = Math.PI, direction = 1): void {
    const backing = this.box(x, y, z, width, height, 0.025, DARK);
    backing.rotation.set(pitchRotation, yaw, 0);
    const positions: number[] = [], uv: number[] = [], indices: number[] = [];
    const pitch = 0.36;
    const clip = (polygon: THREE.Vector2[], boundary: number, above: boolean): THREE.Vector2[] => {
      const result: THREE.Vector2[] = [];
      for (let i = 0; i < polygon.length; i++) {
        const previous = polygon[(i + polygon.length - 1) % polygon.length], current = polygon[i];
        const a = previous.x + direction * previous.y - boundary;
        const b = current.x + direction * current.y - boundary;
        const aInside = above ? a >= 0 : a <= 0, bInside = above ? b >= 0 : b <= 0;
        if (aInside !== bInside) result.push(previous.clone().lerp(current, a / (a - b)));
        if (bInside) result.push(current);
      }
      return result;
    };
    const min = Math.min(0, direction * height), max = width + Math.max(0, direction * height);
    for (let start = Math.floor(min / pitch) * pitch; start < max; start += pitch) {
      const rectangle = [new THREE.Vector2(), new THREE.Vector2(width, 0),
        new THREE.Vector2(width, height), new THREE.Vector2(0, height)];
      const polygon = clip(clip(rectangle, start, true), start + pitch / 2, false);
      if (polygon.length < 3) continue;
      const offset = positions.length / 3;
      for (const point of polygon) {
        positions.push(point.x - width / 2, point.y - height / 2, 0.018);
        uv.push(point.x / width, point.y / height);
      }
      for (let i = 1; i < polygon.length - 1; i++) indices.push(offset, offset + i, offset + i + 1);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geometry.setIndex(indices); geometry.computeVertexNormals();
    const paint = this.geometry(geometry, this.assets.material(YELLOW, 0.5));
    paint.position.set(x, y, z); paint.rotation.copy(backing.rotation);
    paint.castShadow = false;
  }

  private personnelDoor(x: number, z: number, rear: boolean): void {
    const b = this.base, normal = rear ? 1 : -1;
    this.box(x, b + 1.1, z + normal * 0.12, 1.1, 2.2, 0.15, DARK);
    this.box(x, b + 1.08, z + normal * 0.22, 0.93, 2.1, 0.065, 0x536e74);
    this.box(x, b + 1.55, z + normal * 0.26, 0.52, 0.55, 0.025, this.materials.glazing);
    this.box(x + 0.3, b + 0.98, z + normal * 0.29, 0.15, 0.035, 0.065, TRIM);
    if (rear) this.placard(8, x, b + 2.48, z + normal * 0.18, 1.2, 0.48, 0);
    for (const dx of [-0.78, 0.78]) {
      this.cylinder(x + dx, b + 0.43, z + normal * 0.55, 0.12, 0.86, YELLOW);
      this.cylinder(x + dx, b + 0.61, z + normal * 0.55, 0.125, 0.18, DARK);
    }
  }

  private lamp(x: number, y: number, z: number): void {
    this.box(x, y + 0.08, z, 0.48, 0.16, 0.28, DARK);
    this.box(x, y - 0.02, z - 0.04, 0.36, 0.04, 0.21, this.materials.lamp);
    const spill = this.geometry(new THREE.PlaneGeometry(3.2, 4.5), this.materials.glow, this.lights);
    spill.position.set(x, this.base + 0.045, z - 0.4); spill.rotation.x = -Math.PI / 2;
  }

  private marking(x: number, z: number, width: number, depth: number): void {
    for (const side of [-1, 1]) {
      this.box(x + side * width / 2, this.base + 0.046, z, 0.045, 0.012, depth, YELLOW);
      this.box(x, this.base + 0.046, z + side * depth / 2, width, 0.012, 0.045, YELLOW);
    }
  }

  private workshops(): void {
    const { left: l, front: f, base: b } = this;
    for (let i = 0; i < 3; i++) {
      const x = l + 2.5 + i * 4;
      this.shelf(x, f + DEPTH - 0.65, 2.8);
      this.bench(x - 0.25, f + 2.5, [0x376c79, 0xb97635, 0x70805b][i]);
      this.cabinet(x + 1.05, f + 1.1, i === 1 ? 0xb14c35 : 0x3d7082);
      this.box(x - 1.15, b + 0.3, f + 1.3, 0.6, 0.6, 0.7, 0x9e845c, 0);
      this.box(x - 1.15, b + 0.62, f + 1.3, 0.66, 0.06, 0.76, 0xc3a776, 0);
      // Pegboard, hanging tools and individual task fixtures are visible through each bay.
      this.box(x, b + 1.75, f + 3, 2.2, 1.3, 0.1, 0x5b6764);
      for (let j = 0; j < 9; j++) {
        this.box(x - 0.9 + j * 0.22, b + 1.78, f + 2.93, 0.035, 0.45 - j % 3 * 0.08, 0.04, TRIM);
        this.box(x - 0.9 + j * 0.22, b + 2.01, f + 2.93, 0.11, 0.06, 0.05, DARK);
      }
      this.box(x, b + 2.5, f + 2.86, 2.2, 0.1, 0.22, DARK);
      this.box(x, b + 2.44, f + 2.85, 1.9, 0.025, 0.14, this.materials.lamp);
      const light = new THREE.PointLight(0xffc477, 22, 8, 2);
      light.position.set(x, b + 2.75, f + 1.3); this.lights.add(light);
    }
    // The common hall has an engine on a stand, drill press, weld station and stocked racks.
    for (let x = l + 15; x < this.right - 4; x += 4.2) this.shelf(x, f + DEPTH - 0.7, 3.2);
    const x = l + 16;
    this.marking(x, f + 3.4, 3.5, 3.3);
    for (const dx of [-0.8, 0.8]) {
      this.box(x + dx, b + 0.22, f + 3.4, 0.2, 0.44, 1.6, YELLOW);
      this.box(x + dx, b + 0.04, f + 3.4, 0.55, 0.08, 1.8, DARK);
    }
    this.box(x, b + 0.73, f + 3.4, 2.1, 0.7, 1.1, 0x396765);
    for (let j = 0; j < 6; j++) {
      const cx = x - 0.83 + j * 0.33;
      this.box(cx, b + 1.14, f + 3.4, 0.25, 0.22, 0.85, STEEL);
      this.cylinder(cx, b + 1.29, f + 3.4, 0.12, 0.1, DARK);
    }
    const flywheel = this.cylinder(x + 1.17, b + 0.75, f + 3.4, 0.85, 0.13, TRIM);
    flywheel.rotation.z = Math.PI / 2;
    this.pipe([[x - 0.9, b + 0.9, f + 2.85], [x, b + 0.95, f + 2.8], [x + 0.9, b + 1.2, f + 2.85]], 0.09);
    this.bench(x + 6, f + 2.1, 0x477078);
    this.cabinet(x + 8, f + 3.1, 0xb24a32);
    this.box(x + 3.1, b + 0.09, f + 2, 0.75, 0.18, 0.8, DARK);
    this.cylinder(x + 3.1, b + 0.95, f + 2.15, 0.15, 1.7, TRIM);
    this.box(x + 3.1, b + 1.75, f + 2, 0.5, 0.35, 0.65, 0x447881);
    this.box(x + 3.1, b + 0.85, f + 1.92, 0.65, 0.08, 0.5, STEEL);
    for (const [dx, color] of [[4.7, 0x386a80], [5.15, 0x8b5039]]) {
      this.cylinder(x + dx, b + 0.65, f + 4.5, 0.3, 1.2, color);
      this.cylinder(x + dx, b + 1.3, f + 4.5, 0.14, 0.12, TRIM);
    }
    this.pipe([[x + 4.7, b + 1.4, f + 4.5], [x + 4.4, b + 0.2, f + 4.2],
      [x + 5.2, b + 0.08, f + 3.7], [x + 5.8, b + 0.1, f + 4.1]], 0.025, DARK);
    this.placard(6, x + 1, b + 3.15, f + DEPTH - 0.18, 2.6, 0.7);
  }

  private bench(x: number, z: number, color: number): void {
    const b = this.base;
    this.box(x, b + 0.84, z, 2.25, 0.14, 0.8, 0xae946e, 0);
    for (const side of [-1, 1]) this.box(x + side * 0.9, b + 0.4, z, 0.2, 0.8, 0.65, color);
    this.box(x, b + 0.22, z, 1.9, 0.08, 0.65, DARK);
    this.box(x + 0.72, b + 1.02, z - 0.2, 0.3, 0.22, 0.3, STEEL);
    this.beam([x + 0.72, b + 0.99, z - 0.42], [x + 0.72, b + 0.99, z - 0.03], 0.045, TRIM);
  }

  private cabinet(x: number, z: number, color: number): void {
    const b = this.base;
    this.box(x, b + 0.55, z, 0.75, 1.1, 0.55, color);
    this.box(x, b + 1.13, z, 0.82, 0.08, 0.62, TRIM);
    for (let i = 0; i < 5; i++) {
      this.box(x, b + 0.14 + i * 0.19, z - 0.28, 0.68, 0.02, 0.025, DARK);
      this.box(x, b + 0.21 + i * 0.19, z - 0.3, 0.28, 0.03, 0.045, TRIM);
    }
    for (const dx of [-0.27, 0.27]) for (const dz of [-0.2, 0.2]) this.cylinder(x + dx, b + 0.04, z + dz, 0.11, 0.08, DARK);
  }

  private shelf(x: number, z: number, width: number): void {
    const b = this.base;
    for (const dx of [-width / 2, width / 2]) for (const dz of [-0.34, 0.34]) this.box(x + dx, b + 1.5, z + dz, 0.07, 3, 0.07, YELLOW);
    for (let level = 0; level < 4; level++) {
      const y = b + 0.15 + level * 0.75;
      this.box(x, y, z, width + 0.08, 0.075, 0.8, STEEL);
      for (let j = 0; j < 4; j++) {
        const cx = x - width / 2 + 0.4 + j * (width - 0.8) / 3;
        this.box(cx, y + 0.28, z, 0.5, 0.48, 0.6, [0x9c8763, 0x65756c, 0xb28b46][(j + level) % 3], 0);
        this.box(cx, y + 0.31, z - 0.31, 0.19, 0.12, 0.015, 0xc6bd9d, 0);
      }
    }
    this.beam([x - width / 2, b + 0.2, z + 0.36], [x + width / 2, b + 2.9, z + 0.36], 0.035);
  }

  private gantry(): void {
    const { left: l, right: r, front: f, base: b } = this;
    const y = EAVE - 0.7, x = l + 17;
    for (const z of [f + 1.0, f + DEPTH - 1]) {
      for (const h of [-0.17, 0.17]) this.box((l + r) / 2, y + h, z, r - l - 0.5, 0.07, 0.35, STEEL);
      this.box((l + r) / 2, y, z, r - l - 0.5, 0.3, 0.065, STEEL);
      this.box(x, y + 0.29, z, 1.2, 0.25, 0.58, YELLOW);
    }
    this.box(x, y + 0.36, f + DEPTH / 2, 0.38, 0.6, DEPTH - 1.4, YELLOW);
    for (const h of [0.03, 0.68]) this.box(x, y + h, f + DEPTH / 2, 0.65, 0.08, DEPTH - 1.3, YELLOW);
    const z = f + 3.4;
    this.box(x, y - 0.1, z, 0.85, 0.4, 0.85, DARK);
    const drum = this.cylinder(x, y - 0.22, z, 0.38, 0.7, STEEL); drum.rotation.z = Math.PI / 2;
    for (const dx of [-0.15, 0.15]) this.beam([x + dx, y - 0.35, z], [x + dx, b + 2.15, z], 0.018, DARK);
    this.box(x, b + 2.1, z, 0.48, 0.4, 0.27, YELLOW);
    for (const dx of [-0.14, 0.14]) {
      const stripe = this.box(x + dx, b + 2.1, z - 0.145, 0.09, 0.4, 0.025, DARK);
      stripe.rotation.z = -0.4;
    }
    const hook = this.geometry(new THREE.TorusGeometry(0.16, 0.045, 6, 14, Math.PI * 1.6), this.assets.material(STEEL, 0.8));
    hook.position.set(x, b + 1.78, z); hook.rotation.z = -0.4;
    this.placard(9, x, y + 0.36, f + 0.65, 1.35, 0.55);
  }

  private utilities(): void {
    const { left: l, right: r, front: f, base: b } = this;
    // Rainwater goods follow the eaves and return to the ground through swept elbows.
    for (const z of [f - 0.18, f + DEPTH + 0.18]) {
      this.box((l + r) / 2, EAVE - 0.14, z, r - l + 0.5, 0.16, 0.25, TRIM);
      for (const x of [l + 0.4, l + 12.5, r - 0.4]) {
        this.pipe([[x, EAVE - 0.1, z], [x, EAVE - 0.35, z + (z > f ? 0.15 : -0.15)],
          [x, b + 0.5, z + (z > f ? 0.15 : -0.15)], [x + 0.18, b + 0.18, z]], 0.07);
        for (const h of [0.9, 2.6, 4]) this.box(x, b + h, z, 0.24, 0.07, 0.2, STEEL);
      }
    }
    for (const h of [1.0, 1.25]) this.pipe([[10.4, b + h, f - 0.2], [20.8, b + h, f - 0.2],
      [21.2, b + h + 0.4, f - 0.2], [21.2, b + 3.1, f - 0.2]], 0.045, h === 1 ? 0x477d8a : TRIM);
    for (let x = 11; x < 21; x += 1.2) this.box(x, b + 1.12, f - 0.12, 0.07, 0.65, 0.16, DARK);
    this.box(18.7, b + 1.3, f - 0.24, 1.25, 1.8, 0.35, 0x617777);
    this.placard(5, 18.7, b + 1.57, f - 0.43, 0.86, 0.5);
    for (const x of [18.3, 19.1]) this.box(x, b + 1.1, f - 0.44, 0.04, 0.25, 0.04, TRIM);
    this.box(20.5, b + 1.25, f - 0.24, 0.58, 1.65, 0.32, 0x973d2e);
    this.placard(10, 20.5, b + 2.35, f - 0.18, 0.85, 0.47);
    this.cylinder(20.5, b + 1.12, f - 0.45, 0.18, 0.65, 0xc3422c);
    this.pipe([[20.5, b + 1.49, f - 0.45], [20.7, b + 1.48, f - 0.47], [20.7, b + 0.9, f - 0.47]], 0.025, DARK);
    // Rear compressor, service markings and impact rails finish the utility apron.
    const rear = f + DEPTH + 1.2;
    this.marking(l + 4, rear, 3.8, 2.2);
    this.box(l + 4, b + 0.15, rear, 3.2, 0.25, 1.8, this.materials.wall);
    this.box(l + 4, b + 0.85, rear, 2.5, 1.2, 1.3, 0x657c78);
    for (let j = 0; j < 12; j++) this.box(l + 2.94 + j * 0.19, b + 0.85, rear + 0.67, 0.065, 0.9, 0.06, DARK);
    this.box(l + 4, b + 1.52, rear, 2.7, 0.12, 1.45, TRIM);
    for (const dx of [-1.8, 1.8]) this.cylinder(l + 4 + dx, b + 0.45, rear + 1, 0.12, 0.9, YELLOW);
    this.beam([l + 2.2, b + 0.8, rear + 1], [l + 5.8, b + 0.8, rear + 1], 0.09, YELLOW);
    this.pipe([[l + 5.3, b + 0.65, rear], [l + 6, b + 0.65, rear],
      [l + 6, b + 2.8, rear], [l + 6, b + 2.8, f + DEPTH]], 0.08);
    for (let x = l + 9; x < r - 5; x += 4) {
      this.box(x, b + 2.3, f + DEPTH + 0.16, 0.4, 0.15, 0.24, DARK);
      this.box(x, b + 2.23, f + DEPTH + 0.2, 0.28, 0.04, 0.2, this.materials.lamp);
    }
  }
}
