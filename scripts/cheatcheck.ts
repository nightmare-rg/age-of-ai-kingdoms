/** Checks the 'einstein' cheat: every technology of the own civilization and the last age, at once. */
import assert from 'node:assert/strict';
import { Game } from '../src/sim/game';
import { unitStats, buildingStats } from '../src/sim/stats';
import { AGE_NAMES, CIVS, TECHS, TECH_BY_ID, type CivId } from '../src/data/defs';
import type { Settings } from '../src/sim/types';

const settings = (civ: CivId, startAge: number): Settings => ({
  mapType: 'arabia', mapSize: 120, startRes: 'high', startAge, popCap: 200, victory: 'standard', reveal: 'normal', speed: 1, seed: 42,
  players: [
    { civ, human: true, team: 0, diff: 1, color: 1, name: 'You' },
    { civ: 'britons', human: false, team: 0, diff: 2, color: 2, name: 'Enemy' },
  ],
});
const last = AGE_NAMES.length - 1;
let checks = 0;
const ok = (cond: unknown, msg: string) => { assert(cond, msg); checks++; };

for (const civ of Object.keys(CIVS) as CivId[]) for (const startAge of [1, 3, last]) {
  const tag = `${civ}, start age ${startAge}`;
  const g = new Game(settings(civ, startAge));
  g.ais = [];
  const me = g.human, p = g.players[me], foe = g.players[2];
  const foeTechs = foe.techs.length;
  const tc = [...g.buildings.values()].find((b) => b.o === me && b.t === 'town_center')!;
  const [cx, cy] = g.bcenter(tc);
  const man = g.spawnUnit('militia', me, cx + 4, cy);
  man.hp = unitStats(p, 'militia').hp / 2;
  // one research is already running and paid for
  const food = p.res.food, gold = p.res.gold;
  if (!p.techs.includes('loom')) ok(g.cmdResearch(me, tc.id, 'loom'), `${tag}: Loom queued`);
  g.events = [];

  ok(g.cheat(me, ' Einstein ') === 'Everything researched', `${tag}: code accepted`);
  ok(p.age === last, `${tag}: last age reached`);
  const missing = TECHS.filter((t) => (!t.civ || t.civ === civ) && !(t.isAge && t.isAge <= startAge) && !p.techs.includes(t.id));
  ok(!missing.length, `${tag}: nothing missing (${missing.map((t) => t.id)})`);
  ok(new Set(p.techs).size === p.techs.length, `${tag}: nothing researched twice`);
  ok(p.techs.every((id) => !TECH_BY_ID[id].civ || TECH_BY_ID[id].civ === civ), `${tag}: no foreign unique technology`);
  ok(!tc.q.length && p.res.food === food && p.res.gold === gold, `${tag}: running research refunded`);
  ok(!g.techsAt(tc).length, `${tag}: Town Center offers no more research`);
  ok(!TECHS.some((t) => t.upgrade?.[0] === man.t), `${tag}: militia is at the end of its line (${man.t})`);
  const max = unitStats(p, man.t).hp;
  ok(man.hp >= max / 2 - 1e-6 && man.hp < max, `${tag}: wounded unit stays wounded (${man.hp}/${max})`);
  ok(Math.abs(tc.hp - buildingStats(p, 'town_center').hp) < 1e-6, `${tag}: Town Center at full health`);
  ok(g.events.length === (startAge < last ? 1 : 0), `${tag}: no flood of messages (${g.events.length})`);
  ok(foe.techs.length === foeTechs && foe.age === startAge, `${tag}: opponent unchanged`);

  const n = p.techs.length;
  g.cheat(me, 'einstein');
  ok(p.techs.length === n, `${tag}: second use changes nothing`);
  for (let i = 0; i < 100; i++) g.tick();
  const back = new Game(g.settings, JSON.parse(JSON.stringify(g.save())));
  ok(back.players[me].age === last && back.players[me].techs.length === n, `${tag}: survives save and load`);
}
console.log(`Cheat checks passed (${checks}).`);
