/** Computer opponents: fog of war, scouting, target choice, retreat, fortress, Wonder, allies: node --import tsx scripts/aicheck.ts */
import assert from 'node:assert/strict';
import { WONDER_FROM, type AIController } from '../src/sim/ai';
import { Game, TICK, WONDER_TIME } from '../src/sim/game';
import type { UnitKey } from '../src/data/defs';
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

// 5. A Wonder: not before 90 minutes, and it has to stand for 30
{
  eq([WONDER_FROM, WONDER_TIME], [90 * 60, 30 * 60], 'times');
  const g = make([P('Ann', true), P('Bot', false)], { startAge: 4, startRes: 'high' });
  const a = ai(g, 2);
  show(g, 2, tcOf(g, 2), 26);
  g.addBuilding('castle', 2, ...(a.findSpot('castle', ...tcOf(g, 2), 7, 20)!), true);
  for (let k = 0; k < 40; k++) g.spawnUnit('villager', 2, ...tcOf(g, 2));
  [...g.buildings.values()].find((b) => b.o === 1)!.hp = 1e9; // or it simply conquers the idle player first
  const rich = () => { g.players[2].res = { food: 6000, wood: 6000, gold: 6000, stone: 6000 }; };
  const wonder = () => [...g.buildings.values()].find((b) => b.t === 'wonder');
  g.time = WONDER_FROM - 120; rich();
  run(g, 60);
  ok(!wonder(), 'no Wonder before 90 minutes, however rich');
  ok(until(g, () => { if (g.tickCount % 50 === 0) rich(); return !!wonder()?.done; }, 1500), 'later it builds one');
  g.ais = [];
  const done = g.time;
  for (const u of [...g.units.values()]) if (u.o === 1 && u.t !== 'villager') g.units.delete(u.id);
  ok(until(g, () => g.over, WONDER_TIME + 60) && g.time - done >= WONDER_TIME - 5, 'and wins half an hour later');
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

// 10. Nobody defends it: the Wonder falls. A Wonder never seen has to be found first
{
  const g = make([P('Ann', true), P('Bot', false)], { startAge: 4, startRes: 'high' });
  const a = ai(g, 2), at = tcOf(g, 1);
  run(g, 5);
  army(g, 2, 'champion', 30, tcOf(g, 2));
  const w = g.addBuilding('wonder', 1, ...spotNear(g, at), true);
  run(g, 5);
  ok(!g.aiKnows(2, w) && a.s.enemy === 1 && !a.s.attacking, 'an unseen Wonder: it knows whose, not where, and looks for it');
  ok(until(g, () => g.aiKnows(2, w), 900), 'finds it');
  ok(until(g, () => !g.buildings.has(w.id), 900), 'and tears it down');
  run(g, 5);
  eq(a.s.musterT, 0, 'then it goes back to normal');
}
console.log(`aicheck: ${checks} checks passed`);
