import * as THREE from 'three';
import { DECK_HEIGHT, ThreeAssets } from '@/systems/ThreeAssets';
import { RAIL_HEIGHT } from '@/systems/RailingDimensions';

export const STAIR_OPENING_HALF = 0.47;
export const STAIR_OPENING_HALF_WIDTH = 0.285;
// Compact ship companionway, in the same world units as the decks and passengers.
export const SHIP_STAIR = { steps: 14, run: 0.86, width: 0.44, treadThickness: 0.014,
  railX: 0.25, railDiameter: 0.018 } as const;

/** Reusable steel companionway. All instances share five batched material/geometry pairs. */
export class ShipStairs {
  private flight?: THREE.Group;
  private opening?: THREE.Group;

  constructor(private readonly assets: ThreeAssets) {}

  buildFlight(parent: THREE.Group): THREE.Group {
    this.flight ??= this.createFlight();
    const flight = this.flight.clone();
    parent.add(flight);
    return flight;
  }

  buildOpening(parent: THREE.Group): void {
    this.opening ??= this.createOpening();
    parent.add(this.opening.clone());
  }

  private rod(parent: THREE.Group, from: THREE.Vector3, to: THREE.Vector3, diameter: number,
    color = 0xdce3e2): void {
    const delta = to.clone().sub(from);
    const mesh = this.assets.cylinder(parent, 0, 0, 0, diameter, delta.length(), color, 0.65);
    mesh.position.copy(from).add(to).multiplyScalar(0.5);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize());
  }

  /** Cache the finished buffers, so previews, fleet ships and deck rebuilds cannot dispose each other. */
  private finish(group: THREE.Group): THREE.Group {
    this.assets.batch(group);
    group.children.forEach((object, index) => {
      const mesh = object as THREE.Mesh;
      const geometry = mesh.geometry;
      mesh.geometry = this.assets.geometry(`${group.name}/${index}`, () => geometry);
      if (mesh.geometry !== geometry) geometry.dispose();
      mesh.userData.ownedGeometry = false;
    });
    return group;
  }

  private createFlight(): THREE.Group {
    const group = new THREE.Group();
    group.name = 'ship-stair-flight';
    const { steps, run, width, treadThickness, railX, railDiameter } = SHIP_STAIR;
    const rise = DECK_HEIGHT / steps, going = run / steps, start = -run / 2;
    for (let i = 0; i < steps; i++) {
      const y = (i + 1) * rise, z = start + (i + 0.5) * going;
      // Folded steel pans have thin edges and open risers, rather than chunky floating blocks.
      this.assets.box(group, 0, y - treadThickness / 2, z, width, treadThickness, going, 0xcbd4d5, 0.45);
      this.assets.box(group, 0, y - 0.014, z - going / 2 + 0.006, width, 0.028, 0.012, 0xcbd4d5, 0.45);
      this.assets.box(group, 0, y + 0.0015, z + 0.004, width - 0.035, 0.003, going * 0.64, 0x354549);
      // A narrow safety nosing and three raised grip ribs stay legible at close zoom.
      this.assets.box(group, 0, y + 0.002, z - going / 2 + 0.008,
        width - 0.012, 0.004, 0.009, 0xd8b95a, 0.15);
      for (const dz of [-0.011, 0, 0.011]) this.assets.box(group, 0, y + 0.0035, z + 0.004 + dz,
        width - 0.06, 0.002, 0.0025, 0x657375, 0.3);
    }
    const bottomZ = start + going / 2, topZ = run / 2 - going / 2;
    for (const side of [-1, 1]) {
      // Continuous side plates carry every tread down to bolted deck shoes.
      const from = new THREE.Vector3(side * (width / 2 + 0.009), rise - 0.027, bottomZ);
      const to = new THREE.Vector3(from.x, DECK_HEIGHT - 0.027, topZ);
      const delta = to.clone().sub(from);
      const stringer = this.assets.box(group, 0, 0, 0, 0.018, delta.length() + going, 0.056, 0xcbd4d5, 0.45);
      stringer.position.copy(from).add(to).multiplyScalar(0.5);
      stringer.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize());
      const x = side * railX;
      for (const i of [0, 4, 8, steps - 1]) {
        const y = (i + 1) * rise, z = start + (i + 0.5) * going;
        this.rod(group, new THREE.Vector3(x, y - 0.025, z), new THREE.Vector3(x, y + RAIL_HEIGHT, z), 0.014);
        this.assets.box(group, x, y - 0.012, z, 0.04, 0.012, 0.032, 0xcbd4d5, 0.45);
      }
      for (const height of [RAIL_HEIGHT, RAIL_HEIGHT / 2]) this.rod(group,
        new THREE.Vector3(x, rise + height, bottomZ), new THREE.Vector3(x, DECK_HEIGHT + height, topZ),
        height === RAIL_HEIGHT ? railDiameter : 0.012);
      // Level handrail returns leave the top and bottom walking routes open.
      this.rod(group, new THREE.Vector3(x, rise + RAIL_HEIGHT, bottomZ),
        new THREE.Vector3(x, rise + RAIL_HEIGHT, -STAIR_OPENING_HALF + 0.016), railDiameter);
      this.rod(group, new THREE.Vector3(x, DECK_HEIGHT + RAIL_HEIGHT, topZ),
        new THREE.Vector3(x, DECK_HEIGHT + RAIL_HEIGHT, STAIR_OPENING_HALF - 0.016), railDiameter);
      for (const [y, z] of [[0.006, bottomZ], [DECK_HEIGHT - 0.025, topZ]]) {
        this.assets.box(group, x, y, z, 0.064, 0.012, 0.048, 0xcbd4d5, 0.45);
        for (const dx of [-0.021, 0.021]) this.assets.cylinder(group, x + dx, y + 0.008, z,
          0.009, 0.006, 0xdce3e2, 0.65);
      }
      this.rod(group, new THREE.Vector3(x, 0.012, bottomZ), new THREE.Vector3(x, rise, bottomZ), 0.018);
    }
    return this.finish(group);
  }

  private createOpening(): THREE.Group {
    const group = new THREE.Group();
    group.name = 'ship-stair-coaming';
    const half = STAIR_OPENING_HALF, edge = STAIR_OPENING_HALF_WIDTH - 0.022;
    // A low steel coaming seats in the existing cutout without covering the flight.
    for (const side of [-1, 1]) {
      this.assets.box(group, 0, 0.006, side * (half - 0.022), STAIR_OPENING_HALF_WIDTH * 2, 0.012, 0.044, 0xcbd4d5, 0.45);
      this.assets.box(group, side * edge, 0.006, 0, 0.044, 0.012, half * 2 - 0.088, 0xcbd4d5, 0.45);
      for (const z of [-0.42, 0, 0.42]) {
        this.assets.box(group, side * edge, 0.014, z, 0.042, 0.016, 0.042, 0xcbd4d5, 0.45);
        this.rod(group, new THREE.Vector3(side * edge, 0.016, z),
          new THREE.Vector3(side * edge, RAIL_HEIGHT, z), 0.016);
      }
      for (const height of [RAIL_HEIGHT, RAIL_HEIGHT / 2]) this.rod(group,
        new THREE.Vector3(side * edge, height, -0.42), new THREE.Vector3(side * edge, height, 0.42),
        height === RAIL_HEIGHT ? SHIP_STAIR.railDiameter : 0.012);
    }
    // Guard the low end of the shaft; the high end remains the landing entrance.
    for (const height of [RAIL_HEIGHT, RAIL_HEIGHT / 2]) this.rod(group,
      new THREE.Vector3(-edge, height, -0.42), new THREE.Vector3(edge, height, -0.42),
      height === RAIL_HEIGHT ? SHIP_STAIR.railDiameter : 0.012);
    return this.finish(group);
  }
}
