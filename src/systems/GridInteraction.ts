import * as THREE from 'three';
import { WallEdge } from '@/core/DeckManager';

export interface GridPointer {
  x: number;
  y: number;
  isDown: boolean;
  event: PointerEvent;
  leftButtonDown: () => boolean;
  rightButtonDown: () => boolean;
}

/** Pick the active deck plane so furniture and walls never steal a build click. */
export class GridInteraction {
  private static ray = new THREE.Raycaster();
  private static plane = new THREE.Plane(new THREE.Vector3(0, 1, 0));
  private static point = new THREE.Vector3();
  private static ndc = new THREE.Vector2();

  static pointerRay(pointer: GridPointer, camera: THREE.Camera, canvas: HTMLCanvasElement): THREE.Ray {
    const rect = canvas.getBoundingClientRect();
    this.ndc.set(pointer.x / rect.width * 2 - 1, 1 - pointer.y / rect.height * 2);
    this.ray.setFromCamera(this.ndc, camera);
    return this.ray.ray;
  }

  static worldPoint(pointer: GridPointer, camera: THREE.Camera, canvas: HTMLCanvasElement, elevation: number): THREE.Vector3 | null {
    const ray = this.pointerRay(pointer, camera, canvas);
    this.plane.constant = -elevation;
    return ray.intersectPlane(this.plane, this.point);
  }

  static getCellAtPointer(pointer: GridPointer, camera: THREE.Camera, canvas: HTMLCanvasElement,
    width: number, height: number, elevation: number, originX = 0, originZ = 0): { x: number; y: number } | null {
    const point = this.worldPoint(pointer, camera, canvas, elevation);
    if (!point) return null;
    const x = Math.floor(point.x - originX + 0.5);
    const y = Math.floor(point.z - originZ + 0.5);
    return x >= 0 && y >= 0 && x < width && y < height ? { x, y } : null;
  }

  static nearestEdge(cell: { x: number; y: number }, point: THREE.Vector3): { edge: WallEdge; distance: number } {
    const distances = [point.z - cell.y + 0.5, cell.x + 0.5 - point.x,
      cell.y + 0.5 - point.z, point.x - cell.x + 0.5];
    const distance = Math.min(...distances);
    return { edge: distances.indexOf(distance) as WallEdge, distance };
  }

  /** End strips belong to the exterior frame, while interior walls use the full-square grid. */
  static perimeterEdge(point: THREE.Vector3, width: number, height: number, endOffset: number):
    { x: number; y: number; edge: WallEdge; distance: number } | null {
    const local = point.clone();
    local.x -= endOffset;
    const x = Math.max(0, Math.min(width - 1, Math.floor(local.x + 0.5)));
    const y = Math.max(0, Math.min(height - 1, Math.floor(local.z + 0.5)));
    if (local.x < -0.78 || local.x > width - 0.22 || local.z < -0.78 || local.z > height - 0.22) return null;
    const nearest = this.nearestEdge({ x, y }, local);
    const exterior = nearest.edge === 0 && y === 0 || nearest.edge === 1 && x === width - 1
      || nearest.edge === 2 && y === height - 1 || nearest.edge === 3 && x === 0;
    return exterior && Math.abs(nearest.distance) <= 0.28 ? { x, y, ...nearest } : null;
  }
}
