import * as THREE from 'three';
import { CIV_STYLE, NODE_DEFS, TECH_BY_ID, WALL_TOP, buildingDef, unitDef, type BuildingKey } from '../data/defs';
import type { Entity, Game } from '../sim/game';
import { unitStats, buildingStats } from '../sim/stats';
import type { Building, GameEvent, Unit } from '../sim/types';
import { Batches, applyFog, type FogUniforms, type MatKind } from './batches';
import { STACKS } from './buildings-industrial';
import { getModel } from './models';
import { RENOV_MAST } from './buildings-hd';
import { MOUNTED, QUADS, RIGGED, TAG } from './people';
import { CLIP, QCLIP, makeRigMaterial } from './rig';
import { Terrain, WATER_Y } from './terrain';
import './grading';
import { Precipitation } from './precipitation';
import { DAYLIGHT, skyAt, type Sky } from './weather';
import { RealismAssets, groundDetail, makeRealismMaterial } from './realism';

export type Quality = 'low' | 'medium' | 'high';
const GROUND_DETAIL: Record<Quality, number> = { low: -1, medium: 0, high: 1 };
/** Share of the rain drops and snow flakes drawn. */
const DROPS: Record<Quality, number> = { low: 0.35, medium: 0.6, high: 1 };

interface Particle {
  key: string;
  mat: MatKind;
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  g: number;
  life: number; max: number;
  s0: number; s1: number;
  c0: THREE.Color; c1?: THREE.Color;
  rot: number; spin: number;
}

export interface ViewState {
  selection: Set<number>;
  hover: number;
  ghost: { type: BuildingKey; x: number; y: number; ok: boolean; tiles?: [number, number][] } | null;
  markers: { x: number; y: number; t: number; color: string }[];
  flashIds: Map<number, number>;
}

const SKY = new THREE.Color('#9ec9e8');
const tmpV = new THREE.Vector3();
const tmpC = new THREE.Color();
const tmpM = new THREE.Matrix4();
const tmpQ = new THREE.Quaternion();
const tmpS = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const C_LOW_SUN = new THREE.Color('#ff9a52');
const C_MOON = new THREE.Color('#9db8ff');
const C_NIGHT_SKY = new THREE.Color('#7390d8');
const C_NIGHT_AIR = new THREE.Color('#1c2a44');
const C_SEL = new THREE.Color('#5dff6a');
const C_ENEMY = new THREE.Color('#ff4a3d');
const C_ALLY = new THREE.Color('#5ad0ff');
const C_NEUTRAL = new THREE.Color('#ffe65a');
const C_HPBG = new THREE.Color('#1a1a1a');
const C_HP = new THREE.Color('#3be05a');
const C_HPLOW = new THREE.Color('#ffb02e');
const C_HPCRIT = new THREE.Color('#ff3b2e');
const C_PROG = new THREE.Color('#5ab8ff');
const C_AGEUP = new THREE.Color('#f0c040');
const C_DUST = new THREE.Color('#9a8a6c');
const C_FLASH = new THREE.Color(1.7, 1.5, 1.5);
const C_PLAN = new THREE.Color('#f2dc9a');
const C_GHOST_OK = new THREE.Color('#6dff7a');
const C_GHOST_BAD = new THREE.Color('#ff5a4a');

export class Renderer {
  canvas: HTMLCanvasElement;
  gl: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.OrthographicCamera | THREE.PerspectiveCamera;
  /** AoE4-style perspective camera (otherwise a classic orthographic view). */
  perspective = true;
  readonly fov = 30;
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  batches: Batches;
  terrain: Terrain;
  fog: FogUniforms = {
    fogMap: { value: null }, fogSize: { value: 1 }, cloudMap: { value: makeCloudTexture() }, cloudT: { value: 0 },
    atmosphere: { hazeColor: { value: new THREE.Color('#c8d6d8').convertLinearToSRGB() }, hazeNear: { value: 78 }, hazeRange: { value: 15 }, hazeStrength: { value: 0 } },
    sky: { lampLight: { value: 0 }, mist: { value: 0 }, snowCover: { value: 0 }, wetness: { value: 0 } },
  };
  game: Game;
  quality: Quality = 'high';
  /** High quality: allow up to 3× pixel density (native on most phones). */
  fullRes = false;
  realism = true;
  haze = true;
  /** Day, night and weather; off: always the same daylight. */
  weather = true;
  sky: Sky = DAYLIGHT;
  private precipitation: Precipitation;
  private sunAt = { x: 0, y: 0, z: 0 };
  private lampsOn = false;
  private realismAssets: RealismAssets | null = null;
  private wind = { value: 0 };
  get ready(): Promise<void> { return this.realismAssets?.ready ?? Promise.resolve(); }

  // camera state
  tx = 0;
  tz = 0;
  yaw = Math.PI / 4;
  elev = 0.72;
  zoom = 20;
  minZoom = 4.5;
  maxZoom = 52;
  width = 1;
  height = 1;

  particles: Particle[] = [];
  /** Units are drawn a bit larger on small screens so they stay readable. */
  unitScale = 1;
  view: ViewState;
  private teamColors: THREE.Color[] = [];
  private lastFog = -1;
  private frameNo = 0;
  time = 0;
  private bounds = { x0: 0, y0: 0, x1: 0, y1: 0 };
  private mats: Record<MatKind, THREE.Material>;
  private iconRT: THREE.WebGLRenderTarget | null = null;
  private iconCache = new Map<string, string>();
  /** Bumped whenever cached UI icons become stale (realistic textures finished loading, style toggled). */
  iconsVersion = 0;
  private assetsReady = false;

  /** Icons switch to the textured realistic models once the scan atlas has loaded. */
  private trackAssets() {
    this.assetsReady = false;
    this.iconCache.clear();
    this.iconsVersion++;
    const assets = this.realismAssets;
    assets?.ready.then(() => {
      if (assets !== this.realismAssets) return;
      this.assetsReady = true;
      this.iconCache.clear();
      this.iconsVersion++;
    }).catch(() => {});
  }
  biome: string;

  constructor(canvas: HTMLCanvasElement, game: Game, view: ViewState, quality: Quality, realism = true, haze = true, perspective = true, weather = true) {
    this.canvas = canvas;
    this.game = game;
    this.view = view;
    this.quality = quality;
    groundDetail.value = GROUND_DETAIL[quality];
    this.realism = realism;
    this.haze = haze;
    this.weather = weather;
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: quality !== 'low', powerPreference: 'high-performance' });
    this.gl.outputColorSpace = THREE.SRGBColorSpace;
    this.gl.toneMapping = THREE.ACESFilmicToneMapping;
    this.gl.toneMappingExposure = 1.15;
    this.gl.shadowMap.enabled = quality !== 'low';
    this.gl.shadowMap.type = THREE.PCFShadowMap;
    this.scene.background = SKY;
    this.perspective = perspective;
    if (perspective) this.elev = 0.9;
    this.camera = perspective ? new THREE.PerspectiveCamera(this.fov, 1, 1, 400) : new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 400);

    this.hemi = new THREE.HemisphereLight('#dbeeff', '#5a4a32', 1.25);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight('#fff1d6', 2.4);
    this.sun.castShadow = quality !== 'low';
    const sm = quality === 'high' ? 2048 : 1024;
    this.sun.shadow.mapSize.set(sm, sm);
    this.sun.shadow.bias = -0.0008;
    this.sun.shadow.normalBias = 0.03;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);

    this.realismAssets = realism ? new RealismAssets(this.gl, this.scene, quality) : null;
    this.trackAssets();
    const lit = this.realismAssets ? makeRealismMaterial(this.realismAssets.model, this.fog, this.wind) : new THREE.MeshLambertMaterial({ vertexColors: true });
    if (!realism) applyFog(lit, this.fog, 'model');
    this.mats = {
      lit,
      unlit: new THREE.MeshBasicMaterial({ vertexColors: false, transparent: true, opacity: 0.9, depthWrite: false }),
      add: new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
      overlay: new THREE.MeshBasicMaterial({ depthTest: false, depthWrite: false, transparent: true }),
      ghost: new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.5, depthWrite: false }),
    };
    this.batches = new Batches(this.scene, this.mats, this.fog, realism, this.realismAssets?.model, this.wind);
    this.batches.setShadows(quality !== 'low');
    this.biome = game.settings.mapType === 'oasis' ? 'palm' : game.settings.mapType === 'arabia' ? 'arid' : '';
    this.terrain = new Terrain(this.scene, game.grid, this.fog, this.biome === 'palm', this.realismAssets?.ground, this.biome === '', this.biome === 'arid', quality === 'low');
    this.precipitation = new Precipitation(this.fog);
    this.scene.add(this.precipitation.mesh);
    this.configureLighting();
    for (const p of game.players) this.teamColors[p.id] = new THREE.Color(p.color);
    this.resize();
    this.zoom = Math.max(9, Math.min(22, this.height / 34));
    // start on the human town center
    const tc = [...game.buildings.values()].find((b) => b.o === game.human && b.t === 'town_center');
    if (tc) { const [x, y] = game.bcenter(tc); this.tx = x; this.tz = y + 1; }
    else { this.tx = game.grid.size / 2; this.tz = game.grid.size / 2; }
    this.updateCamera();
  }

  setFullRes(on: boolean) {
    this.fullRes = on;
    this.resize();
  }

  setQuality(q: Quality) {
    if (q === this.quality) return;
    this.quality = q;
    groundDetail.value = GROUND_DETAIL[q];
    this.gl.shadowMap.enabled = q !== 'low';
    this.sun.castShadow = q !== 'low';
    this.batches.setShadows(q !== 'low');
    const sm = this.shadowResolution();
    if (this.sun.shadow.map) { this.sun.shadow.map.dispose(); this.sun.shadow.map = null as unknown as THREE.WebGLRenderTarget; }
    this.sun.shadow.mapSize.set(sm, sm);
    if (this.realism) this.rebuildWorld();
    this.resize();
  }

  /** Switch art styles immediately, preserving the match, camera, selection and fog. */
  setRealism(on: boolean) {
    if (on === this.realism) return;
    this.realism = on;
    this.rebuildWorld();
  }

  setPerspective(on: boolean) {
    if (on === this.perspective) return;
    this.perspective = on;
    this.camera = on ? new THREE.PerspectiveCamera(this.fov, 1, 1, 400) : new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 400);
    this.elev = on ? 0.9 : 0.72;
    this.updateCamera();
  }

  setWeather(on: boolean) {
    this.weather = on;
  }

  setHaze(on: boolean) {
    this.haze = on;
    this.updateAtmosphere();
  }

  private updateAtmosphere() {
    const atmosphere = this.fog.atmosphere!;
    atmosphere.hazeNear.value = 80 - this.zoom * 0.12;
    atmosphere.hazeRange.value = Math.max(5, this.zoom * 0.65);
    atmosphere.hazeStrength.value = this.realism && this.haze ? 0.32 * Math.pow(this.zoom / 22, 0.35) : 0;
  }

  private rebuildWorld() {
    this.batches.dispose();
    this.terrain.dispose(this.scene);
    this.mats.lit.dispose();
    this.realismAssets?.dispose();
    this.scene.environment = null;
    this.realismAssets = this.realism ? new RealismAssets(this.gl, this.scene, this.quality) : null;
    this.trackAssets();
    const lit = this.realismAssets ? makeRealismMaterial(this.realismAssets.model, this.fog, this.wind) : new THREE.MeshLambertMaterial({ vertexColors: true });
    if (!this.realism) applyFog(lit, this.fog, 'model');
    this.mats.lit = lit;
    this.batches = new Batches(this.scene, this.mats, this.fog, this.realism, this.realismAssets?.model, this.wind);
    this.batches.setShadows(this.quality !== 'low');
    this.terrain = new Terrain(this.scene, this.game.grid, this.fog, this.biome === 'palm', this.realismAssets?.ground, this.biome === '', this.biome === 'arid', this.quality === 'low');
    this.terrain.updateFog(this.game.explored, this.game.visible);
    this.configureLighting();
  }

  private configureLighting() {
    // Realistic mode is graded towards AoE4: warm golden sun, cool blue sky fill, rich saturation.
    this.gl.toneMapping = this.realism ? THREE.CustomToneMapping : THREE.ACESFilmicToneMapping;
    this.gl.toneMappingExposure = this.realism ? 1.0 : 1.15;
    this.hemi.groundColor.set(this.realism ? '#56622f' : '#5a4a32');
    const sm = this.shadowResolution();
    if (this.sun.shadow.map && this.sun.shadow.mapSize.x !== sm) {
      this.sun.shadow.map.dispose();
      this.sun.shadow.map = null as unknown as THREE.WebGLRenderTarget;
    }
    this.sun.shadow.mapSize.set(sm, sm);
    this.sun.shadow.normalBias = this.realism ? 0.015 : 0.03;
    this.sun.shadow.radius = this.realism ? 2 : 1;
    this.scene.background = new THREE.Color();
    this.updateAtmosphere();
    this.applySky();
  }

  /** Lights, colours and surfaces for the time of day and the weather. */
  private applySky() {
    const g = this.game, real = this.realism;
    const s = this.sky = this.weather ? skyAt(g.settings.seed, g.time, g.settings.mapType) : DAYLIGHT;
    const dull = 1 - 0.6 * s.cloud;
    // the moon stands in for the sun at night: one light, one shadow map
    this.sun.intensity = (real ? 3.4 : 2.4) * (s.sun * dull + s.moon * (0.3 - 0.12 * s.cloud));
    this.sun.color.set(real ? '#ffe0b2' : '#fff1d6').lerp(C_LOW_SUN, s.glow * 0.55 * (1 - s.cloud));
    if (s.moon > 0) this.sun.color.set(C_MOON);
    this.hemi.intensity = (real ? 0.85 : 1.25) * (1 + 0.2 * s.cloud) * (1 - 0.3 * s.night);
    this.hemi.color.set(real ? '#a9c9ff' : '#dbeeff').lerp(C_NIGHT_SKY, s.night * 0.85);
    this.scene.environmentIntensity = 0.6 * (1 - 0.62 * s.night);
    (this.scene.background as THREE.Color).set(real ? '#9fc1dd' : SKY).lerp(C_NIGHT_AIR, s.night * 0.85);
    this.fog.atmosphere!.hazeColor.value.set('#c8d6d8').lerp(C_NIGHT_AIR, s.night * 0.85).convertLinearToSRGB();
    const u = this.fog.sky!;
    u.lampLight.value = s.night; u.mist.value = s.mist; u.snowCover.value = s.cover; u.wetness.value = s.wet;
    // the way of the sun: low in the morning and evening, always from the side the shadows were made for
    const turn = this.weather ? (s.path - 0.5) * 1.7 : 0, rise = this.weather ? (s.moon > 0 ? 0.85 : 0.5 + 0.38 * Math.sin(Math.PI * s.path)) : 0;
    const sd = real ? tmpV.set(-0.62, 0.74, 0.42).normalize() : tmpV.set(-0.55, 1, 0.35).normalize();
    if (this.weather) {
      const flat = Math.cos(rise) / Math.hypot(sd.x, sd.z);
      sd.set(sd.x * flat, Math.sin(rise), sd.z * flat).applyAxisAngle(UP, turn);
    }
    const { x, y, z } = this.sunAt;
    this.sun.position.set(x + sd.x * 70, y + sd.y * 70, z + sd.z * 70);
    this.sun.target.position.set(x, y, z);
    if (this.lampsOn !== s.night > 0) { this.lampsOn = s.night > 0; this.lastFog = -1; }
  }

  /** Finished buildings that light up their surroundings at night. */
  private *lamps(): Generator<[number, number, number]> {
    const g = this.game;
    for (const b of g.buildings.values()) {
      const def = buildingDef(b.t);
      if (!b.done || def.wall || b.t === 'farm' || b.t === 'rail_track' || !g.canSee(b)) continue;
      const [x, y] = g.bcenter(b);
      yield [x, y, g.bsize(b) * 0.7 + 1.6];
    }
  }

  private shadowResolution() {
    return this.quality === 'high' ? (this.realism && this.zoom < 14 ? 4096 : 2048) : 1024;
  }

  resize() {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    // Rotation/background transitions can briefly have no usable layout.
    if (w <= 0 || h <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    const pixelRatio = this.quality === 'high' ? Math.min(dpr, this.fullRes ? 3 : 2) : this.quality === 'medium' ? Math.min(dpr, 1.5) : 1;
    if (w === this.width && h === this.height && pixelRatio === this.gl.getPixelRatio()
      && this.canvas.width === Math.floor(w * pixelRatio) && this.canvas.height === Math.floor(h * pixelRatio)) return;
    this.width = w; this.height = h;
    if (pixelRatio !== this.gl.getPixelRatio()) this.gl.setPixelRatio(pixelRatio);
    this.gl.setSize(w, h, false);
    this.unitScale = Math.min(w, h) < 500 ? 1.22 : 1;
    this.updateCamera();
  }

  // ------------------------------------------------------------------ camera

  updateCamera() {
    const S = this.game.grid.size;
    this.tx = Math.max(0, Math.min(S, this.tx));
    this.tz = Math.max(0, Math.min(S, this.tz));
    this.zoom = Math.max(this.minZoom, Math.min(this.maxZoom, this.zoom));
    this.updateAtmosphere();
    const shadowSize = this.shadowResolution();
    if (this.sun.shadow.mapSize.x !== shadowSize) {
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null as unknown as THREE.WebGLRenderTarget;
      this.sun.shadow.mapSize.set(shadowSize, shadowSize);
    }
    const aspect = this.width / this.height;
    const halfH = this.zoom / 2;
    let D = 80;
    if (this.camera instanceof THREE.PerspectiveCamera) {
      // `zoom` stays "world height visible at the target", so panning/picking maths is unchanged.
      D = halfH / Math.tan((this.fov * Math.PI) / 360);
      this.camera.aspect = aspect;
      this.camera.near = Math.max(0.5, D * 0.25);
      this.camera.far = D * 3 + 80;
    } else {
      this.camera.left = -halfH * aspect;
      this.camera.right = halfH * aspect;
      this.camera.top = halfH;
      this.camera.bottom = -halfH;
    }
    this.camera.updateProjectionMatrix();
    const ce = Math.cos(this.elev), se = Math.sin(this.elev);
    const ty = this.game.grid.h(this.tx, this.tz);
    this.camera.position.set(this.tx + Math.sin(this.yaw) * ce * D, ty + se * D, this.tz + Math.cos(this.yaw) * ce * D);
    this.camera.lookAt(this.tx, ty, this.tz);
    this.camera.updateMatrixWorld();
    // view bounds on ground (for culling)
    const pts = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => this.groundAt((x * 0.5 + 0.5) * this.width, (-y * 0.5 + 0.5) * this.height, 0.4));
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const p of pts) {
      if (!p) continue;
      x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
    }
    if (!isFinite(x0)) { x0 = this.tx - this.zoom; x1 = this.tx + this.zoom; y0 = this.tz - this.zoom; y1 = this.tz + this.zoom; }
    // never cull far beyond a sensible radius (perspective views reach further at the top of the screen)
    const lim = this.zoom * 2.2 + 8;
    x0 = Math.max(x0, this.tx - lim); x1 = Math.min(x1, this.tx + lim); y0 = Math.max(y0, this.tz - lim); y1 = Math.min(y1, this.tz + lim);
    this.bounds = { x0: x0 - 4, y0: y0 - 4, x1: x1 + 4, y1: y1 + 6 };
    // sun follows the visible area: a lowish warm sun gives long, readable shadows
    this.sunAt = { x: (x0 + x1) / 2, y: ty, z: (y0 + y1) / 2 };
    const r = Math.max(x1 - x0, y1 - y0) * 0.62 + 3;
    const sc = this.sun.shadow.camera;
    sc.left = -r; sc.right = r; sc.top = r; sc.bottom = -r; sc.near = 1; sc.far = 180;
    sc.updateProjectionMatrix();
  }

  pan(dxPx: number, dyPx: number) {
    const upp = this.zoom / this.height;
    const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    const k = 1 / Math.sin(this.elev);
    this.tx -= rx * dxPx * upp - fx * dyPx * upp * k;
    this.tz -= rz * dxPx * upp - fz * dyPx * upp * k;
    this.updateCamera();
  }

  zoomBy(f: number, sx?: number, sy?: number) {
    const before = sx !== undefined ? this.groundAt(sx, sy!) : null;
    this.zoom *= f;
    this.updateCamera();
    if (before && sx !== undefined) {
      const after = this.groundAt(sx, sy!);
      if (after) { this.tx += before.x - after.x; this.tz += before.y - after.y; this.updateCamera(); }
    }
  }

  rotate(d: number) {
    this.yaw += d;
    this.updateCamera();
  }

  lookAt(x: number, y: number) {
    this.tx = x; this.tz = y;
    this.updateCamera();
  }

  /** Tiles under and right around the buildings the player knows. */
  private *wornTiles() {
    const g = this.game, S = g.grid.size;
    for (const b of g.buildings.values()) {
      if (b.t === 'farm' || b.t === 'dock' || !g.canSee(b)) continue;
      const n = g.bsize(b);
      if (n < 2) continue;
      for (let y = Math.max(0, b.y); y < Math.min(S, b.y + n); y++) for (let x = Math.max(0, b.x); x < Math.min(S, b.x + n); x++) yield y * S + x;
    }
  }

  /** Ground point (sim x,y) under a screen pixel. */
  groundAt(sx: number, sy: number, fixedH?: number): { x: number; y: number } | null {
    const ndc = new THREE.Vector2((sx / this.width) * 2 - 1, -(sy / this.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const o = ray.ray.origin, d = ray.ray.direction;
    if (Math.abs(d.y) < 1e-5) return null;
    let h = fixedH ?? 0.3;
    let x = 0, z = 0;
    for (let i = 0; i < (fixedH !== undefined ? 1 : 5); i++) {
      const t = (h - o.y) / d.y;
      x = o.x + d.x * t; z = o.z + d.z * t;
      if (fixedH !== undefined) break;
      h = Math.max(WATER_Y, this.game.grid.h(x, z));
    }
    return { x, y: z };
  }

  toScreen(x: number, y: number, h: number): { x: number; y: number } {
    tmpV.set(x, h, y).project(this.camera);
    return { x: (tmpV.x * 0.5 + 0.5) * this.width, y: (-tmpV.y * 0.5 + 0.5) * this.height };
  }

  pxPerUnit() {
    return this.height / this.zoom;
  }

  // ------------------------------------------------------------------ picking

  /** game seconds that alpha 0..1 spans: one tick, or a whole network update */
  alphaSpan = 0.1;

  unitRenderPos(u: Unit, alpha: number): [number, number] {
    return [u.px + (u.x - u.px) * alpha, u.py + (u.y - u.py) * alpha];
  }

  pickEntity(sx: number, sy: number, alpha = 1): Entity | null {
    const g = this.game;
    const ppu = this.pxPerUnit();
    let best: Entity | null = null;
    let bestD = Infinity;
    const minR = 26;
    for (const u of g.units.values()) {
      if (u.dead !== undefined || u.inside) continue;
      if (!g.canSee(u)) continue;
      const [x, y] = this.unitRenderPos(u, alpha);
      if (x < this.bounds.x0 || x > this.bounds.x1 || y < this.bounds.y0 || y > this.bounds.y1) continue;
      const d = unitDef(u.t);
      // Hit-test the whole body (a screen-space capsule from the feet to the head), so tapping a
      // unit's head or shoulders selects it instead of falling through to the ground behind it.
      const base = this.unitY(u, x, y);
      const tall = (d.radius > 0.4 ? 1.0 : 0.75) * this.unitScale;
      const p0 = this.toScreen(x, y, base + 0.1), p1 = this.toScreen(x, y, base + tall);
      const vx = p1.x - p0.x, vy = p1.y - p0.y;
      const k = Math.max(0, Math.min(1, ((sx - p0.x) * vx + (sy - p0.y) * vy) / Math.max(1, vx * vx + vy * vy)));
      const dist = Math.hypot(p0.x + vx * k - sx, p0.y + vy * k - sy);
      const r = Math.max(minR * 0.85, d.radius * ppu * 1.4);
      if (dist < r && dist < bestD) { bestD = dist; best = u; }
    }
    if (best) return best;
    const gp = this.groundAt(sx, sy);
    for (const b of g.buildings.values()) {
      if (!g.canSee(b)) continue;
      const s = g.bsize(b);
      const [cx, cy] = g.bcenter(b);
      const m = getModel(this.buildingKey(b), this.realism);
      const hgt = b.done ? m.height * 0.5 : 0.1;
      const p = this.toScreen(cx, cy, g.grid.h(cx, cy) + hgt);
      const r = (s * 0.55) * ppu;
      let dist = Math.hypot(p.x - sx, p.y - sy);
      if (gp && gp.x >= b.x - 0.1 && gp.x <= b.x + s + 0.1 && gp.y >= b.y - 0.1 && gp.y <= b.y + s + 0.1) dist = Math.min(dist, r * 0.5);
      if (dist < r && dist < bestD) { bestD = dist; best = b; }
    }
    if (best) return best;
    for (const r of g.relics.values()) {
      if (r.carrier || r.mon || !g.canSee(r)) continue;
      const p = this.toScreen(r.x, r.y, g.grid.h(r.x, r.y) + 0.2);
      const dist = Math.hypot(p.x - sx, p.y - sy);
      if (dist < minR && dist < bestD) { bestD = dist; best = r; }
    }
    if (best) return best;
    if (gp) {
      const tx = Math.floor(gp.x), ty = Math.floor(gp.y);
      // look at the tile and neighbours for a resource (trees are tall; prefer front tiles)
      for (const [dx, dy] of [[0, 0], [1, 1], [1, 0], [0, 1], [-1, 0], [0, -1]]) {
        const x = tx + dx, y = ty + dy;
        if (!g.grid.inb(x, y)) continue;
        const id = g.grid.occ[y * g.grid.size + x];
        const n = id ? g.nodes.get(id) : undefined;
        if (n && g.canSee(n)) return n;
      }
    }
    return null;
  }

  unitsInRect(x0: number, y0: number, x1: number, y1: number, owner: number): Unit[] {
    const out: Unit[] = [];
    const ax = Math.min(x0, x1), bx = Math.max(x0, x1), ay = Math.min(y0, y1), by = Math.max(y0, y1);
    for (const u of this.game.units.values()) {
      if (u.o !== owner || u.dead !== undefined || u.inside) continue;
      const p = this.toScreen(u.x, u.y, this.unitY(u, u.x, u.y) + 0.3);
      if (p.x >= ax && p.x <= bx && p.y >= ay && p.y <= by) out.push(u);
    }
    return out;
  }

  onScreen(x: number, y: number) {
    const p = this.toScreen(x, y, this.game.grid.h(x, y));
    return p.x >= 0 && p.y >= 0 && p.x <= this.width && p.y <= this.height;
  }

  // ------------------------------------------------------------------ helpers

  private farmY = new Map<number, { y: number; cx: number; cy: number; ax: number; az: number }>();

  unitY(u: Unit, x: number, y: number) {
    const d = unitDef(u.t);
    if (d.naval) return WATER_Y + Math.sin(this.time * 1.6 + u.id) * 0.03 - 0.04;
    const f = this.farmY.get(Math.floor(y) * this.game.grid.size + Math.floor(x));
    const fy = f ? f.y + f.ax * (x - f.cx) + f.az * (y - f.cy) : -0.2;
    return Math.max(this.game.grid.h(x, y), fy);
  }

  // ------------------------------------------------------------------ railway

  /** Height of the rails' bed: the ground, a dam through a ford, or the floor of a station. */
  private bedY(x: number, y: number) {
    const g = this.game, b = g.buildings.get(g.grid.occ[Math.floor(y) * g.grid.size + Math.floor(x)]);
    return b?.t === 'train_station' ? this.buildingBaseY(b.t, b.x, b.y, 4) + 0.1 : Math.max(g.grid.h(x, y) + 0.02, WATER_Y + 0.05);
  }

  /** Track runs from the middle of its tile toward every neighbouring piece. */
  private drawTrack(b: Building) {
    const g = this.game, S = g.grid.size, x = b.x + 0.5, y = b.y + 0.5, h = this.bedY(x, y);
    const at = (tx: number, ty: number) => (g.grid.inb(tx, ty) ? g.buildings.get(g.grid.occ[ty * S + tx]) : undefined);
    const rail = (dx: number, dy: number): boolean => {
      const n = at(b.x + dx, b.y + dy);
      if (!n) return false;
      if (n.t === 'train_station') return dx === 0 && b.x === n.x + 3;
      if (buildingDef(n.t).gate) return dx * dy === 0 && at(b.x + 2 * dx, b.y + 2 * dy)?.t === 'rail_track';
      return n.t === 'rail_track' && (dx * dy === 0 || (at(b.x + dx, b.y)?.t !== 'rail_track' && at(b.x, b.y + dy)?.t !== 'rail_track'));
    };
    const half = (dx: number, dy: number) => {
      const len = Math.hypot(dx, dy) / 2, rise = this.bedY(x + dx * 0.499, y + dy * 0.499) - h;
      this.batches.add(`rail:${len.toFixed(3)}`, x, h, y, -Math.atan2(dy, dx), Math.hypot(1, rise / len), 1, 1, null, null, 'lit', false, 0, Math.atan2(rise, len));
    };
    let n = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && rail(dx, dy)) { half(dx, dy); n++; }
    if (!n) { half(1, 0); half(-1, 0); }
  }

  /** Pegs where a train is still going to lay track. */
  private drawPlan(u: Unit) {
    const g = this.game, S = g.grid.size;
    for (let k = u.ri!; k < u.route!.length; k++) {
      const i = u.route![k];
      if (!g.grid.occ[i]) this.batches.add('fx:disc', (i % S) + 0.5, g.grid.h((i % S) + 0.5, ((i / S) | 0) + 0.5) + 0.04, ((i / S) | 0) + 0.5, 0, 0.13, 1, 0.13, null, C_PLAN, 'unlit', false);
    }
  }

  /** Engine, the crew's wagon and the carriages follow each other along the route. */
  private drawTrain(u: Unit, x: number, y: number, team: THREE.Color | null, tint: THREE.Color | null, dt: number) {
    const g = this.game, S = g.grid.size, r = u.route!;
    const pt = (k: number): [number, number] => [(r[k] % S) + 0.5, ((r[k] / S) | 0) + 0.5];
    // where on the route is the engine?
    let seg = Math.min(u.ri!, r.length - 1), off = 0, bd = Infinity;
    for (let k = Math.max(1, seg - 2); k <= seg; k++) {
      const [ax, ay] = pt(k - 1), [bx, by] = pt(k), L = Math.hypot(bx - ax, by - ay);
      const t = Math.max(0, Math.min(L, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / L)), d = Math.hypot(ax + ((bx - ax) * t) / L - x, ay + ((by - ay) * t) / L - y);
      if (d < bd - 1e-4) { bd = d; off = t; seg = k; if (d < 0.01) break; }
    }
    // the point `d` tiles ahead of the engine's middle (behind: negative); the first and last stretch go on straight
    const along = (d: number): [number, number] => {
      let k = seg, t = off + d;
      for (;;) {
        const [ax, ay] = pt(k - 1), [bx, by] = pt(k), L = Math.hypot(bx - ax, by - ay);
        if (t < 0 && k > 1) { k--; const [cx, cy] = pt(k - 1), [ex, ey] = pt(k); t += Math.hypot(ex - cx, ey - cy); continue; }
        if (t > L && k < r.length - 1) { t -= L; k++; continue; }
        return [ax + ((bx - ax) * t) / L, ay + ((by - ay) * t) / L];
      }
    };
    const goods = u.cargo!.some((id) => { const c = g.units.get(id); return !!c && unitDef(c.t).cls.includes('trade'); });
    const cars: [string, number][] = [['', 0], ['crew', -1.27], [goods ? 'goods' : 'coach', -2.2], [goods ? 'goods' : 'coach', -3.12]];
    for (const [part, d] of cars) {
      const [fx, fy] = along(d + 0.32), [bx, by] = along(d - 0.32), hf = this.bedY(fx, fy), hb = this.bedY(bx, by);
      this.batches.add(`u:train:${u.dead === undefined ? 'idle' : 'dead'}:${part}`, (fx + bx) / 2, (hf + hb) / 2 + 0.005, (fy + by) / 2, -Math.atan2(fy - by, fx - bx), 1, 1, 1, team, tint, 'lit', true, 0, Math.atan2(hf - hb, Math.hypot(fx - bx, fy - by)));
      if (!part && u.dead === undefined && this.quality !== 'low' && Math.random() < dt * 5) {
        this.particles.push({ key: 'fx:puff', mat: 'lit', x: fx * 1.3 - bx * 0.3, y: hf + 0.95, z: fy * 1.3 - by * 0.3, vx: 0.12, vy: 0.5, vz: 0.05, g: -0.05, life: 2.2, max: 2.2, s0: 0.08, s1: 0.34, c0: new THREE.Color('#77736f'), rot: 0, spin: 0 });
      }
    }
  }

  buildingKey(b: Building) {
    const age = this.game.players[b.o]?.age ?? 1;
    const tier = Math.max(1, Math.min(6, age));
    const civ = this.game.players[b.o]?.civ;
    const reg = civ ? CIV_STYLE[civ] : 'w';
    const v = b.t === 'house' ? b.id % 3 : b.t === 'train_station' && this.game.trainAt(b) ? 1 : 0; // its train is out on the line
    if (reg !== 'w') return `b:${b.t}:${tier}:${v}:${reg}`;
    return b.t === 'house' || v ? `b:${b.t}:${tier}:${v}` : `b:${b.t}:${tier}`;
  }

  unitKey(u: Unit, alpha: number): string {
    const d = unitDef(u.t);
    const g = this.game;
    let pose = 'idle';
    if (u.dead !== undefined) pose = 'dead';
    else if (u.anim === 'walk') {
      const rate = d.speed > 1.2 ? 7 : 5.5;
      pose = Math.floor(this.time * rate + u.id * 0.37) % 2 ? 'walk1' : 'walk2';
    } else if (u.anim === 'attack') {
      const since = g.time - (u.swing ?? -99);
      const st = u.o > 0 ? unitStats(g.players[u.o], u.t).reload : d.reload;
      if (since < 0.3) pose = 'atk2';
      else if (since > st - 0.6) pose = 'atk1';
      else pose = d.range > 0 ? 'atk1' : 'idle';
    } else if (u.anim === 'work') {
      pose = Math.floor(this.time * 2.2 + u.id * 0.3) % 2 ? 'work1' : 'work2';
    }
    void alpha;
    let variant = '';
    if (u.t === 'villager') {
      const carry = u.ca > 0.5 && u.anim === 'walk' ? (u.ct === 'food' ? 'food' : u.ct ?? 'none') : 'none';
      let gk: string = u.gk ?? 'none';
      if (u.task?.k === 'build' || u.task?.k === 'repair') gk = 'build';
      else if (!u.task) gk = carry !== 'none' ? (u.gk ?? 'none') : 'none';
      variant = `${gk}|${carry}|${u.fem ? 'f' : 'm'}`;
      if (pose === 'work1' || pose === 'work2') {
        if (gk === 'none') pose = 'idle';
      }
    } else if (u.t === 'monk') variant = u.relic ? 'relic' : '';
    else if (u.t === 'trebuchet') variant = u.packed ? 'packed' : 'deployed';
    const reg = unitDef(u.t).cls.includes('ship') ? CIV_STYLE[g.players[u.o]?.civ] : undefined;
    return reg && reg !== 'w' ? `u:${u.t}:${pose}:${variant}:${reg}` : `u:${u.t}:${pose}:${variant}`;
  }

  // ------------------------------------------------------------------ skeletal animation selection

  private walkPh = new Map<number, { ph: number; x: number; y: number }>();
  private animState = new Map<number, { clip: number; mclip: number; t: number; pclip: number; pt: number; pmclip: number; at: number }>();

  /** Rigged model key for a unit (villagers come in several looks). */
  rigKey(u: Unit) {
    // realistic characters swap to a lighter model beyond close-up zoom (or always on low quality)
    const lod = this.realism && (this.zoom > (this.quality === 'high' ? 13 : 9.5) || this.quality === 'low') ? '@1' : '';
    const civ = this.game.players[u.o]?.civ;
    const reg = civ && CIV_STYLE[civ] !== 'w' ? `:${CIV_STYLE[civ]}` : '';
    if (u.t === 'villager') return `r:villager:${u.fem ? 'f' : 'm'}${lod}${reg}`;
    return `r:${u.t}:${lod}${reg}`;
  }

  private animFor(u: Unit, x: number, y: number) {
    const g = this.game;
    const d = unitDef(u.t);
    const mounted = MOUNTED.has(u.t);
    const quad = QUADS.has(u.t);
    const idPh = (u.id * 0.6180339) % 1;
    let clip: number = CLIP.IDLE, t = this.time * 0.22 + idPh;
    let mclip: number = QCLIP.IDLE, mt = this.time * 0.35 + idPh;
    let s0 = 0, s1 = 0, roll = 0, sink = 0;
    // walk phase follows the distance actually travelled, so feet never slide
    let w = this.walkPh.get(u.id);
    if (!w) { w = { ph: idPh, x, y }; this.walkPh.set(u.id, w); }
    const moved = Math.hypot(x - w.x, y - w.y);
    w.x = x; w.y = y;
    const speed = u.o > 0 ? unitStats(g.players[u.o], u.t).speed : d.speed;
    const gallop = (mounted || quad) && speed > 1.15 && u.t !== 'war_elephant' && u.t !== 'trade_cart';
    const stride = quad ? (u.t === 'sheep' ? 0.32 : gallop ? 0.9 : 0.5) : mounted ? (u.t === 'war_elephant' ? 1.2 : gallop ? 1.5 : 0.8) : 0.62;
    if (moved < 1) w.ph += moved / stride;
    // villager tool & load
    if (u.t === 'villager') {
      const job = u.task?.k === 'build' || u.task?.k === 'repair' ? 'build' : u.gk;
      s0 = job === 'wood' ? TAG.AXE : job === 'gold' || job === 'stone' ? TAG.PICK : job === 'farm' ? TAG.HOE : job === 'build' ? TAG.HAMMER
        : job === 'hunt' || job === 'sheep' ? (u.anim === 'attack' ? TAG.SPEAR : TAG.KNIFE) : job === 'fish' ? TAG.ROD : job === 'forage' ? TAG.BASKET : 0;
      if (u.ca > 0.5 && u.ct) s1 = u.ct === 'wood' ? TAG.C_WOOD : u.ct === 'gold' ? TAG.C_GOLD : u.ct === 'stone' ? TAG.C_STONE : TAG.C_FOOD;
    }
    if (u.t === 'trade_cart' && u.ca > 0.5 && u.ct) s1 = u.ct === 'wood' ? TAG.C_WOOD : u.ct === 'gold' ? TAG.C_GOLD : u.ct === 'stone' ? TAG.C_STONE : TAG.C_FOOD;
    if (u.t === 'monk' && u.relic) s1 = TAG.RELIC;
    if (u.dead !== undefined) {
      clip = quad ? QCLIP.DEAD : CLIP.DEAD;
      mclip = QCLIP.DEAD;
      const k = Math.min(1, u.dead / 0.5);
      roll = (u.id % 2 ? 1 : -1) * k * k * 1.45;
      sink = (quad || mounted ? 0.05 : 0.02) * k + Math.max(0, u.dead - 10) * 0.06 * (u.food === undefined ? 1 : 0);
    } else if (u.anim === 'walk') {
      if (quad) { clip = gallop ? QCLIP.GALLOP : QCLIP.WALK; t = w.ph; }
      else {
        clip = mounted ? CLIP.IDLE : s1 && s1 !== TAG.RELIC ? CLIP.CARRY : CLIP.WALK;
        t = mounted ? this.time * 0.3 + idPh : w.ph;
        mclip = gallop ? QCLIP.GALLOP : QCLIP.WALK;
        mt = w.ph;
      }
    } else if (u.anim === 'attack') {
      const since = g.time - (u.swing ?? -99);
      const reload = u.o > 0 ? unitStats(g.players[u.o], u.t).reload : d.reload;
      const dur = Math.max(0.35, Math.min(0.95, reload * 0.8));
      if (quad) { if (since < dur) { clip = QCLIP.ATTACK; t = since / dur; } }
      else if (since < dur) { clip = this.attackClip(u); t = since / dur; }
      else clip = CLIP.READY;
    } else if (u.anim === 'work') {
      if (u.t === 'monk') { clip = u.task?.k === 'heal' ? CLIP.HEAL : CLIP.PRAY; t = this.time * 0.5 + idPh; }
      else {
        const job = u.task?.k === 'build' || u.task?.k === 'repair' ? 'build' : u.gk;
        if (job === 'wood' || job === 'gold' || job === 'stone') { clip = CLIP.CHOP; t = this.time * 0.85 + idPh; }
        else if (job === 'farm') { clip = CLIP.HOE; t = this.time * 0.55 + idPh; }
        else if (job === 'build') { clip = CLIP.HAMMER; t = this.time * 1.3 + idPh; }
        else { clip = CLIP.FORAGE; t = this.time * 0.9 + idPh; }
      }
    }
    if (this.walkPh.size > 4000) this.walkPh.clear();
    // cross-fade between clips so state changes never pop
    let st = this.animState.get(u.id);
    if (!st) { st = { clip, mclip, t, pclip: clip, pt: t, pmclip: mclip, at: -99 }; this.animState.set(u.id, st); }
    if (st.clip !== clip || st.mclip !== mclip) {
      st.pclip = st.clip; st.pt = st.t; st.pmclip = st.mclip; st.at = this.time;
      st.clip = clip; st.mclip = mclip;
    }
    st.t = t;
    const fast = clip === CLIP.SWING || clip === CLIP.THRUST || clip === CLIP.THROW || clip === CLIP.DEAD || (quad && clip === QCLIP.ATTACK);
    const k = Math.min(1, (this.time - st.at) / (fast ? 0.09 : 0.24));
    const blend = k * k * (3 - 2 * k);
    if (this.animState.size > 4000) this.animState.clear();
    return { key: this.rigKey(u), clip, t, mclip, mt, s0, s1, roll, sink, pclip: st.pclip, pt: st.pt, pmclip: st.pmclip, blend };
  }

  private attackClip(u: Unit): number {
    const d = unitDef(u.t);
    if (u.t === 'villager') return u.gk === 'hunt' ? CLIP.THROW : CLIP.SWING;
    if (u.t === 'monk') return CLIP.PRAY;
    if (d.proj === 'axe' || u.t === 'skirmisher' || u.t === 'elite_skirmisher') return CLIP.THROW;
    if (d.proj === 'arrow' && !['crossbowman', 'arbalester'].includes(u.t)) return CLIP.BOW;
    if (d.proj === 'arrow' || d.proj === 'bolt' || d.proj === 'bullet') return CLIP.AIM;
    if (d.cls.includes('spear') || ['cavalier', 'paladin', 'cataphract', 'war_elephant'].includes(u.t)) return CLIP.THRUST;
    return CLIP.SWING;
  }

  /** Portrait / button icon for a unit type. */
  unitIcon(t: string, color: string, size = 96, variant = '') {
    if (RIGGED.has(t)) return this.icon(t === 'villager' ? `r:villager:${variant || 'm'}` : `r:${t}:`, color, size);
    return this.icon(`u:${t}:idle:${t === 'trebuchet' ? 'packed' : ''}`, color, size);
  }

  // ------------------------------------------------------------------ events → particles

  handleEvent(e: GameEvent) {
    if (e.x === undefined || e.y === undefined) return;
    const g = this.game;
    if (!g.isVisible(e.x, e.y)) return;
    const h = g.grid.h(e.x, e.y);
    switch (e.k) {
      case 'hit':
        if (e.t === 'stone' || e.t === 'cannon') {
          for (let i = 0; i < 8; i++) this.puff(e.x, h + 0.1, e.y, '#9a8a74', 0.5, 0.25, 1.2);
          for (let i = 0; i < 6; i++) this.spark(e.x, h + 0.2, e.y, '#ffb347', 0.5);
        } else if (e.t === 'mine') {
          for (let i = 0; i < 24; i++) this.puff(e.x + Math.random() - 0.5, WATER_Y + Math.random() * 1.4, e.y + Math.random() - 0.5, '#dfeaec', 1.1, 0.5, 1.4);
          for (let i = 0; i < 12; i++) this.spark(e.x, WATER_Y + 0.2, e.y, '#ffb347', 0.6);
        } else if (e.t === 'melee') {
          if (Math.random() < 0.5) this.spark(e.x, h + 0.35, e.y, '#fff2b0', 0.25);
        }
        break;
      case 'death':
        for (let i = 0; i < 4; i++) this.puff(e.x, h + 0.1, e.y, '#b8a888', 0.4, 0.15, 0.6);
        break;
      case 'collapse': {
        const s = buildingDef(e.t as BuildingKey)?.size ?? 2;
        for (let i = 0; i < 10 + s * 8; i++) this.puff(e.x + (Math.random() - 0.5) * s, h + Math.random() * s * 0.4, e.y + (Math.random() - 0.5) * s, '#a08f78', 0.9 + s * 0.2, 0.4 + s * 0.15, 2.2);
        for (let i = 0; i < s * 6; i++) this.chunk(e.x, h + 0.5, e.y);
        break;
      }
      case 'built':
        break;
      case 'convert':
        for (let i = 0; i < 12; i++) this.spark(e.x, h + 0.4, e.y, '#ffe68a', 0.9, 'add');
        break;
      case 'fire':
        if (e.t === 'cannon' || e.t === 'bullet') for (let i = 0; i < 3; i++) this.puff(e.x, h + (e.h ?? 0.4), e.y, '#e0e0e0', 0.35, 0.1, 0.8);
        break;
    }
  }

  private puff(x: number, y: number, z: number, col: string, s1: number, s0: number, life: number) {
    this.particles.push({
      key: 'fx:puff', mat: 'lit', x, y, z,
      vx: (Math.random() - 0.5) * 0.8, vy: 0.4 + Math.random() * 0.6, vz: (Math.random() - 0.5) * 0.8, g: -0.2,
      life, max: life, s0: s0 * 0.5, s1: s1 * 0.5, c0: new THREE.Color(col), rot: 0, spin: 0,
    });
  }

  private spark(x: number, y: number, z: number, col: string, life: number, mat: MatKind = 'add') {
    this.particles.push({
      key: 'fx:spark', mat, x, y, z,
      vx: (Math.random() - 0.5) * 3, vy: 1 + Math.random() * 2, vz: (Math.random() - 0.5) * 3, g: 6,
      life, max: life, s0: 0.5, s1: 0.1, c0: new THREE.Color(col), rot: Math.random() * 6, spin: 8,
    });
  }

  private chunk(x: number, y: number, z: number) {
    this.particles.push({
      key: 'fx:chunk', mat: 'lit', x, y, z,
      vx: (Math.random() - 0.5) * 4, vy: 2 + Math.random() * 3, vz: (Math.random() - 0.5) * 4, g: 9,
      life: 1.2, max: 1.2, s0: 1.2, s1: 0.8, c0: new THREE.Color('#8a7a6a'), rot: Math.random() * 6, spin: 6,
    });
  }

  private flame(x: number, y: number, z: number, size: number) {
    this.particles.push({
      key: 'fx:flame', mat: 'add', x: x + (Math.random() - 0.5) * size, y, z: z + (Math.random() - 0.5) * size,
      vx: 0, vy: 0.8 + Math.random() * 0.5, vz: 0, g: -0.5,
      life: 0.7, max: 0.7, s0: 0.35 * size, s1: 0.05, c0: new THREE.Color('#ff9a3a'), c1: new THREE.Color('#401000'), rot: Math.random() * 6, spin: 2,
    });
    if (Math.random() < 0.35) this.particles.push({
      key: 'fx:puff', mat: 'lit', x, y: y + 0.4, z,
      vx: 0.15, vy: 0.6, vz: 0.1, g: -0.1, life: 2.2, max: 2.2, s0: 0.1, s1: 0.45 * size, c0: new THREE.Color('#3a3a3a'), rot: 0, spin: 0,
    });
  }

  // ------------------------------------------------------------------ main render

  render(alpha: number, dt: number) {
    this.time += dt;
    const g = this.game;
    const B = this.batches;
    const b = this.bounds;
    const inView = (x: number, y: number) => x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1;
    this.terrain.animate(this.time);
    this.wind.value = this.time;
    this.fog.cloudT.value = this.time;
    this.applySky();
    this.precipitation.update(this.sky, this.time, this.tx, g.grid.h(this.tx, this.tz), this.tz, this.zoom, this.width / this.height, this.height, DROPS[this.quality]);
    if (this.lastFog !== g.visVersion) {
      this.lastFog = g.visVersion;
      this.terrain.updateFog(g.explored, g.visible, this.wornTiles(), this.lampsOn ? this.lamps() : []);
    }
    B.begin();
    const sel = this.view.selection;

    // decorations
    const S = g.grid.size, explored = g.explored;
    for (const d of this.terrain.decosIn(b.x0, b.y0, b.x1, b.y1)) {
      if (!inView(d.x, d.y)) continue;
      const i = Math.floor(d.y) * S + Math.floor(d.x);
      if (g.grid.occ[i] || !explored[i]) continue;
      if (d.hi && (!this.realism || this.quality !== 'high')) continue;
      if (this.realism && this.quality === 'low' && i % 3 !== 0) continue;
      if (this.realism && this.quality !== 'high' && this.zoom > 14 && d.t === 'grass' && i % 2) continue;
      B.add(`d:${d.t}:${d.v}`, d.x, g.grid.h(d.x, d.y), d.y, d.rot, d.s, d.s, d.s, null, null, 'lit', false);
    }

    // resources: look at the tiles in view, not at every tree of the map
    const nx0 = Math.max(0, Math.floor(b.x0)), nx1 = Math.min(S - 1, Math.floor(b.x1)), ny1 = Math.min(S - 1, Math.floor(b.y1));
    for (let ty = Math.max(0, Math.floor(b.y0)); ty <= ny1; ty++) for (let tx = nx0; tx <= nx1; tx++) {
      const id = g.grid.occ[ty * S + tx];
      const n = id ? g.nodes.get(id) : undefined;
      if (!n || !inView(n.x + 0.5, n.y + 0.5) || !g.canSee(n)) continue;
      const x = n.x + 0.5, y = n.y + 0.5;
      const h = g.grid.h(x, y);
      if (n.t === 'tree') {
        if (n.amt < n.max) B.add(`n:stump:${n.v % 6}`, x, h, y, n.v);
        else {
          // fuller crowns (more foliage cards) on high quality unless zoomed far out
          const lod = this.realism ? (this.quality === 'high' && this.zoom < 16 ? 0 : 3) : 0;
          B.add(`tree:${n.v % 4}:${this.biome}:${lod}`, x, h, y, 0, 1, 1, 1, null, null, 'lit', true);
        }
      } else if (n.t === 'fish') {
        if (!g.isVisible(x, y) && !g.isExplored(x, y)) continue;
        B.add('n:fish:0', x, WATER_Y, y, this.time * 0.6 + n.v, 1, 1, 1, null, null, 'lit', false);
      } else {
        const f = 0.55 + 0.45 * (n.amt / n.max);
        B.add(`n:${n.t}:${n.v % 5}`, x, h, y, n.v, f, f, f);
      }
    }
    // relics
    for (const r of g.relics.values()) {
      if (r.carrier || r.mon || !inView(r.x, r.y) || !g.canSee(r)) continue;
      const h = g.grid.h(r.x, r.y);
      B.add('n:relic:0', r.x, h, r.y, 0.3);
      if (Math.random() < dt * 3) this.spark(r.x + (Math.random() - 0.5) * 0.4, h + 0.4, r.y + (Math.random() - 0.5) * 0.4, '#ffe68a', 0.8);
    }

    // farm fields sit level on their highest corner: farmers walk on the field, not under it
    this.farmY.clear();
    for (const bl of g.buildings.values()) {
      if (bl.t !== 'farm' || !inView(bl.x + 1.5, bl.y + 1.5)) continue;
      const s = g.bsize(bl), fp = this.farmPlane(bl.x, bl.y, s);
      for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) {
        this.farmY.set((bl.y + j) * g.grid.size + bl.x + i, { y: fp.y + 0.04, cx: bl.x + s / 2, cy: bl.y + s / 2, ax: fp.ax, az: fp.az });
      }
    }
    // buildings
    for (const bl of g.buildings.values()) {
      const s = g.bsize(bl);
      const [cx, cy] = g.bcenter(bl);
      if (!inView(cx, cy) || !g.canSee(bl)) continue;
      if (bl.t === 'rail_track') { this.drawTrack(bl); if (!sel.has(bl.id)) continue; }
      const def = buildingDef(bl.t);
      const team = this.teamColors[bl.o];
      const h = def.water ? WATER_Y : this.buildingBaseY(bl.t, bl.x, bl.y, s);
      const tilt = bl.t === 'farm' ? this.farmPlane(bl.x, bl.y, s) : null;
      const pitch = tilt?.pitch ?? 0, roll = tilt?.roll ?? 0;
      const yaw = bl.t === 'gate' || bl.t === 'palisade_gate' ? this.gateYaw(bl.x, bl.y) : 0;
      const flash = this.view.flashIds.get(bl.id);
      const tint = flash && flash > this.time ? C_FLASH : null;
      const key = this.buildingKey(bl);
      if (!bl.done) {
        B.add(`found:${s}`, cx, h, cy, 0, 1, 1, 1, team, null, 'lit', false, pitch, roll);
        if (bl.prog > 0) {
          const m = getModel(key, this.realism);
          B.add(key, cx, h, cy, yaw, 1, Math.max(0.04, bl.prog), 1, team, tint, 'lit', true, pitch, roll);
          if (bl.t !== 'farm' && !def.wall) B.add(`scaffold:${s}:${Math.max(0.6, Math.round(m.height * Math.min(1, bl.prog + 0.2) * 2) / 2)}`, cx, h, cy, 0, 1, 1, 1, null, null, 'lit', false);
        }
      } else {
        if (bl.t !== 'rail_track') B.add(key, cx, h, cy, yaw, 1, 1, 1, team, tint, 'lit', true, pitch, roll);
        if (bl.t === 'farm') {
          const maxF = 175 + 425;
          const f = Math.max(0.15, Math.min(1, (bl.food ?? 0) / Math.min(maxF, Math.max(175, bl.food ?? 0) + 1) + 0.25));
          tmpC.set('#7fbf3f').lerp(new THREE.Color('#e0c050'), 1 - Math.min(1, (bl.food ?? 0) / 300));
          B.add('fx:cropRow', cx, h + 0.06, cy, 0, 1, f, 1, null, tmpC, 'lit', false, pitch, roll);
        }
        // damage fire
        const maxHp = buildingStats(g.players[bl.o], bl.t).hp;
        const frac = bl.hp / maxHp;
        if (frac < 0.66 && !def.wall && bl.t !== 'farm' && g.isVisible(cx, cy)) {
          const rate = (1 - frac) * 10 * s;
          if (Math.random() < rate * dt) this.flame(cx, h + getModel(key, this.realism).height * (0.3 + Math.random() * 0.4), cy, s * 0.5);
        }
        const ageQ = bl.q[0];
        if (bl.t === 'town_center' && ageQ?.tech && TECH_BY_ID[ageQ.tech]?.isAge) this.renovate(bl.id, cx, h, cy, ageQ.t / ageQ.total, team, dt);
        // Industrial Age: coal smoke drifts from every chimney
        const industrial = bl.t === 'factory' || bl.t === 'train_station' || g.players[bl.o].age >= 6;
        if (industrial && this.quality !== 'low' && !(bl.t === 'train_station' && g.trainAt(bl))) for (const [x, y, z, r] of STACKS[bl.t] ?? []) {
          if (Math.random() < dt * 2) this.particles.push({ key: 'fx:puff', mat: 'lit', x: cx + x, y: h + y, z: cy + z, vx: 0.22, vy: 0.45, vz: 0.1, g: -0.05, life: 3.2, max: 3.2, s0: r * 0.7, s1: r * 3, c0: new THREE.Color('#5a5754'), rot: 0, spin: 0 });
        }
        if (bl.t === 'blacksmith' && !industrial && Math.random() < dt * 2) this.particles.push({ key: 'fx:puff', mat: 'lit', x: cx - 0.9, y: h + 2.0, z: cy + 0.35, vx: 0.1, vy: 0.5, vz: 0.05, g: -0.1, life: 2.5, max: 2.5, s0: 0.08, s1: 0.3, c0: new THREE.Color('#8a8a8a'), rot: 0, spin: 0 });
        if (bl.t === 'town_center' && !industrial && Math.random() < dt * 0.6) this.particles.push({ key: 'fx:puff', mat: 'lit', x: cx - 1.2, y: h + 1.8, z: cy - 1.2, vx: 0.1, vy: 0.4, vz: 0.05, g: -0.1, life: 2.5, max: 2.5, s0: 0.06, s1: 0.25, c0: new THREE.Color('#9a9a9a'), rot: 0, spin: 0 });
      }
      if (sel.has(bl.id)) {
        B.add('fx:ring', cx, h + 0.05, cy, 0, s * 0.72, 1, s * 0.72, null, this.ringColor(bl.o), 'unlit', false);
        if (bl.rally && bl.o === g.human) {
          B.add('fx:flag', bl.rally.x, g.grid.h(bl.rally.x, bl.rally.y), bl.rally.y, 0, 1, 1, 1, team);
        }
        this.hpBar(cx, h + Math.min(getModel(key, this.realism).height + 0.3, 4.2), cy, bl.hp / buildingStats(g.players[bl.o], bl.t).hp, s * 0.5, bl.done ? null : bl.prog);
      }
    }
    // rubble
    g.rubble = g.rubble.filter((r) => g.time - r.t < 60);
    for (const r of g.rubble) {
      const cx = r.x + r.size / 2, cy = r.y + r.size / 2;
      if (!inView(cx, cy) || !g.isExplored(cx, cy)) continue;
      const sink = Math.max(0, (g.time - r.t - 50) * 0.02);
      B.add(`rubble:${r.size}`, cx, g.grid.h(cx, cy) - sink, cy, 0, 1, 1, 1, null, null, 'lit', false);
    }

    // naval mines, bobbing with the waves
    for (const m of g.mines.values()) {
      if (!inView(m.x, m.y) || !(g.allied(m.o, g.human) || g.isVisible(m.x, m.y))) continue;
      B.add('fx:mine', m.x, WATER_Y + Math.sin(this.time * 1.4 + m.id) * 0.012, m.y, m.id, 1, 1, 1, null, null, 'lit', false);
    }

    // units
    for (const u of g.units.values()) {
      // archers garrisoned on a wall stand on its walkway; everything else inside is hidden
      const wall = u.inside ? g.buildings.get(u.inside) : undefined;
      if (u.inside && !(wall && buildingDef(wall.t).wall)) continue;
      const [x, y] = this.unitRenderPos(u, alpha);
      if (u.t === 'train' && u.route && g.allied(u.o, g.human) && u.dead === undefined) this.drawPlan(u);
      if (!inView(x, y)) continue;
      if (wall ? !(g.allied(u.o, g.human) || g.isVisible(x, y)) : !g.canSee(u)) continue;
      const d = unitDef(u.t);
      let h = wall ? this.buildingBaseY(wall.t, wall.x, wall.y, 1) + WALL_TOP : this.unitY(u, x, y);
      if (u.dead !== undefined && u.food === undefined) h -= Math.max(0, u.dead - 10) * 0.06;
      const team = u.o > 0 ? this.teamColors[u.o] : null;
      const tint = u.flash && u.flash > 0 ? C_FLASH : null;
      let key: string;
      const scale = this.realism ? (u.t === 'sheep' ? 0.86 : d.cls.includes('animal') ? 0.98 : 1) : (d.naval ? 1 : d.cls.includes('animal') ? 1.05 : 1.1);
      const sc = scale * this.unitScale;
      if (RIGGED.has(u.t)) {
        const an = this.animFor(u, x, y);
        key = an.key;
        B.addRig(key, x, h - an.sink, y, -u.a, sc, team, tint, an.clip, an.t, an.mclip, an.mt, an.s0, an.s1, an.roll, u.dead === undefined, an.pclip, an.pt, an.pmclip, an.blend);
      } else if (u.t === 'train' && u.route) {
        key = this.unitKey(u, alpha);
        this.drawTrain(u, x, y, team, tint, dt);
      } else {
        key = this.unitKey(u, alpha);
        let pitch = 0;
        if (d.naval) pitch = Math.sin(this.time * 1.3 + u.id) * 0.04;
        B.add(key, x, h, y, -u.a, sc, sc, sc, team, tint, 'lit', u.dead === undefined, 0, pitch);
      }
      if (!this.realism && u.t === 'sheep' && u.o > 0 && u.dead === undefined) {
        // tinted collar
        B.add('fx:disc', x, h + 0.02, y, 0, 0.12, 1, 0.12, null, team, 'unlit', false);
      }
      if (u.relic) {
        if (Math.random() < dt * 2) this.spark(x, h + 0.7, y, '#ffe68a', 0.7);
      }
      if (u.dead !== undefined) continue;
      if (sel.has(u.id) || this.view.hover === u.id) {
        const r = d.radius * 1.8 + 0.1;
        B.add('fx:ring', x, h + 0.03, y, 0, r, 1, r, null, this.ringColor(u.o), 'unlit', false);
      }
      const maxHp = u.o > 0 ? unitStats(g.players[u.o], u.t).hp : d.hp;
      const recent = u.hitT !== undefined && g.time - u.hitT < 3;
      if ((sel.has(u.id) || recent) && !d.cls.includes('animal') || (recent && u.o === 0 && u.t !== 'sheep')) {
        const top = getModel(key, this.realism).height * sc;
        this.hpBar(x, h + top + 0.18, y, u.hp / maxHp, d.radius > 0.4 ? 0.5 : 0.32, null);
      }
    }

    // projectiles
    for (const p of g.projectiles) {
      if (p.t < 0) continue;
      const t = Math.min(1, (p.t + alpha * this.alphaSpan) / p.dur);
      const x = p.sx + (p.tx - p.sx) * t;
      const y = p.sy + (p.ty - p.sy) * t;
      if (!inView(x, y) || !g.isVisible(x, y)) continue;
      const dist = Math.hypot(p.tx - p.sx, p.ty - p.sy);
      const arcH = p.arc * dist;
      const z = p.sz + (p.tz - p.sz) * t + arcH * 4 * t * (1 - t);
      const dz = (p.tz - p.sz) + arcH * 4 * (1 - 2 * t);
      const yaw = -Math.atan2(p.ty - p.sy, p.tx - p.sx);
      const pitch = Math.atan2(dz, Math.max(0.01, dist));
      const key = 'fx:' + (p.kind === 'fire' ? 'fire' : p.kind);
      B.add(key, x, z, y, yaw, 1, 1, 1, null, null, p.kind === 'fire' || p.kind === 'bullet' ? 'add' : 'lit', false, 0, pitch);
    }

    // particles
    const keep: Particle[] = [];
    for (const p of this.particles) {
      p.life -= dt;
      if (p.life <= 0) continue;
      p.vy -= p.g * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      p.rot += p.spin * dt;
      const k = 1 - p.life / p.max;
      const s = p.s0 + (p.s1 - p.s0) * k;
      let c = p.c0;
      if (p.c1) { tmpC.copy(p.c0).lerp(p.c1, k); c = tmpC; }
      if (p.mat === 'add') { tmpC.copy(c).multiplyScalar(1 - k); c = tmpC; }
      if (inView(p.x, p.z)) B.add(p.key, p.x, p.y, p.z, p.rot, s, s, s, null, c, p.mat, false);
      keep.push(p);
    }
    this.particles = keep.length > 1500 ? keep.slice(keep.length - 1500) : keep;

    // move markers
    this.view.markers = this.view.markers.filter((m) => this.time - m.t < 0.8);
    for (const m of this.view.markers) {
      const k = (this.time - m.t) / 0.8;
      tmpC.set(m.color).multiplyScalar(1 - k * 0.6);
      B.add('fx:marker', m.x, g.grid.h(m.x, m.y) + 0.05, m.y, 0, 1.4 - k * 0.8, 1, 1.4 - k * 0.8, null, tmpC, 'unlit', false);
    }

    // placement ghost
    const gh = this.view.ghost;
    if (gh) {
      const def = buildingDef(gh.type);
      const tiles = gh.tiles ?? [[gh.x, gh.y]];
      for (const [tx, ty] of tiles) {
        const cx = tx + def.size / 2, cy = ty + def.size / 2;
        const ok = gh.tiles ? g.canPlace(g.human, gh.type, tx, ty) : gh.ok;
        const h = def.water ? WATER_Y : this.buildingBaseY(gh.type, tx, ty, def.size);
        const tilt = gh.type === 'farm' ? this.farmPlane(tx, ty, def.size) : null;
        const yaw = gh.type === 'gate' || gh.type === 'palisade_gate' ? this.gateYaw(tx, ty) : 0;
        B.add(`b:${gh.type}:${g.players[g.human].age}:0:${CIV_STYLE[g.players[g.human].civ] ?? 'w'}`, cx, h, cy, yaw, 1, 1, 1, null, ok ? C_GHOST_OK : C_GHOST_BAD, 'ghost', false, tilt?.pitch ?? 0, tilt?.roll ?? 0);
        B.add('fx:tile', cx, h + 0.04, cy, 0, def.size, 1, def.size, null, ok ? C_GHOST_OK : C_GHOST_BAD, 'ghost', false);
      }
    }

    B.end();
    if (this.terrain.realisticWater && this.terrain.waterInView(b.x0, b.y0, b.x1, b.y1)) {
      const falling = this.precipitation.mesh.visible;
      this.precipitation.mesh.visible = false;
      this.terrain.realisticWater.reflect(this.gl, this.scene, this.camera, this.quality);
      this.precipitation.mesh.visible = falling;
    }
    // medium: shadows every other frame; the eye doesn't notice, tablets save a sixth of the frame
    this.gl.shadowMap.autoUpdate = this.quality === 'high';
    if (this.quality === 'medium' && this.frameNo++ % 2 === 0) this.gl.shadowMap.needsUpdate = true;
    this.gl.render(this.scene, this.camera);
  }

  private ringColor(o: number) {
    const g = this.game;
    if (o === g.human) return C_SEL;
    if (o === 0) return C_NEUTRAL;
    return g.allied(o, g.human) ? C_ALLY : C_ENEMY;
  }

  /** Ground height a building stands at. Buildings with a yard sit on the highest point of their footprint
   *  so no hillside cuts through them; their deep stone foundation shows on the downhill side (as in AoE4).
   *  Farms lie tilted along the slope (see farmPlane). Walls and gates follow the lowest point instead so they never float. */
  buildingBaseY(t: BuildingKey, x: number, y: number, s: number) {
    const g = this.game, d = buildingDef(t);
    if (t === 'farm') return this.farmPlane(x, y, s).y;
    const flat = !!d.wall;
    let h = flat ? Infinity : -Infinity;
    for (let i = 0; i <= 2; i++) for (let j = 0; j <= 2; j++) {
      const v = g.grid.h(x + (s * i) / 2, y + (s * j) / 2);
      h = flat ? Math.min(h, v) : Math.max(h, v);
    }
    return h + 0.02;
  }

  /** Gates are modelled for a wall running north–south (passage east–west). Turn them a quarter when the
   *  wall they sit in runs east–west, i.e. there is wall to the left or right but none above or below. */
  gateYaw(x: number, y: number) {
    const g = this.game.grid, S = g.size;
    const wallAt = (tx: number, ty: number) => {
      if (!g.inb(tx, ty)) return false;
      const b = this.game.buildings.get(g.occ[ty * S + tx]);
      return !!b && (!!buildingDef(b.t).wall || !!buildingDef(b.t).gate);
    };
    const ew = +wallAt(x - 1, y) + +wallAt(x + 1, y), ns = +wallAt(x, y - 1) + +wallAt(x, y + 1);
    return ew > ns ? Math.PI / 2 : 0;
  }

  /** A farm field follows the hillside: the plane that best fits its footprint, raised just enough that no
   *  ground pokes through. y is the height at its centre, ax/az the rise per tile along x/z. */
  farmPlane(x: number, y: number, s: number) {
    const g = this.game, step = s / 2;
    const v: number[] = [];
    let c = 0, ax = 0, az = 0;
    for (let j = 0; j <= 2; j++) for (let i = 0; i <= 2; i++) {
      const h = g.grid.h(x + step * i, y + step * j);
      v.push(h); c += h / 9; ax += ((i - 1) * h) / (6 * step); az += ((j - 1) * h) / (6 * step);
    }
    let lift = 0;
    for (let j = 0; j <= 2; j++) for (let i = 0; i <= 2; i++) lift = Math.max(lift, v[j * 3 + i] - (c + ax * (i - 1) * step + az * (j - 1) * step));
    return { y: c + lift + 0.02, ax, az, pitch: -Math.atan(az), roll: Math.atan(ax) };
  }

  /** Town centre advancing an age: scaffolding, a working crane hoisting stone, dust and a gold progress bar. */
  private renovate(id: number, cx: number, h: number, cy: number, prog: number, team: THREE.Color | null, dt: number) {
    const B = this.batches;
    B.add('renov:main', cx, h, cy, 0, 1, 1, 1, team, null, 'lit', true);
    const mx = cx + RENOV_MAST.x, my = h + RENOV_MAST.y, mz = cy + RENOV_MAST.z;
    const yaw = 0.7 + Math.sin(this.time * 0.3 + id) * 0.9;
    B.add('renov:jib', mx, my, mz, yaw, 1, 1, 1, null, null, 'lit', true);
    const tx = mx + Math.cos(yaw) * 1.15, tz = mz - Math.sin(yaw) * 1.15;
    // hoist cycle: the block rises from the yard to the jib and is lowered again
    const ph = (this.time * 0.18 + id * 0.37) % 1;
    const lift = ph < 0.5 ? ph * 2 : 2 - ph * 2;
    const ly = h + 0.15 + lift * (RENOV_MAST.y - 0.75);
    B.add('renov:load', tx, ly, tz, yaw, 1, 1, 1, null, null, 'lit', true);
    const top = my - 0.06, len = Math.max(0.05, top - (ly + 0.22));
    B.add('renov:rope', tx, ly + 0.22, tz, 0, 1, len, 1, null, null, 'lit', false);
    if (Math.random() < dt * 0.9) {
      const a = Math.random() * Math.PI * 2;
      this.particles.push({ key: 'fx:puff', mat: 'lit', x: cx - 0.35 + Math.cos(a) * 1.5, y: h + 0.3 + Math.random() * 1.6, z: cy - 0.4 + Math.sin(a) * 1.0, vx: (Math.random() - 0.5) * 0.2, vy: 0.25, vz: (Math.random() - 0.5) * 0.2, g: -0.05, life: 1.6, max: 1.6, s0: 0.05, s1: 0.22, c0: C_DUST.clone(), rot: 0, spin: 0 });
    }
    this.hpBar(cx, h + 4.15, cy, 1, 1.6, prog, C_AGEUP);
  }

  private hpBar(x: number, y: number, z: number, frac: number, w: number, prog: number | null, progColor = C_PROG) {
    const B = this.batches;
    const q = this.camera.quaternion;
    const hgt = Math.max(0.05, this.zoom * 0.0045);
    const ww = Math.max(w, this.zoom * 0.02);
    tmpS.set(ww + 0.03, hgt + 0.03, 1);
    tmpM.compose(tmpV.set(x, y, z), q, tmpS);
    B.addMatrix('fx:quad', tmpM, null, C_HPBG, 'overlay', false);
    const f = Math.max(0, Math.min(1, prog ?? frac));
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
    tmpS.set(ww * f, hgt, 1);
    tmpM.compose(tmpV.set(x - right.x * ww * (1 - f) / 2, y - right.y * ww * (1 - f) / 2 + 0.001, z - right.z * ww * (1 - f) / 2), q, tmpS);
    const col = prog !== null ? progColor : frac > 0.5 ? C_HP : frac > 0.25 ? C_HPLOW : C_HPCRIT;
    B.addMatrix('fx:quad', tmpM, null, col, 'overlay', false);
  }

  flash(id: number) {
    this.view.flashIds.set(id, this.time + 0.15);
  }

  // ------------------------------------------------------------------ icons

  /** Render a model to a small image (used for UI buttons and portraits). */
  icon(key: string, color: string, size = 96): string {
    const real = this.realism && this.assetsReady && !!this.realismAssets;
    const ck = key + '|' + color + '|' + size + (real ? '|hd' : '');
    const hit = this.iconCache.get(ck);
    if (hit) return hit;
    if (!this.iconRT || this.iconRT.width !== size) {
      this.iconRT?.dispose();
      this.iconRT = new THREE.WebGLRenderTarget(size, size, { colorSpace: THREE.SRGBColorSpace, samples: 4 });
    }
    // buildings use the detailed geometry in flat painted colours: scan textures turn to noise at button size
    const flatB = real && key.startsWith('b:');
    const m = getModel(key, real, flatB);
    const atlas = real && !flatB ? this.realismAssets!.model : undefined;
    const scene = new THREE.Scene();
    if (atlas) { scene.environment = this.scene.environment; scene.environmentIntensity = 0.7; }
    scene.add(new THREE.HemisphereLight('#ffffff', '#6a5a4a', real ? 1.25 : 1.6));
    const dl = new THREE.DirectionalLight('#fff4e0', real ? 2.4 : 2.6);
    dl.position.set(-2, 4, 3);
    scene.add(dl);
    const plain = () => flatB ? new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0 }) : new THREE.MeshLambertMaterial({ vertexColors: true });
    let mat: THREE.Material = atlas ? makeRealismMaterial(atlas, null) : plain();
    let tmat: THREE.Material = atlas ? makeRealismMaterial(atlas, null) : plain();
    (tmat as THREE.MeshStandardMaterial).color = new THREE.Color(color);
    let base = m.base, team = m.team;
    if (m.rig) {
      const rig = m.rig;
      mat = makeRigMaterial(rig, null, atlas);
      const tm = makeRigMaterial(rig, null, atlas);
      tm.color = new THREE.Color(color);
      tmat = tm;
      const prep = (g: THREE.BufferGeometry) => {
        const c = new THREE.BufferGeometry();
        for (const k of ['position', 'normal', 'color', 'aBone', 'aTag', 'uv', 'aSurface']) if (g.getAttribute(k)) c.setAttribute(k, g.getAttribute(k));
        const n = g.getAttribute('position').count;
        const an = new Float32Array(n * 4), sh = new Float32Array(n * 2);
        const armed = rig.style > 0 || rig.mounted;
        for (let i = 0; i < n; i++) {
          an[i * 4] = rig.quad ? QCLIP.IDLE : armed ? CLIP.READY : CLIP.IDLE;
          an[i * 4 + 2] = QCLIP.IDLE;
          sh[i * 2] = key.includes('villager') ? TAG.HAMMER : 0;
        }
        c.setAttribute('aAnim', new THREE.BufferAttribute(an, 4));
        c.setAttribute('aShow', new THREE.BufferAttribute(sh, 2));
        const ab = new Float32Array(n * 4);
        for (let i = 0; i < n; i++) ab[i * 4 + 3] = 1;
        c.setAttribute('aAnimB', new THREE.BufferAttribute(ab, 4));
        return c;
      };
      base = prep(m.base);
      team = m.team ? prep(m.team) : null;
    }
    const grp = new THREE.Group();
    grp.add(new THREE.Mesh(base, mat));
    if (team) grp.add(new THREE.Mesh(team, tmat));
    grp.rotation.y = -0.6;
    scene.add(grp);
    const box = new THREE.Box3().setFromObject(grp);
    box.min.y = Math.max(box.min.y, -0.05);
    if (m.rig) box.max.y = Math.min(box.max.y, m.height + 0.05);
    // people are framed as portraits (head and shoulders; riders with the horse's head) so they read at
    // button size; long weapons may run off the edge. Buildings crop the corners of their yard.
    const bust = !!m.rig && !m.rig.quad;
    if (bust) box.min.y = box.max.y - (box.max.y - box.min.y) * (m.rig!.mounted ? 0.62 : 0.5);
    const ctr = box.getCenter(new THREE.Vector3());
    const sz = box.getSize(new THREE.Vector3());
    let r = bust ? Math.max(sz.y * 0.62, Math.min(sz.x, sz.z) * 0.42) : Math.max(sz.x * 0.8, sz.y, sz.z * 0.8) * 0.56;
    if (key.startsWith('b:')) r *= /^b:(stone_wall|gate|palisade)/.test(key) ? 1.3 : 0.88;
    const cam = new THREE.OrthographicCamera(-r, r, r, -r, 0.01, 100);
    cam.position.set(ctr.x + 3, ctr.y + (bust ? 1.0 : 2.2), ctr.z + 3);
    cam.lookAt(ctr);
    const prevBg = this.scene.background;
    scene.background = null;
    this.gl.setRenderTarget(this.iconRT);
    this.gl.setClearColor(0x000000, 0);
    this.gl.clear();
    const sh = this.gl.shadowMap.enabled;
    const exposure = this.gl.toneMappingExposure;
    this.gl.shadowMap.enabled = false;
    this.gl.toneMappingExposure = 1.15;
    this.gl.render(scene, cam);
    this.gl.toneMappingExposure = exposure;
    this.gl.shadowMap.enabled = sh;
    const buf = new Uint8Array(size * size * 4);
    this.gl.readRenderTargetPixels(this.iconRT, 0, 0, size, size, buf);
    this.gl.setRenderTarget(null);
    this.scene.background = prevBg;
    const cv = document.createElement('canvas');
    cv.width = cv.height = size;
    const ctx = cv.getContext('2d')!;
    const img = ctx.createImageData(size, size);
    for (let y = 0; y < size; y++) {
      const src = (size - 1 - y) * size * 4;
      img.data.set(buf.subarray(src, src + size * 4), y * size * 4);
    }
    ctx.putImageData(img, 0, 0);
    const url = cv.toDataURL();
    mat.dispose(); tmat.dispose();
    this.iconCache.set(ck, url);
    return url;
  }

  dispose() {
    this.batches.dispose();
    this.terrain.dispose(this.scene);
    this.precipitation.dispose();
    this.iconRT?.dispose();
    for (const material of Object.values(this.mats)) material.dispose();
    this.realismAssets?.dispose();
    this.fog.cloudMap.value?.dispose();
    this.gl.dispose();
  }
}

function makeCloudTexture(): THREE.DataTexture {
  const N = 64;
  const d = new Uint8Array(N * N * 4);
  const rnd = (() => { let s = 7; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; })();
  const base = new Float32Array(N * N).map(() => rnd());
  const at = (x: number, y: number) => base[(((y % N) + N) % N) * N + (((x % N) + N) % N)];
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let v = 0, w = 0;
    for (const [s, a] of [[16, 0.6], [8, 0.3], [4, 0.1]] as const) {
      const fx = x / s, fy = y / s, ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
      const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
      const a00 = at(ix * s, iy * s), a10 = at((ix + 1) * s, iy * s), a01 = at(ix * s, (iy + 1) * s), a11 = at((ix + 1) * s, (iy + 1) * s);
      v += ((a00 * (1 - sx) + a10 * sx) * (1 - sy) + (a01 * (1 - sx) + a11 * sx) * sy) * a;
      w += a;
    }
    const c = Math.round((v / w) * 255);
    const i = (y * N + x) * 4;
    d[i] = d[i + 1] = d[i + 2] = c; d[i + 3] = 255;
  }
  const t = new THREE.DataTexture(d, N, N, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

export { NODE_DEFS };
