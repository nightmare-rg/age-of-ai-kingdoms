import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { FogUniforms } from './batches';
import { applyFogToShader } from './rig';
import { foliageTexture } from './foliage';

type Shader = THREE.WebGLProgramParametersWithUniforms;
export interface ScanAtlas { color: THREE.Texture; normal: THREE.Texture; arm: THREE.Texture }

/** Each renderer owns its textures so toggling/restarting cannot leave stale GPU resources. */
export class RealismAssets {
  model: ScanAtlas;
  ground: ScanAtlas;
  environment: THREE.WebGLRenderTarget;
  ready: Promise<void>;
  private textures: THREE.Texture[] = [];
  private pmrem: THREE.PMREMGenerator;
  private disposed = false;

  constructor(gl: THREE.WebGLRenderer, scene: THREE.Scene, quality = 'high') {
    const loader = new THREE.TextureLoader();
    const pending: Promise<void>[] = [];
    const load = (file: string, srgb = false) => {
      let complete!: () => void;
      let fail!: (error: unknown) => void;
      pending.push(new Promise<void>((resolve, reject) => { complete = resolve; fail = reject; }));
      const texture = loader.load(`${import.meta.env.BASE_URL}realism/${file}`, (loaded) => {
        const max = quality === 'high' ? 4096 : quality === 'medium' ? 2048 : 1024;
        const source = loaded.image as HTMLImageElement;
        if (source.width > max) {
          const canvas = document.createElement('canvas');
          canvas.width = max;
          canvas.height = Math.round(source.height * max / source.width);
          canvas.getContext('2d')!.drawImage(source, 0, 0, canvas.width, canvas.height);
          (loaded as THREE.Texture).image = canvas;
          loaded.needsUpdate = true;
        }
        if (this.disposed) loaded.dispose();
        complete();
      }, undefined, fail);
      texture.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      texture.anisotropy = Math.min(8, gl.capabilities.getMaxAnisotropy());
      this.textures.push(texture);
      return texture;
    };
    const atlas = (prefix: string) => ({ color: load(`${prefix}-color.webp`, true), normal: load(`${prefix}-normal.webp`), arm: load(`${prefix}-arm.webp`) });
    this.model = atlas('model');
    this.ground = atlas('ground');
    this.pmrem = new THREE.PMREMGenerator(gl);
    const room = new RoomEnvironment();
    this.environment = this.pmrem.fromScene(room, 0.04);
    room.dispose();
    scene.environment = this.environment.texture;
    scene.environmentIntensity = 0.65;
    pending.push(new Promise<void>((resolve, reject) => {
      new HDRLoader().load(`${import.meta.env.BASE_URL}realism/daylight.hdr`, (hdr) => {
        if (this.disposed) { hdr.dispose(); resolve(); return; }
        const next = this.pmrem.fromEquirectangular(hdr);
        hdr.dispose();
        this.environment.dispose();
        this.environment = next;
        scene.environment = next.texture;
        resolve();
      }, undefined, reject);
    }));
    this.ready = Promise.all(pending).then(() => undefined);
    // In-match style changes render with the room environment while local assets load.
    // Keep a rejection handler attached even when no caller is awaiting readiness.
    void this.ready.catch((error) => console.error('Unable to load realistic world assets', error));
  }

  dispose() {
    this.disposed = true;
    for (const texture of this.textures) texture.dispose();
    this.environment.dispose();
    this.pmrem.dispose();
  }
}

const ATLAS_GLSL = `
uniform sampler2D scanColor;
uniform sampler2D scanNormal;
uniform sampler2D scanArm;
vec4 scanSampleGrad(sampler2D tex, vec2 uv, float slot, vec2 grid, vec2 du, vec2 dv) {
  vec2 tile = vec2(mod(slot, grid.x), grid.y - 1.0 - floor(slot / grid.x));
  // 8px wrap-around gutters in every 1024px tile. Explicit derivatives avoid
  // a false coarse mip at every fract seam; clamp mip footprint to the gutter.
  vec2 at = (tile + (vec2(8.0) + fract(uv) * 1008.0) / 1024.0) / grid;
  vec2 dx = du * (1008.0 / 1024.0) / grid;
  vec2 dy = dv * (1008.0 / 1024.0) / grid;
  float footprint = max(length(dx * grid), length(dy * grid));
  float limit = min(1.0, 0.006 / max(footprint, 0.00001));
  return textureGrad(tex, at, dx * limit, dy * limit);
}
vec4 scanSample(sampler2D tex, vec2 uv, float slot, vec2 grid) {
  return scanSampleGrad(tex, uv, slot, grid, dFdx(uv), dFdy(uv));
}
`;

function uniforms(shader: Shader, atlas: ScanAtlas) {
  shader.uniforms.scanColor = { value: atlas.color };
  shader.uniforms.scanNormal = { value: atlas.normal };
  shader.uniforms.scanArm = { value: atlas.arm };
  shader.uniforms.foliageMap = { value: foliageTexture() };
}

/** PBR atlas injection also works on the instanced skeleton shader. */
export function applyModelScans(shader: Shader, atlas: ScanAtlas, wind?: { value: number }) {
  uniforms(shader, atlas);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute float aSurface;\nvarying float vSurface;\nvarying vec2 vScanUv;\nuniform float worldTime;')
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      if ((aSurface > 6.5 && aSurface < 7.5) || abs(aSurface - 16.0) < 0.5) {
        float sway = sin(worldTime * 1.35 + position.x * 4.2 + position.z * 3.0);
        transformed.x += sway * min(0.025, max(0.0, position.y) * 0.012);
      }`)
    .replace('#include <project_vertex>', '#include <project_vertex>\nvSurface = aSurface;\nvScanUv = uv;');
  shader.uniforms.worldTime = wind ?? { value: 0 };
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying float vSurface;\nvarying vec2 vScanUv;\nuniform sampler2D foliageMap;\n' + ATLAS_GLSL)
    .replace('#include <map_fragment>', `
      bool foliageCard = abs(vSurface - 16.0) < 0.5;
      bool brick = vSurface > 16.5;
      float scanSlot = brick ? 2.0 : floor(vSurface + 0.5);
      vec4 scanAlbedo = scanSample(scanColor, vScanUv, scanSlot, vec2(4.0));
      vec3 scanProperties = scanSample(scanArm, vScanUv, scanSlot, vec2(4.0)).rgb;
      vec4 foliageTexel = texture2D(foliageMap, vScanUv);
      vec2 foliageTexels = vScanUv * vec2(1536.0, 1024.0);
      float foliageLod = log2(max(1.0, max(length(dFdx(foliageTexels)), length(dFdy(foliageTexels)))));
      if (foliageCard) {
        if (foliageTexel.a < mix(0.45, 0.16, clamp(foliageLod / 4.0, 0.0, 1.0))) discard;
        scanAlbedo = vec4(foliageTexel.rgb * 1.12, 1.0);
        scanProperties = vec3(1.0, 1.05, 0.0);
      }
      // the plaster scan is green with moss: use its relief only, the wall keeps its own colour
      if (abs(vSurface - 2.0) < 0.5) scanAlbedo.rgb = vec3(0.72, 0.68, 0.6) * (0.45 + 3.2 * dot(scanAlbedo.rgb, vec3(0.333)));
      // brick: running bond with pale joints and a different firing for every brick; fades to its mean colour far away
      vec2 course = vScanUv / vec2(0.1, 0.042);
      vec2 courseW = fwidth(course);
      if (brick) {
        course.x += 0.5 * mod(floor(course.y), 2.0);
        vec2 cell = floor(course), f = abs(fract(course) - 0.5);
        float sharp = 1.0 - smoothstep(0.25, 0.8, max(courseW.x, courseW.y));
        float joint = max(smoothstep(0.455 - courseW.x * 0.5, 0.47 + courseW.x * 0.5, f.x), smoothstep(0.4 - courseW.y * 0.5, 0.43 + courseW.y * 0.5, f.y));
        float fired = 0.72 + 0.5 * fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
        scanAlbedo.rgb = mix(vec3(1.0), vec3(fired), sharp) * (0.8 + 0.6 * dot(scanAlbedo.rgb, vec3(0.333)));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.5, 0.46, 0.4), joint * sharp * 0.55 + (1.0 - sharp) * 0.1);
      }
      diffuseColor.rgb *= scanAlbedo.rgb;
      diffuseColor.rgb *= mix(0.65, 1.0, scanProperties.r);
    `)
    .replace('#include <roughnessmap_fragment>', `
      float roughnessFactor = roughness * scanProperties.g;
      if (abs(vSurface - 9.0) < 0.5) roughnessFactor = clamp(roughnessFactor * 0.55, 0.32, 0.55);
      if (abs(vSurface - 15.0) < 0.5) roughnessFactor = 0.3;
      if (abs(vSurface - 13.0) < 0.5) roughnessFactor = 0.66;
    `)
    .replace('#include <metalnessmap_fragment>', `
      float metalnessFactor = abs(vSurface - 9.0) < 0.5 ? 0.45 : abs(vSurface - 15.0) < 0.5 ? 0.7 : 0.0;
    `)
    .replace('#include <normal_fragment_maps>', `
      vec3 mapN = scanSample(scanNormal, vScanUv, scanSlot, vec2(4.0)).xyz * 2.0 - 1.0;
      mapN.xy *= normalScale;
      if (foliageCard) mapN = vec3(0.0, 0.0, 1.0);
      normal = normalize(tbn * mapN);
    `);
}

export function makeRealismMaterial(atlas: ScanAtlas, fog: FogUniforms | null, wind?: { value: number }) {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, map: atlas.color, normalMap: atlas.normal, roughness: 0.95, metalness: 0, normalScale: new THREE.Vector2(0.65, 0.65) });
  material.onBeforeCompile = (shader) => {
    applyModelScans(shader, atlas, wind);
    if (fog) applyFogToShader(shader, fog, 'model');
  };
  material.customProgramCacheKey = () => `realism-model-v3-${!!fog}`;
  return material;
}

/** 1 on high quality: blend a rotated, larger-scale second sample into the ground to hide texture tiling.
 *  -1 on low: colour only, a third of the texture reads. */
export const groundDetail = { value: 1 };

/** arid: Arabia-style sun-baked ground (khaki, desaturated grass, warmer dirt). */
export function makeGroundMaterial(atlas: ScanAtlas, mask: THREE.Texture, fog: FogUniforms, size: number, lush = false, arid = false) {
  const material = new THREE.MeshStandardMaterial({ map: atlas.color, normalMap: atlas.normal, roughness: 1, normalScale: new THREE.Vector2(0.85, 0.85) });
  material.onBeforeCompile = (shader) => {
    uniforms(shader, atlas);
    shader.uniforms.biomeMap = { value: mask };
    shader.uniforms.worldSize = { value: size };
    shader.uniforms.lushGround = { value: lush ? 1 : 0 };
    shader.uniforms.aridGround = { value: arid ? 1 : 0 };
    shader.uniforms.groundDetail = groundDetail;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGroundPos;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvGroundPos = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vGroundPos;
        uniform sampler2D biomeMap;
        uniform float worldSize;
        uniform float lushGround;
        uniform float aridGround;
        uniform float groundDetail;
        ${ATLAS_GLSL}
        const mat2 GROT = mat2(0.8, -0.6, 0.6, 0.8);
        // One layer, optionally mixed with a rotated 0.37× copy in soft patches: breaks the visible repeat.
        vec3 groundLayer(sampler2D tex, vec2 uv, float slot, vec2 grid, vec2 du, vec2 dv) {
          vec3 a = scanSampleGrad(tex, uv, slot, grid, du, dv).rgb;
          if (groundDetail < 0.5) return a;
          vec3 b = scanSampleGrad(tex, GROT * uv * 0.37 + 0.31, slot, grid, GROT * du * 0.37, GROT * dv * 0.37).rgb;
          float n = 0.5 + 0.5 * sin(uv.x * 0.83 + sin(uv.y * 0.61) * 2.1) * sin(uv.y * 0.77 + sin(uv.x * 0.53) * 1.7);
          return mix(a, b, smoothstep(0.35, 0.75, n) * 0.65);
        }
        vec3 groundScan(sampler2D tex, vec2 uv, vec4 weights, float snow, float rock) {
          // Derivatives must be evaluated before divergent surface branches.
          vec2 du = dFdx(uv), dv = dFdy(uv), grid = vec2(4.0, 2.0);
          vec3 c = vec3(0.0);
          if (weights.r > 0.001) c += groundLayer(tex, uv, lushGround > 0.5 ? 6.0 : 0.0, grid, du, dv) * weights.r;
          if (weights.g > 0.001) c += groundLayer(tex, uv, 1.0, grid, du, dv) * weights.g;
          if (weights.b > 0.001) c += scanSampleGrad(tex, uv, 2.0, grid, du, dv).rgb * weights.b;
          if (weights.a > 0.001) c += scanSampleGrad(tex, uv, 3.0, grid, du, dv).rgb * weights.a;
          if (snow > 0.001) c = mix(c, scanSampleGrad(tex, uv, 4.0, grid, du, dv).rgb, snow);
          if (rock > 0.001) c = mix(c, scanSampleGrad(tex, uv, 5.0, grid, du, dv).rgb, rock);
          return c;
        }
      `)
      .replace('#include <map_fragment>', `
        vec2 terrainUv = vGroundPos.xz / 3.4;
        vec4 weights = texture2D(biomeMap, vGroundPos.xz / worldSize);
        float totalWeight = dot(weights, vec4(1.0));
        float snow = 1.0 - smoothstep(0.05, 0.4, totalWeight);
        weights /= max(totalWeight, 0.001);
        // worn earth around buildings (green channel of the fog map), frayed by a little noise
        float worn = 1.0 - texture2D(fogMap, vGroundPos.xz / worldSize).g;
        float fray = sin(vGroundPos.x * 5.1 + sin(vGroundPos.z * 3.7) * 1.9) * sin(vGroundPos.z * 4.3 + sin(vGroundPos.x * 2.9) * 1.7);
        worn = smoothstep(0.25, 0.8, worn + fray * 0.16) * 0.8 * (1.0 - snow);
        weights = mix(weights, vec4(0.0, 1.0, 0.0, 0.0), worn);
        float slope = 1.0 - abs(normalize(vNormal).y);
        // vNormal is in view space: derive the actual terrain slope from position derivatives.
        vec3 gn = normalize(cross(dFdx(vGroundPos), dFdy(vGroundPos)));
        slope = 1.0 - abs(gn.y);
        float rock = smoothstep(0.14, 0.52, slope) * (1.0 - snow);
        vec3 groundAlbedo = groundScan(scanColor, terrainUv, weights, snow, rock);
        // Meadow pigment remains legible at the wide RTS zoom; leave paths and
        // sand neutral, retaining the photographic grass's local variation.
        // Muted, slightly darker olive so units (lighter, team-coloured) stand out against the field.
        float meadowW = weights.r * mix(0.4, 0.9, lushGround) * (1.0 - rock);
        // arid maps: grass is parched khaki and heavily desaturated, dirt is warmer and dustier
        groundAlbedo *= mix(vec3(1.0), mix(vec3(0.5, 0.7, 0.36), vec3(0.9, 0.8, 0.5), aridGround), meadowW);
        groundAlbedo = mix(groundAlbedo, vec3(dot(groundAlbedo, vec3(0.299, 0.587, 0.114))), mix(0.15, 0.5, aridGround) * meadowW);
        groundAlbedo *= mix(vec3(1.0), mix(vec3(1.08, 0.98, 0.86), vec3(1.16, 1.02, 0.82), aridGround), weights.g * 0.6);
        float macro = sin(vGroundPos.x * 0.23 + sin(vGroundPos.z * 0.17)) * sin(vGroundPos.z * 0.29);
        groundAlbedo *= 0.94 + macro * 0.08;
        diffuseColor.rgb *= groundAlbedo;
        vec3 groundProperties = vec3(0.9, 0.95, 0.0);
        if (groundDetail > -0.5) groundProperties = groundScan(scanArm, terrainUv, weights, snow, rock);
        diffuseColor.rgb *= mix(0.7, 1.0, groundProperties.r);
      `)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = max(0.68, groundProperties.g);')
      .replace('#include <normal_fragment_maps>', `
        if (groundDetail > -0.5) {
          vec3 mapN = groundScan(scanNormal, terrainUv, weights, snow, rock) * 2.0 - 1.0;
          mapN.xy *= normalScale;
          normal = normalize(tbn * mapN);
        }
      `);
    applyFogToShader(shader, fog, 'ground');
  };
  material.customProgramCacheKey = () => 'realism-ground-v6';
  return material;
}
