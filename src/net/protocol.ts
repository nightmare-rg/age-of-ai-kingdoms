// Network protocol for multiplayer: the server runs the authoritative Game, clients mirror it.
// Shared by the Node server (encode) and the browser client (apply). No DOM or Node imports here.

import type { Game, SaveData } from '../sim/game';
import type { BuildingKey, CivId } from '../data/defs';
import type { Building, GameEvent, Player, Projectile, ResNode, Settings } from '../sim/types';

export const NET_VERSION = 11;

// ------------------------------------------------------------------ lobby

export interface LobbySlot {
  kind: 'human' | 'ai';
  name: string;
  civ: CivId | 'random';
  team: number;
  color: number;
  diff: number;
  /** human slots: a client is connected right now */
  connected?: boolean;
  /** joined over the internet with an invite code: never the lobby owner, may be removed by them */
  net?: boolean;
}

export interface LobbyRules {
  mapType: Settings['mapType'];
  mapSize: number;
  startRes: Settings['startRes'];
  startAge: number;
  popCap: number;
  victory: Settings['victory'];
  reveal: Settings['reveal'];
  speed: number;
  teamIslands?: boolean;
}

export interface LobbyState {
  phase: 'lobby' | 'game';
  rules: LobbyRules;
  slots: LobbySlot[];
  /** game phase: whether the server simulation is paused, and why */
  paused?: boolean;
  pauseReason?: string;
  over?: boolean;
  /** saved games on the host, newest first */
  saves?: SaveInfo[];
  /** game phase: slot of the player who paused the game (they or the lobby owner may resume) */
  pausedBy?: number;
  /** slot of the lobby owner, who alone sets up the game (rules, AI seats, start, load) */
  host?: number;
  /** only sent to the lobby owner, and only when the host has an internet port */
  internet?: { url?: string; code?: string; expires?: number };
}

/** A multiplayer game saved on the host. */
export interface SaveInfo { file: string; name: string; t: number; time: number; players: string }

// ------------------------------------------------------------------ messages

/** Commands a client may send. `o` (the player) is never sent: the server takes it from the connection. */
export const NET_COMMANDS = [
  'cmdMove', 'cmdTarget', 'cmdAttack', 'cmdAttackGround', 'cmdMine', 'cmdAutoVillagers', 'cmdFactory', 'cmdRail', 'cmdStop', 'cmdStance', 'cmdDelete',
  'cmdGarrison', 'cmdUngarrison', 'cmdUnload', 'cmdTownBell', 'cmdBuild', 'cmdBuildWall', 'cmdTrain', 'cmdResearch',
  'cmdCancel', 'cmdRally', 'cmdMarket', 'cmdScout', 'cmdRepairCrew', 'cmdReseed',
  'cmdTrade', 'cmdTradeHome', 'cmdAllowFetch',
] as const;
export type NetCommand = (typeof NET_COMMANDS)[number];

export type ClientMsg =
  | { t: 'hello'; v: number; token: string; name: string; claim?: number; code?: string }
  | { t: 'slot'; slot: number; patch: Partial<LobbySlot> }
  | { t: 'addAi' }
  | { t: 'removeSlot'; slot: number }
  /** lobby owner: new invite code (replaces the old one), or none */
  | { t: 'invite'; on: boolean }
  /** lobby owner: remove a player who joined over the internet */
  | { t: 'kick'; slot: number }
  | { t: 'rules'; patch: Partial<LobbyRules> }
  | { t: 'start' }
  | { t: 'abort' }
  | { t: 'cmd'; c: NetCommand; a: unknown[]; fb?: [number, number, boolean] }
  | { t: 'pause'; on: boolean }
  | { t: 'resign' }
  | { t: 'chat'; text: string }
  | { t: 'save'; name: string }
  | { t: 'load'; file: string }
  | { t: 'leave' };

export type ServerMsg =
  | { t: 'welcome'; you: number | null; lobby: LobbyState }
  | { t: 'lobby'; lobby: LobbyState; you: number | null }
  | { t: 'init'; you: number; save: SaveData; terrain: string; height: string; extra: MetaDelta }
  | { t: 'd'; d: Delta }
  /** chat message in the lobby or the game, `color`: lobby colour of the sender, `at`: host time in ms */
  | { t: 'chat'; name: string; color: number; text: string; at: number }
  | { t: 'err'; text: string }
  /** the internet port refused this connection (no or wrong code, removed): do not reconnect */
  | { t: 'denied'; text: string }
  /** this seat was taken over by another connection with the same token (second tab): stop reconnecting */
  | { t: 'kicked' };

// ------------------------------------------------------------------ state deltas

type Fields = Record<string, unknown>;
/** Changed fields of one entity; `_d` lists removed fields. */
export type EntityDelta = Fields & { _d?: string[] };

export interface MetaDelta {
  time: number;
  tickCount: number;
  over: boolean;
  winner: number;
  market?: Game['market'];
  wonderT?: [number, number][];
  relicT: number;
  relicHolder: number;
  reveal?: Settings['reveal'];
}

export interface Delta {
  meta: MetaDelta;
  u?: Record<number, EntityDelta>; ud?: number[];
  b?: Record<number, EntityDelta>; bd?: number[];
  n?: Record<number, EntityDelta>; nd?: number[];
  r?: Record<number, EntityDelta>; rd?: number[];
  m?: Record<number, EntityDelta>; md?: number[];
  p?: Player[];
  proj?: Projectile[];
  rubble?: Game['rubble'];
  ev?: GameEvent[];
}

const SKIP = new Set(['path']);
/** Unit fields only the server's simulation reads (timers, path state): never sent. px/py the client sets itself. */
const UNIT_SKIP = new Set(['path', 'px', 'py', 'at', 'pi', 'pgx', 'pgy', 'repath', 'cd', 'scan', 'conv', 'stuck', 'lx', 'ly', 'crewLast', 'crewSkip', 'lay']);

/** What goes over the wire for a field: rounded so that sub-pixel changes do not cause traffic. */
function wire(k: string, v: number): number {
  if (Number.isInteger(v)) return v;
  if (k === 'idleT' || k === 'ca') return Math.round(v * 2) / 2; // UI only checks > 1 / whole amounts
  return Math.round(v * 100) / 100;
}

type Coll = 'units' | 'buildings' | 'nodes' | 'relics' | 'mines';
const COLLS: [Coll, 'u' | 'b' | 'n' | 'r' | 'm'][] = [['units', 'u'], ['buildings', 'b'], ['nodes', 'n'], ['relics', 'r'], ['mines', 'm']];

/** Server side: remembers what every client already has and produces per-tick deltas. */
export class DeltaEncoder {
  /** per collection and entity: field -> what the clients have (objects as JSON), plus the number of fields */
  private sent = new Map<Coll, Map<number, { f: Record<string, unknown>; n: number }>>();
  private players = new Map<number, string>();
  private projSent = '[]';
  private rubbleSent = 0;
  private meta = { market: '', wonderT: '', reveal: '' };
  private calls = 0;

  /** Mark the current state as known by clients (after sending a full snapshot). */
  constructor(g: Game) {
    this.encode(g, []);
  }

  /** `full`: also compare the slow-changing resource nodes this time (pause, game over). */
  encode(g: Game, events: GameEvent[], full = false): Delta {
    const d: Delta = {
      meta: { time: g.time, tickCount: g.tickCount, over: g.over, winner: g.winner, relicT: g.relicT, relicHolder: g.relicHolder },
    };
    // hot loop (tens of thousands of trees on big maps every tick): for-in, no per-entity allocations
    const nodesNow = this.calls++ % 4 === 0 || full;
    for (const [coll, key] of COLLS) {
      // resource nodes (mostly trees) change slowly and are many: every 4th tick is enough
      if (coll === 'nodes' && !nodesNow) continue;
      let cache = this.sent.get(coll);
      if (!cache) { cache = new Map(); this.sent.set(coll, cache); }
      const map = g[coll] as unknown as Map<number, Record<string, unknown>>;
      const skip = coll === 'units' ? UNIT_SKIP : SKIP;
      const changed: Record<number, EntityDelta> = {};
      let any = false;
      for (const [id, e] of map) {
        let c = cache.get(id);
        const fresh = !c;
        if (!c) { c = { f: {}, n: 0 }; cache.set(id, c); }
        let ed: EntityDelta | null = null;
        let n = 0;
        for (const k in e) {
          let v = e[k];
          if (v === undefined || skip.has(k)) continue;
          n++;
          if (typeof v === 'number') v = wire(k, v);
          const r = v !== null && typeof v === 'object' ? JSON.stringify(v) : v;
          if (!fresh && k in c.f && c.f[k] === r) continue;
          if (!(k in c.f)) c.n++;
          c.f[k] = r;
          (ed ??= {})[k] = v;
        }
        if (n !== c.n) {
          // some fields were removed (set to undefined or deleted)
          for (const k in c.f) {
            if (e[k] !== undefined && !skip.has(k)) continue;
            delete c.f[k]; c.n--;
            ((ed ??= {})._d ??= []).push(k);
          }
        }
        if (ed) { changed[id] = ed; any = true; }
      }
      if (any) (d as unknown as Record<string, unknown>)[key] = changed;
      if (cache.size !== map.size) {
        const removed: number[] = [];
        for (const id of cache.keys()) if (!map.has(id)) removed.push(id);
        for (const id of removed) cache.delete(id);
        if (removed.length) (d as unknown as Record<string, unknown>)[key + 'd'] = removed;
      }
    }
    const ps: Player[] = [];
    for (const p of g.players) {
      const s = JSON.stringify(p);
      if (this.players.get(p.id) !== s) { this.players.set(p.id, s); ps.push(p); }
    }
    if (ps.length) d.p = ps;
    const proj = JSON.stringify(g.projectiles);
    if (proj !== this.projSent) { this.projSent = proj; d.proj = g.projectiles; }
    if (g.rubble.length > this.rubbleSent) { d.rubble = g.rubble.slice(this.rubbleSent); this.rubbleSent = g.rubble.length; }
    const market = JSON.stringify(g.market);
    if (market !== this.meta.market) { this.meta.market = market; d.meta.market = g.market; }
    const wonderT = JSON.stringify([...g.wonderT]);
    if (wonderT !== this.meta.wonderT) { this.meta.wonderT = wonderT; d.meta.wonderT = [...g.wonderT]; }
    if (g.settings.reveal !== this.meta.reveal) { this.meta.reveal = g.settings.reveal; d.meta.reveal = g.settings.reveal; }
    if (events.length) d.ev = events;
    return d;
  }
}

/** Full snapshot for a joining client. */
export function snapshot(g: Game): { save: SaveData; terrain: string; height: string; extra: MetaDelta } {
  const save = g.save();
  return {
    save,
    terrain: toB64(g.grid.terrain),
    height: toB64(new Uint8Array(g.grid.height.buffer, g.grid.height.byteOffset, g.grid.height.byteLength)),
    extra: { time: g.time, tickCount: g.tickCount, over: g.over, winner: g.winner, relicT: g.relicT, relicHolder: g.relicHolder, market: g.market, wonderT: [...g.wonderT], reveal: g.settings.reveal },
  };
}

/** Client side: copy the host's terrain so the mirror never depends on this browser's float maths. */
export function applyTerrain(g: Game, terrain: string, height: string) {
  g.grid.terrain.set(fromB64(terrain));
  const h = fromB64(height);
  g.grid.height.set(new Float32Array(h.buffer, h.byteOffset, h.byteLength / 4));
  g.grid.regionDirty = true;
}

function applyMeta(g: Game, m: MetaDelta) {
  g.time = m.time;
  g.tickCount = m.tickCount;
  g.over = m.over;
  g.winner = m.winner;
  g.relicT = m.relicT;
  g.relicHolder = m.relicHolder;
  if (m.market) g.market = m.market;
  if (m.wonderT) g.wonderT = new Map(m.wonderT);
  if (m.reveal) g.settings.reveal = m.reveal;
}

/** Client side: apply one tick of changes to the mirrored Game. Entity objects keep their identity. */
export function applyDelta(g: Game, d: Delta) {
  applyMeta(g, d.meta);
  // removals first (a building id frees its tiles before a new one may take them)
  for (const id of d.bd ?? []) { const b = g.buildings.get(id); if (b) { g.occupy(b, false); g.buildings.delete(id); } }
  for (const id of d.nd ?? []) { const n = g.nodes.get(id); if (n) g.removeNode(n); }
  for (const id of d.ud ?? []) g.units.delete(id);
  for (const id of d.rd ?? []) g.relics.delete(id);
  for (const id of d.md ?? []) g.mines.delete(id);
  // interpolation runs from where units are now to the new positions (one delta may cover several ticks)
  for (const u of g.units.values()) { u.px = u.x; u.py = u.y; }
  merge(g.units as Map<number, object>, d.u);
  // new units, and units that jumped (left a ship or building), appear in place instead of sliding
  for (const id of Object.keys(d.u ?? {})) { const u = g.units.get(+id); if (u && (u.px === undefined || Math.abs(u.x - u.px) + Math.abs(u.y - u.py) > 4)) { u.px = u.x; u.py = u.y; } }
  merge(g.relics as Map<number, object>, d.r);
  merge(g.mines as Map<number, object>, d.m);
  for (const [id, ed] of Object.entries(d.b ?? {})) {
    const cur = g.buildings.get(+id);
    if (cur) { patch(cur, ed); continue; }
    const b = strip(ed) as unknown as Building;
    g.buildings.set(b.id, b);
    g.occupy(b, true);
  }
  for (const [id, ed] of Object.entries(d.n ?? {})) {
    const cur = g.nodes.get(+id);
    if (cur) { patch(cur, ed); continue; }
    const n = strip(ed) as unknown as ResNode;
    g.nodes.set(n.id, n);
    const i = n.y * g.grid.size + n.x;
    g.grid.occ[i] = n.id;
    if (n.t === 'fish') g.grid.wblock[i] = 1; else g.grid.block[i] = 1;
  }
  for (const p of d.p ?? []) {
    const cur = g.players[p.id];
    if (cur) Object.assign(cur, p); else g.players[p.id] = p;
  }
  if (d.proj) g.projectiles = d.proj;
  if (d.rubble) g.rubble.push(...d.rubble);
  if (d.ev) g.events.push(...d.ev);
}

function merge(map: Map<number, object>, ch?: Record<number, EntityDelta>) {
  for (const [id, ed] of Object.entries(ch ?? {})) {
    const cur = map.get(+id);
    if (cur) patch(cur, ed);
    else map.set(+id, strip(ed));
  }
}

function patch(o: object, ed: EntityDelta) {
  const t = o as Fields;
  for (const [k, v] of Object.entries(ed)) if (k !== '_d') t[k] = v;
  for (const k of ed._d ?? []) delete t[k];
}

function strip(ed: EntityDelta): Fields {
  const o: Fields = { ...ed };
  delete o._d;
  if (o.k === 'u' && !('path' in o)) o.path = null;
  return o;
}

// ------------------------------------------------------------------ helpers

function toB64(a: Uint8Array): string {
  let s = '';
  for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode(...a.subarray(i, i + 0x8000));
  return btoa(s);
}

function fromB64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Order-independent fingerprint of the state clients mirror (used by tests). */
export function stateHash(g: Game): string {
  const parts: string[] = [];
  const ent = (e: object, skip: Set<string>) => JSON.stringify(Object.fromEntries(Object.entries(e).filter(([k, v]) => !skip.has(k) && v !== undefined)
    .map(([k, v]) => [k, typeof v === 'number' ? wire(k, v) : v]).sort(([a], [b]) => (a < b ? -1 : 1))));
  for (const [coll] of COLLS) {
    const m = g[coll] as Map<number, object>;
    for (const id of [...m.keys()].sort((a, b) => a - b)) parts.push(coll[0] + ent(m.get(id)!, coll === 'units' ? UNIT_SKIP : SKIP));
  }
  for (const p of g.players) parts.push(JSON.stringify(p));
  parts.push(String(g.time), JSON.stringify(g.market));
  let h = 2166136261;
  const s = parts.join('|');
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(16) + ':' + s.length;
}

export type { BuildingKey };
