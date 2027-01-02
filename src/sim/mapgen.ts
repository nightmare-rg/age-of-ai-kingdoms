// Random map generation: terrain, elevation, water, forests, resources, wildlife, relics.

import type { NodeKind, UnitKey } from '../data/defs';
import { Grid, T_DIRT, T_FOREST, T_GRASS, T_SAND, T_SHALLOW, T_SNOW, T_WATER } from './grid';
import type { Settings } from './types';

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class Noise {
  perm: Uint8Array;
  constructor(rnd: () => number) {
    this.perm = new Uint8Array(512);
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      const t = p[i]; p[i] = p[j]; p[j] = t;
    }
    for (let i = 0; i < 512; i++) this.perm[i] = p[i & 255];
  }
  private v(ix: number, iy: number) {
    return this.perm[(ix & 255) + this.perm[iy & 255]] / 255;
  }
  value(x: number, y: number) {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const a = this.v(ix, iy), b = this.v(ix + 1, iy), c = this.v(ix, iy + 1), d = this.v(ix + 1, iy + 1);
    return (a * (1 - sx) + b * sx) * (1 - sy) + (c * (1 - sx) + d * sx) * sy;
  }
  fbm(x: number, y: number, oct = 4) {
    let s = 0, amp = 0.5, f = 1, tot = 0;
    for (let i = 0; i < oct; i++) {
      s += this.value(x * f, y * f) * amp;
      tot += amp;
      amp *= 0.5;
      f *= 2.03;
    }
    return s / tot;
  }
}

export interface GenNode { t: NodeKind; x: number; y: number }
export interface GenAnimal { t: UnitKey; x: number; y: number; owner?: number }
export interface GenStart { x: number; y: number; cx: number; cy: number; angle: number }

export interface MapGenResult {
  grid: Grid;
  starts: GenStart[];
  nodes: GenNode[];
  animals: GenAnimal[];
  relics: { x: number; y: number }[];
}

export function generateMap(settings: Settings, nPlayers: number): MapGenResult {
  const S = settings.mapSize;
  const rnd = mulberry32(settings.seed);
  const R = (a: number, b: number) => a + rnd() * (b - a);
  const RI = (a: number, b: number) => Math.floor(R(a, b + 1));
  const noise = new Noise(rnd);
  const noise2 = new Noise(rnd);
  const g = new Grid(S);
  const type = settings.mapType;
  const c = S / 2;

  // ---------------------------------------------------------------- players
  const startR = S * (type === 'coastal' ? 0.32 : type === 'oasis' ? 0.37 : type === 'islands' ? 0.38 : 0.36);
  const a0 = rnd() * Math.PI * 2;
  // islands with shared team islands: team mates sit next to each other on the ring and share one island
  const teamIsles = type === 'islands' && !!settings.teamIslands;
  const group = Array.from({ length: nPlayers }, (_, i) => {
    const t = settings.players[i]?.team ?? 0;
    return teamIsles && t ? 't' + t : 'p' + i;
  });
  const fair = !!settings.fairStarts;
  const foes = (a: number, b: number) => a !== b && !(settings.players[a]?.team && settings.players[a].team === settings.players[b]?.team);
  const slot = Array.from({ length: nPlayers }, (_, i) => i);
  if (fair) shuffleSlots();
  else if (teamIsles) {
    const order = [...new Set(group)].flatMap((gk) => slot.filter((i) => group[i] === gk));
    order.forEach((pi, k) => (slot[pi] = k));
  }
  const starts: GenStart[] = [];
  for (let i = 0; i < nPlayers; i++) {
    const ang = a0 + (slot[i] / nPlayers) * Math.PI * 2 + R(-0.12, 0.12) * (type === 'islands' ? 0.25 : 1); // islands: fair sizes
    const cx = Math.round(c + Math.cos(ang) * startR);
    const cy = Math.round(c + Math.sin(ang) * startR);
    starts.push({ x: cx - 2, y: cy - 2, cx, cy, angle: ang });
  }
  /** Random seats on the ring, team mates of a shared island side by side; everyone about equally far from an enemy. */
  function shuffleSlots() {
    let best = Infinity;
    for (let k = 0; k < 40; k++) {
      const mix = slot.map((_, i) => i);
      for (let i = nPlayers - 1; i > 0; i--) { const j = RI(0, i); [mix[i], mix[j]] = [mix[j], mix[i]]; }
      const order = [...new Set(mix.map((i) => group[i]))].flatMap((gk) => mix.filter((i) => group[i] === gk));
      const steps = order.map((a, i) => Math.min(...order.map((b, j) => (foes(a, b) ? Math.min(Math.abs(i - j), nPlayers - Math.abs(i - j)) : nPlayers))));
      const cost = Math.max(...steps) - Math.min(...steps);
      if (cost < best) { best = cost; order.forEach((pi, i) => (slot[pi] = i)); }
    }
  }
  const nearStart = (x: number, y: number, r: number) => starts.some((s) => (s.cx - x) ** 2 + (s.cy - y) ** 2 < r * r);
  const distStart = (x: number, y: number) => Math.min(...starts.map((s) => Math.hypot(s.cx - x, s.cy - y)));
  /** Distance to the nearest island (a player, or a team on shared team islands) and to the next nearest one. */
  const isleBonus = new Map<string, number>(); // moves the borders between islands (see evenIslands)
  const isleDist = (x: number, y: number): [number, number, string] => {
    const best = new Map<string, number>();
    const px = x + 0.5, py = y + 0.5;
    starts.forEach((s, i) => {
      let d = Math.hypot(px - s.cx, py - s.cy);
      // shared team island: also the stretch between neighbouring team mates is land, so their island is one
      const j = teamIsles ? slot.indexOf((slot[i] + 1) % nPlayers) : -1;
      if (j >= 0 && j !== i && group[j] === group[i]) {
        const o = starts[j], vx = o.cx - s.cx, vy = o.cy - s.cy;
        const t = Math.max(0, Math.min(1, ((px - s.cx) * vx + (py - s.cy) * vy) / (vx * vx + vy * vy)));
        d = Math.min(d, Math.hypot(px - s.cx - vx * t, py - s.cy - vy * t));
      }
      d -= isleBonus.get(group[i]) ?? 0;
      if (d < (best.get(group[i]) ?? Infinity)) best.set(group[i], d);
    });
    let d1 = Infinity, d2 = Infinity, near = '';
    for (const [k, d] of best) if (d < d1) { d2 = d1; d1 = d; near = k; } else if (d < d2) d2 = d;
    return [d1, d2, near];
  };

  // ---------------------------------------------------------------- water
  const water = new Float32Array(S * S); // >0.5 = water
  const blob = (bx: number, by: number, r: number, wob = 0.35) => {
    const sc = 0.18;
    for (let y = Math.max(0, Math.floor(by - r * 1.6)); y < Math.min(S, by + r * 1.6); y++) {
      for (let x = Math.max(0, Math.floor(bx - r * 1.6)); x < Math.min(S, bx + r * 1.6); x++) {
        const d = Math.hypot(x + 0.5 - bx, y + 0.5 - by) / r;
        const n = (noise2.fbm(x * sc, y * sc, 3) - 0.5) * 2 * wob;
        const v = 1 - d + n;
        if (v > 0) water[y * S + x] = Math.max(water[y * S + x], 0.5 + v);
      }
    }
  };
  if (type === 'lakes') {
    blob(c, c, S * 0.13, 0.45);
    const ponds = Math.round(S / 40);
    for (let i = 0; i < ponds * 3 && i < 30; i++) {
      const px = R(10, S - 10), py = R(10, S - 10);
      if (nearStart(px, py, 20) || Math.hypot(px - c, py - c) < S * 0.2) continue;
      blob(px, py, R(3.5, 6), 0.4);
      if (i > ponds * 2) break;
    }
  } else if (type === 'coastal') {
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const ang = Math.atan2(y - c, x - c);
        const edge = S * 0.43 + (noise2.fbm(Math.cos(ang) * 3 + 10, Math.sin(ang) * 3 + 10, 3) - 0.5) * S * 0.12;
        const d = Math.hypot(x + 0.5 - c, y + 0.5 - c);
        if (d > edge) water[y * S + x] = 0.5 + (d - edge) / 3;
      }
    }
  } else if (type === 'oasis') {
    blob(c, c, S * 0.08, 0.3);
  } else if (type === 'highland') {
    for (let i = 0; i < 4; i++) {
      const px = R(12, S - 12), py = R(12, S - 12);
      if (nearStart(px, py, 18)) continue;
      blob(px, py, R(3, 5.5), 0.4);
    }
  } else if (type === 'islands') {
    // every player on a big island of their own, open sea in between: attacks only by ship
    const gap = 8 + S * 0.03;
    /** Whose island a tile belongs to, '' for the sea. */
    const isleAt = (x: number, y: number) => {
      const [d1, d2, near] = isleDist(x, y);
      const n = (noise2.fbm(x * 0.09 + 3, y * 0.09 + 9, 3) - 0.5) * 2;
      const edge = Math.min(x, y, S - 1 - x, S - 1 - y);
      return d1 < S * 0.3 + n * 5 && d2 - d1 > gap + n * 3 && edge > 3 + n * 2 ? near : '';
    };
    if (settings.evenIslands) {
      // towns facing a corner of the square map have more room: shift the borders until everyone has the same land
      const step = S / 72;
      for (let round = 0; round < 40; round++) {
        const land = new Map(group.map((k) => [k, 0]));
        for (let y = step / 2; y < S; y += step) for (let x = step / 2; x < S; x += step) {
          const k = isleAt(Math.floor(x), Math.floor(y));
          if (k) land.set(k, land.get(k)! + step * step / group.filter((o) => o === k).length);
        }
        const mean = [...land.values()].reduce((a, b) => a + b, 0) / land.size;
        for (const [k, a] of land) isleBonus.set(k, Math.max(-S * 0.1, Math.min(S * 0.1, (isleBonus.get(k) ?? 0) + (mean - a) / Math.sqrt(mean) * 0.2)));
      }
    }
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) if (!isleAt(x, y)) water[y * S + x] = 1.5;
  } else if (type === 'arabia') {
    for (let i = 0; i < 2; i++) {
      const px = R(12, S - 12), py = R(12, S - 12);
      if (nearStart(px, py, 20)) continue;
      blob(px, py, R(2.5, 4), 0.4);
    }
  }
  // keep start areas dry (on islands only the town itself, so the sea between close neighbours stays open)
  const dryR = type === 'islands' ? 9 : fair ? 0 : 13; // fair: the towns get their place later, on dry land
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    if (distStart(x, y) < dryR) water[y * S + x] = 0;
  }
  if (type === 'islands') {
    // the channel between two islands always stays open water, even next to a town
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const [d1, d2] = isleDist(x, y);
      if (d2 - d1 < 3) water[y * S + x] = 1.5;
    }
  }
  for (let i = 0; i < S * S; i++) if (water[i] > 0.5) g.terrain[i] = T_WATER;

  if (fair) randomStarts();
  else if (settings.coastalStarts && (type === 'islands' || type === 'lakes' || type === 'coastal')) moveStartsToCoast();

  // shallows at lake edges for highland fords; also random fords in lakes
  // distance to land (for water tiles) and to water (for land tiles)
  const distW = bfsDist(g, (i) => g.terrain[i] === T_WATER);
  const distL = bfsDist(g, (i) => g.terrain[i] !== T_WATER);
  for (let i = 0; i < S * S; i++) {
    if (g.terrain[i] === T_WATER && distL[i] <= 1 && type !== 'coastal' && type !== 'islands' && rnd() < 0.08) g.terrain[i] = T_SHALLOW;
  }

  /** Random place for every town: away from the water and the map border, enemies about equally far from everyone. */
  function randomStarts() {
    g.computeRegions();
    const toWater = nearestDist(g, (i) => g.terrain[i] === T_WATER);
    const border = (i: number) => Math.min(i % S, Math.floor(i / S), S - 1 - (i % S), S - 1 - Math.floor(i / S));
    const edge = Math.min(24, S * 0.15);
    const sizes = new Map<number, number>();
    for (const r of g.region) if (r >= 0) sizes.set(r, (sizes.get(r) ?? 0) + 1);
    const mainland = [...sizes].reduce((a, b) => (b[1] > a[1] ? b : a))[0];
    const homes = starts.map((s) => (type === 'islands' ? g.region[s.cy * S + s.cx] : mainland));
    // dry distance: the same for everyone, less only where the smallest island is too narrow for it
    const widest = new Map(homes.map((h) => [h, 0]));
    for (let i = 0; i < S * S; i++) if (widest.has(g.region[i]) && border(i) >= edge) widest.set(g.region[i], Math.max(widest.get(g.region[i])!, toWater[i]));
    const dry = Math.min(type === 'islands' ? 18 : type === 'lakes' || type === 'coastal' ? 12 : 14, Math.min(...widest.values()) * 0.85);
    // maps with a coast: not far inland either
    const coast = type === 'lakes' ? biggestLake() : (i: number) => g.terrain[i] === T_WATER && (type !== 'islands' || border(i) >= 8);
    const toCoast = type === 'islands' || type === 'lakes' || type === 'coastal' ? nearestDist(g, coast) : null;
    const spots = new Map(homes.map((h) => {
      const all: number[] = [], near: number[] = [];
      for (let i = 0; i < S * S; i++) {
        if (g.region[i] !== h || toWater[i] < dry || border(i) < edge) continue;
        all.push(i);
        if (!toCoast || toCoast[i] <= dry + 10) near.push(i);
      }
      return [h, { all, near: near.length > 50 ? near : all }];
    }));
    const chord = 2 * startR * Math.sin(Math.PI / nPlayers);
    const room = toCoast && type !== 'islands' ? Math.min(chord * 0.75, 50) : chord * 0.75;
    /** 0 = fair: nearest enemy and average enemy equally far for everyone, and nobody too close. */
    const unfair = (at: number[]) => {
      let n0 = Infinity, n1 = 0, m0 = Infinity, m1 = 0, tight = 0;
      for (let a = 0; a < nPlayers; a++) {
        let near = Infinity, sum = 0, n = 0;
        for (let b = 0; b < nPlayers; b++) {
          if (a === b) continue;
          const d = Math.hypot((at[a] % S) - (at[b] % S), Math.floor(at[a] / S) - Math.floor(at[b] / S));
          const min = foes(a, b) ? room : Math.min(room, 36);
          if (d < min) tight += 1 - d / min;
          if (foes(a, b)) { near = Math.min(near, d); sum += d; n++; }
        }
        if (!n) continue;
        n0 = Math.min(n0, near); n1 = Math.max(n1, near); m0 = Math.min(m0, sum / n); m1 = Math.max(m1, sum / n);
      }
      return n1 ? Math.max(0, n1 / n0 - 1.08) + Math.max(0, m1 / m0 - 1.12) + tight * 5 : tight * 5;
    };
    let best: number[] = [], bestCost = Infinity;
    for (let k = 0; k < 8 && bestCost > 0; k++) {
      // no fair layout near the coast (many players around a small lake): use the whole land
      const pick = (i: number) => { const l = spots.get(homes[i])![k < 4 ? 'near' : 'all']; return l[RI(0, l.length - 1)]; };
      const at = starts.map((_, i) => pick(i));
      let cost = unfair(at);
      for (let t = 0; t < 1500 && cost > 0; t++) {
        const i = RI(0, nPlayers - 1), old = at[i];
        at[i] = pick(i);
        const now = unfair(at);
        if (now <= cost) cost = now; else at[i] = old;
      }
      if (cost < bestCost) { bestCost = cost; best = at; }
    }
    starts.forEach((s, i) => {
      s.cx = best[i] % S; s.cy = Math.floor(best[i] / S); s.x = s.cx - 2; s.y = s.cy - 2;
      s.angle = Math.atan2(s.cy - c, s.cx - c);
    });
  }
  /** Move every town on its own land to a spot about COAST tiles from the sea (on Lakes: from the big lake, not a pond). */
  function moveStartsToCoast() {
    const COAST = 12, EDGE = 24;
    g.computeRegions();
    const toWater = nearestDist(g, (i) => g.terrain[i] === T_WATER);
    // the strip of sea between an island and the map border is no real coast
    const open = (i: number) => g.terrain[i] === T_WATER && Math.min(i % S, Math.floor(i / S), S - 1 - (i % S), S - 1 - Math.floor(i / S)) >= 8;
    const toCoast = type === 'lakes' ? nearestDist(g, biggestLake()) : type === 'islands' ? nearestDist(g, open) : toWater;
    // room to the neighbours, so that nobody starts at the enemy's gates; more to the other islands
    const room = (a: number, b: number) => (type === 'islands' && group[a] !== group[b] ? S : 40);
    const from = starts.map((s) => ({ x: s.cx, y: s.cy }));
    starts.forEach((s, si) => {
      const home = g.region[s.cy * S + s.cx];
      const edge = Math.min(EDGE, s.cx, s.cy, S - s.cx, S - s.cy);
      if (toWater[s.cy * S + s.cx] <= COAST + 1) return;
      let best = toCoast[s.cy * S + s.cx] * 10, bx = s.cx, by = s.cy;
      // crowded islands: rather a bit closer to a neighbour than far inland
      for (const keep of [0.75, 0.5]) {
        if (toCoast[by * S + bx] <= COAST + 6) break;
        const need = from.map((o, oi) => {
          const d = Math.hypot(o.x - from[si].x, o.y - from[si].y);
          return Math.max(Math.min(room(si, oi), d * keep), Math.min(d, 30));
        });
        for (let y = edge; y <= S - edge; y++) for (let x = edge; x <= S - edge; x++) {
          const i = y * S + x;
          if (toWater[i] < COAST || toCoast[i] * 10 >= best || g.region[i] !== home) continue;
          const cost = toCoast[i] * 10 + Math.hypot(x - from[si].x, y - from[si].y);
          if (cost >= best || starts.some((o, oi) => oi !== si && Math.hypot(o.cx - x, o.cy - y) < need[oi])) continue;
          best = cost; bx = x; by = y;
        }
      }
      s.cx = bx; s.cy = by; s.x = bx - 2; s.y = by - 2;
    });
  }
  function biggestLake(): (i: number) => boolean {
    const lake = new Int32Array(S * S);
    let id = 0, big = 0, bigN = 0;
    for (let i0 = 0; i0 < S * S; i0++) {
      if (lake[i0] || g.terrain[i0] !== T_WATER) continue;
      const q = [i0];
      lake[i0] = ++id;
      for (let k = 0; k < q.length; k++) {
        const x = q[k] % S;
        for (const j of [q[k] - S, q[k] + S, x > 0 ? q[k] - 1 : -1, x < S - 1 ? q[k] + 1 : -1]) {
          if (j >= 0 && j < S * S && !lake[j] && g.terrain[j] === T_WATER) { lake[j] = id; q.push(j); }
        }
      }
      if (q.length > bigN) { bigN = q.length; big = id; }
    }
    return (i) => big > 0 && lake[i] === big;
  }

  // ---------------------------------------------------------------- terrain paint
  const desert = type === 'oasis';
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      if (g.terrain[i] === T_WATER || g.terrain[i] === T_SHALLOW) continue;
      const dn = noise.fbm(x * 0.06 + 50, y * 0.06 + 50, 3);
      if (distW[i] <= 2) g.terrain[i] = T_SAND;
      else if (desert) g.terrain[i] = dn > 0.58 ? T_DIRT : T_SAND;
      else if (dn > 0.71) g.terrain[i] = T_DIRT;
      else g.terrain[i] = T_GRASS;
    }
  }

  // ---------------------------------------------------------------- height
  const amp = type === 'highland' ? 3.2 : type === 'arabia' ? 1.6 : type === 'oasis' ? 0.9 : 1.1;
  const w = S + 1;
  const tileH = new Float32Array(S * S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      let h = noise.fbm(x * 0.035, y * 0.035, 4);
      h = Math.max(0, h - 0.42) * amp * 2.2;
      // flatten start areas
      const ds = distStart(x + 0.5, y + 0.5);
      if (ds < 14) h *= smooth((ds - 7) / 7);
      // coastal fade
      if (g.terrain[i] !== T_WATER && g.terrain[i] !== T_SHALLOW) {
        const dw = distW[i];
        if (dw < 6) h *= smooth(dw / 6);
        tileH[i] = 0.22 + h;
      } else if (g.terrain[i] === T_SHALLOW) {
        tileH[i] = -0.12;
      } else {
        tileH[i] = -0.25 - Math.min(distL[i], 5) * 0.22;
      }
    }
  }
  for (let y = 0; y <= S; y++) {
    for (let x = 0; x <= S; x++) {
      let s = 0, n = 0, minH = 99;
      for (let dy = -1; dy <= 0; dy++) for (let dx = -1; dx <= 0; dx++) {
        const tx = x + dx, ty = y + dy;
        if (tx < 0 || ty < 0 || tx >= S || ty >= S) continue;
        const v = tileH[ty * S + tx];
        s += v; n++;
        if (v < minH) minH = v;
      }
      let hh = n ? s / n : 0;
      if (minH < 0) hh = Math.min(hh, minH * 0.6 + hh * 0.4);
      g.height[y * w + x] = hh;
    }
  }

  // ---------------------------------------------------------------- placement helpers
  const used = new Uint8Array(S * S); // resources & reserved
  for (const s of starts) {
    for (let y = s.y - 1; y < s.y + 5; y++) for (let x = s.x - 1; x < s.x + 5; x++) if (g.inb(x, y)) used[y * S + x] = 2;
  }
  const land = (x: number, y: number) => g.inb(x, y) && g.terrain[y * S + x] !== T_WATER && g.terrain[y * S + x] !== T_SHALLOW;
  const free = (x: number, y: number) => land(x, y) && !used[y * S + x];
  const nodes: GenNode[] = [];
  const animals: GenAnimal[] = [];
  const relics: { x: number; y: number }[] = [];
  const nodeAt = new Map<number, GenNode>(); // tile -> node, so carving lanes needs no linear search
  const putNode = (t: NodeKind, x: number, y: number) => {
    used[y * S + x] = 1;
    const n = { t, x, y };
    nodes.push(n);
    if (!nodeAt.has(y * S + x)) nodeAt.set(y * S + x, n);
  };
  const carved = new Set<GenNode>();
  const areaFree = (x: number, y: number, r: number) => {
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (!free(x + dx, y + dy)) return false;
    return true;
  };
  /** Clump of n tiles grown from (x,y). */
  const clump = (t: NodeKind, x: number, y: number, n: number) => {
    const cells: [number, number][] = [[x, y]];
    const set = new Set<number>([y * S + x]);
    let guard = 0;
    while (cells.length < n && guard++ < n * 30) {
      const [bx, by] = cells[Math.floor(rnd() * cells.length)];
      const d = Math.floor(rnd() * 4);
      const nx = bx + [1, -1, 0, 0][d], ny = by + [0, 0, 1, -1][d];
      if (!free(nx, ny) || set.has(ny * S + nx)) continue;
      set.add(ny * S + nx);
      cells.push([nx, ny]);
    }
    if (fair && cells.length < n) return 0; // no room for all of it: try elsewhere
    for (const [cx2, cy2] of cells) if (free(cx2, cy2)) putNode(t, cx2, cy2);
    return cells.length;
  };
  const sharedDist: number[] = [];
  let call = 0;
  const placeAround = (s: GenStart, dmin: number, dmax: number, clear: number, fn: (x: number, y: number) => unknown, avoidOthers = 18, tries = 80) => {
    if (fair) {
      // the same distance for every player, and a wider search instead of going without
      const want = (sharedDist[call++] ??= R(dmin, dmax));
      for (let k = 0; k < 600; k++) {
        const ang = rnd() * Math.PI * 2, d = want + R(-1, 1) * (k < 100 ? 1 : k / 60);
        const x = Math.round(s.cx + Math.cos(ang) * d), y = Math.round(s.cy + Math.sin(ang) * d);
        if (d < 7 || !areaFree(x, y, k < 300 ? clear : 1) || starts.some((o) => o !== s && Math.hypot(o.cx - x, o.cy - y) < Math.max(avoidOthers, d))) continue;
        if (fn(x, y) !== 0) return true;
      }
      return false;
    }
    for (let k = 0; k < tries; k++) {
      const ang = rnd() * Math.PI * 2;
      const d = R(dmin, dmax);
      const x = Math.round(s.cx + Math.cos(ang) * d), y = Math.round(s.cy + Math.sin(ang) * d);
      if (!areaFree(x, y, clear)) continue;
      if (starts.some((o) => o !== s && Math.hypot(o.cx - x, o.cy - y) < avoidOthers)) continue;
      fn(x, y);
      return true;
    }
    return false;
  };

  // ---------------------------------------------------------------- per-player resources
  starts.forEach((s, pi) => {
    call = 0;
    // sheep near TC
    for (let k = 0; k < 4; k++) {
      const ang = rnd() * Math.PI * 2, d = R(4, 6);
      const x = s.cx + Math.cos(ang) * d, y = s.cy + Math.sin(ang) * d;
      if (land(Math.floor(x), Math.floor(y))) animals.push({ t: 'sheep', x, y, owner: pi + 1 });
    }
    placeAround(s, 7, 9, 1, (x, y) => clump('berry', x, y, 6));
    placeAround(s, 8, 10, 1, (x, y) => clump('gold', x, y, 7));
    placeAround(s, 9, 12, 1, (x, y) => clump('stone', x, y, 5));
    placeAround(s, 14, 19, 1, (x, y) => clump('gold', x, y, 4));
    placeAround(s, 15, 20, 1, (x, y) => clump('stone', x, y, 4));
    // main woodlines
    placeAround(s, 10, 13, 2, (x, y) => clump('tree', x, y, 38), 20);
    placeAround(s, 12, 16, 2, (x, y) => clump('tree', x, y, 26), 20);
    placeAround(s, 14, 18, 2, (x, y) => clump('tree', x, y, 20), 20);
    // wildlife
    placeAround(s, 12, 18, 1, (x, y) => { for (let k = 0; k < 2; k++) animals.push({ t: 'sheep', x: x + 0.5 + k * 0.6, y: y + 0.5, owner: 0 }); });
    placeAround(s, 14, 20, 1, (x, y) => { for (let k = 0; k < 2; k++) animals.push({ t: 'sheep', x: x + 0.5, y: y + 0.5 + k * 0.6, owner: 0 }); });
    placeAround(s, 15, 22, 2, (x, y) => { for (let k = 0; k < 4; k++) animals.push({ t: 'deer', x: x + R(-1, 1), y: y + R(-1, 1) }); });
    placeAround(s, 13, 18, 1, (x, y) => animals.push({ t: 'boar', x: x + 0.5, y: y + 0.5 }));
    placeAround(s, 15, 20, 1, (x, y) => animals.push({ t: 'boar', x: x + 0.5, y: y + 0.5 }));
  });

  // ---------------------------------------------------------------- forests
  // higher = more forest (threshold is 1.3 - density); Black Forest is meant to be the densest map
  const forestDensity = type === 'black_forest' ? 0.78 : type === 'arabia' ? 0.69 : type === 'oasis' ? 0.7 : 0.64;
  const clearR = type === 'black_forest' ? 15 : 13;
  for (let y = 1; y < S - 1; y++) {
    for (let x = 1; x < S - 1; x++) {
      if (!free(x, y)) continue;
      const f = noise2.fbm(x * 0.08 + 7, y * 0.08 + 3, 4);
      if (f < 1 - forestDensity + 0.3) continue;
      if (distStart(x, y) < clearR) continue;
      putNode('tree', x, y);
    }
  }
  if (type === 'black_forest') {
    // carve lanes between players and to centre so armies can meet
    for (let i = 0; i < starts.length; i++) {
      const a = starts[i];
      carveLane(a.cx, a.cy, c, c);
      const b = starts[(i + 1) % starts.length];
      if (starts.length > 2 || i === 0) carveLane(a.cx, a.cy, b.cx, b.cy);
    }
  }
  if (carved.size) { const kept = nodes.filter((n) => !carved.has(n)); nodes.length = 0; nodes.push(...kept); }
  if (type === 'oasis') {
    // palm ring around oasis
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const d = Math.hypot(x + 0.5 - c, y + 0.5 - c);
      if (d > S * 0.09 && d < S * 0.14 && free(x, y) && rnd() < 0.55) putNode('tree', x, y);
    }
  }
  function carveLane(x0: number, y0: number, x1: number, y1: number) {
    const len = Math.hypot(x1 - x0, y1 - y0);
    for (let t = 0; t <= len; t += 0.5) {
      const px = x0 + ((x1 - x0) * t) / len + Math.sin(t * 0.15) * 3;
      const py = y0 + ((y1 - y0) * t) / len + Math.cos(t * 0.13) * 3;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const x = Math.round(px + dx), y = Math.round(py + dy);
        if (!g.inb(x, y)) continue;
        const i = y * S + x;
        if (used[i] === 1) {
          used[i] = 0;
          const n = nodeAt.get(i);
          if (n && n.t === 'tree') { carved.add(n); nodeAt.delete(i); }
          else if (n) used[i] = 1;
        }
      }
    }
  }

  if (fair && type !== 'black_forest') {
    // wood: a town with little forest around it gets more
    const count = starts.map((s) => nodes.filter((n) => n.t === 'tree' && Math.hypot(n.x - s.cx, n.y - s.cy) < 24).length);
    const mean = count.reduce((a, b) => a + b, 0) / nPlayers;
    starts.forEach((s, i) => {
      for (let k = 0; k < 12 && count[i] < mean * 0.9; k++) {
        call = sharedDist.length;
        if (placeAround(s, 15, 20, 2, (x, y) => clump('tree', x, y, 20), 20)) count[i] += 20;
      }
    });
  }

  // ---------------------------------------------------------------- neutral resources
  /** One spot for every player at the same distance from their town, closer to it than to any other; null if somebody has none. */
  const spotForEach = (dmin: number, clear: number) => {
    const want = R(dmin, S * 0.5), out: [number, number][] = [];
    for (const s of starts) {
      let hit: [number, number] | null = null;
      for (let k = 0; k < 80 && !hit; k++) {
        const ang = rnd() * Math.PI * 2, d = Math.max(dmin, want + R(-2, 2));
        const x = Math.round(s.cx + Math.cos(ang) * d), y = Math.round(s.cy + Math.sin(ang) * d);
        if (x < 6 || y < 6 || x > S - 7 || y > S - 7 || !areaFree(x, y, clear) || g.region[y * S + x] !== g.region[s.cy * S + s.cx]) continue;
        const own = Math.hypot(s.cx - x, s.cy - y);
        if (starts.every((o) => o === s || Math.hypot(o.cx - x, o.cy - y) > own + 4) && !out.some(([ox, oy]) => Math.hypot(ox - x, oy - y) < 8)) hit = [x, y];
      }
      if (!hit) return null;
      out.push(hit);
    }
    return out;
  };
  const extra = Math.round((S * S) / 1600);
  for (let k = 0, placed = 0; fair && k < extra * 6 && placed < extra; k++) {
    const at = spotForEach(22, 2);
    if (!at) continue;
    const t = rnd() < 0.6 ? 'gold' : 'stone', n = RI(4, 6);
    for (const [x, y] of at) clump(t, x, y, n);
    placed += nPlayers;
  }
  for (let k = 0, placed = 0; !fair && k < extra * 20 && placed < extra; k++) {
    const x = RI(6, S - 7), y = RI(6, S - 7);
    if (distStart(x, y) < 22 || !areaFree(x, y, 2)) continue;
    clump(rnd() < 0.6 ? 'gold' : 'stone', x, y, RI(4, 6));
    placed++;
  }
  // relics
  const nRelics = S >= 120 ? 5 : 3;
  for (let k = 0; k < 400 && relics.length < nRelics; k++) {
    const x = RI(5, S - 6), y = RI(5, S - 6);
    if (distStart(x, y) < 25 || !areaFree(x, y, 1)) continue;
    if (relics.some((r) => Math.hypot(r.x - x, r.y - y) < S / 5)) continue;
    used[y * S + x] = 3;
    relics.push({ x: x + 0.5, y: y + 0.5 });
  }
  // extra wildlife
  for (let k = 0, n = 0; k < 200 && n < Math.round(S / 30); k++) {
    const x = RI(5, S - 6), y = RI(5, S - 6);
    if (distStart(x, y) < 24 || !areaFree(x, y, 1)) continue;
    animals.push({ t: 'wolf', x: x + 0.5, y: y + 0.5 });
    n++;
  }
  for (let k = 0, n = 0; fair && k < 60 && n < Math.round(S / 25); k++) {
    const at = spotForEach(22, 2);
    if (!at) continue;
    for (const [x, y] of at) for (let j = 0; j < 3; j++) animals.push({ t: 'deer', x: x + R(-1.5, 1.5), y: y + R(-1.5, 1.5) });
    n += nPlayers;
  }
  for (let k = 0, n = 0; !fair && k < 200 && n < Math.round(S / 25); k++) {
    const x = RI(5, S - 6), y = RI(5, S - 6);
    if (distStart(x, y) < 22 || !areaFree(x, y, 2)) continue;
    for (let j = 0; j < 3; j++) animals.push({ t: 'deer', x: x + R(-1.5, 1.5), y: y + R(-1.5, 1.5) });
    n++;
  }

  // ---------------------------------------------------------------- fish
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      if (g.terrain[i] !== T_WATER) continue;
      const dl = distL[i];
      if (dl === 1 && rnd() < 0.07) nodes.push({ t: 'fish', x, y });
      else if (dl >= 3 && dl <= 9 && rnd() < 0.035) nodes.push({ t: 'fish', x, y });
    }
  }
  // remove overlapping fish
  {
    const seen = new Set<number>();
    for (let k = nodes.length - 1; k >= 0; k--) {
      const n = nodes[k];
      if (n.t !== 'fish') continue;
      let close = false;
      for (const s2 of seen) {
        const sx = s2 % S, sy = (s2 / S) | 0;
        if (Math.abs(sx - n.x) < 2 && Math.abs(sy - n.y) < 2) { close = true; break; }
      }
      if (close) nodes.splice(k, 1);
      else seen.add(n.y * S + n.x);
    }
  }

  // forest floor under trees
  for (const n of nodes) {
    if (n.t === 'tree') {
      const i = n.y * S + n.x;
      if (g.terrain[i] === T_GRASS || g.terrain[i] === T_DIRT) g.terrain[i] = T_FOREST;
    }
  }
  if (type === 'highland') {
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const i = y * S + x;
      if (g.terrain[i] === T_GRASS && tileH[i] > 2.4) g.terrain[i] = T_SNOW;
    }
  }

  // connectivity: make sure all starts share a land region (carve shallows if needed); islands stay apart
  g.computeRegions();
  const r0 = g.region[starts[0].cy * S + starts[0].cx];
  for (let si = 0; si < starts.length; si++) {
    const s = starts[si];
    // islands: only team mates on a shared island get joined, to the first start of their team
    const ai = type === 'islands' ? group.indexOf(group[si]) : 0;
    if (type === 'islands' && ai === si) continue;
    const a = starts[ai];
    if (g.region[s.cy * S + s.cx] === (type === 'islands' ? g.region[a.cy * S + a.cx] : r0)) continue;
    const len = Math.hypot(s.cx - a.cx, s.cy - a.cy);
    for (let t = 0; t <= len; t += 0.5) {
      const x = Math.round(a.cx + ((s.cx - a.cx) * t) / len), y = Math.round(a.cy + ((s.cy - a.cy) * t) / len);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (g.inb(x + dx, y + dy) && g.terrain[(y + dy) * S + x + dx] === T_WATER) g.terrain[(y + dy) * S + x + dx] = T_SHALLOW;
      }
    }
    g.computeRegions();
  }

  return { grid: g, starts, nodes, animals, relics };
}

function smooth(t: number) {
  t = Math.max(0, Math.min(1, t));
  return t * t * (3 - 2 * t);
}

function bfsDist(g: Grid, isSource: (i: number) => boolean): Int32Array {
  const S = g.size, n = S * S;
  const d = new Int32Array(n).fill(9999);
  const q = new Int32Array(n);
  let qh = 0, qt = 0;
  for (let i = 0; i < n; i++) if (isSource(i)) { d[i] = 0; q[qt++] = i; }
  while (qh < qt) {
    const c = q[qh++];
    const cx = c % S, cy = (c / S) | 0;
    for (let k = 0; k < 4; k++) {
      const nx = cx + [1, -1, 0, 0][k], ny = cy + [0, 0, 1, -1][k];
      if (nx < 0 || ny < 0 || nx >= S || ny >= S) continue;
      const ni = ny * S + nx;
      if (d[ni] > d[c] + 1) { d[ni] = d[c] + 1; q[qt++] = ni; }
    }
  }
  return d;
}

/** Straight-line distance to the nearest source tile (each tile takes over the best source of its neighbours). */
function nearestDist(g: Grid, isSource: (i: number) => boolean): Float32Array {
  const S = g.size, d = new Float32Array(S * S).fill(9999), src = new Int32Array(S * S);
  const q: number[] = [];
  for (let i = 0; i < S * S; i++) if (isSource(i)) { d[i] = 0; src[i] = i; q.push(i); }
  for (let k = 0; k < q.length; k++) {
    const c = q[k], cx = c % S, cy = (c / S) | 0, sx = src[c] % S, sy = (src[c] / S) | 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = cx + dx, ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= S || ny >= S) continue;
      const v = Math.hypot(nx - sx, ny - sy), ni = ny * S + nx;
      if (v < d[ni] - 1e-3) { d[ni] = v; src[ni] = src[c]; q.push(ni); }
    }
  }
  return d;
}

export { T_DIRT, T_FOREST, T_GRASS, T_SAND, T_SHALLOW, T_SNOW, T_WATER };
