// Repair crew self-check: node --import tsx scripts/crewtest.ts
import { Game } from '../src/sim/game';
import { buildingStats } from '../src/sim/stats';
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
process.exit(fails ? 1 : 0);
