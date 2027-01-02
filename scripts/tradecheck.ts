/** Trade between allies (multiplayer only), raided traders and plundered Town Centers: node --import tsx scripts/tradecheck.ts */
import assert from 'node:assert/strict';
import { Game, TICK } from '../src/sim/game';
import { checkArgs } from '../server/server';
import type { Res } from '../src/data/defs';
import type { Settings, Unit } from '../src/sim/types';

const settings = (over: Partial<Settings> = {}): Settings => ({
  mapType: 'arabia', mapSize: 120, startRes: 'high', startAge: 3, popCap: 200, victory: 'conquest', reveal: 'all', speed: 1, seed: 42, multiplayer: true,
  players: [
    { civ: 'franks', human: true, team: 1, diff: 1, color: 1, name: 'Ann' },
    { civ: 'britons', human: true, team: 1, diff: 1, color: 2, name: 'Bob' },
    { civ: 'teutons', human: true, team: 2, diff: 1, color: 3, name: 'Eve' },
  ],
  ...over,
});
const run = (g: Game, s: number) => { for (let i = 0; i < Math.round(s / TICK); i++) g.tick(); };
let checks = 0;
const ok = (c: unknown, m: string) => { assert(c, m); checks++; };
const eq = (a: unknown, b: unknown, m: string) => { assert.deepEqual(a, b, m); checks++; };
const msgs = (g: Game, o: number) => g.events.filter((e) => e.k === 'msg' && e.to === o).map((e) => e.text!);

/** A free spot for a building near a player's Town Center. */
function place(g: Game, o: number, t: 'market' | 'dock' | 'train_station') {
  const tc = [...g.buildings.values()].find((b) => b.o === o && b.t === 'town_center')!;
  for (let r = 4; r < 45; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    if (Math.max(Math.abs(dx), Math.abs(dy)) === r && g.canPlace(o, t, tc.x + dx, tc.y + dy, false)) return g.addBuilding(t, o, tc.x + dx, tc.y + dy, true);
  }
  throw new Error(`no place for a ${t}`);
}
function setup(over: Partial<Settings> = {}, kind: 'market' | 'dock' = 'market') {
  const g = new Game(settings(over)); g.ais = [];
  const home = place(g, 1, kind), away = place(g, 2, kind);
  g.players[1].techs.push('merchants');
  const [x, y] = g.bcenter(home);
  const u = g.spawnUnit(kind === 'dock' ? 'trade_cog' : 'trade_cart', 1, x, y + 2);
  g.tick();
  for (const p of g.players) p.res = { food: 1000, wood: 1000, gold: 1000, stone: 1000 };
  return { g, home, away, u };
}
const until = (g: Game, f: () => boolean, max = 900) => { for (let i = 0; i < max / TICK; i++) { if (f()) return true; g.tick(); } return false; };
const total = (g: Game, r: Res, u?: Unit) => g.players[1].res[r] + g.players[2].res[r] + (u?.ct === r ? u.ca : 0);

// 1. Only in a network game with a living team mate
{
  const both = (g: Game) => { const m = place(g, 1, 'market'); return [g.techsAt(m).includes('merchants'), g.cmdResearch(1, m.id, 'merchants')]; };
  eq(both(new Game(settings({ multiplayer: undefined }))), [false, false], 'single player: no trader, even with an ally');
  eq(both(new Game(settings({ players: settings().players.map((p, i) => ({ ...p, team: i + 1 })) }))), [false, false], 'no team mate: no trader');
  const g = new Game(settings()); g.ais = [];
  const m = place(g, 1, 'market');
  eq(g.cmdTrain(1, m.id, 'trade_cart'), 0, 'not before the research');
  ok(g.cmdResearch(1, m.id, 'merchants'), 'research starts');
  run(g, 45);
  ok(g.trainable(m).includes('trade_cart'), 'the Market trains traders afterwards');
  eq(g.cmdTrain(1, m.id, 'trade_cart'), 1, 'trader ordered');
  run(g, 45);
  ok([...g.units.values()].some((u) => u.t === 'trade_cart' && u.o === 1), 'trader trained');
  g.defeat(g.players[2]);
  ok(!g.trainable(m).includes('trade_cart'), 'no more traders once the ally is gone');
}

// 2. One round trip: brings, fetches, creates nothing, stops by itself
{
  const { g, u } = setup();
  ok(g.cmdTrade(1, [u.id], 2, 'wood', 'gold'), 'trade ordered');
  ok(until(g, () => u.sub === 1 && u.ca === 200), 'loads 200 at home');
  eq([g.players[1].res.wood, total(g, 'wood', u)], [800, 2000], 'taken from the owner');
  ok(until(g, () => !u.task), 'comes back and stops after one trip');
  eq([g.players[1].res.wood, g.players[2].res.wood, g.players[1].res.gold, g.players[2].res.gold], [800, 1200, 1200, 800], 'goods exchanged');
  run(g, 60);
  eq(g.players[1].res.wood, 800, 'nothing leaves after the last trip');
}

// 3. Trip limit, endless trade, stop and return home
{
  const { g, u } = setup();
  g.cmdTrade(1, [u.id], 2, 'wood', undefined, 3);
  ok(until(g, () => !u.task, 1500), 'three trips end');
  eq(g.players[1].res.wood, 400, 'exactly three loads');
  g.cmdTrade(1, [u.id], 2, 'food', undefined, 0);
  ok(until(g, () => g.players[2].res.food >= 1400), 'endless trade goes on');
  until(g, () => u.sub === 1 && u.ca > 0); run(g, 3);
  const food = g.players[1].res.food, before = u.ca;
  g.cmdStop(1, [u.id]); run(g, 30);
  eq([u.ca, g.players[1].res.food, u.task], [before, food, null], 'stop: stands still with the cargo');
  g.cmdTradeHome(1, [u.id]);
  ok(until(g, () => !u.task), 'return home ends');
  eq([u.ca, g.players[1].res.food], [0, food + before], 'return home: cargo back in stock');
}

// 4. The last 100 always stay, on both sides; allies can forbid fetching
{
  const { g, u } = setup();
  g.players[1].res.wood = 150; g.players[2].res.gold = 170;
  g.cmdTrade(1, [u.id], 2, 'wood', 'gold');
  ok(until(g, () => !u.task), 'trip done');
  eq([g.players[1].res.wood, g.players[2].res.gold], [100, 100], '100 stay with owner and ally');
  g.cmdTrade(1, [u.id], 2, 'wood', undefined); run(g, 60);
  ok(u.sub === 0 && u.ca === 0 && g.players[1].res.wood === 100, 'waits at home while there is nothing to bring');
  g.cmdAllowFetch(2, false); g.players[2].res.gold = 1000; g.events = [];
  g.cmdTrade(1, [u.id], 2, undefined, 'gold');
  ok(until(g, () => !u.task), 'comes home');
  eq(g.players[2].res.gold, 1000, 'fetching forbidden: nothing taken');
  ok(msgs(g, 1).some((t) => t.includes('does not let allies fetch')), 'the owner is told why');
  ok(!g.cmdTrade(1, [u.id], 3, 'wood', undefined) && !g.cmdTrade(1, [u.id], 1, 'wood', undefined), 'no trade with enemies or oneself');
  ok(!g.cmdTrade(1, [u.id], 2, undefined, undefined), 'no empty trade');
}

// 5. Raids: the cargo goes to the attacker
{
  const { g, u } = setup();
  g.cmdTrade(1, [u.id], 2, 'gold', undefined);
  until(g, () => u.ca === 200); run(g, 5); g.events = [];
  const k = g.spawnUnit('knight', 3, u.x + 1, u.y);
  g.cmdTarget(3, [k.id], u.id);
  ok(until(g, () => u.dead !== undefined, 60), 'knight catches the trader');
  eq([g.players[3].res.gold, g.players[1].res.gold, g.players[2].res.gold, u.ca], [1200, 800, 1000, 0], 'the raider gets all of it, once');
  ok(msgs(g, 3).some((t) => t.includes('+200 gold')) && msgs(g, 1).some((t) => t.includes('200 gold lost')), 'both sides are told');
  const c = setup();
  c.g.cmdTrade(1, [c.u.id], 2, 'gold', undefined);
  until(c.g, () => c.u.ca === 200);
  c.g.cmdDelete(1, [c.u.id]);
  eq([c.g.players[3].res.gold, c.g.players[1].res.gold], [1000, 800], 'deleting it gives nobody the cargo');
  const m = setup({ seed: 2 });
  m.g.cmdTrade(1, [m.u.id], 2, 'gold', undefined);
  until(m.g, () => m.u.ca === 200);
  const monk = m.g.spawnUnit('monk', 3, m.u.x + 2, m.u.y);
  m.g.cmdTarget(3, [monk.id], m.u.id);
  ok(until(m.g, () => m.u.o === 3, 120), 'monk converts the trader');
  ok(m.g.players[3].res.gold === 1200 && m.u.ca === 0, 'converting it takes the cargo too');
}

// 6. The ally drops out on the way: the cargo comes home
{
  const { g, u } = setup();
  g.cmdTrade(1, [u.id], 2, 'wood', undefined, 0);
  until(g, () => u.ca === 200); run(g, 5);
  g.defeat(g.players[2]);
  ok(until(g, () => !u.task), 'trade ends');
  eq([u.ca, g.players[1].res.wood], [0, 1000], 'cargo is back');
}

// 7. Town Center plunder: 25 %, network games only, not for deleting it oneself
{
  const tcOf = (g: Game, o: number) => [...g.buildings.values()].find((b) => b.o === o && b.t === 'town_center')!;
  const { g } = setup();
  g.players[3].res = { food: 401, wood: 100, gold: 0, stone: 40 };
  g.damage(1, 1e6, false, {}, tcOf(g, 3));
  eq(g.players[3].res, { food: 301, wood: 75, gold: 0, stone: 30 }, 'the loser keeps three quarters');
  eq(g.players[1].res, { food: 1100, wood: 1025, gold: 1000, stone: 1010 }, 'the destroyer gets a quarter');
  g.cmdDelete(2, [tcOf(g, 2).id]);
  eq(g.players[2].res.food, 1000, 'deleting the own Town Center costs nothing');
  const s = setup({ multiplayer: undefined }).g;
  s.damage(1, 1e6, false, {}, tcOf(s, 3));
  eq(s.players[1].res.food, 1000, 'single player: no plunder');
}

// 8. Islands: ships trade between Docks, wagons go by ship from Dock to Dock
{
  const { g, u } = setup({ mapType: 'islands' }, 'dock');
  g.cmdTrade(1, [u.id], 2, 'stone', 'food');
  ok(until(g, () => !u.task, 1500), 'the cog makes its trip');
  eq([g.players[2].res.stone, g.players[1].res.food], [1200, 1200], 'goods exchanged by ship');
  const m = place(g, 1, 'market'), ally = place(g, 2, 'market');
  const c = g.spawnUnit('trade_cart', 1, m.x + 1.5, m.y + 4);
  const rider = g.spawnUnit('knight', 1, c.x + 1, c.y + 1);
  g.cmdTarget(1, [rider.id], c.id);
  const ferries = () => [...g.units.values()].filter((v) => v.t === 'trade_cog' && v.to !== undefined && v.dead === undefined);
  g.recountPop();
  const pop = g.players[1].pop, land = (v: Unit) => g.grid.landRegionAt(v.x, v.y), here = land(c);
  g.cmdTrade(1, [c.id], 2, 'stone', 'food');
  ok(until(g, () => !!c.inside) && ferries().length === 1 && c.ca === 200, 'the wagon loads, drives to the Dock and goes aboard a ship');
  ok(rider.inside === c.inside, 'with its escort');
  g.recountPop();
  eq(g.players[1].pop, pop, 'the ship takes no population');
  const ship = ferries()[0], at = [ship.to, ship.task];
  g.cmdStop(1, [ship.id]); g.cmdMove(1, [ship.id], 5, 5); g.cmdTrade(1, [ship.id], 2, 'gold', undefined);
  eq([ship.to, ship.task], at, 'it takes no other orders');
  ok(until(g, () => !c.inside) && !ferries().length && land(c) >= 0 && land(c) !== here, 'everyone gets off on the other island, the ship is gone');
  ok(until(g, () => c.sub === 2) && Math.hypot(c.x - ally.x, c.y - ally.y) < 6, "it drives on to the ally's Market by itself, no railway needed");
  eq(g.players[2].res.stone, 1400, 'the cargo arrives');
  ok(until(g, () => !c.task) && land(c) === here && land(rider) === here, 'and it comes home the same way, with its escort');
  eq([g.players[1].res.stone, g.players[1].res.food], [600, 1400], 'goods exchanged');
  // sunk, converted, and Docks lost on the way
  g.cmdTrade(1, [c.id], 2, 'stone', undefined);
  until(g, () => !!c.inside); run(g, 5);
  const file = JSON.stringify(g.save());
  const again = () => { const save = JSON.parse(file), h = new Game(save.settings, save); h.ais = []; const v = h.units.get(c.id)!; return { h, v, s: h.units.get(v.inside!)! }; };
  {
    const { h, v } = again();
    ok(until(h, () => !v.task) && h.players[2].res.stone === 1600, 'a saved game carries on at sea');
  }
  {
    const { h, v, s } = again(), loot = h.players[3].res.stone;
    h.damage(3, 1e6, false, {}, s);
    ok(v.dead !== undefined && h.players[3].res.stone === loot + 200, 'sunk: the trader is lost, the cargo goes to the enemy');
  }
  {
    const { h, v, s } = again(), loot = h.players[3].res.stone;
    const monk = h.spawnUnit('monk', 3, s.x, s.y);
    monk.task = { k: 'convert', id: s.id };
    ok(until(h, () => { monk.x = s.x; monk.y = s.y; return s.o === 3; }, 60) && v.o === 3 && !v.task && h.players[3].res.stone === loot + 200, 'converted: ship, trader and cargo change hands');
    ok(until(h, () => !v.inside), 'and the new owner gets the trader ashore');
  }
  {
    const { h, v } = again();
    for (const b of [...h.buildings.values()]) if (b.t === 'dock' && b.o === 2) h.destroyBuilding(b, 3);
    ok(until(h, () => !v.task) && land(v) === here && h.players[1].res.stone === 600, "the ally's Dock is gone: the ship turns back and the cargo comes home");
  }
  {
    const { h, v } = again();
    for (const b of [...h.buildings.values()]) if (b.t === 'dock') h.destroyBuilding(b, 3);
    ok(until(h, () => !v.inside) && land(v) >= 0, 'no Dock left at all: it lands on the shore');
  }
}
{ // railways on islands: by train to the Dock, on by ship, and by train again on the other side
  const { g } = setup({ mapType: 'islands', startAge: 6, seed: 1 }, 'dock');
  const m = place(g, 1, 'market'), ally = place(g, 2, 'market');
  ok(g.buildBlock(1, 'train_station') === null, 'a Train Station can be built on islands');
  g.players[1].res.wood = g.players[1].res.gold = 9000;
  // a second Dock and Market far apart, with a station beside each, on both islands
  const line = [1, 2].map((o) => {
    const dock = [...g.buildings.values()].find((b) => b.t === 'dock' && b.o === o)!, shop = o === 1 ? m : ally;
    const S = g.grid.size, land = g.grid.landRegionAt(shop.x - 0.5, shop.y - 0.5);
    let far: [number, number] | null = null, fd = 0;
    for (let y = 2; y < S - 6; y++) for (let x = 2; x < S - 6; x++) {
      const d = Math.hypot(x - dock.x, y - dock.y);
      if (d > fd && g.grid.landRegionAt(x + 0.5, y + 0.5) === land && g.canPlace(o, 'market', x, y, false)) { fd = d; far = [x, y]; }
    }
    g.destroyBuilding(shop, 0);
    const shop2 = g.addBuilding('market', o, far![0], far![1], true);
    const by = (b: { x: number; y: number }) => {
      for (let r = 3; r < 20; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        const x = b.x + dx, y = b.y + dy;
        if (Math.max(Math.abs(dx), Math.abs(dy)) === r && g.canPlace(o, 'train_station', x, y, false) && g.grid.landRegionAt(x + 0.5, y + 0.5) === land) return g.addBuilding('train_station', o, x, y, true);
      }
      throw new Error('no place for a station');
    };
    return { shop: shop2, from: by(shop2), to: by(dock), fd };
  });
  ok(!g.railTargets(line[0].from).includes(line[1].to), 'no train across the sea');
  g.players[2].res.wood = g.players[2].res.gold = 9000;
  line.forEach((l, i) => ok(g.cmdRail(i + 1, l.from.id, l.to.id), 'the train lays its track on the island'));
  ok(until(g, () => ![...g.units.values()].some((v) => v.t === 'train')), 'both lines are finished');
  const c = g.spawnUnit('trade_cart', 1, line[0].shop.x + 1.5, line[0].shop.y + 4), stone = g.players[2].res.stone;
  g.cmdTrade(1, [c.id], 2, 'stone', undefined);
  const legs: string[] = [];
  ok(until(g, () => { const v = g.units.get(c.inside ?? 0)?.t; if (v && legs[legs.length - 1] !== v) legs.push(v); return c.sub === 2; }), 'the trader gets there');
  eq(legs, ['train', 'trade_cog', 'train'], 'by train, ship and train');
  eq(g.players[2].res.stone, stone + 200, 'and delivers its cargo');
}
{ // the Dock here has a one-tile puddle behind it: the ship must not start there
  const { g } = setup({ mapType: 'islands', seed: 5, fairStarts: false }, 'dock');
  const m = place(g, 1, 'market'); place(g, 2, 'market');
  const c = g.spawnUnit('trade_cart', 1, m.x + 1.5, m.y + 4);
  g.cmdTrade(1, [c.id], 2, 'stone', 'food', 2);
  ok(until(g, () => !c.task, 1500) && g.players[2].res.stone === 1400, 'two trips past a puddle at the Dock');
}
{ // no Dock at the ally's: the wagon does not load
  const { g, away } = setup({ mapType: 'islands' }, 'dock');
  const m = place(g, 1, 'market'); place(g, 2, 'market');
  const c = g.spawnUnit('trade_cart', 1, m.x + 1.5, m.y + 4);
  g.cmdDelete(2, [away.id]); g.events = [];
  g.cmdTrade(1, [c.id], 2, 'stone', undefined); g.tick();
  ok(!c.task && c.ca === 0 && msgs(g, 1).some((t) => t.includes('you both need a Dock')), 'without a Dock on both sides it stays home and says why');
}
{ // no Dock at the ally's: nothing is loaded; a new Dock makes it work
  const { g, u, away } = setup({ mapType: 'islands' }, 'dock');
  g.cmdDelete(2, [away.id]); g.events = [];
  g.cmdTrade(1, [u.id], 2, 'stone', undefined); g.tick();
  ok(!u.task && u.ca === 0 && msgs(g, 1).some((t) => t.includes('Bob has no Dock')), 'the ship needs a Dock at the ally');
  place(g, 2, 'dock');
  g.cmdTrade(1, [u.id], 2, 'stone', undefined);
  ok(until(g, () => u.ca === 200 && u.sub === 1), 'sets sail');
  run(g, 5);
  g.damage(3, 1e6, false, {}, u);
  eq([g.players[3].res.stone, g.players[1].res.stone, g.players[2].res.stone], [1200, 800, 1000], 'sunk at sea: the cargo goes to the enemy');
}
{ // the research at the Market unlocks the ship at the Dock
  const { g, home } = setup({ mapType: 'islands' }, 'dock');
  ok(g.trainable(home).includes('trade_cog'), 'the Dock builds Trade Cogs');
  g.players[1].techs = g.players[1].techs.filter((t) => t !== 'merchants');
  ok(!g.trainable(home).includes('trade_cog'), 'not before the research');
}

// loading takes a moment: Docks side by side don't swap whole stocks at once
{
  const { g, u } = setup();
  g.cmdTrade(1, [u.id], 2, 'wood', undefined, 0);
  const [x, y] = [u.x, u.y];
  let trips = 0, was = 0;
  for (let i = 0; i < 60 / TICK; i++) {
    g.tick();
    if (u.sub !== was) { trips++; was = u.sub!; }
    // carried to the next stop as soon as it is loaded
    const stop = [...g.buildings.values()].find((b) => b.t === 'market' && b.o === (u.sub === 1 ? 2 : 1))!;
    if (u.sub === 1) { u.x = stop.x + 1.5; u.y = stop.y + 3.3; } else { u.x = x; u.y = y; }
  }
  ok(trips > 5 && trips <= 20, `at least 3 s per stop (${trips} stops in a minute)`);
}

// 9. A saved game keeps a trade going; the host refuses malformed orders
{
  const { g, u } = setup();
  g.cmdTrade(1, [u.id], 2, 'wood', 'gold', 2);
  until(g, () => u.ca === 200); run(g, 5);
  const save = JSON.parse(JSON.stringify(g.save()));
  const h = new Game(save.settings, save); h.ais = [];
  const v = h.units.get(u.id)!;
  ok(until(h, () => !v.task, 1500), 'finishes after loading');
  eq([h.players[1].res.wood, h.players[1].res.gold], [600, 1400], 'both trips counted');
  eq(checkArgs('cmdTrade', [[1], 2, 'wood', null, 3], 120), [[1], 2, 'wood', undefined, 3], 'valid order passes');
  for (const bad of [[[1], 2, 'diamonds', null, 3], [[1], 2, 'wood', null, -1], [[1], 2, 'wood', null, 1.5], [[1], 'x', 'wood', null, 1], [[1], 2, 'wood', null]]) eq(checkArgs('cmdTrade', bad, 120), null, 'malformed order refused');
}

// 10. Escort: riders follow the trader, take the blows and drive attackers off
{
  const { g, u } = setup();
  const [mx, my] = [u.x, u.y];
  const riders = [0, 1, 2].map((i) => g.spawnUnit('knight', 1, mx - 4 + i, my + 5));
  const ids = riders.map((r) => r.id);
  const foot = g.spawnUnit('militia', 1, mx + 3, my + 5), ram = g.spawnUnit('mangonel', 1, mx + 4, my + 5);
  eq([g.canGuard(riders[0], u), g.canGuard(foot, u), g.canGuard(ram, u), g.canGuard(u, u)], [true, false, false, false], 'only riders escort a wagon');
  g.killUnit(foot, 0, true); g.killUnit(ram, 0, true); // idle soldiers would join in
  eq(g.cmdTarget(1, ids, u.id), 'guard', 'order accepted');
  eq(riders.map((r) => r.task!.n), [0, 1, 2], 'everyone gets a place of their own');
  g.cmdTrade(1, [u.id], 2, 'wood', undefined);
  ok(until(g, () => u.sub === 1), 'sets out'); run(g, 5);
  let far = 0;
  ok(until(g, () => { far = Math.max(far, ...riders.map((r) => Math.hypot(r.x - u.x, r.y - u.y))); return !u.task; }, 1500), 'the escorted trip works');
  ok(far < 5, `they stay close all the way (at most ${far.toFixed(1)} tiles)`);
  run(g, 5);
  ok(riders.every((r) => r.task?.k === 'guard'), 'and keep guarding after the trip');

  // the raider hits the escort, not the trader, and is driven off
  const raider = g.spawnUnit('knight', 3, u.x + 2, u.y + 2);
  g.cmdAttack(3, [raider.id], u.id);
  ok(until(g, () => raider.dead !== undefined, 60), 'the escort kills the raider');
  eq(u.hp, 100, 'the trader is unharmed');
  run(g, 4);
  ok(riders.every((r) => r.dead === undefined && r.task?.k === 'guard' && !r.task.foe && Math.hypot(r.x - u.x, r.y - u.y) < 5), 'back in formation afterwards');

  // no long chase, villagers are left alone
  const bait = g.spawnUnit('villager', 3, u.x + 3, u.y + 1);
  run(g, 3);
  ok(bait.dead === undefined && riders.every((r) => !r.task!.foe), 'enemy villagers are no threat');
  const archer = g.spawnUnit('archer', 3, u.x, u.y + 9);
  g.damage(3, 5, true, {}, u, archer);
  ok(u.hp === 100 && riders.every((r) => r.task!.foe === archer.id), 'one shot alerts the whole escort');
  archer.x = archer.px = u.x + 20; g.tick(); g.tick();
  ok(riders.every((r) => r.task?.k === 'guard' && r.task.foe !== archer.id), 'nobody chases far');

  // stop releases them; with the escort gone the trader is prey again
  g.cmdStop(1, [ids[2]]);
  eq(g.guardsOf(u).length, 2, 'Stop ends the escort');
  for (const r of riders) g.killUnit(r, 3, true);
  g.damage(3, 30, false, {}, u, raider);
  ok(u.hp < 100, 'without an escort the trader is hit');
}
{ // an ally's trader, a lost trader, saving, warships
  const { g, u } = setup();
  const r = g.spawnUnit('camel_rider', 2, u.x - 3, u.y + 4);
  eq(g.cmdTarget(2, [r.id], u.id), 'guard', "allies can escort each other's traders");
  run(g, 1);
  const save = JSON.parse(JSON.stringify(g.save())), h = new Game(save.settings, save); h.ais = [];
  eq(h.guardsOf(h.units.get(u.id)!).length, 1, 'the escort survives saving');
  run(h, 2);
  g.killUnit(u, 3); g.tick();
  ok(r.task?.k !== 'guard', 'a lost trader ends the escort');
  const sea = setup({ mapType: 'islands' }, 'dock');
  const s = sea.g.spawnUnit('galley', 1, sea.u.x + 1, sea.u.y + 1), k = sea.g.spawnUnit('knight', 1, sea.u.x, sea.u.y - 6);
  eq([sea.g.canGuard(s, sea.u), sea.g.canGuard(k, sea.u)], [true, false], 'warships escort the Trade Cog, riders do not');
  sea.g.cmdTarget(1, [s.id], sea.u.id);
  sea.g.cmdTrade(1, [sea.u.id], 2, 'wood', undefined);
  until(sea.g, () => sea.u.sub === 1); run(sea.g, 5);
  let far = 0;
  ok(until(sea.g, () => { far = Math.max(far, Math.hypot(s.x - sea.u.x, s.y - sea.u.y)); return !sea.u.task; }, 1500) && far < 5, `escorted at sea (at most ${far.toFixed(1)} tiles)`);
}
// Railway: a trader takes the train by itself once there is unbroken track to the ally and it is faster than on foot
{
  const { g, home, away, u } = setup({ startAge: 6 });
  const st1 = place(g, 1, 'train_station'), st2 = place(g, 2, 'train_station'), eve = place(g, 3, 'train_station');
  g.players[1].res.wood = g.players[1].res.gold = 9000;
  const trains = () => [...g.units.values()].filter((v) => v.t === 'train' && v.dead === undefined);
  const trip = () => { const t0 = g.time; g.cmdTrade(1, [u.id], 2, 'gold', undefined, 1); let rode = false; until(g, () => { rode ||= !!u.inside; return u.sub === 2; }); return { rode, t: g.time - t0 }; };
  const back = () => { until(g, () => !u.task); u.x = u.px = g.bcenter(home)[0]; u.y = u.py = home.y + 5; };
  const foot = trip();
  ok(!foot.rode && !trains().length, 'no track: on foot');
  back();
  ok(!g.cmdRail(1, st1.id, eve.id), 'no train to an enemy station');
  ok(g.cmdRail(1, st1.id, st2.id), "the train goes to an ally's station and lays the track");
  until(g, () => !trains().length);
  ok(g.railPlan(1, st1, st2)!.gaps === 0, 'the track to the ally is complete');
  const before = g.players[2].res.gold;
  const train = trip();
  ok(train.rode && g.players[2].res.gold > before, 'the trader rides the train and delivers its cargo');
  ok(train.t < foot.t * 0.75, `the train is faster (${train.t.toFixed(0)} s, on foot ${foot.t.toFixed(0)} s)`);
  let home2 = false;
  until(g, () => { home2 ||= !!u.inside; return !u.task; });
  ok(home2, 'and it takes the train home');
  back();
  // the escort rides along; enemies who destroy the train can raid the trader
  const rider = g.spawnUnit('dragoon', 1, u.x + 1, u.y + 1);
  g.cmdTarget(1, [rider.id], u.id);
  g.cmdTrade(1, [u.id], 2, 'gold', undefined, 1);
  ok(until(g, () => !!u.inside, 200) && rider.inside === u.inside, 'its escort boards the same train');
  run(g, 4);
  const t = trains()[0];
  ok(Math.hypot(u.x - t.x, u.y - t.y) < 0.1 && u.ca > 0, 'the cargo is where the train is');
  g.damage(3, 5000, false, {}, t);
  ok(!u.inside && !rider.inside && u.dead === undefined && Math.hypot(u.x - t.x, u.y - t.y) < 4, 'train destroyed: trader and escort stand beside the track');
  g.killUnit(rider, 3);
  const loot = g.players[3].res.gold;
  g.damage(3, 5000, false, {}, u);
  ok(u.dead !== undefined && g.players[3].res.gold > loot, 'and the enemy gets the cargo');
  // a broken line is not used
  const u2 = g.spawnUnit('trade_cart', 1, g.bcenter(home)[0], home.y + 5);
  const line = [...g.buildings.values()].filter((b) => b.t === 'rail_track');
  for (const b of line.slice(5, 9)) g.destroyBuilding(b, 3);
  g.cmdTrade(1, [u2.id], 2, 'gold', undefined, 1);
  let rode = false;
  ok(until(g, () => { rode ||= !!u2.inside; return u2.sub === 2; }) && !rode, 'broken track: on foot again');
  void away;
}
console.log(`Trade: ${checks} checks passed.`);
