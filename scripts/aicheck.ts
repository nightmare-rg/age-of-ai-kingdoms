/** Computer opponents: fog of war, scouting, target choice, retreat, fortress, Wonder, allies: node --import tsx scripts/aicheck.ts */
import assert from 'node:assert/strict';
import { WONDER_FROM, type AIController } from '../src/sim/ai';
import { nearestFree } from '../src/sim/grid';
import { Game, RELIC_TIME, TICK, WONDER_TIME } from '../src/sim/game';
import { TECHS, unitDef, type UnitKey } from '../src/data/defs';
import { unitStats } from '../src/sim/stats';
import type { Settings, Unit } from '../src/sim/types';

console.warn = (...a) => { throw new Error(a.join(' ')); }; // the AI reports its own errors as warnings
let checks = 0;
const ok = (c: unknown, m: string) => { assert(c, m); checks++; };
const eq = (a: unknown, b: unknown, m: string) => { assert.deepEqual(a, b, m); checks++; };
type P = Settings['players'][number];
const P = (name: string, human: boolean, team = 0, over: Partial<P> = {}): P => ({ civ: 'franks', human, team, diff: 2, color: 1, name, ...over });
const make = (players: P[], over: Partial<Settings> = {}) => new Game({
  mapType: 'arabia', mapSize: 120, startRes: 'standard', startAge: 1, popCap: 200, victory: 'standard', reveal: 'normal', speed: 1, seed: 7, multiplayer: true, ...over, players: players.map((p, i) => ({ ...p, color: i + 1 })),
});
const run = (g: Game, s: number) => { for (let i = 0; i < s / TICK; i++) g.tick(); };
const until = (g: Game, f: () => boolean, max: number) => { for (let i = 0; i < max / TICK; i++) { if (f()) return true; g.tick(); } return false; };
const ai = (g: Game, id: number) => g.ais.find((a) => a.id === id)!;
/** Reach into the controller: private members are what is being tested here. */
const inner = (a: AIController) => a as unknown as { foes: Unit[]; foeBlds: { o: number }[]; snapshot(): void; chooseTarget(us: Unit[]): boolean; soldiers(): Unit[] };
const tcOf = (g: Game, o: number) => g.bcenter([...g.buildings.values()].find((b) => b.o === o && b.t === 'town_center')!);
const army = (g: Game, o: number, t: UnitKey, n: number, [x, y]: [number, number]) => Array.from({ length: n }, (_, i) => g.spawnUnit(t, o, x + 3 + (i % 5) * 0.7, y + 3 + Math.floor(i / 5) * 0.7));
const msgs = (g: Game, to: number) => g.events.filter((e) => e.k === 'msg' && e.to === to).map((e) => e.text!);
const show = (g: Game, o: number, [x, y]: [number, number], r = 12) => {
  const exp = g.exploredOf(o)!, S = g.grid.size;
  for (let yy = Math.floor(y - r); yy < y + r; yy++) for (let xx = Math.floor(x - r); xx < x + r; xx++) if (g.grid.inb(xx, yy)) exp[yy * S + xx] = 1;
  for (const b of g.buildings.values()) if (Math.hypot(b.x - x, b.y - y) < r) b.seen |= 1 << o;
};

/** Free ground for a Wonder near a person's town. */
const spotNear = (g: Game, [x, y]: [number, number]): [number, number] => {
  for (let r = 7; r < 24; r++) for (let k = 0; k < 32; k++) {
    const sx = Math.floor(x + Math.cos(k * Math.PI / 16) * r), sy = Math.floor(y + Math.sin(k * Math.PI / 16) * r);
    let free = true;
    for (let j = -1; j < 6; j++) for (let i = -1; i < 6; i++) free &&= g.grid.inb(sx + i, sy + j) && !g.grid.occ[(sy + j) * g.grid.size + sx + i] && g.grid.passable(sx + i, sy + j, false);
    if (free) return [sx, sy];
  }
  throw new Error('no room for a Wonder');
};

// 1. Same fog as for people: nothing known about the enemy at the start, he has to be found by a scout
{
  const g = make([P('Ann', true), P('Bot', false)]);
  const a = ai(g, 2);
  run(g, 3);
  const enemyTc = [...g.buildings.values()].find((b) => b.o === 1 && b.t === 'town_center')!;
  ok(!g.aiKnows(2, enemyTc) && !inner(a).foeBlds.length && a.s.enemy === 0, 'the enemy town is unknown at first');
  const known = g.exploredOf(2)!.reduce((n, v) => n + v, 0) / g.grid.size ** 2;
  ok(known > 0 && known < 0.06, `only the start area is explored (${(known * 100).toFixed(1)} %)`);
  eq(known > 0.5 * g.explored.reduce((n, v) => n + v, 0) / g.grid.size ** 2, true, 'as much as a person sees');
  const [x, y] = tcOf(g, 1);
  ok(!g.canPlace(2, 'house', Math.floor(x) + 8, Math.floor(y) + 8), 'no building on unexplored ground');
  eq(g.findResource(2, 'wood', x, y, 20), null, 'no resources on unexplored ground');
  ok(g.findResource(1, 'wood', x, y, 20), '(a person finds wood there)');
  ok([...g.units.values()].some((u) => u.o === 2 && u.t === 'scout_cavalry' && u.task), 'the scout rides out right away');
  ok(until(g, () => g.aiKnows(2, enemyTc), 900), 'the scout finds the enemy town within 15 minutes');
  ok(g.time > 60, 'but not at once');
  const k = g.spawnUnit('knight', 1, x, y);
  a.tick(9); // looks around
  if (!g.units.get(k.id)!.inside) eq(inner(a).foes.includes(k), !!g.aiSight.get(2)![Math.floor(y) * g.grid.size + Math.floor(x)], 'troops are only known while in sight');
  // revealed map: everybody knows it
  const r = make([P('Ann', true), P('Bot', false)], { reveal: 'all' });
  run(r, 3);
  ok(inner(ai(r, 2)).foeBlds.length > 0, 'with a revealed map the AI knows it too');
}

// 2. Compare forces, learn from defeats, pick the weaker enemy
{
  const g = make([P('Weak', true), P('Bot', false), P('Strong', true)], { startAge: 3 });
  const a = ai(g, 2), i = inner(a);
  for (const o of [1, 3]) show(g, 2, tcOf(g, o));
  g.time = 1500;
  const mine = army(g, 2, 'knight', 12, tcOf(g, 2));
  a.s.seenT = { 1: 1500, 3: 1500 };
  a.s.waitT = 1; // waited long enough to dare
  i.snapshot();
  ok(i.chooseTarget(mine), 'attacks when it can win');
  const first = a.s.enemy, other = first === 1 ? 3 : 1;
  a.s.learned = { [first]: { p: 5000, t: g.time } };
  a.s.waitT = 1;
  ok(i.chooseTarget(mine) && a.s.enemy === other, 'beaten by one enemy, it goes for the other');
  a.s.learned = { 1: { p: 5000, t: g.time }, 3: { p: 5000, t: g.time } };
  a.s.waitT = 0;
  ok(!i.chooseTarget(mine), 'waits when nobody can be beaten');
  g.time += 1000;
  a.s.seenT = { 1: g.time, 3: g.time }; a.s.waitT = 1;
  ok(i.chooseTarget(mine), 'a lesson wears off after a while');
}

// 3. A lost battle: the attackers turn back before they are wiped out
{
  const g = make([P('Ann', true), P('Bot', false)], { startAge: 3 });
  const a = ai(g, 2), at = tcOf(g, 1);
  g.time = 1500; show(g, 2, at);
  const raid = army(g, 2, 'spearman', 12, [at[0] + 6, at[1] + 6]);
  army(g, 1, 'champion', 25, at);
  Object.assign(a.s, { attacking: true, enemy: 1, wave: 1, launchSize: 12, launchPower: 100, force: raid.map((u) => u.id) });
  ok(until(g, () => !a.s.attacking, 40), 'retreats');
  ok(a.s.learned[1]?.p > 120, 'and remembers how strong the enemy was');
}

// 4. Fortress: ring of walls with gates, nobody locked in, towers
{
  const g = make([P('Foe', false), P('Bot', false)], { popCap: 150 });
  const built = new Set<string>(); // the other side may tear them down again
  for (let k = 0; k < 240; k++) { run(g, 10); for (const b of g.buildings.values()) if (b.o === 2 && b.done) built.add(b.t); }
  const c: Record<string, number> = {};
  for (const b of g.buildings.values()) if (b.o === 2 && b.done) c[b.t] = (c[b.t] ?? 0) + 1;
  const gates = (c.gate ?? 0) + (c.palisade_gate ?? 0), walls = (c.stone_wall ?? 0) + (c.palisade_wall ?? 0);
  ok(gates >= 4 && walls >= 40, `walls (${walls}) with gates (${gates})`);
  ok(built.has('watch_tower') && built.has('castle'), `tower and castle (${JSON.stringify(c)})`);
  const w = ai(g, 2).s.wall!, S = g.grid.size;
  let open = 0;
  for (let k = -w.r; k <= w.r; k++) for (const [x, y] of [[w.x + k, w.y - w.r], [w.x + k, w.y + w.r], [w.x - w.r, w.y + k], [w.x + w.r, w.y + k]]) if (g.grid.inb(x, y) && g.grid.landOk(y * S + x)) open++;
  ok(open <= 12, `the ring is closed but for ${open} tiles`);
  const vils = [...g.units.values()].filter((u) => u.o === 2 && u.t === 'villager' && u.dead === undefined);
  ok(vils.filter((u) => !u.task && !u.inside).length < vils.length * 0.2, 'villagers keep working');
}

// 5. A Wonder: only in the Industrial Age, not before 90 minutes, and it has to stand for 30
{
  eq([WONDER_FROM, WONDER_TIME], [90 * 60, 30 * 60], 'times');
  const g = make([P('Ann', true), P('Bot', false)], { startAge: 6, startRes: 'high' });
  const a = ai(g, 2);
  show(g, 2, tcOf(g, 2), 26);
  g.addBuilding('castle', 2, ...(a.findSpot('castle', ...tcOf(g, 2), 7, 20)!), true);
  for (let k = 0; k < 40; k++) g.spawnUnit('villager', 2, ...tcOf(g, 2));
  [...g.buildings.values()].find((b) => b.o === 1)!.hp = 1e9; // or it simply conquers the idle player first
  const rich = () => { g.players[2].res = { food: 6000, wood: 6000, gold: 6000, stone: 6000 }; };
  const wonder = () => [...g.buildings.values()].find((b) => b.t === 'wonder');
  for (const p of [g.players[1], g.players[2]]) {
    p.res = { food: 6000, wood: 6000, gold: 6000, stone: 6000 };
    p.age = 5;
    eq(g.buildBlock(p.id, 'wonder'), 'Requires Industrial Age', `${p.name}: no Wonder in the Renaissance`);
    p.age = 6;
    eq(g.buildBlock(p.id, 'wonder'), null, `${p.name}: a Wonder in the Industrial Age`);
  }
  g.time = WONDER_FROM - 120; rich();
  run(g, 60);
  ok(!wonder(), 'no Wonder before 90 minutes, however rich');
  ok(until(g, () => { if (g.tickCount % 50 === 0) rich(); return !!wonder()?.done; }, 1500), 'later it builds one');
  g.ais = [];
  const done = g.time;
  for (const u of [...g.units.values()]) if (u.o === 1 && u.t !== 'villager') g.units.delete(u.id);
  ok(until(g, () => g.over, WONDER_TIME + 60) && g.time - done >= WONDER_TIME - 5, 'and wins half an hour later');
}

// 5a. At most five siege weapons at a time (three before the Imperial Age), however many workshops and resources
for (const [startAge, cap] of [[3, 3], [4, 5], [6, 5]]) {
  const g = make([P('Ann', true), P('Bot', false)], { startAge, startRes: 'high' });
  const a = ai(g, 2);
  show(g, 2, tcOf(g, 2), 40);
  for (const u of [...g.units.values()]) if (u.o === 1 && u.t !== 'villager') g.units.delete(u.id);
  for (let k = 0; k < 2; k++) g.addBuilding('siege_workshop', 2, ...(a.findSpot('siege_workshop', ...tcOf(g, 2), 7, 30)!), true);
  for (let k = 0; k < 12; k++) g.addBuilding('house', 2, ...(a.findSpot('house', ...tcOf(g, 2), 7, 40)!), true);
  const siege = (t: UnitKey) => unitDef(t).cls.includes('siege');
  const count = () => [...g.units.values()].filter((u) => u.o === 2 && u.dead === undefined && siege(u.t)).length
    + [...g.buildings.values()].filter((b) => b.o === 2).reduce((n, b) => n + b.q.filter((q) => q.u && siege(q.u)).length, 0);
  let most = 0;
  until(g, () => { g.players[2].res = { food: 6000, wood: 6000, gold: 6000, stone: 6000 }; g.players[2].age = startAge; most = Math.max(most, count()); return false; }, 400);
  eq(most, cap, `age ${startAge}: siege weapons at most`);
}

// 5aa. A villager repairs damaged siege weapons at home
{
  const g = make([P('Ann', true), P('Bot', false)], { startAge: 3, startRes: 'high' });
  const [x, y] = tcOf(g, 2);
  const [fx, fy] = nearestFree(g.grid, x + 6, y + 6, false, 8)!;
  const ram = g.spawnUnit('battering_ram', 2, fx, fy), full = ram.hp;
  ram.hp = 40;
  ok(until(g, () => { g.players[2].res = { food: 3000, wood: 3000, gold: 3000, stone: 3000 }; return ram.hp >= full * 0.75; }, 300), 'the AI repairs a damaged ram at home');
}

// 5b. All relics have to stay in one player's Monasteries for 15 minutes; losing one starts the time over
{
  eq(RELIC_TIME, 15 * 60, 'relic time');
  const g = make([P('Ann', true), P('Eve', true)], { startAge: 3 });
  const [x, y] = tcOf(g, 1);
  const store = () => {
    const m = g.addBuilding('monastery', 1, Math.floor(x) + 6, Math.floor(y) + 6, true);
    for (const r of g.relics.values()) { r.mon = m.id; m.relics!.push(r.id); }
    return m;
  };
  const first = store();
  run(g, RELIC_TIME - 60);
  ok(!g.over && g.relicHolder === 1, 'no relic victory after 14 minutes');
  g.destroyBuilding(first, 2);
  run(g, 2);
  eq([g.relicHolder, g.relicT], [0, 0], 'a lost Monastery starts the time over');
  store();
  const from = g.time;
  ok(until(g, () => g.over, RELIC_TIME + 60) && g.winner === 1 && Math.abs(g.time - from - RELIC_TIME) < 3, 'all relics win after 15 minutes');
}

// 6. Allies: help, messages, traders with escort, market
{
  const g = make([P('Ann', true, 1), P('Bot', false, 1), P('Eve', true, 2)], { startAge: 3, startRes: 'high', seed: 11 });
  const a = ai(g, 2), home = tcOf(g, 2), ann = tcOf(g, 1);
  run(g, 5);
  army(g, 2, 'knight', 14, home);
  army(g, 3, 'spearman', 6, ann);
  g.events = [];
  ok(until(g, () => a.s.help === 1, 20), 'an attacked ally gets help');
  ok(msgs(g, 1).some((t) => t.includes('on its way to help you')), 'and is told so');
  ok(until(g, () => ![...g.units.values()].some((u) => u.o === 3 && u.t === 'spearman' && u.dead === undefined), 300), 'the relief army beats the attackers');
  ok(until(g, () => a.s.help === 0, 60), 'then goes home');
  g.players[2].techs.push('merchants');
  show(g, 2, home, 26);
  g.addBuilding('market', 2, ...(a.findSpot('market', ...home, 6, 24)!), true);
  for (let k = 0; k < 20; k++) g.spawnUnit('villager', 2, ...home);
  g.players[1].res = { food: 50, wood: 5000, gold: 5000, stone: 5000 };
  const cart = g.spawnUnit('trade_cart', 2, home[0] + 4, home[1] + 4);
  let took = false;
  const got = until(g, () => { g.players[2].res.food = 3000; took ||= !!cart.task?.take; return g.players[1].res.food >= 150; }, 600);
  ok(got, 'a trader brings what the ally lacks');
  ok(!took, 'and takes nothing from a person');
  ok(msgs(g, 1).some((t) => t.includes('sending you some food')), 'with a message');
  ok(g.guardsOf(cart).length > 0 || cart.task?.k !== 'trade', 'riders escort it');
}

// 7. Saved games: what the AI has explored and learned survives; games from before the fog load as well
{
  const g = make([P('Ann', true), P('Bot', false)]);
  run(g, 300);
  ai(g, 2).s.learned = { 1: { p: 99, t: 200 } };
  const save = JSON.parse(JSON.stringify(g.save()));
  const h = new Game(save.settings, save);
  eq(h.exploredOf(2)!.reduce((n, v) => n + v, 0), g.exploredOf(2)!.reduce((n, v) => n + v, 0), 'explored map kept');
  eq(ai(h, 2).s.learned[1].p, 99, 'lessons kept');
  run(h, 30);
  const old = JSON.parse(JSON.stringify(save));
  old.exploredBy = old.exploredBy.filter(([o]: [number]) => o === 1);
  old.ai = [{ wave: 2, attacking: true, launchSize: 9, targetX: 5, targetY: 5, lastAttackT: 0, belled: false, defendT: 0, rebalanceT: 0, scoutT: 0, enemy: 1, landX: -1, landY: -1, loadT: 0 }];
  const o = new Game(old.settings, old);
  run(o, 60);
  ok(o.exploredOf(2)!.some((v) => v === 1), 'old save: the AI starts exploring');
}
// 8. Industrial Age: the AI saves for it, keeps half of the savings in an emergency, gets there and builds a factory
{
  const g = make([P('Ann', true), P('Bot', false)], { startAge: 5, startRes: 'high', seed: 7 });
  const a = ai(g, 2) as unknown as { reserve: Record<string, number>; saveUp(): boolean; s: { defendT: number }; findSpot: AIController['findSpot'] }, home = tcOf(g, 2);
  show(g, 2, home, 30);
  for (const t of ['university', 'market'] as const) g.addBuilding(t, 2, ...(a.findSpot(t, ...home, 5, 26)!), true);
  for (let k = 0; k < 70; k++) g.spawnUnit('villager', 2, ...home);
  army(g, 2, 'champion', 62, home);
  for (const t of ['pike_and_shot', 'gunnery']) g.players[2].techs.push(t);
  run(g, 25);
  g.players[2].res = { food: 6000, wood: 6000, gold: 6000, stone: 6000 };
  run(g, 3);
  ok(a.saveUp() && a.reserve.gold === 10000, 'with a strong army it saves for the Industrial Age');
  a.s.defendT = g.time + 5;
  run(g, 3);
  ok(!a.saveUp() && a.reserve.gold >= 2900 && a.reserve.gold <= 3200, `under attack half of the savings stay untouched (${a.reserve.gold})`);
  const rich = () => { g.players[2].res = { food: 12000, wood: 12000, gold: 12000, stone: 12000 }; };
  ok(until(g, () => { if (g.tickCount % 50 === 0) rich(); return g.players[2].age === 6; }, 900), 'it builds the bank and advances');
  ok(until(g, () => { if (g.tickCount % 50 === 0) rich(); return [...g.buildings.values()].some((b) => b.o === 2 && b.t === 'factory' && b.done); }, 600), 'and builds a factory');
}

// 9. A person finishes a Wonder: every enemy AI gathers its army and marches on it, an allied AI guards it
{
  const g = make([P('Ann', true, 1), P('Pal', false, 1), P('Foe', false, 2), P('Rex', false, 3)], { startAge: 4, startRes: 'high', seed: 11 });
  const pal = ai(g, 2), foes = [ai(g, 3), ai(g, 4)], at = tcOf(g, 1);
  run(g, 5);
  for (const a of [pal, ...foes]) army(g, a.id, 'champion', 20, tcOf(g, a.id));
  for (const a of foes) show(g, a.id, at, 30);
  g.time = 1500;
  // Foe is busy with somebody else
  Object.assign(foes[0].s, { enemy: 4, attacking: true, wave: 1, launchSize: 3, force: [] });
  show(g, 1, at, 30);
  const w = g.addBuilding('wonder', 1, ...spotNear(g, at), false);
  run(g, 5);
  ok(foes.every((a) => !a.s.musterT), 'nothing happens while it is being built');
  w.done = true; w.hp = 4800;
  g.events = [];
  run(g, 5);
  ok(foes.every((a) => a.s.enemy === 1 && (a.s.musterT > 0 || a.s.attacking)), 'every enemy turns on its owner');
  ok(foes.every((a) => a.s.lastAttackT > 0 || a.s.wave === 0 || a.s.attacking), 'and drops other plans');
  ok(msgs(g, 1).some((t) => t.includes('guard your Wonder')), 'the ally says that it comes');
  const [x, y] = g.bcenter(w);
  const near = (o: number, r: number) => [...g.units.values()].filter((u) => u.o === o && u.t === 'champion' && Math.hypot(u.x - x, u.y - y) < r).length;
  let guards = 0, hurt = false; const sizes: Record<number, number> = {};
  until(g, () => { guards = Math.max(guards, near(2, 16)); for (const a of foes) { if (a.s.attacking) sizes[a.id] ??= a.s.launchSize; } hurt ||= w.hp < 4800; return guards >= 12 && hurt && Object.keys(sizes).length === 2; }, 700);
  ok(guards >= 12, `the ally's army stands at the Wonder (${guards})`);
  ok(foes.every((a) => sizes[a.id] >= 15), `the enemies march with everybody they have (${JSON.stringify(sizes)})`);
  ok(hurt, 'and attack the Wonder');
  if (g.buildings.has(w.id)) g.destroyBuilding(w, 0);
  run(g, 5);
  ok(!pal.s.force.length || pal.s.attacking || pal.s.help, 'without the Wonder the guards are free again');
}

// 10. Nobody defends it: the Wonder falls. Everybody learns where it stands, once it is finished
{
  const g = make([P('Ann', true), P('Bot', false)], { startAge: 4, startRes: 'high' });
  const a = ai(g, 2), at = tcOf(g, 1);
  run(g, 5);
  army(g, 2, 'champion', 30, tcOf(g, 2));
  const w = g.addBuilding('wonder', 1, ...spotNear(g, at), false);
  run(g, 5);
  ok(!g.aiKnows(2, w), 'a Wonder that is being built stays hidden');
  w.done = true; w.hp = 4800;
  run(g, 5);
  ok(g.aiKnows(2, w) && !inner(a).foeBlds.some((b) => b.o === 1 && b !== w), 'a finished one is known to everybody, the town around it is not');
  ok(until(g, () => !g.buildings.has(w.id), 900), 'and tears it down');
  run(g, 5);
  eq(a.s.musterT, 0, 'then it goes back to normal');
}

// 11. Islands: an allied AI ships its army over to guard a Wonder, and brings it home when there is nothing left to guard
{
  const g = make([P('Ann', true, 1), P('Pal', false, 1), P('Eve', true, 2)], { startAge: 4, startRes: 'high', mapType: 'islands', coastalStarts: true, evenIslands: true });
  const pal = ai(g, 2), at = tcOf(g, 1), home = tcOf(g, 2);
  const isle = (u: Unit) => g.grid.landRegionAt(u.x, u.y);
  run(g, 5);
  show(g, 2, home, 30);
  const men = army(g, 2, 'champion', 24, home), mine = isle(men[0]);
  for (let k = 0; k < 25; k++) g.spawnUnit('villager', 2, ...home);
  g.players[2].res = { food: 9000, wood: 9000, gold: 9000, stone: 9000 };
  g.time = 1500;
  const w = g.addBuilding('wonder', 1, ...spotNear(g, at), true), [x, y] = g.bcenter(w);
  const troops = () => [...g.units.values()].filter((u) => u.o === 2 && u.dead === undefined && unitDef(u.t).atk > 0 && !unitDef(u.t).naval && !unitDef(u.t).cls.includes('villager') && u.t !== 'monk');
  const near = () => troops().filter((u) => !u.inside && Math.hypot(u.x - x, u.y - y) < 18).length;
  ok(until(g, () => near() >= 14, 900), `the ally's army crosses the sea to the Wonder (${near()})`);
  ok(troops().filter((u) => !u.inside && isle(u) === mine).length >= 8, 'part of it stays to watch its own town');
  g.destroyBuilding(w, 0);
  run(g, 5);
  ok(pal.s.force.length >= 14, 'the Wonder is gone: the guards are called home');
  ok(until(g, () => troops().every((u) => !u.inside && isle(u) === mine), 900), 'and sail back');
}

// 11b. Hopelessly outnumbered: the enemies of a Wonder attack all the same, on land and across the sea, again and again
for (const mapType of ['arabia', 'islands'] as const) {
  const g = make([P('Ann', true, 1), P('Bot', false, 2)], { startAge: 4, startRes: 'high', seed: 3, mapType, coastalStarts: true, evenIslands: true });
  const a = ai(g, 2), at = tcOf(g, 1), home = tcOf(g, 2);
  run(g, 5);
  show(g, 2, home, 40);
  for (let k = 0; k < 25; k++) g.spawnUnit('villager', 2, ...home);
  const men = army(g, 2, 'champion', mapType === 'islands' ? 6 : 2, home);
  army(g, 1, 'champion', 40, at);
  g.players[2].res = { food: 3000, wood: 3000, gold: 3000, stone: 3000 };
  g.time = 1500;
  const w = g.addBuilding('wonder', 1, ...spotNear(g, at), true), [x, y] = g.bcenter(w);
  const came = new Set<number>(); let left = 0, t0 = g.time;
  until(g, () => {
    if (a.s.attacking) left ||= g.time - t0;
    for (const u of g.units.values()) if (u.o === 2 && unitDef(u.t).atk > 0 && !unitDef(u.t).naval && Math.hypot(u.x - x, u.y - y) < 20) came.add(u.id);
    return [...came].some((id) => !men.some((m) => m.id === id)) && w.hp < 4800;
  }, 1500);
  ok(left > 0 && left < (mapType === 'islands' ? 400 : 200), `${mapType}: a handful of soldiers sets out (on islands once Dock and ship are built) against 40 (after ${left.toFixed(0)} s)`);
  ok(w.hp < 4800, `${mapType}: they get through to the Wonder and damage it (${Math.round(w.hp)})`);
  ok([...came].some((id) => !men.some((m) => m.id === id)), `${mapType}: when they are dead the next ones come (${came.size})`);
}

// 11c. The army is on another enemy's island when a Wonder is finished: it sails on
{
  const g = make([P('Ann', true, 1), P('Bot', false, 2), P('Eve', true, 1)], { startAge: 4, startRes: 'high', seed: 3, mapType: 'islands', coastalStarts: true, evenIslands: true });
  const at = tcOf(g, 1), eve = tcOf(g, 3);
  run(g, 5);
  const men = army(g, 2, 'champion', 12, [eve[0] + 6, eve[1] + 6]);
  for (let k = 0; k < 25; k++) g.spawnUnit('villager', 2, ...tcOf(g, 2));
  g.players[2].res = { food: 9000, wood: 9000, gold: 9000, stone: 9000 };
  g.time = 1500;
  const w = g.addBuilding('wonder', 1, ...spotNear(g, at), true), [x, y] = g.bcenter(w);
  ok(until(g, () => men.some((u) => u.dead === undefined && !u.inside && Math.hypot(u.x - x, u.y - y) < 20), 1500), 'an army on another island sails on to the Wonder');
}

/** An Industrial Age town that lacks nothing. */
const rich = (g: Game, o: number) => { g.players[o].res = { food: 9000, wood: 9000, gold: 9000, stone: 9000 }; };

// 12. Industrial ships: Steam Ferries and mines off the own Dock that blow up enemy ships only
{
  const g = make([P('Ann', true, 1), P('Bot', false, 2)], { startAge: 6, startRes: 'high', mapType: 'islands' });
  const home = tcOf(g, 2);
  run(g, 5);
  show(g, 2, home, 30);
  for (let k = 0; k < 40; k++) g.spawnUnit('villager', 2, ...home);
  g.players[2].techs.push(...TECHS.filter((t) => t.at === 'dock' && t.age < 6).map((t) => t.id)); // the Dock has nothing older to research
  const mines = () => [...g.mines.values()].filter((m) => m.o === 2);
  ok(until(g, () => { if (g.tickCount % 50 === 0) rich(g, 2); return [...g.buildings.values()].some((b) => b.o === 2 && b.t === 'dock' && b.done); }, 300), 'the AI has a Dock');
  const dock = [...g.buildings.values()].find((b) => b.o === 2 && b.t === 'dock')!, [sx, sy] = nearestFree(g.grid, ...g.bcenter(dock), true, 8)!;
  for (let k = 0; k < 2; k++) g.spawnUnit('ironclad_ship', 2, sx, sy);
  ok(until(g, () => { if (g.tickCount % 50 === 0) rich(g, 2); return mines().length >= 3; }, 900), 'it researches and lays mines');
  const docks = [...g.buildings.values()].filter((b) => b.o === 2 && b.t === 'dock');
  ok(mines().every((m) => docks.some((d) => Math.hypot(d.x - m.x, d.y - m.y) < 14)), 'off its own Dock');
  ok(until(g, () => { if (g.tickCount % 50 === 0) rich(g, 2); return [...g.units.values()].some((u) => u.o === 2 && u.t === 'steam_ferry'); }, 600), 'and builds Steam Ferries');
}

// 12b. Ships are repaired near a Dock of their own or an ally's, not under fire, not far away; damaged AI warships sail home for it
{
  const g = make([P('Ann', true, 1), P('Pal', true, 1), P('Eve', false, 2)], { startAge: 4, startRes: 'high', mapType: 'islands' });
  const bots = g.ais;
  g.ais = [];
  const putDock = (o: number) => {
    const [hx, hy] = tcOf(g, o), S = g.grid.size;
    let best: [number, number] | null = null, bd = Infinity;
    for (let y = 1; y < S - 4; y++) for (let x = 1; x < S - 4; x++) {
      const d = Math.hypot(x - hx, y - hy);
      if (d < bd && g.canPlace(o, 'dock', x, y, false)) { bd = d; best = [x, y]; }
    }
    return g.addBuilding('dock', o, ...best!, true);
  };
  /** Free water between `min` and `max` tiles from a Dock. */
  const water = (b: ReturnType<typeof putDock>, min: number, max: number): [number, number] => {
    const S = g.grid.size, [qx, qy] = nearestFree(g.grid, ...g.bcenter(b), true, 8)!;
    for (let y = 1; y < S - 1; y++) for (let x = 1; x < S - 1; x++) {
      const d = g.distTo(x + 0.5, y + 0.5, b);
      if (d >= min && d <= max && g.grid.passable(x + 0.5, y + 0.5, true) && g.grid.waterRegionAt(x, y) === g.grid.waterRegionAt(qx, qy)) return [x + 0.5, y + 0.5];
    }
    throw new Error('no water');
  };
  const mine = putDock(1), pals = putDock(2), eves = putDock(3);
  const hurt = (t: UnitKey, o: number, at: [number, number], hp = 20) => { const u = g.spawnUnit(t, o, ...at); u.hp = hp; return u; };
  const near = hurt('galleon', 1, water(mine, 1, 4)), ally = hurt('fishing_ship', 1, water(pals, 1, 4)), far = hurt('galleon', 1, water(mine, 8, 12)), foe = hurt('transport_ship', 1, water(eves, 1, 4));
  const wood = g.players[1].res.wood;
  run(g, 10);
  const gain = 0.2 * unitStats(g.players[1], 'galleon').hp;
  ok(Math.abs(near.hp - 20 - gain) < gain * 0.15, `a ship at its Dock gets 20 % of its HP back in 10 s (20 -> ${near.hp})`);
  ok(ally.hp > 25, "a fishing ship at an ally's Dock too");
  eq([far.hp, foe.hp], [20, 20], "not far away and not at an enemy's Dock");
  eq(g.players[1].res.wood, wood, 'it is free');
  near.hitT = g.time;
  const was = near.hp;
  run(g, 4);
  eq(near.hp, was, 'it pauses after a hit');
  run(g, 60);
  eq(near.hp, unitStats(g.players[1], 'galleon').hp, 'and ends at full HP');
  ok(!g.dockRepairs(near), 'then it is done');
  mine.done = false;
  near.hp = 20;
  run(g, 10);
  eq(near.hp, 20, 'an unfinished Dock repairs nothing');
  // the computer
  for (const u of [near, ally, far, foe]) g.killUnit(u, 0, true);
  g.ais = bots;
  const max = unitStats(g.players[3], 'galleon').hp, war = hurt('galleon', 3, water(eves, 20, 30), max * 0.3);
  ok(until(g, () => g.nearDock(war), 120), 'a badly damaged AI warship sails to its Dock');
  ok(until(g, () => war.hp >= max * 0.95, 120), 'and stays until it is repaired');
}

// 13. Railway: station at home and beside the ally, a train lays the track, the army rides to the Wonder
{
  const g = make([P('Ann', true, 1), P('Pal', false, 1), P('Eve', true, 2)], { startAge: 6, startRes: 'high', mapSize: 144, seed: 2 }); // a map with the ally far enough away for the train
  const pal = ai(g, 2), home = tcOf(g, 2), ann = tcOf(g, 1);
  run(g, 5);
  show(g, 2, home, 34);
  for (let k = 0; k < 45; k++) g.spawnUnit('villager', 2, ...home);
  const stations = () => [...g.buildings.values()].filter((b) => b.o === 2 && b.t === 'train_station' && b.done);
  const feed = () => { if (g.tickCount % 50 === 0) rich(g, 2); };
  const line = () => { const [a, z] = stations(); return !!z && g.railPlan(2, a, z)?.gaps === 0; };
  ok(until(g, () => { feed(); return stations().length >= 2; }, 900), 'the AI builds two stations');
  ok(until(g, () => { feed(); return g.tickCount % 100 === 0 && line(); }, 600), 'and a train lays the track');
  army(g, 2, 'champion', 24, home);
  const w = g.addBuilding('wonder', 1, ...spotNear(g, ann), true), [x, y] = g.bcenter(w);
  let rode = 0;
  ok(until(g, () => { feed(); for (const u of g.units.values()) if (u.t === 'train' && u.o === 2) rode = Math.max(rode, u.cargo!.length); return [...g.units.values()].filter((u) => u.o === 2 && !u.inside && Math.hypot(u.x - x, u.y - y) < 18).length >= 20; }, 400), 'the army reaches the Wonder');
  ok(rode >= 10, `by train (${rode})`);
  eq(pal.s.attacking, false, 'and stays there');
  run(g, 20);
  ok([...g.units.values()].some((u) => u.o === 2 && u.stance === 1), 'on the defensive');
}

// 14. Orders people have as well: repair crew, refuge in towers and castles, fire at the ground, patrols, traders called home
{
  const g = make([P('Ann', true, 1), P('Bot', false, 1), P('Eve', true, 2)], { startAge: 4, startRes: 'high' });
  const a = ai(g, 2), home = tcOf(g, 2), [hx, hy] = home;
  const all = (f: (u: Unit) => unknown) => [...g.units.values()].filter((u) => u.o === 2 && u.dead === undefined && f(u));
  run(g, 5);
  show(g, 2, home, 30);
  for (let k = 0; k < 25; k++) g.spawnUnit('villager', 2, ...home);
  g.addBuilding('castle', 2, ...(a.findSpot('castle', ...home, 7, 20)!), true);
  rich(g, 2);
  for (const b of g.buildings.values()) if (b.o === 2) b.hp *= 0.5;
  for (let k = 0; k < 2; k++) g.addBuilding('house', 2, ...(a.findSpot('house', ...home, 6, 24)!), true).hp = 50;
  ok(until(g, () => all((u) => u.crew).length >= 3, 20), 'many damaged buildings: a repair crew');
  // far too strong an enemy
  const foes = army(g, 3, 'champion', 60, [hx + 9, hy + 9]);
  for (const f of foes) f.stance = 3;
  army(g, 2, 'arbalester', 10, home);
  ok(until(g, () => all((u) => u.t === 'arbalester' && u.inside).length >= 3, 30), 'hopeless: archers shoot from inside');
  for (const f of foes) g.units.delete(f.id);
  ok(until(g, () => !all((u) => u.t === 'arbalester' && u.inside).length, 60), 'and come out when it is over');
  // a crowd in range of an onager
  const [ox, oy] = [hx + 14, hy], crowd = Array.from({ length: 8 }, (_, k) => g.spawnUnit('archer', 3, ox + (k % 3) * 0.5, oy + Math.floor(k / 3) * 0.5));
  for (const f of crowd) f.stance = 3;
  const gun = g.spawnUnit('onager', 2, ox - 6, oy), i = a as unknown as { snapshot(): void; bombard(us: Unit[]): void };
  i.snapshot(); i.bombard([gun]);
  eq(gun.task?.k, 'attackGround', 'an onager fires at the ground below a crowd');
  for (const f of crowd) g.units.delete(f.id);
  i.snapshot(); i.bombard([gun]);
  ok(gun.task?.k !== 'attackGround', 'and stops when nobody is left');
  // a trader without escort meets the enemy
  g.players[2].techs.push('merchants');
  g.addBuilding('market', 2, ...(a.findSpot('market', ...home, 6, 24)!), true);
  for (const u of all((v) => unitDef(v.t).atk > 0 && v.t !== 'villager')) g.units.delete(u.id);
  const at = tcOf(g, 1), cart = g.spawnUnit('trade_cart', 2, (hx + at[0]) / 2, (hy + at[1]) / 2);
  g.cmdTrade(2, [cart.id], 1, 'food', undefined, 0);
  const thief = g.spawnUnit('champion', 3, cart.x + 4, cart.y);
  thief.stance = 3;
  (a as unknown as { snapshot(): void; trade(): void }).snapshot();
  (a as unknown as { trade(): void }).trade();
  ok(cart.task?.home, 'a trader without escort turns back');
}
console.log(`aicheck: ${checks} checks passed`);
