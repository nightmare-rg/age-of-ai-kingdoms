// AoE4-style buildings for the realistic renderer.
// Models face +X (doors on +X), origin at ground centre, footprint size s → extent ±s/2.
// Tiers follow the ages: 1 log & thatch, 2 timber-frame & shingle, 3 stone + timber & clay tile, 4 dressed stone & slate, 5 Renaissance sandstone & terracotta.

import * as THREE from 'three';
import type { MB, Col } from './mb';
import type { Surface } from './surfaces';
import { industrialBuilding } from './buildings-industrial';

export const K = {
  plaster: '#e8dfc8', timber: '#4f3624', log: '#7a5a3c', logEnd: '#b08a5e', stone: '#bdb5a5', dstone: '#958d7f', quoin: '#d2cab8',
  thatch: '#c8a556', shingle: '#7f5b3b', tile: '#ad5a3d', slate: '#5a6878', gold: '#d9aa3a', iron: '#5d6168',
  door: '#5a3a24', glass: '#2a2a2e', straw: '#d8b862', sack: '#cdbb94', crate: '#9a7a52', leaf: '#4d6a30', soil: '#6d4a2e',
  white: '#efe8da', team: '#ffffff', glow: '#ff9a3a', water: '#4a6a78',
};

export interface Tier { wall: Col; wallS: Surface; roof: Col; roofS: Surface; frame: boolean; stone: boolean; logs: boolean; trim: Col }
/** Regional building style of the civilisation being drawn: w western Europe, n Nordic, o Oriental, e East Asian. */
export type Region = 'w' | 'n' | 'o' | 'e';
export let REG: Region = 'w';

function tierStyle(t: number): Tier {
  if (REG === 'n') {
    if (t <= 1) return { wall: K.log, wallS: 'wood', roof: '#7a8a46', roofS: 'thatch', frame: false, stone: false, logs: true, trim: '#8a2f22' };
    if (t <= 2) return { wall: '#5b4532', wallS: 'wood', roof: '#7a8a46', roofS: 'thatch', frame: false, stone: false, logs: false, trim: '#8a2f22' };
    if (t <= 3) return { wall: '#4f3b2a', wallS: 'wood', roof: '#5a4636', roofS: 'slate', frame: false, stone: true, logs: false, trim: '#8a2f22' };
    return { wall: '#5b4532', wallS: 'wood', roof: '#3c4650', roofS: 'slate', frame: false, stone: true, logs: false, trim: K.gold };
  }
  if (REG === 'o') {
    if (t <= 1) return { wall: '#c9a87a', wallS: 'plaster', roof: '#c9a87a', roofS: 'plaster', frame: false, stone: false, logs: false, trim: '#8a6a46' };
    return { wall: '#e6d0a8', wallS: 'plaster', roof: '#e6d0a8', roofS: 'plaster', frame: false, stone: t >= 3, logs: false, trim: t >= 3 ? '#2f8fa0' : '#8a6a46' };
  }
  if (REG === 'e') {
    if (t <= 1) return { wall: '#d9cdb4', wallS: 'plaster', roof: K.thatch, roofS: 'thatch', frame: false, stone: false, logs: false, trim: '#5a3a24' };
    if (t === 2) return { wall: '#ece4d4', wallS: 'plaster', roof: '#5a4a3c', roofS: 'tile', frame: false, stone: false, logs: false, trim: '#8e2a1e' };
    return { wall: '#ece4d4', wallS: 'plaster', roof: '#50565c', roofS: 'tile', frame: false, stone: true, logs: false, trim: t >= 4 ? K.gold : '#8e2a1e' };
  }
  if (t <= 1) return { wall: K.log, wallS: 'wood', roof: K.thatch, roofS: 'thatch', frame: false, stone: false, logs: true, trim: K.timber };
  if (t === 2) return { wall: K.plaster, wallS: 'plaster', roof: K.shingle, roofS: 'tile', frame: true, stone: false, logs: false, trim: K.timber };
  if (t === 3) return { wall: K.plaster, wallS: 'plaster', roof: K.tile, roofS: 'tile', frame: true, stone: true, logs: false, trim: K.timber };
  // 5 Renaissance: warm cream sandstone, terracotta roofs, gilded trim
  if (t >= 5) return { wall: '#f2dfb4', wallS: 'stone', roof: '#b5532e', roofS: 'tile', frame: false, stone: true, logs: false, trim: K.gold };
  // 4 Imperial: bright rendered walls on a stone base, light quoins, blue slate roofs with dormers
  return { wall: '#efe2c4', wallS: 'plaster', roof: '#4a86dc', roofS: 'slate', frame: false, stone: true, logs: false, trim: K.gold };
}

// ---------------------------------------------------------------- geometry

export const TRI = (() => {
  // unit gable infill: triangle in the YZ plane (z ∈ [-.5,.5], y ∈ [0,1]), thickness 1 along X
  const s = new THREE.Shape();
  s.moveTo(-0.5, 0); s.lineTo(0.5, 0); s.lineTo(0, 1); s.lineTo(-0.5, 0);
  const g = new THREE.ExtrudeGeometry(s, { depth: 1, bevelEnabled: false });
  g.translate(0, 0, -0.5);
  g.rotateY(Math.PI / 2);
  return g;
})();
const CYL = new Map<string, THREE.BufferGeometry>();
function cylG(rt: number, rb: number, seg: number) {
  const k = `${rt}|${rb}|${seg}`;
  let g = CYL.get(k);
  if (!g) { g = new THREE.CylinderGeometry(rt, rb, 1, seg, 1); CYL.set(k, g); }
  return g;
}

type O = { team?: boolean; rx?: number; ry?: number; rz?: number; surface?: Surface };
export const box = (mb: MB, w: number, h: number, d: number, c: Col, x: number, y: number, z: number, o: O = {}) => mb.box(w, h, d, c, x, y, z, o);
export const boxB = (mb: MB, w: number, h: number, d: number, c: Col, x: number, y: number, z: number, o: O = {}) => mb.box(w, h, d, c, x, y + h / 2, z, o);
export const cyl = (mb: MB, rt: number, rb: number, h: number, seg: number, c: Col, x: number, y: number, z: number, o: O = {}) => mb.add(cylG(rt, rb, seg), c, x, y, z, o, 1, h, 1);
export const cylB = (mb: MB, rt: number, rb: number, h: number, seg: number, c: Col, x: number, y: number, z: number, o: O = {}) => cyl(mb, rt, rb, h, seg, c, x, y + h / 2, z, o);

// ---------------------------------------------------------------- kit

export function plinth(mb: MB, w: number, d: number, h = 0.1) {
  // deep footing: on slopes the downhill side shows a built-up stone foundation
  boxB(mb, w - 0.12, h + 1.6, d - 0.12, K.dstone, 0, -1.6, 0, { surface: 'stone' });
  // a low bank of trodden earth instead of a hard square slab
  cylB(mb, (w - 0.16) * Math.SQRT1_2, (w + 0.24) * Math.SQRT1_2, h + 0.045, 4, '#a89878', 0, -0.02, 0, { surface: 'soil', ry: Math.PI / 4 });
}

/** Walls of a block (centre x,z; footprint w×d; from y0 up h). */
function walls(mb: MB, st: Tier, w: number, d: number, h: number, x = 0, z = 0, y0 = 0, stoneBase = st.stone) {
  if (st.logs) {
    // stacked logs with notched, protruding corners
    const rows = Math.max(3, Math.round(h / 0.1));
    const r = h / rows / 2;
    for (let i = 0; i < rows; i++) {
      const y = y0 + r + i * 2 * r;
      const along = i % 2 === 0;
      for (const s of [-1, 1]) {
        if (along) cyl(mb, r, r, w + 0.1, 8, K.log, x, y, z + s * (d / 2 - r), { rz: Math.PI / 2, surface: 'bark' });
        else cyl(mb, r, r, d + 0.1, 8, K.log, x + s * (w / 2 - r), y, z, { rx: Math.PI / 2, surface: 'bark' });
      }
    }
    boxB(mb, w - 0.06, h, d - 0.06, '#8a6a48', x, y0, z, { surface: 'wood' });
    return;
  }
  boxB(mb, w, h, d, st.wall, x, y0, z, { surface: st.wallS });
  if (stoneBase && st.frame) {
    const sb = Math.min(h, 0.42);
    boxB(mb, w + 0.03, sb, d + 0.03, K.stone, x, y0, z, { surface: 'stone' });
    quoins(mb, w + 0.03, d + 0.03, sb, x, z, y0);
    if (h > sb + 0.05) frame(mb, w, d, h - sb, x, z, y0 + sb);
  } else if (st.frame) {
    frame(mb, w, d, h, x, z, y0);
  } else if (REG === 'e') {
    // lacquered posts and a dark tie beam
    if (stoneBase) boxB(mb, w + 0.04, Math.min(h, 0.16), d + 0.04, K.dstone, x, y0, z, { surface: 'stone' });
    for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) cylB(mb, 0.03, 0.03, h, 8, '#8e2a1e', x + sx * w / 2, y0, z + sz * d / 2, { surface: 'wood' });
    for (const s of [-1, 1]) {
      for (let i = 1; i < Math.round(w / 0.45); i++) cylB(mb, 0.024, 0.024, h, 8, '#8e2a1e', x - w / 2 + i * w / Math.round(w / 0.45), y0, z + s * (d / 2 + 0.01), { surface: 'wood' });
      for (let i = 1; i < Math.round(d / 0.45); i++) cylB(mb, 0.024, 0.024, h, 8, '#8e2a1e', x + s * (w / 2 + 0.01), y0, z - d / 2 + i * d / Math.round(d / 0.45), { surface: 'wood' });
    }
    box(mb, w + 0.05, 0.05, d + 0.05, '#2e2420', x, y0 + h - 0.03, z, { surface: 'wood' });
  } else if (REG === 'o') {
    // smooth mud plaster with a tiled frieze and a parapet line
    if (stoneBase) boxB(mb, w + 0.03, Math.min(h, 0.2), d + 0.03, '#cbb08a', x, y0, z, { surface: 'stone' });
    box(mb, w + 0.02, 0.05, d + 0.02, st.trim, x, y0 + h - 0.06, z, { surface: st.trim === '#2f8fa0' ? 'skin' : 'wood' });
  } else if (REG === 'n') {
    // tarred boards with dark corner posts and red-painted trim
    for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) boxB(mb, 0.06, h, 0.06, '#2e2620', x + sx * w / 2, y0, z + sz * d / 2, { surface: 'wood' });
    box(mb, w + 0.04, 0.04, d + 0.04, st.trim, x, y0 + h - 0.02, z, { surface: 'wood' });
    if (stoneBase) boxB(mb, w + 0.03, Math.min(h, 0.3), d + 0.03, K.dstone, x, y0, z, { surface: 'stone' });
  } else {
    if (stoneBase && st.wallS === 'plaster') boxB(mb, w + 0.03, Math.min(h, 0.26), d + 0.03, K.stone, x, y0, z, { surface: 'stone' });
    quoins(mb, w, d, h, x, z, y0);
    box(mb, w + 0.05, 0.04, d + 0.05, K.quoin, x, y0 + h * 0.55, z, { surface: 'stone' });
  }
}

/** Timber framing: sill, head, posts, a middle rail and diagonal braces on every face. */
function frame(mb: MB, w: number, d: number, h: number, x: number, z: number, y0: number) {
  const t = 0.035;
  for (const [len, other, axis] of [[w, d, 'x'], [d, w, 'z']] as const) {
    for (const s of [-1, 1]) {
      const px = axis === 'x' ? x : x + s * (other / 2 + 0.006);
      const pz = axis === 'x' ? z + s * (other / 2 + 0.006) : z;
      const bw = axis === 'x' ? len + 0.02 : t, bd = axis === 'x' ? t : len + 0.02;
      box(mb, bw, t * 1.2, bd, K.timber, px, y0 + t * 0.6, pz, { surface: 'wood' });
      box(mb, bw, t * 1.2, bd, K.timber, px, y0 + h - t * 0.6, pz, { surface: 'wood' });
      box(mb, bw, t * 0.8, bd, K.timber, px, y0 + h * 0.5, pz, { surface: 'wood' });
      const n = Math.max(2, Math.round(len / 0.34));
      for (let i = 0; i <= n; i++) {
        const u = -len / 2 + (len * i) / n;
        box(mb, axis === 'x' ? t : t, h, axis === 'x' ? t : t, K.timber, axis === 'x' ? x + u : px, y0 + h / 2, axis === 'x' ? pz : z + u, { surface: 'wood' });
        if (i < n && i % 2 === 0) {
          const pw = len / n, ang = Math.atan2(h * 0.5, pw);
          const cu = u + pw / 2, diag = Math.hypot(pw, h * 0.5);
          if (axis === 'x') box(mb, diag, t * 0.8, t, K.timber, x + cu, y0 + h * 0.25, pz, { rz: ang, surface: 'wood' });
          else box(mb, t, t * 0.8, diag, K.timber, px, y0 + h * 0.25, z + cu, { rx: -ang, surface: 'wood' });
        }
      }
    }
  }
}

function quoins(mb: MB, w: number, d: number, h: number, x: number, z: number, y0: number) {
  const n = Math.max(2, Math.round(h / 0.13));
  for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    for (let i = 0; i < n; i++) {
      const long = i % 2 === 0;
      box(mb, long ? 0.12 : 0.07, h / n - 0.012, long ? 0.07 : 0.12, K.quoin, x + sx * (w / 2 - (long ? 0.05 : 0.025)) + sx * 0.012, y0 + (i + 0.5) * (h / n), z + sz * (d / 2 - (long ? 0.025 : 0.05)) + sz * 0.012, { surface: 'stone' });
    }
  }
}

/** Gable roof with thickness, overhangs, gable-end infill and a ridge cap. axis = ridge direction. */
function roof(mb: MB, st: Tier, w: number, d: number, h: number, x: number, z: number, y0: number, axis: 'x' | 'z' = 'x', ov = 0.09, endWall: Col | null = null) {
  if (REG === 'o') { flatRoof(mb, st, w, d, x, z, y0); return; }
  if (REG === 'e' && !st.logs) { asianRoof(mb, st, w, d, h * 0.85, x, z, y0, axis, ov + 0.08); return; }
  if (REG === 'n') { nordicRoof(mb, st, w, d, h * 1.3, x, z, y0, axis, ov, endWall); return; }
  gableRoof(mb, st, w, d, h, x, z, y0, axis, ov, endWall);
}

/** Flat terrace roof with a crenellated parapet; bigger roofs carry a small tiled dome. */
export function flatRoof(mb: MB, st: Tier, w: number, d: number, x: number, z: number, y0: number) {
  boxB(mb, w + 0.04, 0.06, d + 0.04, st.wall, x, y0, z, { surface: 'plaster' });
  for (const [L, D, ax] of [[w, d, 'x'], [d, w, 'z']] as const) {
    const n = Math.max(2, Math.round(L / 0.16));
    for (const s of [-1, 1]) for (let i = 0; i < n; i++) {
      const u = -L / 2 + (i + 0.5) * L / n;
      if (ax === 'x') boxB(mb, L / n * 0.6, 0.08, 0.05, st.wall, x + u, y0 + 0.06, z + s * (D / 2), { surface: 'plaster' });
      else boxB(mb, 0.05, 0.08, L / n * 0.6, st.wall, x + s * (D / 2), y0 + 0.06, z + u, { surface: 'plaster' });
    }
  }
  if (w * d > 1.4) {
    const r = Math.min(w, d) * 0.28;
    cylB(mb, r, r, 0.12, 16, st.wall, x, y0 + 0.06, z, { surface: 'plaster' });
    mb.add(HEMI, '#3a8fb0', x, y0 + 0.18, z, { surface: 'skin' }, r, r * 1.15, r);
    cylB(mb, 0.01, 0.02, r * 0.5, 6, K.gold, x, y0 + 0.18 + r * 1.1, z, { surface: 'gold' });
  }
}

/** Hipped tile roof with upswept eaves, red bracket beam and ridge ornaments. */
export function asianRoof(mb: MB, st: Tier, w: number, d: number, h: number, x: number, z: number, y0: number, axis: 'x' | 'z' = 'x', ov = 0.16) {
  const W = w + ov * 2, D = d + ov * 2;
  box(mb, w + 0.06, 0.06, d + 0.06, '#8e2a1e', x, y0 + 0.02, z, { surface: 'wood' });
  hipShape(mb, W * 0.92, D * 0.92, h, x, z, y0 + 0.05, st.roof, st.roofS, axis);
  // upswept eave skirt
  for (const s of [-1, 1]) {
    box(mb, W, 0.03, 0.2, st.roof, x, y0 + 0.07, z + s * (D / 2 - 0.08), { rx: s * -0.35, surface: st.roofS });
    box(mb, 0.2, 0.03, D, st.roof, x + s * (W / 2 - 0.08), y0 + 0.07, z, { rz: s * 0.35, surface: st.roofS });
  }
  for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) box(mb, 0.18, 0.03, 0.05, st.roof, x + sx * (W / 2 + 0.02), y0 + 0.13, z + sz * (D / 2 + 0.02), { ry: -Math.atan2(sz, sx), rz: 0.55, surface: st.roofS });
  const ridge = Math.abs(W - D) * 0.46;
  const ry = y0 + 0.05 + h;
  if (ridge > 0.05) {
    if ((axis === 'x') === (W > D)) box(mb, axis === 'x' ? ridge * 2 : 0.06, 0.06, axis === 'x' ? 0.06 : ridge * 2, '#2e3236', x, ry, z, { surface: 'tile' });
    for (const e of [-1, 1]) {
      const ex = W > D ? x + e * ridge : x, ez = W > D ? z : z + e * ridge;
      box(mb, 0.05, 0.1, 0.05, st.trim === K.gold ? K.gold : '#2e3236', ex, ry + 0.07, ez, { rz: e * 0.3, surface: st.trim === K.gold ? 'gold' : 'tile' });
    }
  } else mb.bead(0.05, st.trim === K.gold ? K.gold : '#2e3236', x, ry + 0.03, z, { surface: 'gold' });
}

export function hipShape(mb: MB, w: number, d: number, h: number, x: number, z: number, y0: number, col: Col, surf: Surface, axis: 'x' | 'z') {
  void axis;
  mb.pyramid(w, d, h, col, x, y0, z, { surface: surf });
  const ridge = Math.abs(w - d) * 0.5;
  if (ridge > 0.05) {
    if (w > d) mb.add(TRI, col, x, y0, z, { ry: Math.PI / 2, surface: surf }, ridge * 2, h, d * 0.98);
    else mb.add(TRI, col, x, y0, z, { surface: surf }, w * 0.98, h, ridge * 2);
  }
}

/** Steep Nordic gable with crossed barge boards ending in carved dragon heads. */
function nordicRoof(mb: MB, st: Tier, w: number, d: number, h: number, x: number, z: number, y0: number, axis: 'x' | 'z', ov: number, endWall: Col | null) {
  gableRoof(mb, st, w, d, h, x, z, y0, axis, ov, endWall ?? (st.logs ? K.log : '#4a3a2a'));
  const L = axis === 'x' ? w : d;
  for (const e of [-1, 1]) {
    const ex = axis === 'x' ? x + e * (L / 2 + ov) : x, ez = axis === 'x' ? z : z + e * (L / 2 + ov);
    for (const s of [-1, 1]) {
      if (axis === 'x') box(mb, 0.03, 0.26, 0.04, '#2e2620', ex, y0 + h + 0.07, ez + s * 0.05, { rx: s * 0.6, surface: 'wood' });
      else box(mb, 0.04, 0.26, 0.03, '#2e2620', ex + s * 0.05, y0 + h + 0.07, ez, { rz: -s * 0.6, surface: 'wood' });
    }
    mb.bead(0.03, st.trim, ex + (axis === 'x' ? e * 0.04 : 0), y0 + h + 0.19, ez + (axis === 'z' ? e * 0.04 : 0), { surface: 'wood' }, 0.8);
  }
}

export function gableRoof(mb: MB, st: Tier, w: number, d: number, h: number, x: number, z: number, y0: number, axis: 'x' | 'z' = 'x', ov = 0.09, endWall: Col | null = null) {
  const L = axis === 'x' ? w : d, D = axis === 'x' ? d : w;
  const pitch = Math.atan2(h, D / 2);
  const slope = Math.hypot(h, D / 2) + ov;
  const thick = st.roofS === 'thatch' ? 0.07 : 0.035;
  for (const s of [-1, 1]) {
    const off = (D / 4 + Math.cos(pitch) * ov / 2) * s;
    const yy = y0 + h / 2 - Math.sin(pitch) * ov / 2 + thick / 2;
    if (axis === 'x') box(mb, L + ov * 2, thick, slope, st.roof, x, yy, z + off, { rx: s * pitch, surface: st.roofS });
    else box(mb, slope, thick, L + ov * 2, st.roof, x + off, yy, z, { rz: -s * pitch, surface: st.roofS });
    // fascia / barge boards
    if (st.roofS !== 'thatch') {
      for (const e of [-1, 1]) {
        if (axis === 'x') box(mb, 0.03, 0.05, slope, K.timber, x + e * (L / 2 + ov), yy - 0.01, z + off, { rx: s * pitch, surface: 'wood' });
        else box(mb, slope, 0.05, 0.03, K.timber, x + off, yy - 0.01, z + e * (L / 2 + ov), { rz: -s * pitch, surface: 'wood' });
      }
    }
  }
  // gable ends
  const plain = st.frame || (REG === 'w' && st.wallS === 'plaster');
  const gw = endWall ?? (st.frame ? K.plaster : st.logs ? K.log : plain ? st.wall : K.stone);
  for (const e of [-1, 1]) {
    if (axis === 'x') mb.add(TRI, gw, x + e * (L / 2 - 0.02), y0, z, { surface: st.logs ? 'wood' : plain ? 'plaster' : 'stone' }, 0.04, h, D);
    else mb.add(TRI, gw, x, y0, z + e * (L / 2 - 0.02), { ry: Math.PI / 2, surface: st.logs ? 'wood' : plain ? 'plaster' : 'stone' }, 0.04, h, D);
    if (st.frame) {
      // king post on the gable face
      if (axis === 'x') box(mb, 0.035, h * 0.92, 0.035, K.timber, x + e * (L / 2), y0 + h * 0.46, z, { surface: 'wood' });
      else box(mb, 0.035, h * 0.92, 0.035, K.timber, x, y0 + h * 0.46, z + e * (L / 2), { surface: 'wood' });
    }
  }
  // dormers along both slopes of the Imperial roofs
  if (plain && !st.frame && L > 0.8 && h > 0.4) {
    const n = Math.max(1, Math.round(L / 0.85));
    for (const s of [-1, 1]) for (let i = 0; i < n; i++) {
      const u = -L / 2 + (L * (i + 0.5)) / n, v = s * D * 0.27, dy = y0 + h * 0.36;
      const dx = axis === 'x' ? x + u : x + v, dz = axis === 'x' ? z + v : z + u, out = s * 0.12;
      boxB(mb, 0.22, 0.24, 0.22, st.wall, dx, dy, dz, { surface: 'plaster' });
      if (axis === 'x') box(mb, 0.11, 0.13, 0.02, K.glass, dx, dy + 0.13, dz + out, { surface: 'metal' });
      else box(mb, 0.02, 0.13, 0.11, K.glass, dx + out, dy + 0.13, dz, { surface: 'metal' });
      mb.add(TRI, st.roof, dx, dy + 0.23, dz, { ry: axis === 'x' ? Math.PI / 2 : 0, surface: 'slate' }, 0.3, 0.16, 0.32);
    }
  }
  // ridge
  if (st.roofS === 'thatch') {
    if (axis === 'x') cyl(mb, 0.06, 0.06, L + ov * 2, 10, '#a98a44', x, y0 + h + 0.03, z, { rz: Math.PI / 2, surface: 'thatch' });
    else cyl(mb, 0.06, 0.06, L + ov * 2, 10, '#a98a44', x, y0 + h + 0.03, z, { rx: Math.PI / 2, surface: 'thatch' });
  } else {
    if (axis === 'x') box(mb, L + ov * 2, 0.05, 0.08, st.roofS === 'slate' ? '#3e4a58' : '#8a4630', x, y0 + h + 0.025, z, { surface: st.roofS });
    else box(mb, 0.08, 0.05, L + ov * 2, st.roofS === 'slate' ? '#3e4a58' : '#8a4630', x, y0 + h + 0.025, z, { surface: st.roofS });
    if (st.trim === K.gold) for (const e of [-1, 1]) {
      if (axis === 'x') cylB(mb, 0.012, 0.012, 0.16, 6, K.gold, x + e * (L / 2 + ov - 0.02), y0 + h + 0.04, z, { surface: 'gold' });
      else cylB(mb, 0.012, 0.012, 0.16, 6, K.gold, x, y0 + h + 0.04, z + e * (L / 2 + ov - 0.02), { surface: 'gold' });
    }
  }
}

/** Single-pitch lean-to roof sloping down towards +dir. */
function shed(mb: MB, st: Tier, w: number, d: number, hHigh: number, hLow: number, x: number, z: number, y0: number, dir: 'x' | 'z') {
  if (REG === 'o') { boxB(mb, w + 0.1, 0.04, d + 0.1, st.wall, x, y0 + hLow, z, { surface: 'plaster' }); return; }
  const D = dir === 'x' ? w : d, L = dir === 'x' ? d : w;
  const ang = Math.atan2(hHigh - hLow, D);
  const len = Math.hypot(D, hHigh - hLow) + 0.12;
  const y = y0 + (hHigh + hLow) / 2 + 0.02;
  if (dir === 'x') box(mb, len, st.roofS === 'thatch' ? 0.06 : 0.035, L + 0.12, st.roof, x, y, z, { rz: -ang, surface: st.roofS });
  else box(mb, L + 0.12, st.roofS === 'thatch' ? 0.06 : 0.035, len, st.roof, x, y, z, { rx: ang, surface: st.roofS });
}

/** Framed door on the face given by normal (nx,nz). */
function door(mb: MB, x: number, z: number, y0: number, nx: number, nz: number, w = 0.24, h = 0.36, team = false) {
  const o: O = { ry: nx !== 0 ? 0 : Math.PI / 2, surface: 'wood' };
  box(mb, 0.03, h, w, K.door, x + nx * 0.012, y0 + h / 2, z + nz * 0.012, o);
  for (const s of [-1, 1]) box(mb, 0.05, h + 0.03, 0.035, K.timber, x + nx * 0.02 + (nz ? s * (w / 2 + 0.015) : 0), y0 + h / 2, z + nz * 0.02 + (nx ? s * (w / 2 + 0.015) : 0), o);
  box(mb, 0.06, 0.045, w + 0.1, K.timber, x + nx * 0.022, y0 + h + 0.02, z + nz * 0.022, o);
  box(mb, 0.035, 0.012, w * 0.9, K.iron, x + nx * 0.03, y0 + h * 0.3, z + nz * 0.03, { ...o, surface: 'metal' });
  box(mb, 0.035, 0.012, w * 0.9, K.iron, x + nx * 0.03, y0 + h * 0.75, z + nz * 0.03, { ...o, surface: 'metal' });
  box(mb, 0.14, 0.03, w + 0.1, K.dstone, x + nx * 0.06, y0 + 0.015, z + nz * 0.06, { ...o, surface: 'stone' });
  if (team) box(mb, 0.012, 0.12, w * 0.8, K.team, x + nx * 0.035, y0 + h + 0.12, z + nz * 0.035, { ...o, team: true, surface: 'cloth' });
}

function windowW(mb: MB, x: number, y: number, z: number, nx: number, nz: number, w = 0.13, h = 0.17) {
  const o: O = { ry: nx !== 0 ? 0 : Math.PI / 2, surface: 'wood' };
  if (REG === 'o') {
    // pointed arch with a turquoise surround
    box(mb, 0.03, h + 0.04, w + 0.05, '#2f8fa0', x + nx * 0.006, y, z + nz * 0.006, { ...o, surface: 'skin' });
    box(mb, 0.03, h * 0.8, w, '#1e1a16', x + nx * 0.012, y - h * 0.1, z + nz * 0.012, { ...o, surface: 'cloth' });
    if (nx !== 0) mb.add(TRI, '#1e1a16', x + nx * 0.012, y + h * 0.3, z, { surface: 'cloth' }, 0.03, h * 0.35, w);
    else mb.add(TRI, '#1e1a16', x, y + h * 0.3, z + nz * 0.012, { ry: Math.PI / 2, surface: 'cloth' }, 0.03, h * 0.35, w);
    return;
  }
  if (REG === 'e') {
    // paper screen in a dark lattice
    box(mb, 0.025, h, w * 1.3, '#efe6cf', x + nx * 0.008, y, z + nz * 0.008, { ...o, surface: 'cloth' });
    for (const k of [-1, 0, 1]) box(mb, 0.03, h, 0.01, '#2e2420', x + nx * 0.014 + (nz ? k * w * 0.4 : 0), y, z + nz * 0.014 + (nx ? k * w * 0.4 : 0), o);
    for (const k of [-1, 0, 1]) box(mb, 0.03, 0.01, w * 1.3, '#2e2420', x + nx * 0.014, y + k * h * 0.33, z + nz * 0.014, o);
    return;
  }
  box(mb, 0.025, h, w, K.glass, x + nx * 0.008, y, z + nz * 0.008, { ...o, surface: 'cloth' });
  box(mb, 0.04, 0.025, w + 0.06, K.timber, x + nx * 0.018, y + h / 2 + 0.012, z + nz * 0.018, o);
  box(mb, 0.06, 0.022, w + 0.08, K.timber, x + nx * 0.025, y - h / 2 - 0.011, z + nz * 0.025, o);
  box(mb, 0.03, h, 0.012, K.timber, x + nx * 0.02, y, z + nz * 0.02, o);
  for (const s of [-1, 1]) box(mb, 0.02, h, w * 0.5, K.team, x + nx * 0.03 + (nz ? s * (w * 0.78) : 0), y, z + nz * 0.03 + (nx ? s * (w * 0.78) : 0), { ...o, team: true, surface: 'wood' });
}

function chimney(mb: MB, x: number, z: number, y0: number, h: number) {
  boxB(mb, 0.18, h, 0.18, K.dstone, x, y0, z, { surface: 'stone' });
  boxB(mb, 0.22, 0.04, 0.22, K.stone, x, y0 + h, z, { surface: 'stone' });
  boxB(mb, 0.1, 0.05, 0.1, '#3a3430', x, y0 + h + 0.04, z, { surface: 'stone' });
}

export function banner(mb: MB, x: number, y: number, z: number, h = 1.1, w = 0.32) {
  cylB(mb, 0.018, 0.024, h, 8, K.timber, x, y, z, { surface: 'wood' });
  box(mb, 0.02, 0.02, w + 0.06, K.timber, x + 0.02, y + h - 0.04, z, { surface: 'wood' });
  box(mb, 0.012, w * 1.25, w, K.team, x + 0.025, y + h - 0.06 - w * 0.62, z, { team: true, surface: 'cloth' });
  mb.add(TRI, K.team, x + 0.025, y + h - 0.06 - w * 1.25 - w * 0.25, z, { team: true, rx: Math.PI, surface: 'cloth' }, 0.012, w * 0.25, w);
  box(mb, 0.015, 0.02, w + 0.01, K.gold, x + 0.03, y + h - 0.07, z, { surface: 'gold' });
  mb.bead(0.03, K.gold, x, y + h + 0.03, z, { surface: 'gold' });
}

/** Long cloth banner hanging flat on a wall facing +X. */
export function wallBanner(mb: MB, x: number, y: number, z: number, h = 0.5, w = 0.2) {
  box(mb, 0.01, h, w, K.team, x, y - h / 2, z, { team: true, surface: 'cloth' });
  box(mb, 0.012, 0.025, w + 0.04, K.gold, x + 0.002, y, z, { surface: 'gold' });
  box(mb, 0.012, 0.06, 0.03, K.gold, x + 0.004, y - h * 0.45, z, { surface: 'gold' });
}

export function barrel(mb: MB, x: number, z: number, y0 = 0.1, r = 0.075) {
  cylB(mb, r, r * 0.92, r * 2.4, 12, '#8e7353', x, y0, z, { surface: 'wood' });
  for (const k of [0.25, 0.75]) cylB(mb, r * 1.02, r * 1.02, 0.014, 12, K.iron, x, y0 + r * 2.4 * k, z, { surface: 'metal' });
}
export function crate(mb: MB, x: number, z: number, y0 = 0.1, s = 0.14, ry = 0) {
  boxB(mb, s, s, s, K.crate, x, y0, z, { ry, surface: 'wood' });
  box(mb, s * 1.3, 0.014, 0.014, K.timber, x, y0 + s / 2, z + s / 2 + 0.004, { ry, rz: 0.75, surface: 'wood' });
}
export function sack(mb: MB, x: number, z: number, y0 = 0.1) {
  mb.bead(0.06, K.sack, x, y0 + 0.05, z, { surface: 'cloth' }, 1.1);
}
export function woodpile(mb: MB, x: number, z: number, y0 = 0.1, len = 0.5, axis: 'x' | 'z' = 'z') {
  for (let r = 0; r < 3; r++) for (let i = 0; i < 4 - r; i++) {
    const p = (i - (3 - r) / 2) * 0.07;
    if (axis === 'z') cyl(mb, 0.035, 0.035, len, 7, K.log, x + p, y0 + 0.035 + r * 0.06, z, { rx: Math.PI / 2, surface: 'bark' });
    else cyl(mb, 0.035, 0.035, len, 7, K.log, x, y0 + 0.035 + r * 0.06, z + p, { rz: Math.PI / 2, surface: 'bark' });
  }
}
function fence(mb: MB, x0: number, z0: number, x1: number, z1: number, y0 = 0.1) {
  const len = Math.hypot(x1 - x0, z1 - z0), n = Math.max(2, Math.round(len / 0.32));
  const ang = -Math.atan2(z1 - z0, x1 - x0);
  for (let i = 0; i <= n; i++) cylB(mb, 0.016, 0.018, 0.24, 6, K.timber, x0 + ((x1 - x0) * i) / n, y0, z0 + ((z1 - z0) * i) / n, { surface: 'wood' });
  for (const h of [0.1, 0.2]) box(mb, len, 0.025, 0.018, '#6a4a30', (x0 + x1) / 2, y0 + h, (z0 + z1) / 2, { ry: ang, surface: 'wood' });
}
export function cart(mb: MB, x: number, z: number, y0 = 0.1, ry = 0) {
  mb.push(x, y0, z, 0, ry, 0);
  boxB(mb, 0.34, 0.1, 0.22, '#8a6a46', 0, 0.1, 0, { surface: 'wood' });
  for (const s of [-1, 1]) {
    cyl(mb, 0.1, 0.1, 0.025, 12, K.timber, 0, 0.1, s * 0.13, { rx: Math.PI / 2, surface: 'wood' });
    box(mb, 0.36, 0.012, 0.012, K.timber, 0.3, 0.14, s * 0.07, { rz: -0.25, surface: 'wood' });
  }
  sack(mb, -0.05, 0, 0.2); sack(mb, 0.07, 0.03, 0.2);
  mb.pop();
}
export function hay(mb: MB, x: number, z: number, y0 = 0.1) {
  cyl(mb, 0.1, 0.1, 0.18, 12, K.straw, x, y0 + 0.1, z, { rx: Math.PI / 2, surface: 'thatch' });
}
function well(mb: MB, x: number, z: number, y0 = 0.1) {
  cylB(mb, 0.16, 0.17, 0.16, 14, K.stone, x, y0, z, { surface: 'stone' });
  cylB(mb, 0.13, 0.13, 0.01, 14, K.water, x, y0 + 0.15, z, { surface: 'skin' });
  for (const s of [-1, 1]) boxB(mb, 0.03, 0.34, 0.03, K.timber, x, y0 + 0.16, z + s * 0.15, { surface: 'wood' });
  mb.add(TRI, K.shingle, x, y0 + 0.48, z, { ry: Math.PI / 2, surface: 'tile' }, 0.42, 0.14, 0.34);
}

/** Tower cap in the regional style: cone, steep Nordic spire, onion dome or a stacked pagoda roof. */
function spire(mb: MB, st: Tier, r: number, h: number, seg: number, x: number, y: number, z: number, ry = 0) {
  if (REG === 'o') {
    const q = r * 0.72;
    cylB(mb, r * 0.9, r, 0.05, 12, st.trim, x, y, z, { surface: 'stone' });
    mb.add(new THREE.SphereGeometry(1, 16, 10), '#3a8fb0', x, y + q * 0.9, z, { surface: 'skin' }, q, q * 1.1, q);
    mb.add(new THREE.ConeGeometry(q * 0.45, 1, 12), '#3a8fb0', x, y + q * 2.05, z, { surface: 'skin' }, 1, q * 0.8, 1);
    cylB(mb, 0.008, 0.012, q * 0.6, 6, K.gold, x, y + q * 2.4, z, { surface: 'gold' });
    return;
  }
  if (REG === 'e') {
    for (let i = 0; i < 3; i++) {
      const k = 1 - i * 0.25, yy = y + i * h * 0.38;
      hipShape(mb, r * 2.6 * k, r * 2.6 * k, h * 0.2, x, z, yy, st.roof, st.roofS, 'x');
      for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) box(mb, 0.12, 0.025, 0.04, st.roof, x + sx * r * 1.3 * k, yy + 0.04, z + sz * r * 1.3 * k, { ry: -Math.atan2(sz, sx), rz: 0.55, surface: st.roofS });
      if (i < 2) cylB(mb, r * 0.7 * k, r * 0.7 * k, h * 0.18, 8, '#8e2a1e', x, yy + h * 0.18, z, { surface: 'wood' });
    }
    cylB(mb, 0.012, 0.02, h * 0.4, 6, K.gold, x, y + h * 0.9, z, { surface: 'gold' });
    return;
  }
  const hh = REG === 'n' ? h * 1.5 : h;
  mb.add(new THREE.ConeGeometry(r, 1, seg), REG === 'n' && st.roofS === 'slate' ? '#6fae94' : st.roof, x, y + hh / 2, z, { ry, surface: REG === 'n' && st.roofS === 'slate' ? 'skin' : st.roofS }, 1, hh, 1);
}

// ---------------------------------------------------------------- buildings

function house(mb: MB, tier: number, v: number) {
  const st = tierStyle(tier);
  plinth(mb, 1.86, 1.86, 0.08);
  const y0 = 0.1;
  if (v === 1 && tier >= 2) {
    // two storeys with a jettied (overhanging) upper floor, gable facing the street (+X)
    walls(mb, st, 1.1, 0.9, 0.48, -0.08, -0.05, y0);
    walls(mb, { ...st, stone: false }, 1.22, 1.02, 0.42, -0.08, -0.05, y0 + 0.5, false);
    for (let i = 0; i < 4; i++) box(mb, 1.24, 0.03, 0.03, K.timber, -0.08, y0 + 0.49, -0.05 + (i - 1.5) * 0.3, { surface: 'wood' });
    roof(mb, st, 1.22, 1.02, 0.5, -0.08, -0.05, y0 + 0.92, 'x', 0.1);
    door(mb, 0.47, 0.18, y0, 1, 0);
    windowW(mb, 0.47, y0 + 0.27, -0.25, 1, 0);
    windowW(mb, 0.53, y0 + 0.72, -0.2, 1, 0); windowW(mb, 0.53, y0 + 0.72, 0.18, 1, 0);
    windowW(mb, -0.2, y0 + 0.72, 0.465, 0, 1); windowW(mb, 0.2, y0 + 0.72, 0.465, 0, 1);
    chimney(mb, -0.55, -0.4, y0 + 0.9, 0.62);
    barrel(mb, 0.68, 0.62); crate(mb, 0.72, -0.62, 0.1, 0.13, 0.4);
  } else if (v === 2) {
    // L-shaped: main block plus a lean-to with a woodpile
    walls(mb, st, 1.05, 0.82, 0.55, -0.2, -0.25, y0);
    roof(mb, st, 1.05, 0.82, 0.48, -0.2, -0.25, y0 + 0.55, 'x');
    walls(mb, { ...st, stone: false }, 0.55, 0.62, 0.38, 0.12, 0.45, y0, false);
    shed(mb, st, 0.55, 0.62, 0.5, 0.36, 0.12, 0.45, y0, 'z');
    door(mb, 0.33, -0.25, y0, 1, 0);
    windowW(mb, 0.33, y0 + 0.32, -0.52, 1, 0);
    windowW(mb, 0.4, y0 + 0.22, 0.45, 1, 0);
    chimney(mb, -0.62, -0.5, y0 + 0.5, 0.62);
    woodpile(mb, -0.6, 0.55, 0.1, 0.45);
    fence(mb, 0.72, 0.15, 0.72, 0.85);
  } else {
    // cottage: eaves to the street, chimney on the gable
    walls(mb, st, 1.24, 0.9, 0.58, -0.05, -0.1, y0);
    roof(mb, st, 1.24, 0.9, 0.55, -0.05, -0.1, y0 + 0.58, 'z', 0.1);
    door(mb, 0.57, -0.1, y0, 1, 0, 0.22, 0.34);
    windowW(mb, 0.57, y0 + 0.36, -0.42, 1, 0); windowW(mb, 0.57, y0 + 0.36, 0.25, 1, 0);
    windowW(mb, -0.05, y0 + 0.36, 0.35, 0, 1);
    chimney(mb, -0.55, -0.1, y0 + 0.5, 0.75);
    // kitchen garden with a fence
    boxB(mb, 1.1, 0.035, 0.32, K.soil, -0.05, 0.1, 0.62, { surface: 'soil' });
    for (let i = 0; i < 5; i++) mb.bead(0.06, K.leaf, -0.5 + i * 0.22, 0.17, 0.62, { surface: 'leaf' }, 0.7);
    fence(mb, -0.62, 0.82, 0.55, 0.82);
    barrel(mb, 0.72, 0.5);
  }
  if (tier >= 3) banner(mb, 0.78, 0.1, -0.78, 0.8, 0.2);
}

function townCenter(mb: MB, tier: number) {
  const st = tierStyle(tier);
  plinth(mb, 3.9, 3.9, 0.12);
  const y0 = 0.14;
  // courtyard paving
  boxB(mb, 3.6, 0.02, 3.6, '#a59b88', 0, y0 - 0.02, 0, { surface: 'stone' });
  if (tier <= 1) {
    // great log hall with a thatched roof and a bell frame
    walls(mb, st, 2.5, 1.5, 0.78, -0.3, -0.3, y0);
    roof(mb, st, 2.5, 1.5, 0.9, -0.3, -0.3, y0 + 0.78, 'x', 0.14);
    walls(mb, st, 1.0, 0.9, 0.6, 0.9, 0.95, y0);
    roof(mb, st, 1.0, 0.9, 0.55, 0.9, 0.95, y0 + 0.6, 'z', 0.1);
    // bell frame
    for (const s of [-1, 1]) boxB(mb, 0.07, 1.05, 0.07, K.timber, -1.4, y0, 1.25 + s * 0.22, { surface: 'wood' });
    box(mb, 0.09, 0.07, 0.6, K.timber, -1.4, y0 + 1.05, 1.25, { surface: 'wood' });
    cylB(mb, 0.05, 0.09, 0.14, 12, K.gold, -1.4, y0 + 0.85, 1.25, { surface: 'gold' });
    mb.add(TRI, K.thatch, -1.4, y0 + 1.1, 1.25, { ry: Math.PI / 2, surface: 'thatch' }, 0.62, 0.22, 0.4);
    door(mb, 0.96, -0.3, y0, 1, 0, 0.36, 0.48, true);
    windowW(mb, 0.96, y0 + 0.45, -0.75, 1, 0); windowW(mb, 0.96, y0 + 0.45, 0.15, 1, 0);
  } else {
    const stoneT = tier >= 3;
    // main hall (two storeys) + cross wing + central bell tower
    walls(mb, st, 2.4, 1.4, 0.95, -0.35, -0.4, y0);
    roof(mb, st, 2.4, 1.4, 0.82, -0.35, -0.4, y0 + 0.95, 'x', 0.13);
    walls(mb, st, 1.1, 1.3, 0.85, 0.95, 0.55, y0);
    roof(mb, st, 1.1, 1.3, 0.72, 0.95, 0.55, y0 + 0.85, 'z', 0.12);
    // tower
    const tx = -0.35, tz = -0.4, th = stoneT ? 2.2 : 1.9;
    walls(mb, { ...st, frame: !stoneT && st.frame }, 0.72, 0.72, th, tx, tz, y0 + 0.5, false);
    for (const [nx, nz] of [[1, 0], [0, 1]] as const) box(mb, nx ? 0.03 : 0.22, 0.26, nz ? 0.03 : 0.22, '#1e1a16', tx + nx * 0.37, y0 + 0.5 + th - 0.3, tz + nz * 0.37, { surface: 'stone' });
    cylB(mb, 0.07, 0.11, 0.15, 12, K.gold, tx, y0 + 0.5 + th - 0.42, tz, { surface: 'gold' });
    if (stoneT) {
      for (let i = 0; i < 8; i++) {
        const a = i * Math.PI / 4;
        boxB(mb, 0.13, 0.12, 0.13, K.stone, tx + Math.cos(a) * 0.33, y0 + 0.5 + th, tz + Math.sin(a) * 0.33, { surface: 'stone' });
      }
      spire(mb, st, 0.42, 0.6, 4, tx, y0 + 0.5 + th + 0.02, tz, Math.PI / 4);
    } else {
      spire(mb, st, 0.55, 0.55, 4, tx, y0 + 0.5 + th + 0.005, tz, Math.PI / 4);
    }
    banner(mb, tx, y0 + 0.5 + th + (stoneT ? 0.62 : 0.55), tz, 0.55, 0.3);
    // entrance porch on the wing
    door(mb, 1.51, 0.55, y0, 1, 0, 0.36, 0.5, true);
    for (const s of [-1, 1]) boxB(mb, 0.06, 0.62, 0.06, K.timber, 1.68, y0, 0.55 + s * 0.3, { surface: 'wood' });
    shed(mb, st, 0.32, 0.78, 0.66, 0.56, 1.66, 0.55, y0, 'x');
    for (const z of [-0.95, -0.4, 0.15]) { windowW(mb, 0.86, y0 + 0.35, z, 1, 0); windowW(mb, 0.86, y0 + 0.75, z, 1, 0); }
    for (const x of [0.65, 1.25]) windowW(mb, x, y0 + 0.55, 1.21, 0, 1);
    wallBanner(mb, 0.875, y0 + 0.92, -0.67, 0.42, 0.18);
    wallBanner(mb, 0.875, y0 + 0.92, -0.13, 0.42, 0.18);
    if (stoneT) {
      // corner turret on the hall
      cylB(mb, 0.24, 0.26, 1.55, 14, K.stone, -1.55, y0, -1.1, { surface: 'stone' });
      spire(mb, st, 0.32, 0.6, 14, -1.55, y0 + 1.55, -1.1);
      if (tier >= 4) cylB(mb, 0.012, 0.012, 0.2, 6, K.gold, -1.55, y0 + 2.15, -1.1, { surface: 'gold' });
    }
    chimney(mb, -1.35, -0.75, y0 + 1.2, 0.75);
  }
  // town square life
  banner(mb, 1.75, y0, -1.55, 1.25, 0.34);
  banner(mb, 1.75, y0, 1.55, 1.25, 0.34);
  well(mb, 1.45, -0.75, y0);
  cart(mb, -1.4, 1.55, y0, 0.6);
  barrel(mb, -0.25, 1.62, y0); barrel(mb, -0.08, 1.7, y0); crate(mb, 0.15, 1.62, y0, 0.15, 0.3);
  woodpile(mb, -1.7, 0.4, y0, 0.55);
}

function barracks(mb: MB, tier: number) {
  const st = tierStyle(tier);
  plinth(mb, 2.86, 2.86, 0.1);
  const y0 = 0.1;
  walls(mb, st, 2.4, 1.25, 0.82, -0.12, -0.62, y0);
  roof(mb, st, 2.4, 1.25, 0.72, -0.12, -0.62, y0 + 0.82, 'x', 0.12);
  door(mb, -0.12, 0.01, y0, 0, 1, 0.42, 0.5, true);
  for (const x of [-0.9, 0.6]) windowW(mb, x, y0 + 0.5, 0.0, 0, 1);
  windowW(mb, 1.09, y0 + 0.5, -0.62, 1, 0);
  wallBanner(mb, 1.085, y0 + 0.8, -0.95, 0.5, 0.2);
  wallBanner(mb, 1.085, y0 + 0.8, -0.3, 0.5, 0.2);
  if (tier >= 3) { cylB(mb, 0.2, 0.22, 1.3, 14, K.stone, 1.1, y0, -1.2, { surface: 'stone' }); spire(mb, st, 0.27, 0.5, 14, 1.1, y0 + 1.3, -1.2); }
  // training yard: dirt, dummies, weapon rack
  boxB(mb, 2.5, 0.015, 1.15, '#a48a62', 0, y0, 0.75, { surface: 'soil' });
  for (const [x, z] of [[0.7, 0.75], [1.05, 0.95]]) {
    cylB(mb, 0.025, 0.03, 0.5, 8, K.timber, x, y0, z, { surface: 'wood' });
    box(mb, 0.03, 0.03, 0.28, K.timber, x, y0 + 0.4, z, { surface: 'wood' });
    mb.bead(0.07, K.straw, x, y0 + 0.36, z, { surface: 'thatch' }, 1.4);
    mb.bead(0.05, K.sack, x, y0 + 0.52, z, { surface: 'cloth' });
  }
  // rack of spears and team shields
  boxB(mb, 0.04, 0.4, 0.6, K.timber, -0.9, y0, 0.95, { surface: 'wood' });
  for (let i = 0; i < 5; i++) {
    cylB(mb, 0.008, 0.008, 0.7, 5, '#8a6a46', -0.87, y0, 0.72 + i * 0.11, { rz: 0.12, surface: 'wood' });
    mb.add(new THREE.ConeGeometry(0.02, 1, 4), '#aab2ba', -0.78, y0 + 0.74, 0.72 + i * 0.11, { surface: 'metal' }, 1, 0.07, 1);
  }
  for (let i = 0; i < 2; i++) cyl(mb, 0.1, 0.1, 0.02, 14, K.team, -0.86, y0 + 0.25, 0.8 + i * 0.3, { rz: Math.PI / 2, team: true, surface: 'cloth' });
  fence(mb, -1.3, 1.36, 1.3, 1.36, y0);
  banner(mb, 1.3, y0, 0.15, 1.3, 0.34);
  barrel(mb, -1.25, 0.2, y0); crate(mb, -1.25, 0.45, y0, 0.14);
}

function archeryRange(mb: MB, tier: number) {
  const st = tierStyle(tier);
  plinth(mb, 2.86, 2.86, 0.1);
  const y0 = 0.1;
  walls(mb, st, 1.2, 2.3, 0.75, -0.72, -0.1, y0);
  roof(mb, st, 1.2, 2.3, 0.6, -0.72, -0.1, y0 + 0.75, 'z', 0.12);
  door(mb, -0.11, -0.1, y0, 1, 0, 0.36, 0.46, true);
  for (const z of [-0.75, 0.55]) windowW(mb, -0.11, y0 + 0.48, z, 1, 0);
  wallBanner(mb, -0.115, y0 + 0.72, 0.2, 0.42, 0.18);
  // open shooting lanes with straw butts
  boxB(mb, 1.45, 0.015, 2.3, '#a48a62', 0.65, y0, 0, { surface: 'soil' });
  for (let i = 0; i < 3; i++) {
    const z = -0.8 + i * 0.8;
    for (const s of [-1, 1]) boxB(mb, 0.035, 0.46, 0.035, K.timber, 1.15, y0, z + s * 0.2, { surface: 'wood' });
    cyl(mb, 0.21, 0.21, 0.12, 18, K.straw, 1.2, y0 + 0.42, z, { rz: Math.PI / 2, surface: 'thatch' });
    cyl(mb, 0.15, 0.15, 0.125, 18, K.white, 1.2, y0 + 0.42, z, { rz: Math.PI / 2, surface: 'cloth' });
    cyl(mb, 0.08, 0.08, 0.13, 14, K.team, 1.2, y0 + 0.42, z, { rz: Math.PI / 2, team: true, surface: 'cloth' });
    for (let a = 0; a < 2; a++) box(mb, 0.18, 0.006, 0.006, '#8a6a46', 1.07, y0 + 0.44 + a * 0.05, z - 0.04 + a * 0.07, { rz: -0.1, surface: 'wood' });
  }
  for (let i = 0; i < 3; i++) box(mb, 0.04, 0.015, 0.3, K.white, 0.25, y0 + 0.01, -0.8 + i * 0.8, { surface: 'cloth' });
  fence(mb, 1.36, -1.36, 1.36, 1.36, y0);
  banner(mb, 0.3, y0, 1.25, 1.2, 0.32);
  barrel(mb, -1.2, 1.25, y0); hay(mb, -0.85, 1.25, y0);
}

function stable(mb: MB, tier: number) {
  const st = tierStyle(tier);
  plinth(mb, 2.86, 2.86, 0.1);
  const y0 = 0.1;
  walls(mb, st, 1.9, 1.5, 0.82, -0.4, -0.55, y0);
  roof(mb, st, 1.9, 1.5, 0.78, -0.4, -0.55, y0 + 0.82, 'x', 0.12);
  // big barn doors (one ajar) and a hay loft opening on the gable
  for (const s of [-1, 1]) box(mb, 0.035, 0.6, 0.3, K.door, 0.57, y0 + 0.3, -0.55 + s * 0.16, { ry: s > 0 ? 0.5 : 0, surface: 'wood' });
  box(mb, 0.03, 0.26, 0.3, '#1e1a16', 0.56, y0 + 1.05, -0.55, { surface: 'wood' });
  box(mb, 0.36, 0.04, 0.04, K.timber, 0.75, y0 + 1.25, -0.55, { surface: 'wood' });
  hay(mb, 0.68, -0.25, y0 + 0.0);
  for (const x of [-1.0, -0.3]) windowW(mb, x, y0 + 0.5, 0.21, 0, 1, 0.18, 0.12);
  wallBanner(mb, 0.565, y0 + 0.75, -1.05, 0.38, 0.16);
  // paddock with a trough
  fence(mb, -1.35, 0.55, 1.35, 0.55, y0); fence(mb, 1.35, 0.55, 1.35, 1.35, y0); fence(mb, -1.35, 1.35, 1.35, 1.35, y0); fence(mb, -1.35, 0.55, -1.35, 1.35, y0);
  boxB(mb, 0.5, 0.1, 0.14, '#7a5a3c', 0.4, y0, 1.1, { surface: 'wood' });
  boxB(mb, 0.44, 0.02, 0.1, K.water, 0.4, y0 + 0.085, 1.1, { surface: 'skin' });
  for (let i = 0; i < 3; i++) hay(mb, -0.9 + i * 0.25, 0.85, y0);
  banner(mb, 1.2, y0, -1.25, 1.2, 0.32);
}

function mill(mb: MB, tier: number) {
  const st = tierStyle(tier);
  plinth(mb, 1.86, 1.86, 0.08);
  const y0 = 0.1;
  let hubX = 0.42, hubY = 1.25;
  if (tier <= 2) {
    // post mill: wooden body on a trestle
    for (const [x, z] of [[0.3, 0.3], [-0.3, 0.3], [0.3, -0.3], [-0.3, -0.3]]) boxB(mb, 0.05, 0.42, 0.05, K.timber, x * 0.9, y0, z * 0.9, { rx: z * 0.4, rz: -x * 0.4, surface: 'wood' });
    cylB(mb, 0.07, 0.08, 0.5, 10, K.timber, 0, y0, 0, { surface: 'wood' });
    walls(mb, { ...st, frame: false, logs: false, wall: '#9a7a52', wallS: 'wood' }, 0.7, 0.6, 0.62, 0, 0, y0 + 0.5, false);
    for (let i = 0; i < 6; i++) box(mb, 0.71, 0.012, 0.61, '#6a4a30', 0, y0 + 0.55 + i * 0.1, 0, { surface: 'wood' });
    roof(mb, { ...st, frame: false }, 0.7, 0.6, 0.32, 0, 0, y0 + 1.12, 'x', 0.06, '#9a7a52');
    hubX = 0.4; hubY = y0 + 0.9;
    box(mb, 0.5, 0.03, 0.1, K.timber, 0.55, y0 + 0.3, 0, { rz: 0.6, surface: 'wood' });
  } else {
    // stone tower mill with a rotating cap
    cylB(mb, 0.42, 0.55, 1.35, 18, K.stone, 0, y0, 0, { surface: 'stone' });
    cylB(mb, 0.46, 0.46, 0.06, 18, K.dstone, 0, y0 + 1.35, 0, { surface: 'stone' });
    mb.add(new THREE.SphereGeometry(1, 14, 6, 0, Math.PI * 2, 0, Math.PI / 2), st.roof, 0, y0 + 1.4, 0, { surface: st.roofS }, 0.46, 0.4, 0.46);
    door(mb, 0.5, 0, y0, 1, 0, 0.24, 0.38);
    windowW(mb, 0.47, y0 + 0.85, 0, 1, 0, 0.1, 0.14);
    hubX = 0.5; hubY = y0 + 1.5;
  }
  // sails: lattice frames with team cloth
  cyl(mb, 0.05, 0.05, 0.16, 10, K.timber, hubX, hubY, 0, { rz: Math.PI / 2, surface: 'wood' });
  for (let i = 0; i < 4; i++) {
    mb.push(hubX + 0.09, hubY, 0, i * Math.PI / 2 + 0.35, 0, 0);
    box(mb, 0.035, 0.95, 0.035, K.timber, 0, 0.5, 0, { surface: 'wood' });
    for (let j = 1; j < 6; j++) box(mb, 0.015, 0.015, 0.22, '#6a4a30', 0, 0.12 + j * 0.15, 0.11, { surface: 'wood' });
    box(mb, 0.012, 0.75, 0.2, j2(i) ? K.white : K.team, 0.012, 0.55, 0.11, { team: !j2(i), surface: 'cloth' });
    mb.pop();
  }
  for (let i = 0; i < 3; i++) sack(mb, -0.55 + i * 0.13, 0.65, 0.1);
  cart(mb, -0.5, -0.55, 0.1, 1.2);
}
const j2 = (i: number) => i % 2 === 1;

function lumberCamp(mb: MB, tier: number) {
  const st = tierStyle(tier);
  plinth(mb, 1.86, 1.86, 0.05);
  const y0 = 0.07;
  for (const [x, z, h] of [[0.6, 0.55, 0.8], [-0.6, 0.55, 0.8], [0.6, -0.55, 0.62], [-0.6, -0.55, 0.62]] as const) cylB(mb, 0.035, 0.04, h, 8, K.timber, x, y0, z, { surface: 'wood' });
  shed(mb, st, 1.35, 1.25, 0.84, 0.64, 0, 0, y0, 'z');
  if (tier >= 2) boxB(mb, 1.25, 0.55, 0.04, st.frame ? K.plaster : K.log, 0, y0, -0.57, { surface: st.frame ? 'plaster' : 'wood' });
  woodpile(mb, -0.15, -0.2, y0, 1.0, 'x');
  woodpile(mb, -0.15, 0.2, y0, 0.9, 'x');
  // saw-horse with a log, chopping stump with an axe
  for (const s of [-1, 1]) box(mb, 0.03, 0.26, 0.2, K.timber, 0.68 + s * 0.15, y0 + 0.12, 0.72, { rx: 0.3, surface: 'wood' });
  cyl(mb, 0.05, 0.05, 0.6, 9, K.log, 0.68, y0 + 0.26, 0.72, { rz: Math.PI / 2, surface: 'bark' });
  cylB(mb, 0.13, 0.15, 0.18, 12, K.log, -0.65, y0, 0.72, { surface: 'bark' });
  cylB(mb, 0.12, 0.12, 0.01, 12, K.logEnd, -0.65, y0 + 0.18, 0.72, { surface: 'wood' });
  box(mb, 0.25, 0.018, 0.018, K.timber, -0.6, y0 + 0.28, 0.72, { rz: 1.0, surface: 'wood' });
  box(mb, 0.05, 0.08, 0.012, '#8a9198', -0.66, y0 + 0.2, 0.72, { surface: 'metal' });
  banner(mb, -0.75, y0, -0.78, 0.95, 0.25);
}

function miningCamp(mb: MB, tier: number) {
  const st = tierStyle(tier);
  plinth(mb, 1.86, 1.86, 0.05);
  const y0 = 0.07;
  walls(mb, st, 0.9, 0.7, 0.5, -0.38, -0.45, y0);
  roof(mb, st, 0.9, 0.7, 0.36, -0.38, -0.45, y0 + 0.5, 'x', 0.08);
  door(mb, 0.07, -0.45, y0, 1, 0, 0.2, 0.32);
  // rails, ore cart and piles
  for (const s of [-1, 1]) box(mb, 1.5, 0.015, 0.02, K.iron, 0.05, y0 + 0.01, 0.42 + s * 0.08, { surface: 'metal' });
  for (let i = 0; i < 7; i++) box(mb, 0.04, 0.012, 0.26, K.timber, -0.65 + i * 0.22, y0 + 0.005, 0.42, { surface: 'wood' });
  boxB(mb, 0.3, 0.16, 0.22, '#6e5034', 0.1, y0 + 0.06, 0.42, { surface: 'wood' });
  for (const s of [-1, 1]) for (const e of [-1, 1]) cyl(mb, 0.045, 0.045, 0.02, 10, K.iron, 0.1 + e * 0.1, y0 + 0.05, 0.42 + s * 0.12, { rx: Math.PI / 2, surface: 'metal' });
  for (let i = 0; i < 4; i++) mb.bead(0.05, i % 2 ? K.gold : '#8a8278', 0.05 + i * 0.04, y0 + 0.25, 0.42 + (i % 2) * 0.04, { surface: i % 2 ? 'gold' : 'rock' });
  mb.bead(0.22, '#8a8278', 0.55, y0 + 0.02, -0.5, { surface: 'rock' }, 0.55);
  mb.bead(0.14, K.gold, 0.6, y0 + 0.1, -0.4, { surface: 'gold' }, 0.55);
  // tools and lantern post
  for (let i = 0; i < 2; i++) box(mb, 0.02, 0.4, 0.02, K.timber, -0.88, y0 + 0.2, 0.0 + i * 0.1, { rx: 0.2, surface: 'wood' });
  cylB(mb, 0.02, 0.02, 0.65, 6, K.timber, 0.75, y0, 0.78, { surface: 'wood' });
  mb.bead(0.04, K.glow, 0.78, y0 + 0.6, 0.78, { surface: 'cloth' });
  banner(mb, -0.78, y0, 0.78, 0.95, 0.25);
}

function blacksmith(mb: MB, tier: number) {
  const st = tierStyle(tier);
  plinth(mb, 2.86, 2.86, 0.1);
  const y0 = 0.1;
  walls(mb, st, 1.8, 1.3, 0.78, -0.4, -0.5, y0);
  roof(mb, st, 1.8, 1.3, 0.6, -0.4, -0.5, y0 + 0.78, 'x', 0.1);
  chimney(mb, -1.1, -0.1, y0, 1.85);
  door(mb, 0.51, -0.8, y0, 1, 0, 0.26, 0.4);
  windowW(mb, 0.51, y0 + 0.5, -0.2, 1, 0);
  // open-fronted forge under a lean-to with glowing coals, anvil and quench barrel
  for (const z of [0.2, 0.9]) cylB(mb, 0.035, 0.04, 0.68, 8, K.timber, 0.9, y0, z, { surface: 'wood' });
  shed(mb, st, 0.85, 0.95, 0.82, 0.66, 0.5, 0.55, y0, 'x');
  boxB(mb, 0.5, 0.32, 0.4, K.dstone, 0.2, y0, 0.55, { surface: 'stone' });
  boxB(mb, 0.36, 0.03, 0.28, K.glow, 0.2, y0 + 0.32, 0.55, { surface: 'cloth' });
  boxB(mb, 0.12, 0.2, 0.08, K.iron, 0.75, y0, 0.45, { surface: 'metal' });
  box(mb, 0.24, 0.05, 0.1, K.iron, 0.75, y0 + 0.22, 0.45, { surface: 'metal' });
  barrel(mb, 0.65, 0.95, y0, 0.08);
  for (let i = 0; i < 4; i++) box(mb, 0.015, 0.36, 0.015, '#aab2ba', 1.05, y0 + 0.3, -0.2 + i * 0.12, { rz: 0.1, surface: 'metal' });
  boxB(mb, 0.04, 0.3, 0.5, K.timber, 1.1, y0, -0.05, { surface: 'wood' });
  wallBanner(mb, 0.505, y0 + 0.72, -0.55, 0.36, 0.16);
  banner(mb, 1.25, y0, -1.25, 1.15, 0.3);
}

function market(mb: MB, tier: number) {
  const st = tierStyle(tier);
  plinth(mb, 2.86, 2.86, 0.06);
  const y0 = 0.07;
  walls(mb, st, 1.25, 1.05, 0.72, -0.7, -0.7, y0);
  roof(mb, st, 1.25, 1.05, 0.55, -0.7, -0.7, y0 + 0.72, 'x', 0.1);
  door(mb, -0.07, -0.7, y0, 1, 0, 0.26, 0.4);
  windowW(mb, -0.7, y0 + 0.45, -0.17, 0, 1);
  // stalls with striped awnings
  const goods = ['#c4283a', '#e0a020', '#6a9a3a', '#d87428', '#8a5aa0'];
  for (let i = 0; i < 3; i++) {
    const x = 0.75, z = -0.95 + i * 0.85;
    for (const [dx, dz] of [[0.28, 0.32], [-0.28, 0.32], [0.28, -0.32], [-0.28, -0.32]]) cylB(mb, 0.018, 0.02, dx > 0 ? 0.5 : 0.62, 6, K.timber, x + dx, y0, z + dz, { surface: 'wood' });
    for (let k = 0; k < 4; k++) box(mb, 0.68, 0.02, 0.17, k % 2 ? K.white : K.team, x, y0 + 0.58 - 0.05 * 0, z - 0.25 + k * 0.17, { rz: 0.2, team: k % 2 === 0, surface: 'cloth' });
    boxB(mb, 0.5, 0.22, 0.56, '#8a6a46', x, y0, z, { surface: 'wood' });
    for (let k = 0; k < 4; k++) mb.bead(0.045, goods[(i + k) % goods.length], x - 0.12 + (k % 2) * 0.22, y0 + 0.26, z - 0.12 + Math.floor(k / 2) * 0.24, { surface: 'skin' });
  }
  for (let i = 0; i < 3; i++) barrel(mb, -1.1 + i * 0.2, 0.95, y0);
  crate(mb, -0.3, 1.0, y0, 0.16, 0.3); crate(mb, -0.3, 1.0, y0 + 0.16, 0.12, 0.8);
  sack(mb, 0.1, 1.05, y0); sack(mb, 0.25, 1.1, y0);
  cart(mb, -0.6, 0.35, y0, 0.4);
  banner(mb, -1.25, y0, -1.25, 1.3, 0.34);
}

function monastery(mb: MB, tier: number) {
  const st = tierStyle(Math.max(3, tier));
  plinth(mb, 2.86, 2.86, 0.1);
  const y0 = 0.1;
  // nave with buttresses and tall windows, a bell tower with a spire
  walls(mb, { ...st, frame: false, wall: K.stone, wallS: 'stone' }, 2.0, 1.05, 1.0, -0.15, 0, y0, false);
  roof(mb, { ...st, frame: false }, 2.0, 1.05, 0.75, -0.15, 0, y0 + 1.0, 'x', 0.1, K.stone);
  for (const s of [-1, 1]) for (let i = 0; i < 4; i++) {
    const x = -1.0 + i * 0.55;
    boxB(mb, 0.1, 0.8, 0.1, K.dstone, x, y0, s * 0.56, { surface: 'stone' });
    if (i < 3) box(mb, 0.025, 0.4, 0.1, '#3d5f90', x + 0.27, y0 + 0.6, s * 0.53, { ry: Math.PI / 2, surface: 'cloth' });
  }
  cyl(mb, 0.14, 0.14, 0.03, 16, '#4a6fa0', 0.86, y0 + 1.15, 0, { rz: Math.PI / 2, surface: 'cloth' });
  door(mb, 0.86, 0, y0, 1, 0, 0.3, 0.5);
  walls(mb, { ...st, frame: false, wall: K.stone, wallS: 'stone' }, 0.6, 0.6, 1.9, -1.05, 0.95, y0, false);
  box(mb, 0.03, 0.3, 0.14, '#1e1a16', -0.74, y0 + 1.65, 0.95, { surface: 'stone' });
  spire(mb, st, 0.43, 1.0, 4, -1.05, y0 + 1.9, 0.95, Math.PI / 4);
  cylB(mb, 0.015, 0.015, 0.3, 6, K.gold, -1.05, y0 + 2.9, 0.95, { surface: 'gold' });
  box(mb, 0.015, 0.015, 0.16, K.gold, -1.05, y0 + 3.12, 0.95, { surface: 'gold' });
  // cloister garden
  boxB(mb, 0.9, 0.025, 0.55, '#5d7a38', 0.6, y0, 1.0, { surface: 'leaf' });
  for (let i = 0; i < 4; i++) mb.bead(0.07, '#4d6a30', 0.25 + i * 0.24, y0 + 0.06, 1.0, { surface: 'leaf' });
  fence(mb, 0.1, 1.32, 1.3, 1.32, y0);
  wallBanner(mb, 0.87, y0 + 0.95, -0.35, 0.5, 0.18);
  wallBanner(mb, 0.87, y0 + 0.95, 0.35, 0.5, 0.18);
}

function university(mb: MB, tier: number) {
  const st = tierStyle(Math.max(3, tier));
  plinth(mb, 2.86, 2.86, 0.12);
  const y0 = 0.12;
  walls(mb, { ...st, frame: false, wall: K.stone, wallS: 'stone' }, 2.2, 1.9, 1.0, -0.15, 0, y0, false);
  boxB(mb, 2.3, 0.1, 2.0, K.quoin, -0.15, y0 + 1.0, 0, { surface: 'stone' });
  // colonnaded portico and a lead/copper dome with lantern
  for (let i = 0; i < 6; i++) cylB(mb, 0.055, 0.06, 0.95, 12, K.white, 1.05, y0, -0.75 + i * 0.3, { surface: 'stone' });
  boxB(mb, 0.35, 0.08, 1.9, K.quoin, 1.0, y0 + 0.95, 0, { surface: 'stone' });
  mb.add(TRI, K.quoin, 1.0, y0 + 1.03, 0, { surface: 'stone' }, 0.35, 0.3, 1.9);
  cylB(mb, 0.6, 0.62, 0.3, 20, K.stone, -0.15, y0 + 1.1, 0, { surface: 'stone' });
  mb.add(new THREE.SphereGeometry(1, 20, 8, 0, Math.PI * 2, 0, Math.PI / 2), tier >= 4 ? '#5d8a7e' : st.roof, -0.15, y0 + 1.4, 0, { surface: tier >= 4 ? 'metal' : st.roofS }, 0.62, 0.55, 0.62);
  cylB(mb, 0.1, 0.1, 0.2, 10, K.stone, -0.15, y0 + 1.93, 0, { surface: 'stone' });
  mb.bead(0.06, K.gold, -0.15, y0 + 2.18, 0, { surface: 'gold' });
  for (const z of [-0.6, 0, 0.6]) windowW(mb, 0.96, y0 + 0.55, z, 1, 0, 0.14, 0.3);
  door(mb, 0.96, 0, y0, 1, 0, 0.3, 0.48);
  wallBanner(mb, 0.965, y0 + 0.92, -0.3, 0.4, 0.16);
  wallBanner(mb, 0.965, y0 + 0.92, 0.3, 0.4, 0.16);
  banner(mb, -1.25, y0, 1.25, 1.4, 0.34);
}

// ---------------------------------------------------------------- Renaissance (tier 5)
// Italianate palazzi: rusticated ground floors, warm stucco upper floors with string courses and
// cornices, arched and pedimented windows with shutters, low hip roofs, loggias, domes and campanili.

const RN_W = { stuccoS: 'skin' as Surface, stucco: '#f4c890', rust: '#ebe2cf', trim: '#f6f0e2', roof: '#c4603e', roofS: 'tile' as Surface, dome: '#c4603e', copper: '#7fb59b', shutter: '#4f6b45', dark: '#2e2822' };
const RN = { ...RN_W };
/** Regional palettes for tier 5: Nordic brick baroque, Oriental sandstone with blue tile, East Asian lacquer and grey tile. */
const RN_REG: Record<Region, Partial<typeof RN_W>> = {
  w: {},
  n: { stuccoS: 'tile', stucco: '#b45a42', rust: '#8c8478', trim: '#ece6da', roof: '#3c4650', roofS: 'slate', dome: '#6fae94', shutter: '#2e3d4a' },
  o: { stucco: '#ecd8b0', rust: '#d8c296', trim: '#f3ecdc', roof: '#3a8fb0', dome: '#3a8fb0', shutter: '#2f8fa0' },
  e: { stucco: '#efe7d6', rust: '#7d7f80', trim: '#9c2e22', roof: '#4a5056', dome: '#4a5056', shutter: '#3a2a20' },
};
/** Tier record for the tier-5 kit, so regional roof helpers can be reused. */
const rst = (): Tier => ({ wall: RN.stucco, wallS: RN.stuccoS, roof: RN.roof, roofS: RN.roofS, frame: false, stone: true, logs: false, trim: K.gold });
export const CORNERS = [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const;
export const HEMI = new THREE.SphereGeometry(1, 24, 10, 0, Math.PI * 2, 0, Math.PI / 2);
const RIBS = Array.from({ length: 8 }, (_, i) => new THREE.SphereGeometry(1, 2, 10, i * Math.PI / 4 - 0.035, 0.07, 0.04, Math.PI / 2 - 0.04));

/** Low hip roof: a short ridge along the longer side, all four slopes. */
function hipRoof(mb: MB, w: number, d: number, h: number, x: number, z: number, y0: number, col: Col = RN.roof) {
  if (REG === 'e') { asianRoof(mb, rst(), w - 0.2, d - 0.2, h * 1.5, x, z, y0, w > d ? 'x' : 'z', 0.2); return; }
  if (REG === 'o') { flatRoof(mb, { ...rst(), wall: RN.trim }, w - 0.1, d - 0.1, x, z, y0); return; }
  if (REG === 'n') { h *= 2.2; col = RN.roof; }
  mb.pyramid(w, d, h, col, x, y0, z, { surface: RN.roofS });
  const ridge = Math.abs(w - d) * 0.5;
  if (ridge > 0.05) {
    if (w > d) mb.add(TRI, col, x, y0, z, { ry: Math.PI / 2, surface: RN.roofS }, ridge * 2, h, d * 0.98);
    else mb.add(TRI, col, x, y0, z, { surface: RN.roofS }, w * 0.98, h, ridge * 2);
  }
}

/** Stone balustrade around a flat roof edge. */
function balustrade(mb: MB, w: number, d: number, x: number, z: number, y0: number) {
  for (const s of [-1, 1]) {
    box(mb, w, 0.03, 0.06, RN.trim, x, y0 + 0.12, z + s * d / 2, { surface: 'stone' });
    box(mb, 0.06, 0.03, d, RN.trim, x + s * w / 2, y0 + 0.12, z, { surface: 'stone' });
    for (let i = 0; i <= Math.round(w / 0.09); i++) cylB(mb, 0.015, 0.022, 0.1, 6, RN.trim, x - w / 2 + i * w / Math.round(w / 0.09), y0, z + s * d / 2, { surface: 'stone' });
    for (let i = 0; i <= Math.round(d / 0.09); i++) cylB(mb, 0.015, 0.022, 0.1, 6, RN.trim, x + s * w / 2, y0, z - d / 2 + i * d / Math.round(d / 0.09), { surface: 'stone' });
  }
}

/** Arched window facing (nx,nz): stone surround, round head, green shutters, optional pediment. */
function archWin(mb: MB, x: number, y: number, z: number, nx: number, nz: number, w = 0.12, h = 0.2, ped = false) {
  const o: O = { ry: nx !== 0 ? 0 : Math.PI / 2 };
  const ax = nx !== 0 ? { rz: Math.PI / 2 } : { rx: Math.PI / 2 };
  if (REG === 'e') {
    // square paper-lattice window in a lacquered frame
    box(mb, 0.03, h + 0.04, w + 0.05, RN.trim, x + nx * 0.008, y, z + nz * 0.008, { ...o, surface: 'wood' });
    box(mb, 0.03, h - 0.02, w - 0.01, '#eadfc4', x + nx * 0.014, y, z + nz * 0.014, { ...o, surface: 'cloth' });
    for (const u of [-1, 0, 1]) box(mb, 0.012, h - 0.02, 0.008, RN.dark, x + nx * 0.03 + (nz ? u * w * 0.25 : 0), y, z + nz * 0.03 + (nx ? u * w * 0.25 : 0), { ...o, surface: 'wood' });
    for (const v of [-1, 0, 1]) box(mb, 0.012, 0.008, w - 0.01, RN.dark, x + nx * 0.03, y + v * h * 0.25, z + nz * 0.03, { ...o, surface: 'wood' });
    return;
  }
  const top = y + h / 2 - w / 2;
  box(mb, 0.03, h + 0.05, w + 0.06, RN.trim, x + nx * 0.008, y + 0.01, z + nz * 0.008, { ...o, surface: 'stone' });
  cyl(mb, w / 2 + 0.03, w / 2 + 0.03, 0.03, 14, RN.trim, x + nx * 0.008, top + 0.02, z + nz * 0.008, { ...ax, surface: 'stone' });
  box(mb, 0.03, h - w / 2, w, RN.dark, x + nx * 0.016, y - w / 4, z + nz * 0.016, { ...o, surface: 'cloth' });
  cyl(mb, w / 2, w / 2, 0.03, 14, RN.dark, x + nx * 0.016, top, z + nz * 0.016, { ...ax, surface: 'cloth' });
  box(mb, 0.04, 0.03, w + 0.1, RN.trim, x + nx * 0.02, y - h / 2 - 0.01, z + nz * 0.02, { ...o, surface: 'stone' });
  for (const s of [-1, 1]) box(mb, 0.015, h - 0.02, w * 0.48, RN.shutter, x + nx * 0.03 + (nz ? s * w * 0.8 : 0), y - 0.01, z + nz * 0.03 + (nx ? s * w * 0.8 : 0), { ...o, surface: 'cloth' });
  if (ped) {
    if (nx !== 0) mb.add(TRI, RN.trim, x + nx * 0.02, y + h / 2 + 0.05, z, { surface: 'stone' }, 0.05, 0.07, w + 0.12);
    else mb.add(TRI, RN.trim, x, y + h / 2 + 0.05, z + nz * 0.02, { ry: Math.PI / 2, surface: 'stone' }, 0.05, 0.07, w + 0.12);
  }
}

/** Arched doorway with a rusticated surround; optional team-coloured cartouche above. */
function archDoor(mb: MB, x: number, z: number, y0: number, nx: number, nz: number, w = 0.26, h = 0.42, team = false) {
  const o: O = { ry: nx !== 0 ? 0 : Math.PI / 2 };
  const ax = nx !== 0 ? { rz: Math.PI / 2 } : { rx: Math.PI / 2 };
  box(mb, 0.035, h + 0.08, w + 0.12, RN.rust, x + nx * 0.008, y0 + (h + 0.08) / 2, z + nz * 0.008, { ...o, surface: 'stone' });
  cyl(mb, w / 2 + 0.06, w / 2 + 0.06, 0.035, 16, RN.rust, x + nx * 0.008, y0 + h - w / 2 + 0.04, z + nz * 0.008, { ...ax, surface: 'stone' });
  box(mb, 0.035, h - w / 2, w, K.door, x + nx * 0.018, y0 + (h - w / 2) / 2, z + nz * 0.018, { ...o, surface: 'wood' });
  cyl(mb, w / 2, w / 2, 0.035, 16, K.door, x + nx * 0.018, y0 + h - w / 2, z + nz * 0.018, { ...ax, surface: 'wood' });
  box(mb, 0.04, 0.05, 0.05, RN.trim, x + nx * 0.03, y0 + h + 0.06, z + nz * 0.03, { ...o, surface: 'stone' });
  box(mb, 0.15, 0.03, w + 0.2, RN.trim, x + nx * 0.07, y0 + 0.015, z + nz * 0.07, { ...o, surface: 'stone' });
  if (team) box(mb, 0.012, 0.1, 0.14, K.team, x + nx * 0.03, y0 + h + 0.16, z + nz * 0.03, { ...o, team: true, surface: 'cloth' });
}

/** Palazzo block: rusticated ground floor, stucco upper floors with string courses and corner pilasters,
 *  stepped cornice. Returns the cornice top. Windows go on the faces listed in `faces`. */
function palazzo(mb: MB, w: number, d: number, x: number, z: number, y0: number, floors = 2, fh = 0.46, faces: [number, number][] = [[1, 0], [0, 1], [0, -1]], pitch = 0.28, roofOn = true) {
  boxB(mb, w, fh, d, RN.rust, x, y0, z, { surface: 'stone' });
  for (let i = 1; i < 4; i++) box(mb, w + 0.014, 0.014, d + 0.014, '#c9bda4', x, y0 + fh * i / 4, z, { surface: 'stone' });
  const uh = fh * (floors - 1);
  if (floors > 1) {
    boxB(mb, w - 0.03, uh, d - 0.03, RN.stucco, x, y0 + fh, z, { surface: RN.stuccoS });
    for (let f = 1; f < floors; f++) box(mb, w + 0.05, 0.035, d + 0.05, RN.trim, x, y0 + fh * f, z, { surface: 'stone' });
    for (const [sx, sz] of CORNERS) boxB(mb, 0.08, uh, 0.08, RN.trim, x + sx * (w / 2 - 0.025), y0 + fh, z + sz * (d / 2 - 0.025), { surface: 'stone' });
  }
  const top = y0 + fh * floors;
  boxB(mb, w + 0.08, 0.04, d + 0.08, RN.trim, x, top, z, { surface: 'stone' });
  boxB(mb, w + 0.14, 0.035, d + 0.14, RN.trim, x, top + 0.04, z, { surface: 'stone' });
  for (const [nx, nz] of faces) {
    const len = nx !== 0 ? d : w;
    const n = Math.max(1, Math.floor((len - 0.15) / 0.3));
    for (let f = 1; f < floors; f++) for (let i = 0; i < n; i++) {
      const u = (i - (n - 1) / 2) * (len - 0.15) / n;
      const fx = nx !== 0 ? x + nx * (w / 2 + 0.002) : x + u, fz = nz !== 0 ? z + nz * (d / 2 + 0.002) : z + u;
      archWin(mb, fx, y0 + fh * f + fh * 0.5, fz, nx, nz, 0.11, fh * 0.55, f === 1);
    }
  }
  if (roofOn) hipRoof(mb, w + 0.16, d + 0.16, pitch, x, z, top + 0.075);
  return top + 0.075;
}

/** Round arched arcade along a face (open loggia): piers with arches and a dark recess behind. */
function arcade(mb: MB, x: number, z: number, y0: number, len: number, h: number, depth: number, axis: 'x' | 'z', n: number, back = true) {
  const along = (u: number) => axis === 'z' ? [x, z + u] : [x + u, z];
  if (back) boxB(mb, axis === 'z' ? 0.02 : len, h, axis === 'z' ? len : 0.02, RN.dark, ...(axis === 'z' ? [x - depth, y0, z] : [x, y0, z - depth]) as [number, number, number], { surface: 'stone' });
  const span = len / n;
  for (let i = 0; i <= n; i++) {
    const [px, pz] = along(-len / 2 + i * span);
    boxB(mb, 0.07, 0.03, 0.07, RN.trim, px, y0, pz, { surface: 'stone' });
    cylB(mb, 0.04, 0.045, h - 0.12, 12, RN.trim, px, y0 + 0.03, pz, { surface: 'stone' });
    boxB(mb, 0.07, 0.03, 0.07, RN.trim, px, y0 + h - 0.09, pz, { surface: 'stone' });
  }
  for (let i = 0; i < n; i++) {
    const [px, pz] = along(-len / 2 + (i + 0.5) * span);
    const ax = axis === 'z' ? { rz: Math.PI / 2 } : { rx: Math.PI / 2 };
    cyl(mb, span / 2, span / 2, 0.05, 16, RN.trim, px, y0 + h - 0.06 - span / 2 + span / 2, pz, { ...ax, surface: 'stone' });
  }
  boxB(mb, axis === 'z' ? 0.07 : len + 0.06, 0.1, axis === 'z' ? len + 0.06 : 0.07, RN.trim, x, y0 + h - 0.06, z, { surface: 'stone' });
  // roof of the loggia back to the wall
  if (!back) return;
  if (axis === 'z') boxB(mb, depth + 0.06, 0.03, len + 0.06, RN.trim, x - depth / 2, y0 + h + 0.04, z, { surface: 'stone' });
  else boxB(mb, len + 0.06, 0.03, depth + 0.06, RN.trim, x, y0 + h + 0.04, z - depth / 2, { surface: 'stone' });
}

/** Drum with pilasters and oculi, ribbed dome and lantern. */
function dome(mb: MB, x: number, z: number, y0: number, r: number, col: Col = RN.dome, copper = false) {
  const dh = r * 0.55;
  if (REG === 'e') {
    // pagoda pavilion instead of a dome
    cylB(mb, r * 0.8, r * 0.85, dh, 8, RN.stucco, x, y0, z, { surface: RN.stuccoS });
    for (let i = 0; i < 8; i++) cylB(mb, 0.03, 0.03, dh, 6, RN.trim, x + Math.cos(i * Math.PI / 4) * r * 0.82, y0, z + Math.sin(i * Math.PI / 4) * r * 0.82, { surface: 'wood' });
    spire(mb, rst(), r * 0.75, r * 2.4, 8, x, y0 + dh, z);
    return;
  }
  if (REG === 'n') { col = RN.dome; copper = true; }
  const cuS: Surface = REG === 'n' ? 'skin' : 'metal';
  cylB(mb, r, r * 1.02, dh, 20, RN.stucco, x, y0, z, { surface: RN.stuccoS });
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4;
    boxB(mb, 0.05, dh, 0.05, RN.trim, x + Math.cos(a) * r, y0, z + Math.sin(a) * r, { ry: -a, surface: 'stone' });
    const b = a + Math.PI / 8;
    cyl(mb, 0.045, 0.045, 0.03, 10, RN.dark, x + Math.cos(b) * (r + 0.005), y0 + dh * 0.55, z + Math.sin(b) * (r + 0.005), { ry: -b, rz: Math.PI / 2, surface: 'cloth' });
  }
  cylB(mb, r * 1.06, r * 1.06, 0.04, 20, RN.trim, x, y0 + dh, z, { surface: 'stone' });
  if (REG === 'o') {
    // tall pointed dome in glazed blue tile with a gilded finial
    mb.add(new THREE.SphereGeometry(1, 24, 14), RN.dome, x, y0 + dh + 0.04, z, { surface: 'skin' }, r, r * 1.25, r);
    mb.add(new THREE.ConeGeometry(r * 0.35, 1, 16), RN.dome, x, y0 + dh + 0.04 + r * 1.3, z, { surface: 'skin' }, 1, r * 0.5, 1);
    cylB(mb, 0.012, 0.02, r * 0.45, 6, K.gold, x, y0 + dh + r * 1.5, z, { surface: 'gold' });
    mb.bead(0.04, K.gold, x, y0 + dh + r * 1.95, z, { surface: 'gold' });
    return;
  }
  mb.add(HEMI, col, x, y0 + dh + 0.04, z, { surface: copper ? cuS : 'tile' }, r, r * 1.05, r);
  for (const rib of RIBS) mb.add(rib, RN.trim, x, y0 + dh + 0.04, z, { surface: 'stone' }, r * 1.02, r * 1.07, r * 1.02);
  const ly = y0 + dh + 0.04 + r * 1.05;
  cylB(mb, r * 0.16, r * 0.18, r * 0.32, 8, RN.trim, x, ly - 0.02, z, { surface: 'stone' });
  mb.add(new THREE.ConeGeometry(r * 0.2, 1, 8), copper ? col : RN.copper, x, ly + r * 0.3 + r * 0.1, z, { surface: 'metal' }, 1, r * 0.2, 1);
  mb.bead(0.045, K.gold, x, ly + r * 0.55, z, { surface: 'gold' });
}

/** Square campanile: rusticated shaft, belfry with arched openings, pyramid roof. */
function campanile(mb: MB, x: number, z: number, y0: number, s: number, h: number) {
  if (REG === 'o') {
    // minaret: slender round shaft, two balconies, onion cap
    cylB(mb, s * 0.42, s * 0.5, h * 0.7, 16, RN.stucco, x, y0, z, { surface: RN.stuccoS });
    for (const [yy, rr] of [[h * 0.7, s * 0.6], [h * 1.1, s * 0.5]] as const) {
      cylB(mb, rr, rr * 0.8, 0.06, 16, RN.trim, x, y0 + yy, z, { surface: 'stone' });
      for (let i = 0; i < 12; i++) cylB(mb, 0.01, 0.01, 0.08, 4, RN.trim, x + Math.cos(i * Math.PI / 6) * rr * 0.95, y0 + yy + 0.06, z + Math.sin(i * Math.PI / 6) * rr * 0.95, { surface: 'stone' });
    }
    cylB(mb, s * 0.36, s * 0.42, h * 0.4, 16, RN.stucco, x, y0 + h * 0.7, z, { surface: RN.stuccoS });
    cylB(mb, s * 0.3, s * 0.36, h * 0.25, 16, '#3a8fb0', x, y0 + h * 1.1, z, { surface: 'skin' });
    spire(mb, rst(), s * 0.36, s, 12, x, y0 + h * 1.35, z);
    return;
  }
  if (REG === 'e') {
    // five-storey pagoda tower
    const n = 5, th = (h + s * 1.2) / n;
    for (let i = 0; i < n; i++) {
      const k = 1 - i * 0.12, yy = y0 + i * th, ss = s * 1.1 * k;
      boxB(mb, ss, th * 0.62, ss, RN.stucco, x, yy, z, { surface: RN.stuccoS });
      for (const [sx, sz] of CORNERS) boxB(mb, 0.04, th * 0.62, 0.04, RN.trim, x + sx * ss / 2, yy, z + sz * ss / 2, { surface: 'wood' });
      box(mb, ss + 0.06, 0.05, ss + 0.06, RN.trim, x, yy + th * 0.62, z, { surface: 'wood' });
      hipShape(mb, ss * 1.9, ss * 1.9, th * 0.32, x, z, yy + th * 0.64, RN.roof, 'tile', 'x');
      for (const [sx, sz] of CORNERS) box(mb, 0.14, 0.025, 0.045, RN.roof, x + sx * ss * 0.95, yy + th * 0.66, z + sz * ss * 0.95, { ry: -Math.atan2(sz, sx), rz: 0.55, surface: 'tile' });
    }
    cylB(mb, 0.015, 0.025, s * 0.9, 6, K.gold, x, y0 + n * th - th * 0.1, z, { surface: 'gold' });
    for (let i = 0; i < 5; i++) cylB(mb, 0.04, 0.04, 0.015, 10, K.gold, x, y0 + n * th + i * s * 0.12, z, { surface: 'gold' });
    return;
  }
  boxB(mb, s, h, s, RN.rust, x, y0, z, { surface: 'stone' });
  for (let i = 1; i < 4; i++) box(mb, s + 0.03, 0.03, s + 0.03, RN.trim, x, y0 + h * i / 4, z, { surface: 'stone' });
  const by = y0 + h;
  boxB(mb, s, s * 0.9, s, RN.stucco, x, by, z, { surface: RN.stuccoS });
  for (const [nx, nz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
    const ax = nx !== 0 ? { rz: Math.PI / 2 } : { rx: Math.PI / 2 };
    box(mb, nx ? 0.03 : s * 0.5, s * 0.45, nz ? 0.03 : s * 0.5, RN.dark, x + nx * s / 2, by + s * 0.35, z + nz * s / 2, { surface: 'stone' });
    cyl(mb, s * 0.25, s * 0.25, 0.03, 12, RN.dark, x + nx * s / 2, by + s * 0.58, z + nz * s / 2, { ...ax, surface: 'stone' });
  }
  cylB(mb, s * 0.14, s * 0.2, s * 0.22, 12, K.gold, x, by + s * 0.25, z, { surface: 'gold' });
  boxB(mb, s + 0.08, 0.05, s + 0.08, RN.trim, x, by + s * 0.9, z, { surface: 'stone' });
  if (REG === 'n') {
    // tall copper spire
    mb.pyramid(s + 0.1, s + 0.1, s * 0.45, RN.dome, x, by + s * 0.95, z, { surface: 'skin' });
    mb.add(new THREE.ConeGeometry(s * 0.3, 1, 8), RN.dome, x, by + s * 1.4 + s * 1.1, z, { surface: 'skin' }, 1, s * 2.2, 1);
    mb.bead(0.04, K.gold, x, by + s * 3.55, z, { surface: 'gold' });
    return;
  }
  mb.pyramid(s + 0.1, s + 0.1, s * 0.6, RN.roof, x, by + s * 0.95, z, { surface: 'tile' });
  mb.bead(0.04, K.gold, x, by + s * 1.58, z, { surface: 'gold' });
}

function cypress(mb: MB, x: number, z: number, y0: number, h = 0.7) {
  cylB(mb, 0.02, 0.025, 0.08, 6, '#5a4030', x, y0, z, { surface: 'bark' });
  mb.add(new THREE.ConeGeometry(0.1, 1, 10), '#2f5a32', x, y0 + 0.08 + h / 2, z, { surface: 'leaf' }, 1, h, 1);
  mb.bead(0.09, '#2f5a32', x, y0 + 0.2, z, { surface: 'leaf' }, 1.4);
}

function fountain(mb: MB, x: number, z: number, y0: number) {
  cylB(mb, 0.26, 0.28, 0.1, 18, RN.rust, x, y0, z, { surface: 'stone' });
  cylB(mb, 0.22, 0.22, 0.01, 18, K.water, x, y0 + 0.09, z, { surface: 'skin' });
  cylB(mb, 0.04, 0.05, 0.22, 10, RN.trim, x, y0 + 0.1, z, { surface: 'stone' });
  cylB(mb, 0.11, 0.06, 0.04, 14, RN.trim, x, y0 + 0.3, z, { surface: 'stone' });
  mb.bead(0.04, K.gold, x, y0 + 0.37, z, { surface: 'gold' });
}

function renHouse(mb: MB, v: number) {
  plinth(mb, 1.86, 1.86, 0.08);
  const y0 = 0.1;
  if (v === 1) {
    // three-storey townhouse with a roof loggia (altana)
    const top = palazzo(mb, 1.1, 0.95, -0.1, -0.1, y0, 3, 0.36, [[1, 0], [0, 1]], 0.22, false);
    hipRoof(mb, 1.24, 1.09, 0.22, -0.1, -0.1, top);
    for (const [sx, sz] of CORNERS) cylB(mb, 0.015, 0.015, 0.2, 6, RN.trim, -0.35 + sx * 0.15, top + 0.12, -0.3 + sz * 0.15, { surface: 'stone' });
    boxB(mb, 0.36, 0.03, 0.36, RN.roof, -0.35, top + 0.32, -0.3, { surface: 'tile' });
    archDoor(mb, 0.452, 0.15, y0, 1, 0, 0.2, 0.32);
    archWin(mb, 0.455, y0 + 0.2, -0.3, 1, 0, 0.1, 0.16);
  } else if (v === 2) {
    // villa with a walled garden and cypresses
    palazzo(mb, 1.15, 0.8, -0.15, -0.35, y0, 2, 0.42, [[1, 0], [0, 1]], 0.25);
    archDoor(mb, 0.427, -0.35, y0, 1, 0, 0.2, 0.32);
    for (const s of [-1, 1]) box(mb, 1.5, 0.24, 0.05, RN.stucco, -0.05, y0 + 0.12, 0.78 + (s < 0 ? -0.0 : 0), { surface: RN.stuccoS });
    box(mb, 0.05, 0.24, 0.75, RN.stucco, 0.72, y0 + 0.12, 0.4, { surface: RN.stuccoS });
    box(mb, 1.52, 0.03, 0.07, RN.trim, -0.05, y0 + 0.25, 0.78, { surface: 'stone' });
    boxB(mb, 1.2, 0.02, 0.6, '#5d7a38', -0.05, y0, 0.42, { surface: 'leaf' });
    for (let i = 0; i < 4; i++) cypress(mb, -0.6 + i * 0.35, 0.65, y0, 0.6);
    fountain(mb, 0.25, 0.3, y0);
  } else {
    palazzo(mb, 1.25, 0.95, -0.05, -0.1, y0, 2, 0.42, [[1, 0], [0, 1], [0, -1]], 0.28);
    archDoor(mb, 0.577, -0.1, y0, 1, 0, 0.22, 0.34);
    archWin(mb, 0.58, y0 + 0.22, -0.4, 1, 0, 0.1, 0.16); archWin(mb, 0.58, y0 + 0.22, 0.22, 1, 0, 0.1, 0.16);
    chimney(mb, -0.55, -0.35, y0 + 0.9, 0.35);
    cypress(mb, 0.75, 0.7, y0, 0.55); cypress(mb, 0.75, -0.75, y0, 0.55);
    for (let i = 0; i < 2; i++) cylB(mb, 0.06, 0.045, 0.1, 10, '#b5532e', 0.72, y0, 0.25 - i * 0.6, { surface: 'tile' });
  }
  banner(mb, 0.78, 0.1, -0.78, 0.8, 0.2);
}

function renTownCenter(mb: MB) {
  plinth(mb, 3.9, 3.9, 0.12);
  const y0 = 0.14;
  boxB(mb, 3.6, 0.02, 3.6, '#c9bca3', 0, y0 - 0.02, 0, { surface: 'stone' });
  // palazzo pubblico: three storeys, arcaded ground floor, dome over the hall, tall campanile
  const top = palazzo(mb, 2.3, 1.6, -0.45, -0.35, y0, 3, 0.5, [[1, 0], [0, 1], [0, -1]], 0.3, false);
  balustrade(mb, 2.3, 1.6, -0.45, -0.35, top);
  boxB(mb, 2.2, 0.03, 1.5, RN.roof, -0.45, top, -0.35, { surface: 'tile' });
  arcade(mb, 0.78, -0.35, y0, 1.5, 0.5, 0.12, 'z', 5);
  dome(mb, -0.6, -0.35, top, 0.5);
  // wing
  palazzo(mb, 1.0, 1.0, 0.95, 1.05, y0, 2, 0.46, [[1, 0], [0, 1]], 0.26);
  archDoor(mb, 1.452, 1.05, y0, 1, 0, 0.26, 0.4, true);
  campanile(mb, -1.45, 1.25, y0, 0.55, 2.0);
  banner(mb, -1.45, y0 + 2.0 + 0.55 * 1.62, 1.25, 0.5, 0.26);
  // piazza
  fountain(mb, 1.25, -0.9, y0);
  banner(mb, 1.75, y0, -1.55, 1.25, 0.34);
  banner(mb, 1.75, y0, 0.25, 1.25, 0.34);
  for (const z of [-1.6, 1.65]) cypress(mb, -1.6, z === -1.6 ? -1.6 : 0.3, y0, 0.7);
  cart(mb, 0.2, 1.65, y0, 0.6);
  barrel(mb, -0.4, 1.65, y0); crate(mb, -0.2, 1.7, y0, 0.15, 0.3);
}

function renBarracks(mb: MB) {
  plinth(mb, 2.86, 2.86, 0.1);
  const y0 = 0.1;
  palazzo(mb, 2.0, 1.2, -0.3, -0.7, y0, 2, 0.5, [[1, 0], [0, 1]], 0.3);
  archDoor(mb, 0.702, -0.7, y0, 1, 0, 0.3, 0.44, true);
  // drill yard with a parapet wall, gun racks and a flag
  for (const [x0, z0, x1, z1] of [[-1.3, 1.3, 1.3, 1.3], [1.3, -0.05, 1.3, 1.3]]) {
    const len = Math.hypot(x1 - x0, z1 - z0);
    boxB(mb, x0 === x1 ? 0.08 : len, 0.22, x0 === x1 ? len : 0.08, RN.rust, (x0 + x1) / 2, y0, (z0 + z1) / 2, { surface: 'stone' });
    boxB(mb, x0 === x1 ? 0.12 : len + 0.04, 0.03, x0 === x1 ? len + 0.04 : 0.12, RN.trim, (x0 + x1) / 2, y0 + 0.22, (z0 + z1) / 2, { surface: 'stone' });
  }
  boxB(mb, 2.3, 0.015, 1.1, '#b8a888', -0.05, y0, 0.65, { surface: 'soil' });
  for (let i = 0; i < 2; i++) {
    const x = -0.9 + i * 0.9;
    box(mb, 0.5, 0.03, 0.04, K.timber, x, y0 + 0.35, 1.15, { surface: 'wood' });
    for (let k = 0; k < 5; k++) box(mb, 0.015, 0.45, 0.015, '#3a3634', x - 0.2 + k * 0.1, y0 + 0.24, 1.13, { rx: -0.15, surface: 'metal' });
  }
  for (let i = 0; i < 3; i++) cylB(mb, 0.05, 0.05, 0.12, 10, '#3a3634', 0.6 + i * 0.13, y0, 0.95, { surface: 'metal' });
  banner(mb, 0.6, y0, 0.3, 1.4, 0.36);
}

function renArcheryRange(mb: MB) {
  plinth(mb, 2.86, 2.86, 0.1);
  const y0 = 0.1;
  palazzo(mb, 1.1, 2.3, -0.8, -0.1, y0, 2, 0.42, [[1, 0], [0, 1], [0, -1]], 0.26);
  arcade(mb, -0.2, -0.1, y0, 2.1, 0.42, 0.06, 'z', 6);
  boxB(mb, 1.4, 0.015, 2.3, '#b8a888', 0.65, y0, 0, { surface: 'soil' });
  for (let i = 0; i < 3; i++) {
    const z = -0.8 + i * 0.8;
    boxB(mb, 0.1, 0.5, 0.48, RN.rust, 1.25, y0, z, { surface: 'stone' });
    cyl(mb, 0.19, 0.19, 0.04, 18, K.white, 1.18, y0 + 0.36, z, { rz: Math.PI / 2, surface: 'cloth' });
    cyl(mb, 0.12, 0.12, 0.045, 16, '#b23a2a', 1.18, y0 + 0.36, z, { rz: Math.PI / 2, surface: 'cloth' });
    cyl(mb, 0.05, 0.05, 0.05, 12, K.team, 1.18, y0 + 0.36, z, { rz: Math.PI / 2, team: true, surface: 'cloth' });
  }
  banner(mb, 0.4, y0, 1.25, 1.2, 0.32);
  cypress(mb, 0.4, -1.25, y0, 0.6);
}

function renStable(mb: MB) {
  plinth(mb, 2.86, 2.86, 0.1);
  const y0 = 0.1;
  palazzo(mb, 2.1, 1.1, -0.3, -0.75, y0, 2, 0.48, [[0, 1]], 0.3);
  // arched stall doors along the yard face
  for (let i = 0; i < 4; i++) archDoor(mb, -1.05 + i * 0.5, -0.19, y0, 0, 1, 0.26, 0.38);
  archDoor(mb, 0.752, -0.75, y0, 1, 0, 0.32, 0.44, true);
  for (const [x0, z0, x1, z1] of [[-1.35, 1.35, 1.35, 1.35], [1.35, 0.1, 1.35, 1.35], [-1.35, 0.1, -1.35, 1.35]]) {
    const len = Math.hypot(x1 - x0, z1 - z0);
    boxB(mb, x0 === x1 ? 0.07 : len, 0.18, x0 === x1 ? len : 0.07, RN.rust, (x0 + x1) / 2, y0, (z0 + z1) / 2, { surface: 'stone' });
  }
  boxB(mb, 2.6, 0.015, 1.2, '#a8916a', 0, y0, 0.72, { surface: 'soil' });
  boxB(mb, 0.5, 0.12, 0.16, RN.rust, 0.6, y0, 1.05, { surface: 'stone' });
  boxB(mb, 0.44, 0.02, 0.1, K.water, 0.6, y0 + 0.1, 1.05, { surface: 'skin' });
  for (let i = 0; i < 3; i++) hay(mb, -0.9 + i * 0.25, 1.0, y0);
  banner(mb, 1.2, y0, -1.25, 1.2, 0.32);
}

function renBlacksmith(mb: MB) {
  plinth(mb, 2.86, 2.86, 0.1);
  const y0 = 0.1;
  palazzo(mb, 1.6, 1.3, -0.5, -0.5, y0, 2, 0.46, [[1, 0], [0, 1]], 0.28);
  archDoor(mb, 0.302, -0.5, y0, 1, 0, 0.3, 0.42, true);
  chimney(mb, -1.0, -0.9, y0 + 0.95, 0.55);
  // open forge under a tiled loggia roof on columns
  for (const [x, z] of [[0.6, 0.4], [1.2, 0.4], [0.6, 1.1], [1.2, 1.1]]) cylB(mb, 0.035, 0.04, 0.55, 10, RN.trim, x, y0, z, { surface: 'stone' });
  hipRoof(mb, 0.85, 0.95, 0.2, 0.9, 0.75, y0 + 0.55);
  boxB(mb, 0.36, 0.22, 0.3, RN.rust, 0.9, y0, 0.9, { surface: 'stone' });
  boxB(mb, 0.24, 0.02, 0.18, K.glow, 0.9, y0 + 0.22, 0.9, { surface: 'skin' });
  boxB(mb, 0.16, 0.1, 0.08, K.iron, 0.75, y0 + 0.08, 0.55, { surface: 'metal' });
  boxB(mb, 0.08, 0.08, 0.08, K.timber, 0.75, y0, 0.55, { surface: 'wood' });
  for (let i = 0; i < 3; i++) box(mb, 0.02, 0.32, 0.12, '#8a9096', -0.2 + i * 0.12, y0 + 0.2, 0.6, { rz: 0.15, surface: 'metal' });
  barrel(mb, -1.1, 0.9, y0); crate(mb, -0.8, 1.0, y0, 0.15, 0.3);
}

function renMarket(mb: MB) {
  plinth(mb, 2.86, 2.86, 0.06);
  const y0 = 0.07;
  boxB(mb, 2.7, 0.015, 2.7, '#c9bca3', 0, y0 - 0.01, 0, { surface: 'stone' });
  // Loggia dei Mercanti: an open arcaded hall under a hip roof
  const w = 1.7, d = 1.3, h = 0.62, lx = -0.35, lz = -0.4;
  arcade(mb, lx + w / 2, lz, y0, d, h, 0.0, 'z', 3, false);
  arcade(mb, lx - w / 2, lz, y0, d, h, 0.0, 'z', 3, false);
  arcade(mb, lx, lz + d / 2, y0, w, h, 0.0, 'x', 4, false);
  arcade(mb, lx, lz - d / 2, y0, w, h, 0.0, 'x', 4, false);
  boxB(mb, w + 0.1, 0.12, d + 0.1, RN.stucco, lx, y0 + h, lz, { surface: RN.stuccoS });
  boxB(mb, w + 0.18, 0.04, d + 0.18, RN.trim, lx, y0 + h + 0.12, lz, { surface: 'stone' });
  hipRoof(mb, w + 0.24, d + 0.24, 0.32, lx, lz, y0 + h + 0.16);
  const goods = ['#c4283a', '#e0a020', '#6a9a3a', '#d87428', '#8a5aa0'];
  for (let i = 0; i < 4; i++) {
    const x = lx - 0.55 + i * 0.37;
    boxB(mb, 0.26, 0.18, 0.4, '#8a6a46', x, y0, lz, { surface: 'wood' });
    for (let k = 0; k < 3; k++) mb.bead(0.04, goods[(i + k) % goods.length], x, y0 + 0.21, lz - 0.12 + k * 0.12, { surface: 'skin' });
  }
  // stalls with striped awnings on the piazza
  for (let i = 0; i < 3; i++) {
    const x = 1.05, z = -0.95 + i * 0.85;
    for (const [dx, dz] of [[0.22, 0.28], [-0.22, 0.28], [0.22, -0.28], [-0.22, -0.28]]) cylB(mb, 0.015, 0.018, dx > 0 ? 0.42 : 0.52, 6, K.timber, x + dx, y0, z + dz, { surface: 'wood' });
    for (let k = 0; k < 4; k++) box(mb, 0.56, 0.02, 0.15, k % 2 ? K.white : K.team, x, y0 + 0.49, z - 0.22 + k * 0.15, { rz: 0.2, team: k % 2 === 0, surface: 'cloth' });
    boxB(mb, 0.4, 0.2, 0.48, '#8a6a46', x, y0, z, { surface: 'wood' });
    for (let k = 0; k < 4; k++) mb.bead(0.04, goods[(i + k + 1) % goods.length], x - 0.1 + (k % 2) * 0.2, y0 + 0.24, z - 0.1 + Math.floor(k / 2) * 0.2, { surface: 'skin' });
  }
  fountain(mb, -0.35, 0.85, y0);
  for (let i = 0; i < 3; i++) barrel(mb, -1.2 + i * 0.18, 1.15, y0);
  sack(mb, 0.3, 1.1, y0); sack(mb, 0.45, 1.15, y0);
  banner(mb, -1.25, y0, -1.25, 1.3, 0.34);
}

function renMonastery(mb: MB) {
  plinth(mb, 2.86, 2.86, 0.1);
  const y0 = 0.1;
  // basilica: stucco nave, temple-front facade with pilasters, pediment and rose window, dome at the crossing
  const nx = -0.3, nw = 1.9, nd = 1.0, nh = 1.05;
  boxB(mb, nw, nh, nd, RN.stucco, nx, y0, 0, { surface: RN.stuccoS });
  boxB(mb, nw + 0.06, 0.05, nd + 0.06, RN.trim, nx, y0 + nh, 0, { surface: 'stone' });
  mb.add(TRI, RN.roof, nx, y0 + nh + 0.05, 0, { ry: Math.PI / 2, surface: 'tile' }, nd + 0.1, 0.4, nw + 0.06);
  const fx = nx + nw / 2 + 0.02;
  boxB(mb, 0.06, nh + 0.1, nd + 0.12, RN.trim, fx, y0, 0, { surface: 'stone' });
  for (const s of [-1, -0.33, 0.33, 1]) boxB(mb, 0.05, nh, 0.07, RN.rust, fx + 0.04, y0 + 0.05, s * nd * 0.45, { surface: 'stone' });
  mb.add(TRI, RN.trim, fx + 0.03, y0 + nh + 0.1, 0, { surface: 'stone' }, 0.08, 0.38, nd + 0.2);
  cyl(mb, 0.13, 0.13, 0.03, 18, '#3d5f90', fx + 0.05, y0 + nh * 0.75, 0, { rz: Math.PI / 2, surface: 'cloth' });
  cyl(mb, 0.16, 0.16, 0.025, 18, RN.trim, fx + 0.045, y0 + nh * 0.75, 0, { rz: Math.PI / 2, surface: 'stone' });
  archDoor(mb, fx + 0.05, 0, y0, 1, 0, 0.26, 0.46);
  for (const s of [-1, 1]) for (let i = 0; i < 3; i++) archWin(mb, nx - 0.6 + i * 0.55, y0 + 0.65, s * (nd / 2 + 0.002), 0, s, 0.12, 0.32);
  boxB(mb, 0.7, 0.3, 0.7, RN.stucco, nx - 0.35, y0 + nh, 0, { surface: RN.stuccoS });
  dome(mb, nx - 0.35, 0, y0 + nh + 0.3, 0.36);
  campanile(mb, -1.1, 0.95, y0, 0.45, 1.6);
  // cloister garden with cypresses
  boxB(mb, 0.9, 0.025, 0.55, '#5d7a38', 0.6, y0, 1.0, { surface: 'leaf' });
  for (let i = 0; i < 3; i++) cypress(mb, 0.3 + i * 0.3, 1.25, y0, 0.55);
  fountain(mb, 0.6, -1.0, y0);
  wallBanner(mb, fx + 0.07, y0 + 0.95, -0.36, 0.45, 0.14);
  wallBanner(mb, fx + 0.07, y0 + 0.95, 0.36, 0.45, 0.14);
}

function renUniversity(mb: MB) {
  plinth(mb, 2.86, 2.86, 0.12);
  const y0 = 0.12;
  const top = palazzo(mb, 2.1, 1.9, -0.25, 0, y0, 2, 0.55, [[0, 1], [0, -1], [1, 0]], 0.3, false);
  balustrade(mb, 2.1, 1.9, -0.25, 0, top);
  boxB(mb, 2.0, 0.03, 1.8, RN.roof, -0.25, top, 0, { surface: 'tile' });
  dome(mb, -0.3, 0, top, 0.62, RN.copper, true);
  // temple portico with six columns and a pediment
  for (let i = 0; i < 6; i++) {
    const z = -0.7 + i * 0.28;
    boxB(mb, 0.1, 0.04, 0.1, RN.trim, 1.1, y0, z, { surface: 'stone' });
    cylB(mb, 0.05, 0.058, 1.0, 14, RN.trim, 1.1, y0 + 0.04, z, { surface: 'stone' });
    boxB(mb, 0.1, 0.04, 0.1, RN.trim, 1.1, y0 + 1.04, z, { surface: 'stone' });
  }
  boxB(mb, 0.42, 0.1, 1.7, RN.trim, 0.98, y0 + 1.08, 0, { surface: 'stone' });
  mb.add(TRI, RN.trim, 0.98, y0 + 1.18, 0, { surface: 'stone' }, 0.42, 0.34, 1.76);
  mb.add(TRI, RN.roof, 0.98, y0 + 1.2, 0, { surface: 'tile' }, 0.44, 0.34, 1.6);
  boxB(mb, 0.4, 0.04, 1.6, RN.rust, 0.98, y0 - 0.02, 0, { surface: 'stone' });
  archDoor(mb, 0.802, 0, y0, 1, 0, 0.3, 0.5, true);
  for (const s of [-1, 1]) cypress(mb, 1.25, s * 1.2, y0, 0.7);
  banner(mb, -1.25, y0, 1.25, 1.4, 0.34);
}

function renBank(mb: MB) {
  plinth(mb, 2.86, 2.86, 0.1);
  const y0 = 0.1;
  const top = palazzo(mb, 1.9, 1.9, -0.3, 0, y0, 2, 0.55, [[0, 1], [0, -1], [1, 0]], 0.3, false);
  balustrade(mb, 1.9, 1.9, -0.3, 0, top);
  boxB(mb, 1.8, 0.03, 1.8, RN.roof, -0.3, top, 0, { surface: 'tile' });
  dome(mb, -0.3, 0, top, 0.45, K.gold);
  for (let i = 0; i < 4; i++) {
    const z = -0.6 + i * 0.4;
    cylB(mb, 0.055, 0.06, 0.95, 14, RN.trim, 0.95, y0 + 0.05, z, { surface: 'stone' });
  }
  for (let i = 0; i < 3; i++) boxB(mb, 0.5 - i * 0.12, 0.05, 1.6, RN.rust, 1.0 + i * 0.06, y0 + i * 0.0, 0, { surface: 'stone' });
  boxB(mb, 0.42, 0.1, 1.5, RN.trim, 0.85, y0 + 1.0, 0, { surface: 'stone' });
  mb.add(TRI, RN.trim, 0.85, y0 + 1.1, 0, { surface: 'stone' }, 0.42, 0.3, 1.56);
  mb.add(TRI, RN.roof, 0.85, y0 + 1.12, 0, { surface: 'tile' }, 0.44, 0.3, 1.45);
  archDoor(mb, 0.652, 0, y0, 1, 0, 0.3, 0.52, true);
  for (const s of [-1, 1]) {
    boxB(mb, 0.26, 0.2, 0.2, '#6b4a2b', 1.15, y0, s * 1.05, { surface: 'wood' });
    for (let k = 0; k < 3; k++) mb.bead(0.05, K.gold, 1.08 + k * 0.07, y0 + 0.24, s * 1.05, { surface: 'gold' });
    cypress(mb, 1.25, s * 1.3, y0, 0.6);
  }
  banner(mb, -1.25, y0, 1.25, 1.3, 0.32);
}

/** Returns true when an HD model was built for this building type. */
export function hdBuilding(mb: MB, t: string, tier: number, variant: number, reg: Region = 'w'): boolean {
  REG = reg;
  Object.assign(RN, RN_W, RN_REG[reg]);
  try { return hdBuild(mb, t, tier, variant); } finally { REG = 'w'; Object.assign(RN, RN_W); }
}

function hdBuild(mb: MB, t: string, tier: number, variant: number): boolean {
  if ((tier >= 6 || t === 'factory' || t === 'train_station') && industrialBuilding(mb, t, variant % 3)) return true;
  if (tier >= 5) switch (t) {
    case 'house': renHouse(mb, variant % 3); return true;
    case 'town_center': renTownCenter(mb); return true;
    case 'barracks': renBarracks(mb); return true;
    case 'archery_range': renArcheryRange(mb); return true;
    case 'stable': renStable(mb); return true;
    case 'blacksmith': renBlacksmith(mb); return true;
    case 'market': renMarket(mb); return true;
    case 'monastery': renMonastery(mb); return true;
    case 'university': renUniversity(mb); return true;
    case 'bank': renBank(mb); return true;
  }
  switch (t) {
    case 'house': house(mb, tier, variant % 3); return true;
    case 'town_center': townCenter(mb, tier); return true;
    case 'barracks': barracks(mb, tier); return true;
    case 'archery_range': archeryRange(mb, tier); return true;
    case 'stable': stable(mb, tier); return true;
    case 'mill': mill(mb, tier); return true;
    case 'lumber_camp': lumberCamp(mb, tier); return true;
    case 'mining_camp': miningCamp(mb, tier); return true;
    case 'blacksmith': blacksmith(mb, tier); return true;
    case 'market': market(mb, tier); return true;
    case 'monastery': monastery(mb, tier); return true;
    case 'university': university(mb, tier); return true;
  }
  return false;
}

// ---------------------------------------------------------------- age-up renovation (town centre)
// Scaffolding, decks, ladders and building materials wrapped around the town centre while it researches
// the next age. The crane jib and its load are separate keys so the renderer can animate them.

function scaffoldCage(mb: MB, x0: number, z0: number, x1: number, z1: number, y0: number, y1: number, decks: number[]) {
  const pole = '#8a6a46', plank = '#a8875c';
  const nx = Math.max(1, Math.round((x1 - x0) / 0.6)), nz = Math.max(1, Math.round((z1 - z0) / 0.6));
  const posts: [number, number][] = [];
  for (let i = 0; i <= nx; i++) { posts.push([x0 + ((x1 - x0) * i) / nx, z0]); posts.push([x0 + ((x1 - x0) * i) / nx, z1]); }
  for (let j = 1; j < nz; j++) { posts.push([x0, z0 + ((z1 - z0) * j) / nz]); posts.push([x1, z0 + ((z1 - z0) * j) / nz]); }
  for (const [x, z] of posts) cylB(mb, 0.022, 0.026, y1 - y0, 6, pole, x, y0, z, { surface: 'wood' });
  const w = x1 - x0, d = z1 - z0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  for (const y of decks) {
    // ledgers all round and a walkway of planks on the outer face
    for (const z of [z0, z1]) box(mb, w + 0.06, 0.03, 0.03, pole, cx, y, z, { surface: 'wood' });
    for (const x of [x0, x1]) box(mb, 0.03, 0.03, d + 0.06, pole, x, y, cz, { surface: 'wood' });
    for (const z of [z0, z1]) box(mb, w + 0.1, 0.025, 0.22, plank, cx, y + 0.025, z + (z === z0 ? 0.08 : -0.08), { surface: 'wood' });
    for (const x of [x0, x1]) box(mb, 0.22, 0.025, d + 0.1, plank, x + (x === x0 ? 0.08 : -0.08), y + 0.026, cz, { surface: 'wood' });
    // guard rail
    for (const z of [z0, z1]) box(mb, w + 0.06, 0.02, 0.02, pole, cx, y + 0.32, z, { surface: 'wood' });
    for (const x of [x0, x1]) box(mb, 0.02, 0.02, d + 0.06, pole, x, y + 0.32, cz, { surface: 'wood' });
  }
  // diagonal bracing on the long faces
  for (const z of [z0, z1]) {
    const len = Math.hypot(w / nx, decks[0] - y0);
    for (let i = 0; i < nx; i += 2) box(mb, len, 0.02, 0.02, pole, x0 + (w / nx) * (i + 0.5), (y0 + decks[0]) / 2, z, { rz: Math.atan2(decks[0] - y0, w / nx), surface: 'wood' });
  }
}

function ladder(mb: MB, x: number, z: number, y0: number, h: number, ry = 0) {
  mb.push(x, y0, z, 0, ry, 0);
  for (const s of [-1, 1]) box(mb, 0.02, h, 0.02, '#7a5a3c', 0, h / 2, s * 0.08, { rz: 0.12, surface: 'wood' });
  for (let y = 0.15; y < h; y += 0.16) box(mb, 0.015, 0.015, 0.17, '#7a5a3c', -0.12 * (y / h) + 0.06, y, 0, { surface: 'wood' });
  mb.pop();
}

function stoneBlocks(mb: MB, x: number, z: number, y0: number) {
  for (let r = 0; r < 2; r++) for (let i = 0; i < 3 - r; i++) for (let j = 0; j < 2; j++)
    boxB(mb, 0.16, 0.11, 0.12, '#cfc6b2', x + (i - (2 - r) / 2) * 0.17, y0 + r * 0.11, z + (j - 0.5) * 0.13, { surface: 'stone' });
}

export function renovation(mb: MB, part: string) {
  const y0 = 0.14;
  if (part === 'jib') {
    // rotating jib: arm, counterweight, pulley at the tip (origin = top of the mast)
    box(mb, 1.5, 0.06, 0.06, '#7a5a3c', 0.45, 0, 0, { surface: 'wood' });
    box(mb, 0.9, 0.04, 0.04, '#7a5a3c', 0.6, 0.18, 0, { rz: -0.22, surface: 'wood' });
    boxB(mb, 0.2, 0.16, 0.16, '#8a8278', -0.3, -0.08, 0, { surface: 'stone' });
    cyl(mb, 0.05, 0.05, 0.05, 10, '#5d6168', 1.15, -0.04, 0, { rx: Math.PI / 2, surface: 'metal' });
    return;
  }
  if (part === 'load') {
    // hoisted stone block on a rope; rope is 1 unit tall above the block (scaled by the renderer)
    boxB(mb, 0.2, 0.14, 0.16, '#d4cbb6', 0, 0, 0, { surface: 'stone' });
    box(mb, 0.012, 0.012, 0.18, '#6b5a3a', 0, 0.15, 0, { surface: 'wood' });
    return;
  }
  if (part === 'rope') {
    boxB(mb, 0.012, 1, 0.012, '#6b5a3a', 0, 0, 0, { surface: 'wood' });
    return;
  }
  // main scaffolding: round the great hall, a tall cage up the tower, ladders, materials and the crane mast
  scaffoldCage(mb, -1.72, -1.28, 1.02, 0.48, y0, 1.95, [0.85, 1.55]);
  scaffoldCage(mb, -0.86, -0.92, 0.16, 0.12, 1.55, 3.25, [2.35, 3.0]);
  ladder(mb, 1.12, -0.6, y0, 0.78);
  ladder(mb, -1.82, 0.1, y0 + 0.72, 0.85, Math.PI);
  stoneBlocks(mb, 1.45, -1.55, y0);
  woodpileR(mb, -1.6, 1.35, y0);
  // mortar tub and a cart of stone
  cylB(mb, 0.12, 0.1, 0.1, 12, '#7a5a3c', 0.6, y0, 1.55, { surface: 'wood' });
  cylB(mb, 0.1, 0.1, 0.01, 12, '#bdb3a0', 0.6, y0 + 0.09, 1.55, { surface: 'stone' });
  // crane mast with a ladder and a winch drum
  for (const [dx, dz] of [[-0.08, -0.08], [0.08, -0.08], [-0.08, 0.08], [0.08, 0.08]]) boxB(mb, 0.035, 2.75, 0.035, '#7a5a3c', 1.55 + dx, y0, -0.95 + dz, { surface: 'wood' });
  for (let y = 0.4; y < 2.7; y += 0.45) box(mb, 0.2, 0.025, 0.2, '#6a4a30', 1.55, y0 + y, -0.95, { surface: 'wood' });
  cyl(mb, 0.09, 0.09, 0.3, 12, '#8a6a46', 1.55, y0 + 0.3, -0.62, { rx: Math.PI / 2, surface: 'wood' });
  // the coming age's banner hung on the scaffold
  box(mb, 0.012, 0.5, 0.36, K.team, 1.05, y0 + 1.35, -0.35, { team: true, surface: 'cloth' });
  box(mb, 0.015, 0.03, 0.42, K.gold, 1.06, y0 + 1.6, -0.35, { surface: 'gold' });
}
/** Crane mast top in model space (where the jib pivots). */
export const RENOV_MAST = { x: 1.55, y: 2.89, z: -0.95 };

function woodpileR(mb: MB, x: number, z: number, y0: number) { woodpile(mb, x, z, y0, 0.6, 'x'); }
