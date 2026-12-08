import * as THREE from 'three';
import { OCEAN_LENGTHS, OCEAN_METERS_PER_UNIT } from '@/systems/OceanSimulation';

/** Dense near the ship; distant cells filter out wavelengths they cannot represent. */
export function createOceanGeometry(): THREE.PlaneGeometry {
  const count = 224;
  const geometry = new THREE.PlaneGeometry(2,2,count,count);
  const positions = geometry.attributes.position;
  const spacing = new Float32Array(positions.count);
  const stretch = (v:number) => v*28 + Math.sign(v)*Math.pow(Math.abs(v),9)*1472;
  for (let i=0; i<positions.count; i++) {
    const x = positions.getX(i), y = positions.getY(i);
    spacing[i] = (28 + 1472*9*Math.pow(Math.max(Math.abs(x),Math.abs(y)),8))*2/count;
    positions.setXY(i,stretch(x),stretch(y));
  }
  geometry.setAttribute('aSpacing',new THREE.BufferAttribute(spacing,1));
  geometry.computeBoundingSphere();
  return geometry;
}

const shared = `
  uniform float uTime, uTravel, uSailing, uIntl, uDrydock, uBowLength, uSternX;
  uniform vec2 uSize;
  uniform sampler2D uDisplacement0, uDisplacement1, uDisplacement2;
  uniform sampler2D uSlope0, uSlope1, uSlope2;
  uniform sampler2D uWakeWater, uWakeFoam;
  uniform vec4 uWakeBounds;
  const vec3 lengths = vec3(${OCEAN_LENGTHS.map(v=>(v/OCEAN_METERS_PER_UNIT).toFixed(5)).join(',')});
  float hullDistance(vec2 p) {
    float beam = uSize.y*0.5+0.22;
    float bowT = clamp((p.x-uSize.x+0.4)/(uBowLength+0.4),0.0,1.0);
    float sternT = clamp((uSternX+1.25-p.x)/1.25,0.0,1.0);
    beam *= (1.0-pow(bowT,1.6))*sqrt(max(0.0,1.0-sternT*sternT));
    vec2 d = vec2(max(uSternX-p.x,p.x-uSize.x-uBowLength),abs(p.y-(uSize.y-1.0)*0.5)-beam);
    return length(max(d,0.0))+min(max(d.x,d.y),0.0);
  }
  vec2 wakeUv(vec2 p) { return (p-uWakeBounds.xy)/(uWakeBounds.zw-uWakeBounds.xy); }
  float wakeMask(vec2 uv) { return step(0.0,uv.x)*step(0.0,uv.y)*step(uv.x,1.0)*step(uv.y,1.0); }
`;

export const oceanVertexShader = `
  attribute float aSpacing;
  varying vec3 vWorld;
  varying vec2 vSea;
  ${shared}
  vec3 displacement(sampler2D field, vec2 p, float length) {
    float lod = max(0.0,log2(aSpacing*256.0/length));
    return textureLod(field,p/length,lod).xyz / ${OCEAN_METERS_PER_UNIT.toFixed(1)};
  }
  void main() {
    vec4 world = modelMatrix*vec4(position,1.0);
    vSea = world.xz+vec2(uTravel,0.0);
    vec3 d = displacement(uDisplacement0,vSea,lengths.x)+displacement(uDisplacement1,vSea,lengths.y)+displacement(uDisplacement2,vSea,lengths.z);
    vec2 uv = wakeUv(world.xz);
    float wake = texture2D(uWakeWater,uv).r*wakeMask(uv);
    float hull = smoothstep(0.0,0.7,hullDistance(world.xz));
    world.xyz += (d+vec3(0,wake,0))*hull;
    vWorld = world.xyz;
    gl_Position = projectionMatrix*viewMatrix*world;
  }
`;

/** The pool samples the existing FFT's short waves in ship-local coordinates. */
export const poolOceanVertexShader = `
  attribute float beachDepth;
  varying float vPoolDepth;
  varying vec3 vWorld;
  varying vec2 vSea;
  varying vec3 vPoolAxisX, vPoolAxisZ;
  ${shared}
  void main() {
    vSea = uv * 3.0;
    vPoolDepth = beachDepth;
    vPoolAxisX = normalize(mat3(modelMatrix) * vec3(1.0, 0.0, 0.0));
    vPoolAxisZ = normalize(mat3(modelMatrix) * vec3(0.0, 0.0, 1.0));
    vec4 world = modelMatrix * vec4(position, 1.0);
    float wave = texture2D(uDisplacement1, vSea / lengths.y).y * 0.08
      + texture2D(uDisplacement2, vSea / lengths.z).y * 0.30;
    world.y += clamp(wave / ${OCEAN_METERS_PER_UNIT.toFixed(1)}, -0.003, 0.003) * smoothstep(0.0, 0.055, beachDepth);
    vWorld = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

export const oceanFragmentShader = `
  precision highp float;
  varying vec3 vWorld;
  varying vec2 vSea;
  #ifdef POOL_WATER
    varying float vPoolDepth;
    varying vec3 vPoolAxisX, vPoolAxisZ;
    uniform float uAquaticNight;
  #endif
  ${shared}
  uniform sampler2D uFoamDetail, uReflection, uSceneColor, uSceneDepth;
  uniform samplerCube uSky;
  uniform mat4 uReflectionMatrix, uInverseProjection;
  uniform vec2 uResolution;
  uniform vec3 uSunDirection;
  uniform float uDaylight;
  uniform vec4 uBasinBounds, uSecondBasinBounds;
  #ifndef POOL_WATER
    uniform sampler2D uUnderwaterLightField;
    uniform vec4 uUnderwaterLightBounds;
  #endif
  float hash(vec2 p) { return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
  float noise(vec2 p) {
    vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
    return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.0),f.x),f.y);
  }
  vec3 unproject(vec2 uv,float depth) {
    vec4 p=uInverseProjection*vec4(uv*2.0-1.0,depth*2.0-1.0,1.0);
    return p.xyz/p.w;
  }
  float coverage(vec4 foamTexel) { return foamTexel.a*foamTexel.r; }
  void main() {
    vec2 p=vWorld.xz;
    #ifdef POOL_WATER
    if(vPoolDepth<=0.0) discard;
    #else
    if(uDrydock>0.5 && p.x>uBasinBounds.x && p.x<uBasinBounds.z && p.y>uBasinBounds.y && p.y<uBasinBounds.w) discard;
    if(uDrydock>0.5 && p.x>uSecondBasinBounds.x && p.x<uSecondBasinBounds.z && p.y>uSecondBasinBounds.y && p.y<uSecondBasinBounds.w) discard;
    #endif
    vec4 s0=texture2D(uSlope0,vSea/lengths.x);
    vec4 s1=texture2D(uSlope1,vSea/lengths.y);
    vec4 s2=texture2D(uSlope2,vSea/lengths.z);
    #ifdef POOL_WATER
    s0=vec4(0.0);
    s1*=vec4(0.24,0.24,0.0576,0.0576);
    s2*=vec4(0.90,0.90,0.81,0.81);
    #endif
    vec2 slopes=s0.xy+s1.xy+s2.xy;
    float variance=max(0.0,s0.z+s0.w-dot(s0.xy,s0.xy))+max(0.0,s1.z+s1.w-dot(s1.xy,s1.xy))+max(0.0,s2.z+s2.w-dot(s2.xy,s2.xy));
    #ifdef POOL_WATER
    float hull=smoothstep(0.0,0.055,vPoolDepth);
    #else
    vec2 uvWake=wakeUv(p);
    float mask=wakeMask(uvWake);
    vec4 wake=texture2D(uWakeWater,uvWake)*mask;
    vec4 history=texture2D(uWakeFoam,uvWake)*mask;
    slopes+=wake.ba;
    float hullDistanceToWater=hullDistance(p);
    float hull=smoothstep(0.0,0.7,hullDistanceToWater);
    #endif
    // Mipmapped second moments turn subpixel waves into roughness instead of shimmering.
    float roughness=clamp(sqrt(0.065*0.065+variance*0.8+dot(fwidth(slopes),fwidth(slopes))*0.15),0.065,0.4);
    vec3 normal=normalize(vec3(-slopes.x*hull,1.0,-slopes.y*hull));
    #ifdef POOL_WATER
    normal=normalize(vec3(0.0,1.0,0.0)-(vPoolAxisX*slopes.x+vPoolAxisZ*slopes.y)*hull);
    #endif
    vec3 view=isOrthographic ? normalize(vec3(viewMatrix[0][2],viewMatrix[1][2],viewMatrix[2][2])) : normalize(cameraPosition-vWorld);
    float NoV=max(0.01,dot(normal,view));
    float fresnel=0.0204+0.9796*pow(1.0-NoV,5.0);
    vec3 reflected=reflect(-view,normal);
    vec3 sky=textureCubeLodEXT(uSky,reflected,roughness*5.0).rgb*0.5;
    // Back-facing microfacets see the water body below the horizon, not a bright sky.
    float illumination=mix(0.12,1.0,uDaylight);
    sky=mix(vec3(0.0015,0.035,0.045)*illumination,sky,smoothstep(-0.05,0.18,reflected.y));
    vec3 horizontalNormal=vec3(normal.x,0.0,normal.z);
    vec4 projected=uReflectionMatrix*vec4(vWorld+horizontalNormal*0.65,1.0);
    vec2 reflectionUv=projected.xy/projected.w;
    vec4 sceneReflection=texture2DLodEXT(uReflection,clamp(reflectionUv,0.001,0.999),roughness*5.0);
    float edge=smoothstep(0.0,0.04,min(min(reflectionUv.x,reflectionUv.y),min(1.0-reflectionUv.x,1.0-reflectionUv.y)));
    // The transparent capture already stores premultiplied geometry colour.
    vec3 reflection=sky*(1.0-edge*clamp(sceneReflection.a,0.0,1.0))+sceneReflection.rgb*edge;

    vec2 screen=gl_FragCoord.xy/uResolution;
    float waterViewZ=(viewMatrix*vec4(vWorld,1.0)).z;
    vec2 refractionOffset=(mat3(viewMatrix)*horizontalNormal).xy*0.009;
    vec2 refractUv=clamp(screen+refractionOffset,0.001,0.999);
    float depth=texture2D(uSceneDepth,refractUv).r;
    float thickness=waterViewZ-unproject(refractUv,depth).z;
    if(thickness<0.0) {
      refractUv=screen; depth=texture2D(uSceneDepth,screen).r;
      thickness=waterViewZ-unproject(screen,depth).z;
    }
    thickness=depth>0.9999 ? 35.0 : max(0.0,thickness);
    #ifdef POOL_WATER
    // The same depth/refraction model, with clear turquoise pool absorption.
    thickness=min(thickness,max(0.0,vPoolDepth)/max(0.2,view.y)*1.5);
    vec3 transmission=exp(-vec3(8.0,1.25,1.8)*thickness);
    vec3 scatter=vec3(0.006,0.42,0.55);
    #else
    vec3 transmission=exp(-vec3(5.0,0.8,0.48)*thickness);
    vec3 scatter=mix(vec3(0.0015,0.066,0.078),vec3(0.001,0.048,0.071),uIntl);
    #endif
    scatter*=illumination;
    #ifdef POOL_WATER
    // A dim underwater fill is attenuated by depth, then refracted and reflected as water.
    scatter+=vec3(0.0012,0.022,0.030)*uAquaticNight;
    #endif
    vec3 submerged=texture2D(uSceneColor,refractUv).rgb;
    #ifdef POOL_WATER
    if(thickness<=0.001) submerged=texture2D(uSceneColor,screen).rgb;
    if(depth>0.9999) submerged=scatter;
    #else
    if(depth>0.9999 || thickness<=0.0) submerged=scatter;
    #endif
    vec3 body=submerged*transmission+scatter*(1.0-transmission);
    body*=0.78+0.45*max(0.0,dot(normal,uSunDirection));
    #ifndef POOL_WATER
    float backlight=pow(max(0.0,dot(view,-uSunDirection)),3.0);
    float crest=max(0.0,texture2D(uDisplacement0,vSea/lengths.x).y)*0.12;
    body+=vec3(0.004,0.045,0.04)*crest*(0.3+backlight)*illumination;
    // Suspended water scatters submerged lamps beyond the small, refracted fixture itself.
    vec2 lightUv=(p-uUnderwaterLightBounds.xy)/uUnderwaterLightBounds.zw;
    float lightMask=step(0.0,lightUv.x)*step(lightUv.x,1.0)*step(0.0,lightUv.y)*step(lightUv.y,1.0);
    vec3 lampScatter=texture2D(uUnderwaterLightField,clamp(lightUv,0.0,1.0)).rgb*lightMask;
    body+=lampScatter*vec3(0.7,0.94,1.0)*(1.0-uDaylight)*(0.85+0.15*normal.y);
    #endif
    vec3 color=mix(body,reflection,min(0.97,fresnel));

    #ifndef POOL_WATER
    // Diffuse daylight illuminates foam; direct celestial-disc glare is omitted.
    float NoL=max(0.0,dot(normal,uSunDirection));

    // Temporal foam coverage and aeration are separate from the fine bubble appearance.
    vec2 flow=vec2(p.x+uTravel,p.y);
    vec2 distortion=vec2(noise(p*1.7+uTime*0.13),noise(p.yx*1.3-uTime*0.11))-0.5;
    float lace=coverage(texture2D(uFoamDetail,flow*vec2(0.62,0.78)+distortion*0.18));
    float micro=coverage(texture2D(uFoamDetail,flow*vec2(1.6,-1.85)-distortion*0.12));
    float textureFoam=mix(lace,micro,0.32);
    float billows=0.5+0.5*noise(vec2(p.x+uTravel,p.y)*1.6+distortion*0.5);
    float density=history.r*billows;
    float foam=smoothstep(0.06,0.85,density)*mix(0.35,1.0,textureFoam);
    foam*=mix(1.0,smoothstep(0.18,0.75,textureFoam),smoothstep(1.0,8.0,history.b)*0.7);
    float compression=min(texture2D(uDisplacement0,vSea/lengths.x).a,min(texture2D(uDisplacement1,vSea/lengths.y).a,texture2D(uDisplacement2,vSea/lengths.z).a));
    foam+=(1.0-smoothstep(-0.1,0.25,compression))*textureFoam*0.45;
    float contact=exp(-max(0.0,hullDistanceToWater)*12.0)*step(0.0,hullDistanceToWater);
    foam+=contact*(0.025+uSailing*0.12)*textureFoam;
    color=mix(color,vec3(0.012,0.20,0.25)*illumination,clamp(history.g*0.65,0.0,0.7));
    float foamRelief=0.85+0.15*micro;
    vec3 foamColor=vec3(0.62,0.74,0.73)*foamRelief*(0.65+0.35*NoL)*illumination;
    color=mix(color,foamColor,clamp(foam,0.0,0.9));
    #endif
    gl_FragColor=vec4(color,1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;
