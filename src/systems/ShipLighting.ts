import * as THREE from 'three';
import { DeckManager, type WallEdge } from '@/core/DeckManager';
import type { RoomInstance } from '@/sim/types';
import { type ShipLight } from '@/sim/ShipLights';
import { sampleDayNight } from '@/sim/DayNightCycle';
import { ThreeAssets, deckElevation, deckOffsetX, DECK_HEIGHT } from '@/systems/ThreeAssets';

const RESOLUTION = 6;
const DIRECTIONS = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;

/** A deck-local irradiance atlas gives every fixture colored spill at a fixed shader cost.
 * Bulkheads stop the flood, decks use separate atlas rows, and enclosed spaces get a warm fill.
 */
export class ShipLighting {
  readonly fixtures = new THREE.Group();
  private signature = '';
  private readonly materials = new Map<THREE.Material, THREE.MeshStandardMaterial>();
  private texture = new THREE.DataTexture(new Float32Array(4), 1, 1, THREE.RGBAFormat, THREE.FloatType);
  private readonly uniforms = {
    shipLightAtlas: { value: this.texture },
    shipLightOrigin: { value: new THREE.Vector3() },
    shipLightSize: { value: new THREE.Vector4(1, 1, 1, 1) },
    shipLightOffsets: { value: new Float32Array(32) },
    shipLightNight: { value: 1 },
  };
  private readonly emitters = new Set<THREE.MeshStandardMaterial>();

  constructor(private readonly root: THREE.Group, private readonly assets: ThreeAssets) {
    this.fixtures.name = 'ship-lights';
    this.fixtures.userData.staticBatch = false;
    root.add(this.fixtures);
  }

  sync(deck: DeckManager, rooms: readonly RoomInstance[]): void {
    const lights = deck.getLights().filter(light => deck.canPlaceLight(light));
    const signature = JSON.stringify([deck.getVesselClass(), deck.getCoreWidth(), deck.getHeight(), deck.getDeckCount(),
      deck.getLayoutRevision(), deck.getActiveDeck(), lights,
      rooms.map(room => [room.id, room.z, room.cells])]);
    if (signature !== this.signature) {
      this.signature = signature;
      this.buildAtlas(deck, rooms, lights);
      this.assets.clear(this.fixtures);
      this.emitters.clear();
      for (const light of lights) {
        if (light.z > deck.getActiveDeck()) continue;
        const group = new THREE.Group();
        group.name = `ship-light:${light.z}:${light.x},${light.y}:${light.style}:${light.rotation}`;
        group.userData.light = { ...light };
        group.position.set(light.x + deckOffsetX(light.z, deck.getVesselClass()), deckElevation(light.z), light.y);
        this.fixtures.add(group);
        this.buildFixture(group, light);
      }
    }
    // Material variants belong to this ship; fleet vessels share source assets but have independent atlases.
    this.root.traverse(object => {
      if (!(object instanceof THREE.Mesh)) return;
      for (let owner: THREE.Object3D | null = object; owner && owner !== this.root; owner = owner.parent)
        if (owner === this.fixtures || owner.name === 'ship-preview') return;
      const apply = (material: THREE.Material): THREE.Material => {
        if (!(material instanceof THREE.MeshStandardMaterial) || material.userData.shipLightField) return material;
        let variant = this.materials.get(material);
        if (!variant) {
          variant = material.clone();
          variant.userData.shipLightField = true;
          const compile = material.onBeforeCompile;
          const cacheKey = material.customProgramCacheKey();
          variant.onBeforeCompile = (shader, renderer) => {
            compile.call(variant!, shader, renderer);
            Object.assign(shader.uniforms, this.uniforms);
            shader.vertexShader = 'varying vec3 vShipLightWorld;\n' + shader.vertexShader;
            shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>',
              `#include <project_vertex>
vec4 shipLightPosition = vec4(transformed, 1.0);
#ifdef USE_BATCHING
shipLightPosition = batchingMatrix * shipLightPosition;
#endif
#ifdef USE_INSTANCING
shipLightPosition = instanceMatrix * shipLightPosition;
#endif
vShipLightWorld = (modelMatrix * shipLightPosition).xyz;`);
            shader.fragmentShader = `varying vec3 vShipLightWorld;
uniform sampler2D shipLightAtlas;
uniform vec3 shipLightOrigin;
uniform vec4 shipLightSize;
uniform float shipLightOffsets[32];
uniform float shipLightNight;\n` + shader.fragmentShader;
            shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
vec3 shipLocal = vShipLightWorld - shipLightOrigin;
float shipLevel = clamp(floor((shipLocal.y - ${deckElevation(0).toFixed(4)} + 0.025) / ${DECK_HEIGHT.toFixed(4)}), 0.0, shipLightSize.z - 1.0);
float shipHeight = shipLocal.y - ${deckElevation(0).toFixed(4)} - shipLevel * ${DECK_HEIGHT.toFixed(4)};
vec2 shipUV = vec2((shipLocal.x - shipLightOffsets[int(shipLevel)] + 0.5) / shipLightSize.x,
  (shipLevel * (shipLightSize.y + 1.0) + shipLocal.z + 1.0) / shipLightSize.w);
vec4 shipIrradiance = texture2D(shipLightAtlas, shipUV);
float shipInBounds = step(0.0, shipUV.x) * step(shipUV.x, 1.0) * step(-0.5, shipLocal.z) * step(shipLocal.z, shipLightSize.y - 0.5) * step(-0.02, shipHeight);
totalEmissiveRadiance += diffuseColor.rgb * shipInBounds * (
  shipIrradiance.rgb * shipLightNight * max(0.35, 1.0 - shipHeight * 0.4)
  + vec3(1.0, 0.88, 0.7) * shipIrradiance.a);`);
          };
          variant.customProgramCacheKey = () => `${cacheKey}|ship-light-field-v1`;
          this.materials.set(material, variant);
        }
        return variant;
      };
      object.material = Array.isArray(object.material) ? object.material.map(apply) : apply(object.material);
    });
    this.uniforms.shipLightOrigin.value.copy(this.root.position);
  }

  private buildAtlas(deck: DeckManager, rooms: readonly RoomInstance[], lights: ShipLight[]): void {
    const decks = deck.getDeckCount(), height = deck.getHeight();
    const width = Math.max(...Array.from({ length: decks }, (_, z) => deck.getWidth(z)));
    const w = width * RESOLUTION, h = (height + 1) * decks * RESOLUTION;
    const data = new Float32Array(w * h * 4);
    const enclosed = deck.enclosedCeilingRoomIds(rooms);
    // Include unzoned enclosed corridors. Railings do not make an interior.
    for (let z = 0; z < decks; z++) {
      const visited = new Set<string>();
      for (let y = 0; y < height; y++) for (let x = 0; x < deck.getWidth(z); x++) {
        const key = `${x},${y}`;
        if (visited.has(key) || !deck.isWalkableCell(x, y, z)) continue;
        const region = [{ x, y }]; visited.add(key);
        let outside = false;
        for (let i = 0; i < region.length; i++) {
          const cell = region[i];
          DIRECTIONS.forEach(([dx, dy], edge) => {
            if (deck.hasWall(cell.x, cell.y, edge as WallEdge, z) || deck.hasDoor(cell.x, cell.y, edge as WallEdge, z)) return;
            const nx = cell.x + dx, ny = cell.y + dy, next = `${nx},${ny}`;
            if (!deck.isWalkableCell(nx, ny, z)) { outside = true; return; }
            if (!visited.has(next)) { visited.add(next); region.push({ x: nx, y: ny }); }
          });
        }
        if (outside) continue;
        for (const cell of region) for (let dy = 0; dy < RESOLUTION; dy++) for (let dx = 0; dx < RESOLUTION; dx++) {
          const index = (((z * (height + 1) + cell.y + 0.5) * RESOLUTION + dy) * w + cell.x * RESOLUTION + dx) * 4;
          data[index + 3] = 0.42;
        }
      }
    }
    for (const light of lights) {
      const radius = light.style === 'neon_strip' ? 1.5 : 2.4;
      const reachable = new Set([`${light.x},${light.y}`]);
      const queue = [{ x: light.x, y: light.y }];
      for (let i = 0; i < queue.length; i++) {
        const cell = queue[i];
        DIRECTIONS.forEach(([dx, dy], edge) => {
          const x = cell.x + dx, y = cell.y + dy, key = `${x},${y}`;
          if (reachable.has(key) || Math.hypot(x - light.x, y - light.y) > radius + 0.8
            || !deck.isWalkableCell(x, y, light.z) || deck.hasDeckOpening(x, y, light.z)
            || deck.hasWall(cell.x, cell.y, edge as WallEdge, light.z)) return;
          reachable.add(key); queue.push({ x, y });
        });
      }
      const color = new THREE.Color(light.color);
      const [dx, dy] = DIRECTIONS[light.rotation];
      const lx = light.x + (light.style === 'deck_lamp' ? 0 : dx * 0.38);
      const ly = light.y + (light.style === 'deck_lamp' ? 0 : dy * 0.38);
      for (const cell of queue) for (let sy = 0; sy < RESOLUTION; sy++) for (let sx = 0; sx < RESOLUTION; sx++) {
        const x = cell.x - 0.5 + (sx + 0.5) / RESOLUTION;
        const y = cell.y - 0.5 + (sy + 0.5) / RESOLUTION;
        const distance = Math.hypot(x - lx, y - ly);
        const power = Math.max(0, 1 - distance / radius) ** 2 * light.intensity * 2.6;
        const index = (((light.z * (height + 1) + cell.y + 0.5) * RESOLUTION + sy) * w + cell.x * RESOLUTION + sx) * 4;
        data[index] += color.r * power; data[index + 1] += color.g * power; data[index + 2] += color.b * power;
      }
    }
    this.texture.dispose();
    this.texture = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.FloatType);
    this.texture.minFilter = this.texture.magFilter = THREE.LinearFilter;
    this.texture.needsUpdate = true;
    this.uniforms.shipLightAtlas.value = this.texture;
    this.uniforms.shipLightSize.value.set(width, height, decks, (height + 1) * decks);
    for (let z = 0; z < Math.min(32, decks); z++) this.uniforms.shipLightOffsets.value[z] = deckOffsetX(z, deck.getVesselClass());
    this.fixtures.userData.automaticInteriorRooms = [...enclosed];
  }

  buildFixture(group: THREE.Group, light: ShipLight, preview = false): void {
    group.rotation.y = -light.rotation * Math.PI / 2;
    const body = 0xe4e8eb;
    let diffuser: THREE.Mesh;
    if (light.style === 'neon_strip') {
      this.assets.box(group, 0, 0.035, -0.46, 1, 0.05, 0.065, 0x465466, 0.7);
      diffuser = this.assets.box(group, 0, 0.066, -0.46, 1, 0.025, 0.045, light.color);
    } else if (light.style === 'deck_lamp') {
      this.assets.cylinder(group, 0, 0.025, 0, 0.17, 0.05, 0x394555, 0.6);
      this.assets.cylinder(group, 0, 0.16, 0, 0.085, 0.27, body, 0.45);
      diffuser = this.assets.cylinder(group, 0, 0.33, 0, 0.14, 0.14, light.color);
      this.assets.cylinder(group, 0, 0.415, 0, 0.17, 0.035, body, 0.5);
    } else {
      this.assets.box(group, 0, 0.46, -0.425, 0.19, 0.24, 0.06, body, 0.4);
      diffuser = this.assets.box(group, 0, 0.46, -0.38, 0.13, 0.18, 0.055, light.color);
      for (const y of [0.4, 0.52]) this.assets.box(group, 0, y, -0.345, 0.17, 0.018, 0.025, body, 0.4);
    }
    const material = new THREE.MeshStandardMaterial({ color: light.color, emissive: light.color,
      emissiveIntensity: light.intensity * 2.5, roughness: 0.25, toneMapped: false });
    diffuser.material = material;
    material.userData.lightIntensity = light.intensity;
    diffuser.userData.ownedMaterial = true;
    if (!preview) this.emitters.add(material);
    // A soft, depth-tested optical halo around the actual diffuser; no global postprocessing.
    const glow = this.assets.surface('ship-lights/halo', () => {
      const size = 32, data = new Uint8Array(size * size * 4);
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const i = (y * size + x) * 4, d = Math.hypot((x + 0.5) / size * 2 - 1, (y + 0.5) / size * 2 - 1);
        data[i] = data[i + 1] = data[i + 2] = 255;
        data[i + 3] = Math.round(Math.max(0, 1 - d) ** 3 * 180);
      }
      const map = this.assets.dataTexture(data, size);
      return new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
    });
    const haloMaterial = glow.clone();
    haloMaterial.map = glow.map!.clone();
    haloMaterial.color.set(light.color); haloMaterial.opacity = preview ? 0.35 : 0.65 * light.intensity;
    const halo = new THREE.Sprite(haloMaterial);
    halo.position.copy(diffuser.position); halo.position.z += 0.025;
    halo.scale.set(light.style === 'neon_strip' ? 1.15 : 0.55, light.style === 'neon_strip' ? 0.2 : 0.55, 1);
    group.add(halo);
  }

  update(timeOfDay: number): void {
    const night = sampleDayNight(timeOfDay).night;
    this.uniforms.shipLightNight.value = 0.28 + night * 0.72;
    for (const emitter of this.emitters) emitter.emissiveIntensity = emitter.userData.lightIntensity * (1.4 + night * 1.6);
    this.uniforms.shipLightOrigin.value.copy(this.root.position);
  }

  dispose(): void {
    this.texture.dispose(); this.materials.forEach(material => material.dispose());
    this.assets.clear(this.fixtures); this.fixtures.removeFromParent();
  }
}
