// Repair crew self-check: node --import tsx scripts/crewtest.ts
import { Game } from '../src/sim/game';
import { buildingStats, unitStats } from '../src/sim/stats';
const g = new Game({ mapType: 'arabia', mapSize: 96, startRes: 'standard', startAge: 1, popCap: 200, victory: 'standard', reveal: 'normal', speed: 1, seed: 5,
  players: [{ civ: 'britons', human: true, team: 1, diff: 1, color: 1, name: 'A' }, { civ: 'franks', human: false, team: 2, diff: 0, color: 2, name: 'B' }] } as never);
const me = g.human, p = g.players[me];
const tc = [...g.buildings.values()].find((b) => b.o === me && b.t === 'town_center')!;
const max = buildingStats(p, tc.t).hp;
const vil = [...g.units.values()].find((u) => u.o === me && u.t === 'villager')!;
let fails = 0;
const check = (ok: boolean, msg: string) => { console.log(ok ? 'PASS' : 'FAIL', msg); if (!ok) fails++; };
tc.hp = max * 0.5;
const wood0 = p.res.wood, stone0 = p.res.stone;
g.cmdRepairCrew(me, [vil.id]);
check(!!vil.crew && vil.task?.k === 'repair' && vil.task.id === tc.id, 'crew villager heads to the damaged town centre');
for (let i = 0; i < 6000 && tc.hp < max; i++) g.tick();
check(tc.hp >= max - 0.01, `town centre repaired (${Math.round(tc.hp)}/${max})`);
check(p.res.wood < wood0 || p.res.stone < stone0, 'repair cost resources');
for (let i = 0; i < 30; i++) g.tick();
check(!!vil.crew && !vil.task, 'crew villager waits idle when nothing is damaged');
tc.hp = max * 0.8;
for (let i = 0; i < 20; i++) g.tick();
check(vil.task?.k === 'repair', 'crew villager returns to work when a building gets damaged');
g.cmdMove(me, [vil.id], vil.x + 3, vil.y);
check(!vil.crew && vil.task?.k === 'move', 'a move order ends crew duty');
g.cmdRepairCrew(me, [vil.id]); g.cmdRepairCrew(me, [vil.id]);
check(!vil.crew, 'pressing twice switches crew off');
p.res.wood = 0; p.res.stone = 0; tc.hp = max * 0.5; g.cmdRepairCrew(me, [vil.id]);
check(!!vil.crew && !vil.task, 'without resources the crew villager waits');
// a building the villager could not reach (it gave up while we could pay) is skipped for a while
p.res.wood = 500; p.res.stone = 500;
const house = g.addBuilding('house', me, tc.x - 5, tc.y - 5, true);
house.hp = 10; tc.hp = max * 0.5;
if (vil.crew) g.cmdRepairCrew(me, [vil.id]); // off
g.cmdRepairCrew(me, [vil.id]); // on again
const first = vil.task?.id;
g.cmdStop(me, [vil.id]); vil.crew = true; vil.crewLast = first; // as if the walk there had failed
for (let i = 0; i < 20; i++) g.tick();
check(!!vil.task && vil.task.id !== first && !!vil.crewSkip?.[first!], 'an unreachable building is skipped and the next one repaired');
// villagers repair siege weapons, for half the price of a new one
{
  const all = { food: 1000, wood: 1000, gold: 1000, stone: 1000 };
  const idle = () => { if (vil.crew) g.cmdRepairCrew(me, [vil.id]); g.cmdStop(me, [vil.id]); };
  const until = (f: () => boolean, n = 8000) => { for (let i = 0; i < n && !f(); i++) g.tick(); return f(); };
  idle(); tc.hp = max; house.hp = buildingStats(p, 'house').hp;
  const ram = g.spawnUnit('battering_ram', me, vil.x + 4, vil.y), full = unitStats(p, ram.t).hp;
  p.res = { ...all }; ram.hp = full - 100;
  g.cmdTarget(me, [vil.id], ram.id);
  check(vil.task?.k === 'repair' && vil.task.id === ram.id, 'a villager sent to a damaged ram repairs it');
  check(until(() => ram.hp >= full) && until(() => !vil.task, 5), 'the ram is as good as new and the villager is done');
  const share = 100 / full * 0.5;
  check(Math.abs(1000 - p.res.wood - 160 * share) < 0.5 && Math.abs(1000 - p.res.gold - 75 * share) < 0.5 && p.res.food === 1000, `it cost half the price of what was missing (${(1000 - p.res.wood).toFixed(1)} wood, ${(1000 - p.res.gold).toFixed(1)} gold)`);
  ram.hp = full - 100; p.res.gold = 0;
  g.cmdTarget(me, [vil.id], ram.id);
  until(() => !vil.task);
  check(!vil.task && ram.hp === full - 100, 'without gold there is no repair');
  p.res = { ...all };
  g.cmdTarget(me, [vil.id], ram.id);
  until(() => ram.hp > full - 95);
  g.cmdMove(me, [ram.id], ram.x + 6, ram.y);
  check(until(() => ram.hp >= full), 'the villager follows a ram that drives on');
  const man = g.spawnUnit('militia', me, vil.x + 2, vil.y); man.hp = 5;
  g.cmdTarget(me, [vil.id], man.id);
  check(vil.task?.k !== 'repair', 'soldiers cannot be repaired');
  const foe = g.spawnUnit('battering_ram', 2, vil.x + 3, vil.y); foe.hp = 20;
  g.cmdTarget(me, [vil.id], foe.id);
  check(vil.task?.k !== 'repair', 'nor can enemy rams');
}
process.exit(fails ? 1 : 0);
