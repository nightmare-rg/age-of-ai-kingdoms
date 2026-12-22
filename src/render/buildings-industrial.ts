// Industrial Age (tier 6) buildings: brick, cast iron and glass, tall chimneys, saw-tooth roofs.
// Same conventions as buildings-hd.ts: models face +X, origin at ground centre, footprint ±s/2.

import * as THREE from 'three';
import type { MB, Col } from './mb';
import type { Surface } from './surfaces';
import {
  K, REG, TRI, HEMI, CORNERS, type Region, type Tier, box, boxB, cyl, cylB,
  asianRoof, flatRoof, gableRoof, hipShape, plinth, banner, wallBanner, barrel, crate, sack, cart, hay, woodpile,
} from './buildings-hd';

interface Pal { brick: Col; brickS: Surface; band: Col; roof: Col; roofS: Surface; iron: Col; accent: Col }
/** Western red brick and slate, Nordic dark clinker and copper, Oriental striped sandstone and glazed tile, East Asian grey brick and red iron. */
const PAL: Record<Region, Pal> = {
  w: { brick: '#a3604a', brickS: 'brick', band: '#eadfc6', roof: '#46566a', roofS: 'slate', iron: '#2f4a44', accent: '#d9aa3a' },
  n: { brick: '#74463c', brickS: 'brick', band: '#e9e6de', roof: '#30363e', roofS: 'slate', iron: '#2b3b4a', accent: '#6fae94' },
  o: { brick: '#e2b877', brickS: 'brick', band: '#c4623f', roof: '#2f8fa0', roofS: 'skin', iron: '#1f5f6e', accent: '#d9aa3a' },
  e: { brick: '#8a8f92', brickS: 'brick', band: '#f1ece0', roof: '#3f454b', roofS: 'slate', iron: '#8e2a1e', accent: '#d9aa3a' },
};
const G = { glass: '#a8ccd2', lit: '#ffd27a', black: '#26282b', steel: '#7d868c', coal: '#1f1f22', pave: '#8f897e', rust: '#8a4a2c' };
let P: Pal = PAL.w;
const tier = (): Tier => ({ wall: P.brick, wallS: P.brickS, roof: P.roof, roofS: P.roofS, frame: false, stone: true, logs: false, trim: K.gold });

/** Chimney tops in model space, shared by the models and by the renderer, which lets smoke rise from them. */
export const STACKS: Record<string, [x: number, y: number, z: number, r: number][]> = {
  factory: [[-1.35, 3.9, -1.35, 0.17], [-0.75, 3.5, -1.35, 0.15]],
  train_station: [[1.5, 0.98, 1.52, 0.07]],
  blacksmith: [[-1.05, 3.1, -0.95, 0.15]],
  siege_workshop: [[-1.05, 2.9, -1.0, 0.14]],
  mill: [[-0.62, 2.3, -0.62, 0.1]],
  lumber_camp: [[-0.66, 1.9, -0.6, 0.09]],
  mining_camp: [[-0.68, 1.9, 0.6, 0.09]],
  dock: [[-1.15, 2.2, -1.15, 0.1]],
};

// ---------------------------------------------------------------- kit

const quadGeo = (pts: number[][], faces: number[][]) => {
  const v: number[] = [];
  for (const f of faces) for (let i = 1; i < f.length - 1; i++) for (const k of [f[0], f[i], f[i + 1]]) v.push(...pts[k]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  g.computeVertexNormals();
  return g;
};

/** Four-sided tapering block (half widths a at the foot, b at the top) with flat faces. */
const taper = (a: number, b: number, h: number) => quadGeo([[a, 0, a], [a, 0, -a], [-a, 0, -a], [-a, 0, a], [b, h, b], [b, h, -b], [-b, h, -b], [-b, h, b]], [[0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7], [4, 5, 6, 7]]);

/** Steep mansard: four sloping sides up to a flat, iron-crested top. */
function mansard(mb: MB, w: number, d: number, h: number, x: number, z: number, y0: number, inset = 0.2) {
  const a = w / 2, b = d / 2, c = a - inset, e = b - inset;
  const g = quadGeo([[a, 0, b], [a, 0, -b], [-a, 0, -b], [-a, 0, b], [c, h, e], [c, h, -e], [-c, h, -e], [-c, h, e]], [[0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7], [4, 5, 6, 7]]);
  mb.add(g, P.roof, x, y0, z, { surface: P.roofS });
  for (const s of [-1, 1]) {
    box(mb, c * 2, 0.05, 0.02, P.iron, x, y0 + h + 0.025, z + s * e, { surface: 'metal' });
    box(mb, 0.02, 0.05, e * 2, P.iron, x + s * c, y0 + h + 0.025, z, { surface: 'metal' });
  }
  for (const [sx, sz] of CORNERS) cylB(mb, 0.008, 0.012, 0.14, 5, P.accent, x + sx * c, y0 + h, z + sz * e, { surface: 'gold' });
}

/** Roof over a brick block, in the regional taste. */
function roof(mb: MB, w: number, d: number, x: number, z: number, y0: number) {
  if (REG === 'e') { asianRoof(mb, tier(), w - 0.05, d - 0.05, Math.min(w, d) * 0.36, x, z, y0, w > d ? 'x' : 'z', 0.16); return; }
  if (REG === 'o') { flatRoof(mb, { ...tier(), wall: P.brick, trim: P.band }, w, d, x, z, y0); return; }
  if (REG === 'n') {
    // stepped gables in front of a steep slate roof
    const h = Math.min(w, d) * 0.62, axis = w >= d ? 'x' : 'z', L = axis === 'x' ? w : d, D = axis === 'x' ? d : w;
    gableRoof(mb, tier(), w, d, h, x, z, y0, axis, 0.02, P.brick);
    for (const e of [-1, 1]) for (let i = 0; i < 5; i++) {
      const sw = D * (1 - i * 0.2) + 0.06, sy = y0 + i * h / 5, u = e * (L / 2 + 0.02);
      const bx = axis === 'x' ? x + u : x, bz = axis === 'x' ? z : z + u;
      boxB(mb, axis === 'x' ? 0.09 : sw, h / 5 + 0.05, axis === 'x' ? sw : 0.09, P.brick, bx, sy, bz, { surface: P.brickS });
      boxB(mb, axis === 'x' ? 0.12 : sw + 0.03, 0.025, axis === 'x' ? sw + 0.03 : 0.12, P.band, bx, sy + h / 5 + 0.05, bz, { surface: 'stone' });
    }
    return;
  }
  mansard(mb, w + 0.06, d + 0.06, 0.4, x, z, y0);
}

/** Tall iron-framed window: glazing bars over pale or lamp-lit glass, arched head, stone sill. */
function win(mb: MB, x: number, y: number, z: number, nx: number, nz: number, w: number, h: number, lit = false) {
  const o = { ry: nx !== 0 ? 0 : Math.PI / 2 }, ax = nx !== 0 ? { rz: Math.PI / 2 } : { rx: Math.PI / 2 };
  const at = (out: number, u: number): [number, number] => [x + nx * out + (nz ? u : 0), z + nz * out + (nx ? u : 0)];
  const pane = lit ? G.lit : G.glass;
  const head = REG === 'e' ? 0 : w / 2;
  if (!mb.realistic) {
    // Low graphics: a framed pane with one cross bar
    const [fx, fz] = at(0.004, 0), [px, pz] = at(0.012, 0), [cx, cz] = at(0.022, 0);
    box(mb, 0.03, h + head + 0.05, w + 0.05, P.band, fx, y + head / 2, fz, o);
    box(mb, 0.03, h + head, w, pane, px, y + head / 2, pz, o);
    box(mb, 0.02, h + head, 0.012, P.iron, cx, y + head / 2, cz, o);
    return;
  }
  const [bx, bz] = at(0.004, 0), [gx, gz] = at(0.012, 0), [ix, iz] = at(0.03, 0);
  box(mb, 0.03, h + 0.05, w + 0.05, P.band, bx, y, bz, { ...o, surface: 'stone' });
  if (head) cyl(mb, w / 2 + 0.025, w / 2 + 0.025, 0.03, 14, P.band, bx, y + h / 2, bz, { ...ax, surface: 'stone' });
  box(mb, 0.03, h, w, pane, gx, y, gz, { ...o, surface: 'skin' });
  if (head) cyl(mb, w / 2, w / 2, 0.03, 14, pane, gx, y + h / 2, gz, { ...ax, surface: 'skin' });
  for (const u of [-w / 4, 0, w / 4]) { const [px, pz] = at(0.03, u); box(mb, 0.012, h, 0.008, P.iron, px, y, pz, { ...o, surface: 'metal' }); }
  for (const v of [-0.25, 0, 0.25, 0.5]) box(mb, 0.012, 0.008, w, P.iron, ix, y + v * h, iz, { ...o, surface: 'metal' });
  box(mb, 0.05, 0.03, w + 0.08, P.band, ix, y - h / 2 - 0.02, iz, { ...o, surface: 'stone' });
}

/** Double door of planks and iron, wide enough for a wagon. */
function gate(mb: MB, x: number, z: number, y0: number, nx: number, nz: number, w = 0.4, h = 0.5, team = false) {
  const o = { ry: nx !== 0 ? 0 : Math.PI / 2 };
  const q = (out: number, u: number): [number, number] => [x + nx * out + (nz ? u : 0), z + nz * out + (nx ? u : 0)];
  let [a, b] = q(0.008, 0);
  boxB(mb, 0.04, h + 0.07, w + 0.12, P.band, a, y0, b, { ...o, surface: 'stone' });
  for (const s of [-1, 1]) {
    [a, b] = q(0.022, s * w / 4);
    boxB(mb, 0.04, h, w / 2 - 0.01, P.iron, a, y0, b, { ...o, surface: 'wood' });
    for (const v of [0.2, 0.75]) box(mb, 0.05, 0.02, w / 2 - 0.02, G.black, a, y0 + h * v, b, { ...o, surface: 'metal' });
  }
  if (team) { [a, b] = q(0.03, 0); box(mb, 0.014, 0.13, w + 0.1, K.team, a, y0 + h + 0.15, b, { ...o, team: true, surface: 'cloth' }); }
}

/** Brick block with pilasters, bands, a corbelled cornice and rows of big windows. Returns the cornice top. */
function block(mb: MB, w: number, d: number, x: number, z: number, y0: number, floors: number, fh: number, faces: [number, number][] = [[1, 0], [0, 1], [0, -1]], skipGround = false) {
  const h = floors * fh;
  boxB(mb, w, h, d, P.brick, x, y0, z, { surface: P.brickS });
  boxB(mb, w + 0.05, 0.12, d + 0.05, K.dstone, x, y0, z, { surface: 'stone' });
  // Oriental fronts are striped, the others carry one band per storey
  const bands = REG === 'o' ? Math.round(h / 0.16) : floors;
  for (let i = 1; i < bands; i++) box(mb, w + 0.02, REG === 'o' ? 0.05 : 0.035, d + 0.02, P.band, x, y0 + h * i / bands, z, { surface: 'stone' });
  boxB(mb, w + 0.06, 0.05, d + 0.06, P.brick, x, y0 + h - 0.05, z, { surface: P.brickS });
  boxB(mb, w + 0.12, 0.05, d + 0.12, P.band, x, y0 + h, z, { surface: 'stone' });
  for (const [nx, nz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as [number, number][]) {
    const len = nx ? d : w, n = Math.max(1, Math.round(len / 0.42));
    for (let i = 0; i <= n; i++) {
      const u = -len / 2 + 0.03 + (len - 0.06) * i / n;
      boxB(mb, nx ? 0.05 : 0.07, h, nx ? 0.07 : 0.05, P.brick, nx ? x + nx * w / 2 : x + u, y0, nx ? z + u : z + nz * d / 2, { surface: P.brickS });
    }
    if (!faces.some(([a, b]) => a === nx && b === nz)) continue;
    for (let f = skipGround ? 1 : 0; f < floors; f++) for (let i = 0; i < n; i++) {
      const u = -len / 2 + len * (i + 0.5) / n;
      win(mb, nx ? x + nx * w / 2 : x + u, y0 + fh * f + fh * 0.47, nx ? z + u : z + nz * d / 2, nx, nz, len / n * 0.5, fh * 0.42, (i * 5 + f * 3) % 4 === 1);
    }
  }
  return y0 + h + 0.05;
}

/** Saw-tooth roof: slate slopes with upright glass facing +X. */
function sawtooth(mb: MB, w: number, d: number, h: number, x: number, z: number, y0: number, n: number) {
  const t = w / n;
  const g = quadGeo([[-t / 2, 0, d / 2], [t / 2, 0, d / 2], [t / 2, h, d / 2], [-t / 2, 0, -d / 2], [t / 2, 0, -d / 2], [t / 2, h, -d / 2]], [[0, 1, 2], [3, 5, 4], [0, 2, 5, 3], [1, 4, 5, 2]]);
  for (let i = 0; i < n; i++) {
    const cx = x - w / 2 + t * (i + 0.5), fx = cx + t / 2;
    mb.add(g, P.roof, cx, y0, z, { surface: P.roofS });
    box(mb, 0.02, h * 0.74, d - 0.1, G.glass, fx + 0.004, y0 + h * 0.48, z, { surface: 'skin' });
    if (mb.realistic) for (let k = 0; k <= Math.round(d / 0.2); k++) box(mb, 0.014, h * 0.78, 0.012, P.iron, fx + 0.016, y0 + h * 0.48, z - d / 2 + 0.05 + (d - 0.1) * k / Math.round(d / 0.2), { surface: 'metal' });
    box(mb, 0.05, 0.03, d + 0.04, P.iron, fx, y0 + h, z, { surface: 'metal' });
  }
}

/** Barrel vault of iron ribs and glass along x. */
function vault(mb: MB, len: number, w: number, x: number, z: number, y0: number, rise = 0.8) {
  const g = new THREE.CylinderGeometry(1, 1, 1, 16, 1, false, 0, Math.PI);
  g.rotateZ(Math.PI / 2); g.rotateX(-Math.PI / 2);
  const r = w / 2;
  g.computeBoundingBox();
  if (g.boundingBox!.max.y < 0.5) g.rotateX(Math.PI);
  mb.add(g, G.glass, x, y0, z, { surface: 'skin' }, len, r * rise, r);
  const n = Math.max(2, Math.round(len / (mb.realistic ? 0.3 : 0.8)));
  for (let i = 0; i <= n; i++) for (let k = 0; k < 10; k++) {
    const a0 = Math.PI * k / 10, a1 = Math.PI * (k + 1) / 10;
    const z0 = Math.cos(a0) * r, z1 = Math.cos(a1) * r, h0 = Math.sin(a0) * r * rise, h1 = Math.sin(a1) * r * rise;
    box(mb, 0.03, 0.025, Math.hypot(z1 - z0, h1 - h0) + 0.012, P.iron, x - len / 2 + len * i / n, y0 + (h0 + h1) / 2, z + (z0 + z1) / 2, { rx: -Math.atan2(h1 - h0, z1 - z0), surface: 'metal' });
  }
  for (const a of [0, 0.2, 0.4, 0.5, 0.6, 0.8, 1]) box(mb, len, 0.02, 0.02, P.iron, x, y0 + Math.sin(a * Math.PI) * r * rise + 0.005, z + Math.cos(a * Math.PI) * r, { surface: 'metal' });
}

/** Iron-and-glass dome on a low drum. */
function glassDome(mb: MB, x: number, z: number, y0: number, r: number) {
  cylB(mb, r, r, 0.12, 20, P.band, x, y0, z, { surface: 'stone' });
  mb.add(HEMI, G.glass, x, y0 + 0.12, z, { surface: 'skin' }, r * 0.96, r * (REG === 'o' ? 1.25 : 0.95), r * 0.96);
  const ribs = mb.realistic ? 12 : 4;
  for (let i = 0; i < ribs; i++) for (let k = 0; k < 5; k++) {
    const a = i * 2 * Math.PI / ribs, t0 = k * Math.PI / 10, t1 = (k + 1) * Math.PI / 10, ky = REG === 'o' ? 1.25 : 0.95;
    const h0 = Math.sin(t0) * r * ky, h1 = Math.sin(t1) * r * ky, q0 = Math.cos(t0) * r * 0.97, q1 = Math.cos(t1) * r * 0.97, q = (q0 + q1) / 2;
    box(mb, Math.hypot(h1 - h0, q1 - q0) + 0.01, 0.02, 0.02, P.iron, x + Math.cos(a) * q, y0 + 0.12 + (h0 + h1) / 2, z - Math.sin(a) * q, { ry: a, rz: Math.atan2(h1 - h0, q1 - q0), surface: 'metal' });
  }
  const top = y0 + 0.12 + r * (REG === 'o' ? 1.25 : 0.95);
  cylB(mb, r * 0.14, r * 0.16, 0.1, 8, P.iron, x, top - 0.02, z, { surface: 'metal' });
  cylB(mb, 0.008, 0.014, 0.24, 6, P.accent, x, top + 0.08, z, { surface: 'gold' });
}

/** Factory chimney: tapering brick shaft with bands and a corbelled crown (riveted iron pipe in East Asia, square and tiled in the Orient). */
function stack(mb: MB, x: number, z: number, y0: number, top: number, r: number) {
  const h = top - y0;
  boxB(mb, r * 3, 0.35, r * 3, P.brick, x, y0, z, { surface: P.brickS });
  boxB(mb, r * 3.2, 0.05, r * 3.2, P.band, x, y0 + 0.35, z, { surface: 'stone' });
  if (REG === 'e') {
    cylB(mb, r * 0.85, r * 0.95, h, 14, P.iron, x, y0, z, { surface: 'metal' });
    for (let i = 1; i < 6; i++) cylB(mb, r, r, 0.03, 14, G.black, x, y0 + h * i / 6, z, { surface: 'metal' });
    cylB(mb, r * 1.15, r * 0.9, 0.12, 14, G.black, x, top - 0.12, z, { surface: 'metal' });
  } else if (REG === 'o') {
    mb.add(taper(r * 1.06, r * 0.7, h), P.brick, x, y0, z, { surface: P.brickS });
    for (let i = 2; i < 8; i++) { const k = 1.5 - 0.5 * i / 8; boxB(mb, r * k * 1.44, h / 22, r * k * 1.44, P.band, x, y0 + h * i / 8, z, { surface: 'stone' }); }
    boxB(mb, r * 1.9, 0.14, r * 1.9, P.roof, x, top - 0.14, z, { surface: 'skin' });
  } else {
    const seg = REG === 'n' ? 8 : 16;
    cylB(mb, r * 0.8, r * 1.3, h, seg, P.brick, x, y0, z, { surface: P.brickS });
    for (const k of [0.45, 0.72]) cylB(mb, r * (1.33 - 0.5 * k), r * (1.36 - 0.5 * k), 0.06, seg, P.band, x, y0 + h * k, z, { surface: 'stone' });
    cylB(mb, r * 1.15, r * 0.85, 0.14, seg, P.brick, x, top - 0.18, z, { surface: P.brickS });
    cylB(mb, r * 1.2, r * 1.2, 0.05, seg, REG === 'n' ? P.accent : P.band, x, top - 0.05, z, { surface: 'stone' });
  }
  cylB(mb, r * 0.62, r * 0.62, 0.015, 12, '#141414', x, top, z, { surface: 'cloth' });
}
const stacks = (mb: MB, t: string, y0: number) => { for (const [x, y, z, r] of STACKS[t]) stack(mb, x, z, y0, y, r); };

/** Square clock tower; the cap follows the region. */
function clockTower(mb: MB, x: number, z: number, y0: number, s: number, h: number) {
  boxB(mb, s, h, s, P.brick, x, y0, z, { surface: P.brickS });
  for (const [sx, sz] of CORNERS) boxB(mb, 0.08, h, 0.08, P.band, x + sx * s / 2, y0, z + sz * s / 2, { surface: 'stone' });
  for (let i = 1; i <= 4; i++) box(mb, s + 0.06, 0.04, s + 0.06, P.band, x, y0 + h * i / 4 - 0.02, z, { surface: 'stone' });
  for (const [nx, nz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const ax = nx ? { rz: Math.PI / 2 } : { rx: Math.PI / 2 }, cy = y0 + h - s * 0.5, R = s * 0.38;
    const fx = x + nx * s / 2, fz = z + nz * s / 2;
    cyl(mb, R + 0.03, R + 0.03, 0.04, 20, P.accent, fx, cy, fz, { ...ax, surface: 'gold' });
    cyl(mb, R, R, 0.05, 20, '#f6f1e2', fx + nx * 0.005, cy, fz + nz * 0.005, { ...ax, surface: 'skin' });
    const ox = fx + nx * 0.035, oz = fz + nz * 0.035;
    box(mb, nx ? 0.01 : 0.02, R * 0.8, nz ? 0.01 : 0.02, G.black, ox, cy + R * 0.36, oz, { surface: 'metal' });
    box(mb, nx ? 0.01 : R * 0.6, 0.022, nz ? 0.01 : R * 0.6, G.black, ox + (nz ? R * 0.25 : 0), cy, oz + (nx ? R * 0.25 : 0), { surface: 'metal' });
    for (let f = 0; f < 2; f++) win(mb, fx, y0 + h * (0.2 + f * 0.26), fz, nx, nz, s * 0.22, h * 0.1, f === 1);
  }
  const top = y0 + h;
  boxB(mb, s + 0.14, 0.06, s + 0.14, P.band, x, top, z, { surface: 'stone' });
  if (REG === 'e') {
    hipShape(mb, s * 2.0, s * 2.0, s * 0.42, x, z, top + 0.06, P.roof, P.roofS, 'x');
    boxB(mb, s * 0.6, s * 0.4, s * 0.6, P.band, x, top + s * 0.4, z, { surface: 'plaster' });
    hipShape(mb, s * 1.25, s * 1.25, s * 0.4, x, z, top + s * 0.8, P.roof, P.roofS, 'x');
    cylB(mb, 0.012, 0.02, 0.3, 6, P.accent, x, top + s * 1.15, z, { surface: 'gold' });
  } else if (REG === 'o') {
    for (let i = 0; i < 8; i++) cylB(mb, 0.025, 0.025, s * 0.5, 8, P.band, x + Math.cos(i * Math.PI / 4) * s * 0.36, top + 0.06, z + Math.sin(i * Math.PI / 4) * s * 0.36, { surface: 'stone' });
    cylB(mb, s * 0.48, s * 0.48, 0.05, 16, P.band, x, top + 0.06 + s * 0.5, z, { surface: 'stone' });
    mb.add(HEMI, P.roof, x, top + 0.11 + s * 0.5, z, { surface: 'skin' }, s * 0.42, s * 0.5, s * 0.42);
    cylB(mb, 0.01, 0.018, 0.25, 6, P.accent, x, top + 0.08 + s, z, { surface: 'gold' });
  } else if (REG === 'n') {
    mb.add(HEMI, P.accent, x, top + 0.06, z, { surface: 'skin' }, s * 0.52, s * 0.4, s * 0.52);
    cylB(mb, s * 0.2, s * 0.24, s * 0.4, 8, P.accent, x, top + s * 0.42, z, { surface: 'skin' });
    cylB(mb, 0.004, s * 0.24, s * 1.3, 8, P.accent, x, top + s * 0.8, z, { surface: 'skin' });
  } else {
    mansard(mb, s + 0.12, s + 0.12, s * 0.9, x, z, top + 0.06, s * 0.36);
    cylB(mb, 0.01, 0.018, 0.35, 6, P.accent, x, top + s * 0.95, z, { surface: 'gold' });
  }
  return top;
}

function lamp(mb: MB, x: number, z: number, y0: number) {
  cylB(mb, 0.035, 0.045, 0.06, 8, G.black, x, y0, z, { surface: 'metal' });
  cylB(mb, 0.01, 0.015, 0.55, 6, G.black, x, y0, z, { surface: 'metal' });
  boxB(mb, 0.07, 0.09, 0.07, G.lit, x, y0 + 0.55, z, { surface: 'skin' });
  mb.pyramid(0.1, 0.1, 0.05, G.black, x, y0 + 0.64, z, { surface: 'metal' });
}
function coal(mb: MB, x: number, z: number, y0: number, r = 0.22) {
  mb.add(new THREE.ConeGeometry(1, 1, 9), G.coal, x, y0 + r * 0.35, z, { surface: 'rock' }, r, r * 0.7, r);
  for (let i = 0; i < 7; i++) mb.bead(r * 0.2, '#2b2b30', x + Math.cos(i * 0.9) * r * 0.85, y0 + r * 0.12, z + Math.sin(i * 0.9) * r * 0.85, { surface: 'rock' });
}
function gear(mb: MB, x: number, y: number, z: number, r: number, c: Col = G.rust) {
  cyl(mb, r, r, 0.06, 18, c, x, y, z, { rx: Math.PI / 2, surface: 'metal' });
  for (let i = 0; i < 10; i++) box(mb, r * 0.24, r * 0.2, 0.06, c, x + Math.cos(i * Math.PI / 5) * r * 1.08, y + Math.sin(i * Math.PI / 5) * r * 1.08, z, { rz: i * Math.PI / 5, surface: 'metal' });
  cyl(mb, r * 0.25, r * 0.25, 0.09, 10, G.black, x, y, z, { rx: Math.PI / 2, surface: 'metal' });
}
/** Riveted boiler lying along x on iron saddles. */
function boiler(mb: MB, x: number, z: number, y0: number, r: number, len: number) {
  cyl(mb, r, r, len, 16, G.black, x, y0 + r + 0.06, z, { rz: Math.PI / 2, surface: 'metal' });
  for (const k of [-0.42, -0.14, 0.14, 0.42]) cyl(mb, r * 1.04, r * 1.04, 0.025, 16, P.accent, x + len * k, y0 + r + 0.06, z, { rz: Math.PI / 2, surface: 'metal' });
  for (const s of [-1, 1]) boxB(mb, 0.06, r, r * 1.6, G.rust, x + s * len * 0.3, y0, z, { surface: 'metal' });
  cylB(mb, r * 0.3, r * 0.3, r * 0.6, 10, P.accent, x, y0 + r * 1.95, z, { surface: 'gold' });
}
/** Iron yard fence with stone posts. */
function railing(mb: MB, x0: number, z0: number, x1: number, z1: number, y0: number) {
  const len = Math.hypot(x1 - x0, z1 - z0), n = Math.max(2, Math.round(len / 0.09)), ry = -Math.atan2(z1 - z0, x1 - x0);
  box(mb, len, 0.06, 0.06, P.brick, (x0 + x1) / 2, y0 + 0.03, (z0 + z1) / 2, { ry, surface: P.brickS });
  for (const h of [0.12, 0.26]) box(mb, len, 0.014, 0.014, P.iron, (x0 + x1) / 2, y0 + h, (z0 + z1) / 2, { ry, surface: 'metal' });
  if (mb.realistic) for (let i = 0; i <= n; i++) boxB(mb, 0.012, 0.27, 0.012, P.iron, x0 + (x1 - x0) * i / n, y0 + 0.03, z0 + (z1 - z0) * i / n, { surface: 'metal' });
  for (const [x, z] of [[x0, z0], [x1, z1]]) { boxB(mb, 0.1, 0.34, 0.1, P.brick, x, y0, z, { surface: P.brickS }); boxB(mb, 0.13, 0.03, 0.13, P.band, x, y0 + 0.34, z, { surface: 'stone' }); }
}
const pave = (mb: MB, s: number, y0: number) => boxB(mb, s - 0.2, 0.045, s - 0.2, G.pave, 0, y0 - 0.015, 0, { surface: 'brick' });

// ---------------------------------------------------------------- buildings

function house(mb: MB, v: number) {
  plinth(mb, 1.86, 1.86, 0.08);
  const y0 = 0.1;
  pave(mb, 1.86, y0);
  if (v === 1) {
    // tall tenement with bay windows
    const top = block(mb, 1.05, 1.0, -0.2, -0.1, y0, 3, 0.4, [[0, 1], [0, -1]]);
    roof(mb, 1.05, 1.0, -0.2, -0.1, top);
    for (const z of [-0.36, 0.16]) {
      boxB(mb, 0.16, 0.7, 0.32, P.band, 0.38, y0 + 0.42, z, { surface: 'stone' });
      for (const k of [0.6, 0.98]) win(mb, 0.46, y0 + k, z, 1, 0, 0.18, 0.17, z > 0);
    }
    gate(mb, 0.325, -0.1, y0, 1, 0, 0.2, 0.3);
    railing(mb, 0.72, -0.75, 0.72, 0.75, y0);
  } else if (v === 2) {
    // row of three workers' cottages with their own doors and chimneys
    for (let i = 0; i < 3; i++) {
      const z = -0.56 + i * 0.56;
      const top = block(mb, 0.95, 0.54, -0.25, z, y0, 2, 0.34, [], true);
      if (REG === 'o' || REG === 'e') roof(mb, 0.95, 0.54, -0.25, z, top);
      else gableRoof(mb, tier(), 0.95, 0.54, 0.3, -0.25, z, top, 'x', 0.03, P.brick);
      gate(mb, 0.225, z + 0.12, y0, 1, 0, 0.13, 0.24);
      win(mb, 0.225, y0 + 0.17, z - 0.12, 1, 0, 0.13, 0.12, i === 1);
      win(mb, 0.225, y0 + 0.5, z, 1, 0, 0.16, 0.13, i === 2);
      boxB(mb, 0.12, 0.5, 0.12, P.brick, -0.55, top, z + 0.2, { surface: P.brickS });
      for (const s of [-1, 1]) cylB(mb, 0.02, 0.025, 0.08, 6, '#c9683f', -0.55 + s * 0.03, top + 0.5, z + 0.2, { surface: 'tile' });
    }
    railing(mb, 0.6, -0.8, 0.6, 0.8, y0);
  } else {
    // town villa with a corner turret and glass conservatory
    const top = block(mb, 1.05, 0.9, -0.2, -0.25, y0, 2, 0.42, [[1, 0], [0, -1]], true);
    roof(mb, 1.05, 0.9, -0.2, -0.25, top);
    gate(mb, 0.325, -0.4, y0, 1, 0, 0.2, 0.3);
    win(mb, 0.325, y0 + 0.2, -0.05, 1, 0, 0.18, 0.16, true);
    cylB(mb, 0.2, 0.22, 1.15, 12, P.brick, 0.32, y0, 0.2, { surface: P.brickS });
    for (const h of [0.42, 0.84, 1.15]) cylB(mb, 0.23, 0.23, 0.035, 12, P.band, 0.32, y0 + h, 0.2, { surface: 'stone' });
    if (REG === 'o') mb.add(HEMI, P.roof, 0.32, y0 + 1.18, 0.2, { surface: 'skin' }, 0.2, 0.26, 0.2);
    else cylB(mb, 0.004, 0.26, REG === 'n' ? 0.75 : 0.45, 12, REG === 'n' ? P.accent : P.roof, 0.32, y0 + 1.18, 0.2, { surface: P.roofS });
    vault(mb, 0.75, 0.42, -0.35, 0.5, y0 + 0.2, 0.9);
    boxB(mb, 0.75, 0.2, 0.42, P.band, -0.35, y0, 0.5, { surface: 'stone' });
    for (let i = 0; i < 3; i++) mb.bead(0.07, K.leaf, 0.2 + i * 0.2, y0 + 0.05, 0.75, { surface: 'leaf' });
  }
  lamp(mb, 0.78, v === 2 ? 0.88 : -0.82, y0);
  banner(mb, -0.8, 0.1, 0.8, 0.85, 0.2);
}

function townCenter(mb: MB) {
  plinth(mb, 3.9, 3.9, 0.12);
  const y0 = 0.14;
  pave(mb, 3.9, y0);
  // city hall: long three-storey front, projecting middle with the clock tower, iron-and-glass station-like hall behind
  const top = block(mb, 1.5, 3.0, -0.25, 0, y0, 3, 0.46, [[1, 0], [0, 1], [0, -1]], false);
  roof(mb, 1.5, 3.0, -0.25, 0, top);
  const t2 = block(mb, 0.5, 1.0, 0.65, 0, y0, 3, 0.52, [[1, 0], [0, 1], [0, -1]], true);
  boxB(mb, 0.6, 0.05, 1.1, P.band, 0.65, t2, 0, { surface: 'stone' });
  clockTower(mb, 0.6, 0, t2, 0.66, 1.45);
  gate(mb, 0.905, 0, y0, 1, 0, 0.42, 0.42, true);
  for (const s of [-1, 1]) cylB(mb, 0.04, 0.045, 0.55, 12, P.band, 1.15, y0, s * 0.36, { surface: 'stone' });
  boxB(mb, 0.36, 0.05, 0.9, P.band, 1.06, y0 + 0.55, 0, { surface: 'stone' });
  boxB(mb, 0.7, 0.55, 2.4, P.brick, -1.35, y0, 0, { surface: P.brickS });
  mb.push(-1.35, y0 + 0.55, 0, 0, Math.PI / 2, 0); vault(mb, 2.4, 0.74, 0, 0, 0, 0.85); mb.pop();
  for (const s of [-1, 1]) {
    wallBanner(mb, 0.53, y0 + 1.3, s * 0.95, 0.5, 0.2);
    lamp(mb, 1.55, s * 0.7, y0); lamp(mb, 1.55, s * 1.6, y0);
    railing(mb, 1.72, s * 0.75, 1.72, s * 1.75, y0);
    banner(mb, 1.0, y0, s * 1.45, 1.3, 0.34);
    // flower beds
    boxB(mb, 0.4, 0.05, 0.5, K.leaf, 1.3, y0, s * 1.15, { surface: 'leaf' });
    for (let i = 0; i < 4; i++) mb.bead(0.035, i % 2 ? '#d8463a' : '#f0c040', 1.18 + (i % 2) * 0.22, y0 + 0.07, s * (1.0 + i * 0.1), { surface: 'skin' });
  }
}

function barracks(mb: MB) {
  plinth(mb, 2.86, 2.86, 0.1);
  const y0 = 0.1;
  pave(mb, 2.86, y0);
  // drill hall between two armoury towers
  const top = block(mb, 1.3, 2.0, -0.65, 0, y0, 2, 0.5, [[1, 0]], true);
  vaultZ(mb, 2.0, 1.3, -0.65, 0, top);
  for (const s of [-1, 1]) {
    boxB(mb, 0.6, 1.65, 0.5, P.brick, -0.2, y0, s * 1.05, { surface: P.brickS });
    for (const h of [0.5, 1.0, 1.6]) boxB(mb, 0.66, 0.05, 0.56, P.band, -0.2, y0 + h, s * 1.05, { surface: 'stone' });
    for (let i = 0; i < 3; i++) for (const e of [-1, 1]) boxB(mb, 0.13, 0.13, 0.1, P.brick, -0.4 + i * 0.2, y0 + 1.65, s * 1.05 + e * 0.2, { surface: P.brickS });
    win(mb, 0.1, y0 + 0.75, s * 1.05, 1, 0, 0.16, 0.22, s > 0); win(mb, 0.1, y0 + 1.28, s * 1.05, 1, 0, 0.16, 0.2);
    wallBanner(mb, 0.03, y0 + 0.98, s * 0.55, 0.42, 0.18);
  }
  gate(mb, 0.0, 0, y0, 1, 0, 0.5, 0.5, true);
  boxB(mb, 1.1, 0.04, 2.3, '#b8a888', 0.75, y0, 0, { surface: 'soil' });
  // stacked rifles and drums
  for (const z of [-0.8, 0.8]) for (let i = 0; i < 4; i++) box(mb, 0.016, 0.5, 0.016, G.black, 0.6 + Math.cos(i * 1.57) * 0.07, y0 + 0.24, z + Math.sin(i * 1.57) * 0.07, { rz: Math.cos(i * 1.57) * 0.28, rx: -Math.sin(i * 1.57) * 0.28, surface: 'metal' });
  railing(mb, 1.3, -1.3, 1.3, -0.35, y0); railing(mb, 1.3, 0.35, 1.3, 1.3, y0);
  lamp(mb, 1.15, -0.35, y0); lamp(mb, 1.15, 0.35, y0);
  banner(mb, 0.85, y0, 0, 1.5, 0.36);
}
function vaultZ(mb: MB, len: number, w: number, x: number, z: number, y0: number, rise = 0.7) {
  mb.push(x, y0, z, 0, Math.PI / 2, 0); vault(mb, len, w, 0, 0, 0, rise);
  for (const s of [-1, 1]) cyl(mb, w / 2, w / 2, 0.05, 20, P.brick, s * len / 2, 0, 0, { rz: Math.PI / 2, surface: P.brickS });
  mb.pop();
}

function archeryRange(mb: MB) {
  plinth(mb, 2.86, 2.86, 0.1);
  const y0 = 0.1;
  pave(mb, 2.86, y0);
  // rifle range: covered firing line of cast-iron columns, sandbag butts and numbered targets
  const top = block(mb, 0.8, 2.4, -0.95, 0, y0, 2, 0.42, [[0, 1], [0, -1]], true);
  roof(mb, 0.8, 2.4, -0.95, 0, top);
  for (let i = 0; i < 6; i++) win(mb, -0.55, y0 + 0.63, -1.0 + i * 0.4, 1, 0, 0.18, 0.18, i % 3 === 0);
  for (let i = 0; i < 6; i++) {
    const z = -1.15 + i * 0.46;
    cylB(mb, 0.016, 0.022, 0.45, 8, P.iron, 0.0, y0, z, { surface: 'metal' });
    box(mb, 0.14, 0.012, 0.012, P.iron, -0.05, y0 + 0.4, z, { rz: 0.8, surface: 'metal' });
  }
  box(mb, 0.68, 0.03, 2.45, P.roof, -0.27, y0 + 0.5, 0, { rz: -0.12, surface: P.roofS });
  boxB(mb, 0.16, 0.2, 2.2, '#8a6a46', 0.12, y0, 0, { surface: 'wood' });
  boxB(mb, 1.0, 0.04, 2.4, '#8d9a5c', 0.72, y0, 0, { surface: 'leaf' });
  for (let i = 0; i < 4; i++) {
    const z = -0.93 + i * 0.62;
    for (let r = 0; r < 3; r++) for (let k = 0; k < 4 - r; k++) box(mb, 0.15, 0.085, 0.12, r % 2 ? K.sack : '#bfae8c', 1.28, y0 + 0.04 + r * 0.085, z + (k - (3 - r) / 2) * 0.13, { surface: 'cloth' });
    cylB(mb, 0.012, 0.012, 0.42, 6, G.black, 1.12, y0, z, { surface: 'metal' });
    for (const [r, c, team] of [[0.17, '#f2eddd', 0], [0.11, G.black, 0], [0.05, K.team, 1]] as const) cyl(mb, r, r, 0.03 + (0.17 - r) * 0.1, 18, c, 1.1, y0 + 0.5, z, { rz: Math.PI / 2, team: !!team, surface: 'cloth' });
  }
  banner(mb, 0.4, y0, 1.28, 1.2, 0.32);
  lamp(mb, 0.4, -1.28, y0);
}

function stable(mb: MB) {
  plinth(mb, 2.86, 2.86, 0.1);
  const y0 = 0.1;
  pave(mb, 2.86, y0);
  // riding hall with a glass lantern roof, carriage gates and a tram-like horse bus
  const top = block(mb, 2.3, 1.2, -0.15, -0.7, y0, 1, 0.75, [[1, 0], [-1, 0]]);
  if (REG === 'o' || REG === 'e') roof(mb, 2.3, 1.2, -0.15, -0.7, top); else gableRoof(mb, tier(), 2.3, 1.2, 0.55, -0.15, -0.7, top, 'x', 0.06, P.brick);
  vault(mb, 1.5, 0.4, -0.15, -0.7, top + (REG === 'o' ? 0.1 : REG === 'e' ? 0.38 : 0.48), 0.9);
  for (let i = 0; i < 4; i++) gate(mb, -0.95 + i * 0.54, -0.1, y0, 0, 1, 0.32, 0.46);
  box(mb, 2.3, 0.14, 0.014, K.team, -0.15, y0 + 0.66, -0.075, { team: true, surface: 'cloth' });
  boxB(mb, 2.5, 0.04, 1.3, '#a8916a', 0, y0, 0.62, { surface: 'soil' });
  // horse bus
  const bx = 0.55, bz = 0.75;
  boxB(mb, 0.62, 0.28, 0.32, P.iron, bx, y0 + 0.14, bz, { surface: 'wood' });
  boxB(mb, 0.68, 0.03, 0.38, P.band, bx, y0 + 0.42, bz, { surface: 'wood' });
  for (let i = 0; i < 3; i++) box(mb, 0.13, 0.12, 0.33, G.glass, bx - 0.19 + i * 0.19, y0 + 0.31, bz, { surface: 'skin' });
  for (const [sx, sz] of CORNERS) cyl(mb, 0.1, 0.1, 0.03, 14, G.rust, bx + sx * 0.2, y0 + 0.1, bz + sz * 0.17, { rx: Math.PI / 2, surface: 'wood' });
  box(mb, 0.5, 0.015, 0.015, K.timber, bx + 0.55, y0 + 0.16, bz, { surface: 'wood' });
  for (let i = 0; i < 3; i++) hay(mb, -1.0 + i * 0.22, 1.0, y0);
  railing(mb, -1.35, 1.32, 1.35, 1.32, y0);
  lamp(mb, 1.25, 0.1, y0);
  banner(mb, -1.25, y0, 0.45, 1.25, 0.32);
}

function blacksmith(mb: MB) {
  plinth(mb, 2.86, 2.86, 0.1);
  const y0 = 0.1;
  pave(mb, 2.86, y0);
  // steelworks: saw-tooth mill hall, tilting Bessemer converter spilling light, glowing ingots
  const top = block(mb, 1.7, 1.5, -0.4, -0.45, y0, 1, 0.85, [[1, 0], [0, 1]]);
  sawtooth(mb, 1.7, 1.5, 0.36, -0.4, -0.45, top, 3);
  stacks(mb, 'blacksmith', y0);
  gate(mb, 0.455, -0.45, y0, 1, 0, 0.42, 0.5, true);
  const cx = 0.75, cz = 0.85;
  for (const s of [-1, 1]) { boxB(mb, 0.1, 0.62, 0.08, P.iron, cx, y0, cz + s * 0.32, { surface: 'metal' }); box(mb, 0.4, 0.05, 0.06, P.iron, cx, y0 + 0.05, cz + s * 0.32, { surface: 'metal' }); }
  mb.push(cx, y0 + 0.6, cz, 0, 0, -0.75);
  cyl(mb, 0.24, 0.2, 0.42, 16, G.black, 0, 0, 0, { surface: 'metal' });
  cyl(mb, 0.13, 0.24, 0.18, 16, G.black, 0, 0.3, 0, { surface: 'metal' });
  cyl(mb, 0.255, 0.255, 0.04, 16, P.accent, 0, 0.04, 0, { surface: 'metal' });
  cyl(mb, 0.1, 0.1, 0.02, 14, K.glow, 0, 0.395, 0, { surface: 'skin' });
  mb.pop();
  for (let i = 0; i < 4; i++) boxB(mb, 0.09, 0.06, 0.26, i < 2 ? K.glow : G.steel, -0.75 + i * 0.16, y0, 0.85, { surface: i < 2 ? 'skin' : 'metal' });
  gear(mb, -1.0, y0 + 0.24, 1.15, 0.2);
  for (let i = 0; i < 4; i++) box(mb, 1.0, 0.04, 0.03, G.steel, -0.25, y0 + 0.03 + (i >> 1) * 0.045, 1.12 + (i % 2) * 0.09, { surface: 'metal' });
  coal(mb, 1.15, -1.1, y0, 0.2);
  banner(mb, 1.25, y0, 0.25, 1.2, 0.3);
}

function market(mb: MB) {
  plinth(mb, 2.86, 2.86, 0.06);
  const y0 = 0.07;
  pave(mb, 2.86, y0);
  // market hall in iron and glass: open sides, tall nave, two aisles
  const L = 2.2, x = -0.15;
  for (const z of [-0.98, -0.45, 0.45, 0.98]) for (let i = 0; i < 6; i++) {
    const h = Math.abs(z) > 0.6 ? 0.55 : 0.95;
    cylB(mb, 0.02, 0.028, h, 8, P.iron, x - L / 2 + i * L / 5, y0, z, { surface: 'metal' });
    boxB(mb, 0.06, 0.04, 0.06, P.accent, x - L / 2 + i * L / 5, y0 + h - 0.04, z, { surface: 'gold' });
  }
  for (const s of [-1, 1]) {
    box(mb, L + 0.1, 0.06, 0.04, P.iron, x, y0 + 0.95, s * 0.45, { surface: 'metal' });
    box(mb, L + 0.1, 0.05, 0.04, P.iron, x, y0 + 0.56, s * 0.98, { surface: 'metal' });
    box(mb, L + 0.1, 0.2, 0.015, G.glass, x, y0 + 0.83, s * 0.45, { surface: 'skin' });
    box(mb, L + 0.1, 0.03, 0.62, P.roof, x, y0 + 0.67, s * 0.74, { rx: s * 0.28, surface: P.roofS });
    box(mb, L + 0.1, 0.1, 0.014, K.team, x, y0 + 0.5, s * 1.01, { team: true, surface: 'cloth' });
  }
  vault(mb, L + 0.1, 0.94, x, 0, y0 + 0.98, 0.85);
  // fan window over the entrance
  cyl(mb, 0.44, 0.44, 0.03, 20, P.band, x + L / 2 + 0.05, y0 + 0.98, 0, { rz: Math.PI / 2, surface: 'stone' });
  cyl(mb, 0.13, 0.13, 0.05, 18, '#f6f1e2', x + L / 2 + 0.06, y0 + 1.15, 0, { rz: Math.PI / 2, surface: 'skin' });
  const goods = ['#c4283a', '#e0a020', '#6a9a3a', '#d87428', '#8a5aa0'];
  for (let i = 0; i < 5; i++) for (const z of [-0.72, 0, 0.72]) {
    const sx = x - 0.85 + i * 0.42;
    boxB(mb, 0.26, 0.16, 0.34, '#8a6a46', sx, y0, z, { surface: 'wood' });
    for (let k = 0; k < 4; k++) mb.bead(0.045, goods[(i + k + (z > 0 ? 2 : 0)) % 5], sx + (k % 2 ? 0.06 : -0.06), y0 + 0.19, z + (k > 1 ? 0.08 : -0.08), { surface: 'skin' });
  }
  for (const s of [-1, 1]) { lamp(mb, 1.28, s * 0.55, y0); barrel(mb, 1.2, s * 1.0, y0); crate(mb, 1.2, s * 1.22, y0, 0.16, 0.3); }
  cart(mb, -0.6, 1.25, y0, 0); sack(mb, 0.1, 1.25, y0); sack(mb, 0.25, 1.25, y0);
  banner(mb, -1.3, y0, -1.25, 1.3, 0.34);
}

function monastery(mb: MB) {
  plinth(mb, 2.86, 2.86, 0.1);
  const y0 = 0.1;
  pave(mb, 2.86, y0);
  // brick revival church: buttressed nave, rose window, one tall west tower
  const nx = -0.35, w = 1.8, d = 0.95, h = 1.0;
  const top = block(mb, w, d, nx, -0.15, y0, 1, h, [[0, 1], [0, -1]]);
  if (REG === 'o') { flatRoof(mb, { ...tier(), trim: P.band }, w, d, nx, -0.15, top); glassDome(mb, nx, -0.15, top + 0.05, 0.42); }
  else if (REG === 'e') roof(mb, w, d, nx, -0.15, top);
  else gableRoof(mb, tier(), w, d, 0.85, nx, -0.15, top, 'x', 0.05, P.brick);
  for (const s of [-1, 1]) for (let i = 0; i < 4; i++) mb.add(TRI, P.brick, nx - 0.68 + i * 0.45, y0, -0.15 + s * (d / 2 + 0.02), { ry: 0, surface: P.brickS }, 0.07, 0.75, 0.26);
  const tx = 0.75, tz = -0.15, s = 0.62, th = 1.75;
  boxB(mb, s, th, s, P.brick, tx, y0, tz, { surface: P.brickS });
  for (const [sx, sz] of CORNERS) boxB(mb, 0.12, th * 0.9, 0.12, P.brick, tx + sx * s / 2, y0, tz + sz * s / 2, { surface: P.brickS });
  for (const k of [0.4, 0.72, 1]) boxB(mb, s + 0.1, 0.045, s + 0.1, P.band, tx, y0 + th * k, tz, { surface: 'stone' });
  gate(mb, tx + s / 2, tz, y0, 1, 0, 0.28, 0.45);
  cyl(mb, 0.19, 0.19, 0.03, 20, P.band, tx + s / 2 + 0.008, y0 + th * 0.57, tz, { rz: Math.PI / 2, surface: 'stone' });
  for (let i = 0; i < 8; i++) cyl(mb, 0.042, 0.042, 0.04, 10, ['#c4283a', '#3d6fc0', '#e0a020', '#3f8f5a'][i % 4], tx + s / 2 + 0.012, y0 + th * 0.57 + Math.sin(i * Math.PI / 4) * 0.115, tz + Math.cos(i * Math.PI / 4) * 0.115, { rz: Math.PI / 2, surface: 'skin' });
  for (const [ax, az] of [[1, 0], [0, 1], [0, -1], [-1, 0]]) win(mb, tx + ax * s / 2, y0 + th * 0.85, tz + az * s / 2, ax, az, 0.16, 0.22);
  const ty = y0 + th + 0.045;
  if (REG === 'o') { cylB(mb, 0.26, 0.28, 0.3, 14, P.band, tx, ty, tz, { surface: 'stone' }); mb.add(HEMI, P.roof, tx, ty + 0.3, tz, { surface: 'skin' }, 0.27, 0.42, 0.27); cylB(mb, 0.008, 0.015, 0.3, 6, P.accent, tx, ty + 0.7, tz, { surface: 'gold' }); }
  else if (REG === 'e') { for (let i = 0; i < 3; i++) { const k = 1 - i * 0.24; hipShape(mb, s * 1.9 * k, s * 1.9 * k, 0.22, tx, tz, ty + i * 0.36, P.roof, P.roofS, 'x'); if (i < 2) boxB(mb, s * 0.7 * k, 0.24, s * 0.7 * k, P.band, tx, ty + i * 0.36 + 0.14, tz, { surface: 'plaster' }); } cylB(mb, 0.012, 0.02, 0.35, 6, P.accent, tx, ty + 0.9, tz, { surface: 'gold' }); }
  else {
    mb.pyramid(s * 0.95, s * 0.95, REG === 'n' ? 1.5 : 1.15, REG === 'n' ? P.accent : P.roof, tx, ty, tz, { surface: REG === 'n' ? 'skin' : P.roofS });
    for (const [sx, sz] of CORNERS) mb.pyramid(0.14, 0.14, 0.32, P.band, tx + sx * s / 2, ty, tz + sz * s / 2, { surface: 'stone' });
  }
  // infirmary wing with a red-roofed ward
  block(mb, 1.2, 0.5, -0.5, 1.02, y0, 1, 0.48, [[0, 1], [1, 0]]);
  roof(mb, 1.2, 0.5, -0.5, 1.02, y0 + 0.53);
  for (let i = 0; i < 4; i++) mb.bead(0.1, K.leaf, 0.45 + i * 0.22, y0 + 0.06, 1.15, { surface: 'leaf' }, 0.8);
  lamp(mb, 1.25, 0.4, y0);
  wallBanner(mb, tx + s / 2 + 0.03, y0 + 0.72, tz - 0.23, 0.42, 0.12); wallBanner(mb, tx + s / 2 + 0.03, y0 + 0.72, tz + 0.23, 0.42, 0.12);
}

function university(mb: MB) {
  plinth(mb, 2.86, 2.86, 0.12);
  const y0 = 0.12;
  pave(mb, 2.86, y0);
  // polytechnic: two wings round a great reading room under an iron-and-glass dome, telescope and transmitter mast
  for (const s of [-1, 1]) { const top = block(mb, 1.9, 0.62, -0.3, s * 1.0, y0, 2, 0.48, [[1, 0], [0, s]]); roof(mb, 1.9, 0.62, -0.3, s * 1.0, top); }
  const top = block(mb, 1.5, 1.4, -0.4, 0, y0, 2, 0.6, [[1, 0]], true);
  boxB(mb, 1.45, 0.04, 1.35, P.roof, -0.4, top, 0, { surface: P.roofS });
  glassDome(mb, -0.4, 0, top + 0.04, 0.62);
  gate(mb, 0.355, 0, y0, 1, 0, 0.34, 0.5, true);
  for (let i = 0; i < 4; i++) cylB(mb, 0.045, 0.05, 0.62, 12, P.band, 0.62, y0, -0.45 + i * 0.3, { surface: 'stone' });
  boxB(mb, 0.36, 0.08, 1.1, P.band, 0.54, y0 + 0.62, 0, { surface: 'stone' });
  // statue on the forecourt
  boxB(mb, 0.24, 0.22, 0.24, P.band, 1.1, y0, 0, { surface: 'stone' });
  cylB(mb, 0.05, 0.07, 0.26, 10, '#5f8f7c', 1.1, y0 + 0.22, 0, { surface: 'metal' }); mb.bead(0.045, '#5f8f7c', 1.1, y0 + 0.52, 0, { surface: 'metal' });
  // telegraph mast
  cylB(mb, 0.015, 0.03, 1.9, 6, K.timber, -1.25, y0 + 0.9, 0, { surface: 'wood' });
  for (const h of [2.45, 2.65]) { box(mb, 0.03, 0.03, 0.5, K.timber, -1.25, y0 + h, 0, { surface: 'wood' }); for (const u of [-0.2, -0.08, 0.08, 0.2]) mb.bead(0.022, G.glass, -1.25, y0 + h + 0.035, u, { surface: 'skin' }); }
  for (const s of [-1, 1]) { lamp(mb, 1.25, s * 0.5, y0); railing(mb, 1.32, s * 0.55, 1.32, s * 1.3, y0); }
  banner(mb, 0.95, y0, 1.1, 1.3, 0.32);
}

function bank(mb: MB) {
  plinth(mb, 2.86, 2.86, 0.1);
  const y0 = 0.1;
  pave(mb, 2.86, y0);
  // stock exchange: white stone front with giant columns, brick back, glass trading floor
  const top = block(mb, 1.8, 2.3, -0.4, 0, y0, 2, 0.62, [[0, 1], [0, -1]], false);
  boxB(mb, 0.12, 1.2, 2.34, P.band, 0.46, y0, 0, { surface: 'stone' });
  for (let i = 0; i < 6; i++) {
    const z = -0.95 + i * 0.38;
    boxB(mb, 0.15, 0.06, 0.15, P.band, 0.72, y0 + 0.12, z, { surface: 'stone' });
    cylB(mb, 0.055, 0.065, 0.9, 14, P.band, 0.72, y0 + 0.18, z, { surface: 'stone' });
    boxB(mb, 0.15, 0.06, 0.15, P.accent, 0.72, y0 + 1.06, z, { surface: 'gold' });
  }
  for (let i = 0; i < 3; i++) boxB(mb, 0.62 - i * 0.12, 0.04, 2.3, P.band, 0.86 - i * 0.06, y0 + i * 0.04, 0, { surface: 'stone' });
  boxB(mb, 0.5, 0.16, 2.4, P.band, 0.62, y0 + 1.12, 0, { surface: 'stone' });
  box(mb, 0.014, 0.1, 1.5, K.team, 0.88, y0 + 1.2, 0, { team: true, surface: 'cloth' });
  boxB(mb, 0.3, 0.26, 0.9, P.band, 0.62, y0 + 1.28, 0, { surface: 'stone' });
  cyl(mb, 0.1, 0.1, 0.03, 16, '#f6f1e2', 0.78, y0 + 1.41, 0, { rz: Math.PI / 2, surface: 'skin' });
  roof(mb, 1.75, 2.25, -0.42, 0, top);
  glassDome(mb, -0.42, 0, top + (REG === 'w' ? 0.4 : REG === 'o' ? 0.06 : REG === 'e' ? 0.55 : 0.95), REG === 'o' ? 0.62 : 0.42);
  gate(mb, 0.525, 0, y0 + 0.1, 1, 0, 0.32, 0.5);
  for (const s of [-1, 1]) {
    boxB(mb, 0.26, 0.18, 0.2, G.black, 1.18, y0, s * 0.75, { surface: 'metal' });
    for (let k = 0; k < 3; k++) mb.bead(0.05, K.gold, 1.11 + k * 0.07, y0 + 0.21, s * 0.75, { surface: 'gold' });
    lamp(mb, 1.28, s * 0.4, y0);
  }
  banner(mb, 1.2, y0, 1.2, 1.2, 0.3);
}

function factory(mb: MB) {
  plinth(mb, 3.86, 3.86, 0.1);
  const y0 = 0.1;
  pave(mb, 3.86, y0);
  // four-storey mill, saw-tooth weaving shed, boiler house with two chimneys, loading yard
  const hall = block(mb, 2.5, 1.9, 0.1, 0.75, y0, 1, 0.8, [[1, 0], [0, 1]]);
  sawtooth(mb, 2.5, 1.9, 0.42, 0.1, 0.75, hall, 4);
  const top = block(mb, 1.9, 0.95, 0.55, -1.0, y0, 4, 0.44, [[1, 0], [0, -1], [0, 1]]);
  roof(mb, 1.9, 0.95, 0.55, -1.0, top);
  stacks(mb, 'factory', y0);
  block(mb, 0.75, 0.9, -1.15, -0.6, y0, 1, 0.6, [[-1, 0]]);
  boxB(mb, 0.8, 0.04, 0.95, P.roof, -1.15, y0 + 0.65, -0.6, { surface: P.roofS });
  boiler(mb, -1.25, 0.45, y0, 0.17, 0.75);
  // steam pipes from the boiler into the hall and the mill
  for (const [x, z, h] of [[-1.25, 0.12, 0.95], [-1.25, 0.12, 0.8]]) cylB(mb, 0.035, 0.035, h, 8, P.accent, x + (h - 0.8), y0, z, { surface: 'metal' });
  cyl(mb, 0.035, 0.035, 1.0, 8, P.accent, -0.75, y0 + 0.93, 0.12, { rz: Math.PI / 2, surface: 'metal' });
  gate(mb, 1.355, 0.75, y0, 1, 0, 0.6, 0.55, true);
  // big team-coloured name board on the mill
  box(mb, 0.02, 0.2, 0.75, K.team, 1.53, y0 + 1.52, -1.0, { team: true, surface: 'cloth' });
  box(mb, 0.024, 0.02, 0.8, P.accent, 1.535, y0 + 1.63, -1.0, { surface: 'gold' }); box(mb, 0.024, 0.02, 0.8, P.accent, 1.535, y0 + 1.41, -1.0, { surface: 'gold' });
  // hoist beam and yard goods
  box(mb, 0.35, 0.05, 0.05, G.black, 1.65, y0 + 1.72, -0.7, { surface: 'metal' });
  boxB(mb, 0.01, 0.9, 0.01, K.timber, 1.78, y0 + 0.82, -0.7, { surface: 'wood' }); crate(mb, 1.78, -0.7, y0 + 0.66, 0.17);
  for (const [x, z, s, r] of [[1.7, 1.55, 0.2, 0.2], [1.68, 1.3, 0.16, 0.5], [1.7, 1.55, 0.14, 0.7]] as const) crate(mb, x, z, y0 + (s === 0.14 ? 0.2 : 0), s, r);
  for (let i = 0; i < 3; i++) barrel(mb, 1.72, -0.25 + i * 0.19, y0);
  gear(mb, -1.5, y0 + 0.24, 1.7, 0.2); coal(mb, -1.5, 1.15, y0, 0.27);
  lamp(mb, 1.75, 0.32, y0); lamp(mb, 1.75, 1.8, y0);
  banner(mb, -1.75, y0, 1.75, 1.5, 0.36);
}

/** Wheel of a railway vehicle standing along x. */
function wheel(mb: MB, x: number, z: number, y0: number, r: number, c: Col) {
  cyl(mb, r, r, 0.035, 14, c, x, y0 + r, z, { rx: Math.PI / 2, surface: 'skin' });
  cyl(mb, r * 0.72, r * 0.72, 0.045, 14, G.black, x, y0 + r, z, { rx: Math.PI / 2, surface: 'metal' });
  for (let i = 0; i < 3; i++) box(mb, r * 1.6, r * 0.14, 0.05, c, x, y0 + r, z, { rz: i * Math.PI / 3, surface: 'skin' });
}
/** Steam engine with tender, heading +x, the front at 0. */
function engine(mb: MB, y0: number) {
  const W = 0.21;
  // engine: frame, boiler, smokebox, chimney, dome, cab, cowcatcher
  box(mb, 0.95, 0.06, 0.34, G.rust, -0.55, y0 + 0.17, 0, { surface: 'skin' });
  cyl(mb, 0.14, 0.14, 0.62, 16, P.iron, -0.44, y0 + 0.34, 0, { rz: Math.PI / 2, surface: 'skin' });
  cyl(mb, 0.15, 0.15, 0.13, 16, G.black, -0.1, y0 + 0.34, 0, { rz: Math.PI / 2, surface: 'metal' });
  for (const x of [-0.18, -0.38, -0.58]) cyl(mb, 0.146, 0.146, 0.02, 16, P.accent, x, y0 + 0.34, 0, { rz: Math.PI / 2, surface: 'gold' });
  cylB(mb, 0.07, 0.045, 0.32, 12, G.black, -0.13, y0 + 0.44, 0, { surface: 'metal' });
  cylB(mb, 0.055, 0.06, 0.1, 12, P.accent, -0.42, y0 + 0.46, 0, { surface: 'gold' });
  cyl(mb, 0.045, 0.045, 0.05, 10, G.lit, -0.02, y0 + 0.44, 0, { rz: Math.PI / 2, surface: 'skin' });
  mb.add(taper(0.17, 0.06, 0.14), G.rust, -0.04, y0 + 0.02, 0, { surface: 'metal' });
  boxB(mb, 0.28, 0.36, 0.36, P.iron, -0.9, y0 + 0.2, 0, { surface: 'skin' });
  for (const s of [-1, 1]) box(mb, 0.15, 0.13, 0.01, G.lit, -0.9, y0 + 0.44, s * 0.184, { surface: 'skin' });
  boxB(mb, 0.38, 0.03, 0.42, G.black, -0.9, y0 + 0.56, 0, { surface: 'metal' });
  for (const s of [-1, 1]) {
    for (const x of [-0.42, -0.68]) wheel(mb, x, s * W, y0, 0.12, P.accent);
    wheel(mb, -0.15, s * W, y0, 0.075, P.accent);
    box(mb, 0.4, 0.025, 0.02, G.steel, -0.5, y0 + 0.1, s * (W + 0.03), { surface: 'metal' });
  }
  // tender full of coal
  boxB(mb, 0.36, 0.2, 0.34, P.iron, -1.28, y0 + 0.14, 0, { surface: 'skin' });
  mb.add(HEMI, G.coal, -1.28, y0 + 0.32, 0, { surface: 'rock' }, 0.16, 0.1, 0.15);
  for (const x of [-1.38, -1.18]) for (const s of [-1, 1]) wheel(mb, x, s * W, y0, 0.07, P.accent);
}
/** Passenger carriage in the owner's colour, centred at c. */
function coach(mb: MB, c: number, y0: number) {
  {
    boxB(mb, 0.82, 0.05, 0.36, G.black, c, y0 + 0.12, 0, { surface: 'metal' });
    boxB(mb, 0.8, 0.17, 0.36, K.team, c, y0 + 0.17, 0, { team: true, surface: 'wood' });
    boxB(mb, 0.78, 0.15, 0.34, P.band, c, y0 + 0.34, 0, { surface: 'wood' });
    for (let i = 0; i < 4; i++) for (const s of [-1, 1]) box(mb, 0.12, 0.11, 0.01, i % 3 ? G.glass : G.lit, c - 0.29 + i * 0.193, y0 + 0.415, s * 0.176, { surface: 'skin' });
    boxB(mb, 0.86, 0.03, 0.42, P.roof, c, y0 + 0.49, 0, { surface: 'metal' });
    boxB(mb, 0.8, 0.04, 0.22, P.roof, c, y0 + 0.52, 0, { surface: 'metal' });
    for (const x of [-0.28, 0.28]) for (const s of [-1, 1]) wheel(mb, c + x, s * 0.21, y0, 0.075, P.accent);
    box(mb, 0.12, 0.03, 0.05, G.black, c + 0.46, y0 + 0.15, 0, { surface: 'metal' });
  }
}
/** Wagon frame on four wheels, for the crew's wagon and the goods wagon. */
function flatcar(mb: MB, y0: number) {
  boxB(mb, 0.84, 0.05, 0.38, G.black, 0, y0 + 0.12, 0, { surface: 'metal' });
  boxB(mb, 0.84, 0.03, 0.4, '#8a6a46', 0, y0 + 0.17, 0, { surface: 'wood' });
  for (const x of [-0.28, 0.28]) for (const s of [-1, 1]) wheel(mb, x, s * 0.21, y0, 0.075, P.accent);
  box(mb, 0.12, 0.03, 0.05, G.black, 0.46, y0 + 0.15, 0, { surface: 'metal' });
}
/** The train on the open line: engine (centred), or one of its wagons: crew, coach, goods. */
export function trainPart(mb: MB, part: string) {
  P = PAL.w;
  const y0 = 0.1;
  if (part === 'coach') { coach(mb, 0, y0); return; }
  if (part === '') { mb.push(0.73, 0, 0, 0, 0, 0); engine(mb, y0); mb.pop(); return; }
  flatcar(mb, y0);
  if (part === 'goods') {
    for (const s of [-1, 1]) boxB(mb, 0.82, 0.1, 0.02, K.team, 0, y0 + 0.2, s * 0.19, { team: true, surface: 'wood' });
    crate(mb, -0.24, -0.02, y0 + 0.2, 0.22, 0.2); crate(mb, 0.05, 0.05, y0 + 0.2, 0.18, 0); crate(mb, -0.22, 0.02, y0 + 0.42, 0.15, 0.5);
    barrel(mb, 0.27, -0.08, y0 + 0.2); barrel(mb, 0.29, 0.09, y0 + 0.2); sack(mb, 0.06, -0.1, y0 + 0.2);
    return;
  }
  // the track gang: rails and sleepers, a hand crane, two men
  for (let r = 0; r < 3; r++) for (let i = 0; i < 4 - r; i++) boxB(mb, 0.09, 0.04, 0.32, K.timber, -0.33 + r * 0.05 + i * 0.1, y0 + 0.2 + r * 0.045, 0, { surface: 'wood' });
  for (const z of [-0.14, -0.08, 0.08, 0.14]) boxB(mb, 0.4, 0.03, 0.025, G.steel, 0.2, y0 + 0.2, z, { surface: 'metal' });
  cylB(mb, 0.025, 0.035, 0.42, 8, P.iron, 0.1, y0 + 0.2, 0, { surface: 'metal' });
  box(mb, 0.55, 0.03, 0.035, P.accent, 0.3, y0 + 0.72, 0, { rz: 0.45, surface: 'metal' });
  boxB(mb, 0.01, 0.3, 0.01, G.black, 0.54, y0 + 0.54, 0, { surface: 'metal' });
  for (const [x, z] of [[0.3, 0.0], [-0.02, -0.12]]) {
    cylB(mb, 0.04, 0.05, 0.2, 8, K.team, x, y0 + 0.23, z, { team: true, surface: 'cloth' });
    mb.ball(0.038, '#d9a47a', x, y0 + 0.47, z, { surface: 'skin' });
    cylB(mb, 0.03, 0.05, 0.03, 8, '#5a3b20', x, y0 + 0.49, z, { surface: 'cloth' });
  }
}

/** A stretch of railway along x from x0, `len` long: ballast, sleepers and two rails. */
export function track(mb: MB, x0: number, len: number, y0 = 0, w = 0.62) {
  const n = Math.round(len / 0.2);
  boxB(mb, len + 0.04, 0.05, w, '#77706a', x0 + len / 2, y0, 0, { surface: 'rock' });
  for (let i = 0; i < n; i++) boxB(mb, 0.08, 0.03, 0.56, '#5b4632', x0 + (i + 0.5) * len / n, y0 + 0.04, 0, { surface: 'wood' });
  for (const s of [-1, 1]) boxB(mb, len + 0.03, 0.04, 0.035, '#a9afb4', x0 + len / 2, y0 + 0.06, s * 0.21, { surface: 'metal' });
}

/** Station hall with clock tower, a glazed platform roof and the track; the train is away while it carries troops. */
function trainStation(mb: MB, here: boolean) {
  plinth(mb, 3.86, 3.86, 0.1);
  const y0 = 0.1;
  pave(mb, 3.86, y0);
  // booking hall between two wings
  const top = block(mb, 1.1, 1.5, -1.15, 0.1, y0, 2, 0.55, [[1, 0], [-1, 0]], true);
  roof(mb, 1.1, 1.5, -1.15, 0.1, top);
  const wing = block(mb, 0.85, 0.9, -1.2, 1.3, y0, 1, 0.65, [[1, 0], [0, 1], [-1, 0]]);
  roof(mb, 0.85, 0.9, -1.2, 1.3, wing);
  clockTower(mb, -1.15, -1.15, y0, 0.72, 2.1);
  for (const z of [-0.25, 0.45]) gate(mb, -0.575, z, y0, 1, 0, 0.36, 0.44);
  box(mb, 0.02, 0.17, 1.2, K.team, -0.55, y0 + 0.68, 0.1, { team: true, surface: 'cloth' });
  // platform under an iron and glass roof
  boxB(mb, 0.9, 0.12, 3.5, P.band, 0.62, y0, 0, { surface: 'stone' });
  for (let i = 0; i < 6; i++) {
    const z = -1.6 + i * 0.64;
    cylB(mb, 0.022, 0.03, 0.85, 8, P.iron, 0.64, y0 + 0.12, z, { surface: 'metal' });
    box(mb, 0.95, 0.03, 0.03, P.iron, 0.57, y0 + 0.98, z, { rz: 0.1, surface: 'metal' });
  }
  box(mb, 0.95, 0.02, 3.4, G.glass, 0.57, y0 + 1.01, 0, { rz: 0.1, surface: 'skin' });
  for (const s of [-1, 1]) box(mb, 0.03, 0.06, 3.44, P.iron, 0.57 + s * 0.475, y0 + 1.0 + s * 0.047, 0, { surface: 'metal' });
  for (const z of [-1.28, 1.28]) { box(mb, 0.14, 0.03, 0.4, K.timber, 0.42, y0 + 0.24, z, { surface: 'wood' }); boxB(mb, 0.1, 0.1, 0.3, G.black, 0.42, y0 + 0.12, z, { surface: 'metal' }); }
  crate(mb, 0.47, -0.65, y0 + 0.12, 0.16, 0.3); sack(mb, 0.52, 0.75, y0 + 0.12); barrel(mb, 0.42, 0.6, y0 + 0.12);
  // the track runs through, on to the open line at both ends; signal at the platform's end
  mb.push(1.5, y0, 0, 0, -Math.PI / 2, 0); track(mb, -2, 4); mb.pop();
  cylB(mb, 0.02, 0.03, 1.1, 8, P.band, 1.08, y0, 1.84, { surface: 'metal' });
  box(mb, 0.03, 0.08, 0.34, '#b8342a', 1.08, y0 + 1.02, 1.68, { rx: here ? 0 : -0.7, surface: 'metal' });
  if (here) { mb.push(1.5, y0 + 0.1, 1.65, 0, -Math.PI / 2, 0); engine(mb, 0); coach(mb, -1.96, 0); coach(mb, -2.86, 0); mb.pop(); }
  lamp(mb, 1.08, -1.84, y0);
  coal(mb, -0.2, -1.6, y0, 0.16);
  banner(mb, -1.75, y0, -1.75, 1.6, 0.36);
}

function siegeWorkshop(mb: MB) {
  plinth(mb, 2.86, 2.86, 0.1);
  const y0 = 0.1;
  pave(mb, 2.86, y0);
  // gun foundry: open assembly hall under a travelling crane, a barrel on trestles
  const top = block(mb, 0.8, 2.3, -0.95, 0, y0, 2, 0.46, [[0, 1], [0, -1]]);
  roof(mb, 0.8, 2.3, -0.95, 0, top);
  stacks(mb, 'siege_workshop', y0);
  for (const z of [-1.2, -0.4, 0.4, 1.2]) { boxB(mb, 0.07, 0.95, 0.07, P.iron, 1.0, y0, z, { surface: 'metal' }); box(mb, 1.55, 0.05, 0.05, P.iron, 0.22, y0 + 0.97, z, { surface: 'metal' }); }
  for (const x of [1.0, -0.45]) box(mb, 0.07, 0.06, 2.5, P.iron, x, y0 + 0.99, 0, { surface: 'metal' });
  for (const s of [-1, 1]) mb.push(0.28, y0 + 1.02, s * 0.82, 0, 0, 0), box(mb, 1.6, 0.035, 0.75, P.roof, 0, 0.08, 0, { surface: P.roofS }), mb.pop();
  // crane bridge with hook
  box(mb, 1.45, 0.08, 0.1, P.accent, 0.28, y0 + 0.88, 0.1, { surface: 'metal' });
  boxB(mb, 0.012, 0.3, 0.012, G.black, 0.35, y0 + 0.56, 0.1, { surface: 'metal' });
  cyl(mb, 0.08, 0.12, 1.15, 14, G.black, 0.3, y0 + 0.48, 0.1, { rz: Math.PI / 2 - 0.03, surface: 'metal' });
  for (const x of [-0.1, 0.65]) for (const s of [-1, 1]) box(mb, 0.05, 0.46, 0.05, K.timber, x, y0 + 0.2, 0.1 + s * 0.13, { rx: s * 0.4, surface: 'wood' });
  for (const z of [-0.85, 0.95]) { cyl(mb, 0.24, 0.24, 0.05, 16, G.rust, 0.35, y0 + 0.25, z, { rx: Math.PI / 2 - 0.2, surface: 'wood' }); cyl(mb, 0.06, 0.06, 0.09, 10, G.black, 0.35, y0 + 0.25, z, { rx: Math.PI / 2 - 0.2, surface: 'metal' }); }
  for (let r = 0; r < 3; r++) for (let i = 0; i < 3 - r; i++) cyl(mb, 0.05, 0.05, 0.22, 10, '#a9793a', 0.85, y0 + 0.05 + r * 0.09, -0.75 + (i - (2 - r) / 2) * 0.105, { rz: Math.PI / 2, surface: 'gold' });
  coal(mb, 1.2, -1.15, y0, 0.16);
  lamp(mb, 1.28, 0.0, y0);
  banner(mb, 1.28, y0, 1.28, 1.35, 0.35);
}

function mill(mb: MB) {
  plinth(mb, 1.86, 1.86, 0.08);
  const y0 = 0.1;
  pave(mb, 1.86, y0);
  // steam grain mill with two iron silos and a conveyor
  const top = block(mb, 0.95, 0.85, 0.0, -0.3, y0, 2, 0.45, [[1, 0], [0, -1]]);
  roof(mb, 0.95, 0.85, 0.0, -0.3, top);
  stacks(mb, 'mill', y0);
  gate(mb, 0.475, -0.3, y0, 1, 0, 0.26, 0.36, true);
  for (const x of [-0.5, 0.05]) {
    cylB(mb, 0.24, 0.24, 0.85, 16, G.steel, x, y0 + 0.05, 0.5, { surface: 'metal' });
    for (const h of [0.2, 0.5, 0.8]) cylB(mb, 0.25, 0.25, 0.02, 16, G.black, x, y0 + h, 0.5, { surface: 'metal' });
    cylB(mb, 0.03, 0.26, 0.2, 16, P.roof, x, y0 + 0.9, 0.5, { surface: P.roofS });
  }
  box(mb, 0.09, 0.07, 0.95, P.iron, 0.3, y0 + 0.95, 0.15, { rx: 0.25, surface: 'metal' });
  for (let i = 0; i < 4; i++) sack(mb, 0.6 + (i % 2) * 0.13, 0.3 + (i >> 1) * 0.13, y0);
  hay(mb, 0.65, 0.72, y0);
  banner(mb, 0.78, 0.1, -0.78, 0.85, 0.22);
}

function lumberCamp(mb: MB) {
  plinth(mb, 1.86, 1.86, 0.05);
  const y0 = 0.07;
  // steam saw: iron shed, big circular blade in a table, log under the saw
  for (const [sx, sz] of CORNERS) boxB(mb, 0.05, 0.75, 0.05, P.iron, sx * 0.68, y0, -0.1 + sz * 0.45, { surface: 'metal' });
  if (REG === 'o' || REG === 'e') roof(mb, 1.45, 0.95, 0, -0.1, y0 + 0.75); else vault2(mb, 1.5, 1.05, 0, -0.1, y0 + 0.73);
  stacks(mb, 'lumber_camp', y0);
  boiler(mb, -0.45, -0.6, y0, 0.11, 0.4);
  boxB(mb, 1.0, 0.2, 0.3, '#8a6a46', 0.1, y0, 0.0, { surface: 'wood' });
  cyl(mb, 0.24, 0.24, 0.02, 24, G.steel, 0.1, y0 + 0.24, 0.0, { rx: Math.PI / 2, surface: 'metal' });
  for (let i = 0; i < 16; i++) box(mb, 0.04, 0.04, 0.018, G.steel, 0.1 + Math.cos(i * Math.PI / 8) * 0.24, y0 + 0.24 + Math.sin(i * Math.PI / 8) * 0.24, 0, { rz: i * Math.PI / 8 + 0.6, surface: 'metal' });
  cyl(mb, 0.07, 0.07, 0.6, 9, K.log, -0.25, y0 + 0.27, 0.06, { rz: Math.PI / 2, surface: 'bark' });
  for (let r = 0; r < 4; r++) boxB(mb, 0.75, 0.03, 0.26, r % 2 ? '#c49a62' : '#b48a54', 0.3, y0 + r * 0.045, 0.62, { surface: 'wood' });
  woodpile(mb, -0.45, 0.62, y0, 0.6, 'x');
  banner(mb, 0.8, y0, 0.78, 0.9, 0.24);
}
/** Curved corrugated-iron roof along x. */
function vault2(mb: MB, len: number, w: number, x: number, z: number, y0: number) {
  for (let k = 0; k < 8; k++) {
    const a0 = Math.PI * (0.16 + 0.68 * k / 8), a1 = Math.PI * (0.16 + 0.68 * (k + 1) / 8), r = w / 2 / Math.cos(Math.PI * 0.16), dy = Math.sin(Math.PI * 0.16) * r;
    const z0 = Math.cos(a0) * r, z1 = Math.cos(a1) * r, h0 = Math.sin(a0) * r - dy, h1 = Math.sin(a1) * r - dy;
    box(mb, len, 0.025, Math.hypot(z1 - z0, h1 - h0) + 0.02, k % 2 ? P.roof : G.steel, x, y0 + (h0 + h1) / 2, z + (z0 + z1) / 2, { rx: -Math.atan2(h1 - h0, z1 - z0), surface: 'metal' });
  }
}

function miningCamp(mb: MB) {
  plinth(mb, 1.86, 1.86, 0.05);
  const y0 = 0.07;
  // winding tower over the shaft, engine house, ore tub on rails
  const tx = 0.1, tz = -0.15;
  for (const [sx, sz] of CORNERS) box(mb, 0.05, 1.5, 0.05, P.iron, tx + sx * 0.24, y0 + 0.74, tz + sz * 0.24, { rz: sx * 0.13, rx: -sz * 0.13, surface: 'metal' });
  for (const [h, w] of [[0.4, 0.58], [0.85, 0.46], [1.3, 0.36]]) for (const s of [-1, 1]) { box(mb, w, 0.03, 0.03, P.iron, tx, y0 + h, tz + s * w / 2, { surface: 'metal' }); box(mb, 0.03, 0.03, w, P.iron, tx + s * w / 2, y0 + h, tz, { surface: 'metal' }); }
  boxB(mb, 0.5, 0.05, 0.4, P.iron, tx, y0 + 1.45, tz, { surface: 'metal' });
  for (const s of [-1, 1]) {
    cyl(mb, 0.2, 0.2, 0.025, 20, G.rust, tx, y0 + 1.7, tz + s * 0.08, { rx: Math.PI / 2, surface: 'metal' });
    cyl(mb, 0.16, 0.16, 0.03, 20, G.black, tx, y0 + 1.7, tz + s * 0.08, { rx: Math.PI / 2, surface: 'metal' });
  }
  box(mb, 0.95, 0.014, 0.014, G.black, tx - 0.42, y0 + 1.3, tz + 0.08, { rz: 0.95, surface: 'metal' });
  cylB(mb, 0.18, 0.2, 0.12, 14, P.brick, tx, y0, tz, { surface: P.brickS }); cylB(mb, 0.14, 0.14, 0.01, 14, '#141414', tx, y0 + 0.12, tz, { surface: 'cloth' });
  const top = block(mb, 0.5, 0.6, -0.6, 0.1, y0, 1, 0.5, [[1, 0]]);
  roof(mb, 0.5, 0.6, -0.6, 0.1, top);
  stacks(mb, 'mining_camp', y0);
  for (const s of [-1, 1]) box(mb, 1.5, 0.025, 0.025, G.steel, 0.1, y0 + 0.03, 0.62 + s * 0.09, { surface: 'metal' });
  for (let i = 0; i < 7; i++) box(mb, 0.05, 0.02, 0.28, K.timber, -0.55 + i * 0.21, y0 + 0.01, 0.62, { surface: 'wood' });
  boxB(mb, 0.3, 0.16, 0.2, P.iron, 0.45, y0 + 0.09, 0.62, { surface: 'metal' });
  for (const [sx, sz] of CORNERS) cyl(mb, 0.045, 0.045, 0.02, 10, G.black, 0.45 + sx * 0.09, y0 + 0.07, 0.62 + sz * 0.09, { rx: Math.PI / 2, surface: 'metal' });
  for (let i = 0; i < 5; i++) mb.bead(0.05, i % 2 ? K.gold : '#8f8a80', 0.36 + (i % 3) * 0.09, y0 + 0.27, 0.58 + (i % 2) * 0.08, { surface: 'rock' });
  coal(mb, 0.65, -0.6, y0, 0.17);
  banner(mb, -0.8, y0, -0.75, 0.9, 0.24);
}

function dock(mb: MB) {
  const y0 = 0.25;
  // iron pier with a brick warehouse and a steam crane
  for (const x of [-1.3, 0, 1.3]) for (const z of [-1.3, 0, 1.3]) { cylB(mb, 0.07, 0.07, 1.2, 10, P.iron, x, -0.95, z, { surface: 'metal' }); }
  boxB(mb, 2.9, 0.1, 2.9, G.pave, 0, 0.15, 0, { surface: 'brick' });
  for (const s of [-1, 1]) { box(mb, 2.94, 0.12, 0.05, P.iron, 0, 0.19, s * 1.45, { surface: 'metal' }); box(mb, 0.05, 0.12, 2.94, P.iron, s * 1.45, 0.19, 0, { surface: 'metal' }); }
  const top = block(mb, 1.1, 1.5, -0.7, -0.4, y0, 2, 0.45, [[1, 0], [0, 1]], true);
  roof(mb, 1.1, 1.5, -0.7, -0.4, top);
  stacks(mb, 'dock', y0);
  for (const z of [-0.75, -0.1]) gate(mb, -0.145, z, y0, 1, 0, 0.36, 0.36, z > -0.5);
  // steam crane
  const cx = 0.75, cz = -0.75;
  cylB(mb, 0.24, 0.28, 0.16, 14, G.black, cx, y0, cz, { surface: 'metal' });
  boxB(mb, 0.42, 0.32, 0.32, P.accent, cx - 0.05, y0 + 0.16, cz, { surface: 'metal' });
  cylB(mb, 0.09, 0.09, 0.42, 12, G.black, cx - 0.2, y0 + 0.3, cz, { surface: 'metal' });
  for (const s of [-1, 1]) box(mb, 1.35, 0.045, 0.04, P.iron, cx + 0.4, y0 + 0.95, cz + s * 0.08, { rz: 0.98, surface: 'metal' });
  for (let i = 0; i < 6; i++) box(mb, 0.03, 0.03, 0.18, P.iron, cx + 0.1 + i * 0.125, y0 + 0.5 + i * 0.186, cz, { surface: 'metal' });
  box(mb, 1.45, 0.01, 0.01, G.black, cx + 0.3, y0 + 1.03, cz, { rz: 0.72, surface: 'metal' });
  boxB(mb, 0.01, 0.75, 0.01, G.black, cx + 0.77, y0 + 0.76, cz, { surface: 'metal' }); crate(mb, cx + 0.77, cz, y0 + 0.56, 0.2);
  for (const [x, z, s] of [[0.5, 0.7, 0.2], [0.75, 0.75, 0.24], [0.62, 0.95, 0.18]]) crate(mb, x, z, y0, s, x);
  for (let i = 0; i < 4; i++) barrel(mb, -0.9 + i * 0.2, 1.0, y0);
  for (const z of [-1.3, 0.1, 1.3]) { cylB(mb, 0.05, 0.06, 0.13, 10, G.black, 1.32, y0, z, { surface: 'metal' }); }
  lamp(mb, 1.3, 0.7, y0); lamp(mb, 0.0, 1.3, y0);
  banner(mb, 1.25, y0, 1.25, 1.1, 0.38);
}

/** Star of the defences: an iron gun turret, used on top of towers and castle bastions. */
function turret(mb: MB, x: number, z: number, y0: number, r: number, dir: number) {
  cylB(mb, r * 1.12, r * 1.18, 0.08, 16, P.band, x, y0, z, { surface: 'stone' });
  cylB(mb, r * 0.95, r, r * 0.7, 16, G.black, x, y0 + 0.08, z, { surface: 'metal' });
  mb.add(HEMI, P.iron, x, y0 + 0.08 + r * 0.7, z, { surface: 'metal' }, r * 0.95, r * 0.5, r * 0.95);
  for (let i = 0; i < 12; i++) mb.bead(0.012, P.accent, x + Math.cos(i * Math.PI / 6) * r, y0 + 0.12, z + Math.sin(i * Math.PI / 6) * r, { surface: 'gold' });
  cyl(mb, r * 0.13, r * 0.18, r * 1.7, 10, G.steel, x + Math.cos(dir) * r * 1.4, y0 + 0.08 + r * 0.5, z - Math.sin(dir) * r * 1.4, { ry: dir, rz: Math.PI / 2 - 0.08, surface: 'metal' });
}

function watchTower(mb: MB) {
  plinth(mb, 0.98, 0.98, 0.06);
  const y0 = 0.06, h = 2.35;
  mb.add(new THREE.CylinderGeometry(0.34, 0.5, 1, 8), P.brick, 0, y0 + h / 2, 0, { ry: Math.PI / 8, surface: P.brickS }, 1, h, 1);
  for (const k of [0.3, 0.6, 0.85]) cylB(mb, 0.5 - 0.16 * k + 0.02, 0.5 - 0.16 * k + 0.025, 0.05, 8, P.band, 0, y0 + h * k, 0, { ry: Math.PI / 8, surface: 'stone' });
  for (const [nx, nz] of [[1, 0], [0, 1], [0, -1], [-1, 0]]) win(mb, nx * 0.4, y0 + h * 0.45, nz * 0.4, nx, nz, 0.1, 0.2, nx === 1);
  cylB(mb, 0.47, 0.34, 0.16, 16, P.brick, 0, y0 + h, 0, { surface: P.brickS });
  cylB(mb, 0.48, 0.48, 0.04, 16, P.band, 0, y0 + h + 0.16, 0, { surface: 'stone' });
  turret(mb, 0, 0, y0 + h + 0.2, 0.3, 0);
  box(mb, 0.014, 0.4, 0.22, K.team, 0.4, y0 + h * 0.75, 0, { team: true, surface: 'cloth' });
  banner(mb, -0.2, y0 + h + 0.5, 0, 0.6, 0.22);
}

function castle(mb: MB) {
  plinth(mb, 3.86, 3.86, 0.15);
  const y0 = 0.15, S = 3.1;
  // fortress of brick and concrete: sloping casemates, gun turrets on the corners, a keep with signal mast
  mansardWall(mb, S + 0.4, S, 1.15, y0);
  for (const s of [-1, 1]) for (let i = 0; i < 4; i++) {
    const u = -1.0 + i * 0.67;
    for (const [x, z, nx, nz] of [[s * 1.62, u, s, 0], [u, s * 1.62, 0, s]]) {
      if (nx === 1 && Math.abs(u) < 0.4) continue;
      box(mb, nx ? 0.12 : 0.3, 0.2, nz ? 0.12 : 0.3, P.band, x, y0 + 0.62, z, { surface: 'stone' });
      box(mb, nx ? 0.14 : 0.18, 0.1, nz ? 0.14 : 0.18, G.black, x, y0 + 0.62, z, { surface: 'cloth' });
      cyl(mb, 0.03, 0.035, 0.3, 8, G.steel, x + nx * 0.1, y0 + 0.62, z + nz * 0.1, { ...(nx ? { rz: Math.PI / 2 } : { rx: Math.PI / 2 }), surface: 'metal' });
    }
  }
  for (const [sx, sz] of CORNERS) {
    mb.add(new THREE.CylinderGeometry(0.46, 0.6, 1, 12), P.brick, sx * 1.42, y0 + 0.72, sz * 1.42, { surface: P.brickS }, 1, 1.45, 1);
    for (const h of [0.5, 1.0]) cylB(mb, 0.6 - h * 0.09, 0.62 - h * 0.09, 0.06, 12, P.band, sx * 1.42, y0 + h, sz * 1.42, { surface: 'stone' });
    turret(mb, sx * 1.42, sz * 1.42, y0 + 1.45, 0.42, Math.atan2(-sz, sx));
  }
  const top = block(mb, 1.4, 1.4, -0.1, 0, y0 + 1.1, 3, 0.46);
  roof(mb, 1.4, 1.4, -0.1, 0, top);
  for (const [sx, sz] of CORNERS) { cylB(mb, 0.13, 0.13, 1.75, 10, P.brick, -0.1 + sx * 0.7, y0 + 1.1, sz * 0.7, { surface: P.brickS }); cylB(mb, 0.004, 0.17, 0.35, 10, REG === 'n' ? P.accent : P.roof, -0.1 + sx * 0.7, y0 + 2.85, sz * 0.7, { surface: P.roofS }); }
  gate(mb, 1.68, 0, y0, 1, 0, 0.55, 0.62, true);
  for (const s of [-1, 1]) { wallBanner(mb, 0.63, y0 + 2.4, s * 0.35, 0.6, 0.24); lamp(mb, 1.82, s * 0.5, y0); }
  banner(mb, -0.1, top + (REG === 'n' ? 0.95 : REG === 'o' ? 0.75 : 0.45), 0, 1.0, 0.5);
}
/** Battered fortress wall with an earth-covered roof. */
function mansardWall(mb: MB, w0: number, w1: number, h: number, y0: number) {
  mb.add(taper(w0 / 2, w1 / 2, h), P.brick, 0, y0, 0, { surface: P.brickS });
  boxB(mb, w1 + 0.1, 0.08, w1 + 0.1, P.band, 0, y0 + h - 0.04, 0, { surface: 'stone' });
  boxB(mb, w1 - 0.15, 0.03, w1 - 0.15, '#6f8a45', 0, y0 + h + 0.04, 0, { surface: 'leaf' });
}

/** Returns true when there is an Industrial Age model for this building type. */
export function industrialBuilding(mb: MB, t: string, variant: number): boolean {
  P = PAL[REG];
  switch (t) {
    case 'house': house(mb, variant); return true;
    case 'town_center': townCenter(mb); return true;
    case 'barracks': barracks(mb); return true;
    case 'archery_range': archeryRange(mb); return true;
    case 'stable': stable(mb); return true;
    case 'blacksmith': blacksmith(mb); return true;
    case 'market': market(mb); return true;
    case 'monastery': monastery(mb); return true;
    case 'university': university(mb); return true;
    case 'bank': bank(mb); return true;
    case 'factory': factory(mb); return true;
    case 'train_station': trainStation(mb, variant === 0); return true;
    case 'siege_workshop': siegeWorkshop(mb); return true;
    case 'mill': mill(mb); return true;
    case 'lumber_camp': lumberCamp(mb); return true;
    case 'mining_camp': miningCamp(mb); return true;
    case 'dock': dock(mb); return true;
    case 'watch_tower': watchTower(mb); return true;
    case 'castle': castle(mb); return true;
  }
  return false;
}
