// Procedural low-poly art: every unit, building, resource and effect in the game is built here.
// Models face +X, origin at ground level centre.

import * as THREE from 'three';
import { MB, type Col } from './mb';
import { buildRigged } from './people';
import { setHDLod } from './people-hd';
import type { Rig } from './rig';
import { realisticTree, realisticDeco, realisticDeposit, detailBuilding, detailShip, detailSiege } from './realism-models';
import { hdBuilding, renovation, type Region } from './buildings-hd';
import { track, trainPart } from './buildings-industrial';

export interface ModelGeo {
  base: THREE.BufferGeometry;
  team: THREE.BufferGeometry | null;
  height: number;
  rig?: Rig;
}

const cache = new Map<string, ModelGeo>();

/** flat: the detailed (realistic) geometry in its plain painted colours, for clean UI icons without scan textures. */
export function getModel(key: string, realistic = false, flat = false): ModelGeo {
  const cacheKey = `${flat ? 'flat:' : realistic ? 'real:' : 'classic:'}${key}`;
  let m = cache.get(cacheKey);
  if (m) return m;
  const context = /^(b:|renov:|scaffold:|found:|rubble:)/.test(key) ? 'building' : /^(tree:|n:|d:)/.test(key) ? 'natural' : key.startsWith('fx:') ? 'effect' : 'unit';
  const mb = new MB(realistic || flat, context, flat);
  let rig: Rig | undefined;
  if (key.startsWith('r:')) {
    const [, t, raw, reg] = key.split(':');
    const [v, lod] = (raw ?? '').split('@');
    setHDLod(+(lod ?? 0));
    rig = buildRigged(mb, t, v ?? '', reg ?? 'w');
    setHDLod(0);
  } else buildModel(mb, key);
  const g = mb.build();
  const bb = g.base.boundingBox!;
  let h = bb.max.y;
  if (g.team?.boundingBox) h = Math.max(h, g.team.boundingBox.max.y);
  if (rig) {
    // rigged models: height of the rest pose, ignoring hidden tagged items
    const pos = g.base.getAttribute('position'), tag = g.base.getAttribute('aTag');
    h = 0;
    for (let i = 0; i < pos.count; i++) if (tag.getX(i) === 0) h = Math.max(h, pos.getY(i));
  }
  m = { base: g.base, team: g.team, height: h, rig };
  cache.set(cacheKey, m);
  return m;
}

// ---------------------------------------------------------------- palette
const C = {
  skin: '#e2ae86', skin2: '#b9805a', hair: '#4a3222', blond: '#caa45c', grey: '#9a9a9a',
  linen: '#d9ccab', cloth: '#8a6a45', brown: '#6e4c2e', leather: '#6b4a2b', boot: '#3e2c1e',
  metal: '#a8b0b8', dmetal: '#646b73', gold: '#e8b830', wood: '#8b5a2b', dwood: '#5a3a1e', plank: '#a87842',
  straw: '#d9b862', thatch: '#c39a48', stone: '#aaa59b', dstone: '#827c72', plaster: '#ebe2cd', red: '#b6402f',
  white: '#f2efe8', black: '#2b2b2e', leaf: '#4c8a2c', leaf2: '#3a7424', leaf3: '#5d9c34', pine: '#2f6236', pine2: '#3c7440',
  trunk: '#6b4a2d', soil: '#6d4a2e', soil2: '#5b3d25', wheat: '#d8b851', green: '#6aa83a', sheep: '#f0ece2', deer: '#a0683a',
  boar: '#4a3a30', wolf: '#7d7d80', horse: '#8a5a32', horse2: '#5e3d22', horse3: '#d9c9a8', camel: '#c9a36a', ele: '#8f8f8f',
  rope: '#c7b07a', team: '#ffffff', teamD: '#cfcfcf', glow: '#ffb347', water: '#3a7ca5',
};

// ---------------------------------------------------------------- siege & ships (people and animals are rigged: see people.ts)

function wheels(mb: MB, xs: number[], z: number, r: number) {
  for (const x of xs) for (const s of [-1, 1]) {
    mb.cyl(r, r, 0.05, 8, C.dwood, x, r, z * s, { rx: Math.PI / 2 });
    mb.cyl(r * 0.3, r * 0.3, 0.07, 6, C.dmetal, x, r, z * s, { rx: Math.PI / 2 });
  }
}

function siege(mb: MB, t: string, pose: string, variant: string) {
  switch (t) {
    case 'battering_ram': case 'capped_ram': {
      wheels(mb, [-0.3, 0.3], 0.3, 0.12);
      mb.boxB(0.9, 0.12, 0.5, C.dwood, 0, 0.12, 0);
      mb.gable(0.95, 0.66, 0.42, t === 'capped_ram' ? C.dmetal : C.wood, 0, 0.42, 0);
      mb.box(0.92, 0.32, 0.04, C.plank, 0, 0.36, 0.3);
      mb.box(0.92, 0.32, 0.04, C.plank, 0, 0.36, -0.3);
      const off = pose === 'atk1' ? -0.15 : pose === 'atk2' ? 0.18 : 0;
      mb.cyl(0.07, 0.07, 1.0, 7, C.trunk, 0.15 + off, 0.36, 0, { rz: Math.PI / 2 });
      mb.cyl(0.1, 0.1, 0.12, 7, C.dmetal, 0.66 + off, 0.36, 0, { rz: Math.PI / 2 });
      mb.box(0.3, 0.06, 0.52, C.team, -0.2, 0.66, 0, { team: true });
      break;
    }
    case 'mangonel': case 'onager': {
      wheels(mb, [-0.28, 0.28], 0.26, 0.1);
      mb.boxB(0.8, 0.1, 0.42, C.dwood, 0, 0.12, 0);
      mb.boxB(0.08, 0.38, 0.08, C.wood, 0.1, 0.2, 0.17);
      mb.boxB(0.08, 0.38, 0.08, C.wood, 0.1, 0.2, -0.17);
      mb.box(0.1, 0.06, 0.42, C.wood, 0.1, 0.56, 0);
      const ang = pose === 'atk2' ? 1.3 : 0.2;
      mb.push(-0.05, 0.28, 0, 0, 0, ang);
      mb.box(0.75, 0.05, 0.05, C.wood, -0.35, 0, 0);
      mb.cyl(0.09, 0.07, 0.07, 7, C.dwood, -0.72, 0.03, 0);
      if (pose !== 'atk2') mb.ball(0.06, C.dstone, -0.72, 0.08, 0);
      mb.pop();
      mb.box(0.2, 0.05, 0.44, C.team, -0.28, 0.2, 0, { team: true });
      if (t === 'onager') mb.box(0.82, 0.04, 0.04, C.dmetal, 0, 0.2, 0.22);
      break;
    }
    case 'scorpion': case 'heavy_scorpion': {
      mb.boxB(0.06, 0.32, 0.06, C.wood, -0.1, 0, 0.15, { rx: -0.3 });
      mb.boxB(0.06, 0.32, 0.06, C.wood, -0.1, 0, -0.15, { rx: 0.3 });
      mb.boxB(0.06, 0.32, 0.06, C.wood, 0.15, 0, 0, { rz: 0.3 });
      mb.box(0.7, 0.07, 0.1, C.wood, 0.05, 0.36, 0);
      mb.box(0.06, 0.06, 0.6, t === 'heavy_scorpion' ? C.dmetal : C.dwood, 0.25, 0.38, 0);
      if (pose !== 'atk2') mb.box(0.5, 0.025, 0.025, C.metal, 0.15, 0.42, 0);
      mb.box(0.2, 0.08, 0.14, C.team, -0.15, 0.36, 0, { team: true });
      break;
    }
    case 'trebuchet': {
      if (variant === 'packed') {
        wheels(mb, [-0.45, 0.45], 0.3, 0.14);
        mb.boxB(1.3, 0.12, 0.5, C.dwood, 0, 0.14, 0);
        mb.box(1.5, 0.08, 0.08, C.wood, 0.05, 0.36, 0);
        mb.box(0.4, 0.25, 0.4, C.dstone, -0.4, 0.4, 0);
        mb.box(0.3, 0.08, 0.52, C.team, 0.3, 0.3, 0, { team: true });
      } else {
        mb.boxB(1.4, 0.12, 0.9, C.dwood, 0, 0, 0);
        for (const s of [-1, 1]) {
          mb.boxB(0.08, 1.2, 0.08, C.wood, -0.25, 0.1, 0.35 * s, { rz: -0.15 });
          mb.boxB(0.08, 1.2, 0.08, C.wood, 0.25, 0.1, 0.35 * s, { rz: 0.15 });
        }
        mb.box(0.1, 0.1, 0.8, C.wood, 0, 1.25, 0);
        const ang = pose === 'atk2' ? -1.0 : pose === 'atk1' ? 0.75 : 0.75;
        mb.push(0, 1.25, 0, 0, 0, ang);
        mb.box(2.0, 0.07, 0.07, C.wood, -0.45, 0, 0);
        mb.box(0.36, 0.36, 0.36, C.dstone, 0.5, -0.25, 0);
        mb.box(0.36, 0.06, 0.38, C.team, 0.5, -0.04, 0, { team: true });
        mb.pop();
      }
      break;
    }
    case 'field_cannon': {
      // light Renaissance field piece: two big spoked wheels, split trail, long bronze barrel
      wheels(mb, [0], 0.27, 0.2);
      mb.box(0.75, 0.05, 0.07, C.dwood, -0.3, 0.13, 0.08, { rz: 0.17, ry: 0.12 });
      mb.box(0.75, 0.05, 0.07, C.dwood, -0.3, 0.13, -0.08, { rz: 0.17, ry: -0.12 });
      const kick = pose === 'atk2' ? -0.1 : 0;
      mb.cyl(0.055, 0.08, 0.95, 10, '#a9793a', 0.2 + kick, 0.34, 0, { rz: Math.PI / 2 - 0.05, surface: 'gold' });
      mb.cyl(0.075, 0.075, 0.05, 10, '#8a6230', 0.65 + kick, 0.36, 0, { rz: Math.PI / 2, surface: 'metal' });
      mb.ball(0.07, '#8a6230', -0.27 + kick, 0.32, 0, { surface: 'metal' });
      mb.box(0.16, 0.05, 0.2, C.team, -0.45, 0.1, 0, { team: true });
      if (pose === 'atk2') mb.ball(0.1, '#d9d4c8', 0.8, 0.38, 0);
      break;
    }
    case 'gatling_gun': {
      // ring of brass barrels with crank and hopper on a light carriage
      wheels(mb, [0], 0.25, 0.19);
      mb.box(0.7, 0.05, 0.06, C.dwood, -0.32, 0.13, 0, { rz: 0.17 });
      mb.cyl(0.018, 0.018, 0.46, 6, C.dmetal, 0, 0.19, 0, { rx: Math.PI / 2 });
      mb.boxB(0.12, 0.13, 0.09, C.dmetal, 0, 0.2, 0);
      const spin = pose === 'atk2' ? 0.5 : 0;
      for (let i = 0; i < 6; i++) { const a = spin + i * Math.PI / 3; mb.cyl(0.015, 0.015, 0.52, 6, C.dmetal, 0.3, 0.38 + Math.sin(a) * 0.036, Math.cos(a) * 0.036, { rz: Math.PI / 2, surface: 'metal' }); }
      for (const x of [0.1, 0.33, 0.53]) mb.cyl(0.058, 0.058, 0.02, 12, '#b8893a', x, 0.38, 0, { rz: Math.PI / 2, surface: 'gold' });
      mb.cyl(0.066, 0.066, 0.24, 12, '#b8893a', -0.06, 0.38, 0, { rz: Math.PI / 2, surface: 'gold' });
      mb.box(0.05, 0.17, 0.035, C.dmetal, -0.05, 0.52, 0);
      mb.box(0.014, 0.1, 0.014, C.dmetal, -0.2, 0.38 + (spin ? 0.03 : -0.03), 0.07, { rx: spin }); mb.cyl(0.012, 0.012, 0.06, 6, C.wood, -0.2, 0.34, 0.1, { rx: Math.PI / 2 });
      for (const s of [-1, 1]) mb.box(0.02, 0.26, 0.15, C.team, 0.1, 0.36, 0.145 * s, { team: true, rz: 0.12 });
      for (const s of [-1, 1]) mb.box(0.12, 0.09, 0.09, '#6b5a34', -0.12, 0.2, 0.13 * s);
      if (pose === 'atk2') mb.ball(0.055, '#ffd27a', 0.6, 0.39, 0);
      break;
    }
    case 'howitzer': {
      // rifled steel breech-loader: big wheels, box trail with spade, gun shield, recoil cylinder
      wheels(mb, [0], 0.3, 0.25);
      mb.box(0.95, 0.09, 0.14, '#4d5648', -0.42, 0.18, 0, { rz: 0.2, surface: 'metal' });
      mb.box(0.05, 0.16, 0.24, C.dmetal, -0.88, 0.08, 0, { rz: -0.3 });
      mb.cyl(0.03, 0.03, 0.56, 8, C.dmetal, 0, 0.25, 0, { rx: Math.PI / 2 });
      const kick = pose === 'atk2' ? -0.16 : 0, up = 0.42;
      for (const s of [-1, 1]) mb.box(0.03, 0.34, 0.17, C.team, 0.12, 0.44, 0.15 * s, { team: true, rz: 0.15 });
      mb.push(0, 0.42, 0, 0, 0, up);
      mb.cyl(0.055, 0.085, 0.9, 14, '#3d4247', 0.32 + kick, 0, 0, { rz: -Math.PI / 2, surface: 'metal' });
      mb.cyl(0.07, 0.07, 0.07, 14, '#3d4247', 0.76 + kick, 0, 0, { rz: Math.PI / 2, surface: 'metal' });
      mb.cyl(0.042, 0.042, 0.01, 12, '#141414', 0.798 + kick, 0, 0, { rz: Math.PI / 2, surface: 'cloth' });
      mb.box(0.15, 0.17, 0.17, '#6c747d', -0.16 + kick, 0, 0, { surface: 'metal' });
      mb.cyl(0.032, 0.032, 0.55, 10, '#b8893a', 0.16, -0.1, 0, { rz: Math.PI / 2, surface: 'gold' });
      if (pose === 'atk2') mb.ball(0.12, '#d9d4c8', 0.92, 0, 0);
      mb.pop();
      for (let i = 0; i < 3; i++) mb.cyl(0.028, 0.028, 0.13, 8, '#b8893a', -0.5, 0.235, -0.05 + i * 0.05, { rz: Math.PI / 2, surface: 'gold' });
      break;
    }
    case 'bombard_cannon': {
      wheels(mb, [0], 0.24, 0.17);
      mb.box(0.7, 0.06, 0.16, C.dwood, -0.15, 0.14, 0, { rz: 0.15 });
      const kick = pose === 'atk2' ? -0.08 : 0;
      mb.cyl(0.08, 0.1, 0.8, 8, '#4a4f55', 0.15 + kick, 0.3, 0, { rz: Math.PI / 2 - 0.08 });
      mb.cyl(0.11, 0.11, 0.06, 8, C.gold, 0.53 + kick, 0.33, 0, { rz: Math.PI / 2 });
      mb.box(0.14, 0.06, 0.18, C.team, -0.3, 0.2, 0, { team: true });
      break;
    }
  }
  if (mb.realistic) detailSiege(mb, t, variant);
}

function hullGeo(L: number, W: number, h: number, taper: number, segments = 4): THREE.BufferGeometry {
  const sh = new THREE.Shape();
  const w = (W / 2) * taper;
  sh.moveTo(-L / 2, -w * 0.8);
  sh.quadraticCurveTo(-L / 2 - 0.06, 0, -L / 2, w * 0.8);
  sh.lineTo(L * 0.12, w);
  sh.quadraticCurveTo(L * 0.4, w * 0.85, L / 2, 0);
  sh.quadraticCurveTo(L * 0.4, -w * 0.85, L * 0.12, -w);
  sh.lineTo(-L / 2, -w * 0.8);
  const g = new THREE.ExtrudeGeometry(sh, { depth: h, bevelEnabled: false, curveSegments: segments });
  g.rotateX(-Math.PI / 2);
  return g;
}

/** Armoured steamship: ram bow, riveted belt, two gun turrets, bridge and funnel(s); no sails. */
function ironclad(mb: MB, pose: string) {
  const L = 1.95, W = 0.56, n = mb.realistic ? 16 : 4;
  const [hull, band, deckhouse, funnels] = ({ w: ['#2e3338', '#a8463a', '#d8cba8', 1], n: ['#3b4650', '#c9ccc8', '#8d959b', 2], o: ['#25323a', '#c9a13b', '#e9dfc6', 2], e: ['#33302f', '#a8281e', '#c2572f', 1] } as const)[R];
  const M = { surface: 'metal' } as const;
  mb.add(hullGeo(L * 0.96, W, 0.14, 0.8, n), band, 0, -0.07, 0, M);
  mb.add(hullGeo(L, W, 0.17, 1, n), hull, 0, 0.06, 0, M);
  mb.add(hullGeo(L * 1.01, W, 0.035, 1.03, n), C.team, 0, 0.16, 0, { team: true });
  mb.add(hullGeo(L * 0.97, W, 0.02, 0.95, n), '#8a7050', 0, 0.225, 0, { surface: 'wood' });
  mb.cone(0.05, 0.3, 8, hull, L * 0.53, 0.0, 0, { rz: -Math.PI / 2, ...M });
  // armoured casemate with broadside guns
  mb.boxB(L * 0.44, 0.13, W * 0.74, hull, -0.04, 0.24, 0, M);
  mb.boxB(L * 0.45, 0.02, W * 0.78, '#6c747d', -0.04, 0.37, 0, M);
  for (const s of [-1, 1]) for (let i = 0; i < 3; i++) mb.cyl(0.02, 0.026, 0.17, 8, '#17191b', -0.3 + i * 0.27, 0.31, s * (W * 0.37 + 0.05), { rx: Math.PI / 2, ...M });
  for (const s of [-1, 1]) for (let i = 0; i < 9; i++) mb.ball(0.009, '#9aa2a8', -L * 0.36 + i * L * 0.075, 0.12, s * (W / 2 + 0.004), M);
  // turrets fore and aft
  const kick = pose === 'atk2' ? -0.05 : 0;
  for (const s of [1, -1]) {
    const x = s * 0.6;
    mb.cylB(0.125, 0.135, 0.12, 14, '#565d63', x, 0.24, 0, M);
    mb.cylB(0.09, 0.125, 0.03, 14, '#6c747d', x, 0.36, 0, M);
    for (const z of [-0.04, 0.04]) mb.cyl(0.02, 0.025, 0.28, 8, '#1f2224', x + s * (0.2 + kick), 0.31, z, { rz: Math.PI / 2, ...M });
    if (pose === 'atk2') mb.ball(0.07, '#d9d4c8', x + s * 0.4, 0.32, 0);
  }
  // bridge, funnels, signal mast
  mb.boxB(0.2, 0.13, 0.3, deckhouse, 0.27, 0.38, 0, { surface: 'plaster' });
  mb.box(0.205, 0.04, 0.26, '#26344a', 0.27, 0.46, 0, { surface: 'skin' });
  if (R === 'e') { mb.pyramid(0.34, 0.44, 0.11, '#3f454b', 0.27, 0.51, 0, { surface: 'slate' }); } else mb.boxB(0.24, 0.02, 0.36, C.dmetal, 0.27, 0.51, 0, M);
  for (let i = 0; i < funnels; i++) {
    const x = -0.06 - i * 0.22;
    mb.cylB(0.062, 0.07, 0.42, 14, hull, x, 0.38, 0, M);
    mb.cylB(0.066, 0.067, 0.07, 14, C.team, x, 0.64, 0, { team: true });
    mb.cylB(0.07, 0.066, 0.03, 14, '#17191b', x, 0.78, 0, M);
  }
  mb.cyl(0.012, 0.018, 0.75, 6, C.dwood, -0.46, 0.7, 0);
  mb.box(0.015, 0.015, 0.26, C.dwood, -0.46, 0.92, 0);
  mb.box(0.24, 0.15, 0.008, C.team, -0.59, 0.98, 0, { team: true });
  for (const s of [-1, 1]) mb.box(0.24, 0.05, 0.07, C.white, -0.3, 0.42, s * 0.17);
  if (R === 'n') { mb.box(0.1, 0.05, 0.05, C.gold, L * 0.5, 0.27, 0, { rz: 0.5 }); mb.box(0.07, 0.04, 0.05, C.gold, L * 0.54, 0.33, 0); }
}

/** Paddle steamer: wide double-ended hull with two passenger decks, paddle boxes amidships and twin funnels. */
function steamFerry(mb: MB, pose: string) {
  const L = 2.7, W = 0.86, n = mb.realistic ? 16 : 4;
  const [hull, house, trim] = ({ w: ['#2b3036', '#ece4d2', '#a8463a'], n: ['#33424d', '#d9dedb', '#4f6f7f'], o: ['#25424a', '#f0e2c0', '#c9a13b'], e: ['#33302f', '#e6d9bf', '#a8281e'] } as const)[R];
  const M = { surface: 'metal' } as const, turn = pose === 'walk2' ? 0.26 : 0;
  mb.add(hullGeo(L * 0.97, W, 0.14, 0.85, n), trim, 0, -0.07, 0, M);
  mb.add(hullGeo(L, W, 0.17, 1, n), hull, 0, 0.06, 0, M);
  mb.add(hullGeo(L * 1.01, W, 0.04, 1.03, n), C.team, 0, 0.18, 0, { team: true });
  mb.add(hullGeo(L * 0.98, W, 0.02, 0.98, n), '#9a7a52', 0, 0.24, 0, { surface: 'wood' });
  // two decks of cabins with rows of windows, open promenades with railings
  for (const [y, len, w] of [[0.26, 1.55, 0.6], [0.5, 1.25, 0.5]]) {
    mb.boxB(len, 0.2, w, house, -0.12, y, 0, { surface: 'plaster' });
    mb.boxB(len + 0.22, 0.03, w + 0.2, trim, -0.12, y + 0.2, 0, { surface: 'skin' });
    const k = Math.round(len / 0.17);
    for (const s of [-1, 1]) {
      for (let i = 0; i < k; i++) mb.box(0.085, 0.09, 0.01, i % 4 ? '#26344a' : '#f2c66a', -0.12 - len / 2 + (i + 0.5) * len / k, y + 0.11, s * (w / 2 + 0.003), { surface: 'skin' });
      mb.box(len + 0.2, 0.012, 0.012, C.white, -0.12, y + 0.31, s * (w / 2 + 0.09));
      for (let i = 0; i <= 8; i++) mb.boxB(0.012, 0.09, 0.012, C.white, -0.12 + (i / 8 - 0.5) * (len + 0.2), y + 0.22, s * (w / 2 + 0.09));
    }
  }
  // paddle wheels in their boxes
  for (const s of [-1, 1]) {
    const z = s * (W / 2 + 0.09);
    mb.push(-0.1, 0.2, z, 0, 0, turn);
    mb.cyl(0.27, 0.27, 0.03, 16, '#8f3a30', 0, 0, 0, { rx: Math.PI / 2, ...M });
    for (let i = 0; i < 12; i++) mb.box(0.07, 0.02, 0.16, '#6e4e30', Math.cos(i * Math.PI / 6) * 0.27, Math.sin(i * Math.PI / 6) * 0.27, 0, { rz: i * Math.PI / 6, surface: 'wood' });
    mb.pop();
    mb.add(new THREE.CylinderGeometry(0.34, 0.34, 0.2, 18, 1, false, Math.PI / 2, Math.PI), house, -0.1, 0.24, z, { rx: Math.PI / 2, surface: 'plaster' });
    mb.cyl(0.13, 0.13, 0.012, 14, C.team, -0.1, 0.4, z + s * 0.105, { rx: Math.PI / 2, team: true });
  }
  // wheelhouse, twin funnels side by side, lifeboats, flag
  mb.boxB(0.26, 0.17, 0.34, house, 0.4, 0.74, 0, { surface: 'plaster' });
  mb.box(0.265, 0.07, 0.3, '#26344a', 0.4, 0.85, 0, { surface: 'skin' });
  mb.boxB(0.34, 0.025, 0.42, trim, 0.4, 0.91, 0, { surface: 'skin' });
  for (const s of [-1, 1]) {
    mb.cylB(0.06, 0.068, 0.62, 14, hull, -0.12, 0.72, s * 0.14, M);
    mb.cylB(0.066, 0.066, 0.09, 14, C.team, -0.12, 1.1, s * 0.14, { team: true });
    mb.cylB(0.075, 0.064, 0.04, 14, '#17191b', -0.12, 1.34, s * 0.14, M);
    for (const x of [-0.42, -0.68]) mb.box(0.22, 0.06, 0.08, C.white, x, 0.79, s * 0.2);
  }
  mb.cyl(0.012, 0.016, 0.5, 6, C.dwood, -1.2, 0.5, 0);
  mb.box(0.26, 0.16, 0.008, C.team, -1.34, 0.66, 0, { team: true });
}

function ship(mb: MB, t: string, pose: string) {
  if (t === 'ironclad_ship') return ironclad(mb, pose);
  if (t === 'steam_ferry') { mb.push(0, 0, 0, 0, 0, 0, 1.35); steamFerry(mb, pose); mb.pop(); return; }
  const L = t === 'fishing_ship' ? 1.0 : t === 'transport_ship' ? 1.3 : t === 'frigate' ? 1.75 : t === 'galleon' || t === 'cannon_galleon' ? 1.6 : 1.4;
  const W = t === 'transport_ship' ? 0.62 : t === 'fishing_ship' ? 0.42 : t === 'frigate' ? 0.56 : 0.5;
  const hullC = t === 'galleon' || t === 'cannon_galleon' ? '#5a3a22' : t === 'frigate' ? '#3b2a1e' : C.wood;
  // hull: narrow keel, wider upper hull, deck, rails
  mb.add(hullGeo(L * 0.9, W, 0.14, 0.62, mb.realistic ? 16 : 4), C.dwood, 0, -0.06, 0);
  mb.add(hullGeo(L, W, 0.2, 1, mb.realistic ? 16 : 4), hullC, 0, 0.06, 0);
  mb.add(hullGeo(L * 0.92, W, 0.02, 0.86, mb.realistic ? 16 : 4), C.plank, 0, 0.255, 0);
  mb.add(hullGeo(L * 1.01, W, 0.05, 1.02, mb.realistic ? 16 : 4), C.team, 0, 0.09, 0, { team: true });
  mb.box(0.04, 0.05, W * 0.78, C.dwood, -L * 0.48, 0.3, 0);
  mb.box(L * 0.2, 0.18, W * 0.72, C.plank, -L * 0.34, 0.36, 0);
  mb.box(L * 0.22, 0.03, W * 0.78, C.dwood, -L * 0.34, 0.46, 0);
  mb.box(0.2, 0.025, 0.025, C.dwood, L * 0.55, 0.3, 0, { rz: 0.35 });
  const sail = (x: number, h: number, w: number) => {
    mb.cyl(0.025, 0.03, h, 5, C.dwood, x, 0.25 + h / 2, 0);
    if (R === 'o') {
      // lateen: long slanted yard with a triangular sail
      const pts: [number, number][] = [[-w * 0.9, h * 1.0], [w * 0.75, h * 0.2], [w * 0.55, h * 0.75]];
      for (const side of [1, -1]) {
        const tri = new THREE.Shape();
        const ps = side > 0 ? pts : [...pts].reverse();
        tri.moveTo(ps[0][0], ps[0][1]); tri.lineTo(ps[1][0], ps[1][1]); tri.lineTo(ps[2][0], ps[2][1]); tri.lineTo(ps[0][0], ps[0][1]);
        const g = new THREE.ShapeGeometry(tri);
        mb.add(g, '#e6dccb', x, 0.25, side * 0.008, { surface: 'cloth' });
        g.dispose();
      }
      mb.box(w * 1.75, 0.025, 0.025, C.dwood, x - w * 0.07, 0.25 + h * 0.6, 0, { rz: -Math.atan2(h * 0.8, w * 1.65) });
      mb.box(w * 0.3, h * 0.12, 0.02, C.team, x + w * 0.35, 0.25 + h * 0.55, 0, { team: true });
      return;
    }
    if (R === 'e') {
      // junk: battened lug sail in red-brown matting
      mb.box(0.02, h * 0.72, w * 1.05, '#a9583a', x + 0.04, 0.25 + h * 0.55, 0, { surface: 'cloth' });
      for (let i = 0; i < 6; i++) mb.box(0.035, 0.018, w * 1.1, C.dwood, x + 0.05, 0.25 + h * (0.22 + i * 0.13), 0, { surface: 'wood' });
      mb.box(0.014, h * 0.25, w * 0.3, C.team, x + 0.055, 0.25 + h * 0.6, 0, { team: true });
      return;
    }
    if (mb.realistic) {
      const cloth = new THREE.PlaneGeometry(w, h * 0.6, 8, 6);
      cloth.rotateY(Math.PI / 2);
      const positions = cloth.getAttribute('position');
      for (let i = 0; i < positions.count; i++) positions.setX(i, 0.1 * Math.sin((positions.getZ(i) / w + 0.5) * Math.PI) * Math.cos(positions.getY(i) / h * 2));
      cloth.computeVertexNormals();
      mb.add(cloth, '#d8cfb9', x + 0.03, 0.25 + h * 0.55, 0, { surface: 'cloth' });
      cloth.scale(-1, 1, -1);
      mb.add(cloth, '#d8cfb9', x + 0.035, 0.25 + h * 0.55, 0, { surface: 'cloth' });
      cloth.dispose();
      if (R === 'n') for (const dz of [-0.3, 0, 0.3]) mb.box(0.012, h * 0.58, w * 0.12, C.team, x + 0.135, 0.25 + h * 0.55, dz * w, { team: true });
      else {
        mb.box(0.012, h * 0.35, w * 0.12, C.team, x + 0.135, 0.25 + h * 0.55, 0, { team: true });
        mb.box(0.012, h * 0.05, w * 0.36, C.team, x + 0.136, 0.25 + h * 0.58, 0, { team: true });
      }
    } else mb.box(0.03, h * 0.6, w, C.team, x + 0.03, 0.25 + h * 0.55, 0, { team: true });
    mb.box(0.04, 0.03, w + 0.06, C.dwood, x + 0.03, 0.25 + h * 0.86, 0);
  };
  switch (t) {
    case 'fishing_ship':
      sail(0.05, 0.6, 0.4);
      mb.box(0.2, 0.04, 0.2, '#b8a77a', -0.25, 0.28, 0.08);
      mb.box(0.5, 0.012, 0.012, C.wood, 0.25, 0.42, 0.28, { rx: -0.4 });
      break;
    case 'transport_ship':
      sail(0.0, 0.8, 0.55);
      for (let i = 0; i < 3; i++) mb.box(0.12, 0.1, 0.12, C.plank, -0.3 + i * 0.25, 0.3, 0.12 * (i % 2 ? 1 : -1));
      break;
    case 'trade_cog':
      // one broad sail, deck full of barrels, crates and sacks
      sail(0.08, 0.9, 0.7);
      for (const [x, z] of [[0.32, 0.1], [0.32, -0.1], [-0.12, 0.13]]) mb.cylB(0.06, 0.06, 0.14, 8, C.wood, x, 0.27, z);
      mb.boxB(0.15, 0.13, 0.15, C.plank, -0.13, 0.27, -0.1);
      mb.ball(0.07, '#c9b384', 0.18, 0.31, 0, {}, 0.8);
      break;
    case 'galley': case 'war_galley': case 'fire_galley':
      sail(0.05, 0.85, 0.6);
      for (let i = 0; i < 5; i++) for (const s of [-1, 1]) mb.box(0.03, 0.03, 0.32, C.wood, -0.35 + i * 0.17, 0.16, (W / 2 + 0.12) * s, { rx: 0.4 * s, ry: pose === 'walk1' ? 0.3 : pose === 'walk2' ? -0.3 : 0 });
      if (t === 'war_galley') sail(-0.4, 0.6, 0.45);
      if (t === 'fire_galley') { mb.cyl(0.08, 0.05, 0.12, 6, C.dmetal, L * 0.42, 0.34, 0); mb.ball(0.07, '#ff7a1c', L * 0.42, 0.45, 0); }
      break;
    case 'frigate':
      // three masts, raised stern castle, painted gun strake with two rows of cannons per side
      sail(0.42, 1.0, 0.62);
      sail(0.0, 1.15, 0.7);
      sail(-0.42, 0.85, 0.55);
      mb.box(0.36, 0.24, W * 0.92, '#4a3322', -L * 0.38, 0.44, 0);
      mb.box(0.38, 0.03, W * 0.96, C.gold, -L * 0.38, 0.57, 0);
      for (const s of [-1, 1]) {
        mb.box(L * 0.8, 0.05, 0.012, '#c9a13b', 0, 0.21, (W / 2 + 0.005) * s);
        for (let i = 0; i < 5; i++) for (const y of [0.17, 0.25]) mb.cyl(0.022, 0.026, 0.12, 6, C.black, -0.45 + i * 0.2, y, (W / 2 + 0.04) * s, { rx: Math.PI / 2 });
      }
      mb.box(0.3, 0.02, 0.02, C.dwood, L * 0.6, 0.34, 0, { rz: 0.3 });
      break;
    case 'galleon': case 'cannon_galleon':
      sail(0.3, 1.0, 0.65);
      sail(-0.25, 0.8, 0.55);
      mb.box(0.3, 0.2, W * 0.9, '#6b4428', -L * 0.38, 0.42, 0);
      if (t === 'cannon_galleon') for (let i = 0; i < 3; i++) for (const s of [-1, 1]) mb.cyl(0.03, 0.035, 0.14, 6, C.black, -0.2 + i * 0.25, 0.2, (W / 2 + 0.04) * s, { rx: Math.PI / 2 });
      break;
  }
  if (R === 'n') {
    // dragon-head prow and a row of round shields along the rails
    mb.cyl(0.03, 0.04, 0.3, 6, C.dwood, L * 0.52, 0.42, 0, { rz: -0.5 });
    mb.box(0.12, 0.06, 0.06, C.dwood, L * 0.6, 0.56, 0, { rz: 0.2 });
    mb.box(0.03, 0.05, 0.012, '#c4283a', L * 0.66, 0.55, 0);
    for (let i = 0; i < 5; i++) for (const s of [-1, 1]) mb.cyl(0.07, 0.07, 0.015, 10, i % 2 ? C.team : '#c9b48a', -L * 0.3 + i * L * 0.15, 0.28, (W / 2 + 0.01) * s, { rx: Math.PI / 2, ...(i % 2 ? { team: true } : {}) });
  }
  if (R === 'e') {
    // high square stern with a red lacquer gallery
    mb.box(0.18, 0.2, W * 0.8, '#7a2b25', -L * 0.42, 0.52, 0, { surface: 'wood' });
    mb.box(0.2, 0.03, W * 0.86, C.gold, -L * 0.42, 0.63, 0);
  }
  if (mb.realistic) detailShip(mb, L, W);
}

function buildUnit(mb: MB, t: string, pose: string, variant: string) {
  const naval = ['fishing_ship', 'transport_ship', 'galley', 'war_galley', 'galleon', 'fire_galley', 'cannon_galleon', 'trade_cog', 'frigate', 'ironclad_ship', 'steam_ferry'];
  if (t === 'train') { if (pose === 'dead') mb.push(0, -0.05, 0, 0.5, 0, 0.05); trainPart(mb, variant); if (pose === 'dead') mb.pop(); return; }
  if (naval.includes(t)) {
    if (pose === 'dead') { mb.push(0, -0.25, 0, 0.6, 0, 0.3); ship(mb, t, 'idle'); mb.pop(); return; }
    return ship(mb, t, pose);
  }
  if (pose === 'dead') { mb.push(0, -0.05, 0, 0.35, 0, 0.2); siege(mb, t, 'idle', variant); mb.pop(); return; }
  return siege(mb, t, pose, variant);
}

// ---------------------------------------------------------------- buildings

interface Style { wall: Col; wall2: Col; roof: Col; roof2: Col; trim: Col; base: Col; win: Col }
const STYLES: Style[] = [
  { wall: '#9c7247', wall2: '#6e4c2c', roof: '#c9a04d', roof2: '#a8813b', trim: '#5a3b20', base: '#7d7366', win: '#2a2018' },
  { wall: '#9c7247', wall2: '#6e4c2c', roof: '#c9a04d', roof2: '#a8813b', trim: '#5a3b20', base: '#7d7366', win: '#2a2018' },
  { wall: '#e8dcc0', wall2: '#6e4a2a', roof: '#8e5a34', roof2: '#6e4428', trim: '#5a3b20', base: '#8f877a', win: '#2a2018' },
  { wall: '#d4ccb9', wall2: '#9d968a', roof: '#b0503a', roof2: '#8f3d2c', trim: '#6b625a', base: '#8a8378', win: '#30353f' },
  { wall: '#ece6da', wall2: '#b0a898', roof: '#3f5f8a', roof2: '#2f4a6e', trim: '#d4a83a', base: '#9a9284', win: '#2e3f5a' },
  { wall: '#f2dfb4', wall2: '#d8c39a', roof: '#b5532e', roof2: '#8f3f22', trim: '#c9a13b', base: '#b9ad98', win: '#26344a' },
  { wall: '#a5452f', wall2: '#8c8478', roof: '#46566a', roof2: '#30363e', trim: '#eadfc6', base: '#958d7f', win: '#a8ccd2' },
];

/** Regional style of the civilisation being drawn (see CIV_STYLE): w western, n Nordic, o Oriental, e East Asian. */
let R: Region = 'w';
function regionStyle(tier: number): Style {
  const st = STYLES[tier];
  if (R === 'n') return tier <= 2 ? { ...st, wall: '#6a4e36', wall2: '#4a3626', roof: '#7a8a46', roof2: '#5f6e36', trim: '#8a2f22' }
    : { ...st, wall: '#5b4532', wall2: '#8c8478', roof: '#3c4650', roof2: '#6fae94', trim: '#8a2f22' };
  if (R === 'o') return { ...st, wall: '#e6d0a8', wall2: tier <= 2 ? '#c9a87a' : '#d8c296', roof: '#3a8fb0', roof2: '#2f7896', trim: '#2f8fa0' };
  if (R === 'e') return { ...st, wall: '#efe7d6', wall2: tier <= 2 ? '#7a5a3c' : '#8a8a86', roof: tier <= 1 ? st.roof : '#4a5056', roof2: '#3a3f44', trim: '#9c2e22' };
  return st;
}

/** Tower cap in the regional style: cone, tall Nordic spire, onion dome or stacked pagoda eaves. Bottom at y. */
function cap(mb: MB, r: number, h: number, st: Style, x: number, y: number, z: number, seg = 8) {
  if (R === 'o') {
    mb.cylB(r * 0.75, r * 0.8, r * 0.25, 10, st.wall, x, y, z);
    mb.ball(r * 0.62, st.roof, x, y + r * 0.75, z, { surface: 'skin' }, 1.15);
    mb.coneB(r * 0.25, r * 0.45, 8, st.roof, x, y + r * 1.35, z, { surface: 'skin' });
    mb.ball(0.035, C.gold, x, y + r * 1.85, z);
    return;
  }
  if (R === 'e') {
    for (let i = 0; i < 3; i++) {
      const k = 1 - i * 0.25, yy = y + i * h * 0.32;
      mb.pyramid(r * 1.9 * k, r * 1.9 * k, h * 0.2, st.roof, x, yy, z);
      if (i < 2) mb.cylB(r * 0.6 * k, r * 0.6 * k, h * 0.12, 8, st.trim, x, yy + h * 0.2, z, { surface: 'wood' });
    }
    mb.cylB(0.012, 0.02, h * 0.35, 5, C.gold, x, y + h * 0.84, z);
    return;
  }
  if (R === 'n') { mb.coneB(r, h * 1.6, seg, st.roof2, x, y, z, { surface: 'skin' }); mb.ball(0.035, C.gold, x, y + h * 1.6, z); return; }
  mb.coneB(r, h, seg, st.roof, x, y, z);
}

/** Gable roof in the regional style: steep Nordic gable, flat Oriental terrace, low East Asian hip with wide eaves. */
function groof(mb: MB, w: number, d: number, h: number, st: Style, x: number, y: number, z: number) {
  if (R === 'o') {
    mb.boxB(w - 0.1, 0.06, d - 0.1, st.wall, x, y, z);
    crenels(mb, w - 0.1, d - 0.1, y + 0.06, st.wall, 0.07);
    if (w * d > 1.2) { mb.cylB(Math.min(w, d) * 0.22, Math.min(w, d) * 0.22, 0.08, 12, st.wall, x, y + 0.06, z); mb.ball(Math.min(w, d) * 0.22, st.roof, x, y + 0.14, z, { surface: 'skin' }, 1.1); }
    return;
  }
  if (R === 'e') {
    mb.box(w - 0.12, 0.05, d - 0.12, st.trim, x, y + 0.02, z, { surface: 'wood' });
    mb.boxB(w + 0.2, 0.04, d + 0.2, st.roof, x, y + 0.04, z);
    mb.pyramid(w * 0.95, d * 0.95, h * 0.8, st.roof, x, y + 0.08, z);
    const ridge = Math.abs(w - d) * 0.45;
    if (w > d && ridge > 0.05) mb.gable(ridge * 2, d * 0.6, h * 0.8, st.roof, x, y + 0.08, z);
    return;
  }
  mb.gable(w, d, R === 'n' ? h * 1.45 : h, st.roof, x, y, z);
}

function plinth(mb: MB, w: number, d: number, st: Style, h = 0.12) {
  // deep footing so buildings on slopes show a stone foundation downhill instead of floating
  mb.box(w, h + 1.7, d, st.base, 0, h / 2 - 0.85, 0);
}

function windows(mb: MB, w: number, d: number, y: number, st: Style, n = 2, side = true) {
  for (let i = 0; i < n; i++) {
    const z = (i - (n - 1) / 2) * (d / (n + 0.5));
    mb.box(0.03, 0.14, 0.1, st.win, w / 2 + 0.005, y, z);
    if (mb.realistic) {
      // Lintels, projecting sills, mullions and open wooden shutters.
      for (const dy of [-0.085, 0.085]) mb.box(0.065, 0.024, 0.15, st.trim, w / 2 + 0.015, y + dy, z, { surface: 'wood' });
      mb.box(0.042, 0.145, 0.009, st.trim, w / 2 + 0.023, y, z, { surface: 'wood' });
      for (const s of [-1, 1]) mb.box(0.028, 0.14, 0.062, st.wall2, w / 2 + 0.036, y, z + s * 0.11, { ry: s * 0.22, surface: 'wood' });
    }
    if (side) {
      const x = (i - (n - 1) / 2) * (w / (n + 0.5));
      mb.box(0.1, 0.14, 0.03, st.win, x, y, d / 2 + 0.005);
      if (mb.realistic) {
        for (const dy of [-0.085, 0.085]) mb.box(0.15, 0.024, 0.065, st.trim, x, y + dy, d / 2 + 0.015, { surface: 'wood' });
        mb.box(0.009, 0.145, 0.042, st.trim, x, y, d / 2 + 0.023, { surface: 'wood' });
      }
    }
  }
}

function timber(mb: MB, w: number, h: number, d: number, y0: number, st: Style) {
  for (const s of [-1, 1]) {
    mb.box(w + 0.02, 0.04, 0.03, st.wall2, 0, y0 + h - 0.02, (d / 2) * s);
    mb.box(0.03, 0.04, d + 0.02, st.wall2, (w / 2) * s, y0 + h - 0.02, 0);
    mb.box(0.04, h, 0.04, st.wall2, (w / 2) * s, y0 + h / 2, (d / 2));
    mb.box(0.04, h, 0.04, st.wall2, (w / 2) * s, y0 + h / 2, -(d / 2));
  }
  mb.box(0.03, h * 0.9, 0.03, st.wall2, w / 2 + 0.01, y0 + h / 2, 0, { rx: 0.7 });
  mb.box(0.03, h * 0.9, 0.03, st.wall2, 0, y0 + h / 2, d / 2 + 0.01, { rz: 0.7 });
}

function house(mb: MB, w: number, d: number, h: number, st: Style, tier: number, roofH = 0.6, x = 0, z = 0, y = 0) {
  mb.push(x, y, z);
  mb.boxB(w, h, d, st.wall, 0, 0, 0);
  if (tier === 2) timber(mb, w, h, d, 0, st);
  if (tier >= 3) mb.boxB(w + 0.04, h * 0.35, d + 0.04, st.wall2, 0, 0, 0);
  if (tier === 1) for (let i = 0; i < 4; i++) mb.box(w + 0.01, 0.02, d + 0.01, st.wall2, 0, h * (0.2 + i * 0.22), 0);
  groof(mb, w + 0.18, d + 0.18, roofH, st, 0, h, 0);
  if (R === 'w' || R === 'n') mb.box(w + 0.2, 0.04, 0.06, st.roof2, 0, h + roofH * (R === 'n' ? 1.45 : 1) - 0.01, 0);
  mb.box(0.03, 0.26, 0.16, st.win, w / 2 + 0.005, 0.13, 0);
  if (mb.realistic) {
    for (const side of [-1, 1]) mb.boxB(0.05, 0.28, 0.023, st.trim, w / 2 + 0.027, 0, side * 0.09, { surface: 'wood' });
    mb.box(0.05, 0.025, 0.22, st.trim, w / 2 + 0.027, 0.28, 0, { surface: 'wood' });
    mb.box(0.2, 0.04, 0.26, st.base, w / 2 + 0.08, 0.02, 0, { surface: 'stone' });
    mb.box(0.023, 0.024, 0.02, '#98927d', w / 2 + 0.03, 0.13, 0.04, { surface: 'metal' });
    if (tier <= 2) {
      mb.boxB(0.2, 0.42, 0.22, st.base, -w * 0.25, h + roofH * 0.4, -d * 0.15, { surface: 'stone' });
      mb.box(0.26, 0.04, 0.27, st.base, -w * 0.25, h + roofH * 0.4 + 0.42, -d * 0.15, { surface: 'stone' });
    }
  }
  windows(mb, w, d, h * 0.65, st, 1, true);
  mb.pop();
}

function banner(mb: MB, x: number, y: number, z: number, h = 0.7, w = 0.3) {
  mb.cylB(0.018, 0.022, h, 5, C.dwood, x, y, z);
  mb.box(w, w * 0.65, 0.02, C.team, x + w / 2, y + h - w * 0.35, z, { team: true });
  mb.ball(0.03, C.gold, x, y + h + 0.02, z);
}

function crenels(mb: MB, w: number, d: number, y: number, col: Col, size = 0.12) {
  const n = Math.max(2, Math.round(w / (size * 2.2)));
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n - 0.5;
    mb.boxB(size, size, size, col, t * w, y, d / 2 - size / 2);
    mb.boxB(size, size, size, col, t * w, y, -d / 2 + size / 2);
  }
  const m = Math.max(2, Math.round(d / (size * 2.2)));
  for (let i = 0; i < m; i++) {
    const t = (i + 0.5) / m - 0.5;
    mb.boxB(size, size, size, col, w / 2 - size / 2, y, t * d);
    mb.boxB(size, size, size, col, -w / 2 + size / 2, y, t * d);
  }
}

function tower(mb: MB, r: number, h: number, st: Style, tier: number, x = 0, z = 0, roof = true) {
  const seg = 8;
  mb.cylB(r, r * 1.08, h, seg, tier >= 3 ? st.wall2 : st.wall, x, 0, z);
  if (roof) {
    cap(mb, r * 1.35, r * 2.2, st, x, h, z, seg);
    if (R === 'w') mb.ball(0.04, C.gold, x, h + r * 2.2, z);
  } else {
    mb.cylB(r * 1.12, r * 1.12, 0.1, seg, st.wall2, x, h, z);
    for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; mb.boxB(0.1, 0.12, 0.1, st.wall2, x + Math.cos(a) * r, h + 0.1, z + Math.sin(a) * r); }
  }
  mb.box(0.03, 0.16, 0.08, st.win, x + r + 0.01, h * 0.7, z);
}

function buildBuilding(mb: MB, t: string, tier: number, variant = 0, reg: Region = 'w') {
  if (t === 'rail_track') { track(mb, -0.5, 1); return; }
  if ((mb.realistic || tier >= 6 || t === 'factory' || t === 'train_station') && hdBuilding(mb, t, tier, variant, reg)) return;
  R = reg;
  try { buildBuildingIn(mb, t, tier); } finally { R = 'w'; }
}

function buildBuildingIn(mb: MB, t: string, tier: number) {
  const st = regionStyle(tier);
  const stone = tier >= 3;
  if (mb.realistic) {
    mb.surfaces.set(st.wall, tier === 1 ? 'wood' : tier >= 5 ? 'stone' : 'plaster');
    mb.surfaces.set(st.wall2, tier <= 2 ? 'wood' : 'stone');
    mb.surfaces.set(st.roof, tier === 1 ? 'thatch' : tier === 4 ? 'slate' : 'tile');
    mb.surfaces.set(st.roof2, tier === 1 ? 'thatch' : tier === 4 ? 'slate' : 'tile');
    mb.surfaces.set(st.base, 'stone');
    mb.surfaces.set(st.trim, tier <= 2 ? 'wood' : 'stone');
    mb.surfaces.set(st.win, 'cloth');
    if (R === 'o') { mb.surfaces.set(st.roof, 'skin'); mb.surfaces.set(st.roof2, 'skin'); mb.surfaces.set(st.wall, 'plaster'); }
    if (R === 'e') mb.surfaces.set(st.wall, 'skin');
    if (R === 'n' && tier >= 3) mb.surfaces.set(st.roof2, 'skin');
    if (R === 'n' && tier <= 2) mb.surfaces.set(st.roof, 'thatch');
  }
  switch (t) {
    case 'town_center': {
      plinth(mb, 3.9, 3.9, st, 0.14);
      mb.boxB(3.5, 0.05, 3.5, '#9c8f7a', 0, 0.14, 0);
      // main hall
      mb.push(0, 0.14, 0);
      mb.boxB(2.5, 1.1, 2.5, st.wall, 0, 0, 0);
      if (tier === 2) timber(mb, 2.5, 1.1, 2.5, 0, st);
      if (stone) { mb.boxB(2.56, 0.4, 2.56, st.wall2, 0, 0, 0); crenels(mb, 2.5, 2.5, 1.1, st.wall2, 0.14); }
      if (R === 'w') mb.pyramid(stone ? 2.2 : 2.9, stone ? 2.2 : 2.9, 0.9, st.roof, 0, 1.1, 0); else groof(mb, 2.6, 2.6, 0.9, st, 0, 1.1, 0);
      // central tower
      mb.boxB(1.0, 2.1, 1.0, stone ? st.wall2 : st.wall, 0, 1.0, 0);
      if (tier === 2) timber(mb, 1.0, 1.0, 1.0, 2.1, st);
      mb.box(0.04, 0.3, 0.3, st.win, 0.51, 2.7, 0);
      mb.box(0.3, 0.3, 0.04, st.win, 0, 2.7, 0.51);
      mb.cylB(0.1, 0.12, 0.18, 6, C.gold, 0, 2.6, 0);
      if (R === 'w') mb.pyramid(1.4, 1.4, 0.8, st.roof2, 0, 3.1, 0); else cap(mb, 0.7, 0.8, st, 0, 3.1, 0);
      banner(mb, 0, 3.85, 0, 0.6, 0.35);
      // door & windows
      mb.boxB(0.04, 0.55, 0.45, st.trim, 1.26, 0, 0);
      mb.boxB(0.04, 0.5, 0.38, '#2a1d12', 1.27, 0, 0);
      windows(mb, 2.5, 2.5, 0.75, st, 3, true);
      mb.pop();
      // corner annexes
      for (const [x, z] of [[1.45, 1.45], [-1.45, 1.45], [1.45, -1.45], [-1.45, -1.45]]) {
        if (stone) tower(mb, 0.36, 1.5, st, tier, x, z, tier >= 4);
        else { mb.boxB(0.7, 0.7, 0.7, st.wall, x, 0.14, z); groof(mb, 0.9, 0.9, 0.5, st, x, 0.84, z); }
      }
      banner(mb, 1.9, 0.14, 1.2, 0.9, 0.3);
      banner(mb, 1.9, 0.14, -1.2, 0.9, 0.3);
      // firewood & barrels
      mb.cylB(0.13, 0.13, 0.25, 7, C.dwood, -1.75, 0.14, 0.4);
      mb.cylB(0.13, 0.13, 0.25, 7, C.dwood, -1.75, 0.14, 0.12);
      break;
    }
    case 'house': {
      plinth(mb, 1.85, 1.85, st, 0.08);
      house(mb, 1.3, 1.1, 0.7, st, tier, 0.62, 0, -0.1, 0.08);
      mb.boxB(0.14, 0.45, 0.14, stone ? st.wall2 : C.dstone, -0.4, 0.75, 0.3);
      // team shutters
      mb.box(0.03, 0.18, 0.05, C.team, 0.66, 0.6, 0.2, { team: true });
      mb.box(0.03, 0.18, 0.05, C.team, 0.66, 0.6, -0.2, { team: true });
      // garden
      mb.boxB(1.2, 0.05, 0.35, C.soil, 0, 0.08, 0.7);
      for (let i = 0; i < 4; i++) mb.ball(0.07, C.leaf3, -0.45 + i * 0.3, 0.17, 0.7);
      break;
    }
    case 'mill': {
      plinth(mb, 1.85, 1.85, st, 0.08);
      mb.cylB(0.55, 0.65, 1.3, 8, stone ? st.wall2 : st.wall, -0.1, 0.08, 0);
      mb.coneB(0.75, 0.6, 8, st.roof, -0.1, 1.38, 0);
      mb.box(0.12, 0.12, 0.12, C.dwood, 0.55, 1.15, 0);
      for (let i = 0; i < 4; i++) {
        mb.push(0.62, 1.15, 0, i * Math.PI / 2 + 0.3, 0, 0);
        mb.box(0.03, 0.85, 0.05, C.dwood, 0, 0.45, 0);
        mb.box(0.02, 0.6, 0.2, C.team, 0.01, 0.5, 0.11, { team: true });
        mb.pop();
      }
      mb.boxB(0.04, 0.4, 0.25, '#2a1d12', 0.52, 0.08, 0.3);
      for (let i = 0; i < 3; i++) mb.cylB(0.1, 0.1, 0.2, 7, C.linen, -0.6 + i * 0.22, 0.08, 0.7);
      break;
    }
    case 'lumber_camp': {
      plinth(mb, 1.85, 1.85, st, 0.05);
      for (const [x, z] of [[0.6, 0.6], [-0.6, 0.6], [0.6, -0.6], [-0.6, -0.6]]) mb.boxB(0.08, 0.8, 0.08, C.dwood, x, 0.05, z);
      mb.box(1.45, 0.06, 1.45, stone ? st.roof : C.plank, 0, 0.9, 0, { rx: 0.18 });
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3 - i; j++) mb.cyl(0.09, 0.09, 1.1, 7, C.trunk, -0.1, 0.15 + i * 0.16, -0.25 + j * 0.18 + i * 0.09, { rz: Math.PI / 2 });
      mb.cylB(0.18, 0.2, 0.22, 8, C.trunk, 0.6, 0.05, 0.75);
      mb.box(0.3, 0.025, 0.025, C.wood, 0.62, 0.38, 0.75, { rz: 1.0 });
      banner(mb, -0.75, 0.05, 0.75, 0.9, 0.25);
      break;
    }
    case 'mining_camp': {
      plinth(mb, 1.85, 1.85, st, 0.05);
      for (const [x, z] of [[0.6, 0.6], [-0.6, 0.6], [0.6, -0.6], [-0.6, -0.6]]) mb.boxB(0.08, 0.8, 0.08, C.dwood, x, 0.05, z);
      mb.gable(1.5, 1.5, 0.35, stone ? st.roof : C.plank, 0, 0.85, 0);
      mb.boxB(0.5, 0.25, 0.35, C.wood, -0.2, 0.15, 0.1);
      wheelsAt(mb, -0.2, 0.1, 0.1);
      for (let i = 0; i < 5; i++) mb.ball(0.08, i % 2 ? C.gold : C.dstone, -0.35 + i * 0.07, 0.43, 0.1 + (i % 2) * 0.08);
      mb.ball(0.25, C.dstone, 0.4, 0.15, -0.3, {}, 0.6);
      mb.ball(0.15, C.gold, 0.45, 0.25, -0.25, {}, 0.6);
      banner(mb, -0.75, 0.05, 0.75, 0.9, 0.25);
      break;
    }
    case 'farm': {
      // earth bank below the tilted field, so a bumpy hillside never shows a gap underneath
      mb.box(2.92, 0.6, 2.92, C.soil, 0, -0.3, 0);
      mb.boxB(2.92, 0.06, 2.92, C.soil, 0, 0, 0);
      for (let i = 0; i < 7; i++) mb.boxB(2.7, 0.04, 0.16, C.soil2, 0, 0.06, -1.2 + i * 0.4);
      for (const [x, z] of [[1.42, 1.42], [-1.42, 1.42], [1.42, -1.42], [-1.42, -1.42]]) mb.boxB(0.06, 0.25, 0.06, C.dwood, x, 0, z);
      mb.box(2.85, 0.03, 0.03, C.wood, 0, 0.18, 1.42);
      mb.box(2.85, 0.03, 0.03, C.wood, 0, 0.18, -1.42);
      mb.box(0.03, 0.03, 2.85, C.wood, -1.42, 0.18, 0);
      break;
    }
    case 'dock': {
      for (const [x, z] of [[1.3, 1.3], [-1.3, 1.3], [1.3, -1.3], [-1.3, -1.3], [0, 1.3], [0, -1.3], [1.3, 0], [-1.3, 0]]) mb.cylB(0.07, 0.07, 1.2, 6, C.dwood, x, -0.9, z);
      mb.boxB(2.9, 0.1, 2.9, C.plank, 0, 0.15, 0);
      for (let i = 0; i < 9; i++) mb.box(0.02, 0.105, 2.9, C.wood, -1.3 + i * 0.32, 0.2, 0);
      house(mb, 1.1, 0.9, 0.6, st, tier, 0.45, -0.65, -0.65, 0.25);
      // crane
      mb.boxB(0.1, 1.3, 0.1, C.dwood, 0.9, 0.25, -0.9);
      mb.box(0.9, 0.07, 0.07, C.dwood, 0.6, 1.5, -0.9, { rz: -0.2 });
      mb.box(0.012, 0.6, 0.012, C.rope, 0.2, 1.2, -0.9);
      mb.box(0.18, 0.15, 0.18, C.plank, 0.2, 0.86, -0.9);
      for (let i = 0; i < 3; i++) mb.cylB(0.1, 0.1, 0.22, 7, C.dwood, 0.6 + i * 0.25, 0.25, 0.9);
      banner(mb, 1.25, 0.25, 1.25, 1.1, 0.4);
      break;
    }
    case 'barracks': {
      plinth(mb, 2.85, 2.85, st, 0.1);
      house(mb, 2.3, 1.4, 0.95, st, tier, 0.75, -0.1, -0.5, 0.1);
      if (stone) crenels(mb, 1.0, 1.0, 1.5, st.wall2, 0.1);
      // yard
      mb.boxB(1.0, 0.03, 0.8, '#a08a64', 0.3, 0.1, 0.85);
      mb.boxB(0.05, 0.5, 0.05, C.dwood, 0.75, 0.1, 0.9);
      mb.box(0.25, 0.04, 0.04, C.dwood, 0.75, 0.48, 0.9);
      mb.ball(0.08, C.straw, 0.75, 0.62, 0.9);
      for (let i = 0; i < 4; i++) mb.box(0.02, 0.6, 0.02, C.wood, -0.9 + i * 0.12, 0.42, 0.35, { rz: 0.15 });
      mb.cone(0.03, 0.08, 4, C.metal, -0.86, 0.76, 0.35);
      banner(mb, 1.2, 0.1, -1.2, 1.3, 0.4);
      banner(mb, -1.25, 0.1, 1.2, 1.0, 0.32);
      break;
    }
    case 'archery_range': {
      plinth(mb, 2.85, 2.85, st, 0.1);
      house(mb, 1.5, 2.2, 0.9, st, tier, 0.6, -0.6, -0.2, 0.1);
      for (let i = 0; i < 2; i++) {
        mb.boxB(0.04, 0.4, 0.04, C.dwood, 0.9, 0.1, -0.6 + i * 0.9);
        mb.cyl(0.24, 0.24, 0.12, 10, C.straw, 0.95, 0.55, -0.6 + i * 0.9, { rz: Math.PI / 2 });
        mb.cyl(0.16, 0.16, 0.13, 10, C.white, 0.95, 0.55, -0.6 + i * 0.9, { rz: Math.PI / 2 });
        mb.cyl(0.07, 0.07, 0.14, 8, C.red, 0.95, 0.55, -0.6 + i * 0.9, { rz: Math.PI / 2 });
      }
      banner(mb, 1.2, 0.1, 1.15, 1.2, 0.35);
      break;
    }
    case 'stable': {
      plinth(mb, 2.85, 2.85, st, 0.1);
      mb.push(-0.3, 0.1, -0.3);
      mb.boxB(2.0, 0.85, 1.6, st.wall, 0, 0, 0);
      if (tier === 2) timber(mb, 2.0, 0.85, 1.6, 0, st);
      mb.gable(2.2, 1.85, 0.8, st.roof, 0, 0.85, 0);
      mb.boxB(0.04, 0.6, 0.6, st.trim, 1.01, 0, 0);
      mb.box(0.05, 0.6, 0.04, st.wall2, 1.03, 0.3, 0, { rx: 0.75 });
      mb.box(0.05, 0.6, 0.04, st.wall2, 1.03, 0.3, 0, { rx: -0.75 });
      mb.pop();
      for (let i = 0; i < 5; i++) mb.boxB(0.05, 0.35, 0.05, C.dwood, 1.2, 0.1, -1.2 + i * 0.6);
      mb.box(0.03, 0.04, 2.5, C.wood, 1.2, 0.35, 0);
      mb.box(0.03, 0.04, 2.5, C.wood, 1.2, 0.22, 0);
      mb.boxB(0.35, 0.25, 0.25, C.straw, 0.6, 0.1, 1.0);
      mb.boxB(0.35, 0.25, 0.25, C.straw, 0.3, 0.1, 1.15);
      banner(mb, -1.2, 0.1, 1.2, 1.2, 0.35);
      break;
    }
    case 'blacksmith': {
      plinth(mb, 2.85, 2.85, st, 0.1);
      house(mb, 1.9, 1.5, 0.9, st, tier, 0.65, -0.3, -0.3, 0.1);
      mb.boxB(0.35, 1.9, 0.35, stone ? st.wall2 : C.dstone, -0.9, 0.1, 0.35);
      mb.boxB(0.6, 0.35, 0.5, C.dstone, 0.75, 0.1, 0.75);
      mb.box(0.3, 0.06, 0.3, C.glow, 0.75, 0.47, 0.75);
      mb.boxB(0.25, 0.22, 0.12, C.dmetal, 0.2, 0.1, 0.9);
      mb.box(0.32, 0.05, 0.14, C.dmetal, 0.2, 0.34, 0.9);
      banner(mb, 1.2, 0.1, -1.2, 1.1, 0.35);
      break;
    }
    case 'bank': {
      // Renaissance counting house: stucco hall, columned portico on the door side, gilded dome and coin chests
      const t5 = STYLES[Math.max(5, tier)];
      plinth(mb, 2.85, 2.85, t5, 0.08);
      for (let i = 0; i < 3; i++) mb.boxB(0.18, 0.05, 2.0 - i * 0.1, t5.base, 1.32 - i * 0.12, 0.08 + i * 0.05, 0);
      mb.boxB(1.8, 1.25, 2.3, t5.wall, -0.35, 0.08, 0);
      mb.boxB(1.86, 0.12, 2.36, t5.wall2, -0.35, 0.08, 0);
      mb.boxB(1.9, 0.08, 2.4, t5.trim, -0.35, 1.33, 0);
      for (let i = 0; i < 4; i++) mb.cylB(0.07, 0.08, 1.12, 8, t5.wall, 0.95, 0.23, -0.75 + i * 0.5);
      mb.boxB(0.5, 0.12, 2.0, t5.wall2, 0.85, 1.33, 0);
      mb.gable(0.55, 2.05, 0.38, t5.roof, 0.85, 1.45, 0);
      mb.gable(1.9, 2.4, 0.5, t5.roof, -0.35, 1.41, 0);
      mb.cylB(0.42, 0.45, 0.28, 12, t5.wall2, -0.35, 1.7, 0);
      mb.ball(0.42, '#d4a83a', -0.35, 1.98, 0, { surface: 'gold' }, 0.85, 1);
      mb.ball(0.07, C.gold, -0.35, 2.36, 0);
      mb.box(0.03, 0.55, 0.32, C.dwood, 0.55, 0.36, 0);
      windows(mb, 1.8, 2.3, 0.75, t5, 2, true);
      for (let i = 0; i < 2; i++) {
        mb.boxB(0.34, 0.22, 0.24, C.dwood, 0.95, 0.08, 1.15 - i * 2.3);
        mb.ball(0.07, C.gold, 0.9, 0.34, 1.15 - i * 2.3);
        mb.ball(0.06, C.gold, 1.02, 0.33, 1.1 - i * 2.3);
      }
      banner(mb, -1.25, 1.33, 1.1, 0.8, 0.26);
      break;
    }
    case 'market': {
      plinth(mb, 2.85, 2.85, st, 0.06);
      house(mb, 1.3, 1.1, 0.8, st, tier, 0.55, -0.7, -0.7, 0.06);
      const awn = [C.team, '#d8a73a', '#5a8f4a', C.team];
      for (let i = 0; i < 3; i++) {
        const x = 0.75, z = -0.9 + i * 0.85;
        for (const [dx, dz] of [[0.3, 0.3], [-0.3, 0.3], [0.3, -0.3], [-0.3, -0.3]]) mb.boxB(0.04, 0.6, 0.04, C.dwood, x + dx, 0.06, z + dz);
        mb.box(0.75, 0.04, 0.75, awn[i], x, 0.7, z, { team: i !== 1 && i !== 2, rz: 0.15 });
        mb.boxB(0.55, 0.25, 0.3, C.plank, x, 0.06, z);
        mb.ball(0.06, i === 0 ? C.red : i === 1 ? C.gold : C.green, x - 0.1, 0.36, z);
        mb.ball(0.06, '#e07a2a', x + 0.1, 0.36, z);
      }
      for (let i = 0; i < 3; i++) mb.cylB(0.11, 0.11, 0.25, 7, C.dwood, -0.9 + i * 0.25, 0.06, 0.9);
      mb.boxB(0.3, 0.3, 0.3, C.plank, -0.2, 0.06, 1.0);
      break;
    }
    case 'monastery': {
      plinth(mb, 2.85, 2.85, st, 0.1);
      mb.push(-0.2, 0.1, 0);
      mb.boxB(2.0, 1.05, 1.1, st.wall, 0, 0, 0);
      mb.gable(2.1, 1.3, 0.75, st.roof, 0, 1.05, 0);
      for (let i = 0; i < 3; i++) { mb.box(0.12, 0.35, 0.03, '#3b6fb0', -0.6 + i * 0.6, 0.6, 0.56); mb.box(0.12, 0.35, 0.03, '#3b6fb0', -0.6 + i * 0.6, 0.6, -0.56); }
      mb.boxB(0.04, 0.6, 0.35, st.trim, 1.01, 0, 0);
      mb.pop();
      mb.boxB(0.7, 2.0, 0.7, st.wall2, -1.0, 0.1, 0.9);
      mb.box(0.04, 0.3, 0.2, C.black, -0.64, 1.75, 0.9);
      mb.coneB(0.55, 0.9, 4, st.roof2, -1.0, 2.1, 0.9, { ry: Math.PI / 4 });
      mb.boxB(0.04, 0.3, 0.04, C.gold, -1.0, 3.0, 0.9);
      mb.box(0.04, 0.04, 0.18, C.gold, -1.0, 3.2, 0.9);
      mb.boxB(0.5, 0.03, 0.5, '#7a9a4a', 0.8, 0.1, 1.0);
      banner(mb, 1.25, 0.1, -1.1, 1.0, 0.3);
      break;
    }
    case 'university': {
      plinth(mb, 2.85, 2.85, st, 0.12);
      mb.boxB(2.3, 1.0, 2.0, st.wall, 0, 0.12, 0);
      for (let i = 0; i < 5; i++) mb.cylB(0.07, 0.07, 1.0, 6, C.white, 1.25, 0.12, -0.8 + i * 0.4);
      mb.boxB(0.5, 0.1, 2.2, st.wall2, 1.2, 1.12, 0);
      mb.boxB(2.4, 0.12, 2.1, st.wall2, 0, 1.12, 0);
      mb.ball(0.7, st.roof, 0, 1.24, 0, {}, 0.8, 1);
      mb.ball(0.05, C.gold, 0, 1.85, 0);
      banner(mb, -1.2, 0.12, 1.2, 1.4, 0.35);
      break;
    }
    case 'siege_workshop': {
      plinth(mb, 2.85, 2.85, st, 0.1);
      for (const [x, z] of [[1.2, 1.2], [-1.2, 1.2], [1.2, -1.2], [-1.2, -1.2], [0, 1.2], [0, -1.2]]) mb.boxB(0.12, 1.1, 0.12, C.dwood, x, 0.1, z);
      groof(mb, 2.7, 2.7, 0.7, st, 0, 1.2, 0);
      mb.boxB(2.5, 0.6, 0.05, st.wall, 0, 0.1, -1.2);
      wheelsAt(mb, 0.3, 0.3, 0.25);
      mb.box(1.0, 0.06, 0.06, C.wood, 0.0, 0.7, 0.3, { rz: 0.4 });
      mb.boxB(0.6, 0.15, 0.4, C.wood, 0.3, 0.3, 0.3);
      banner(mb, 1.3, 0.1, 1.3, 1.3, 0.35);
      break;
    }
    case 'castle': {
      const S = 3.8;
      plinth(mb, S, S, st, 0.15);
      mb.boxB(3.0, 1.4, 3.0, st.wall2, 0, 0.15, 0);
      crenels(mb, 3.0, 3.0, 1.55, st.wall2, 0.16);
      for (const [x, z] of [[1.5, 1.5], [-1.5, 1.5], [1.5, -1.5], [-1.5, -1.5]]) {
        mb.cylB(0.5, 0.55, 2.0, 8, st.wall2, x, 0.15, z);
        mb.cylB(0.56, 0.56, 0.12, 8, st.base, x, 2.15, z);
        cap(mb, 0.62, 0.9, st, x, 2.27, z);
        mb.box(0.25, 0.18, 0.02, C.team, x + 0.3, 2.5, z, { team: true, ry: Math.PI / 2 });
      }
      mb.boxB(1.5, 2.6, 1.5, st.wall, 0, 0.15, 0);
      crenels(mb, 1.5, 1.5, 2.75, st.wall, 0.14);
      if (R === 'e') {
        // tenshu: stacked keep storeys under wide eaves
        for (let i = 0; i < 3; i++) { const k = 1 - i * 0.22; mb.pyramid(2.0 * k, 2.0 * k, 0.35, st.roof, 0, 2.75 + i * 0.55, 0); mb.boxB(1.1 * k, 0.3, 1.1 * k, st.wall, 0, 2.95 + i * 0.55, 0); }
        mb.pyramid(1.0, 1.0, 0.45, st.roof, 0, 4.4, 0);
        banner(mb, 0, 4.8, 0, 0.6, 0.4);
      } else if (R === 'o') {
        mb.cylB(0.55, 0.55, 0.25, 12, st.wall, 0, 2.75, 0);
        mb.ball(0.6, st.roof, 0, 3.0, 0, { surface: 'skin' }, 1.15);
        mb.coneB(0.2, 0.4, 8, st.roof, 0, 3.6, 0, { surface: 'skin' });
        banner(mb, 0, 4.0, 0, 0.6, 0.4);
      } else {
        mb.pyramid(1.3, 1.3, R === 'n' ? 1.6 : 0.9, R === 'n' ? st.roof2 : st.roof2, 0, 2.75, 0, R === 'n' ? { surface: 'skin' } : {});
        banner(mb, 0, R === 'n' ? 4.3 : 3.6, 0, 0.8, 0.5);
      }
      mb.boxB(0.06, 0.8, 0.7, '#3a2a1c', 1.51, 0.15, 0);
      mb.box(0.08, 0.8, 0.9, st.base, 1.52, 1.0, 0);
      mb.box(0.05, 0.9, 0.5, C.team, 1.53, 1.0, 0.9, { team: true });
      mb.box(0.05, 0.9, 0.5, C.team, 1.53, 1.0, -0.9, { team: true });
      break;
    }
    case 'wonder': {
      plinth(mb, 4.9, 4.9, st, 0.2);
      mb.boxB(4.4, 0.5, 4.4, '#d8cfb8', 0, 0.2, 0);
      mb.boxB(3.6, 1.2, 3.6, '#ece4d0', 0, 0.7, 0);
      for (let i = 0; i < 6; i++) { mb.cylB(0.09, 0.09, 1.2, 6, C.white, 1.85, 0.7, -1.5 + i * 0.6); mb.cylB(0.09, 0.09, 1.2, 6, C.white, -1.5 + i * 0.6, 0.7, 1.85); }
      mb.boxB(2.6, 0.9, 2.6, '#e0d6bf', 0, 1.9, 0);
      if (R === 'o') {
        // great mosque: blue tiled dome and four slender minarets
        mb.cylB(1.1, 1.1, 0.35, 16, '#e0d6bf', 0, 2.8, 0);
        mb.ball(1.02, st.roof, 0, 3.15, 0, { surface: 'skin' }, 1.15, 1);
        mb.coneB(0.22, 0.45, 8, st.roof, 0, 4.2, 0, { surface: 'skin' });
        mb.cylB(0.03, 0.03, 0.4, 5, C.gold, 0, 4.8, 0);
        for (const [x, z] of [[2.0, 2.0], [-2.0, 2.0], [2.0, -2.0], [-2.0, -2.0]]) {
          mb.cylB(0.16, 0.2, 4.0, 12, '#ece4d0', x, 0.2, z);
          for (const y of [2.6, 3.6]) mb.cylB(0.28, 0.24, 0.08, 12, st.trim, x, y, z);
          cap(mb, 0.2, 0.4, st, x, 4.2, z);
        }
      } else if (R === 'e') {
        // five-storey pagoda over the hall
        for (let i = 0; i < 5; i++) {
          const k = 1 - i * 0.14, y = 2.8 + i * 0.55;
          mb.boxB(1.6 * k, 0.32, 1.6 * k, '#efe7d6', 0, y, 0);
          for (const [x, z] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) mb.boxB(0.06, 0.32, 0.06, st.trim, x * 0.8 * k, y, z * 0.8 * k, { surface: 'wood' });
          mb.pyramid(2.6 * k, 2.6 * k, 0.26, st.roof, 0, y + 0.32, 0);
        }
        mb.cylB(0.04, 0.06, 1.0, 6, C.gold, 0, 5.5, 0);
        for (const [x, z] of [[2.0, 2.0], [-2.0, 2.0], [2.0, -2.0], [-2.0, -2.0]]) {
          mb.boxB(0.5, 1.6, 0.5, st.trim, x, 0.2, z, { surface: 'wood' });
          cap(mb, 0.3, 1.2, st, x, 1.8, z);
        }
      } else if (R === 'n') {
        // stave church: stacked steep roofs, dragon-headed gables, tall spire
        for (let i = 0; i < 3; i++) {
          const k = 1 - i * 0.28, y = 2.8 + i * 0.75;
          mb.boxB(2.2 * k, 0.45, 2.2 * k, '#4a3626', 0, y, 0, { surface: 'wood' });
          mb.gable(2.5 * k, 2.5 * k, 0.6, st.roof2, 0, y + 0.45, 0, { surface: 'skin' });
          mb.gable(2.5 * k, 2.5 * k, 0.6, st.roof2, 0, y + 0.45, 0, { ry: Math.PI / 2, surface: 'skin' });
          for (const s of [-1, 1]) mb.box(0.05, 0.3, 0.05, '#2e2620', s * 1.25 * k, y + 1.05, 0, { rz: -s * 0.5, surface: 'wood' });
        }
        mb.coneB(0.35, 1.6, 8, st.roof2, 0, 4.9, 0, { surface: 'skin' });
        mb.ball(0.06, C.gold, 0, 6.5, 0);
        for (const [x, z] of [[2.0, 2.0], [-2.0, 2.0], [2.0, -2.0], [-2.0, -2.0]]) {
          mb.cylB(0.22, 0.26, 2.6, 8, '#8c8478', x, 0.2, z, { surface: 'stone' });
          cap(mb, 0.3, 0.8, st, x, 2.8, z);
        }
      } else {
        mb.ball(1.15, C.gold, 0, 2.8, 0, {}, 0.95, 1);
        mb.cylB(0.05, 0.05, 0.6, 5, C.gold, 0, 3.8, 0);
        for (const [x, z] of [[2.0, 2.0], [-2.0, 2.0], [2.0, -2.0], [-2.0, -2.0]]) {
          mb.cylB(0.22, 0.26, 3.2, 8, '#ece4d0', x, 0.2, z);
          mb.coneB(0.3, 0.8, 8, C.gold, x, 3.4, z);
        }
      }
      mb.box(0.06, 1.0, 1.2, C.team, 1.82, 1.3, 0, { team: true });
      mb.box(1.2, 1.0, 0.06, C.team, 0, 1.3, 1.82, { team: true });
      break;
    }
    case 'watch_tower': {
      plinth(mb, 0.98, 0.98, st, 0.06);
      if (tier <= 2) {
        mb.boxB(0.7, 0.7, 0.7, C.dstone, 0, 0.06, 0);
        for (const [x, z] of [[0.28, 0.28], [-0.28, 0.28], [0.28, -0.28], [-0.28, -0.28]]) mb.boxB(0.08, 1.5, 0.08, C.dwood, x, 0.7, z);
        mb.boxB(0.85, 0.08, 0.85, C.plank, 0, 2.0, 0);
        mb.boxB(0.85, 0.3, 0.04, C.plank, 0, 2.08, 0.41);
        mb.boxB(0.85, 0.3, 0.04, C.plank, 0, 2.08, -0.41);
        mb.boxB(0.04, 0.3, 0.85, C.plank, 0.41, 2.08, 0);
        if (R === 'w') mb.pyramid(0.95, 0.95, 0.45, st.roof, 0, 2.4, 0); else cap(mb, 0.5, 0.45, st, 0, 2.4, 0, 4);
        banner(mb, 0, 2.85, 0, 0.4, 0.22);
      } else {
        const h = tier >= 4 ? 2.9 : 2.5;
        mb.cylB(0.38, 0.44, h, 8, st.wall2, 0, 0.06, 0);
        mb.cylB(0.46, 0.46, 0.1, 8, st.base, 0, h, 0);
        for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; mb.boxB(0.1, 0.14, 0.1, st.wall2, Math.cos(a) * 0.4, h + 0.1, Math.sin(a) * 0.4); }
        cap(mb, 0.45, 0.7, st, 0, h + 0.24, 0);
        mb.box(0.03, 0.2, 0.08, st.win, 0.43, h * 0.65, 0);
        banner(mb, 0, h + 0.9, 0, 0.35, 0.22);
      }
      break;
    }
    case 'outpost': {
      for (const [x, z] of [[0.25, 0.25], [-0.25, 0.25], [0.25, -0.25], [-0.25, -0.25]]) mb.boxB(0.07, 1.3, 0.07, C.dwood, x, 0, z, { rx: z * 0.15, rz: -x * 0.15 });
      mb.boxB(0.6, 0.06, 0.6, C.plank, 0, 1.3, 0);
      mb.boxB(0.06, 0.3, 0.06, C.dwood, 0.2, 1.36, 0.2);
      mb.ball(0.07, C.glow, 0.2, 1.72, 0.2);
      banner(mb, -0.2, 1.36, -0.2, 0.45, 0.2);
      break;
    }
    case 'palisade_wall': {
      for (const [x, z] of [[-0.25, -0.25], [0.25, -0.25], [-0.25, 0.25], [0.25, 0.25], [0, 0]]) {
        mb.cylB(0.13, 0.14, 0.8, 6, C.trunk, x, -0.1, z);
        mb.coneB(0.13, 0.2, 6, '#7b5a3a', x, 0.7, z);
      }
      mb.box(1.0, 0.06, 0.06, C.dwood, 0, 0.45, 0);
      mb.box(0.06, 0.06, 1.0, C.dwood, 0, 0.45, 0);
      break;
    }
    case 'stone_wall': {
      // always stone, even before the Castle Age palette (wall2 is timber in the early styles)
      const sc = tier <= 2 ? '#9d968a' : st.wall2;
      mb.boxB(1.0, 1.0, 1.0, sc, 0, -0.2, 0, { surface: 'stone' });
      mb.boxB(1.04, 0.15, 1.04, st.base, 0, -0.2, 0);
      if (R === 'e') { mb.gable(1.1, 1.1, 0.22, st.roof, 0, 0.8, 0); mb.gable(1.1, 1.1, 0.22, st.roof, 0, 0.8, 0, { ry: Math.PI / 2 }); }
      else for (const [x, z] of [[-0.3, -0.3], [0.3, -0.3], [-0.3, 0.3], [0.3, 0.3]]) {
        mb.boxB(0.22, 0.2, 0.22, sc, x, 0.8, z, { surface: 'stone' });
        if (R === 'o') mb.coneB(0.12, 0.14, 4, sc, x, 1.0, z, { surface: 'stone', ry: Math.PI / 4 });
      }
      break;
    }
    case 'gate': {
      const sc = tier <= 2 ? '#9d968a' : st.wall2;
      for (const s of [-1, 1]) {
        mb.boxB(1.0, 1.4, 0.32, sc, 0, -0.2, 0.34 * s, { surface: 'stone' });
        crenels(mb, 1.0, 0.32, 1.2, sc, 0.12);
      }
      mb.boxB(1.0, 0.35, 1.0, sc, 0, 0.85, 0, { surface: 'stone' });
      if (R === 'e') { mb.box(1.02, 0.06, 1.02, st.trim, 0, 1.22, 0, { surface: 'wood' }); mb.pyramid(1.2, 1.2, 0.3, st.roof, 0, 1.25, 0); }
      if (R === 'o') mb.ball(0.32, st.roof, 0, 1.2, 0, { surface: 'skin' }, 1.2);
      if (R === 'n') cap(mb, 0.36, 0.45, st, 0, 1.2, 0, 4);
      mb.box(1.02, 0.25, 0.4, C.team, 0, 0.75, 0, { team: true });
      mb.boxB(0.06, 0.8, 0.36, '#3a2a1c', 0.3, -0.05, 0);
      break;
    }
    case 'palisade_gate': {
      for (const s of [-1, 1]) {
        mb.cylB(0.15, 0.16, 1.1, 6, C.trunk, 0, -0.1, 0.38 * s);
        mb.coneB(0.15, 0.2, 6, '#7b5a3a', 0, 1.0, 0.38 * s);
      }
      mb.box(0.1, 0.1, 1.0, C.dwood, 0, 0.85, 0);
      mb.box(0.06, 0.18, 0.6, C.team, 0, 0.7, 0, { team: true });
      break;
    }
  }
  if (mb.realistic) detailBuilding(mb, t, tier);
}

function wheelsAt(mb: MB, x: number, z: number, r: number) {
  for (const s of [-1, 1]) mb.cyl(r, r, 0.05, 8, C.dwood, x, r, z + 0.22 * s, { rx: Math.PI / 2 });
}

function foundation(mb: MB, s: number) {
  const w = s - 0.1;
  mb.boxB(w, 0.06, 0.12, C.plank, 0, 0, w / 2 - 0.06);
  mb.boxB(w, 0.06, 0.12, C.plank, 0, 0, -w / 2 + 0.06);
  mb.boxB(0.12, 0.06, w, C.plank, w / 2 - 0.06, 0, 0);
  mb.boxB(0.12, 0.06, w, C.plank, -w / 2 + 0.06, 0, 0);
  mb.boxB(w - 0.2, 0.03, w - 0.2, '#a08a64', 0, 0, 0);
  for (const [x, z] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) mb.boxB(0.07, 0.25, 0.07, C.dwood, (x * w) / 2 - x * 0.06, 0, (z * w) / 2 - z * 0.06);
}

function scaffold(mb: MB, s: number, h: number) {
  const w = s / 2 + 0.05;
  for (const [x, z] of [[1, 1], [-1, 1], [1, -1], [-1, -1], [0, 1], [0, -1], [1, 0], [-1, 0]]) mb.boxB(0.05, h, 0.05, C.wood, x * w, 0, z * w);
  for (let y = 0.4; y < h; y += 0.5) {
    mb.box(s + 0.1, 0.04, 0.04, C.wood, 0, y, w);
    mb.box(s + 0.1, 0.04, 0.04, C.wood, 0, y, -w);
    mb.box(0.04, 0.04, s + 0.1, C.wood, w, y, 0);
    mb.box(0.04, 0.04, s + 0.1, C.wood, -w, y, 0);
  }
}

function rubbleModel(mb: MB, s: number) {
  let seed = s * 13;
  const r = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
  mb.boxB(s * 0.9, 0.04, s * 0.9, '#4a4038', 0, 0, 0);
  for (let i = 0; i < s * s * 3; i++) {
    mb.box(0.12 + r() * 0.2, 0.08 + r() * 0.12, 0.12 + r() * 0.2, r() < 0.5 ? C.dstone : '#3b2f26', (r() - 0.5) * s * 0.8, 0.06, (r() - 0.5) * s * 0.8, { ry: r() * 3 });
  }
}

// ---------------------------------------------------------------- resources

function tree(mb: MB, v: number, biome: string, lod = 0) {
  if (mb.realistic) return realisticTree(mb, v, biome, lod);
  const kind = biome === 'palm' ? (v % 3 === 0 ? 1 : 3) : biome === 'arid' ? 1 : v % 3;
  const s = 0.85 + ((v * 7) % 10) / 30;
  mb.push(0, 0, 0, 0, (v % 6) * 1.1, 0, s);
  if (kind === 3) {
    mb.cylB(0.06, 0.08, 1.4, 6, '#8a6a42', 0, 0, 0, { rz: 0.12 });
    for (let i = 0; i < 6; i++) mb.box(0.55, 0.03, 0.16, C.leaf, 0.27 * Math.cos(i), 1.4, 0.27 * Math.sin(i), { ry: -i, rz: -0.4 });
  } else if (kind === 0 || kind === 2) {
    // pine
    mb.cylB(0.07, 0.09, 0.4, 6, C.trunk, 0, 0, 0);
    const col = kind === 0 ? C.pine : C.pine2;
    mb.coneB(0.48, 0.65, 7, col, 0, 0.3, 0);
    mb.coneB(0.38, 0.55, 7, col, 0, 0.7, 0);
    mb.coneB(0.26, 0.5, 7, col, 0, 1.05, 0);
  } else {
    // oak
    mb.cylB(0.08, 0.11, 0.7, 6, C.trunk, 0, 0, 0);
    mb.ball(0.42, C.leaf, 0, 0.95, 0, {}, 0.85);
    mb.ball(0.3, C.leaf2, 0.25, 0.85, 0.12);
    mb.ball(0.28, C.leaf3, -0.18, 1.05, -0.15);
    mb.ball(0.25, C.leaf, -0.05, 0.8, 0.28);
  }
  mb.pop();
}

function resource(mb: MB, t: string, v: number) {
  if (mb.realistic && (t === 'gold' || t === 'stone')) { realisticDeposit(mb, t, v); return; }
  switch (t) {
    case 'stump':
      mb.cylB(0.12, 0.14, 0.15, 7, C.trunk, 0, 0, 0);
      mb.cyl(0.08, 0.1, 0.9, 6, C.trunk, 0.25, 0.1, 0.1, { rz: Math.PI / 2, ry: v });
      mb.ball(0.2, C.leaf2, 0.7, 0.15, 0.25, {}, 0.6);
      break;
    case 'berry':
      if (mb.realistic) { realisticDeco(mb, 'berry', v); break; }
      mb.ball(0.32, '#3f7a2a', 0, 0.22, 0, {}, 0.75, 1);
      for (let i = 0; i < 9; i++) mb.ball(0.045, i % 3 ? '#c4283a' : '#7a2a6a', Math.cos(i * 2.4) * 0.28, 0.2 + (i % 3) * 0.08, Math.sin(i * 2.4) * 0.28);
      break;
    case 'gold':
      mb.ball(0.36, '#7a7066', 0, 0.12, 0, { ry: v }, 0.6);
      mb.ball(0.22, '#8a8076', 0.22, 0.1, 0.18, {}, 0.7);
      for (let i = 0; i < 6; i++) mb.ball(0.08 + (i % 3) * 0.02, C.gold, Math.cos(i * 1.7 + v) * 0.24, 0.24 + (i % 2) * 0.06, Math.sin(i * 1.7 + v) * 0.24, { ry: i });
      break;
    case 'stone':
      mb.ball(0.36, '#9c968c', 0, 0.12, 0, { ry: v }, 0.65);
      mb.ball(0.24, '#b5afa4', 0.24, 0.12, -0.15, {}, 0.8);
      mb.box(0.24, 0.18, 0.2, '#c8c2b8', -0.2, 0.2, 0.15, { ry: v });
      break;
    case 'fish':
      for (let i = 0; i < 3; i++) {
        mb.push(Math.cos(i * 2.1) * 0.25, -0.12, Math.sin(i * 2.1) * 0.25, 0, i * 2.1, 0);
        mb.box(0.22, 0.06, 0.08, '#8fb4c4', 0, 0, 0);
        mb.box(0.06, 0.08, 0.02, '#8fb4c4', -0.13, 0, 0);
        mb.pop();
      }
      break;
    case 'relic':
      mb.boxB(0.4, 0.12, 0.3, C.stone, 0, 0, 0);
      mb.boxB(0.3, 0.2, 0.2, C.gold, 0, 0.12, 0);
      mb.pyramid(0.3, 0.2, 0.08, '#f4d26a', 0, 0.32, 0);
      mb.box(0.04, 0.04, 0.22, C.red, 0, 0.22, 0);
      break;
  }
}

// ---------------------------------------------------------------- decorations & effects

function deco(mb: MB, t: string, v: number) {
  if (mb.realistic && realisticDeco(mb, t, v)) return;
  switch (t) {
    case 'grass':
      for (let i = 0; i < 4; i++) mb.cone(0.03, 0.18, 3, i % 2 ? '#5f9a35' : '#6fae3d', Math.cos(i * 1.7 + v) * 0.08, 0.09, Math.sin(i * 1.7 + v) * 0.08, { rz: (i - 1.5) * 0.25 });
      break;
    case 'drygrass':
      for (let i = 0; i < 4; i++) mb.cone(0.03, 0.2, 3, i % 2 ? '#b8a466' : '#9c9456', Math.cos(i * 1.7 + v) * 0.08, 0.1, Math.sin(i * 1.7 + v) * 0.08, { rz: (i - 1.5) * 0.3 });
      break;
    case 'scrub':
      for (let i = 0; i < 3; i++) mb.ball(0.09, i % 2 ? '#7e8050' : '#8a8a58', Math.cos(i * 2.1 + v) * 0.08, 0.09, Math.sin(i * 2.1 + v) * 0.08, {}, 0.7);
      break;
    case 'flower':
      mb.cone(0.02, 0.14, 3, '#5f9a35', 0, 0.07, 0);
      mb.ball(0.04, ['#e8d34a', '#e05a7a', '#f2f2f2', '#9a6ae0'][v % 4], 0, 0.15, 0);
      break;
    case 'rock':
      mb.ball(0.12, '#8d877c', 0, 0.04, 0, { ry: v }, 0.6);
      break;
    case 'bush':
      mb.ball(0.18, '#4a8a30', 0, 0.1, 0, {}, 0.7);
      mb.ball(0.13, '#3f7a28', 0.12, 0.08, 0.06, {}, 0.7);
      break;
    case 'reed':
      for (let i = 0; i < 5; i++) mb.box(0.02, 0.35, 0.02, '#6f8a3a', Math.cos(i * 1.3) * 0.1, 0.17, Math.sin(i * 1.3) * 0.1, { rz: (i - 2) * 0.1 });
      break;
    case 'cactus':
      mb.cylB(0.07, 0.08, 0.45, 6, '#4f8a4a', 0, 0, 0);
      mb.cylB(0.04, 0.05, 0.18, 6, '#4f8a4a', 0.1, 0.18, 0, { rz: -0.8 });
      break;
  }
}

function effect(mb: MB, t: string) {
  switch (t) {
    case 'puff': mb.ball(0.5, '#ffffff', 0, 0, 0, {}, 1, 0); break;
    case 'flame': mb.cone(0.3, 1.0, 5, '#ff8a2a', 0, 0.5, 0); break;
    case 'spark': mb.box(0.1, 0.1, 0.1, '#ffd35a', 0, 0, 0); break;
    case 'chunk': mb.box(0.12, 0.08, 0.1, '#7a6a5a', 0, 0, 0); break;
    case 'ring': {
      const g = new THREE.RingGeometry(0.85, 1.0, 24, 1);
      g.rotateX(-Math.PI / 2);
      mb.add(g, '#ffffff', 0, 0, 0);
      break;
    }
    case 'disc': {
      const g = new THREE.CircleGeometry(1, 20);
      g.rotateX(-Math.PI / 2);
      mb.add(g, '#ffffff', 0, 0, 0);
      break;
    }
    case 'tile': {
      const g = new THREE.PlaneGeometry(1, 1);
      g.rotateX(-Math.PI / 2);
      mb.add(g, '#ffffff', 0, 0, 0);
      break;
    }
    case 'quad': {
      const g = new THREE.PlaneGeometry(1, 1);
      mb.add(g, '#ffffff', 0, 0, 0);
      break;
    }
    case 'arrow':
      mb.box(0.36, 0.02, 0.02, C.wood, 0, 0, 0);
      mb.cone(0.025, 0.06, 4, C.metal, 0.2, 0, 0, { rz: -Math.PI / 2 });
      mb.box(0.06, 0.01, 0.05, C.white, -0.16, 0, 0);
      break;
    case 'bolt':
      mb.box(0.5, 0.035, 0.035, C.dwood, 0, 0, 0);
      mb.cone(0.04, 0.1, 4, C.metal, 0.3, 0, 0, { rz: -Math.PI / 2 });
      break;
    case 'stone': mb.ball(0.12, C.dstone, 0, 0, 0); break;
    case 'cannon': mb.ball(0.08, '#2a2a2a', 0, 0, 0, {}, 1, 1); break;
    case 'mine': // floats so deep that only the horns and a hint of the cap break the surface
      mb.ball(0.17, '#1f5560', 0, -0.158, 0, {}, 1, 1);
      for (const [x, z] of [[0, 0], [0.08, 0.03], [-0.07, 0.05], [0.01, -0.08]]) mb.cyl(0.011, 0.014, 0.045, 5, '#1b4650', x, x || z ? 0.005 : 0.025, z);
      break;
    case 'bullet': mb.box(0.12, 0.03, 0.03, '#ffe08a', 0, 0, 0); break;
    case 'axe': mb.box(0.12, 0.03, 0.03, C.wood, 0, 0, 0); mb.box(0.05, 0.07, 0.02, C.metal, 0.05, 0.03, 0); break;
    case 'fire': mb.ball(0.08, '#ff7a1c', 0, 0, 0); break;
    case 'flag':
      mb.cylB(0.02, 0.025, 0.9, 5, C.dwood, 0, 0, 0);
      mb.box(0.35, 0.24, 0.02, C.team, 0.18, 0.75, 0, { team: true });
      break;
    case 'marker': {
      const g = new THREE.RingGeometry(0.25, 0.36, 16, 1);
      g.rotateX(-Math.PI / 2);
      mb.add(g, '#ffffff', 0, 0, 0);
      break;
    }
    case 'cropRow':
      for (let i = 0; i < 7; i++) for (let j = 0; j < 7; j++) mb.boxB(0.1, 0.22, 0.1, '#ffffff', -1.2 + j * 0.4, 0, -1.2 + i * 0.4);
      break;
  }
}

// ---------------------------------------------------------------- dispatch

function buildModel(mb: MB, key: string) {
  const parts = key.split(':');
  switch (parts[0]) {
    case 'u': R = (parts[4] ?? 'w') as Region; try { buildUnit(mb, parts[1], parts[2] ?? 'idle', parts[3] ?? ''); } finally { R = 'w'; } break;
    case 'b': buildBuilding(mb, parts[1], +(parts[2] ?? 1), +(parts[3] ?? 0), (parts[4] ?? 'w') as Region); break;
    case 'rail': track(mb, 0, +parts[1]); break; // half a tile, straight or diagonal
    case 'found': foundation(mb, +parts[1]); break;
    case 'scaffold': scaffold(mb, +parts[1], +parts[2]); break;
    case 'renov': renovation(mb, parts[1] ?? 'main'); break;
    case 'rubble': rubbleModel(mb, +parts[1]); break;
    case 'tree': tree(mb, +parts[1], parts[2] ?? '', +(parts[3] ?? 0)); break;
    case 'n': resource(mb, parts[1], +(parts[2] ?? 0)); break;
    case 'd': deco(mb, parts[1], +(parts[2] ?? 0)); break;
    case 'fx': effect(mb, parts[1]); break;
  }
}
