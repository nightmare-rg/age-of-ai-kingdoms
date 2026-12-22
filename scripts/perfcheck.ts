/** Checks for the work done per tick and per frame: path searches to blocked places stay cheap. */
import assert from 'node:assert/strict';
import { Game, TICK } from '../src/sim/game';
import { findPath, rectDist, type Goal } from '../src/sim/grid';
import type { Settings } from '../src/sim/types';

const settings = (mapSize = 120): Settings => ({
  mapType: 'arabia', mapSize, startRes: 'high', startAge: 3, popCap: 200, victory: 'standard', reveal: 'all', speed: 1, seed: 42,
  players: [
    { civ: 'franks', human: true, team: 0, diff: 1, color: 1, name: 'You' },
    { civ: 'britons', human: false, team: 0, diff: 2, color: 2, name: 'Enemy' },
  ],
});
let checks = 0;
const ok = (cond: unknown, msg: string) => { assert(cond, msg); checks++; };

// 1. Marching on a building (its centre is blocked): the closest free tile, without scanning the whole map
{
  const g = new Game(settings()); g.ais = [];
  const [mine, foe] = [1, 2].map((o) => [...g.buildings.values()].find((b) => b.o === o && b.t === 'town_center')!);
  const [tx, ty] = g.bcenter(foe);
  const goal: Goal = { x0: tx, y0: ty, x1: tx, y1: ty, range: 0.15 };
  const sx = mine.x - 1.5, sy = mine.y - 1.5;
  const allied = g.alliedFn(1);
  // every tile a unit can walk to from the start (the slow, obviously correct answer)
  const S = g.grid.size, seen = new Set([Math.floor(sy) * S + Math.floor(sx)]), q = [...seen];
  for (let h = 0; h < q.length; h++) for (const d of [1, -1, S, -S]) {
    const n = q[h] + d;
    if (n < 0 || n >= S * S || Math.abs((n % S) - (q[h] % S)) > 1 || seen.has(n) || !g.grid.landOk(n, allied)) continue;
    seen.add(n); q.push(n);
  }
  const closest = Math.min(...q.map((i) => rectDist((i % S) + 0.5, Math.floor(i / S) + 0.5, goal)));
  const r = findPath(g.grid, sx, sy, goal, false, allied);
  const end = rectDist(r.pts[r.pts.length - 2], r.pts[r.pts.length - 1], goal);
  ok(!r.reached, 'The middle of a town centre is not reachable');
  ok(Math.abs(end - closest) < 1e-6, `The path ends on the closest free tile (${end.toFixed(2)} instead of ${closest.toFixed(2)})`);
  ok(r.cost < 5000, `The search stops when it gets there (${r.cost} tiles looked at)`);
}

// 2. A click anywhere on open ground (not just on a tile centre) is a normal, cheap, reached goal
{
  const g = new Game(settings()); g.ais = [];
  const tc = [...g.buildings.values()].find((b) => b.o === 1 && b.t === 'town_center')!;
  let n = 0, worst = 0;
  for (let i = 0; i < 40; i++) {
    const x = tc.x - 8 + (i % 8) * 2.37, y = tc.y - 8 + Math.floor(i / 8) * 3.41;
    if (!g.grid.passable(x, y, false, g.alliedFn(1))) continue;
    const r = findPath(g.grid, tc.x - 1.5, tc.y - 1.5, { x0: x, y0: y, x1: x, y1: y, range: 0.15 }, false, g.alliedFn(1));
    if (!r.reached) continue; // fenced in by trees
    n++; worst = Math.max(worst, r.cost);
  }
  ok(n >= 25, `Free ground can be reached (${n} spots)`);
  ok(worst < 1500, `Looking at no more tiles than needed (${worst})`);
  const v = g.spawnUnit('villager', 1, tc.x - 1.5, tc.y - 1.5);
  const [x, y] = [tc.x - 3.2, tc.y - 2.9];
  g.cmdMove(1, [v.id], x, y);
  for (let i = 0; i < 8 / TICK; i++) g.tick();
  ok(Math.hypot(v.x - x, v.y - y) < 0.3, `The villager stands where it was sent (${Math.hypot(v.x - x, v.y - y).toFixed(2)} tiles off)`);
}

// 3. A carcass in the corner of a tile: no tile centre is in reach, the villager still harvests it
{
  const g = new Game(settings()); g.ais = [];
  const tc = [...g.buildings.values()].find((b) => b.o === 1 && b.t === 'town_center')!;
  const deer = g.spawnUnit('deer', 0, tc.x - 3 + 0.01, tc.y - 3 + 0.01);
  deer.dead = 0.1; deer.hp = 0; deer.food = 140;
  const v = g.spawnUnit('villager', 1, tc.x - 1.5, tc.y - 1.5);
  g.cmdTarget(1, [v.id], deer.id);
  let worked = 0;
  for (let i = 0; i < 20 / TICK; i++) { g.tick(); if (v.anim === 'work') worked++; }
  ok(worked * TICK > 8, `The villager harvests it (${(worked * TICK).toFixed(1)} of 20 s)`);
}

// 4. A save of the biggest map: the browser keeps about 5 million characters for the autosave and three slots together
{
  const g = new Game(settings(512)); g.ais = [];
  [...g.nodes.values()].slice(0, 500).forEach((n, i) => { n.amt -= i * 0.37; n.seen |= i % 7; });
  const save = g.save(), json = JSON.stringify(save);
  ok(json.length < 1.2e6, `Four saves of a 512 map fit (${(json.length / 1e6).toFixed(2)} million characters each)`);
  const nodes = [...g.nodes.values()];
  assert.deepEqual([...new Game(save.settings, JSON.parse(json)).nodes.values()], nodes); checks++;
  // saves written before the short form still load
  assert.deepEqual([...new Game(save.settings, JSON.parse(JSON.stringify({ ...save, nodes }))).nodes.values()], nodes); checks++;
}

// 5. Two ships meet head-on: they pass each other instead of pushing back and forth for minutes
{
  const g = new Game({ ...settings(), mapType: 'islands' }); g.ais = [];
  const open = (x: number, y: number) => [-1, 0, 1].every((dx) => Array.from({ length: 9 }, (_, i) => g.grid.passable(x + dx + 0.5, y + i + 0.5, true)).every(Boolean));
  let at: [number, number] | null = null;
  for (let y = 5; y < 105 && !at; y++) for (let x = 5; x < 110 && !at; x++) if (open(x, y)) at = [x + 0.5, y + 0.5];
  const [x, y] = at!;
  const a = g.spawnUnit('fishing_ship', 1, x, y), b = g.spawnUnit('fishing_ship', 1, x, y + 8);
  g.cmdMove(1, [a.id], x, y + 8); g.cmdMove(1, [b.id], x, y);
  for (let i = 0; i < 20 / TICK; i++) g.tick();
  ok(Math.hypot(a.x - x, a.y - y - 8) < 1 && Math.hypot(b.x - x, b.y - y) < 1, `Both ships arrive (${a.y.toFixed(1)} and ${b.y.toFixed(1)}, meant ${y + 8} and ${y})`);
}

console.log(`Performance checks passed (${checks}).`);
