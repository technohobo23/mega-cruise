import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { HULL_WATERLINE_Y } from '@/systems/ShipHull';

/** Linear HDR scene captures. Water applies exposure and the output transform only once. */
export class OceanOptics {
  readonly reflectionMatrix = new THREE.Matrix4();
  readonly inverseProjection = new THREE.Matrix4();
  readonly resolution = new THREE.Vector2();
  readonly sunDirection = new THREE.Vector3(-8, 24, 12).normalize();
  readonly reflection = new THREE.WebGLRenderTarget(1,1, {
    type: THREE.HalfFloatType, minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true,
  });
  readonly refraction = new THREE.WebGLRenderTarget(1,1, {
    type: THREE.HalfFloatType, depthTexture: new THREE.DepthTexture(1,1,THREE.UnsignedIntType),
  });
  readonly sky = new THREE.WebGLCubeRenderTarget(128, {
    type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter,
  });
  private readonly skyScene = new THREE.Scene();
  private readonly skyDome = new Sky();
  private readonly cubeCamera = new THREE.CubeCamera(0.1,2000,this.sky);
  private readonly clipBounds = new THREE.Box3();
  private readonly clipSupport = new THREE.Vector3();
  private readonly reflectionPlane: THREE.Plane;
  private readonly refractionPlane: THREE.Plane;
  private readonly direction = new THREE.Vector3();
  private skySignature = '';
  private mirror: THREE.Camera | null = null;

  constructor(private readonly waterline = HULL_WATERLINE_Y) {
    this.reflectionPlane = new THREE.Plane(new THREE.Vector3(0,1,0), -waterline - 0.025);
    this.refractionPlane = new THREE.Plane(new THREE.Vector3(0,-1,0), waterline + 0.025);
    // Match the HDR sky's radiance to the exposure used by the existing game scene.
    this.skyDome.material.fragmentShader = this.skyDome.material.fragmentShader.replace('vec4( texColor, 1.0 )','vec4( texColor * 0.12, 1.0 )');
    this.skyDome.scale.setScalar(1500);
    this.skyDome.material.uniforms.turbidity.value = 3;
    this.skyDome.material.uniforms.rayleigh.value = 1.4;
    this.skyDome.material.uniforms.mieCoefficient.value = 0.004;
    this.skyDome.material.uniforms.mieDirectionalG.value = 0.8;
    this.skyDome.material.uniforms.sunPosition.value.copy(this.sunDirection);
    this.skyDome.material.uniforms.showSunDisc.value = 0;
    this.skyScene.add(this.skyDome);
    this.reflection.texture.name = 'ocean-planar-reflection';
    this.refraction.texture.name = 'ocean-scene-color';
    this.sky.texture.name = 'ocean-sky';
  }

  updateSky(renderer: THREE.WebGLRenderer, scene: THREE.Scene, drydock: boolean): void {
    const signature = `${drydock}`;
    if (signature === this.skySignature) return;
    this.skySignature = signature;
    this.skyDome.material.uniforms.rayleigh.value = drydock ? 2 : 1.4;
    this.cubeCamera.update(renderer,this.skyScene);
    scene.background = this.sky.texture;
  }

  capture(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, water: THREE.Object3D, spray: THREE.Object3D,
    includeRooms = false): void {
    renderer.getDrawingBufferSize(this.resolution);
    const mobile = this.resolution.x < 800;
    const scale = mobile ? 0.4 : 0.6;
    const width = Math.max(1,Math.round(this.resolution.x * scale));
    const height = Math.max(1,Math.round(this.resolution.y * scale));
    if (this.reflection.width !== width || this.reflection.height !== height) {
      this.reflection.setSize(width,height); this.refraction.setSize(width,height);
    }
    this.inverseProjection.copy(camera.projectionMatrixInverse);
    this.mirror ??= camera.clone();
    const mirror = this.mirror;
    mirror.copy(camera);
    camera.getWorldPosition(mirror.position);
    mirror.position.y = 2*this.waterline - mirror.position.y;
    camera.getWorldDirection(this.direction);
    this.direction.y *= -1;
    mirror.up.copy(camera.up); mirror.up.y *= -1;
    mirror.lookAt(this.direction.add(mirror.position));
    mirror.updateMatrixWorld(true);
    this.reflectionMatrix.set(0.5,0,0,0.5, 0,0.5,0,0.5, 0,0,0.5,0.5, 0,0,0,1)
      .multiply(mirror.projectionMatrix).multiply(mirror.matrixWorldInverse);
    const previousClipping = renderer.clippingPlanes;
    const background = scene.background;
    const clearColor = renderer.getClearColor(new THREE.Color()), clearAlpha = renderer.getClearAlpha();
    const shadowUpdate = renderer.shadowMap.autoUpdate;
    const waterVisible = water.visible, sprayVisible = spray.visible;
    const hidden: THREE.Object3D[] = [];
    scene.traverse(object => {
      if (object.visible && object.userData.oceanCapture === false && !(includeRooms && object.name === 'ship-rooms')) {
        hidden.push(object); object.visible = false;
      }
    });
    water.visible = spray.visible = false;
    renderer.shadowMap.autoUpdate = false;
    let clipped: THREE.Object3D[] = [];
    try {
      // Capture geometry over transparency. The shader samples the sky in its actual
      // reflected normal direction, rather than distorting a second flat sky image.
      scene.background = null;
      renderer.setClearColor(0,0);
      renderer.clippingPlanes = [this.reflectionPlane];
      clipped = this.hideClippedMeshes(scene, this.reflectionPlane);
      renderer.setRenderTarget(this.reflection);
      renderer.clear(); renderer.render(scene,mirror);
      clipped.forEach(object => { object.visible = true; }); clipped = [];
      // Only submerged geometry contributes to refraction. Deck interiors, walls,
      // and passengers are wholly above the water plane.
      scene.traverse(object => {
        if (object.visible && ['ship-floors','ship-walls','ship-agents'].includes(object.name)) {
          hidden.push(object); object.visible = false;
        }
      });
      renderer.clippingPlanes = [this.refractionPlane];
      clipped = this.hideClippedMeshes(scene, this.refractionPlane);
      scene.background = background;
      renderer.setClearColor(clearColor,clearAlpha);
      renderer.setRenderTarget(this.refraction);
      renderer.clear(); renderer.render(scene,camera);
    } finally {
      clipped.forEach(object => { object.visible = true; });
      renderer.clippingPlanes = previousClipping;
      scene.background = background;
      renderer.setClearColor(clearColor,clearAlpha);
      renderer.shadowMap.autoUpdate = shadowUpdate;
      water.visible = waterVisible; spray.visible = sprayVisible;
      hidden.forEach(object => { object.visible = true; });
    }
  }

  /** Skip whole meshes the clipping shader would discard, especially upper hulls in refraction. */
  private hideClippedMeshes(scene: THREE.Scene, plane: THREE.Plane): THREE.Object3D[] {
    const hidden: THREE.Object3D[] = [];
    scene.traverseVisible(object => {
      if (!(object instanceof THREE.Mesh) || object instanceof THREE.InstancedMesh ||
        object instanceof THREE.SkinnedMesh || object.children.length) return;
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      if (materials.some(material => material instanceof THREE.ShaderMaterial && !material.clipping)) return;
      const geometry = object.geometry;
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      this.clipBounds.copy(geometry.boundingBox!).applyMatrix4(object.matrixWorld);
      const displacement = Math.max(...materials.map(material => {
        const surface = material as THREE.MeshStandardMaterial;
        return (material.userData.maxVertexDisplacement ?? 0) +
          (surface.displacementMap ? Math.abs(surface.displacementScale) + Math.abs(surface.displacementBias) : 0);
      }));
      if (displacement) this.clipBounds.expandByScalar(displacement * object.matrixWorld.getMaxScaleOnAxis());
      const { min, max } = this.clipBounds, normal = plane.normal;
      this.clipSupport.set(normal.x >= 0 ? max.x : min.x, normal.y >= 0 ? max.y : min.y, normal.z >= 0 ? max.z : min.z);
      if (plane.distanceToPoint(this.clipSupport) < -0.001) { hidden.push(object); object.visible = false; }
    });
    return hidden;
  }

  reset(): void { this.skySignature = ''; }

  dispose(): void {
    this.reflection.dispose(); this.refraction.dispose(); this.sky.dispose();
    this.skyDome.geometry.dispose(); this.skyDome.material.dispose();
  }
}
