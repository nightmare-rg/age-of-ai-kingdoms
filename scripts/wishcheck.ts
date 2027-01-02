/** Simulation checks for: more fish, gatherers moving on to the next patch, trees and fish growing back,
 *  archers on stone walls, and the Islands map with transports and overseas AI attacks. */
import assert from 'node:assert/strict';
import { Game, TICK } from '../src/sim/game';
import { generateMap } from '../src/sim/mapgen';
import { techCost, unitStats } from '../src/sim/stats';
import { AGE_NAMES, MINE, TECH_BY_ID, buildingDef, type BuildingKey, type UnitKey } from '../src/data/defs';
import type { Settings, Unit } from '../src/sim/types';

const base = (mapType: Settings['mapType'], seed = 42, size = 120): Settings => ({
  mapType, mapSize: size, startRes: 'high', startAge: 3, popCap: 200, victory: 'standard', reveal: 'all', speed: 1, seed,
  players: [
    { civ: 'franks', human: true, team: 0, diff: 1, color: 1, name: 'You' },
    { civ: 'britons', human: false, team: 0, diff: 2, color: 2, name: 'Enemy' },
  ],
});
const run = (g: Game, seconds: number) => { for (let i = 0; i < Math.round(seconds / TICK); i++) g.tick(); };
const fresh = (s: Settings) => { const g = new Game(s); g.ais = []; return g; };
const fishOf = (t: Settings['mapType']) => generateMap(base(t), 2).nodes.filter((n) => n.t === 'fish').length;
const unitStatsOf = (g: Game, o: number) => unitStats(g.players[o], 'transport_ship');
let checks = 0;
const ok = (cond: unknown, msg: string) => { assert(cond, msg); checks++; };

// 1. More fish in the water
ok(fishOf('lakes') >= 25, `Lakes has plenty of fish (${fishOf('lakes')})`);
ok(fishOf('coastal') >= 50, `Coastal has plenty of fish (${fishOf('coastal')})`);

// 2. A villager whose stone runs out walks on to the next stone patch, even if it is far away
{
  const g = fresh(base('arabia'));
  const me = g.human;
  const stones = [...g.nodes.values()].filter((n) => n.t === 'stone');
  const reg = (x: number, y: number) => g.grid.landRegionAt(x, y);
  // a stone patch with another one 12-35 tiles away and nothing in between
  let first = null as (typeof stones)[number] | null;
  for (const a of stones) {
    const near = stones.filter((b) => b !== a && Math.hypot(b.x - a.x, b.y - a.y) < 10);
    const far = stones.filter((b) => Math.hypot(b.x - a.x, b.y - a.y) >= 12 && Math.hypot(b.x - a.x, b.y - a.y) < 35 && reg(b.x, b.y) === reg(a.x, a.y));
    if (far.length && near.length < 8) { first = a; for (const n of near) g.removeNode(n); break; }
  }
  ok(first, 'Found a stone patch for the test');
  first!.amt = 3;
  const v = g.spawnUnit('villager', me, first!.x + 1.5, first!.y + 0.5);
  g.cmdTarget(me, [v.id], first!.id);
  run(g, 40);
  const tgt = v.task ? g.get(v.task.id) : undefined;
  ok(v.task?.k === 'gather', `Villager keeps working after the patch ran out (task ${v.task?.k})`);
  ok(tgt && tgt.k === 'r' && tgt.t === 'stone' && tgt.id !== first!.id, 'It went on to another stone patch');
}

// 3. A fishing ship whose shoal is fished out sails on to the next shoal in the same water
{
  const g = fresh(base('lakes'));
  const me = g.human;
  const fish = [...g.nodes.values()].filter((n) => n.t === 'fish');
  const f0 = fish.find((a) => fish.some((b) => b !== a && g.grid.waterRegionAt(b.x, b.y) === g.grid.waterRegionAt(a.x, a.y)))!;
  ok(f0, 'Found a lake with two shoals');
  // a dock to deliver to
  let dockOk = false;
  for (let r = 2; r < 25 && !dockOk; r++) for (let a = 0; a < 16 && !dockOk; a++) {
    const x = Math.round(f0.x + Math.cos(a) * r), y = Math.round(f0.y + Math.sin(a) * r);
    if (g.canPlace(me, 'dock', x, y, false)) { g.addBuilding('dock', me, x, y, true); dockOk = true; }
  }
  ok(dockOk, 'Placed a dock on the lake');
  f0.amt = 2;
  const ship = g.spawnUnit('fishing_ship', me, f0.x + 0.5, f0.y + 1.5);
  const free = (() => { for (let r = 1; r < 5; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (g.grid.passable(f0.x + dx + 0.5, f0.y + dy + 0.5, true)) return [f0.x + dx + 0.5, f0.y + dy + 0.5]; return null; })();
  if (free) { ship.x = free[0]; ship.y = free[1]; }
  g.cmdTarget(me, [ship.id], f0.id);
  run(g, 60);
  const tgt = ship.task ? g.get(ship.task.id) : undefined;
  ok(ship.task?.k === 'gather' && tgt?.k === 'r' && tgt.t === 'fish' && tgt.id !== f0.id, `Fishing ship moved on to the next shoal (task ${ship.task?.k})`);
}

// 4. Trees grow back on their tile; fished-out shoals reappear somewhere else in the same water
{
  const g = fresh(base('lakes'));
  const me = g.human;
  // an edge tree with open ground next to it
  const tree = [...g.nodes.values()].find((n) => n.t === 'tree' && g.grid.passable(n.x + 1.5, n.y + 0.5, false) && g.grid.passable(n.x + 2.5, n.y + 0.5, false))!;
  const v = g.spawnUnit('villager', me, tree.x + 1.6, tree.y + 0.5);
  // fell it fast
  tree.amt = 1;
  g.cmdTarget(me, [v.id], tree.id);
  run(g, 15);
  ok(!g.nodes.has(tree.id), 'The tree was felled');
  g.killUnit(v, 0, true);
  run(g, 20);
  const fish0 = [...g.nodes.values()].filter((n) => n.t === 'fish').length;
  const shoal = [...g.nodes.values()].find((n) => n.t === 'fish')!;
  const wr = g.grid.waterRegionAt(shoal.x, shoal.y);
  shoal.amt = 1;
  const ship = g.spawnUnit('fishing_ship', me, shoal.x + 0.5, shoal.y + 0.5);
  g.cmdTarget(me, [ship.id], shoal.id);
  run(g, 10);
  g.killUnit(ship, 0, true);
  ok(!g.nodes.has(shoal.id), 'The shoal was fished out');
  ok(g.regrow.length >= 2, 'Both wait to grow back');
  run(g, 400);
  const back = g.grid.occ[tree.y * g.grid.size + tree.x];
  ok(back && g.nodes.get(back)?.t === 'tree', 'The tree grew back on its tile');
  const fish1 = [...g.nodes.values()].filter((n) => n.t === 'fish');
  ok(fish1.length === fish0, `Fish count is back (${fish0} → ${fish1.length})`);
  ok(!g.grid.occ[shoal.y * g.grid.size + shoal.x] || g.nodes.get(g.grid.occ[shoal.y * g.grid.size + shoal.x])?.t !== 'fish', 'The new shoal is somewhere else');
  ok(fish1.some((n) => g.grid.waterRegionAt(n.x, n.y) === wr && n.id > shoal.id), 'It is in the same water');
  // saves keep the queue
  const save = g.save();
  save.regrow = [{ t: 'tree', x: 1, y: 1, at: 99, tries: 0 }];
  const g2 = new Game(save.settings, JSON.parse(JSON.stringify(save)));
  ok(g2.regrow.length === 1, 'The regrow queue survives save and load');
}

// 4b. Shoals in a small pond come back too (in the same pond)
{
  const g = fresh(base('arabia', 42));
  const fish = [...g.nodes.values()].filter((n) => n.t === 'fish');
  const size = (n: (typeof fish)[number]) => { const wr = g.grid.waterRegionAt(n.x, n.y); let c = 0; for (let i = 0; i < g.grid.size ** 2; i++) if (g.grid.wregion[i] === wr) c++; return c; };
  const small = fish.filter((n) => size(n) < 120);
  ok(small.length > 0, 'Found a small pond with fish');
  let back = 0;
  for (const n of small) {
    const wr = g.grid.waterRegionAt(n.x, n.y);
    const before = fish.filter((f) => g.grid.waterRegionAt(f.x, f.y) === wr).length;
    g.removeNode(n);
    g.regrow.push({ t: 'fish', x: n.x, y: n.y, at: g.time, tries: 0 });
    run(g, 2);
    const after = [...g.nodes.values()].filter((f) => f.t === 'fish' && g.grid.waterRegionAt(f.x, f.y) === wr).length;
    if (after === before) back++;
  }
  ok(back === small.length, `Every fished-out pond shoal came back (${back}/${small.length})`);
}

// 4b. Gold and stone come back on their tile after about ten minutes
for (const kind of ['gold', 'stone'] as const) {
  const g = fresh(base('arabia'));
  const me = g.human;
  const S = g.grid.size;
  const free = (x: number, y: number) => g.grid.passable(x + 0.5, y + 0.5, false);
  const mine = [...g.nodes.values()].find((n) => n.t === kind && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => free(n.x + dx, n.y + dy)))!;
  ok(mine, `Found a ${kind} mine`);
  const side = [[1, 0], [-1, 0], [0, 1], [0, -1]].find(([dx, dy]) => free(mine.x + dx, mine.y + dy))!;
  const v = g.spawnUnit('villager', me, mine.x + side[0] + 0.5, mine.y + side[1] + 0.5);
  mine.amt = 1;
  g.cmdTarget(me, [v.id], mine.id);
  run(g, 15);
  ok(!g.nodes.has(mine.id), `The ${kind} tile was mined out`);
  g.killUnit(v, 0, true);
  run(g, 400);
  ok(!g.grid.occ[mine.y * S + mine.x], `${kind}: not back after ~7 minutes yet`);
  run(g, 400);
  const back = g.nodes.get(g.grid.occ[mine.y * S + mine.x]);
  ok(back && back.t === kind && back.amt > 0, `${kind} grew back on its tile`);
}

// 5. Archers stand on stone walls, one per segment, and shoot from there
{
  const g = fresh(base('arabia'));
  const me = g.human, foe = me === 1 ? 2 : 1;
  const tc = [...g.buildings.values()].find((b) => b.o === me && b.t === 'town_center')!;
  const [cx, cy] = g.bcenter(tc);
  // a straight wall of 6 segments on free ground
  let wall: { x: number; y: number } | null = null;
  for (let r = 8; r < 30 && !wall; r++) for (let a = 0; a < 24 && !wall; a++) {
    const x = Math.round(cx + Math.cos(a / 3.8) * r), y = Math.round(cy + Math.sin(a / 3.8) * r);
    let fine = true;
    for (let k = 0; k < 6; k++) if (!g.canPlace(me, 'stone_wall', x + k, y, false)) fine = false;
    for (let k = -1; k < 7; k++) for (const dy of [-3, -2, -1, 1, 2, 3]) if (!g.grid.passable(x + k + 0.5, y + dy + 0.5, false)) fine = false;
    if (fine) wall = { x, y };
  }
  ok(wall, 'Found room for a wall');
  const segs = Array.from({ length: 6 }, (_, k) => g.addBuilding('stone_wall', me, wall!.x + k, wall!.y, true));
  const archers = [0, 1, 2].map((k) => g.spawnUnit('crossbowman', me, wall!.x + k + 0.5, wall!.y + 2.5));
  const militia = g.spawnUnit('man_at_arms', me, wall!.x + 4.5, wall!.y + 2.5);
  ok(!g.canGarrison(militia, segs[0]), 'Only foot archers can man a wall');
  ok(!g.canGarrison(g.spawnUnit('cavalry_archer', me, wall!.x + 1, wall!.y + 3), segs[0]), 'Mounted archers cannot');
  for (const t of ['hand_cannoneer', 'musketeer', 'skirmisher', 'longbowman', 'throwing_axeman'] as const) {
    const s = g.spawnUnit(t, me, wall!.x + 5.5, wall!.y + 3);
    ok(g.canGarrison(s, segs[5]), `${t} can man a wall too (ranged foot soldier)`);
    g.units.delete(s.id);
  }
  for (const t of ['monk', 'villager', 'knight', 'mangonel'] as const) {
    const s = g.spawnUnit(t, me, wall!.x + 5.5, wall!.y + 3);
    ok(!g.canGarrison(s, segs[5]), `${t} cannot man a wall`);
    g.units.delete(s.id);
  }
  g.cmdGarrison(me, archers.map((u) => u.id), segs[1].id);
  run(g, 20);
  const on = archers.filter((u) => u.inside && segs.some((s) => s.id === u.inside));
  ok(on.length === 3, `All three archers are on the wall (${on.length})`);
  ok(new Set(on.map((u) => u.inside)).size === 3, 'Each on its own segment');
  ok(segs.every((s) => s.gar.length <= 1), 'No segment holds more than one');
  ok(segs[1].gar.length === 1, 'Someone stands exactly on the clicked segment');
  ok([0, 1, 2].every((k) => segs[k].gar.length === 1), 'The others take the segments right next to it');
  const victim = g.spawnUnit('militia', foe, wall!.x + 2.5, wall!.y - 4);
  victim.task = null;
  const hp0 = victim.hp;
  run(g, 4);
  ok(victim.hp < hp0 || victim.dead !== undefined, 'They shoot an enemy in range');
  ok(archers.every((u) => u.inside), 'And stay on the wall while doing so');
  const view = g.save(); // survives a save
  ok(view.units.filter((u) => u.inside && segs.some((s) => s.id === u.inside)).length === 3, 'Saved with their wall');
  // coming down: one press brings the whole line down
  g.cmdUngarrison(me, segs[0].id);
  ok(archers.every((u) => !u.inside), 'Ungarrison brings all archers of the wall line down');
  ok(archers.every((u) => g.grid.passable(u.x, u.y, false, (o) => o === me)), 'They land on walkable ground');
  // a destroyed segment drops its archer
  g.cmdGarrison(me, [archers[0].id], segs[3].id);
  run(g, 15);
  const seg = g.buildings.get(archers[0].inside!)!;
  ok(seg && seg.id === segs[3].id, 'Archer back on the wall, on the clicked segment');
  g.destroyBuilding(seg, foe);
  ok(!archers[0].inside && archers[0].dead === undefined, 'A destroyed segment drops its archer alive');
  // they come down on the home side (towards the town centre)
  g.cmdGarrison(me, [archers[1].id], segs[4].id);
  run(g, 15);
  ok(archers[1].inside === segs[4].id, 'Archer walks past nearer segments to the clicked one');
  const from = g.buildings.get(archers[1].inside!)!;
  g.cmdUngarrison(me, from.id);
  const [mx, my] = g.bcenter(from);
  ok((archers[1].x - mx) * (cx - mx) + (archers[1].y - my) * (cy - my) > 0, 'Archers step down on the town side of the wall');
  // turning a manned segment into a gate drops its archer instead of trapping it
  g.cmdGarrison(me, [archers[2].id], segs[5].id);
  run(g, 15);
  const manned = g.buildings.get(archers[2].inside!)!;
  ok(manned && manned.id === segs[5].id, 'Archer on the clicked end segment');
  // clicking a manned segment: the next free one beside it
  g.cmdGarrison(me, [archers[0].id], segs[5].id);
  run(g, 15);
  ok(archers[0].inside === segs[4].id, 'Clicked segment taken: the archer takes the free one next to it');
  g.cmdUngarrison(me, segs[4].id);
  g.cmdGarrison(me, [archers[2].id], segs[5].id);
  run(g, 15);
  g.players[me].res.stone += 100;
  ok(g.cmdBuild(me, [], 'gate', manned.x, manned.y), 'A gate replaces the manned segment');
  ok(!archers[2].inside && archers[2].dead === undefined, 'Its archer stepped down');
}

// 5b. Gunpowder foot soldiers (hand cannoneers, musketeers) go up the wall like archers
{
  const g = fresh(base('arabia'));
  const me = g.human;
  const tc = [...g.buildings.values()].find((b) => b.o === me && b.t === 'town_center')!;
  const [cx, cy] = g.bcenter(tc);
  let wall: { x: number; y: number } | null = null;
  for (let r = 8; r < 30 && !wall; r++) for (let a = 0; a < 24 && !wall; a++) {
    const x = Math.round(cx + Math.cos(a / 3.8) * r), y = Math.round(cy + Math.sin(a / 3.8) * r);
    let fine = true;
    for (let k = 0; k < 6; k++) if (!g.canPlace(me, 'stone_wall', x + k, y, false)) fine = false;
    for (let k = -1; k < 7; k++) for (const dy of [-3, -2, -1, 1, 2, 3]) if (!g.grid.passable(x + k + 0.5, y + dy + 0.5, false)) fine = false;
    if (fine) wall = { x, y };
  }
  const segs = Array.from({ length: 6 }, (_, k) => g.addBuilding('stone_wall', me, wall!.x + k, wall!.y, true));
  const guns = (['hand_cannoneer', 'hand_cannoneer', 'musketeer', 'musketeer'] as const).map((t, k) => g.spawnUnit(t, me, wall!.x + k + 0.5, wall!.y + 2.5));
  g.cmdGarrison(me, guns.map((u) => u.id), segs[2].id);
  run(g, 20);
  const on = guns.filter((u) => u.inside && segs.some((s) => s.id === u.inside));
  ok(on.length === 4, `Hand cannoneers and musketeers sent to a wall stand on it (${on.length}/4)`);
}

// 6. Islands: every player on their own island; transports carry troops across
for (const [n, size] of [[2, 120], [3, 120], [4, 144], [6, 144], [8, 168]] as const) {
  const s = base('islands', 11, size);
  s.players = Array.from({ length: n }, (_, i) => ({ civ: 'franks', human: i === 0, team: 0, diff: 1, color: i + 1, name: `P${i}` }));
  const gen = generateMap(s, n);
  gen.grid.computeRegions();
  const regs = gen.starts.map((st) => gen.grid.region[st.cy * gen.grid.size + st.cx]);
  ok(regs.every((r) => r >= 0) && new Set(regs).size === n, `${n} players on ${size}: everyone on their own island`);
  const area = regs.map((r) => gen.grid.region.reduce((c, v) => c + (v === r ? 1 : 0), 0));
  ok(Math.min(...area) > 450, `${n} players on ${size}: islands are big (${Math.min(...area)} tiles or more)`);
}
// 6b. Islands with shared team islands: team mates on one big island, every team on its own
for (const [teams, size, seed] of [[[1, 2], 120, 11], [[1, 1, 2], 120, 6], [[1, 1, 0], 120, 13], [[1, 1, 2, 2], 144, 11], [[1, 2, 1, 2], 144, 5], [[2, 1, 2, 1, 2, 1], 144, 7], [[1, 1, 1, 2, 2, 2], 168, 3], [[1, 1, 2, 0], 144, 9], [[1, 2, 3, 1, 2, 3], 168, 4], [[1, 1, 2, 2, 3, 3, 4, 4], 168, 8]] as const) {
  for (const sd of [seed, seed + 100, seed + 200]) {
    const s = base('islands', sd, size);
    s.teamIslands = true;
    const n = teams.length;
    s.players = teams.map((t, i) => ({ civ: 'franks', human: i === 0, team: t, diff: 1, color: i + 1, name: `P${i}` }));
    const gen = generateMap(s, n);
    gen.grid.computeRegions();
    const regs = gen.starts.map((st) => gen.grid.region[st.cy * gen.grid.size + st.cx]);
    const key = (i: number) => (teams[i] ? 't' + teams[i] : 'p' + i);
    const label = `teams ${teams.join('')} on ${size} seed ${sd}`;
    ok(regs.every((r) => r >= 0), `${label}: every town on land`);
    ok(regs.every((r, i) => regs.every((r2, j) => (key(i) === key(j)) === (r === r2))), `${label}: team mates share an island, enemies apart (${regs.join(',')})`);
    const area = [...new Set(regs)].map((r) => gen.grid.region.reduce((c, v) => c + (v === r ? 1 : 0), 0));
    ok(Math.min(...area) > 450, `${label}: islands are big (${Math.min(...area)})`);
    ok(!gen.grid.terrain.some((t) => t === 2 /* T_SHALLOW */), `${label}: team island is one piece of land, no shallow bridge`);
  }
}
// 6c. Fair islands: about the same land per player, whatever the number of players (a square map favours its corners)
{
  const perPlayer = (g: Game) => {
    const S = g.grid.size, area = new Map<number, number>(), towns = new Map<number, number>();
    for (const r of g.grid.region) area.set(r, (area.get(r) ?? 0) + 1);
    for (const b of g.buildings.values()) if (b.t === 'town_center') { const r = g.grid.region[(b.y + 5) * S + b.x + 2]; towns.set(r, (towns.get(r) ?? 0) + 1); }
    return [...towns].map(([r, k]) => area.get(r)! / k);
  };
  for (const [teams, size] of [[[0, 0, 0], 120], [[0, 0, 0, 0, 0], 144], [[0, 0, 0, 0, 0, 0, 0], 200], [[0, 0, 0, 0, 0, 0, 0, 0], 168], [[1, 1, 2], 120], [[1, 1, 1, 2, 2], 200]] as const) for (const seed of [2, 6, 11]) {
    const s = base('islands', seed, size);
    s.teamIslands = teams[0] === 1;
    s.players = teams.map((t, i) => ({ civ: 'franks', human: i === 0, team: t, diff: 1, color: i + 1, name: `P${i}` }));
    const g = new Game(s), per = perPlayer(g), ratio = Math.max(...per) / Math.min(...per);
    ok(ratio < 1.12, `${teams.length} players (${teams.join('')}) on ${size}, seed ${seed}: islands of the same size (factor ${ratio.toFixed(2)})`);
  }
  // a save from before rebuilds the old map: its towns must not end up in the water
  const s = base('islands', 5, 168);
  s.players = Array.from({ length: 8 }, (_, i) => ({ civ: 'franks', human: i === 0, team: 0, diff: 1, color: i + 1, name: `P${i}` }));
  const old = generateMap(s, 8), again = new Game(s, { ...new Game(s).save(), settings: s });
  ok(old.grid.terrain.every((t, i) => t === again.grid.terrain[i]), 'An older save keeps its island shapes');
}
// 6d. Maps with a coast: the town starts close to it, dry, and with all its resources in reach
for (const [mapType, size, n, far] of [['islands', 120, 2, 30], ['islands', 256, 4, 30], ['islands', 512, 4, 30], ['lakes', 120, 4, 24], ['lakes', 256, 4, 24], ['coastal', 256, 4, 24], ['coastal', 512, 2, 24]] as const) for (const seed of [3, 8]) {
  const s = base(mapType, seed, size);
  s.players = Array.from({ length: n }, (_, i) => ({ civ: 'franks', human: i === 0, team: 0, diff: 1, color: i + 1, name: `P${i}` }));
  const g = new Game(s), S = size, label = `${mapType} ${size}, ${n} players, seed ${seed}`;
  for (const b of [...g.buildings.values()].filter((o) => o.t === 'town_center')) {
    const cx = b.x + 2, cy = b.y + 2;
    let coast = Infinity;
    g.grid.terrain.forEach((t, i) => { if (t === 1 /* T_WATER */) coast = Math.min(coast, Math.hypot((i % S) + 0.5 - cx, Math.floor(i / S) + 0.5 - cy)); });
    ok(coast >= 8 && coast <= far, `${label}: town ${b.o} is near the coast (${coast.toFixed(1)} tiles)`);
    const r = g.grid.landRegionAt(cx, b.y + 5);
    for (const [k, min] of [['berry', 5], ['gold', 8], ['stone', 7], ['tree', 40]] as const) {
      const have = [...g.nodes.values()].filter((o) => o.t === k && Math.hypot(o.x - cx, o.y - cy) < 26).length;
      ok(r >= 0 && have >= min, `${label}: town ${b.o} has ${k} nearby (${have})`);
    }
  }
}
// 6e. Random and fair starts: away from the water, enemies and resources equally far for everyone
for (const [mapType, size, teams, dry] of [
  ['arabia', 120, [0, 0], 13], ['arabia', 120, [0, 0, 0, 0], 13], ['arabia', 168, [0, 0, 0, 0, 0, 0, 0, 0], 13], ['black_forest', 120, [1, 2, 1, 2], 13],
  ['highland', 120, [0, 0, 0], 13], ['oasis', 120, [0, 0, 0, 0], 13], ['lakes', 144, [0, 0, 0, 0], 11], ['coastal', 120, [0, 0, 0, 0], 11],
  ['islands', 96, [0, 0], 14], ['islands', 120, [0, 0, 0, 0], 15], ['islands', 168, [0, 0, 0, 0, 0, 0, 0, 0], 13], ['islands', 256, [1, 1, 2, 2], 17],
] as [Settings['mapType'], number, number[], number][]) {
  const where = new Set<string>();
  for (let seed = 1; seed <= 12; seed++) {
    const s = { ...base(mapType, seed * 7919, size), evenIslands: true, coastalStarts: true, fairStarts: true };
    s.players = teams.map((t, i) => ({ civ: 'franks', human: i === 0, team: t, diff: 1, color: i + 1, name: `P${i}` }));
    const gen = generateMap(s, teams.length), st = gen.starts, label = `${mapType} ${size}, ${teams.length} players, seed ${s.seed}`;
    where.add(`${Math.floor((st[0].cx / size) * 6)},${Math.floor((st[0].cy / size) * 6)}`);
    const near = st.map((a, i) => Math.min(...st.filter((_, j) => j !== i && !(teams[i] && teams[i] === teams[j])).map((b) => Math.hypot(a.cx - b.cx, a.cy - b.cy))));
    ok(Math.max(...near) / Math.min(...near) < 1.2, `${label}: nearest enemy equally far (${near.map(Math.round).join(', ')})`);
    for (const a of st) {
      let water = Infinity;
      gen.grid.terrain.forEach((t, i) => { if (t === 1 /* T_WATER */) water = Math.min(water, Math.hypot((i % size) + 0.5 - a.cx, Math.floor(i / size) + 0.5 - a.cy)); });
      ok(water >= dry, `${label}: town away from the water (${water.toFixed(1)})`);
    }
    // a patch belongs to the closest town
    const owned = (kind: string, r: number) => st.map((a) => gen.nodes.filter((n) => n.t === kind && Math.hypot(n.x - a.cx, n.y - a.cy) < r && st.every((b) => Math.hypot(n.x - a.cx, n.y - a.cy) <= Math.hypot(n.x - b.cx, n.y - b.cy))).length);
    for (const [kind, min] of [['berry', 6], ['gold', 11], ['stone', 8], ['tree', 80]] as const) {
      const have = owned(kind, 30);
      ok(Math.min(...have) >= min, `${label}: everyone has ${kind} (${have.join(', ')})`);
      const all = owned(kind, Infinity);
      if (kind === 'gold' || kind === 'stone') ok(Math.max(...all) - Math.min(...all) <= 6, `${label}: the same ${kind} on everyone's side of the map (${all.join(', ')})`);
    }
  }
  ok(where.size >= 6, `${mapType} ${size}: player 1 starts all over the map (${where.size} areas in 12 games)`);
}
{
  // without the option the teams still get one island each per player
  const s = base('islands', 11, 144);
  s.players = [1, 1, 2, 2].map((t, i) => ({ civ: 'franks', human: i === 0, team: t, diff: 1, color: i + 1, name: `P${i}` }));
  const gen = generateMap(s, 4);
  gen.grid.computeRegions();
  ok(new Set(gen.starts.map((st) => gen.grid.region[st.cy * gen.grid.size + st.cx])).size === 4, 'Teams without the option: own island each');
}
{
  const g = fresh(base('islands'));
  const me = g.human, foe = me === 1 ? 2 : 1;
  const myTc = [...g.buildings.values()].find((b) => b.o === me && b.t === 'town_center')!;
  const foeTc = [...g.buildings.values()].find((b) => b.o === foe && b.t === 'town_center')!;
  const homeR = g.grid.landRegionAt(...g.bcenter(myTc)), foeR = g.grid.landRegionAt(...g.bcenter(foeTc));
  ok(homeR !== foeR, 'The two towns are on different islands');
  // walking over is impossible
  const S = g.grid.size;
  let shore: [number, number] | null = null, sea: [number, number] | null = null, beach: [number, number] | null = null, bd = Infinity;
  const [fx, fy] = g.bcenter(foeTc);
  for (let y = 1; y < S - 1; y++) for (let x = 1; x < S - 1; x++) {
    const i = y * S + x;
    if (g.grid.region[i] === homeR && g.grid.landOk(i)) {
      const w = [[1, 0], [-1, 0], [0, 1], [0, -1]].find(([dx, dy]) => g.grid.passable(x + dx + 0.5, y + dy + 0.5, true));
      const d = Math.hypot(x - fx, y - fy);
      if (w && d < bd) { bd = d; shore = [x + 0.5, y + 0.5]; sea = [x + w[0] * 2 + 0.5, y + w[1] * 2 + 0.5]; }
    }
  }
  let bb = Infinity;
  for (let y = 1; y < S - 1; y++) for (let x = 1; x < S - 1; x++) {
    const i = y * S + x;
    if (g.grid.region[i] !== foeR || !g.grid.landOk(i)) continue;
    if (![[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => g.grid.passable(x + dx + 0.5, y + dy + 0.5, true))) continue;
    const d = Math.hypot(x - shore![0], y - shore![1]);
    if (d < bb) { bb = d; beach = [x + 0.5, y + 0.5]; }
  }
  ok(shore && sea && beach, 'Found a shore, the sea and an enemy beach');
  const troops: Unit[] = [0, 1, 2, 3, 4].map((k) => g.spawnUnit('knight', me, shore![0] + (k % 2) * 0.4, shore![1] + Math.floor(k / 2) * 0.4));
  g.cmdMove(me, troops.map((u) => u.id), fx, fy);
  run(g, 60);
  ok(troops.every((u) => g.grid.landRegionAt(u.x, u.y) === homeR), 'Land units cannot walk to the enemy island');
  const ferry = g.spawnUnit('transport_ship', me, sea![0], sea![1]);
  g.cmdGarrison(me, troops.map((u) => u.id), ferry.id);
  run(g, 40);
  ok(ferry.cargo!.length === 5, `All five board the transport (${ferry.cargo!.length})`);
  g.cmdUnload(me, [ferry.id], beach![0], beach![1]);
  run(g, 120);
  ok(ferry.cargo!.length === 0, 'The transport unloaded');
  ok(troops.every((u) => !u.inside && g.grid.landRegionAt(u.x, u.y) === foeR), 'The troops stand on the enemy island');
}
// transport upgrades at the dock: +5 units per age (Larger Hulls, Reinforced Hulls, Great Transports)
{
  const g = fresh(base('islands'));
  const me = g.human, p = g.players[me];
  p.age = 4; p.res = { food: 9999, wood: 9999, gold: 9999, stone: 9999 };
  const S = g.grid.size;
  const myTc = [...g.buildings.values()].find((b) => b.o === me && b.t === 'town_center')!;
  const [tx, ty] = g.bcenter(myTc);
  let spot: [number, number] | null = null, sd = Infinity;
  for (let y = 2; y < S - 4; y++) for (let x = 2; x < S - 4; x++) {
    const d = Math.hypot(x - tx, y - ty);
    if (d < sd && g.canPlace(me, 'dock', x, y, false)) { sd = d; spot = [x, y]; }
  }
  ok(spot, 'Found a dock spot');
  const dock = g.addBuilding('dock', me, spot![0], spot![1], true);
  const ship = g.spawnUnit('transport_ship', me, spot![0] + 1.5, spot![1] + 1.5);
  const hp0 = ship.hp;
  const caps: number[] = [];
  for (const id of ['larger_hulls', 'reinforced_hulls', 'great_transports']) {
    ok(g.cmdResearch(me, dock.id, id), `${id} can be researched`);
    run(g, 70);
    ok(p.techs.includes(id), `${id} researched`);
    caps.push(unitStatsOf(g, me).cargo);
  }
  ok(caps.join() === '10,15,20', `Transport capacity grows per age (${caps.join(', ')})`);
  ok(ship.hp > hp0 + 150, `The ship already afloat got the extra HP (${hp0} -> ${ship.hp})`);
  // twenty soldiers board one ship
  const [sx, sy] = [ship.x, ship.y];
  let land: [number, number] | null = null, ld = Infinity;
  for (let y = 1; y < S - 1; y++) for (let x = 1; x < S - 1; x++) {
    const d = Math.hypot(x - sx, y - sy);
    if (d < ld && g.grid.landOk(y * S + x) && g.grid.landRegionAt(x, y) === g.grid.landRegionAt(tx, ty)) { ld = d; land = [x + 0.5, y + 0.5]; }
  }
  const army = Array.from({ length: 22 }, (_, k) => g.spawnUnit('man_at_arms', me, land![0] + (k % 3) * 0.3 - 0.3, land![1] + Math.floor(k / 3) * 0.3 - 1));
  g.cmdGarrison(me, army.map((u) => u.id), ship.id);
  run(g, 60);
  ok(ship.cargo!.length === 20, `20 soldiers fit in after all three upgrades (${ship.cargo!.length})`);
}
// auto ferry: land units ordered onto another island take a transport ship by themselves
{
  const g = fresh(base('islands'));
  const me = g.human, foe = me === 1 ? 2 : 1;
  const myTc = [...g.buildings.values()].find((b) => b.o === me && b.t === 'town_center')!;
  const foeTc = [...g.buildings.values()].find((b) => b.o === foe && b.t === 'town_center')!;
  const [hx, hy] = g.bcenter(myTc), [fx, fy] = g.bcenter(foeTc);
  const homeR = g.grid.landRegionAt(hx, hy), foeR = g.grid.landRegionAt(fx, fy);
  const S = g.grid.size;
  // a ship somewhere off our coast, the army at home
  let sea: [number, number] | null = null, sd = Infinity;
  for (let y = 1; y < S - 1; y++) for (let x = 1; x < S - 1; x++) {
    const i = y * S + x;
    if (!g.grid.waterOk(i)) continue;
    const d = Math.hypot(x - hx, y - hy);
    if (d > 12 && d < sd) { sd = d; sea = [x + 0.5, y + 0.5]; }
  }
  const msgs: string[] = [];
  const army = Array.from({ length: 7 }, (_, k) => g.spawnUnit(k < 4 ? 'knight' : 'crossbowman', me, hx + 4 + (k % 3), hy + 4 + Math.floor(k / 3)));
  // no ship yet: a hint, and nobody gets lost
  g.cmdMove(me, army.map((u) => u.id), fx + 6, fy + 6);
  msgs.push(...g.events.filter((e) => e.k === 'msg').map((e) => e.text!));
  ok(msgs.some((t) => /Transport Ship/.test(t)), 'Without a ship the player is told to build one');
  ok(g.ferries.length === 0, 'No ferry without a ship');
  g.cmdStop(me, army.map((u) => u.id));
  const ship = g.spawnUnit('transport_ship', me, sea![0], sea![1]);
  // a spot on the enemy island out of reach of its town centre
  let dest: [number, number] = [fx, fy], dd = 0;
  for (let y = 1; y < S - 1; y++) for (let x = 1; x < S - 1; x++) {
    const i = y * S + x;
    if (g.grid.region[i] !== foeR || !g.grid.landOk(i)) continue;
    const d = Math.hypot(x - fx, y - fy);
    if (d > dd && d < 22) { dd = d; dest = [x + 0.5, y + 0.5]; }
  }
  const destR = g.grid.landRegionAt(...dest);
  ok(destR === foeR && dd > 14, 'The target spot is on the enemy island');
  g.cmdMove(me, army.map((u) => u.id), dest[0], dest[1]);
  ok(g.ferries.length === 1 && g.ferries[0].units.length === 5, `One ship takes the first five (${g.ferries[0]?.units.length})`);
  const save = g.save();
  ok(save.ferries?.length === 1, 'The ferry is saved');
  run(g, 240);
  const over = army.filter((u) => u.dead === undefined && !u.inside && g.grid.landRegionAt(u.x, u.y) === foeR);
  ok(over.length === 5, `Five units crossed to the enemy island (${over.length})`);
  ok(over.every((u) => Math.hypot(u.x - dest[0], u.y - dest[1]) < 8), 'And walked on to where the player clicked');
  ok(army.filter((u) => g.grid.landRegionAt(u.x, u.y) === homeR).length === 2, 'The two without room stayed home');
  ok(g.ferries.length === 0, 'The ferry is done');
  // attack order on an enemy building across the sea
  const rest = army.filter((u) => g.grid.landRegionAt(u.x, u.y) === homeR).map((u) => u.id);
  g.cmdTarget(me, rest, foeTc.id);
  ok(g.ferries.length === 1, 'Attacking a building on the other island uses the ferry too');
  const tcHp = foeTc.hp;
  run(g, 300);
  ok(rest.every((id) => { const u = g.units.get(id); return !u || u.dead !== undefined || g.grid.landRegionAt(u.x, u.y) === foeR; }), 'They land on the enemy island');
  ok(foeTc.hp < tcHp, `And attack the town centre (${tcHp} -> ${Math.round(foeTc.hp)})`);
  // Industrial Age: the ship becomes a steam ferry that takes hundreds of units at once
  const host = g.addBuilding('dock', me, ...(() => { for (let y = 1; y < S - 4; y++) for (let x = 1; x < S - 4; x++) if (g.canPlace(me, 'dock', x, y, false) && Math.hypot(x - hx, y - hy) < 40) return [x, y] as [number, number]; throw new Error('no dock'); })(), true);
  const pl = g.players[me];
  pl.age = 6; pl.res = { food: 9000, wood: 9000, gold: 9000, stone: 9000 };
  g.units.delete(ship.id);
  const old = g.spawnUnit('transport_ship', me, sea![0], sea![1]);
  ok(g.cmdResearch(me, host.id, 'steam_ferry_up'), 'The Dock researches the Steam Ferry');
  run(g, 85);
  ok((old.t as string) === 'steam_ferry' && unitStats(pl, old.t).cargo === 300 && g.trainable(host).includes('steam_ferry'), 'Transport Ships turn into ferries for 300 units');
  const free: number[] = [];
  for (let i = 0; i < S * S; i++) if (g.grid.region[i] === homeR && g.grid.landOk(i)) free.push(i);
  free.sort((a, b) => Math.hypot((a % S) - hx, a / S - hy) - Math.hypot((b % S) - hx, b / S - hy));
  const crowd = Array.from({ length: 300 }, (_, k) => g.spawnUnit('rifleman', me, (free[k >> 1] % S) + 0.3 + (k % 2) * 0.4, Math.floor(free[k >> 1] / S) + 0.5));
  g.cmdMove(me, crowd.map((u) => u.id), dest[0], dest[1]);
  ok(g.ferries.length === 1 && g.ferries[0].units.length === 300, 'One ferry takes all 300');
  let max = 0;
  const t0 = g.time;
  while (g.ferries.length && g.time - t0 < 500) { g.tick(); max = Math.max(max, old.cargo!.length); }
  ok(max === 300, `All 300 are aboard at once (${max})`);
  run(g, 30);
  const ashore = crowd.filter((u) => u.dead === undefined && !u.inside && g.grid.landRegionAt(u.x, u.y) === foeR).length;
  ok(ashore === 300, `All 300 cross the sea (${ashore}, ${(g.time - t0).toFixed(0)} s)`);
  ok(crowd.filter((u) => Math.hypot(u.x - dest[0], u.y - dest[1]) < 14).length > 250, 'And walk on to the target');
  // a move on the same island is a plain move
  const n0 = g.ferries.length;
  g.cmdMove(me, [over[0].id], over[0].x + 3, over[0].y);
  ok(g.ferries.length === n0 && over[0].task?.k === 'move', 'Moving on the same island needs no ship');
}
// Renaissance: fifth age with new units, the bank and age-5 research at every building
{
  const s = base('arabia');
  s.startAge = 4;
  const g = fresh(s);
  const me = g.human, p = g.players[me];
  p.res = { food: 50000, wood: 50000, gold: 50000, stone: 50000 };
  const tc = [...g.buildings.values()].find((b) => b.o === me && b.t === 'town_center')!;
  const spot = (t: BuildingKey) => {
    for (let r = 5; r < 30; r++) for (let a = 0; a < 24; a++) {
      const x = Math.round(tc.x + Math.cos(a / 24 * Math.PI * 2) * r), y = Math.round(tc.y + Math.sin(a / 24 * Math.PI * 2) * r);
      if (g.canPlace(me, t, x, y, false)) return g.addBuilding(t, me, x, y, true);
    }
    throw new Error('no room for ' + t);
  };
  ok(AGE_NAMES[5] === 'Renaissance', 'The fifth age is the Renaissance');
  ok(g.techBlock(me, 'renaissance_age')?.includes('Castle Age buildings (0/2) for the Renaissance') || g.techBlock(me, 'renaissance_age')?.includes('Castle Age'), `Needs two Castle Age buildings first (${g.techBlock(me, 'renaissance_age')})`);
  spot('university'); spot('monastery');
  ok(!g.techBlock(me, 'renaissance_age'), 'With a University and a Monastery the Renaissance can be researched');
  ok(g.buildBlock(me, 'bank'), 'No bank before the Renaissance');
  ok(g.cmdResearch(me, tc.id, 'renaissance_age'), 'Renaissance research starts');
  run(g, 240);
  ok(p.age === 5, `Advanced to the Renaissance (age ${p.age})`);
  // new units at their buildings
  const where: [BuildingKey, UnitKey][] = [['barracks', 'musketeer'], ['stable', 'cuirassier'], ['siege_workshop', 'field_cannon']];
  for (const [bt, ut] of where) {
    const b = spot(bt);
    ok(g.trainable(b).includes(ut) && !g.trainBlock(b, ut), `${ut} can be trained at the ${bt}`);
    ok(g.cmdTrain(me, b.id, ut, 1), `${ut} training starts`);
  }
  run(g, 45);
  for (const [, ut] of where) ok([...g.units.values()].some((u) => u.o === me && u.t === ut), `A ${ut} was trained`);
  // bank: needs a market, earns gold, banking makes it earn more
  ok(g.buildBlock(me, 'bank'), 'The bank needs a market');
  const market = spot('market');
  ok(!g.buildBlock(me, 'bank'), 'With a market the bank can be built');
  spot('bank');
  const g0 = p.res.gold; run(g, 20);
  const earned = p.res.gold - g0;
  ok(earned > 9 && earned < 11, `The bank earns about 10 gold in 20 s (${earned.toFixed(1)})`);
  ok(g.cmdResearch(me, market.id, 'banking'), 'Banking starts at the market');
  run(g, 75);
  const g1 = p.res.gold; run(g, 20);
  ok(p.res.gold - g1 > 14, `Banking raises the interest (${(p.res.gold - g1).toFixed(1)})`);
  spot('bank');
  ok(g.buildBlock(me, 'bank'), 'At most two banks');
  // age-5 research at every production building
  const age5 = Object.values(TECH_BY_ID).filter((t) => t.age === 5);
  const hosts = new Set(age5.map((t) => t.at));
  for (const h of ['town_center', 'mill', 'lumber_camp', 'mining_camp', 'dock', 'barracks', 'archery_range', 'stable', 'blacksmith', 'university', 'monastery', 'siege_workshop', 'castle', 'market'] as BuildingKey[]) ok(hosts.has(h), `${h} has Renaissance research`);
  const before = techCost(p, 'gunnery').wood!;
  ok(g.cmdResearch(me, tc.id, 'printing_press'), 'Printing Press starts');
  run(g, 85);
  ok(techCost(p, 'gunnery').wood! < before, `Printing Press makes research cheaper (${before} → ${techCost(p, 'gunnery').wood})`);
  const mus = [...g.units.values()].find((u) => u.o === me && u.t === 'musketeer')!;
  const atk0 = unitStats(p, 'musketeer').atk, hp0 = mus.hp;
  const bs = spot('blacksmith');
  ok(g.cmdResearch(me, bs.id, 'rifled_barrels'), 'Rifled Barrels starts');
  const brk = [...g.buildings.values()].find((b) => b.o === me && b.t === 'barracks')!;
  ok(g.cmdResearch(me, brk.id, 'pike_and_shot'), 'Pike and Shot starts');
  run(g, 95);
  ok(unitStats(p, 'musketeer').atk === atk0 + 3, 'Rifled Barrels: gunpowder +3 attack');
  ok(mus.hp === hp0 + 15, `Pike and Shot heals existing musketeers to +15 HP (${hp0} → ${mus.hp})`);
  const sv = g.save();
  const g2 = new Game(sv.settings, JSON.parse(JSON.stringify(sv)));
  ok(g2.players[me].age === 5 && g2.players[me].techs.includes('printing_press'), 'Renaissance survives save and load');
  // a game can start in the Renaissance, and the frigate sails
  const s5 = base('coastal'); s5.startAge = 5;
  const g5 = fresh(s5);
  ok(g5.players[g5.human].age === 5, 'A game can start in the Renaissance');
}
// Industrial Age: a sixth age that costs a fortune, with new units, the factory and age-6 research at every building
{
  const s = base('arabia');
  s.startAge = 5;
  const g = fresh(s);
  const me = g.human, p = g.players[me];
  p.res = { food: 9999, wood: 90000, gold: 90000, stone: 90000 };
  const tc = [...g.buildings.values()].find((b) => b.o === me && b.t === 'town_center')!;
  const spot = (t: BuildingKey) => {
    for (let r = 5; r < 40; r++) for (let a = 0; a < 24; a++) {
      const x = Math.round(tc.x + Math.cos(a / 24 * Math.PI * 2) * r), y = Math.round(tc.y + Math.sin(a / 24 * Math.PI * 2) * r);
      if (g.canPlace(me, t, x, y, false)) return g.addBuilding(t, me, x, y, true);
    }
    throw new Error('no room for ' + t);
  };
  ok(AGE_NAMES[6] === 'Industrial Age', 'The sixth age is the Industrial Age');
  const price = techCost(p, 'industrial_age');
  ok((['food', 'wood', 'gold', 'stone'] as const).every((r) => (price[r] ?? 0) >= 10000), 'It costs at least 10,000 of every resource');
  spot('market'); spot('bank');
  ok(g.techBlock(me, 'industrial_age')?.includes('University'), `Needs a Bank and a University (${g.techBlock(me, 'industrial_age')})`);
  spot('university');
  ok(!g.techBlock(me, 'industrial_age'), 'With a Bank and a University it can be researched');
  ok(!g.cmdResearch(me, tc.id, 'industrial_age'), 'One food short of 10,000 is not enough');
  ok(g.buildBlock(me, 'factory'), 'No factory before the Industrial Age');
  p.res.food = 90000;
  ok(g.cmdResearch(me, tc.id, 'industrial_age') && p.res.stone === 80000, 'The research starts and is paid for');
  run(g, 305);
  ok(p.age === 6, `Advanced to the Industrial Age (age ${p.age})`);
  // new units; the line units come as upgrades
  p.techs.push('chemistry');
  const brk = spot('barracks'), stb = spot('stable'), shop = spot('siege_workshop');
  for (const [b, ut] of [[stb, 'dragoon'], [shop, 'gatling_gun']] as const) ok(g.trainable(b).includes(ut) && g.cmdTrain(me, b.id, ut, 1), `${ut} training starts`);
  const old = g.spawnUnit('musketeer', me, tc.x - 3, tc.y - 3), gun = g.spawnUnit('bombard_cannon', me, tc.x - 4, tc.y - 3);
  ok(g.cmdResearch(me, brk.id, 'rifleman_up') && g.cmdResearch(me, shop.id, 'howitzer_up'), 'Rifleman and Howitzer upgrades start');
  run(g, 150);
  for (const ut of ['dragoon', 'gatling_gun']) ok([...g.units.values()].some((u) => u.o === me && u.t === ut), `A ${ut} was trained`);
  ok(old.t === 'rifleman' && gun.t === 'howitzer', `Musketeers and Bombard Cannons are upgraded (${old.t}, ${gun.t})`);
  // factory: food or gold, faster with the assembly line, at most two; the choice survives a save
  const f = spot('factory');
  const made = (r: 'food' | 'gold', sec = 20) => { const a = p.res[r]; run(g, sec); return p.res[r] - a; };
  const bankGold = made('gold');
  ok(made('food') > 29, 'A factory makes about 30 food in 20 s');
  g.cmdFactory(me, f.id, true);
  ok(made('gold') > bankGold + 29, 'Switched to gold it makes gold');
  g.cmdFactory(2, f.id, false);
  ok(f.make === 'gold', 'Nobody else can switch it');
  ok(g.cmdResearch(me, f.id, 'assembly_line'), 'Assembly Line starts at the factory');
  run(g, 95);
  ok(made('gold') > bankGold + 44, 'The Assembly Line makes 50% more');
  const sv = g.save();
  const g2 = new Game(sv.settings, JSON.parse(JSON.stringify(sv)));
  ok(g2.players[me].age === 6 && g2.buildings.get(f.id)?.make === 'gold', 'The Industrial Age and the factory setting survive save and load');
  spot('factory');
  ok(g.buildBlock(me, 'factory'), 'At most two factories');
  const hosts = new Set(Object.values(TECH_BY_ID).filter((t) => t.age === 6).map((t) => t.at));
  for (const h of ['town_center', 'mill', 'lumber_camp', 'mining_camp', 'dock', 'barracks', 'archery_range', 'stable', 'blacksmith', 'university', 'monastery', 'siege_workshop', 'castle', 'market', 'factory', 'train_station'] as BuildingKey[]) ok(hosts.has(h), `${h} has Industrial Age research`);
  // trains: board at one station, get off at another; soldiers only, own stations only, same land only
  const st1 = spot('train_station'), men = Array.from({ length: 22 }, (_, i) => g.spawnUnit('rifleman', me, st1.x + 4.5, st1.y + 0.1 * i));
  g.cmdGarrison(me, men.map((u) => u.id), st1.id);
  run(g, 15);
  ok(st1.gar.length === 20, `20 soldiers board, two stay behind (${st1.gar.length})`);
  ok(g.railTargets(st1).length === 0, 'One station alone has nowhere to go');
  const far = (min: number, max: number) => {
    for (let y = 2; y < g.grid.size - 6; y += 3) for (let x = 2; x < g.grid.size - 6; x += 3) {
      const d = Math.hypot(x - st1.x, y - st1.y);
      if (d > min && d < max && g.canPlace(me, 'train_station', x, y, false) && g.grid.landRegionAt(x, y) === g.grid.landRegionAt(st1.x, st1.y)) return g.addBuilding('train_station', me, x, y, true);
    }
    throw new Error('no room for the second station');
  };
  const st2 = far(45, 70), trains = () => [...g.units.values()].filter((u) => u.t === 'train' && u.dead === undefined);
  const tracks = () => [...g.buildings.values()].filter((b) => b.t === 'rail_track');
  const theirs = g.addBuilding('train_station', 2, st2.x + 6, st2.y, true);
  ok(!g.cmdRail(me, st1.id, theirs.id) && !g.cmdRail(2, st1.id, st2.id), 'No train to an enemy station or by a stranger');
  const plan = g.railPlan(me, st1, st2)!;
  ok(plan && plan.gaps > 40 && plan.gaps <= plan.route.length, `The route is planned by itself (${plan?.gaps} tiles)`);
  const onStation = (r: number[]) => r.filter((i) => g.buildings.get(g.grid.occ[i])?.t === 'train_station');
  ok(onStation(plan.route).every((i) => [st1, st2].some((s) => i % g.grid.size === s.x + 3)), 'Trains enter and leave a station on its track');
  p.res.wood = 5000; p.res.gold = 5000;
  ok(g.cmdRail(me, st1.id, st2.id) && trains().length === 1 && !st1.gar.length, 'The train leaves with everyone aboard, no villager needed');
  ok(!g.cmdRail(me, st1.id, st2.id), 'One train at a time leaves a station');
  const [t1] = trains();
  run(g, 15);
  ok(tracks().length > 10 && tracks().length < plan.gaps && Math.hypot(t1.x - st1.x, t1.y - st1.y) > 8, `The crew lays track in front of the train (${tracks().length} tiles after 15 s)`);
  ok(men.slice(0, 20).every((u) => u.inside === t1.id), 'The passengers ride along');
  const sv2 = JSON.parse(JSON.stringify(g.save())), g3 = new Game(sv2.settings, sv2);
  const off = (h: Game, s: { x: number; y: number }) => men.filter((u) => { const v = h.units.get(u.id)!; return !v.inside && Math.hypot(v.x - s.x, v.y - s.y) < 14; });
  run(g3, 90);
  ok(off(g3, st2).length === 20, 'A saved ride arrives after loading');
  // out of wood: the train waits, and goes on when there is some
  const w0 = p.res.wood; p.res.wood = 0;
  const n0 = tracks().length;
  run(g, 5);
  ok(tracks().length === n0 && !!t1.poor, 'Without wood the train waits');
  p.res.wood = w0;
  // something is built across the route: the crew finds another way
  const ahead = t1.route![t1.ri! + 6], S = g.grid.size;
  g.addBuilding('stone_wall', 2, ahead % S, (ahead / S) | 0, true);
  run(g, 90);
  const there = off(g, st2);
  ok(there.length === 20 && !trains().length, `All 20 get off at the other station (${there.length})`);
  ok(5000 - w0 > 0 && g.railPlan(me, st1, st2)!.gaps === 0, 'Now the track is complete');
  // riding on finished track
  const ride = () => {
    const t0 = g.time;
    while (trains().length && g.time - t0 < 200) g.tick();
    return g.time - t0;
  };
  const wood = p.res.wood;
  g.cmdRail(me, st2.id, st1.id);
  const len = g.railPlan(me, st2, st1)!.route.length, slow = ride(), walk = len / unitStats(p, 'rifleman').speed;
  ok(walk / slow > 4 && walk / slow < 7, `About five times as fast as on foot (${(walk / slow).toFixed(1)})`);
  ok(p.res.wood === wood, 'Finished track costs nothing more');
  ok(g.cmdResearch(me, st1.id, 'steel_rails'), 'Steel Rails starts at the station');
  run(g, 85);
  g.cmdRail(me, st1.id, st2.id);
  const fast = ride();
  ok(Math.abs(fast * 2 - slow) < 1, `Steel Rails halve the ride (${slow.toFixed(1)} s, ${fast.toFixed(1)} s)`);
  // an enemy breaks the track: the next train stops there and mends it
  const mid = tracks()[Math.floor(tracks().length / 2)];
  g.destroyBuilding(mid, 2);
  ok(g.railPlan(me, st1, st2)!.gaps >= 1, 'A destroyed tile leaves a gap');
  g.cmdRail(me, st1.id, st2.id);
  let mending = false;
  for (let t0 = g.time; trains().length && g.time - t0 < 100;) { g.tick(); mending ||= trains()[0]?.anim === 'work'; }
  ok(mending && g.railPlan(me, st1, st2)!.gaps === 0, 'The next train mends the gap');
  // a train destroyed on the way, and a station lost: everyone gets off where the train is
  const aboard = (s: Building) => { g.cmdGarrison(me, there.map((u) => u.id), s.id); run(g, 50); return s.gar.length; };
  const n1 = aboard(st2);
  g.cmdRail(me, st2.id, st1.id);
  run(g, 3);
  const hit = trains()[0];
  g.killUnit(hit, 2);
  ok(n1 > 10 && there.every((u) => u.dead === undefined && !u.inside) && there.filter((u) => Math.hypot(u.x - hit.x, u.y - hit.y) < 5).length === n1, `A destroyed train: its ${n1} passengers get off alive`);
  g.addBuilding('stable', me, 1, 1, true);
  aboard(st2);
  g.cmdRail(me, st2.id, st1.id);
  run(g, 2);
  g.destroyBuilding(st1, 2);
  run(g, 1);
  ok(!trains().length && there.every((u) => !u.inside && u.dead === undefined), 'Destination destroyed: the train stops and everyone gets off');
  // towers and castles fire cannonballs instead of arrows; the garrison fires rifles
  for (const [t, balls] of [['watch_tower', 1], ['castle', 4]] as const) {
    const b = spot(t), foe = g.spawnUnit('champion', 2, b.x + buildingDef(t).size + 2, b.y + 0.5);
    const guest = g.spawnUnit('rifleman', me, b.x - 0.6, b.y + 0.5);
    g.cmdGarrison(me, [guest.id], b.id);
    foe.hp = 1e6;
    run(g, 3);
    const volley = () => {
      g.projectiles.length = 0; b.cd = 0; b.tgt = foe.id;
      foe.x = b.x + buildingDef(t).size + 2; foe.y = b.y + 0.5;
      g.tick();
      return g.projectiles.filter((x) => x.src === b.id);
    };
    const now = volley(), ball = now.filter((x) => x.kind === 'cannon');
    ok(ball.length === balls && ball.every((x) => x.splash > 0), `${t}: ${balls} exploding cannonball(s) per volley (${ball.length})`);
    ok(b.gar.length === 1 && now.filter((x) => x.kind === 'bullet').length === 1 && !now.some((x) => x.kind === 'arrow'), `${t}: the garrison fires a rifle, no arrows`);
    p.age = 5;
    const old = volley();
    ok(old.length === balls + 1 && old.every((x) => x.kind === 'arrow'), `${t}: still arrows in the Renaissance`);
    ok(ball[0].atk === old[0].atk * 2, `${t}: a cannonball does twice the damage of an arrow (${old[0].atk} -> ${ball[0].atk})`);
    p.age = 6;
    p.techs.push('gun_batteries');
    ok(volley()[0].atk === ball[0].atk * 1.5, `${t}: Gun Batteries add 50%`);
    p.techs.pop();
    g.projectiles.length = 0;
    foe.hp = 1;
  }
  const isle = base('islands'); isle.startAge = 6;
  const gi = fresh(isle);
  ok(gi.buildBlock(gi.human, 'train_station') === null, 'Train Stations on island maps too');
  const s6 = base('coastal'); s6.startAge = 6;
  const g6 = fresh(s6);
  ok(g6.players[g6.human].age === 6, 'A game can start in the Industrial Age');
}
// naval mines: researched at the Dock, laid by warships, set off by enemy ships only
{
  const s = base('islands');
  s.startAge = 6;
  const g = fresh(s), me = g.human, foe = me === 1 ? 2 : 1, p = g.players[me], S = g.grid.size;
  // open water, 10 tiles clear in every direction
  const open = (x: number, y: number) => { for (let j = -10; j <= 10; j++) for (let i = -10; i <= 10; i++) if (!g.grid.inb(x + i, y + j) || !g.grid.waterOk((y + j) * S + x + i)) return false; return true; };
  let sea: [number, number] | null = null;
  for (let y = 10; y < S - 10 && !sea; y++) for (let x = 10; x < S - 10 && !sea; x++) if (open(x, y)) sea = [x + 0.5, y + 0.5];
  ok(sea, 'Found open water');
  const [mx, my] = sea!;
  const ship = g.spawnUnit('ironclad_ship', me, mx - 6, my), boat = g.spawnUnit('fishing_ship', me, mx - 6, my + 3);
  p.res = { food: 0, wood: 1000, gold: 1000, stone: 0 };
  g.cmdMine(me, [ship.id], mx, my);
  ok(!ship.task, 'No mines before the research');
  ok(TECH_BY_ID.naval_mines.at === 'dock' && TECH_BY_ID.naval_mines.age === 6, 'Researched at the Dock in the Industrial Age');
  p.techs.push('naval_mines');
  ok(!g.canMine(boat), 'Fishing ships lay no mines');
  const tc = [...g.buildings.values()].find((b) => b.o === me)!;
  g.cmdMine(me, [ship.id], tc.x - 2, tc.y);
  ok(!ship.task, 'No mines on land');
  g.cmdMine(me, [ship.id, boat.id], mx, my);
  g.cmdMine(me, [ship.id, boat.id], mx, my + 4);
  run(g, 25);
  ok(g.mines.size === 2 && p.res.wood === 1000 - 2 * MINE.cost.wood!, `Two orders in a row, two mines, both paid (${g.mines.size})`);
  g.cmdMine(me, [ship.id], mx, my);
  ok(!ship.task, 'One mine per tile');
  // own ships are safe, enemy ships are not
  const own = g.spawnUnit('galley', me, mx + 1, my);
  run(g, 5);
  ok(g.mines.size === 2 && own.hp === unitStats(p, 'galley').hp, 'Own ships sail through');
  g.killUnit(own, 0); g.killUnit(ship, 0);
  const at = (d: number) => { const u = g.spawnUnit('frigate', foe, mx, my - d); u.stance = 3; run(g, 0.3); return u; };
  const far = at(MINE.range + 0.6);
  ok(g.mines.size === 2, 'Nothing happens three tiles away');
  far.x = -99; g.units.delete(far.id);
  // a save keeps the mines; a save from before there were mines still loads
  const save = JSON.parse(JSON.stringify(g.save()));
  ok(new Game(save.settings, save).mines.size === 2, 'Mines are saved');
  delete save.mines;
  const old = new Game(save.settings, save);
  run(old, 2);
  ok(old.mines.size === 0, 'An older save without mines loads and runs');
  const near = at(MINE.range - 0.2);
  ok(g.mines.size === 1 && near.hp === unitStats(g.players[foe], 'frigate').hp - MINE.atk + unitStats(g.players[foe], 'frigate').armorM, `A mine goes off within ${MINE.range} tiles (${near.hp} HP left)`);
  ok(g.events.some((e) => e.k === 'hit' && e.t === 'mine'), 'With an explosion');
  // a fresh mine is not live yet, and without resources none is laid
  p.res.wood = MINE.cost.wood!;
  const layer = g.spawnUnit('galley', me, mx, my);
  for (const u of g.units.values()) if (u.o === foe) g.units.delete(u.id);
  g.cmdMine(me, [layer.id], mx, my); g.cmdMine(me, [layer.id], mx + 2, my);
  run(g, 10);
  ok(g.mines.size === 2 && p.res.wood === 0 && !layer.task, 'Without wood the second mine is not laid');
  g.defeat(p);
  ok(g.mines.size === 0, 'A defeated player leaves no mines');
}
// the computer sails over too
{
  const s = base('islands', 42, 120);
  s.startAge = 1; s.startRes = 'standard'; s.popCap = 150; s.reveal = 'normal';
  s.players = [
    { civ: 'britons', human: true, team: 0, diff: 1, color: 1, name: 'Idle human' },
    { civ: 'franks', human: false, team: 0, diff: 2, color: 2, name: 'AI A' },
    { civ: 'mongols', human: false, team: 0, diff: 2, color: 3, name: 'AI B' },
  ];
  const g = new Game(s);
  for (const u of [...g.units.values()]) if (u.o === 1) g.units.delete(u.id);
  const homes = new Map<number, number>();
  for (const b of g.buildings.values()) if (b.t === 'town_center') homes.set(b.o, g.grid.landRegionAt(...g.bcenter(b)));
  let landed = 0, transports = 0;
  for (let i = 0; i < 40 * 60 / TICK && !g.over; i++) {
    g.tick();
    if (i % 50) continue;
    for (const u of g.units.values()) {
      if (u.o < 2 || u.dead !== undefined || u.inside) continue;
      if (u.t === 'transport_ship') transports = Math.max(transports, 1);
      const r = g.grid.landRegionAt(u.x, u.y);
      if (r >= 0 && r !== homes.get(u.o)) landed++;
    }
  }
  ok(transports > 0, 'The computer builds transport ships on Islands');
  ok(landed > 0, 'The computer lands troops on another island');
}

console.log(`Wish checks passed (${checks}): more fish, gatherers move on, regrowth, archers on walls, Islands with transports and AI invasions.`);
