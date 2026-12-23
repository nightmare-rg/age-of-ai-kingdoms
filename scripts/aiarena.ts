/** Plays the AI against an older version of itself: node --import tsx scripts/aiarena.ts [git ref] [seeds] [diff] [mapType] [players per team] [minutes]
 *  Both sides get the same difficulty and civilisation; every seed is played twice with swapped places. */
import { execFileSync } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { AIController } from '../src/sim/ai';
import { Game, RELIC_TIME, WONDER_TIME } from '../src/sim/game';
import type { CivId } from '../src/data/defs';
import type { Settings } from '../src/sim/types';

const [ref = 'main', seeds = '10', diff = '2', mapType = 'arabia', size = '1', minutes = '60'] = process.argv.slice(2);
const file = fileURLToPath(new URL(`../src/sim/.ai-old-${process.pid}.ts`, import.meta.url));
writeFileSync(file, execFileSync('git', ['show', `${ref}:src/sim/ai.ts`]));
let Old: typeof AIController;
try { Old = (await import(file)).AIController; } finally { rmSync(file); }

console.warn = (...a) => { console.error(...a); process.exit(1); }; // 'AI error'
const CIVS: CivId[] = ['franks', 'britons', 'teutons', 'mongols', 'byzantines', 'japanese', 'vikings', 'saracens', 'persians', 'chinese'];
const n = +size;
const sum = { win: 0, loss: 0, draw: 0, time: 0 };
const total = [0, 1].map(() => ({ kills: 0, losses: 0, razed: 0, wonders: 0, ages: [0, 0, 0, 0, 0, 0], reached: [0, 0, 0, 0, 0, 0] }));
for (let seed = 1; seed <= +seeds; seed++) for (const newFirst of [true, false]) {
  const players: Settings['players'] = Array.from({ length: n * 2 }, (_, i) => ({ civ: CIVS[(seed + (i >> 1)) % CIVS.length], human: false, team: (i % 2) + 1, diff: +diff, color: i + 1, name: `P${i + 1}` }));
  const g = new Game({ mapType: mapType as Settings['mapType'], mapSize: 120 + n * 20, startRes: 'standard', startAge: 1, popCap: 150, victory: 'standard', reveal: 'normal', speed: 1, seed, multiplayer: true, coastalStarts: true, evenIslands: true, players });
  const isNew = (id: number) => (g.players[id].team === 1) === newFirst;
  g.ais = g.ais.map((a) => (isNew(a.id) ? a : new Old(g, a.id)));
  // the AI before the fog of war knew the whole map: let it keep that
  if (!Old.prototype.hasOwnProperty('look')) for (const a of g.ais) if (!isNew(a.id)) { g.exploredOf(a.id)!.fill(1); g.aiSight.set(a.id, new Uint8Array(g.grid.size ** 2).fill(1)); }
  while (!g.over && g.time < +minutes * 60) { g.tick(); g.events.length = 0; }
  const res = !g.over || g.winner <= 0 ? 'draw' : isNew(g.winner) ? 'win' : 'loss';
  sum[res]++;
  sum.time += g.time;
  for (const p of g.players) if (p.id) p.stats.ageT.forEach((t, a) => { if (t) { total[isNew(p.id) ? 0 : 1].ages[a] += t / 60; total[isNew(p.id) ? 0 : 1].reached[a]++; } });
  for (const b of g.buildings.values()) if (b.t === 'wonder') total[isNew(b.o) ? 0 : 1].wonders++;
  for (const p of g.players) if (p.id) for (const k of ['kills', 'losses', 'razed'] as const) total[isNew(p.id) ? 0 : 1][k] += p.stats[k];
  console.log(`seed ${seed} ${newFirst ? 'new first' : 'old first'} ${players[0].civ}: ${res}${!g.over ? '' : g.relicT >= RELIC_TIME ? ' (relics)' : [...g.wonderT.values()].some((t) => t >= WONDER_TIME) ? ' (wonder)' : ''} after ${(g.time / 60).toFixed(0)} min`);
}
console.log(`new AI against ${ref}: ${sum.win} won, ${sum.loss} lost, ${sum.draw} undecided, ${(sum.time / 60 / (sum.win + sum.loss + sum.draw)).toFixed(0)} min on average`);
for (const [i, t] of total.entries()) {
  const ages = [2, 3, 4, 5].map((a) => (t.reached[a] ? `${(t.ages[a] / t.reached[a]).toFixed(0)} min (${t.reached[a]})` : '-')).join(', ');
  console.log(`${i ? 'old' : 'new'}: kills ${t.kills}, losses ${t.losses}, razed ${t.razed}, wonders ${t.wonders}, ages II to V after ${ages}`);
}
