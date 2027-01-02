// Computer opponent. Uses the same command API as the human player and knows only what a player would know:
// what its team sees right now, what it has explored, and enemy buildings and troops it has met.

import {
  CIVS, MINE, TECH_BY_ID, buildingDef, unitDef,
  type BuildingKey, type Cost, type GatherKind, type Res, type UnitKey,
} from '../data/defs';
import { T_WATER, nearestFree } from './grid';
import { WONDER_TIME, wallShooter, type Game } from './game';
import { buildingStats, canAfford, techCost, unitStats } from './stats';
import type { Building, Player, Unit } from './types';

interface AIState {
  wave: number;
  attacking: boolean;
  launchSize: number;
  launchPower: number;
  targetX: number;
  targetY: number;
  lastAttackT: number;
  belled: boolean;
  defendT: number;
  rebalanceT: number;
  scoutT: number;
  enemy: number;
  /** Overseas attack: where the transports land the army, and when loading started. */
  landX: number;
  landY: number;
  loadT: number;
  /** Units on the current attack or relief march; everybody else stays home and gathers. */
  force: number[];
  /** Ally being relieved (0 = none), and since when. */
  help: number;
  helpT: number;
  bellT: number;
  /** Since when the army is big enough but no enemy looks beatable (0 = not waiting). */
  waitT: number;
  /** Put aside for the Industrial Age: even in trouble only half of it is spent. */
  chest: Cost;
  /** Since when we muster everybody against an enemy's finished Wonder (0 = not mustering). */
  musterT: number;
  /** Troops going by train: from our station to the one near their goal, and since when (null = nobody). */
  rail: { a: number; z: number; t: number; ids: number[] } | null;
  /** When a spy was sent to look at the next target (0 = none). */
  spyT: number;
  /** When we last saw each enemy's town. */
  seenT: Record<number, number>;
  /** Lessons: how strong an enemy proved to be when it beat us, and when. */
  learned: Record<number, { p: number; t: number }>;
  /** Where our town was attacked last. */
  raid: [number, number] | null;
  /** Town wall: a square ring around (x, y). */
  wall: { x: number; y: number; r: number } | null;
  said: Record<string, number>;
}

/** An enemy soldier we met: whose, how strong, what kind. Forgotten after a while. */
interface Sighting { o: number; p: number; t: UnitKey; at: number }

const MEMORY = 600; // seconds a sighting counts
const LESSON = 900; // seconds until a lesson has worn off
const WALL_R = 15;
const MUSTER = 120; // seconds until the army marches on a Wonder, even if some are still on their way
/** Earliest game time at which the AI starts a Wonder. */
export const WONDER_FROM = 90 * 60;
const AGES = ['', 'feudal_age', 'castle_age', 'imperial_age', 'renaissance_age', 'industrial_age'];

const REFUGE: BuildingKey[] = ['castle', 'watch_tower', 'town_center'];
const carrier = (t: UnitKey) => t === 'transport_ship' || t === 'steam_ferry';

/** Fighting strength: grows with toughness and damage, adds up over a group. */
export function unitPower(p: Player, u: Unit): number {
  const st = unitStats(p, u.t), d = unitDef(u.t);
  if (st.atk <= 0 || d.cls.includes('villager') || d.cls.includes('animal')) return 0;
  return Math.sqrt(u.hp * (1 + 0.08 * (st.armorM + st.armorP)) * st.atk / st.reload) * (d.cls.includes('siege') ? 0.5 : 1);
}

function buildingPower(p: Player, b: Building): number {
  const st = buildingStats(p, b.t);
  return b.done && st.atk > 0 ? Math.sqrt(b.hp * st.atk / 2) : 0;
}

const DIFF = [
  { name: 'Easy', vils: 24, period: 2.4, firstAttack: 1200, armyBase: 10, armyGrow: 2, feudalVils: 14, castleVils: 22, imperialVils: 28, renVils: 26, indVils: 26, maxProd: 1 },
  { name: 'Moderate', vils: 45, period: 1.6, firstAttack: 840, armyBase: 10, armyGrow: 3, feudalVils: 17, castleVils: 27, imperialVils: 38, renVils: 44, indVils: 45, maxProd: 2 },
  { name: 'Hard', vils: 65, period: 1.0, firstAttack: 600, armyBase: 9, armyGrow: 4, feudalVils: 19, castleVils: 30, imperialVils: 48, renVils: 56, indVils: 60, maxProd: 3 },
  { name: 'Hardest', vils: 75, period: 0.8, firstAttack: 540, armyBase: 10, armyGrow: 5, feudalVils: 20, castleVils: 32, imperialVils: 52, renVils: 60, indVils: 65, maxProd: 4 },
  { name: 'Extreme', vils: 90, period: 0.55, firstAttack: 450, armyBase: 12, armyGrow: 6, feudalVils: 21, castleVils: 33, imperialVils: 58, renVils: 66, indVils: 70, maxProd: 5 },
];

const ECO_TECHS: string[][] = [
  [],
  ['loom'],
  ['double_bit_axe', 'horse_collar', 'wheelbarrow', 'gold_mining', 'town_watch'],
  ['bow_saw', 'heavy_plow', 'hand_cart', 'gold_shaft_mining', 'stone_mining', 'gillnets'],
  ['two_man_saw', 'crop_rotation', 'stone_shaft_mining'],
  ['printing_press', 'seed_drill', 'sawmill', 'blast_mining', 'banking'],
  ['assembly_line', 'stock_exchange', 'steam_thresher', 'steam_saw', 'dynamite'],
];

type Kind = 'food' | 'wood' | 'gold' | 'stone';

export class AIController {
  game: Game;
  id: number;
  timer: number;
  s: AIState;

  constructor(game: Game, id: number) {
    this.game = game;
    this.id = id;
    this.timer = 1 + id * 0.37;
    this.s = { wave: 0, attacking: false, launchSize: 0, launchPower: 0, targetX: 0, targetY: 0, lastAttackT: 0, belled: false, defendT: 0, rebalanceT: 0, scoutT: 0, enemy: 0, landX: -1, landY: -1, loadT: 0,
      force: [], help: 0, helpT: 0, bellT: 0, waitT: 0, musterT: 0, rail: null, chest: {}, spyT: 0, seenT: {}, learned: {}, raid: null, wall: null, said: {} };
  }

  save() { return this.s; }
  load(d: unknown) { if (d) this.s = { ...this.s, ...(d as AIState) }; }

  get p(): Player { return this.game.players[this.id]; }
  get diff() { return DIFF[Math.max(0, Math.min(DIFF.length - 1, this.p.diff))]; }

  tick(dt: number) {
    if (this.p.defeated) return;
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = this.diff.period;
    try {
      this.think();
    } catch (e) {
      console.warn('AI error', e);
    }
  }

  // ------------------------------------------------------------------ snapshot

  private units: Unit[] = [];
  private vils: Unit[] = [];
  private army: Unit[] = [];
  private blds: Building[] = [];
  private tc: Building | null = null;
  private reserve: Cost = {};
  /** The current enemy lives on another island: armies have to go by ship. */
  private isle = false;
  /** Enemy units in sight and enemy buildings we know of. */
  private foes: Unit[] = [];
  private foeBlds: Building[] = [];
  private intel = new Map<number, Sighting>();

  private snapshot() {
    const g = this.game;
    this.look();
    this.units = []; this.vils = []; this.army = []; this.blds = [];
    for (const u of g.units.values()) {
      if (u.o !== this.id || u.dead !== undefined) continue;
      if (u.t === 'sheep') continue;
      this.units.push(u);
      const d = unitDef(u.t);
      if (d.cls.includes('villager')) this.vils.push(u);
      else if (u.t !== 'fishing_ship' && !carrier(u.t) && u.t !== 'monk' && u.t !== 'train' && !d.cls.includes('trade')) this.army.push(u);
    }
    for (const b of g.buildings.values()) if (b.o === this.id) this.blds.push(b);
    this.tc = this.blds.find((b) => b.t === 'town_center' && b.done) ?? null;
  }

  /** Take in what our team can see and remember the soldiers we meet. */
  private look() {
    const g = this.game, S = g.grid.size;
    g.lookAround(this.id);
    const sight = g.aiSight.get(this.id)!;
    const inSight = (x: number, y: number) => !!sight[Math.floor(y) * S + Math.floor(x)];
    this.foes = [];
    for (const u of g.units.values()) {
      if (!g.enemy(this.id, u.o) || g.isAnimal(u) || u.inside || !inSight(u.x, u.y)) continue;
      if (u.dead !== undefined) { this.intel.delete(u.id); continue; }
      this.foes.push(u);
      const p = unitPower(g.players[u.o], u);
      if (p) this.intel.set(u.id, { o: u.o, p, t: u.t, at: g.time });
    }
    for (const [id, i] of this.intel) if (g.time - i.at > MEMORY || !g.enemy(this.id, i.o)) this.intel.delete(id);
    this.foeBlds = [];
    for (const b of g.buildings.values()) {
      if (b.t === 'rail_track' || !g.enemy(this.id, b.o) || !g.aiKnows(this.id, b)) continue;
      this.foeBlds.push(b);
      if ((b.t === 'town_center' || b.t === 'castle') && inSight(b.x, b.y)) this.s.seenT[b.o] = g.time;
    }
  }

  private unitsPower(us: Unit[]) {
    let n = 0;
    for (const u of us) n += unitPower(this.p, u);
    return n;
  }

  /** Message to an allied or enemy person, at most every 4 minutes per subject. */
  private tell(o: number, about: string, text: string) {
    const g = this.game, k = `${o}:${about}`;
    if (!g.isHuman(o) || g.time - (this.s.said[k] ?? -999) < 240) return;
    this.s.said[k] = g.time;
    g.events.push({ k: 'msg', o, to: o, text: `${this.p.name}: ${text}` });
  }

  private tellAllies(about: string, text: string) {
    for (const p of this.allies()) this.tell(p.id, about, text);
  }

  private allies(): Player[] {
    return this.game.players.filter((p) => p.id && p.id !== this.id && !p.defeated && this.game.allied(this.id, p.id));
  }

  private count(t: BuildingKey, unfinished = true) {
    return this.blds.filter((b) => b.t === t && (unfinished || b.done)).length;
  }

  private queued(t: UnitKey) {
    let n = 0;
    for (const b of this.blds) for (const q of b.q) if (q.u === t) n++;
    return n;
  }

  /** Population of everything waiting in our production queues. */
  private queuedPop() {
    let n = 0;
    for (const b of this.blds) for (const q of b.q) if (q.u) n += unitDef(q.u).pop ?? 1;
    return n;
  }

  private afford(c: Cost) {
    const p = this.p;
    for (const k in c) {
      const r = k as Res;
      if (p.res[r] - (this.reserve[r] ?? 0) < (c[r] ?? 0)) return false;
    }
    return true;
  }

  // ------------------------------------------------------------------ main

  private think() {
    const g = this.game;
    this.snapshot();
    if (!this.units.length && !this.blds.length) return;
    if (!this.tc) {
      // try to rebuild a TC
      if (this.vils.length && canAfford(this.p, buildingStats(this.p, 'town_center').cost) && this.p.age >= 1) {
        const v = this.vils[0];
        const spot = this.findSpot('town_center', v.x, v.y, 2, 20);
        if (spot) g.cmdBuild(this.id, this.vils.slice(0, 5).map((u) => u.id), 'town_center', spot[0], spot[1]);
      }
    }
    this.pickEnemy();
    this.isle = this.overseas() || this.wonderOverseas();
    this.computeReserve();
    this.staffFoundations();
    this.defend();
    this.hunt();
    this.scout();
    this.ageUp();
    this.trainVillagers();
    this.assignVillagers();
    this.buildHouses();
    this.buildStructures();
    this.fortify();
    this.repair();
    this.research();
    this.market();
    this.trade();
    this.railway();
    this.trainMilitary();
    this.navy();
    this.monks();
    this.attack();
    this.goHome();
  }

  /** The nearest enemy whose town we have found; attack() may pick a weaker one. */
  private pickEnemy() {
    const g = this.game;
    this.wonders();
    const foe = this.foeWonder?.o ?? 0;
    if (foe && this.s.enemy !== foe) { // whoever is about to win comes first
      if (this.s.attacking) this.endMarch();
      this.s.enemy = foe;
    }
    if (foe) return;
    const cur = g.players[this.s.enemy];
    if (cur && !cur.defeated && g.enemy(this.id, cur.id) && this.enemyBase()) return;
    const [cx, cy] = this.tc ? g.bcenter(this.tc) : [g.grid.size / 2, g.grid.size / 2];
    let best = 0, bd = Infinity;
    for (const b of this.foeBlds) {
      const d = Math.hypot(b.x - cx, b.y - cy);
      if (d < bd && !g.players[b.o].defeated) { bd = d; best = b.o; }
    }
    this.s.enemy = best;
  }

  /** The Industrial Age costs a fortune: put it aside only while the army is strong enough to do without for a while. */
  private saveUp() {
    return this.p.age === 5 && this.army.length >= Math.min(this.armyNeed(), this.game.settings.popCap * 0.3) && this.game.time - this.s.defendT > 20 && !this.game.researchedOrQueued(this.p, 'industrial_age');
  }

  /** Industrial Age savings: the next station or track, the next technology for the fleet. */
  private railWish: Cost | null = null;
  private wishTech = '';

  private computeReserve() {
    this.reserve = {};
    if (this.foeWonder) return; // everything goes into the army now
    const p = this.p, t = this.game.time;
    // no enemy looks beatable, or nobody has won in two hours: save for a Wonder
    if (this.wantWonder() && ((this.s.waitT && t - this.s.waitT > 240) || t > WONDER_FROM + 1800)) { this.reserve = { ...buildingStats(p, 'wonder').cost }; return; }
    if (p.age >= 6) {
      // the railway first, then mines and Steam Ferries: without savings they would never get their turn
      if (t - this.s.defendT < 20 || this.army.length < 6) return;
      const strong = this.army.length >= Math.min(this.armyNeed(), this.game.settings.popCap * 0.2);
      const ships = this.isle && this.units.some((u) => unitDef(u.t).naval && unitDef(u.t).atk > 0);
      this.wishTech = !this.railWish && ships && strong ? ['naval_mines', 'steam_ferry_up'].find((k) => !this.game.researchedOrQueued(p, k)) ?? '' : '';
      this.reserve = { ...this.railWish ?? (this.wishTech ? techCost(p, this.wishTech) : {}) };
      return;
    }
    if (p.age === 5) {
      const cost = techCost(p, 'industrial_age'), saving = this.saveUp();
      if (this.game.researchedOrQueued(p, 'industrial_age')) return;
      for (const k in cost) { const r = k as Res; if (saving) this.s.chest[r] = Math.max(this.s.chest[r] ?? 0, Math.min(cost[r]!, p.res[r]) / 2); }
      if (!saving) { this.reserve = { ...this.s.chest }; return; }
    }
    const next = AGES[p.age];
    const needV = [0, this.diff.feudalVils, this.diff.castleVils, this.diff.imperialVils, this.diff.renVils, this.diff.indVils][p.age];
    if (this.vils.length >= needV - 4 && !this.game.researchedOrQueued(p, next)) {
      this.reserve = { ...techCost(p, next) };
    }
    // castle: save stone
    if (p.age >= 3 && this.p.diff >= 1 && this.count('castle') === 0 && this.vils.length > 25) {
      this.reserve.stone = 650;
    }
  }

  // ------------------------------------------------------------------ hunting: herd sheep home, lure boar

  private lure: { vil: number; boar: number; t: number } | null = null;

  private hunt() {
    const g = this.game;
    if (!this.tc) return;
    const [bx, by] = this.base();
    // scout collects wild sheep; owned sheep walk to the TC
    const scout = this.army.find((u) => u.task?.k === 'scout' || !u.task && g.canScout(u));
    let wild: Unit | null = null, wd = 30;
    for (const u of g.units.values()) {
      if (u.t !== 'sheep' || u.dead !== undefined) continue;
      if (u.o === this.id) {
        const d = Math.hypot(u.x - bx, u.y - by);
        if (d > 6 && !u.task) g.cmdMove(this.id, [u.id], bx + (g.rnd() - 0.5) * 4, by + 3 + g.rnd() * 2);
      } else if (u.o === 0 && g.aiKnows(this.id, u)) {
        const d = Math.hypot(u.x - bx, u.y - by);
        if (d < wd) { wd = d; wild = u; }
      }
    }
    if (scout && wild) g.cmdMove(this.id, [scout.id], wild.x, wild.y);
    // boar lure (Dark/Feudal age, when enough villagers)
    if (this.p.age > 2 || this.vils.length < 6) return;
    if (this.lure) {
      const v = g.units.get(this.lure.vil);
      const boar = g.units.get(this.lure.boar);
      if (!v || v.dead !== undefined || !boar || boar.dead !== undefined || g.time - this.lure.t > 60) { this.lure = null; return; }
      const d = Math.hypot(boar.x - bx, boar.y - by);
      if (boar.task?.k === 'attack' && boar.task.id === v.id) {
        if (d > 5) { if (v.task?.k !== 'move') g.cmdMove(this.id, [v.id], bx, by); }
        else {
          const hunters = this.vils.filter((u) => Math.hypot(u.x - bx, u.y - by) < 10 && u.id !== v.id).slice(0, 5).map((u) => u.id);
          g.cmdTarget(this.id, [v.id, ...hunters], boar.id);
          this.lure = null;
        }
      } else if (!v.task || v.task.k !== 'attack') g.cmdAttack(this.id, [v.id], boar.id);
      return;
    }
    // any boar carcass or live boar near the TC already? let gatherers handle it
    let best: Unit | null = null, bd = 22;
    for (const u of g.units.values()) {
      if (u.t !== 'boar' || u.dead !== undefined || u.o !== 0 || !g.aiKnows(this.id, u)) continue;
      const d = Math.hypot(u.x - bx, u.y - by);
      if (d < bd) { bd = d; best = u; }
    }
    if (!best) return;
    const v = this.closestVil(best.x, best.y);
    if (!v) return;
    this.lure = { vil: v.id, boar: best.id, t: g.time };
    g.cmdAttack(this.id, [v.id], best.id);
  }

  // ------------------------------------------------------------------ scouting

  private scoutPause = 0;
  /** Places that a rider has been sent to. */
  private lookedAt = new Set<number>();

  /** A town can be anywhere but at the very edge: send a rider from one unknown place to the next. */
  private ride(u: Unit): boolean {
    const g = this.game, S = g.grid.size, [bx, by] = this.base(), edge = Math.min(24, S * 0.15), n = Math.ceil((S - 2 * edge) / 13), step = (S - 2 * edge) / n;
    if (!g.canScout(u) || g.time < 150) return false;
    const known = g.exploredOf(this.id)!, home = this.region(u.x, u.y);
    let best = -1, bd = Infinity, bp: [number, number] = [0, 0];
    for (let k = 0; k < (n + 1) ** 2; k++) {
      const x = edge + (k % (n + 1)) * step, y = edge + Math.floor(k / (n + 1)) * step;
      // the near side first, so that no corner is left over for a second trip across the map
      const dd = Math.hypot(x - u.x, y - u.y) + 0.3 * Math.hypot(x - bx, y - by);
      if (this.lookedAt.has(k) || known[Math.floor(y) * S + Math.floor(x)] || dd >= bd || this.region(x, y) !== home) continue;
      bd = dd; best = k; bp = [x, y];
    }
    if (best < 0) return false;
    this.lookedAt.add(best);
    g.cmdMove(this.id, [u.id], bp[0], bp[1]);
    this.scouts.add(u.id);
    return true;
  }

  /** Explore the map until every enemy is found; a rider keeps going until the whole map is known. */
  private scout() {
    const g = this.game;
    if (g.time < this.scoutPause) return;
    const missing = g.players.filter((p) => p.id && !p.defeated && g.enemy(this.id, p.id) && !this.foeBlds.some((b) => b.o === p.id)).length
      + (this.foeWonder && !this.foeBlds.includes(this.foeWonder) ? 1 : 0); // everybody heard of the Wonder, but where is it?
    const free = (u: Unit) => !u.task && !u.inside && !this.s.force.includes(u.id) && !unitDef(u.t).cls.includes('siege');
    const go = (u: Unit) => {
      if (missing && this.ride(u)) return;
      if (g.canScout(u) && g.settings.reveal === 'normal' && g.pickScoutTarget(u, { k: 'scout' })) { g.cmdScout(this.id, [u.id]); return; }
      let to = g.settings.reveal === 'normal' ? g.pickScoutTarget(u, { k: 'scout' }) : null;
      if (!to && !missing) { this.scoutPause = g.time + 60; return; }
      // everything explored but somebody is still hiding: look around at random
      const naval = !!unitDef(u.t).naval, S = g.grid.size;
      for (let k = 0; k < 40 && !to; k++) {
        const x = Math.floor(g.rnd() * S) + 0.5, y = Math.floor(g.rnd() * S) + 0.5;
        if (g.grid.passable(x, y, naval) && (naval ? g.grid.waterRegionAt(x, y) === g.grid.waterRegionAt(u.x, u.y) : this.region(x, y) === this.region(u.x, u.y))) to = [x, y];
      }
      if (to) { g.cmdMove(this.id, [u.id], to[0], to[1], { nf: true }); this.scouts.add(u.id); }
    };
    for (const id of this.scouts) { const u = g.units.get(id); if (!u || u.dead !== undefined || !u.task) this.scouts.delete(id); }
    const land = this.army.filter((u) => !unitDef(u.t).naval);
    const out = land.filter((u) => u.task?.k === 'scout' || this.scouts.has(u.id)).length;
    if (missing) { const u = land.find((v) => v.task?.k === 'scout'); if (u) this.ride(u); }
    const want = missing && g.time > 900 ? 2 : 1;
    if (out < want) {
      const u = land.find((v) => free(v) && g.canScout(v)) ?? (g.time > 600 && land.length > (missing ? 3 : 7) ? land.find(free) : undefined);
      if (u) go(u);
    }
    // enemies may live overseas: a ship has a look
    if (missing && !this.units.some((u) => unitDef(u.t).naval && this.scouts.has(u.id))) {
      const ships = this.units.filter((u) => unitDef(u.t).naval && !u.cargo?.length && !unitDef(u.t).cls.includes('trade') && (free(u) || u.t === 'fishing_ship') && !g.dockRepairs(u));
      const ship = ships.find((u) => unitDef(u.t).atk > 0) ?? ships.find((u) => carrier(u.t)) ?? (this.isle ? ships[0] : undefined);
      if (ship) go(ship);
    }
  }

  /** Foot soldiers and ships sent exploring. */
  private scouts = new Set<number>();

  // ------------------------------------------------------------------ economy

  private trainVillagers() {
    const g = this.game;
    let target = Math.min(this.diff.vils, Math.floor(g.settings.popCap * 0.6));
    if (this.isle && this.p.pop + this.queuedPop() >= g.settings.popCap - 4) return; // keep room for ships
    // while saving up for the next age, pause villagers once the click-up count is reached
    const p = this.p;
    if (p.age < 6) {
      const next = AGES[p.age];
      const needV = [0, this.diff.feudalVils, this.diff.castleVils, this.diff.imperialVils, this.diff.renVils, this.diff.indVils][p.age];
      if (!g.researchedOrQueued(p, next) && this.vils.length >= needV + 1 && !canAfford(p, techCost(p, next)) && p.age <= 2) target = Math.min(target, this.vils.length);
    }
    let have = this.vils.length + this.queued('villager');
    for (const b of this.blds) {
      if (b.t !== 'town_center' || !b.done) continue;
      if (b.q.length >= 2 || have >= target) continue;
      if (b.q.some((q) => q.tech)) continue;
      if (this.p.res.food >= 50 && g.cmdTrain(this.id, b.id, 'villager', 1)) have++;
    }
  }

  private desired(): Record<Kind, number> {
    const a = this.p.age;
    let d: Record<Kind, number> =
      a === 1 ? (this.vils.length < 8 ? { food: 0.8, wood: 0.2, gold: 0, stone: 0 } : { food: 0.64, wood: 0.36, gold: 0, stone: 0 })
      : a === 2 ? { food: 0.45, wood: 0.35, gold: 0.17, stone: 0.03 }
      : a === 3 ? { food: 0.4, wood: 0.3, gold: 0.22, stone: 0.08 }
      : { food: 0.36, wood: 0.3, gold: 0.28, stone: 0.06 };
    if (a === 1 && this.vils.length > this.diff.feudalVils - 3) d = { food: 0.6, wood: 0.35, gold: 0.05, stone: 0 };
    if (this.isle && a >= 2) d = { ...d, wood: d.wood + 0.12 }; // ships are wood
    // adjust toward what we're short on
    const r = this.p.res;
    if (this.saveUp()) {
      // the fortune for the Industrial Age: most hands where most is missing
      const c = techCost(this.p, 'industrial_age');
      for (const k of ['food', 'wood', 'gold', 'stone'] as const) d[k] = 0.05 + Math.max(0, (c[k] ?? 0) - r[k]) / (c[k] || 1);
      const sum = d.food + d.wood + d.gold + d.stone;
      return { food: d.food / sum, wood: d.wood / sum, gold: d.gold / sum, stone: d.stone / sum };
    }
    if (r.wood > 1500) d.wood *= 0.6;
    if (r.food > 2000) d.food *= 0.6;
    if (r.gold > 1500) d.gold *= 0.6;
    if (r.stone > 800) d.stone *= 0.3;
    const sum = d.food + d.wood + d.gold + d.stone;
    return { food: d.food / sum, wood: d.wood / sum, gold: d.gold / sum, stone: d.stone / sum };
  }

  private kindOf(u: Unit): Kind | 'build' | null {
    const t = u.task;
    if (!t) return null;
    if (t.k === 'build' || t.k === 'repair') return 'build';
    if (t.k !== 'gather') return null;
    const e = this.game.get(t.id);
    if (u.sub === 1 && u.ct) return u.ct as Kind;
    if (!e) return u.ct as Kind ?? null;
    if (e.k === 'r') return ({ tree: 'wood', berry: 'food', gold: 'gold', stone: 'stone', fish: 'food' } as const)[e.t];
    return 'food';
  }

  private assignVillagers() {
    const g = this.game;
    const counts: Record<Kind, number> = { food: 0, wood: 0, gold: 0, stone: 0 };
    const idle: Unit[] = [];
    for (const v of this.vils) {
      if (v.inside) continue;
      const k = this.kindOf(v);
      if (k && k !== 'build') counts[k]++;
      else if (!k && !v.task) idle.push(v);
    }
    const total = this.vils.length;
    const want = this.desired();
    const pickKind = (): Kind => {
      let best: Kind = 'food', bd = -Infinity;
      for (const k of ['food', 'wood', 'gold', 'stone'] as Kind[]) {
        const deficit = want[k] * total - counts[k];
        if (deficit > bd) { bd = deficit; best = k; }
      }
      return best;
    };
    for (const v of idle) {
      const k = pickKind();
      if (this.sendTo(v, k)) counts[k]++;
      else if (k !== 'wood' && this.sendTo(v, 'wood')) counts.wood++;
    }
    // occasional rebalance
    this.s.rebalanceT -= this.diff.period;
    if (this.s.rebalanceT <= 0 && total > 8) {
      this.s.rebalanceT = 12;
      let over: Kind | null = null, under: Kind | null = null, mo = 1.5, mu = 1.5;
      for (const k of ['food', 'wood', 'gold', 'stone'] as Kind[]) {
        const diff = counts[k] - want[k] * total;
        if (diff > mo) { mo = diff; over = k; }
        if (-diff > mu) { mu = -diff; under = k; }
      }
      if (over && under) {
        const n = Math.min(3, Math.floor(Math.min(mo, mu)));
        const movers = this.vils.filter((v) => this.kindOf(v) === over && v.ca < 3 && !(over === 'food' && this.game.get(v.task?.id)?.k === 'b')).slice(0, n);
        for (const v of movers) this.sendTo(v, under);
      }
    }
  }

  private base(): [number, number] {
    return this.tc ? this.game.bcenter(this.tc) : this.vils.length ? [this.vils[0].x, this.vils[0].y] : this.blds.length ? this.game.bcenter(this.blds[0]) : [0, 0];
  }

  /** Send a villager to gather a resource category; builds drop sites / farms as needed. */
  private sendTo(v: Unit, k: Kind): boolean {
    const g = this.game;
    const [bx, by] = this.base();
    if (k === 'food') {
      // sheep / carcasses near base, then berries, then farms
      const near = g.findResource(this.id, 'sheep', bx, by, 14) ?? g.findResource(this.id, 'hunt', bx, by, 14);
      if (near && near.k === 'u' && (near.dead !== undefined || near.t !== 'boar')) {
        const huntersOn = this.vils.filter((u) => u.task?.id === near.id).length;
        if (huntersOn < 6) { g.cmdTarget(this.id, [v.id], near.id); return true; }
      }
      const berry = g.findResource(this.id, 'forage', bx, by, 14);
      if (berry) {
        const on = this.vils.filter((u) => u.task?.k === 'gather' && g.get(u.task.id)?.k === 'r' && (g.get(u.task.id) as { t: string }).t === 'berry').length;
        if (on < 7) {
          if (!this.ensureDrop(berry, 'mill', 4)) { /* building it */ }
          g.cmdTarget(this.id, [v.id], berry.id);
          return true;
        }
      }
      // free farm?
      for (const b of this.blds) {
        if (b.t !== 'farm' || !b.done) continue;
        const f = b.farmer ? g.units.get(b.farmer) : undefined;
        if (f && f.dead === undefined && f.task?.id === b.id) continue;
        if (this.vils.some((u) => u !== v && u.task?.id === b.id)) continue;
        g.cmdTarget(this.id, [v.id], b.id);
        return true;
      }
      // build a farm
      if (canAfford(this.p, buildingStats(this.p, 'farm').cost) && !g.buildBlock(this.id, 'farm')) {
        const anchor = this.farmAnchor();
        const spot = this.findSpot('farm', anchor[0], anchor[1], 2, 12, true);
        if (spot) { g.cmdBuild(this.id, [v.id], 'farm', spot[0], spot[1]); return true; }
      } else if (g.buildBlock(this.id, 'farm') === 'Requires a Mill' && !this.count('mill')) {
        const spot = this.findSpot('mill', bx, by, 4, 10);
        if (spot && canAfford(this.p, buildingStats(this.p, 'mill').cost)) { g.cmdBuild(this.id, [v.id], 'mill', spot[0], spot[1]); return true; }
      }
      // deer far away
      const deer = g.findResource(this.id, 'hunt', bx, by, 13);
      if (deer && deer.k === 'u' && deer.t !== 'boar') { g.cmdTarget(this.id, [v.id], deer.id); return true; }
      return false;
    }
    const gk: GatherKind = k === 'wood' ? 'wood' : k;
    const n = g.findResource(this.id, gk, bx, by, 40);
    if (!n) return false;
    const dropType: BuildingKey = k === 'wood' ? 'lumber_camp' : 'mining_camp';
    this.ensureDrop(n, dropType, k === 'wood' ? 5 : 4);
    g.cmdTarget(this.id, [v.id], n.id);
    return true;
  }

  private farmAnchor(): [number, number] {
    const g = this.game;
    // alternate between TC and mills
    const anchors: Building[] = this.blds.filter((b) => b.done && (b.t === 'town_center' || b.t === 'mill'));
    let best = anchors[0], bestFarms = Infinity;
    for (const a of anchors) {
      const [cx, cy] = g.bcenter(a);
      const farms = this.blds.filter((b) => b.t === 'farm' && Math.hypot(b.x + 1.5 - cx, b.y + 1.5 - cy) < 7).length;
      if (farms < bestFarms && farms < 8) { bestFarms = farms; best = a; }
    }
    return best ? g.bcenter(best) : this.base();
  }

  /** Make sure a drop-off of the right type is within `maxD` of a resource. */
  private ensureDrop(n: { x: number; y: number; k: string }, type: BuildingKey, maxD: number): boolean {
    const g = this.game;
    const res: Res = type === 'lumber_camp' ? 'wood' : type === 'mill' ? 'food' : (n as { t?: string }).t === 'stone' ? 'stone' : 'gold';
    const drop = g.dropSiteFor(this.id, res, n.x + 0.5, n.y + 0.5, false);
    if (drop && g.distTo(n.x + 0.5, n.y + 0.5, drop) <= maxD) return true;
    // already building one nearby?
    for (const b of this.blds) {
      if (b.t === type && !b.done && Math.hypot(b.x - n.x, b.y - n.y) < maxD + 3) return false;
    }
    const cost = buildingStats(this.p, type).cost;
    if (!this.afford(cost) && !(canAfford(this.p, cost) && this.p.age === 1)) return false;
    if (g.buildBlock(this.id, type)) return false;
    const spot = this.findSpot(type, n.x + 0.5, n.y + 0.5, 1, 5, false, true);
    if (!spot) return false;
    const builder = this.closestVil(n.x, n.y);
    if (!builder) return false;
    g.cmdBuild(this.id, [builder.id], type, spot[0], spot[1]);
    // builder will gather afterward automatically
    return false;
  }

  private closestVil(x: number, y: number, exclude?: Set<number>): Unit | null {
    let best: Unit | null = null, bd = Infinity;
    for (const v of this.vils) {
      if (v.inside || exclude?.has(v.id)) continue;
      if (v.task?.k === 'build') continue;
      const d = Math.hypot(v.x - x, v.y - y) + (v.ca > 5 ? 3 : 0);
      if (d < bd) { bd = d; best = v; }
    }
    return best;
  }

  // ------------------------------------------------------------------ construction

  private abandoned = new Map<number, number>();

  /** Make sure every foundation has someone building it; cancel ones nobody can reach. */
  private staffFoundations() {
    const g = this.game;
    for (const b of this.blds) {
      if (b.done) { this.abandoned.delete(b.id); continue; }
      if (buildingDef(b.t).wall || buildingDef(b.t).gate) continue; // see fortify()
      const builders = this.vils.filter((v) => (v.task?.k === 'build' || v.task?.k === 'repair') && v.task.id === b.id).length;
      if (builders > 0) { if (b.prog > 0) this.abandoned.delete(b.id); continue; }
      if (b.t === 'farm' && b.farmer) {
        const f = g.units.get(b.farmer);
        if (f && f.dead === undefined && f.task?.id === b.id) continue;
      }
      const since = this.abandoned.get(b.id);
      if (since === undefined) this.abandoned.set(b.id, g.time);
      else if (g.time - since > 90 && b.prog === 0) { g.cmdDelete(this.id, [b.id]); this.abandoned.delete(b.id); continue; }
      const want = b.t === 'wonder' ? 8 : buildingDef(b.t).size >= 3 ? 2 : 1;
      const ex = new Set<number>();
      for (let i = 0; i < want; i++) {
        const v = this.closestVil(b.x, b.y, ex);
        if (!v) break;
        ex.add(v.id);
        g.cmdTarget(this.id, [v.id], b.id);
      }
    }
  }

  private building(t: BuildingKey) {
    return this.blds.some((b) => b.t === t && !b.done);
  }

  private tryBuild(t: BuildingKey, nBuilders = 1, near?: [number, number], rMin = 6, rMax = 18): boolean {
    const g = this.game;
    if (g.buildBlock(this.id, t)) return false;
    const cost = buildingStats(this.p, t).cost;
    if (!this.afford(cost)) return false;
    const [bx, by] = near ?? this.base();
    const spot = this.findSpot(t, bx, by, rMin, rMax);
    if (!spot) return false;
    const ex = new Set<number>();
    const ids: number[] = [];
    for (let i = 0; i < nBuilders; i++) {
      const v = this.closestVil(spot[0], spot[1], ex);
      if (!v) break;
      ex.add(v.id);
      ids.push(v.id);
    }
    if (!ids.length) return false;
    return !!g.cmdBuild(this.id, ids, t, spot[0], spot[1]);
  }

  private buildHouses() {
    const p = this.p;
    if (p.popCap >= this.game.settings.popCap) return;
    const head = p.popCap - p.pop;
    const producing = this.blds.filter((b) => b.q.length && b.done).length;
    const building = this.blds.filter((b) => b.t === 'house' && !b.done).length;
    const need = head <= 3 + producing * 1.5;
    if (need && building < (p.age >= 3 ? 3 : p.age >= 2 ? 2 : 1)) this.tryBuild('house', 1, undefined, 5, 30);
  }

  private buildStructures() {
    const p = this.p;
    const nv = this.vils.length;
    const d = this.diff;
    const fav = CIVS[p.civ].favour;
    const wantRange = fav.some((u) => unitDef(u).at === 'archery_range' || ['archer', 'skirmisher', 'longbowman', 'chu_ko_nu', 'cavalry_archer', 'mangudai'].includes(u));
    const wantStable = fav.some((u) => ['knight', 'scout_cavalry', 'camel_rider', 'cataphract', 'war_elephant', 'mameluke'].includes(u));
    // Dark age
    if (nv >= 7 && !this.count('lumber_camp') && !this.building('lumber_camp')) this.forceCamp('wood');
    if (nv >= 10 && !this.count('mill')) this.tryBuild('mill', 1, undefined, 4, 12);
    if (nv >= 12 && !this.count('barracks')) this.tryBuild('barracks', 2, undefined, 7, 16);
    if (this.isle && nv >= 10 && p.age === 1) this.dock(); // island maps: fish early, ships later
    if (p.age === 1 && nv >= d.feudalVils - 4 && this.game.ageUpBuildings(this.id, 1) < 2 && !this.building('mining_camp') && !this.count('mining_camp')) this.forceCamp('gold');
    if (p.age >= 2) {
      if (!this.count('mining_camp')) this.forceCamp('gold');
      if (!this.count('blacksmith')) this.tryBuild('blacksmith', 1);
      if (wantRange && this.count('archery_range') < 1) this.tryBuild('archery_range', 2);
      if (wantStable && this.count('stable') < 1) this.tryBuild('stable', 2);
      if (!wantRange && !wantStable && this.count('archery_range') < 1) this.tryBuild('archery_range', 2);
      if (this.p.diff >= 1 && !this.count('market') && (nv > 22 || p.res.gold > 800)) this.tryBuild('market', 1);
      this.dock();
    }
    if (p.age >= 3) {
      if (!this.count('university')) this.tryBuild('university', 1);
      if (!this.count('siege_workshop') && nv > 26) this.tryBuild('siege_workshop', 1);
      if (!this.count('monastery') && this.game.relics.size && nv > 25) this.tryBuild('monastery', 1);
      if (this.count('castle') < (this.p.diff >= 2 ? 2 : 1) && p.res.stone >= 650 && p.diff >= 1) {
        this.reserve.stone = 0;
        this.tryBuild('castle', 4, undefined, 8, 18);
      }
      if (this.p.diff >= 2 && this.count('town_center') < 3 && nv > 30 && p.res.wood > 400) this.tryBuild('town_center', 3, undefined, 12, 22);
      const prodMax = Math.min(d.maxProd, 1 + Math.floor(nv / 18));
      const main: BuildingKey = wantStable ? 'stable' : wantRange ? 'archery_range' : 'barracks';
      if (this.count(main) < prodMax && p.res.wood > 300) this.tryBuild(main, 2);
      if (this.count('barracks') < Math.max(1, prodMax - 1) && p.res.wood > 400) this.tryBuild('barracks', 2);
    }
    if (p.age >= 4) {
      const all: BuildingKey[] = ['barracks', 'archery_range', 'stable', 'siege_workshop'];
      for (const t of all) if (this.count(t) < d.maxProd && p.res.wood > 600) { this.tryBuild(t, 2); break; }
    }
    if (this.wantWonder() && canAfford(p, buildingStats(p, 'wonder').cost)) {
      this.reserve = {};
      this.tryBuild('wonder', 8, undefined, 5, 40);
    }
    if (p.age >= 5 && this.count('market') && this.count('bank') < 2 && p.res.wood > 350 && p.res.stone > 250) this.tryBuild('bank', 1);
    if (p.age >= 6 && this.count('factory') < 2 && p.res.wood > 600 && p.res.stone > 300) this.tryBuild('factory', 3, undefined, 8, 32);
    for (const b of this.blds) if (b.t === 'factory' && (b.make === 'gold') !== p.res.gold < p.res.food) this.game.cmdFactory(this.id, b.id, p.res.gold < p.res.food);
  }

  private wantWonder() {
    return this.game.settings.victory === 'standard' && this.p.age >= buildingDef('wonder').age && this.game.time >= WONDER_FROM && this.vils.length >= 30 && this.count('castle', false) > 0 && !this.count('wonder');
  }

  // ------------------------------------------------------------------ fortress

  private wallT = 0;
  private wallBad = new Set<number>();

  /** Tiles of the town wall, side by side. */
  private ringSides(): [number, number][][] {
    const { x, y, r } = this.s.wall!;
    const side: [number, number][][] = [[], [], [], []];
    for (let i = -r; i <= r; i++) { side[0].push([x + i, y - r]); side[1].push([x + i, y + r]); }
    for (let i = -r + 1; i < r; i++) { side[2].push([x - r, y + i]); side[3].push([x + r, y + i]); }
    return side.map((l) => l.filter(([tx, ty]) => this.game.grid.inb(tx, ty)));
  }

  /** Close a wall with gates around the town, first of whatever we can spare, later all in stone; towers behind the gates. */
  private fortify() {
    const g = this.game, S = g.grid.size, p = this.p;
    if (!this.tc || p.age < (this.isle ? 3 : 2) || this.vils.length < 20) return;
    if (g.time < this.wallT) return;
    this.wallT = g.time + 5;
    if (g.time - this.s.defendT < 10) return;
    if (!this.s.wall) { const [bx, by] = this.base(); this.s.wall = { x: Math.floor(bx), y: Math.floor(by), r: WALL_R }; }
    const isWall = (b: Building) => !!(buildingDef(b.t).wall || buildingDef(b.t).gate);
    let sites = this.blds.filter((b) => isWall(b) && !b.done);
    for (const b of sites) {
      const since = this.abandoned.get(b.id);
      if (since === undefined) this.abandoned.set(b.id, g.time);
      else if (b.prog === 0 && g.time - since > 180) { this.wallBad.add(b.y * S + b.x); g.cmdDelete(this.id, [b.id]); this.abandoned.delete(b.id); }
    }
    sites = sites.filter((b) => g.buildings.has(b.id));
    // towers: where we were attacked last, then behind the gates
    const spots = [...(this.s.raid ? [this.s.raid] : []), ...this.blds.filter((b) => buildingDef(b.t).gate && b.done).map((b): [number, number] => [b.x, b.y])];
    const spot = this.count('watch_tower') < [0, 0, 1, 2, 4, 6, 6][p.age] && !this.building('watch_tower')
      ? spots.find(([x, y]) => !this.blds.some((b) => b.t === 'watch_tower' && Math.hypot(b.x - x, b.y - y) < 9)) : undefined;
    if (spot) {
      const { x, y } = this.s.wall, L = Math.hypot(x - spot[0], y - spot[1]) || 1;
      this.tryBuild('watch_tower', 1, [spot[0] + ((x - spot[0]) / L) * 3, spot[1] + ((y - spot[1]) / L) * 3], 0, 5);
    }
    if (sites.length < 10) {
      this.planWall(10 - sites.length, spot ? buildingStats(p, 'watch_tower').cost.stone ?? 0 : 0);
      sites = [...g.buildings.values()].filter((b) => b.o === this.id && isWall(b) && !b.done);
    }
    if (sites.length) {
      const crew = this.vils.filter((v) => v.task?.k === 'build' && sites.some((b) => b.id === v.task!.id)).length;
      for (let i = crew; i < (this.vils.length > 40 ? 4 : 3); i++) {
        const b = sites[i % sites.length], v = this.closestVil(b.x, b.y);
        if (v) g.cmdTarget(this.id, [v.id], b.id);
      }
    }
    if (p.age >= 2 && !this.count('outpost') && this.s.enemy) { const e = this.gatherPoint(); this.tryBuild('outpost', 1, [2 * e[0] - this.base()[0], 2 * e[1] - this.base()[1]], 0, 6); }
  }

  /** @param keep stone to leave for the next tower */
  private planWall(n: number, keep: number) {
    const g = this.game, S = g.grid.size;
    const known = g.exploredOf(this.id)!;
    const open = ([x, y]: [number, number]) => { const i = y * S + x; return g.grid.landOk(i) && !g.grid.occ[i] && !!known[i] && !this.wallBad.has(i); };
    const put = (t: BuildingKey, [x, y]: [number, number]) => {
      const cost = buildingStats(this.p, t).cost;
      return this.afford(cost.stone ? { ...cost, stone: cost.stone + keep } : cost) && g.cmdBuildWall(this.id, [], t, x, y, x, y) > 0;
    };
    const sides = this.ringSides();
    // two gates per side, so that nobody gets locked in or out
    for (const side of sides) for (const at of [0.25, 0.75]) {
      if (side.length < 8) continue;
      const [mx, my] = side[Math.floor(side.length * at)];
      if (this.blds.some((b) => buildingDef(b.t).gate && Math.abs(b.x - mx) + Math.abs(b.y - my) < 7)) continue;
      const { x, y } = this.s.wall!;
      const through = (t: [number, number]) => {
        if (!open(t)) return false;
        const [dx, dy] = side[0][1] === side[1][1] ? [0, t[1] > y ? 1 : -1] : [t[0] > x ? 1 : -1, 0];
        return [-2, -1, 1, 2].every((k) => g.grid.inb(t[0] + dx * k, t[1] + dy * k) && g.grid.landOk((t[1] + dy * k) * S + t[0] + dx * k));
      };
      const spot = side.filter((t) => through(t) && Math.abs(t[0] - mx) + Math.abs(t[1] - my) < 6)
        .sort((a, b) => Math.abs(a[0] - mx) + Math.abs(a[1] - my) - Math.abs(b[0] - mx) - Math.abs(b[1] - my))[0];
      if (!spot) continue;
      if (!put('gate', spot) && !put('palisade_gate', spot)) return;
      if (--n <= 0) return;
    }
    let gaps = 0;
    for (const side of sides) for (const t of side) {
      if (!open(t)) continue;
      gaps++;
      if (n <= 0) return;
      if (put('stone_wall', t) || (this.p.res.wood > 250 && put('palisade_wall', t))) n--;
    }
    // closed: swap wood for stone, a few at a time
    if (gaps || (this.p.res.stone - (this.reserve.stone ?? 0)) < 200) return;
    for (const b of this.blds.filter((o) => o.t === 'palisade_wall' || o.t === 'palisade_gate').slice(0, Math.min(n, 6))) {
      g.cmdDelete(this.id, [b.id]);
      put(b.t === 'palisade_wall' ? 'stone_wall' : 'gate', [b.x, b.y]);
    }
  }

  /** Patch up damaged buildings once the fighting is over. */
  private repair() {
    const g = this.game;
    if (g.time - this.s.defendT < 8 || this.vils.some((v) => v.task?.k === 'repair')) return;
    const hurt = this.blds.filter((o) => o.done && o.t !== 'farm' && o.hp < buildingStats(this.p, o.t).hp * 0.75), b = hurt[0];
    if (hurt.length >= 3 && this.vils.length >= 20) {
      // a lot to do: a crew goes from one damaged building to the next until all is well
      const crew: number[] = [], ex = new Set<number>();
      for (let k = 0; k < 3; k++) { const v = this.closestVil(b.x, b.y, ex); if (v) { ex.add(v.id); crew.push(v.id); } }
      g.cmdRepairCrew(this.id, crew);
      return;
    }
    // then siege weapons that stand idle at home
    const [bx, by] = this.base();
    const tgt = b ?? this.army.find((u) => !u.task && u.hp < unitStats(this.p, u.t).hp * 0.75 && g.repairable(this.id, u) && Math.hypot(u.x - bx, u.y - by) < WALL_R + 8 && this.region(u.x, u.y) === this.region(bx, by));
    const v = tgt && this.closestVil(tgt.x, tgt.y);
    if (tgt && v) g.cmdTarget(this.id, [v.id], tgt.id);
  }

  private forceCamp(k: 'wood' | 'gold' | 'stone') {
    const g = this.game;
    const [bx, by] = this.base();
    const n = g.findResource(this.id, k, bx, by, 30);
    if (!n || n.k !== 'r') return;
    const type: BuildingKey = k === 'wood' ? 'lumber_camp' : 'mining_camp';
    const cost = buildingStats(this.p, type).cost;
    if (!canAfford(this.p, cost)) return;
    const spot = this.findSpot(type, n.x + 0.5, n.y + 0.5, 1, 5, false, true);
    if (!spot) return;
    const v = this.closestVil(n.x, n.y);
    if (!v) return;
    g.cmdBuild(this.id, [v.id], type, spot[0], spot[1]);
    // send a couple more to that resource after
    if (k !== 'wood') v.q.push({ k: 'gather', id: n.id });
  }

  private dockStuck: { id: number; prog: number; t: number } | null = null;
  /** Last time an overseas attack still had ships or troops abroad. */
  private shiplessT = 0;
  /** When the first soldier went aboard a transport that has not sailed yet. */
  private boarded = new Map<number, number>();

  private dock() {
    const g = this.game;
    // a dock foundation nobody gets on with (e.g. boxed in by trees): give it up and try elsewhere
    const found = this.blds.find((b) => b.t === 'dock' && !b.done);
    if (found) {
      if (!this.dockStuck || this.dockStuck.id !== found.id || found.prog > this.dockStuck.prog + 0.01) this.dockStuck = { id: found.id, prog: found.prog, t: g.time };
      else if (g.time - this.dockStuck.t > 120) { g.cmdDelete(this.id, [found.id]); this.dockStuck = null; }
      return;
    }
    if (this.count('dock') || (this.p.age < 2 && !this.isle) || !this.tc) return;
    // is there water near the base?
    const [bx, by] = this.base();
    let spot = this.findSpot('dock', bx, by, 4, this.isle ? 45 : 24, false, true);
    if (spot && this.isle && !this.dockReachable(spot)) spot = null;
    if (!spot && this.isle) {
      // big island: look along our own coast instead of around the town centre
      const beach = this.nearestBeach(bx, by);
      if (beach) {
        spot = this.findSpot('dock', beach[0], beach[1], 1, 14, false, true);
        if (spot && !this.dockReachable(spot)) spot = null;
      }
    }
    if (!spot) return;
    let fish = 0;
    for (const n of g.nodes.values()) if (n.t === 'fish' && g.aiKnows(this.id, n) && Math.hypot(n.x - spot[0], n.y - spot[1]) < 20) fish++;
    if (fish < 3 && !this.isle) return;
    const cost = buildingStats(this.p, 'dock').cost;
    if (!this.afford(cost)) return;
    const v = this.closestVil(spot[0], spot[1]);
    if (v) g.cmdBuild(this.id, [v.id], 'dock', spot[0], spot[1]);
  }

  /** Can a villager from home walk up to a dock placed here (some free land tile beside it on our island)? */
  private dockReachable([x, y]: [number, number]): boolean {
    const gr = this.game.grid, S = gr.size, s = buildingDef('dock').size;
    const home = this.region(...this.base());
    for (let yy = y - 1; yy <= y + s; yy++) for (let xx = x - 1; xx <= x + s; xx++) {
      if (!gr.inb(xx, yy) || (xx >= x && xx < x + s && yy >= y && yy < y + s)) continue;
      const i = yy * S + xx;
      if (gr.landOk(i) && gr.region[i] === home) return true;
    }
    return false;
  }

  /** Nearest free land tile of our island right next to open water. */
  private nearestBeach(bx: number, by: number): [number, number] | null {
    const gr = this.game.grid, S = gr.size;
    const home = this.region(bx, by), known = this.game.exploredOf(this.id)!;
    let best: [number, number] | null = null, bd = Infinity;
    for (let y = 1; y < S - 1; y++) for (let x = 1; x < S - 1; x++) {
      const i = y * S + x;
      if (gr.region[i] !== home || !gr.landOk(i) || !known[i]) continue;
      if (gr.terrain[i + 1] !== T_WATER && gr.terrain[i - 1] !== T_WATER && gr.terrain[i + S] !== T_WATER && gr.terrain[i - S] !== T_WATER) continue;
      const d = Math.hypot(x - bx, y - by);
      if (d < bd) { bd = d; best = [x + 0.5, y + 0.5]; }
    }
    return best;
  }

  /** Spiral search for a valid building spot around (cx, cy). */
  findSpot(t: BuildingKey, cx: number, cy: number, rMin: number, rMax: number, farm = false, nearRes = false): [number, number] | null {
    const g = this.game;
    const d = buildingDef(t);
    const s = d.size;
    const S = g.grid.size;
    const tc = this.tc;
    const rnd = g.rnd;
    for (let r = rMin; r <= rMax; r++) {
      const cands: [number, number][] = [];
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        cands.push([Math.round(cx + dx - s / 2), Math.round(cy + dy - s / 2)]);
      }
      for (let i = cands.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [cands[i], cands[j]] = [cands[j], cands[i]]; }
      for (const [x, y] of cands) {
        if (!g.canPlace(this.id, t, x, y)) continue;
        if (d.water) return [x, y];
        // keep a free ring around non-farm buildings so nothing gets trapped
        let ok = true;
        for (let yy = y - 1; yy <= y + s && ok; yy++) for (let xx = x - 1; xx <= x + s && ok; xx++) {
          if (xx < 0 || yy < 0 || xx >= S || yy >= S) { ok = false; break; }
          if (xx >= x && xx < x + s && yy >= y && yy < y + s) continue;
          const i = yy * S + xx;
          if (g.grid.terrain[i] === T_WATER && !farm) continue;
          const occ = g.grid.occ[i];
          if (!occ) continue;
          const ob = g.buildings.get(occ);
          if (ob) {
            if (farm && (ob.t === 'farm' || ob.t === 'town_center' || ob.t === 'mill')) continue;
            ok = false;
          } else if (!nearRes && !farm) {
            ok = false;
          }
        }
        if (!ok) continue;
        // keep the area around the TC for farms
        if (tc && !farm && t !== 'house' && !nearRes) {
          const [tx, ty] = g.bcenter(tc);
          if (Math.hypot(x + s / 2 - tx, y + s / 2 - ty) < 6) continue;
        }
        return [x, y];
      }
    }
    return null;
  }

  // ------------------------------------------------------------------ ages & research

  private ageUp() {
    const g = this.game;
    const p = this.p;
    if (p.age >= 6 || !this.tc) return;
    const next = AGES[p.age];
    const needV = [0, this.diff.feudalVils, this.diff.castleVils, this.diff.imperialVils, this.diff.renVils, this.diff.indVils][p.age];
    if (this.vils.length < needV) return;
    if (p.diff === 0 && g.time < [0, 720, 1500, 2400, 3600, 7200][p.age]) return;
    if (g.researchedOrQueued(p, next)) return;
    if (g.techBlock(this.id, next)) {
      // build what's needed for the requirement
      if (p.age === 1) {
        if (!this.count('mill')) this.tryBuild('mill', 1, undefined, 4, 12);
        if (!this.count('barracks')) this.tryBuild('barracks', 2);
        if (!this.count('lumber_camp')) this.forceCamp('wood');
      } else if (p.age === 2) {
        if (!this.count('blacksmith')) this.tryBuild('blacksmith', 1);
        if (!this.count('archery_range')) this.tryBuild('archery_range', 1);
        if (!this.count('market')) this.tryBuild('market', 1);
      } else if (p.age === 5) {
        // these two come before the savings
        const keep = this.reserve;
        this.reserve = {};
        if (!this.count('bank')) this.tryBuild('bank', 1);
        if (!this.count('university')) this.tryBuild('university', 1);
        this.reserve = keep;
      } else if (p.age >= 3) {
        if (!this.count('university')) this.tryBuild('university', 1);
        if (!this.count('monastery')) this.tryBuild('monastery', 1);
        if (!this.count('siege_workshop')) this.tryBuild('siege_workshop', 1);
      }
      return;
    }
    if (canAfford(p, techCost(p, next))) {
      const tc = this.blds.find((b) => b.t === 'town_center' && b.done);
      if (!tc) return;
      // drop queued (not yet started) villagers so the age research starts right away
      for (let i = tc.q.length - 1; i >= 1; i--) if (tc.q[i].u) g.cmdCancel(this.id, tc.id, i);
      g.cmdResearch(this.id, tc.id, next);
    }
  }

  private research() {
    const g = this.game;
    const p = this.p;
    const list: string[] = [];
    for (let a = 1; a <= p.age; a++) list.push(...ECO_TECHS[a]);
    if (this.army.length > 4 || p.age >= 3) {
      const types = new Set(this.army.map((u) => u.t));
      const has = (c: string) => [...types].some((t) => unitDef(t).cls.includes(c as never));
      if (has('infantry') || has('cavalry') || has('camel')) list.push('forging', 'iron_casting', 'blast_furnace');
      if (has('infantry')) list.push('scale_mail', 'chain_mail', 'man_at_arms_up', 'long_swordsman_up', 'pikeman_up', 'squires', 'two_handed_up', 'halberdier_up', 'plate_mail', 'champion_up');
      if (has('cavalry') || has('camel')) list.push('scale_barding', 'bloodlines', 'chain_barding', 'husbandry', 'cavalier_up', 'light_cavalry_up', 'heavy_camel_up', 'plate_barding', 'paladin_up', 'hussar_up');
      if (has('archer')) list.push('fletching', 'padded_archer_armor', 'bodkin_arrow', 'crossbowman_up', 'elite_skirmisher_up', 'thumb_ring', 'leather_archer_armor', 'bracer', 'arbalester_up', 'heavy_ca_up', 'ring_archer_armor');
      if (has('siege')) list.push('capped_ram_up', 'onager_up', 'siege_engineers');
      if (types.has('scorpion')) list.push('heavy_scorpion_up');
      if (p.age >= 3) list.push('ballistics', 'masonry', 'conscription', 'chemistry');
      if (this.isle) list.push('larger_hulls', 'reinforced_hulls', 'great_transports', 'war_galley_up', 'careening', 'galleon_up');
      if (this.count('watch_tower')) list.push('guard_tower', 'murder_holes', 'keep');
      if (this.s.wall) list.push('fortified_wall', 'architecture');
      if (this.count('castle')) list.push('hoardings');
      if (this.units.some((u) => u.t === 'monk')) list.push('sanctity', 'fervor', 'atonement', 'block_printing', 'reformation');
      list.push('town_patrol');
      if (p.age >= 5) {
        list.push('gunnery', 'rifled_barrels', 'star_forts', 'bastions');
        if (has('infantry')) list.push('pike_and_shot', 'steel_plate');
        if (has('cavalry')) list.push('remount', 'steel_plate');
        if (has('archer')) list.push('paper_cartridges');
        if (has('siege')) list.push('limbers');
        if (this.isle) list.push('copper_sheathing');
      }
      if (p.age >= 6) {
        if (types.has('musketeer')) list.push('rifleman_up');
        if (types.has('bombard_cannon')) list.push('howitzer_up');
        list.push('interchangeable_parts', 'smokeless_powder', 'bessemer_steel', 'gun_batteries', 'reinforced_concrete', 'guard_regiments', 'telegraph');
        if (has('cavalry')) list.push('veterinary_corps');
        if (has('siege')) list.push('breech_loading');
        if (this.isle) list.push('steam_engines', 'steam_ferry_up');
        if (this.units.some((u) => unitDef(u.t).naval && unitDef(u.t).atk > 0)) list.push('naval_mines');
        if (this.count('train_station')) list.push('steel_rails');
        if (this.units.some((u) => u.t === 'monk')) list.push('field_hospital');
      }
      if (p.age >= 3 && this.count('castle')) {
        const ut = Object.values(TECH_BY_ID).find((t) => t.civ === p.civ);
        if (ut) list.push(ut.id);
        list.push('elite_unique');
      }
    }
    if (p.age === 1 && this.vils.length < 15) return;
    let started = 0;
    for (const id of list) {
      if (started >= (p.diff >= 2 ? 2 : 1)) break;
      const t = TECH_BY_ID[id];
      if (!t || g.researchedOrQueued(p, id) || g.techBlock(this.id, id)) continue;
      if (t.civ && t.civ !== p.civ) continue;
      const cost = techCost(p, id);
      if (!(id === this.wishTech ? canAfford(p, cost) : this.afford(cost))) continue;
      const b = this.blds.find((bb) => bb.t === t.at && bb.done && bb.q.length === 0);
      if (!b) continue;
      if (id === 'loom' && this.vils.length < 18 && g.time < 600) continue;
      if (g.cmdResearch(this.id, b.id, id)) started++;
    }
  }

  // ------------------------------------------------------------------ military

  /** What the enemies field, as far as we have seen it. */
  private enemyComp() {
    const c = { archer: 0, cavalry: 0, infantry: 0, siege: 0, total: 0, ship: 0 };
    for (const i of this.intel.values()) {
      const d = unitDef(i.t);
      c.total++;
      if (d.cls.includes('ship')) c.ship++;
      else if (d.cls.includes('siege')) c.siege++;
      else if (d.cls.includes('archer')) c.archer++;
      else if (d.cls.includes('cavalry') || d.cls.includes('camel')) c.cavalry++;
      else c.infantry++;
    }
    return c;
  }

  private trainMilitary() {
    const g = this.game;
    const p = this.p;
    if (p.age === 1 && this.vils.length < 14) return;
    // island maps: keep a little room under the population cap for transports and warships
    if (this.isle && p.pop + this.queuedPop() >= g.settings.popCap - 8 - this.shipRoom()) return;
    const comp = this.enemyComp();
    const fav = new Set(CIVS[p.civ].favour);
    const unique = CIVS[p.civ].unique;
    const isSiege = (t: UnitKey) => unitDef(t).cls.includes('siege');
    const siegeCap = p.age >= 4 ? 5 : 3;
    let sieges = this.army.filter((u) => isSiege(u.t)).length;
    for (const b of this.blds) for (const q of b.q) if (q.u && isSiege(q.u)) sieges++;
    for (const b of this.blds) {
      if (!b.done || b.q.length >= 2) continue;
      const d = buildingDef(b.t);
      if (!d.trains.length || b.t === 'town_center' || b.t === 'dock' || b.t === 'monastery') continue;
      const opts = g.trainable(b).filter((t) => !g.trainBlock(b, t) && !(isSiege(t) && sieges >= siegeCap));
      if (!opts.length) continue;
      let best: UnitKey | null = null, bs = -Infinity;
      for (const t of opts) {
        const ud = unitDef(t);
        const st = unitStats(p, t);
        let score = g.rnd() * 1.5;
        const base = ud.line ? (Object.entries({}).length, t) : t;
        if (fav.has(t) || [...fav].some((f) => unitDef(f).line && unitDef(f).line === ud.line)) score += 3;
        if (t === unique) score += 4;
        if (ud.cls.includes('spear')) score += comp.cavalry * 0.4 - 1;
        if (ud.cls.includes('skirm')) score += comp.archer * 0.4 - 1.5;
        if (ud.cls.includes('camel')) score += comp.cavalry * 0.3;
        if (ud.cls.includes('archer') && !ud.cls.includes('skirm')) score += comp.infantry * 0.25;
        if (t === 'scout_cavalry' || t === 'light_cavalry' || t === 'hussar') score += comp.siege * 0.6 + (p.age === 2 ? 0.5 : -1.5);
        if (t === 'knight' || t === 'cavalier' || t === 'paladin') score += comp.archer * 0.3 + 1;
        if (t === 'militia') score -= 2;
        if (this.needRiders && g.canScout({ t } as Unit)) score += 6;
        if (t === 'musketeer' || t === 'rifleman') score += 1.5 + comp.cavalry * 0.3;
        if (t === 'cuirassier') score += 1.5 + comp.archer * 0.3;
        if (t === 'dragoon') score += 1.5 + comp.siege * 0.6;
        if (ud.cls.includes('gunpowder') && !ud.cls.includes('siege')) score += comp.infantry * 0.2 - 0.5;
        if (ud.cls.includes('siege')) {
          if (ud.cls.includes('ram')) score += 2;
          if (t === 'mangonel' || t === 'onager') score += comp.archer * 0.15 + comp.infantry * 0.1;
          if (t === 'scorpion' || t === 'heavy_scorpion') score -= 2;
          if (t === 'bombard_cannon') score -= 1;
          if (t === 'trebuchet') score += 1;
          if (t === 'gatling_gun') score += 1.5 + comp.infantry * 0.25;
          if (t === 'howitzer') score += 1.5;
          if (t === 'field_cannon') score += 1 + comp.infantry * 0.15 + comp.archer * 0.1;
        }
        void base;
        if (!this.afford(st.cost)) score -= 10;
        if (score > bs) { bs = score; best = t; }
      }
      if (best && this.afford(unitStats(p, best).cost)) {
        g.cmdTrain(this.id, b.id, best, 1);
        if (isSiege(best)) sieges++;
        if (!b.rally) {
          const gp = this.gatherPoint();
          g.cmdRally(this.id, b.id, gp[0], gp[1]);
        }
      }
    }
  }

  private gatherPoint(): [number, number] {
    const g = this.game;
    const [bx, by] = this.base();
    const e = this.enemyBase();
    if (!e) return [bx + 6, by + 6];
    const dx = e[0] - bx, dy = e[1] - by;
    const L = Math.hypot(dx, dy) || 1;
    let x = bx + (dx / L) * 9, y = by + (dy / L) * 9;
    if (!g.grid.passable(x, y, false)) {
      x = bx + (dx / L) * 6; y = by + (dy / L) * 6;
    }
    return [x, y];
  }

  /** A Wonder, or the Monastery of whoever holds all relics (both are announced to everybody). */
  private winning(b: Building) {
    return b.t === 'wonder' || b.t === 'monastery' && this.game.relicHolder === b.o;
  }

  /** The nearest building we know of in an enemy's town; one that is about to win them the game comes first. */
  private enemyBase(o = this.s.enemy): [number, number] | null {
    const g = this.game;
    if (!o) return null;
    const [bx, by] = this.base();
    let best: Building | null = null, bd = Infinity;
    for (const b of this.foeBlds) {
      if (b.o !== o || !g.buildings.has(b.id)) continue;
      const d = buildingDef(b.t);
      if (d.wall || d.gate) continue;
      const dd = Math.hypot(b.x - bx, b.y - by) + (b.t === 'town_center' ? -6 : this.winning(b) ? -1000 : b.t === 'farm' || b.t === 'outpost' ? 10 : 0);
      if (dd < bd) { bd = dd; best = b; }
    }
    return best ? g.bcenter(best) : null;
  }

  /** Population kept free for the first six warships. */
  private shipRoom() {
    return Math.max(0, 6 - this.units.filter((u) => unitDef(u.t).naval && unitDef(u.t).atk > 0).length);
  }

  private navy() {
    const g = this.game;
    const docks = this.blds.filter((b) => b.t === 'dock' && b.done);
    if (!docks.length) return;
    const fishers = this.units.filter((u) => u.t === 'fishing_ship');
    const target = this.p.diff >= 2 ? 8 : 5;
    for (const d of docks) {
      if (d.q.length >= 1) continue;
      if (!this.foeWonder && fishers.length + this.queued('fishing_ship') < target && this.afford({ wood: 75 }) && !(this.isle && this.p.pop + this.queuedPop() >= g.settings.popCap - 4 - this.shipRoom())) g.cmdTrain(this.id, d.id, 'fishing_ship', 1);
      else {
        const comp = this.enemyComp();
        const war = this.units.filter((u) => unitDef(u.t).naval && unitDef(u.t).atk > 0).length;
        const kind: UnitKey = this.p.techs.includes('steam_ferry_up') ? 'steam_ferry' : 'transport_ship';
        const ferries = this.units.filter((u) => carrier(u.t)).length + this.queued(kind);
        let foeWar = 0; // enemy warships only (fishing and transport ships don't fight)
        for (const e of this.intel.values()) if (unitDef(e.t).naval) foeWar++;
        const military = this.army.filter((u) => !unitDef(u.t).naval).length;
        if (this.isle && (foeWar <= war || ferries === 0 || this.foeWonder) && this.p.age >= 2 && military >= (this.foeWonder ? 1 : 4) && ferries < Math.max(kind === 'steam_ferry' ? 2 : 1, Math.min(5, Math.ceil(this.armyNeed() / unitStats(this.p, kind).cargo)))) {
          if (this.afford(unitStats(this.p, kind).cost)) g.cmdTrain(this.id, d.id, kind, 1);
        } else if (((this.isle ? foeWar : comp.ship) > war || (this.isle && war < Math.min(10, 3 + this.s.wave * 2))) && this.p.age >= 2) {
          // ironclads and frigates first; otherwise mostly galleys, with fire ships and a few cannon galleons among them
          const guns = this.units.filter((u) => u.t === 'cannon_galleon').length;
          const rank = (x: UnitKey) => (x === 'ironclad_ship' ? 11 : x === 'frigate' ? 9 : unitDef(x).line === 'galley' ? 1 : x === 'cannon_galleon' && guns < 3 ? 0.9 : x === 'fire_galley' ? 0.6 : -9) + g.rnd();
          const t = g.trainable(d).filter((x) => unitDef(x).atk > 0 && !g.trainBlock(d, x)).sort((a, b) => rank(b) - rank(a))[0];
          if (t && !g.trainBlock(d, t) && this.afford(unitStats(this.p, t).cost)) g.cmdTrain(this.id, d.id, t, 1);
        }
      }
    }
    for (const f of fishers) {
      if (f.task) continue;
      const n = g.findResource(this.id, 'fish', f.x, f.y, 30);
      if (n) g.cmdTarget(this.id, [f.id], n.id);
    }
    this.layMines(docks);
    // warships hunt enemy ships
    for (const u of this.units) {
      const d = unitDef(u.t);
      if (!d.naval || d.atk <= 0) continue;
      if (this.toDock(u, docks)) continue;
      if (u.task && u.task.k !== 'patrol') continue;
      let best: Unit | null = null, bd = 60;
      for (const e of this.foes) {
        if (!unitDef(e.t).naval) continue;
        const dd = Math.hypot(e.x - u.x, e.y - u.y);
        if (dd < bd) { bd = dd; best = e; }
      }
      if (best) g.cmdTarget(this.id, [u.id], best.id);
      else if (this.isle && this.foeWonder && this.s.attacking) {
        // escort the transports to the beach
        if (Math.hypot(u.x - this.s.landX, u.y - this.s.landY) > 10) {
          const at = nearestFree(g.grid, this.s.landX, this.s.landY, true, 6);
          if (at) g.cmdMove(this.id, [u.id], at[0], at[1], { am: true });
        }
        continue;
      } else if (this.isle) {
        // nothing to sink: shell the enemy's docks
        let dock: Building | null = null, dd = Infinity;
        for (const b of this.foeBlds) {
          if (b.t !== 'dock') continue;
          const dist = Math.hypot(b.x - u.x, b.y - u.y);
          if (dist < dd) { dd = dist; dock = b; }
        }
        if (dock) { g.cmdTarget(this.id, [u.id], dock.id); continue; }
      }
      if (!best && !u.task) this.patrol(u, docks);
    }
  }

  /** A badly damaged warship sails home to a Dock and stays there until it is repaired. */
  private toDock(u: Unit, docks: Building[]): boolean {
    const g = this.game, gr = g.grid, max = unitStats(this.p, u.t).hp;
    if (u.task && u.task.k !== 'patrol' && u.task.k !== 'attack' && !this.scouts.has(u.id)) return false;
    if (g.nearDock(u)) {
      if (u.hp >= max * 0.95) return false;
      if (u.task && u.task.k !== 'attack') g.cmdStop(this.id, [u.id]);
      return true;
    }
    if (u.hp >= max * 0.4) return false;
    for (const b of [...docks].sort((a, b) => g.distTo(u.x, u.y, a) - g.distTo(u.x, u.y, b))) {
      const w = nearestFree(gr, ...g.bcenter(b), true, 6);
      if (!w || gr.waterRegionAt(...w) !== gr.waterRegionAt(u.x, u.y)) continue;
      g.cmdMove(this.id, [u.id], w[0], w[1]);
      this.scouts.delete(u.id);
      return true;
    }
    return false;
  }

  /** Nothing to sink and nothing to shell: patrol the waters off a Dock. */
  private patrol(u: Unit, docks: Building[]) {
    const g = this.game, gr = g.grid, [x, y] = g.bcenter(docks[u.id % docks.length]);
    for (let k = 0; k < 12; k++) {
      const a = g.rnd() * Math.PI * 2, px = x + Math.cos(a) * 12, py = y + Math.sin(a) * 12;
      if (!gr.passable(px, py, true) || gr.waterRegionAt(px, py) !== gr.waterRegionAt(u.x, u.y) || Math.hypot(px - u.x, py - u.y) < 6) continue;
      g.cmdMove(this.id, [u.id], px, py, { patrol: true });
      return;
    }
  }

  /** A warship that is not in a fight guards the waters off our Docks with mines. */
  private layMines(docks: Building[]) {
    const g = this.game, gr = g.grid;
    const own = [...g.mines.values()].filter((m) => m.o === this.id);
    if (own.length >= Math.min(12, docks.length * 6) || !canAfford(this.p, MINE.cost) || this.units.some((u) => u.task?.k === 'mine')) return;
    for (const d of docks) {
      const [x, y] = g.bcenter(d);
      if (own.filter((m) => Math.hypot(m.x - x, m.y - y) < 12).length >= 6) continue;
      const ship = this.units.filter((u) => g.canMine(u) && u.task?.k !== 'guard' && Math.hypot(u.x - x, u.y - y) < 60 && !this.foes.some((f) => unitDef(f.t).naval && Math.hypot(f.x - u.x, f.y - u.y) < 14)).sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y))[0];
      if (!ship) continue;
      const wr = gr.waterRegionAt(ship.x, ship.y);
      for (let k = 0; k < 24; k++) {
        const a = g.rnd() * Math.PI * 2, r = 7 + g.rnd() * 3, mx = Math.floor(x + Math.cos(a) * r) + 0.5, my = Math.floor(y + Math.sin(a) * r) + 0.5;
        if (!g.mineSpot(mx, my) || gr.waterRegionAt(mx, my) !== wr || own.some((m) => Math.hypot(m.x - mx, m.y - my) < MINE.range * 1.5)) continue;
        g.cmdMine(this.id, [ship.id], mx, my);
        return;
      }
    }
  }

  private monks() {
    const g = this.game;
    const mon = this.blds.find((b) => b.t === 'monastery' && b.done);
    if (!mon) return;
    const monks = this.units.filter((u) => u.t === 'monk');
    const home = this.region(...this.base());
    const free = [...g.relics.values()].filter((r) => !r.carrier && !r.mon && g.aiKnows(this.id, r) && (home < 0 || this.region(r.x, r.y) === home));
    const want = Math.min(4, free.length + 2);
    if (monks.length + this.queued('monk') < want && mon.q.length < 1 && this.afford({ gold: 100 })) g.cmdTrain(this.id, mon.id, 'monk', 1);
    for (const m of monks) {
      if (m.task || m.relic) continue;
      let best = free[0], bd = Infinity;
      for (const r of free) {
        const d = Math.hypot(r.x - m.x, r.y - m.y);
        if (d < bd && !monks.some((o) => o.task?.k === 'relic' && o.task.id === r.id)) { bd = d; best = r; }
      }
      if (best && bd < Infinity) g.cmdTarget(this.id, [m.id], best.id);
      else {
        // win over a costly enemy nearby, else go along with the army and heal
        const prey = m.rest ? undefined : this.foes.filter((u) => Math.hypot(u.x - m.x, u.y - m.y) < 11 && !unitDef(u.t).naval && !unitDef(u.t).cls.includes('siege') && !unitDef(u.t).cls.includes('monk'))
          .sort((a, b) => unitPower(g.players[b.o], b) - unitPower(g.players[a.o], a))[0];
        if (prey) g.cmdTarget(this.id, [m.id], prey.id);
        else if (this.s.attacking && this.s.force.length && !this.isle) g.cmdTarget(this.id, [m.id], this.s.force[0]);
      }
    }
  }

  /** Soldiers free to fight: not out exploring, not escorting a trader. */
  private soldiers() {
    return this.army.filter((u) => !unitDef(u.t).naval && u.task?.k !== 'guard' && u.task?.k !== 'scout' && !this.scouts.has(u.id));
  }

  /** Enemies we see in or near a player's town: the one closest to the centre, how many soldiers, how strong. */
  private threatTo(o: number): { u: Unit; n: number; power: number } | null {
    const g = this.game;
    const blds = o === this.id ? this.blds : [...g.buildings.values()].filter((b) => b.o === o);
    const tc = blds.find((b) => b.t === 'town_center');
    if (!blds.length) return null;
    const [bx, by] = tc ? g.bcenter(tc) : [blds[0].x, blds[0].y];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const b of blds) { x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x); y1 = Math.max(y1, b.y); }
    let near: Unit | null = null, nd = Infinity, n = 0, power = 0;
    for (const u of this.foes) {
      if (unitDef(u.t).naval || unitDef(u.t).cls.includes('trade')) continue; // the land army can't reach ships; raid() sees to traders
      if (u.x < x0 - 12 || u.x > x1 + 12 || u.y < y0 - 12 || u.y > y1 + 12) continue; // nowhere near
      if (!blds.some((b) => Math.abs(b.x - u.x) < 12 && Math.abs(b.y - u.y) < 12)) continue;
      const pw = unitPower(g.players[u.o], u);
      if (pw) { n++; power += pw; }
      const d = Math.hypot(u.x - bx, u.y - by);
      if (d < nd) { nd = d; near = u; }
    }
    return near && { u: near, n, power };
  }

  /** Soldiers who took refuge come out again (villagers wait for the bell). */
  private sally() {
    if (this.s.belled) return;
    for (const b of this.blds) if (REFUGE.includes(b.t) && b.gar.length) this.game.cmdUngarrison(this.id, b.id);
  }

  private defend() {
    const g = this.game;
    if (!this.blds.length) return;
    const [bx, by] = this.base();
    const th = this.threatTo(this.id);
    if (th) {
      const threat = th.u;
      this.s.defendT = g.time;
      if (th.n >= 3) this.s.raid = [threat.x, threat.y];
      const force = new Set(this.s.force);
      const away = (u: Unit) => (force.has(u.id) || (this.isle && this.s.attacking)) && Math.hypot(u.x - bx, u.y - by) > 30;
      let home = this.soldiers().filter((u) => !away(u));
      // more than the home guard can handle: call the army back
      if (th.n >= 4 && !this.isle && !this.foeWonder && this.s.force.length && this.unitsPower(home) < th.power * 0.9) {
        this.endMarch();
        home = this.soldiers();
        g.cmdMove(this.id, home.filter((u) => !u.inside).map((u) => u.id), bx, by, { am: true });
      }
      const defenders = home.filter((u) => !u.inside && (!u.task || u.task.k === 'move' || u.task.k === 'patrol'));
      const guns = this.tc ? buildingPower(this.p, this.tc) : 0, sent = new Map<number, number>();
      if (this.unitsPower(home) + guns * 0.5 < th.power * 0.6 && this.tc) {
        // hopeless in the open: gather under the arrows of the Town Center
        // archers and foot soldiers shoot from inside, as long as there is room
        const forts = this.blds.filter((b) => b.done && REFUGE.includes(b.t));
        const out: Unit[] = [];
        for (const u of defenders) {
          const fort = forts.filter((b) => g.canGarrison(u, b) && Math.hypot(b.x - u.x, b.y - u.y) < 15 && b.gar.length + (sent.get(b.id) ?? 0) < (buildingStats(this.p, b.t).garrison ?? 0) / 2)
            .sort((a, b) => Math.hypot(a.x - u.x, a.y - u.y) - Math.hypot(b.x - u.x, b.y - u.y))[0];
          if (fort) { sent.set(fort.id, (sent.get(fort.id) ?? 0) + 1); g.cmdGarrison(this.id, [u.id], fort.id); } else out.push(u);
        }
        const late = out.filter((u) => Math.hypot(u.x - bx, u.y - by) > 6);
        if (late.length) g.cmdMove(this.id, late.map((u) => u.id), bx + 3, by + 3);
      } else {
        this.sally();
        // archers man the wall if the enemy stands before it
        const wall = this.s.wall && Math.max(Math.abs(threat.x - this.s.wall.x), Math.abs(threat.y - this.s.wall.y)) > this.s.wall.r
          ? this.blds.find((b) => b.t === 'stone_wall' && b.done && Math.hypot(b.x - threat.x, b.y - threat.y) < 9) : undefined;
        const up = wall ? defenders.filter((u) => wallShooter(u.t)) : [];
        if (wall && up.length) g.cmdGarrison(this.id, up.map((u) => u.id), wall.id);
        const rest = defenders.filter((u) => !up.includes(u));
        if (rest.length) g.cmdMove(this.id, rest.map((u) => u.id), threat.x, threat.y, { am: true });
      }
      // town bell when overwhelmed near the TC
      const danger = Math.hypot(threat.x - bx, threat.y - by) < 14 && th.n >= 3;
      if (danger) this.s.bellT = g.time;
      if (danger && th.n >= 5 && this.unitsPower(home) < th.power * 0.8 && !this.s.belled) {
        g.cmdTownBell(this.id, true);
        this.s.belled = true;
      }
      // villagers fight lone raiders
      if (th.n <= 2 && !unitDef(threat.t).cls.includes('cavalry') && !unitDef(threat.t).cls.includes('archer')) {
        const near = this.vils.filter((v) => !v.inside && Math.hypot(v.x - threat.x, v.y - threat.y) < 5).slice(0, 4);
        if (near.length >= 3) g.cmdAttack(this.id, near.map((v) => v.id), threat.id);
      }
      if (th.n >= 5) this.tellAllies('sos', `My town is under attack by ${g.players[threat.o].name}, please help!`);
    } else if (g.time - this.s.defendT > 15) {
      this.sally();
      for (const b of this.blds) if (b.t === 'stone_wall' && b.gar.length) { g.cmdUngarrison(this.id, b.id); break; }
    }
    if (this.s.belled && g.time - this.s.bellT > 8) {
      g.cmdTownBell(this.id, false);
      this.s.belled = false;
    }
  }

  /** The march is over: the troops come home (see goHome) and we wait a little before the next one. */
  private endMarch() {
    this.s.attacking = false;
    this.s.help = 0;
    const a = this.s.rail && this.game.buildings.get(this.s.rail.a);
    if (a?.gar.length) this.game.cmdUngarrison(this.id, a.id);
    this.s.rail = null;
    this.s.force = [];
    this.s.lastAttackT = this.game.time;
  }

  /** Beaten: remember how strong that enemy is, so that we look for a weaker one next time. */
  private learn(seen = 0) {
    const e = this.s.enemy;
    if (e) this.s.learned[e] = { p: Math.max(seen, this.strengthOf(e), this.s.launchPower * 1.2), t: this.game.time };
  }

  /** How strong we think an enemy is: soldiers met lately, or what the last defeat taught us. */
  private strengthOf(o: number): number {
    let n = 0;
    for (const i of this.intel.values()) if (i.o === o && !unitDef(i.t).naval) n += i.p;
    const l = this.s.learned[o];
    return l ? Math.max(n, l.p * Math.max(0, 1 - (this.game.time - l.t) / LESSON)) : n;
  }

  /** Is an ally (AI or person) attacking this enemy right now? */
  private allyAttacks(o: number): boolean {
    const g = this.game;
    for (const a of this.allies()) {
      const ai = g.ais.find((c) => c.id === a.id);
      if (ai) { if (ai.s.attacking && ai.s.enemy === o) return true; continue; }
      const blds = this.foeBlds.filter((b) => b.o === o);
      let n = 0;
      for (const u of g.units.values()) if (u.o === a.id && u.dead === undefined && unitPower(a, u) && blds.some((b) => Math.abs(b.x - u.x) < 12 && Math.abs(b.y - u.y) < 12)) n++;
      if (n >= 5) return true;
    }
    return false;
  }

  /** Compare forces with every enemy we have found and pick the most beatable one. False: better wait (or spy first). */
  private chooseTarget(us: Unit[]): boolean {
    const g = this.game, s = this.s;
    const own = this.unitsPower(us);
    const [bx, by] = this.base();
    let best = 0, bs = 0, ratio = 0;
    for (const p of g.players) {
      if (!p.id || p.defeated || !g.enemy(this.id, p.id)) continue;
      const at = this.enemyBase(p.id);
      if (!at || this.overseas(p.id) !== this.isle) continue;
      // whatever we have not seen: count on them being nearly as strong as we are
      let need = Math.max(this.strengthOf(p.id), own * 0.8);
      for (const b of this.foeBlds) if (b.o === p.id && Math.hypot(b.x - at[0], b.y - at[1]) < 12) need += buildingPower(p, b);
      let rt = own / Math.max(20, need);
      if (this.allyAttacks(p.id)) rt *= 1.6;
      if (this.foeBlds.some((b) => b.o === p.id && this.winning(b))) rt *= 2; // no time to lose
      const score = rt * (1 - Math.hypot(at[0] - bx, at[1] - by) / (3 * g.grid.size));
      if (score > bs) { bs = score; best = p.id; ratio = rt; }
    }
    if (!best) return false;
    if (g.time - (s.seenT[best] ?? -999) > 180 && !this.isle) {
      // old news: have a look at their town first, but don't wait forever
      if (!s.spyT || g.time - s.spyT > 240) {
        const spy = us.filter((u) => !u.task && !u.inside && !unitDef(u.t).cls.includes('siege')).sort((a, b) => unitDef(b.t).speed - unitDef(a.t).speed)[0];
        const tc = this.foeBlds.find((b) => b.o === best && b.t === 'town_center');
        const at = tc ? g.bcenter(tc) : this.enemyBase(best)!;
        if (spy) { g.cmdMove(this.id, [spy.id], at[0], at[1]); this.scouts.add(spy.id); s.spyT = g.time; }
        return false;
      }
      if (g.time - s.spyT < 100) return false;
    }
    if (!s.waitT) s.waitT = g.time;
    // the longer we wait, the more we dare
    if (ratio < Math.max(0.7, 1.15 - (g.time - s.waitT) / 900)) {
      this.tellAllies('wait', `${g.players[best].name} is too strong for me right now, I am building up my army.`);
      return false;
    }
    if (s.enemy !== best && s.learned[s.enemy]) this.tellAllies('switch', `${g.players[s.enemy].name} is too strong, I will go for ${g.players[best].name} instead.`);
    s.enemy = best;
    s.waitT = 0;
    return true;
  }

  /** A finished Wonder that decides the game (everybody is told who has one and sees the clock): an enemy's, or ours or an ally's. */
  private foeWonder: Building | null = null;
  private ourWonder: Building | null = null;

  private wonders() {
    const g = this.game;
    this.foeWonder = this.ourWonder = null;
    let left = Infinity;
    for (const [id, t] of g.wonderT) {
      const b = g.buildings.get(id);
      if (!b || WONDER_TIME - t >= left) continue;
      left = WONDER_TIME - t; // the one that wins first counts
      this.foeWonder = g.enemy(this.id, b.o) ? b : null;
      this.ourWonder = this.foeWonder ? null : b;
    }
    if (!this.foeWonder) this.s.musterT = 0;
  }

  /** An enemy's Wonder stands: call everybody together. True once the army should march, however weak: waiting means losing. */
  private muster(us: Unit[]): boolean {
    const g = this.game, s = this.s, o = s.enemy;
    this.sally();
    if (!s.musterT) {
      s.musterT = g.time;
      this.tellAllies('muster', `${g.players[o].name} has a Wonder! I am gathering my whole army, attack with me!`);
    }
    const [x, y] = this.gatherPoint();
    const late = us.filter((u) => Math.hypot(u.x - x, u.y - y) > 14);
    const call = late.filter((u) => !u.task || u.task.k === 'patrol');
    if (call.length) g.cmdMove(this.id, call.map((u) => u.id), x, y, { am: true });
    if (!us.length || g.time - s.musterT < 60) return false; // time for stragglers and fresh troops
    return late.length <= us.length * 0.2 || g.time - s.musterT > MUSTER;
  }

  /** Does an ally's Wonder stand on another island? */
  private wonderOverseas(): boolean {
    return !!this.ourWonder && this.region(...this.game.bcenter(this.ourWonder)) !== this.region(...this.base());
  }

  /** Take soldiers across the water, island by island; ships that are already loaded change course. */
  private ship(us: Unit[], x: number, y: number) {
    const g = this.game, to = nearestFree(g.grid, x, y, false, 8);
    if (!to) return;
    const from = new Map<number, Unit[]>();
    for (const u of us) {
      if (u.inside || u.task && u.task.k !== 'move') continue;
      const r = g.grid.landRegionAt(u.x, u.y);
      from.set(r, [...(from.get(r) ?? []), u]);
    }
    for (const group of from.values()) g.ferryOver(this.id, group, to[0], to[1], { k: 'move', x: to[0], y: to[1], am: true });
    const ids = new Set(us.map((u) => u.id)), region = g.grid.landRegionAt(to[0], to[1]);
    for (const sh of this.units) {
      if (!carrier(sh.t) || !sh.cargo?.some((id) => ids.has(id)) || g.ferries.some((f) => f.ship === sh.id)) continue;
      const land = g.shoreSpot(region, g.grid.waterRegionAt(sh.x, sh.y), to[0], to[1]);
      if (land && (sh.task?.k !== 'unload' || sh.task.x !== land[0] || sh.task.y !== land[1])) g.cmdUnload(this.id, [sh.id], land[0], land[1]);
    }
  }

  /** Our own or an ally's Wonder stands: the army stays around it, on another island all but a third that watches our town. */
  private guardWonder(all: Unit[]) {
    const g = this.game, s = this.s, w = this.ourWonder!;
    const [x, y] = g.bcenter(w), isle = this.region(x, y), home = this.region(...this.base());
    if (s.attacking || s.help) this.endMarch();
    const there = (u: Unit) => !u.inside && this.region(u.x, u.y) === isle;
    const busy = g.time - s.defendT < 15 && w.o !== this.id; // our own town first
    let us = all;
    if (isle !== home) {
      const stay = all.filter((u) => !u.inside && this.region(u.x, u.y) === home && u.task?.k !== 'garrison');
      const keep = new Set(busy ? stay : stay.slice(0, Math.ceil(all.length / 3)));
      us = all.filter((u) => !keep.has(u));
      this.ship(us.filter((u) => !there(u)), x, y);
    } else if (busy) return;
    const set = us.filter((u) => !u.inside && !u.task && Math.hypot(u.x - x, u.y - y) > 60);
    if (isle === home && !s.rail && set.length >= 10 && !s.force.length) this.catchTrain(set, x, y);
    s.force = us.map((u) => u.id);
    us = this.byRail(us, x, y).filter(there);
    if (w.o !== this.id) this.tell(w.o, 'wonder', 'My army is coming to guard your Wonder!');
    let foe: Unit | null = null, fd = 22;
    for (const u of this.foes) {
      const d = Math.hypot(u.x - x, u.y - y);
      if (d < fd && !unitDef(u.t).naval) { fd = d; foe = u; }
    }
    const go = us.filter((u) => (!u.task || u.task.k === 'move') && (foe || !u.task && Math.hypot(u.x - x, u.y - y) > 14));
    // on the defensive: nobody lets himself be lured away
    const lax = us.filter((u) => !u.stance && Math.hypot(u.x - x, u.y - y) <= 14);
    if (lax.length) g.cmdStance(this.id, lax.map((u) => u.id), 1);
    if (go.length) g.cmdMove(this.id, go.map((u) => u.id), foe?.x ?? x, foe?.y ?? y, { am: true });
  }

  /** The Wonder is gone: guards on another island sail home again, the others are free at once. */
  private guardsHome(military: Unit[]): Unit[] {
    const s = this.s, [bx, by] = this.base(), home = this.region(bx, by), force = new Set(s.force);
    const stiff = military.filter((u) => u.stance === 1);
    if (stiff.length) this.game.cmdStance(this.id, stiff.map((u) => u.id), 0);
    // also whoever is still boarding: that ship sails all the same
    const away = military.filter((u) => force.has(u.id) && (u.inside || u.task?.k === 'garrison' || this.region(u.x, u.y) !== home));
    s.force = away.map((u) => u.id);
    if (away.length) this.ship(away, bx, by);
    return military.filter((u) => !away.includes(u));
  }

  /** Too weak for a battle: run past the defenders and hit the Wonder. False: strong enough to fight the way through. */
  private charge(us: Unit[]): boolean {
    const w = this.foeWonder;
    const foe = w ? this.strengthOf(w.o) : 0;
    if (!w || !this.foeBlds.includes(w) || foe && this.unitsPower(us) > foe * 1.2) return false;
    this.game.cmdTarget(this.id, us.map((u) => u.id), w.id);
    return true;
  }

  /** Troops that have reached the enemy's Wonder tear it down; returns the others. */
  private storm(us: Unit[]): Unit[] {
    const g = this.game, w = this.foeWonder;
    if (!w || !this.foeBlds.includes(w)) return us;
    const [x, y] = g.bcenter(w);
    const there = us.filter((u) => Math.hypot(u.x - x, u.y - y) < 12);
    if (there.length) g.cmdTarget(this.id, there.map((u) => u.id), w.id);
    return us.filter((u) => !there.includes(u));
  }

  /** March to an ally under attack if together we stand a chance. True while helping. */
  private helpAlly(home: Unit[]): boolean {
    const g = this.game, s = this.s;
    if (!s.help) {
      if (s.attacking || g.time - s.defendT < 10 || home.length < 4) return false;
      for (const a of this.allies()) {
        const th = this.threatTo(a.id);
        if (!th || th.n < 4 || this.region(th.u.x, th.u.y) !== this.region(...this.base())) continue;
        let theirs = 0;
        for (const u of g.units.values()) if (u.o === a.id && u.dead === undefined && Math.hypot(u.x - th.u.x, u.y - th.u.y) < 30) theirs += unitPower(a, u);
        if (this.unitsPower(home) + theirs < th.power * 0.8) continue;
        s.help = a.id; s.helpT = g.time;
        s.force = home.map((u) => u.id);
        this.catchTrain(home, th.u.x, th.u.y);
        this.tell(a.id, 'help', 'Hold on, my army is on its way to help you!');
        break;
      }
      if (!s.help) return false;
    }
    const th = this.threatTo(s.help);
    if (th) s.helpT = g.time;
    if (!th && g.time - s.helpT > 5 || !s.force.length || g.players[s.help].defeated) { this.endMarch(); return false; }
    const men = this.army.filter((u) => s.force.includes(u.id));
    const move = (th ? this.byRail(men, th.u.x, th.u.y) : men).filter((u) => !u.task || u.task.k === 'move');
    if (th && move.length) g.cmdMove(this.id, move.map((u) => u.id), th.u.x, th.u.y, { am: true });
    return true;
  }

  /** Send troops to the target; siege weapons go for the buildings there. */
  private march(us: Unit[], tgt: [number, number]) {
    const g = this.game;
    this.s.targetX = tgt[0]; this.s.targetY = tgt[1];
    if (this.charge(us)) return;
    const siege = us.filter((u) => unitDef(u.t).cls.includes('siege'));
    g.cmdMove(this.id, us.filter((u) => !siege.includes(u)).map((u) => u.id), tgt[0], tgt[1], { am: true });
    for (const u of siege) {
      const b = this.nearestEnemyBuilding(u.x, u.y, this.s.enemy);
      if (b) g.cmdTarget(this.id, [u.id], b.id);
    }
  }

  /** Stone throwers and cannons fire at the ground where enemies stand close together, never near our own people. */
  private bombard(us: Unit[]) {
    const g = this.game;
    const crowd = (x: number, y: number) => this.foes.filter((f) => !unitDef(f.t).naval && Math.hypot(f.x - x, f.y - y) < 1.6).length;
    for (const u of us) {
      const d = unitDef(u.t);
      if (!d.cls.includes('siege') || d.proj !== 'stone' && d.proj !== 'cannon' || u.t === 'trebuchet') continue;
      const own = (x: number, y: number) => { let n = 0; g.unitsNear(x, y, 3, (v) => { if (g.allied(v.o, this.id)) n++; }); return n > 0; };
      if (u.task?.k === 'attackGround') { if (crowd(u.task.x!, u.task.y!) < 2 || own(u.task.x!, u.task.y!)) g.cmdStop(this.id, [u.id]); continue; }
      const range = unitStats(this.p, u.t).range;
      let best: Unit | null = null, most = 3;
      for (const f of this.foes) {
        const dist = Math.hypot(f.x - u.x, f.y - u.y);
        if (dist > range || dist < 4) continue;
        const n = crowd(f.x, f.y);
        if (n > most && !own(f.x, f.y)) { most = n; best = f; }
      }
      if (best) g.cmdAttackGround(this.id, [u.id], best.x, best.y);
    }
  }

  private attack() {
    const g = this.game, s = this.s, d = this.diff;
    let military = this.soldiers();
    this.bombard(military);
    if (this.ourWonder) { this.guardWonder(military); return; }
    if (!s.help && (this.isle || !s.attacking)) military = this.guardsHome(military);
    if (this.isle) {
      if (this.foeWonder || !this.helpAlly(military.filter((u) => !u.inside && this.region(u.x, u.y) === this.region(...this.base())))) this.seaAttack(military);
      return;
    }
    const alive = new Set(military.map((u) => u.id));
    s.force = s.force.filter((id) => alive.has(id));
    const inForce = new Set(s.force);
    const force = military.filter((u) => inForce.has(u.id));
    const home = military.filter((u) => !inForce.has(u.id) && !u.inside);
    if (this.foeWonder && s.help) this.endMarch();
    if (!this.foeWonder && this.helpAlly(home)) return;
    if (s.attacking) {
      // how does the battle go? Everybody around the fighting counts, on both sides
      const fighting = force.filter((u) => u.task?.k === 'attack' && g.get(u.task.id)?.k === 'u');
      let foes = 0, ours = 0;
      if (fighting.length) {
        const fx = fighting.reduce((a, u) => a + u.x, 0) / fighting.length, fy = fighting.reduce((a, u) => a + u.y, 0) / fighting.length;
        for (const u of this.foes) if (Math.hypot(u.x - fx, u.y - fy) < 14) foes += unitPower(g.players[u.o], u);
        for (const b of this.foeBlds) if (Math.hypot(b.x - fx, b.y - fy) < 9) foes += buildingPower(g.players[b.o], b) * 0.5;
        g.unitsNear(fx, fy, 16, (u) => { if (g.allied(u.o, this.id)) ours += unitPower(g.players[u.o], u); });
      }
      // against a Wonder there is no turning back
      if (this.foeWonder ? !force.length : force.length < Math.max(3, s.launchSize * 0.3) || foes > 60 && ours < foes * 0.7) {
        this.learn(foes);
        const gp = this.gatherPoint();
        if (force.length) g.cmdMove(this.id, force.map((u) => u.id), gp[0], gp[1]);
        this.tellAllies('retreat', `I am pulling back from ${g.players[s.enemy].name}.`);
        this.endMarch();
        return;
      }
      if (this.byRail(force, s.targetX, s.targetY).length < force.length) return; // attack together
      const tgt = this.enemyBase();
      if (!tgt) { delete s.learned[s.enemy]; this.endMarch(); return; } // nothing left there that we know of
      // reinforcements follow as a group, not one by one
      const fresh = home.filter((u) => !u.task || u.task.k === 'move');
      if (fresh.length >= (this.foeWonder ? 5 : Math.max(5, s.launchSize * 0.4)) && g.time - s.defendT > 10) {
        s.force.push(...fresh.map((u) => u.id));
        this.march(fresh, tgt);
      }
      if (this.foeWonder && this.foeBlds.includes(this.foeWonder) && (s.targetX !== tgt[0] || s.targetY !== tgt[1])) this.march(force, tgt); // found it on the way
      const idle = this.storm(force.filter((u) => !u.task));
      const stopped = idle.filter((u) => Math.hypot(u.x - tgt[0], u.y - tgt[1]) > 6 && this.foeBlds.some((b) => (buildingDef(b.t).wall || buildingDef(b.t).gate) && Math.hypot(b.x - u.x, b.y - u.y) < 7));
      // held up by a wall: break through where we stand
      for (const u of stopped) { const b = this.nearestEnemyBuilding(u.x, u.y, 0, true); if (b) g.cmdTarget(this.id, [u.id], b.id); }
      const go = idle.filter((u) => !stopped.includes(u));
      if (go.length) this.march(go, tgt);
      return;
    }
    if (this.foeWonder) {
      if (!this.muster(home)) return;
    } else {
      if (this.raid(home)) return;
      if (g.time < d.firstAttack || g.time - s.lastAttackT < 60 || g.time - s.defendT < 15) return;
      const joint = this.foeBlds.some((b) => b.t === 'town_center') && g.players.some((p) => p.id && g.enemy(this.id, p.id) && this.allyAttacks(p.id));
      if (home.length < this.armyNeed() * (joint ? 0.6 : 1)) { s.waitT = 0; return; }
      if (!this.chooseTarget(home)) return;
    }
    const tgt = this.enemyBase();
    if (!tgt) return;
    s.attacking = true;
    s.musterT = 0;
    s.wave++;
    s.launchSize = home.length;
    s.launchPower = this.unitsPower(home);
    s.force = home.map((u) => u.id);
    s.targetX = tgt[0]; s.targetY = tgt[1];
    if (home.length <= 40) this.catchTrain(home, tgt[0], tgt[1]);
    if (!s.rail) this.march(home, tgt);
    const name = g.players[s.enemy].name;
    this.tellAllies('attack', this.allyAttacks(s.enemy) ? `I am joining the attack on ${name}!` : `I am attacking ${name}. Join me!`);
    if (g.isHuman(s.enemy) && s.wave === 1) g.events.push({ k: 'msg', o: s.enemy, to: s.enemy, text: `${this.p.name} is marching on your town!` });
  }

  /** A few riders catch an enemy trader we can see, if its escort is weak enough. */
  private raid(home: Unit[]): boolean {
    const g = this.game;
    const riders = home.filter((u) => g.canScout(u) && (!u.task || u.task.k === 'move')).slice(0, 5);
    if (riders.length < 3) return false;
    for (const t of this.foes) {
      if (!unitDef(t.t).cls.includes('trade') || unitDef(t.t).naval || this.region(t.x, t.y) !== this.region(riders[0].x, riders[0].y)) continue;
      let escort = 0;
      for (const u of this.foes) if (Math.hypot(u.x - t.x, u.y - t.y) < 9) escort += unitPower(g.players[u.o], u);
      if (escort > this.unitsPower(riders) * 0.8) continue;
      g.cmdTarget(this.id, riders.map((u) => u.id), t.id);
      return true;
    }
    return false;
  }

  /** Soldiers with nothing to do far from home come back. */
  private goHome() {
    const g = this.game;
    const [bx, by] = this.base();
    const home = this.region(bx, by);
    const lost = this.soldiers().filter((u) => !u.task && !u.inside && !this.s.force.includes(u.id) && !(this.isle && this.s.attacking)
      && Math.hypot(u.x - bx, u.y - by) > WALL_R + 8 && this.region(u.x, u.y) === home);
    if (!lost.length) return;
    const gp = this.gatherPoint();
    g.cmdMove(this.id, lost.map((u) => u.id), gp[0], gp[1]);
  }

  // ------------------------------------------------------------------ market & trade

  /** Sell what we have too much of, buy what the next age or the daily business lacks. */
  private market() {
    const g = this.game, p = this.p;
    if (!this.count('market', false)) return;
    const want = (r: Res) => Math.max(this.reserve[r] ?? 0, 200);
    const goods = ['food', 'wood', 'stone'] as const;
    if (this.saveUp() && this.reserve.gold) {
      // saving a fortune: turn gold into whatever lags furthest behind it
      const lag = [...goods].sort((a, b) => p.res[a] / want(a) - p.res[b] / want(b))[0];
      if (p.res[lag] < want(lag) && p.res[lag] / want(lag) + 0.1 < p.res.gold / want('gold') && g.marketPrice(this.id, 'buy', lag) <= 300) { g.cmdMarket(this.id, 'buy', lag); return; }
    }
    const short = goods.some((k) => p.res[k] < (k === 'stone' ? this.reserve.stone ?? 0 : want(k)));
    if (p.res.gold < want('gold') + (short ? 300 : 0)) {
      const r = goods.filter((k) => p.res[k] > want(k) + 500 && g.marketPrice(this.id, 'sell', k) >= 30).sort((a, b) => p.res[b] - want(b) - p.res[a] + want(a))[0];
      if (r) g.cmdMarket(this.id, 'sell', r);
      return;
    }
    const r = goods.filter((k) => p.res[k] < (k === 'stone' ? this.reserve.stone ?? 0 : want(k))).sort((a, b) => p.res[a] / want(a) - p.res[b] / want(b))[0];
    if (r && g.marketPrice(this.id, 'buy', r) <= 200 && p.res.gold > want('gold') + g.marketPrice(this.id, 'buy', r) + 100) g.cmdMarket(this.id, 'buy', r);
  }

  /** Riders are missing to escort our traders. */
  private needRiders = false;

  /** Traders bring allies what they lack. Between AI players they also fetch; from a person nothing is taken. */
  private trade() {
    const g = this.game, p = this.p;
    this.needRiders = false;
    const partners = g.tradePartners(this.id);
    if (!partners.length || p.age < 2 || !this.tc || this.vils.length < 20) return;
    const home = this.region(...this.base());
    const byLand = (o: number) => [...g.buildings.values()].some((b) => b.o === o && b.done && (b.t === 'market' || b.t === 'town_center') && this.region(b.x, b.y) === home);
    const land = partners.filter((q) => byLand(q.id));
    const shop = this.blds.find((b) => b.done && b.t === (land.length ? 'market' : 'dock'));
    const lab = this.blds.find((b) => b.done && b.t === 'market');
    if (!shop || !lab) return;
    if (!p.techs.includes('merchants')) {
      if (!lab.q.length && this.afford(techCost(p, 'merchants')) && !g.researchedOrQueued(p, 'merchants')) g.cmdResearch(this.id, lab.id, 'merchants');
      return;
    }
    const kind: UnitKey = land.length ? 'trade_cart' : 'trade_cog';
    const traders = this.units.filter((u) => u.t === kind);
    const ferryFirst = this.isle && !this.units.some((u) => carrier(u.t)); // the Dock builds a transport before it builds traders
    if (!ferryFirst && traders.length + this.queued(kind) < Math.min(4, p.age) && !shop.q.length && this.afford(unitStats(p, kind).cost)) g.cmdTrain(this.id, shop.id, kind, 1);
    const goods: Res[] = ['food', 'wood', 'gold', 'stone'];
    for (const t of traders) {
      if (t.task) continue;
      let best: { to: number; give?: Res; take?: Res } | null = null, bs = 0;
      for (const q of land.length ? land : partners) {
        const spare = (a: Player, r: Res, b: Player) => (a.res[r] > 500 && b.res[r] < 300 ? a.res[r] - b.res[r] : 0);
        const give = goods.filter((r) => spare(p, r, q) && p.res[r] > (this.reserve[r] ?? 0) + 300).sort((a, b) => spare(p, b, q) - spare(p, a, q))[0];
        const take = q.human ? undefined : goods.filter((r) => spare(q, r, p)).sort((a, b) => spare(q, b, p) - spare(q, a, p))[0];
        const score = (give ? spare(p, give, q) : 0) + (take ? spare(q, take, p) : 0);
        if (score > bs) { bs = score; best = { to: q.id, give, take }; }
      }
      if (best && g.cmdTrade(this.id, [t.id], best.to, best.give, best.take) && best.give) this.tell(best.to, 'trade', `I am sending you some ${best.give}.`);
    }
    // enemies on the road: whoever travels without protection turns back
    const lost = traders.filter((t) => !t.inside && t.task?.k === 'trade' && !t.task.home && !g.guardsOf(t).length
      && this.foes.some((f) => unitPower(g.players[f.o], f) && Math.hypot(f.x - t.x, f.y - t.y) < 12));
    if (lost.length) g.cmdTradeHome(this.id, lost.map((t) => t.id));
    // escort: two riders (or warships) for every trader on the road, ours first, then our allies'
    const road = [...g.units.values()].filter((u) => u.dead === undefined && u.task?.k === 'trade' && g.allied(u.o, this.id)).sort((a, b) => +(b.o === this.id) - +(a.o === this.id));
    const spare = this.units.filter((u) => !u.inside && (!u.task || u.task.k === 'move' || u.task.k === 'patrol') && !this.s.force.includes(u.id) && !this.scouts.has(u.id));
    for (const t of road) {
      if (g.guardsOf(t).length >= 2) continue;
      const v = spare.find((u) => g.canGuard(u, t));
      if (!v) { if (t.o === this.id && !unitDef(t.t).naval) this.needRiders = true; continue; }
      spare.splice(spare.indexOf(v), 1);
      if (g.cmdTarget(this.id, [v.id], t.id) === 'guard' && t.o !== this.id) this.tell(t.o, 'guard', 'My riders are escorting your trader.');
    }
    if (this.needRiders && !this.count('stable')) this.tryBuild('stable', 2);
  }

  // ------------------------------------------------------------------ railway

  private railT = 0;
  private siteT = 0;

  /** Stations at home, beside each ally we can reach on foot, and halfway to a distant enemy; a first train lays the track. */
  private railway() {
    const g = this.game, p = this.p;
    if (p.age < 6 || !this.tc || g.time < this.railT) return;
    this.railT = g.time + 10;
    this.railWish = null;
    if (g.time - this.s.defendT < 20 || this.vils.length < 25) return;
    const base = this.base(), home = this.region(...base);
    const mine = this.blds.filter((b) => b.t === 'train_station');
    const near = (b: Building, [x, y]: [number, number], r: number) => { const [bx, by] = g.bcenter(b); return Math.hypot(bx - x, by - y) < r; };
    const hub = mine.find((b) => near(b, base, 34));
    if (mine.some((b) => !b.done)) return;
    if (g.time >= this.siteT) {
      const sites: [number, number][] = [];
      let use = false;
      for (const a of this.allies()) {
        const tc = [...g.buildings.values()].find((b) => b.o === a.id && b.t === 'town_center' && b.done);
        if (!tc) continue;
        const at = g.bcenter(tc);
        if (this.region(...at) !== home || Math.hypot(at[0] - base[0], at[1] - base[1]) < 50) continue;
        use = true;
        // an AI in the Industrial Age builds its own
        if ((a.human || a.age < 6) && ![...g.buildings.values()].some((b) => b.t === 'train_station' && g.allied(b.o, this.id) && near(b, at, 34))) sites.push(at);
      }
      const foe = this.enemyBase();
      if (foe && this.region(...foe) === home) {
        const dist = Math.hypot(foe[0] - base[0], foe[1] - base[1]), k = 1 - 35 / dist;
        const at: [number, number] = [base[0] + (foe[0] - base[0]) * k, base[1] + (foe[1] - base[1]) * k];
        if (dist > 70 && !mine.some((b) => b !== hub && near(b, at, 25))) sites.push(at);
      }
      if (!hub && (use || sites.length)) sites.unshift(base);
      if (sites.length) {
        this.railWish = buildingStats(p, 'train_station').cost;
        if (!canAfford(p, this.railWish)) return;
        this.reserve = {};
      }
      for (const at of sites) if (this.tryBuild('train_station', 3, at, at === base ? 8 : 0, at === base ? 30 : 24)) { this.siteT = g.time + (at === base ? 20 : 300); this.railWish = null; return; }
    }
    if (!hub || this.s.rail || [...g.units.values()].some((u) => u.t === 'train' && g.allied(u.o, this.id))) return;
    for (const s of g.railTargets(hub)) {
      const plan = g.railPlan(this.id, hub, s);
      if (!plan?.gaps) continue;
      const c = buildingStats(p, 'rail_track').cost;
      this.railWish = { wood: (c.wood ?? 0) * plan.gaps, gold: (c.gold ?? 0) * plan.gaps };
      if (canAfford(p, this.railWish) && g.cmdRail(this.id, hub.id, s.id)) this.railWish = null;
      return;
    }
  }

  /** Troops with a long way to go take the train where the track is complete. Returns everybody who is not on the way by rail. */
  private byRail(us: Unit[], x: number, y: number): Unit[] {
    const g = this.game, s = this.s;
    const off = () => { const a = s.rail && g.buildings.get(s.rail.a); if (a?.gar.length) g.cmdUngarrison(this.id, a.id); s.rail = null; };
    if (!s.rail) return us;
    const a = g.buildings.get(s.rail.a), z = g.buildings.get(s.rail.z);
    // at the far station, or already past it
    const there = (u: Unit) => !!z && !u.inside && (Math.hypot(u.x - z.x - 3.5, u.y - z.y - 2) < 16 || Math.hypot(u.x - x, u.y - y) < Math.hypot(z.x - x, z.y - y) + 4);
    const ids = new Set(s.rail.ids), left = us.filter((u) => ids.has(u.id) && !there(u)); // later recruits walk
    if (!a || !z || !left.length || g.time - s.rail.t > 200 || this.foes.some((f) => unitPower(g.players[f.o], f) && (Math.hypot(f.x - z.x, f.y - z.y) < 14 || Math.hypot(f.x - x, f.y - y) < 14 && us.some((u) => Math.hypot(u.x - x, u.y - y) < 20)))) { off(); return us; }
    const walk = left.filter((u) => !u.inside && u.task?.k !== 'garrison');
    const room = 20 - a.gar.length - left.filter((u) => u.task?.k === 'garrison').length;
    if (room > 0 && walk.length) g.cmdGarrison(this.id, walk.slice(0, room).map((u) => u.id), a.id);
    const coming = left.filter((u) => u.task?.k === 'garrison').length;
    if (a.gar.length && (a.gar.length >= 20 || !coming && !walk.length)) g.cmdRail(this.id, a.id, z.id);
    return us.filter((u) => !left.includes(u));
  }

  /** Is there a train that saves these troops a long walk? */
  private catchTrain(us: Unit[], x: number, y: number) {
    const g = this.game;
    this.s.rail = null;
    if (us.length < 4) return;
    const ride = us.slice(0, 40); // two trains full, more would wait too long
    let cx = 0, cy = 0;
    for (const u of us) { cx += u.x / us.length; cy += u.y / us.length; }
    const way = Math.hypot(cx - x, cy - y);
    let best = way - 25;
    for (const a of this.blds) {
      if (a.t !== 'train_station' || !a.done) continue;
      const da = Math.hypot(a.x - cx, a.y - cy);
      if (da > 40) continue;
      for (const z of g.railTargets(a)) {
        const d = da + Math.hypot(z.x - x, z.y - y);
        if (d < best && g.railPlan(this.id, a, z)?.gaps === 0) { best = d; this.s.rail = { a: a.id, z: z.id, t: g.time, ids: ride.map((u) => u.id) }; }
      }
    }
  }

  private armyNeed() {
    return this.diff.armyBase + this.diff.armyGrow * this.s.wave;
  }

  /** Land region of a position; for a spot on the water (a dock) the region of the nearest shore. */
  private region(x: number, y: number): number {
    const gr = this.game.grid;
    const r = gr.landRegionAt(x, y);
    if (r >= 0) return r;
    for (let d = 1; d <= 4; d++) for (let dy = -d; dy <= d; dy++) for (let dx = -d; dx <= d; dx++) {
      const rr = gr.landRegionAt(x + dx, y + dy);
      if (rr >= 0) return rr;
    }
    return -1;
  }

  /** Is the enemy we picked on another island? */
  private overseas(o = this.s.enemy): boolean {
    if (!this.tc && !this.foeWonder) return false;
    const e = this.enemyBase(o);
    // nobody found yet: on the islands map they can only be across the sea
    if (!e) return this.game.settings.mapType === 'islands' && !this.foeBlds.length;
    const a = this.region(...this.base()), b = this.region(e[0], e[1]);
    return a >= 0 && b >= 0 && a !== b;
  }

  /** A beach on the enemy island, reachable by our ships, close to us and away from their town centre. */
  private landingSpot(tx: number, ty: number): [number, number] | null {
    const g = this.game, gr = g.grid, S = gr.size;
    const dock = this.blds.find((b) => b.t === 'dock' && b.done);
    if (!dock) return null;
    const [dx, dy] = g.bcenter(dock);
    const wr = gr.waterRegionAt(dx, dy);
    const er = this.region(tx, ty);
    if (er < 0) return null;
    const known = g.exploredOf(this.id)!;
    const keepOff: [number, number][] = [];
    for (const b of this.foeBlds) if ((b.t === 'town_center' || b.t === 'castle' || b.t === 'watch_tower')) keepOff.push(g.bcenter(b));
    let best: [number, number] | null = null, bs = Infinity;
    for (let y = 1; y < S - 1; y++) for (let x = 1; x < S - 1; x++) {
      const i = y * S + x;
      if (gr.region[i] !== er || !gr.landOk(i) || !known[i] && !this.foeWonder) continue;
      let beach = false;
      for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (gr.wregion[i + oy * S + ox] === wr && gr.terrain[i + oy * S + ox] === T_WATER) beach = true;
      if (!beach) continue;
      let score = Math.hypot(x - dx, y - dy) + Math.hypot(x - tx, y - ty) * 0.5;
      for (const [kx, ky] of keepOff) if (Math.hypot(x - kx, y - ky) < 11) score += 40;
      if (score < bs) { bs = score; best = [x + 0.5, y + 0.5]; }
    }
    return best;
  }

  /** Attack across the sea: load the army into transports, land it on the enemy island, fight there. */
  private seaAttack(military: Unit[]) {
    const g = this.game;
    const home = this.region(...this.base());
    const ships = this.units.filter((u) => carrier(u.t) && u.cargo && !g.ferries.some((f) => f.ship === u.id));
    const ashore = military.filter((u) => !u.inside && this.region(u.x, u.y) !== home);
    const atHome = military.filter((u) => !u.inside && this.region(u.x, u.y) === home);
    const aboard = military.filter((u) => u.inside && g.units.has(u.inside));
    if (!this.s.attacking) {
      // send transports home and wait for the next wave
      if (!ships.length) return;
      if (this.foeWonder) {
        if (!this.muster(atHome)) return;
      } else {
        if (g.time < this.diff.firstAttack || g.time - this.s.lastAttackT < 60) return;
        if (military.length < this.armyNeed()) return;
        if (!this.chooseTarget(military)) return;
      }
      const tgt = this.enemyBase();
      if (!tgt) return;
      const land = this.landingSpot(tgt[0], tgt[1]);
      if (!land) return;
      this.s.attacking = true;
      this.s.musterT = 0;
      this.s.wave++;
      this.s.launchSize = military.length;
      this.s.launchPower = this.unitsPower(military);
      this.s.targetX = tgt[0]; this.s.targetY = tgt[1];
      this.s.landX = land[0]; this.s.landY = land[1];
      this.s.loadT = g.time;
      this.shiplessT = g.time;
      if (g.isHuman(this.s.enemy) && this.s.wave === 1) g.events.push({ k: 'msg', o: this.s.enemy, to: this.s.enemy, text: `${this.p.name} is sailing for your island!` });
    }
    if (ships.length || ashore.length || aboard.length) this.shiplessT = g.time;
    const stranded = g.time - this.shiplessT > 90;
    if (military.length < (this.foeWonder ? 1 : Math.max(3, this.s.launchSize * 0.3)) || stranded) {
      // beaten (or no ships left): whoever is still home stays home, the next wave comes later
      this.s.attacking = false;
      this.s.lastAttackT = g.time;
      this.learn();
      const gp = this.gatherPoint();
      if (atHome.length) g.cmdMove(this.id, atHome.map((u) => u.id), gp[0], gp[1]);
      return;
    }
    // board: soldiers at home walk to a transport with room
    const room = new Map<number, number>();
    for (const sh of ships) room.set(sh.id, unitStats(this.p, sh.t).cargo - sh.cargo!.length);
    for (const u of g.units.values()) if (u.o === this.id && u.task?.k === 'garrison' && room.has(u.task.id!)) room.set(u.task.id!, room.get(u.task.id!)! - 1);
    const dock = this.blds.find((b) => b.t === 'dock' && b.done);
    const [dkx, dky] = dock ? g.bcenter(dock) : this.base();
    const ready = ships.filter((sh) => sh.task?.k !== 'unload' && (this.region(sh.x, sh.y) === home || Math.hypot(sh.x - dkx, sh.y - dky) < 30));
    const defending = !this.foeWonder && g.time - this.s.defendT < 10;
    for (const u of defending ? [] : atHome) {
      if (u.task?.k === 'garrison' || u.task?.k === 'attack') continue;
      let best: Unit | null = null, bd = Infinity;
      for (const sh of ready) {
        if ((room.get(sh.id) ?? 0) <= 0 || sh.task?.k === 'unload') continue;
        const dd = Math.hypot(sh.x - u.x, sh.y - u.y);
        if (dd < bd) { bd = dd; best = sh; }
      }
      if (!best) break;
      room.set(best.id, room.get(best.id)! - 1);
      g.cmdGarrison(this.id, [u.id], best.id);
    }
    // sail: a full ship (or one that has waited long enough) takes its troops over
    const waiting = atHome.some((u) => u.task?.k === 'garrison');
    for (const sh of ships) {
      const n = sh.cargo!.length;
      if (!n || sh.task?.k === 'unload') this.boarded.delete(sh.id); else if (!this.boarded.has(sh.id)) this.boarded.set(sh.id, g.time);
      // against a Wonder: keep crossing, but not with one recruit at a time
      const go = this.foeWonder ? g.time - (this.boarded.get(sh.id) ?? g.time) > 50 : !waiting || g.time - this.s.loadT > 50;
      if (n && sh.task?.k !== 'unload' && ((room.get(sh.id) ?? 0) <= 0 || go)) {
        g.cmdUnload(this.id, [sh.id], this.s.landX, this.s.landY);
      } else if (!n && !sh.task && dock && Math.hypot(sh.x - dkx, sh.y - dky) > 8) {
        // empty and idle away from home: come back for the next load
        const w = nearestFree(g.grid, dkx, dky, true, 6);
        if (w) g.cmdMove(this.id, [sh.id], w[0], w[1]);
      }
    }
    if (!waiting && !aboard.length) this.s.loadT = g.time;
    // landed troops march on the enemy
    let idle = this.storm(ashore.filter((u) => !u.task));
    if (this.foeWonder && idle.length) {
      // still on another enemy's island: on to the Wonder
      const [wx, wy] = g.bcenter(this.foeWonder), isle = this.region(wx, wy);
      const far = idle.filter((u) => this.region(u.x, u.y) !== isle);
      if (far.length) { this.ship(far, wx, wy); idle = idle.filter((u) => !far.includes(u)); }
    }
    if (idle.length) {
      const tgt = this.enemyBase();
      if (!tgt) { this.s.attacking = false; return; }
      this.s.targetX = tgt[0]; this.s.targetY = tgt[1];
      if (this.charge(idle)) return;
      g.cmdMove(this.id, idle.filter((u) => !unitDef(u.t).cls.includes('siege')).map((u) => u.id), tgt[0], tgt[1], { am: true });
      for (const u of idle) {
        if (!unitDef(u.t).cls.includes('siege')) continue;
        const b = this.nearestEnemyBuilding(u.x, u.y);
        if (b) g.cmdTarget(this.id, [u.id], b.id);
      }
    }
  }

  private nearestEnemyBuilding(x: number, y: number, o = 0, walls = false): Building | null {
    const g = this.game;
    let best: Building | null = null, bd = Infinity;
    for (const b of this.foeBlds) {
      if (!g.buildings.has(b.id) || (o && b.o !== o)) continue;
      const d = buildingDef(b.t);
      const dd = Math.hypot(b.x - x, b.y - y) + (d.wall && !walls ? 20 : 0) + (b.t === 'farm' ? 15 : 0);
      if (dd < bd) { bd = dd; best = b; }
    }
    return best;
  }
}
