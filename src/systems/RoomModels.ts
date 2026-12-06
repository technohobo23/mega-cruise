import * as THREE from 'three';
import { PlacementRotation, RoomTypeId } from '@/sim/types';
import { DECK_CLEAR_HEIGHT, ThreeAssets } from '@/systems/ThreeAssets';
import { CabinModels } from '@/systems/CabinModels';
import { CabinType } from '@/systems/CabinMaterials';
import { WaterslideModels } from '@/systems/WaterslideModels';
import { PoolModels } from '@/systems/PoolModels';
import { ParkPoolConnection } from '@/systems/WaterslideLayout';
import { ChangingRoomModels } from '@/systems/ChangingRoomModels';
import { PropVariant } from '@/systems/FurnitureOrientation';
import { FlowRiderModels } from '@/systems/FlowRiderModels';

/** Small, fully modeled room furnishings. Every room upgrade has its own silhouette. */
export class RoomModels {
  private readonly furnitureScales = new Map<string, number>();
  private readonly cabins: CabinModels;
  private readonly waterslides: WaterslideModels;
  private readonly pools: PoolModels;
  constructor(private readonly a: ThreeAssets) {
    this.cabins = new CabinModels(a);
    this.waterslides = new WaterslideModels(a);
    this.pools = new PoolModels(a);
  }

  buildWaterslide(parent: THREE.Group, cells: readonly { x: number; y: number }[], rotation: PlacementRotation, connected = false): void {
    this.waterslides.buildZone(parent, cells, rotation, connected);
  }

  buildPool(parent: THREE.Group, cells: readonly { x: number; y: number }[], connections: readonly ParkPoolConnection[] = []): void {
    this.pools.buildZone(parent, cells, connections);
  }

  buildFlowRider(parent: THREE.Group, cells: readonly { x: number; y: number }[], rotation: PlacementRotation): void {
    new FlowRiderModels(this.a).buildZone(parent, cells, rotation);
  }

  buildCabinAnnex(type: CabinType, parent: THREE.Group, x: number, z: number, rotation: PlacementRotation, index: number): void {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = -rotation * Math.PI / 2;
    g.scale.setScalar(0.85);
    parent.add(g);
    this.cabins.annex(type, g, index);
  }

  build(
    type: RoomTypeId,
    parent: THREE.Group,
    x: number,
    z: number,
    rotation: PlacementRotation = 0,
    variant: PropVariant = 'default'
  ): void {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = -rotation * Math.PI / 2;
    parent.add(g);
    const a = this.a;
    const box = (px: number, py: number, pz: number, w: number, h: number, d: number, c: number, metal = 0) =>
      a.box(g, px, py, pz, w, h, d, c, metal);
    const cylinder = (px: number, py: number, pz: number, d: number, h: number, c: number, metal = 0) =>
      a.cylinder(g, px, py, pz, d, h, c, metal);
    const chair = (px: number, pz: number, color = 0x267b82, turn = 0) => {
      const seat = new THREE.Group();
      seat.position.set(px, 0, pz);
      seat.rotation.y = turn;
      a.box(seat, 0, 0.2, 0, 0.22, 0.07, 0.23, color);
      a.box(seat, 0, 0.34, 0.09, 0.22, 0.25, 0.05, color);
      for (const dx of [-0.075, 0.075]) for (const dz of [-0.075, 0.075])
        a.box(seat, dx, 0.09, dz, 0.025, 0.18, 0.025, 0xc9b49a, 0.35);
      g.add(seat);
    };
    const plant = (px: number, pz: number) => {
      cylinder(px, 0.09, pz, 0.16, 0.18, 0xe8dcc8);
      a.sphere(g, px, 0.27, pz, 0.23, 0x44875b);
      a.sphere(g, px + 0.06, 0.36, pz, 0.15, 0x67a46a);
    };
    const bed = (px: number, pz: number, w: number, cover: number, y = 0) => {
      box(px, y + 0.13, pz, w, 0.2, 0.76, 0x5b4434);
      box(px, y + 0.25, pz, w - 0.025, 0.1, 0.72, 0xf7efe0);
      box(px, y + 0.31, pz + 0.1, w - 0.018, 0.05, 0.49, cover);
      box(px, y + 0.32, pz - 0.23, w * 0.73, 0.07, 0.17, 0xfff9ef);
      box(px, y + 0.26, pz - 0.39, w, 0.45, 0.06, 0x735645);
    };
    /** Small round café table with 2–3 chairs — shared by snack + buffet. */
    const roundTable = () => {
      cylinder(0, 0.21, 0, 0.06, 0.4, 0x8a6a45, 0.35);
      cylinder(0, 0.42, 0, 0.42, 0.04, 0xf0e2c8);
      // Chair faces local −Z; yaw atan2(x,z) aims −Z at the table origin.
      const seatAt = (px: number, pz: number) => chair(px, pz, 0xcd6754, Math.atan2(px, pz));
      seatAt(-0.28, 0.02);
      seatAt(0.28, 0.02);
      seatAt(0, 0.3);
    };

    // Multi-variant stamps (wall-span / fill / intermittent planners).
    if (variant === 'crew_bunk' || (type === 'staff_cabin' && variant === 'default')) {
      this.cabins.buildCrewBunk(g);
    } else if (variant === 'locker') {
      this.cabins.buildLocker(g);
    } else if (variant === 'toilet_stall' || (type === 'toilet' && variant === 'default')) {
      // Two stalls per cell, backs wedged to −Z; edge barriers at ±0.48 so wall-span
      // neighbors read as one continuous stall run (shared divider at x=0).
      box(-0.48, 0.36, -0.12, 0.03, 0.68, 0.7, 0xd9d5c6);
      box(0, 0.36, -0.12, 0.03, 0.68, 0.7, 0xd9d5c6);
      box(0.48, 0.36, -0.12, 0.03, 0.68, 0.7, 0xd9d5c6);
      box(0, 0.68, -0.44, 0.98, 0.05, 0.03, 0xc4c0b2);
      for (const px of [-0.24, 0.24]) {
        box(px, 0.26, -0.34, 0.2, 0.48, 0.14, 0xf4f1de);
        cylinder(px, 0.16, -0.16, 0.2, 0.22, 0xf8f6e9);
        cylinder(px, 0.29, -0.16, 0.22, 0.03, 0xb9d1d4);
        box(px + 0.08, 0.36, -0.28, 0.03, 0.05, 0.03, 0xa7bab8, 0.6);
        // Door ajar toward +Z aisle.
        box(px + 0.1, 0.34, 0.2, 0.26, 0.62, 0.025, 0xcfcab8);
        box(px - 0.02, 0.34, 0.2, 0.018, 0.07, 0.03, 0xa7bab8, 0.5);
      }
    } else if (variant === 'sink') {
      // Full-width countertop + wall mirror; basins pulled back toward the mirror/faucet.
      box(0, 0.36, -0.28, 0.92, 0.14, 0.3, 0xe3e9dd);
      box(0, 0.3, -0.28, 0.92, 0.08, 0.28, 0xc5d0c8);
      box(0, 0.68, -0.42, 0.9, 0.38, 0.03, 0x8ab9bd, 0.65);
      for (const px of [-0.22, 0.22]) {
        cylinder(px, 0.48, -0.34, 0.025, 0.14, 0xa7bab8, 0.8);
        cylinder(px, 0.44, -0.28, 0.14, 0.03, 0xb9d1d4, 0.4);
      }
    } else if (variant === 'show_stage') {
      // Wide stage filling the cell; backdrop/speakers pulled to the −Z border.
      box(0, 0.08, -0.12, 0.94, 0.16, 0.62, 0x5d2f70);
      box(0, 0.22, -0.12, 0.88, 0.05, 0.56, 0x9c5bb2);
      box(0, 0.55, -0.44, 0.9, 0.7, 0.05, 0x2a1838);
      for (const px of [-0.42, 0.42]) {
        cylinder(px, 0.4, -0.42, 0.08, 0.55, 0x3d1c4d);
        box(px, 0.72, -0.36, 0.14, 0.22, 0.06, 0xc45fd6);
      }
      cylinder(0, 0.92, -0.2, 0.1, 0.04, 0xffe082, 0.3);
    } else if (variant === 'show_seats') {
      // ~4 chairs facing −Z (toward the stage wall).
      for (const px of [-0.22, 0.22]) for (const pz of [-0.12, 0.22]) chair(px, pz, 0x7e57c2);
    } else if (variant === 'snack_counter' || (type === 'snack' && variant === 'default')) {
      box(0, 0.22, -0.22, 0.9, 0.44, 0.36, 0xc94d45);
      box(0, 0.46, -0.22, 0.94, 0.06, 0.42, 0xf4e4c4);
      box(0, 0.74, -0.36, 0.9, 0.16, 0.12, 0xf0be55);
      for (const px of [-0.4, 0.4]) box(px, 0.59, -0.36, 0.025, 0.35, 0.025, 0x8e4b36);
      box(-0.16, 0.51, -0.18, 0.24, 0.04, 0.18, 0xb8b8a8, 0.7);
      for (let i = 0; i < 3; i++) {
        box(-0.23 + i * 0.075, 0.55, -0.18, 0.055, 0.045, 0.13, 0xda9c54);
        box(-0.23 + i * 0.075, 0.578, -0.18, 0.024, 0.02, 0.12, 0xae4b31);
      }
    } else if (variant === 'round_table') {
      roundTable();
    } else if (variant === 'buffet_counter' || (type === 'buffet' && variant === 'default')) {
      box(0, 0.27, -0.18, 0.9, 0.54, 0.42, 0xe5d9bb);
      box(0, 0.55, -0.18, 0.94, 0.06, 0.46, 0xb9c9c8, 0.65);
      for (const px of [-0.28, 0, 0.28]) {
        box(px, 0.6, -0.18, 0.22, 0.05, 0.28, 0x586b6e, 0.7);
        a.sphere(g, px, 0.64, -0.18, 0.12, px === 0 ? 0x69a05c : 0xda9b52);
      }
      for (const px of [-0.42, 0.42]) box(px, 0.77, -0.3, 0.025, 0.42, 0.025, 0xc0bc9a, 0.4);
      box(0, 0.98, -0.24, 0.92, 0.045, 0.36, 0xf4e0b0);
    } else if (variant === 'slots' || (type === 'slots' && variant === 'default')) {
      // Cabinets + stools pulled further toward −Z so back-to-back banks nearly kiss.
      // Keep cabinets short of the plaster ceiling plane (DECK_CLEAR_HEIGHT − 0.02).
      for (const px of [-0.22, 0.22]) {
        box(px, 0.20, -0.36, 0.31, 0.40, 0.34, 0x34314e);
        box(px, 0.52, -0.4, 0.31, 0.28, 0.24, 0x595076);
        box(px, 0.53, -0.26, 0.24, 0.16, 0.02, 0x36b9b1);
        for (let i = 0; i < 3; i++) box(px - 0.075 + i * 0.075, 0.53, -0.24, 0.05, 0.10, 0.015, i === 1 ? 0xffcf62 : 0xfcf4d8);
        box(px, 0.68, -0.4, 0.29, 0.04, 0.22, 0xe9b65f, 0.4);
        cylinder(px, 0.17, 0.12, 0.055, 0.34, 0xdeb565, 0.6);
        cylinder(px, 0.35, 0.12, 0.2, 0.055, 0x9b5478);
      }
    } else switch (type) {
      case 'bunk':
      case 'staff_cabin':
      case 'cabin':
      case 'deluxe_cabin':
        this.cabins.build(type, g);
        break;
      case 'cocktail_bar':
        box(0, 0.25, -0.16, 0.84, 0.5, 0.35, 0x254f5f);
        box(0, 0.52, -0.16, 0.88, 0.065, 0.4, 0xc79c5e);
        for (let i = 0; i < 5; i++) {
          cylinder(-0.28 + i * 0.13, 0.64, -0.23, 0.047, 0.18, i % 2 ? 0xd18749 : 0x478265);
          cylinder(-0.28 + i * 0.13, 0.745, -0.23, 0.022, 0.05, 0xddcda1);
        }
        for (const px of [-0.28, 0, 0.28]) {
          cylinder(px, 0.17, 0.28, 0.045, 0.34, 0xcba45f, 0.6);
          cylinder(px, 0.35, 0.28, 0.17, 0.055, 0xb4615d);
        }
        break;
      case 'restaurant':
        cylinder(0, 0.21, 0, 0.07, 0.42, 0xa37d4a, 0.4);
        cylinder(0, 0.44, 0, 0.57, 0.055, 0xfcf1dd);
        cylinder(0, 0.51, 0, 0.07, 0.1, 0xcba45f, 0.4);
        a.sphere(g, 0, 0.61, 0, 0.09, 0xeec483);
        for (const px of [-0.17, 0.17]) cylinder(px, 0.48, 0, 0.13, 0.015, 0xffffff);
        // Chair mesh: backrest at local +Z, sitter faces local −Z.
        // −Z side of table → yaw π (face +Z); +Z side → yaw 0 (face −Z).
        chair(0, -0.37, 0x3f7974, Math.PI);
        chair(0, 0.37, 0x3f7974);
        plant(-0.36, -0.32);
        break;
      case 'blackjack':
        cylinder(0, 0.23, 0, 0.3, 0.46, 0x6b4938);
        box(0, 0.48, 0, 0.83, 0.09, 0.52, 0x9b7549);
        box(0, 0.535, 0, 0.74, 0.02, 0.44, 0x327e64);
        for (const px of [-0.23, 0, 0.23]) {
          box(px, 0.553, -0.03, 0.08, 0.008, 0.12, 0xfff7e4);
          cylinder(px + 0.06, 0.56, 0.1, 0.05, 0.03, 0xd65a56);
          chair(px, 0.35, 0x865369);
        }
        break;
      case 'medbay':
        bed(-0.1, 0, 0.48, 0xa3d9c6);
        box(0.31, 0.25, -0.2, 0.2, 0.5, 0.25, 0xe8eee1);
        box(0.31, 0.61, -0.2, 0.22, 0.23, 0.08, 0x264d5c);
        box(0.31, 0.61, -0.15, 0.16, 0.14, 0.02, 0x6bd9ab);
        box(-0.1, 0.5, -0.38, 0.18, 0.055, 0.02, 0xd45356);
        box(-0.1, 0.5, -0.38, 0.055, 0.18, 0.025, 0xd45356);
        break;
      case 'waterslide':
        this.waterslides.build(g);
        break;
      case 'flowrider':
        new FlowRiderModels(a).build(g);
        return;
      case 'swimming_pool':
        this.pools.buildZone(g, [{ x: 0, y: 0 }]);
        break;
      case 'changing_room':
        new ChangingRoomModels(a).build(g);
        return;
      case 'pool':
        for (const px of [-0.27, 0.27]) {
          const lounger = new THREE.Group();
          lounger.name = 'pool-deck-lounger';
          lounger.position.x = px;
          g.add(lounger);
          for (const dx of [-0.105, 0.105]) {
            a.box(lounger, dx, 0.14, 0.02, 0.025, 0.04, 0.71, 0xf0efe6, 0.3);
            for (const pz of [-0.23, 0.27]) a.box(lounger, dx, 0.075, pz, 0.025, 0.14, 0.035, 0xf0efe6, 0.3);
          }
          a.box(lounger, 0, 0.166, 0.12, 0.21, 0.035, 0.48, 0x3c9aa6);
          const back = a.box(lounger, 0, 0.235, -0.23, 0.215, 0.035, 0.3, 0x3c9aa6);
          back.rotation.x = 0.52;
          const pillow = a.box(lounger, 0, 0.31, -0.33, 0.17, 0.035, 0.1, 0xf5f0df);
          pillow.rotation.x = 0.52;
          for (let stripe = 0; stripe < 5; stripe++) a.box(lounger, 0, 0.186, 0.04 + stripe * 0.061,
            0.205, 0.002, 0.016, 0xe6eadf);
        }
        cylinder(0, 0.145, 0.03, 0.13, 0.025, 0xf0efe6);
        cylinder(0, 0.075, 0.03, 0.025, 0.14, 0xc6d2d1, 0.5);
        break;
      case 'show_lounge':
        box(0, 0.08, -0.12, 0.94, 0.16, 0.62, 0x5d2f70);
        box(0, 0.22, -0.12, 0.88, 0.05, 0.56, 0x9c5bb2);
        box(0, 0.55, -0.44, 0.9, 0.7, 0.05, 0x2a1838);
        for (const px of [-0.42, 0.42]) {
          cylinder(px, 0.4, -0.42, 0.08, 0.55, 0x3d1c4d);
          box(px, 0.72, -0.36, 0.14, 0.22, 0.06, 0xc45fd6);
        }
        cylinder(0, 0.92, -0.2, 0.1, 0.04, 0xffe082, 0.3);
        break;
      case 'theater':
        box(0, 0.1, -0.28, 0.89, 0.2, 0.3, 0x6f413e);
        box(0, 0.63, -0.4, 0.85, 0.87, 0.08, 0x9f4157);
        box(0, 0.65, -0.345, 0.49, 0.56, 0.04, 0x222d43);
        for (const px of [-0.29, 0, 0.29]) for (const pz of [0.07, 0.36]) chair(px, pz, 0xad5163);
        break;
      case 'brig':
        box(0, 0.08, 0, 0.82, 0.15, 0.8, 0x667e82);
        for (let i = 0; i < 6; i++) box(-0.36 + i * 0.145, 0.54, 0.35, 0.025, 0.93, 0.025, 0xa9bbba, 0.7);
        for (const py of [0.14, 1.0]) box(0, py, 0.35, 0.8, 0.035, 0.04, 0xa9bbba, 0.7);
        bed(-0.12, -0.1, 0.4, 0x8f9d9a);
        break;
      case 'snack':
        box(0, 0.22, -0.22, 0.9, 0.44, 0.36, 0xc94d45);
        box(0, 0.46, -0.22, 0.94, 0.06, 0.42, 0xf4e4c4);
        break;
      case 'buffet':
        box(0, 0.27, -0.18, 0.9, 0.54, 0.42, 0xe5d9bb);
        break;
      case 'toilet':
        box(0, 0.32, -0.28, 0.3, 0.64, 0.18, 0xf4f1de);
        break;
      case 'slots':
        box(0, 0.22, -0.13, 0.31, 0.44, 0.36, 0x34314e);
        break;
    }
    if (!g.children.length) return;
    const scaleKey = `${type}:${variant}`;
    let scale = this.furnitureScales.get(scaleKey);
    if (scale === undefined) {
      g.updateWorldMatrix(true, true);
      const bounds = new THREE.Box3().setFromObject(g);
      const height = bounds.max.y - g.getWorldPosition(new THREE.Vector3()).y;
      // Keep the cell and placement origin intact; only the furniture shrinks.
      // Slots leave extra headroom so cabinet tops sit under the plaster ceiling.
      const isSlots = variant === 'slots' || type === 'slots';
      const headroom = isSlots ? 0.12 : 0.02;
      scale = Math.min(0.85, (DECK_CLEAR_HEIGHT - headroom) / Math.max(height, 0.01));
      this.furnitureScales.set(scaleKey, scale);
    }
    g.scale.setScalar(scale);
  }
}
