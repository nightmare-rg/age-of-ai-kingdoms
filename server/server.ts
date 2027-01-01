// Multiplayer host: serves the built game (dist/) and runs the authoritative simulation.
// Start: node --import tsx server/server.ts   (PORT, DIST env vars; default 5300, ./dist)
// PORT is for the own network. INTERNET_PORT (off by default) opens a second port that asks for an invite code: docs/internet-multiplayer.md

import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { mkdir, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises';
import { writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { networkInterfaces } from 'node:os';
import { WebSocketServer, type WebSocket } from 'ws';
import { AttemptLimiter, clientIp, makeCode, normalizeCode, RateLimit, sameSecret } from './gate';
import { soloSaves } from './solo';
import { Game, TICK, type SaveData } from '../src/sim/game';
import type { Settings } from '../src/sim/types';
import { BUILDINGS, CIV_LIST, POP_CAPS, RES, TECH_BY_ID, UNITS } from '../src/data/defs';
import {
  DeltaEncoder, NET_COMMANDS, NET_VERSION, snapshot,
  type ClientMsg, type LobbyRules, type LobbySlot, type LobbyState, type NetCommand, type SaveInfo, type ServerMsg,
} from '../src/net/protocol';

const AI_NAMES = ['Charlemagne', 'Joan of Arc', 'Saladin', 'Genghis Khan', 'Barbarossa', 'Richard', 'Tamerlane', 'Ragnar', 'Justinian', 'Oda Nobunaga', 'Cyrus', 'Wu Zetian'];
const MAX_SLOTS = 6;
const MAP_TYPES: Settings['mapType'][] = ['arabia', 'black_forest', 'lakes', 'coastal', 'highland', 'oasis', 'islands'];

/** `gate`: connected through the internet port. `guest`: got in with an invite code (not with the host key).
 *  `fixed`: got in with the host key or the fixed guest code, so the same player comes back with it. */
interface Client { ws: WebSocket; token: string; name: string; slot: number | null; lastPong: number; gate?: { ip: string; rate: RateLimit }; guest: boolean; fixed?: boolean; chatTimes: number[] }

// Argument shapes of every network command (after the player id, which the server adds).
type Arg = 'ids' | 'id' | 'id?' | 'xy' | 'bool' | 'bool?' | 'stance' | 'bkey' | 'ukey' | 'tech' | 'count' | 'qidx' | 'moveOpts' | 'buysell' | 'res3' | 'res?' | 'trips';
const ARGS: Record<NetCommand, Arg[]> = {
  cmdMove: ['ids', 'xy', 'xy', 'moveOpts'], cmdTarget: ['ids', 'id', 'bool?'], cmdAttack: ['ids', 'id'], cmdAttackGround: ['ids', 'xy', 'xy'], cmdMine: ['ids', 'xy', 'xy'],
  cmdAutoVillagers: ['id', 'bool'], cmdFactory: ['id', 'bool'], cmdRail: ['id', 'id'], cmdStop: ['ids'], cmdStance: ['ids', 'stance'], cmdDelete: ['ids'], cmdGarrison: ['ids', 'id'],
  cmdUngarrison: ['id'], cmdUnload: ['ids', 'xy', 'xy'], cmdTownBell: ['bool'], cmdBuild: ['ids', 'bkey', 'xy', 'xy', 'bool?'],
  cmdBuildWall: ['ids', 'bkey', 'xy', 'xy', 'xy', 'xy'], cmdTrain: ['id', 'ukey', 'count'], cmdResearch: ['id', 'tech'],
  cmdCancel: ['id', 'qidx'], cmdRally: ['id', 'xy', 'xy', 'id?'], cmdMarket: ['buysell', 'res3'], cmdScout: ['ids'], cmdRepairCrew: ['ids'], cmdReseed: ['ids', 'bool'],
  cmdTrade: ['ids', 'id', 'res?', 'res?', 'trips'], cmdTradeHome: ['ids'], cmdAllowFetch: ['bool'],
};
/** Player names end up in HTML on the other devices and in the log: no markup or control characters. */
const cleanName = (v: unknown) => (typeof v === 'string' ? v.replace(/[<>&"'\p{C}]/gu, '').trim().slice(0, 16) : '');
const isId = (v: unknown) => Number.isInteger(v) && (v as number) > 0 && (v as number) < 2 ** 31;
/** Returns cleaned arguments, or null when the message does not fit the command. */
export function checkArgs(c: NetCommand, a: unknown[], mapSize: number): unknown[] | null {
  const spec = ARGS[c];
  if (!spec || a.length > spec.length) return null;
  const out: unknown[] = [];
  for (let i = 0; i < spec.length; i++) {
    const v = a[i], k = spec[i];
    if (v == null && (k === 'id?' || k === 'bool?' || k === 'res?' || k === 'moveOpts')) { out.push(undefined); continue; }
    switch (k) {
      case 'ids': if (!Array.isArray(v) || v.length > 2000 || !v.every(isId)) return null; break;
      case 'id': case 'id?': if (!isId(v)) return null; break;
      // a click on the water just outside the map edge: clamp to the map instead of dropping the order
      case 'xy': if (typeof v !== 'number' || !Number.isFinite(v) || v < -64 || v > mapSize + 64) return null; out.push(Math.max(0.01, Math.min(mapSize - 0.01, v))); continue;
      case 'bool': case 'bool?': if (typeof v !== 'boolean') return null; break;
      case 'stance': if (![0, 1, 2, 3].includes(v as number)) return null; break;
      case 'bkey': if (typeof v !== 'string' || !Object.hasOwn(BUILDINGS, v)) return null; break;
      case 'ukey': if (typeof v !== 'string' || !Object.hasOwn(UNITS, v)) return null; break;
      case 'tech': if (typeof v !== 'string' || !Object.hasOwn(TECH_BY_ID, v)) return null; break;
      case 'count': if (!Number.isInteger(v) || (v as number) < 1 || (v as number) > 10) return null; break;
      case 'qidx': if (!Number.isInteger(v) || (v as number) < 0 || (v as number) > 50) return null; break;
      case 'buysell': if (v !== 'buy' && v !== 'sell') return null; break;
      case 'res3': if (v !== 'food' && v !== 'wood' && v !== 'stone') return null; break;
      case 'res?': if (!(RES as unknown[]).includes(v)) return null; break;
      case 'trips': if (!Number.isInteger(v) || (v as number) < 0 || (v as number) > 99) return null; break;
      case 'moveOpts': {
        if (typeof v !== 'object' || v === null) return null;
        const o = v as Record<string, unknown>;
        out.push({ am: o.am === true, queue: o.queue === true, patrol: o.patrol === true });
        continue;
      }
    }
    out.push(v);
  }
  return out;
}
interface SlotState extends LobbySlot { token?: string; offlineSince?: number }

export interface HostOptions { port: number; /** address the LAN port listens on (default: all) */ bind?: string; dist?: string; log?: (s: string) => void; heartbeatMs?: number; seatGraceMs?: number; saveDir?: string; autosaveMs?: number; internet?: InternetOptions }
/** The internet port. `key`: lets the owner in without an invite. `guestCode`: an invite code that never changes. `trustProxy`: take addresses from X-Forwarded-For. */
export interface InternetOptions { port: number; publicUrl?: string; key?: string; guestCode?: string; trustProxy?: boolean; inviteMs?: number; helloMs?: number }
const MAX_INTERNET_CLIENTS = 60, MAX_PER_IP = 12;
/** What a message costs a connection from the internet (default 1, see RateLimit): expensive or noisy ones more. */
const COST: Partial<Record<ClientMsg['t'], number>> = { hello: 40, chat: 10, invite: 10, save: 40, load: 40 };

/** A multiplayer save file: the game plus the lobby seats, so players get their own nations back. */
interface SaveFile { v: 1; name: string; t: number; rules: LobbyRules; slots: SlotState[]; slotPlayer: number[]; data: SaveData }

export async function startHost(opts: HostOptions) {
  const log = opts.log ?? ((s: string) => console.log(s));
  const dist = opts.dist ? resolve(opts.dist) : null;
  const clients = new Set<Client>();
  let rules: LobbyRules = { mapType: 'arabia', mapSize: 120, startRes: 'standard', startAge: 1, popCap: 150, victory: 'standard', reveal: 'normal', speed: 1.7 };
  let slots: SlotState[] = [];
  let game: Game | null = null;
  let enc: DeltaEncoder | null = null;
  /** slot index -> player id in the running game */
  let slotPlayer: number[] = [];
  let userPaused = false;
  /** slot of the player who paused (they or the lobby owner may resume) */
  let pausedBy = -1;
  let errorPause = '';
  let timer: ReturnType<typeof setInterval> | null = null;
  const saveDir = opts.saveDir ? resolve(opts.saveDir) : null;
  const solo = saveDir ? soloSaves(join(saveDir, 'solo')) : null;
  let saves: SaveInfo[] = [];
  const net = opts.internet;
  if (net?.key && net.key.length < 16) throw new Error('HOST_KEY is too short: use at least 16 random characters.');
  if (net?.guestCode && net.guestCode.length < 16) throw new Error('GUEST_CODE is too short: use at least 16 random characters.');
  if (net?.guestCode && net.guestCode === net.key) throw new Error('GUEST_CODE and HOST_KEY must be different.');
  let invite: { code: string; expires: number } | null = null;
  const attempts = new AttemptLimiter();

  // ---------------------------------------------------------------- lobby helpers

  /** The lobby owner: the first human seat (whoever opened the lobby; the next one if they leave). Only they set up the game. Never an invited guest. */
  const hostSlot = () => slots.findIndex((s) => s.kind === 'human' && !s.net);
  const isHost = (c: Client) => c.slot !== null && c.slot === hostSlot();

  const lobby = (c: Client): LobbyState => {
    const st: LobbyState = {
      phase: game ? 'game' : 'lobby',
      rules,
      slots: slots.map(({ token, ...s }) => ({ ...s, connected: s.kind === 'human' ? [...clients].some((c) => c.token === token) : undefined })),
    };
    if (game) { st.paused = isPaused(); st.pauseReason = pauseReason(); st.over = game.over; if (userPaused && pausedBy >= 0) st.pausedBy = pausedBy; }
    if (saves.length && !c.guest) st.saves = saves;
    const h = hostSlot();
    if (h >= 0) st.host = h;
    if (net && isHost(c)) st.internet = { url: net.publicUrl, ...invite };
    return st;
  };
  const send = (c: Client, m: ServerMsg) => { if (c.ws.readyState === c.ws.OPEN) c.ws.send(JSON.stringify(m)); };
  const broadcastLobby = () => { for (const c of clients) if (c.token) send(c, { t: 'lobby', lobby: lobby(c), you: c.slot }); };
  const freeColor = () => { const used = new Set(slots.map((s) => s.color)); let c = 1; while (used.has(c) && c < 8) c++; return c; };
  const online = (s: SlotState) => [...clients].some((c) => c.token === s.token);
  const isOut = (s: SlotState) => { const p = game?.players[slotPlayer[slots.indexOf(s)]]; return !!p?.defeated || !!p?.resigned; };
  const missingHumans = () => (game ? slots.filter((s) => s.kind === 'human' && !isOut(s) && ![...clients].some((c) => c.token === s.token)) : []);
  const pauseReason = () => { const m = missingHumans(); return m.length ? `Waiting for ${m.map((s) => s.name).join(', ')}` : errorPause || (userPaused ? `Paused by ${slots[pausedBy]?.name ?? 'a player'}` : ''); };
  const isPaused = () => !!pauseReason();

  /** Slot indexes shift when lobby slots are removed: map every client to its slot again. */
  const reindex = () => {
    for (const c of clients) {
      const i = slots.findIndex((s) => s.kind === 'human' && s.token === c.token);
      c.slot = i >= 0 ? i : null;
    }
  };

  /** Sends everything that changed since the last update to all players (but `skip`). */
  const sendDelta = (full: boolean, skip?: Client) => {
    if (!game || !enc) return;
    const ev = game.events;
    game.events = [];
    const d = JSON.stringify({ t: 'd', d: enc.encode(game, ev, full) } satisfies ServerMsg);
    for (const c of clients) if (c !== skip && c.slot !== null && c.ws.readyState === c.ws.OPEN) c.ws.send(d);
  };

  const sendInit = (c: Client) => {
    if (!game || c.slot === null) return;
    const snap = snapshot(game);
    send(c, { t: 'init', you: slotPlayer[c.slot], ...snap });
  };

  // ---------------------------------------------------------------- internet port

  const newInvite = () => { invite = { code: makeCode(), expires: Date.now() + (net?.inviteMs ?? 2 * 3600_000) }; };
  /** Decides whether a connection on the internet port gets in: its seat, the invite code or the host key. Returns why not. */
  const refuse = (c: Client, token: string, code: unknown): string | null => {
    if (!/^[0-9a-f]{24}$/.test(token)) return 'This browser sent no valid device id: reload the page.';
    const seat = slots.find((s) => s.kind === 'human' && s.token === token);
    if (seat) { c.guest = !!seat.net; return null; }
    if (typeof code !== 'string' || !code.trim()) return 'Enter the invite code you got from the host.';
    const ip = c.gate!.ip;
    if (attempts.blocked(ip)) return 'Too many wrong codes. Try again in 10 minutes.';
    if (net?.key && sameSecret(code.trim(), net.key)) { c.guest = false; c.fixed = true; return null; }
    if (net?.guestCode && sameSecret(code.trim(), net.guestCode)) { c.guest = true; c.fixed = true; return null; }
    if (invite && invite.expires > Date.now() && sameSecret(normalizeCode(code), normalizeCode(invite.code))) { c.guest = true; return null; }
    attempts.fail(ip);
    log(`wrong invite code from ${ip}`);
    return 'This invite code is wrong or no longer valid.';
  };
  const deny = (c: Client, text: string) => { send(c, { t: 'denied', text }); c.token = ''; c.slot = null; c.ws.close(); };

  // ---------------------------------------------------------------- game

  const startGame = (): string | null => {
    if (game) return 'A game is already running.';
    if (slots.length < 2) return 'At least two players are needed.';
    const off = slots.filter((s) => s.kind === 'human' && !online(s));
    if (off.length) return `${off.map((s) => s.name).join(', ')} ${off.length > 1 ? 'are' : 'is'} offline: wait for them or remove the seat.`;
    const teams = new Set(slots.map((s, i) => (s.team ? 't' + s.team : 'p' + i)));
    if (teams.size < 2) return 'Everyone is on the same team: there would be no enemy.';
    const minSize = rules.mapType === 'islands' && slots.length > 6 ? 168 : slots.length > 4 ? 144 : slots.length > 2 ? 120 : 96;
    const settings: Settings = {
      ...rules,
      multiplayer: true,
      mapSize: Math.max(rules.mapSize, minSize),
      seed: Math.floor(Math.random() * 1e9),
      players: slots.map((s) => ({ civ: s.civ, human: s.kind === 'human', team: s.team, diff: s.diff, color: s.color, name: s.name })),
    };
    game = new Game(settings);
    wasOver = false;
    game.viewers = game.players.filter((p) => p.human).map((p) => p.id);
    game.updateVisibility(true);
    game.events = [];
    slotPlayer = slots.map((_, i) => i + 1);
    enc = new DeltaEncoder(game);
    userPaused = false; errorPause = '';
    log(`game started: ${settings.mapType} ${settings.mapSize}, ${slots.map((s) => `${s.name}(${s.kind}, team ${s.team})`).join(', ')}`);
    for (const c of clients) sendInit(c);
    broadcastLobby();
    restartTimer();
    return null;
  };

  const stopGame = () => {
    game = null; enc = null; slotPlayer = []; userPaused = false; errorPause = '';
    if (timer) clearInterval(timer);
    timer = null;
    // forget humans that are gone, keep the rest of the table for a rematch
    slots = slots.filter((s) => s.kind === 'ai' || [...clients].some((c) => c.token === s.token));
    reindex();
    broadcastLobby();
  };

  const restartTimer = () => {
    if (timer) clearInterval(timer);
    timer = setInterval(step, Math.max(10, (TICK * 1000) / rules.speed));
  };

  let wasPaused = false;
  let wasOver = false;
  const step = () => {
    if (!game || !enc) return;
    const paused = isPaused();
    const justPaused = paused && !wasPaused;
    if (paused !== wasPaused) { wasPaused = paused; broadcastLobby(); }
    // paused or over: no tick, but events (game saved) still go out
    if ((paused || game.over) && !game.events.length && !justPaused) return;
    try {
      if (!paused && !game.over) game.tick();
      // at most ~10 updates a second: at higher game speeds one update covers several ticks
      const every = Math.max(1, Math.round(rules.speed));
      if (!paused && !game.over && !justPaused && game.tickCount % every !== 0) return;
      sendDelta(paused || game.over);
    } catch (e) {
      // a bug in the simulation must not take the host (and the match) down: pause and let the players decide
      log(`simulation error: ${(e as Error).stack ?? e}`);
      errorPause = 'Paused after a server error (resume to try again)';
      broadcastLobby();
      return;
    }
    if (game.over && !wasOver) { wasOver = true; log(`game over, winner ${game.winner}`); broadcastLobby(); }
  };

  const runCommand = (c: Client, m: Extract<ClientMsg, { t: 'cmd' }>) => {
    if (!game || c.slot === null || game.over || isPaused()) return;
    if (!(NET_COMMANDS as readonly string[]).includes(m.c) || !Array.isArray(m.a)) return;
    const o = slotPlayer[c.slot];
    if (!o || game.players[o]?.defeated) return;
    const args = checkArgs(m.c, m.a, game.grid.size);
    if (!args) { log(`rejected ${m.c} from ${c.name}: bad arguments`); return; }
    try {
      const fn = (game as unknown as Record<NetCommand, (...a: unknown[]) => unknown>)[m.c];
      const res = fn.call(game, o, ...args);
      // a right-click on something the units can't act on becomes a plain move (as in single player)
      const fb = m.fb;
      if (m.c === 'cmdTarget' && !res && Array.isArray(fb) && checkArgs('cmdMove', [args[0], fb[0], fb[1]], game.grid.size)) {
        game.cmdMove(o, args[0] as number[], fb[0], fb[1], { queue: fb[2] === true });
      }
    } catch (e) {
      log(`command ${m.c} from ${c.name} failed: ${(e as Error).message}`);
    }
  };

  // ---------------------------------------------------------------- save / load

  const saveData = (name: string): string => {
    const f: SaveFile = { v: 1, name, t: Date.now(), rules, slots, slotPlayer, data: game!.save() };
    return JSON.stringify(f);
  };
  const fileFor = (name: string) => name === 'Autosave' ? 'autosave.json' : `${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}-${name.replace(/[^\w-]+/g, '_').slice(0, 40)}.json`;
  // save list entries by file; a file is only read again when it changed (parsing big saves stalls the game)
  const infoCache = new Map<string, { mtime: number; size: number; info: SaveInfo | null }>();
  const refreshSaves = async () => {
    if (!saveDir) return;
    const list: SaveInfo[] = [];
    const files = (await readdir(saveDir).catch(() => [] as string[])).filter((f) => /^[\w-]+\.json$/.test(f));
    for (const k of infoCache.keys()) if (!files.includes(k)) infoCache.delete(k);
    for (const file of files) {
      const st = await stat(join(saveDir, file)).catch(() => null);
      if (!st) continue;
      let e = infoCache.get(file);
      if (!e || e.mtime !== st.mtimeMs || e.size !== st.size) {
        let info: SaveInfo | null = null;
        try {
          const f = JSON.parse(await readFile(join(saveDir, file), 'utf8')) as SaveFile;
          info = { file, name: f.name, t: f.t, time: f.data.time, players: f.slots.map((x) => x.name).join(', ') };
        } catch { /* not a save */ }
        e = { mtime: st.mtimeMs, size: st.size, info };
        infoCache.set(file, e);
      }
      if (e.info) list.push(e.info);
    }
    saves = list.sort((a, b) => b.t - a.t).slice(0, 20);
  };
  /** Write the running game to disk (atomically: temp file, then rename). */
  const saveGame = async (name: string) => {
    if (!saveDir || !game) return false;
    const file = fileFor(name);
    const t = Date.now(), time = game.time, players = slots.map((x) => x.name).join(', ');
    await mkdir(saveDir, { recursive: true });
    await writeFile(join(saveDir, file + '.tmp'), saveData(name));
    await rename(join(saveDir, file + '.tmp'), join(saveDir, file));
    // we know what we just wrote: list it without reading the file back
    const st = await stat(join(saveDir, file));
    infoCache.set(file, { mtime: st.mtimeMs, size: st.size, info: { file, name, t, time, players } });
    await refreshSaves();
    return true;
  };
  const saveGameSync = (name: string) => {
    if (!saveDir || !game || game.over) return;
    const file = fileFor(name);
    mkdirSync(saveDir, { recursive: true });
    writeFileSync(join(saveDir, file + '.tmp'), saveData(name));
    renameSync(join(saveDir, file + '.tmp'), join(saveDir, file));
  };
  const loadGame = async (file: string): Promise<string | null> => {
    if (game) return 'A game is already running.';
    if (!saveDir || !saves.some((x) => x.file === file)) return 'That save no longer exists.';
    let f: SaveFile;
    try { f = JSON.parse(await readFile(join(saveDir, file), 'utf8')) as SaveFile; } catch { return 'That save could not be read.'; }
    try {
      game = new Game({ ...f.data.settings, multiplayer: true }, f.data);
    } catch (e) {
      log(`load failed: ${(e as Error).message}`);
      game = null;
      return 'That save could not be loaded.';
    }
    rules = { ...f.rules };
    slots = f.slots.map((x) => ({ ...x }));
    slotPlayer = f.slotPlayer;
    // players get their seats back by device, otherwise by name; the rest can take a free seat or are waited for
    const taken = new Set(slots.filter((x) => x.kind === 'human' && [...clients].some((c) => c.token === x.token)).map((x) => x.token));
    for (const x of slots) {
      if (x.kind !== 'human' || taken.has(x.token)) continue;
      const c = [...clients].find((k) => k.token && !taken.has(k.token) && (!k.guest || x.net) && k.name.toLowerCase() === x.name.toLowerCase());
      if (c) { x.token = c.token; x.net = c.guest || undefined; taken.add(c.token); }
    }
    for (const x of slots) if (x.kind === 'human' && !taken.has(x.token)) x.offlineSince = Date.now();
    reindex();
    wasOver = false;
    game.viewers = game.players.filter((pl) => pl.human).map((pl) => pl.id);
    game.updateVisibility(true);
    game.events = [];
    enc = new DeltaEncoder(game);
    userPaused = true; pausedBy = hostSlot(); errorPause = ''; // starts paused: everyone looks around, then the owner resumes
    log(`game loaded: ${f.name} (${slots.map((x) => x.name).join(', ')})`);
    for (const c of clients) sendInit(c);
    broadcastLobby();
    restartTimer();
    return null;
  };

  // ---------------------------------------------------------------- messages

  const onMessage = (c: Client, m: ClientMsg) => {
    switch (m.t) {
      case 'hello': {
        if (m.v !== NET_VERSION) { send(c, { t: 'err', text: 'Version mismatch: reload the page.' }); c.ws.close(); return; }
        const tok = String(m.token).slice(0, 64);
        const no = c.gate ? refuse(c, tok, m.code) : null;
        if (no) { deny(c, no); return; }
        c.token = tok;
        c.name = cleanName(m.name) || 'Player';
        // the same device again (reload, lock screen) or a second tab: the newest connection gets the seat
        for (const o of clients) if (o !== c && o.token === c.token) { send(o, { t: 'kicked' }); o.token = ''; o.slot = null; o.ws.close(); }
        let idx = slots.findIndex((s) => s.kind === 'human' && s.token === c.token);
        if (idx < 0 && c.fixed) {
          // a browser that forgot its token: the same player is back, so they get their empty seat and not a second one
          idx = slots.findIndex((s) => s.kind === 'human' && s.name === c.name && !!s.net === c.guest && !online(s) && (!game || missingHumans().includes(s)));
          if (idx >= 0) slots[idx].token = c.token;
        }
        if (idx < 0 && m.claim !== undefined && game) {
          // a device that lost its token takes over a disconnected human slot
          const s = Number.isInteger(m.claim) ? slots[m.claim] : undefined;
          // (guests only take over seats of other guests, never the owner's)
          if (s && s.kind === 'human' && (!c.guest || s.net) && missingHumans().includes(s)) { s.token = c.token; s.net = c.guest || undefined; idx = m.claim; }
        }
        if (idx < 0 && !game) {
          if (slots.length >= MAX_SLOTS && c.guest) { deny(c, 'The lobby is full.'); return; }
          if (slots.length >= MAX_SLOTS) {
            // make room: an offline human seat first, then an AI
            let k = slots.findIndex((s) => s.kind === 'human' && !online(s));
            if (k < 0) k = slots.findIndex((s) => s.kind === 'ai');
            if (k >= 0) { slots.splice(k, 1); reindex(); }
          }
          if (slots.length < MAX_SLOTS) {
            slots.push({ kind: 'human', name: c.name, civ: 'random', team: 0, diff: 1, color: freeColor(), token: c.token, net: c.guest || undefined });
            idx = slots.length - 1;
          }
        }
        c.slot = idx >= 0 ? idx : null;
        log(`${c.name} joined${c.slot !== null ? ` as slot ${c.slot + 1}` : ' (watching the lobby)'}`);
        send(c, { t: 'welcome', you: c.slot, lobby: lobby(c) });
        if (game && c.slot !== null) {
          // the updates only carry changes since the last one: bring everybody to the state of the snapshot first,
          // or a value that changes back before the next update would stay wrong for the player who joins
          sendDelta(true, c);
          sendInit(c);
        }
        broadcastLobby();
        return;
      }
      case 'slot': {
        if (game) return;
        const s = Number.isInteger(m.slot) ? slots[m.slot] : undefined;
        if (!s || typeof m.patch !== 'object' || m.patch === null) return;
        if (s.kind === 'human' && s.token !== c.token) return; // only your own human slot
        if (s.kind === 'ai' && !isHost(c)) return; // AI seats belong to the lobby owner
        const p = m.patch;
        if (cleanName(p.name)) s.name = cleanName(p.name);
        if (p.civ === 'random' || CIV_LIST.some((x) => x.id === p.civ)) s.civ = p.civ!;
        if (Number.isInteger(p.team) && p.team! >= 0 && p.team! <= 4) s.team = p.team!;
        if (Number.isInteger(p.color) && p.color! >= 1 && p.color! <= 8 && !slots.some((o) => o !== s && o.color === p.color)) s.color = p.color!;
        if (s.kind === 'ai' && Number.isInteger(p.diff) && p.diff! >= 0 && p.diff! <= 4) s.diff = p.diff!;
        broadcastLobby();
        return;
      }
      case 'addAi': {
        if (game || slots.length >= MAX_SLOTS || !isHost(c)) return;
        const names = AI_NAMES.filter((n) => !slots.some((s) => s.name === n));
        slots.push({ kind: 'ai', name: names[Math.floor(Math.random() * names.length)] ?? 'AI', civ: 'random', team: 0, diff: 1, color: freeColor() });
        broadcastLobby();
        return;
      }
      case 'removeSlot': {
        const s = Number.isInteger(m.slot) ? slots[m.slot] : undefined;
        // AI seats, and seats of players who went offline in the lobby
        if (game || !s || !isHost(c) || (s.kind === 'human' && online(s))) return;
        slots.splice(m.slot, 1);
        reindex();
        broadcastLobby();
        return;
      }
      case 'invite': {
        if (!net || !isHost(c)) return;
        if (m.on) newInvite(); else invite = null;
        log(`${c.name} ${m.on ? 'created an invite code' : 'turned the invite code off'}`);
        broadcastLobby();
        return;
      }
      case 'kick': {
        const s = Number.isInteger(m.slot) ? slots[m.slot] : undefined;
        if (!s?.net || !isHost(c)) return;
        log(`${c.name} removed ${s.name}`);
        const gone = [...clients].filter((o) => o.token && o.token === s.token);
        if (game) {
          // the game goes on without them: their nation resigns and nobody waits for them
          const p = game.players[slotPlayer[m.slot]];
          if (p) p.resigned = true;
          s.token = undefined;
          if (pausedBy === m.slot) pausedBy = c.slot!;
        } else slots.splice(m.slot, 1);
        for (const o of gone) deny(o, 'The lobby owner removed you from the game.');
        if (invite) newInvite(); // they know the old code
        reindex();
        broadcastLobby();
        return;
      }
      case 'rules': {
        if (game || !isHost(c) || typeof m.patch !== 'object' || m.patch === null) return;
        const p = m.patch;
        if (p.mapType && MAP_TYPES.includes(p.mapType)) rules.mapType = p.mapType;
        if (p.mapSize && [96, 120, 144, 168, 216, 256, 320, 400, 512].includes(p.mapSize)) rules.mapSize = p.mapSize;
        if (p.startRes && ['standard', 'medium', 'high'].includes(p.startRes)) rules.startRes = p.startRes;
        if (p.startAge && [1, 2, 3, 4, 5, 6].includes(p.startAge)) rules.startAge = p.startAge;
        if (p.popCap && POP_CAPS.includes(p.popCap)) rules.popCap = p.popCap;
        if (p.victory && ['standard', 'conquest'].includes(p.victory)) rules.victory = p.victory;
        if (p.reveal && ['normal', 'explored', 'all'].includes(p.reveal)) rules.reveal = p.reveal;
        if (p.speed && [1, 1.5, 1.7, 2, 3].includes(p.speed)) rules.speed = p.speed;
        if (typeof p.teamIslands === 'boolean') rules.teamIslands = p.teamIslands;
        rules = { ...rules };
        broadcastLobby();
        return;
      }
      case 'start': {
        if (!isHost(c)) { send(c, { t: 'err', text: 'Only the lobby owner can start the game.' }); return; }
        const err = startGame();
        if (err) send(c, { t: 'err', text: err });
        return;
      }
      case 'abort':
        if (c.guest && game && !game.over) { send(c, { t: 'err', text: 'Only the lobby owner can end the game for everyone.' }); return; }
        if (game && c.slot !== null) { log(`${c.name} ended the game`); stopGame(); }
        return;
      case 'cmd': runCommand(c, m); return;
      case 'pause': {
        if (!game || c.slot === null) return;
        if (m.on) {
          if (!userPaused) { userPaused = true; pausedBy = c.slot; log(`${c.name} paused`); }
        } else {
          // only whoever paused, or the lobby owner, may resume
          if (userPaused && pausedBy !== c.slot && !isHost(c)) {
            const who = [...new Set([slots[pausedBy]?.name ?? 'the player who paused', slots[hostSlot()]?.name ?? 'the lobby owner'])].join(' or ');
            send(c, { t: 'err', text: `Only ${who} can resume.` });
            return;
          }
          userPaused = false; errorPause = '';
        }
        broadcastLobby();
        return;
      }
      case 'resign': {
        if (!game || c.slot === null) return;
        const p = game.players[slotPlayer[c.slot]];
        if (p) p.resigned = true;
        return;
      }
      case 'save': {
        if (!game || c.slot === null) return;
        if (c.guest) { send(c, { t: 'err', text: 'Only the lobby owner can save the game.' }); return; }
        const name = cleanName(m.name) || 'Game';
        saveGame(name).then((ok) => {
          if (!game) return;
          game.events.push({ k: 'msg', text: ok ? `${c.name} saved the game as "${name}".` : 'Saving failed on the host.' });
          if (ok) log(`${c.name} saved the game as ${name}`);
          broadcastLobby();
        }).catch((e) => { log(`save failed: ${(e as Error).message}`); send(c, { t: 'err', text: 'Saving failed on the host.' }); });
        return;
      }
      case 'load': {
        if (game || !isHost(c) || typeof m.file !== 'string') return;
        loadGame(m.file).then((err) => { if (err) send(c, { t: 'err', text: err }); }).catch((e) => log(`load failed: ${(e as Error).message}`));
        return;
      }
      case 'leave': {
        // explicit leave from the lobby frees the seat (a dropped connection keeps it)
        if (!game) { slots = slots.filter((s) => !(s.kind === 'human' && s.token === c.token)); reindex(); }
        c.token = ''; c.slot = null;
        if (c.gate) c.ws.close();
        broadcastLobby();
        return;
      }
      case 'chat': {
        if (c.slot === null || typeof m.text !== 'string') return;
        // no control or text-direction characters; clients show the text as plain text, never as HTML
        const text = m.text.replace(/[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]+/g, ' ').trim().slice(0, 120);
        if (!text) return;
        const at = Date.now();
        c.chatTimes = c.chatTimes.filter((t) => at - t < 3000);
        if (c.chatTimes.length >= 5) { send(c, { t: 'err', text: 'You are writing too fast.' }); return; }
        c.chatTimes.push(at);
        const { name, color } = slots[c.slot];
        for (const o of clients) if (o.slot !== null) send(o, { t: 'chat', name, color, text, at });
        return;
      }
    }
  };

  // ---------------------------------------------------------------- http + ws

  const MIME: Record<string, string> = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json',
    '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.mp3': 'audio/mpeg',
    '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.hdr': 'application/octet-stream', '.ktx2': 'application/octet-stream',
  };
  const fileCache = new Map<string, Buffer>(); // dist/ does not change while the host runs
  const etags = new Map<string, string>();
  const serveFile = async (req: IncomingMessage, res: ServerResponse, internet: boolean) => {
    res.setHeader('x-content-type-options', 'nosniff');
    if (internet) { res.setHeader('x-frame-options', 'DENY'); res.setHeader('referrer-policy', 'no-referrer'); }
    const url = new URL(req.url ?? '/', 'http://x');
    if (url.pathname === '/healthz') { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('ok'); return; }
    if (url.pathname === '/mp/info') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      // the internet port says nothing about the lobby to people without a code
      res.end(JSON.stringify(internet ? { v: NET_VERSION, internet } : { v: NET_VERSION, phase: game ? 'game' : 'lobby', players: slots.length }));
      return;
    }
    if (solo && !internet && /^\/mp\/solo(\/|$)/.test(url.pathname)) { await solo(req, res, url.pathname.slice('/mp/solo'.length)); return; }
    if (!dist) { res.writeHead(404); res.end(); return; }
    let rel: string;
    try { rel = decodeURIComponent(url.pathname); } catch { res.writeHead(400); res.end(); return; }
    if (rel.endsWith('/')) rel += 'index.html';
    const file = normalize(join(dist, rel));
    if (!file.startsWith(dist + sep)) { res.writeHead(403); res.end(); return; }
    try {
      const st = await stat(file);
      if (!st.isFile()) throw new Error('not a file');
      const body = fileCache.get(file) ?? await readFile(file);
      if (!fileCache.has(file) && body.length < 8e6) fileCache.set(file, body);
      const type = MIME[extname(file).toLowerCase()] ?? 'application/octet-stream';
      const cache = rel.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache';
      // without a tag the browser would fetch 25 MB of graphics again for every game
      const etag = etags.get(file) ?? `"${createHash('sha1').update(body).digest('hex')}"`;
      etags.set(file, etag);
      if (req.headers['if-none-match']?.includes(etag)) { res.writeHead(304, { etag, 'cache-control': cache }); res.end(); return; }
      // byte ranges: Safari streams audio this way
      const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
      if (range && (range[1] || range[2])) {
        let a = range[1] ? +range[1] : body.length - +range[2];
        let b = range[1] && range[2] ? +range[2] : body.length - 1;
        a = Math.max(0, a); b = Math.min(body.length - 1, b);
        if (a > b) { res.writeHead(416, { 'content-range': `bytes */${body.length}` }); res.end(); return; }
        res.writeHead(206, { 'content-type': type, 'cache-control': cache, etag, 'accept-ranges': 'bytes', 'content-range': `bytes ${a}-${b}/${body.length}`, 'content-length': b - a + 1 });
        res.end(req.method === 'HEAD' ? undefined : body.subarray(a, b + 1));
        return;
      }
      res.writeHead(200, { 'content-type': type, 'cache-control': cache, etag, 'accept-ranges': 'bytes', 'content-length': body.length });
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch {
      res.writeHead(404); res.end('not found');
    }
  };

  const serve = (internet: boolean) => createServer((req, res) => {
    serveFile(req, res, internet).catch((e) => { log(`http error: ${(e as Error).message}`); if (!res.headersSent) res.writeHead(500); res.end(); });
  });
  const http = serve(false);
  const wsOpts = { path: '/mp', maxPayload: 64 * 1024, perMessageDeflate: { threshold: 1024 } };
  const wss = new WebSocketServer({ ...wsOpts, server: http });
  wss.on('connection', (ws) => onConnection(ws));

  const netHttp = net ? serve(true) : null;
  if (net && netHttp) {
    const origin = net.publicUrl ? new URL(net.publicUrl).origin : null;
    const netWss = new WebSocketServer({
      ...wsOpts, server: netHttp,
      verifyClient: ({ req }: { req: IncomingMessage }) => {
        if (origin && req.headers.origin && req.headers.origin !== origin) return false; // another website using a visitor's browser
        const ip = clientIp(req, !!net.trustProxy);
        const all = [...clients].filter((c) => c.gate);
        return all.length < MAX_INTERNET_CLIENTS && all.filter((c) => c.gate!.ip === ip).length < MAX_PER_IP;
      },
    });
    netWss.on('connection', (ws, req) => onConnection(ws, { ip: clientIp(req, !!net.trustProxy), rate: new RateLimit() }));
  }

  const onConnection = (ws: WebSocket, gate?: Client['gate']) => {
    const c: Client = { ws, token: '', name: 'Player', slot: null, lastPong: Date.now(), gate, guest: false, chatTimes: [] };
    clients.add(c);
    ws.on('error', () => { /* oversized or broken frame: ws closes the connection */ });
    if (gate) setTimeout(() => { if (!c.token) ws.terminate(); }, net?.helloMs ?? 10_000).unref();
    ws.on('pong', () => { c.lastPong = Date.now(); });
    ws.on('message', () => { c.lastPong = Date.now(); });
    ws.on('message', (raw) => {
      let m: ClientMsg;
      try { m = JSON.parse(String(raw)); } catch { return; }
      if (!m || typeof m !== 'object') return;
      if (c.gate && !c.gate.rate.take(Object.hasOwn(COST, m.t) ? COST[m.t] : 1)) { log(`${c.name}: too many messages, dropping`); ws.close(1008); return; }
      if (m.t !== 'hello' && !c.token) return;
      try { onMessage(c, m); } catch (e) { log(`message ${String(m.t)} from ${c.name} failed: ${(e as Error).message}`); }
    });
    ws.on('close', (code) => {
      clients.delete(c);
      if (c.token) log(`${c.name} disconnected (${code})`);
      // the seat stays (lobby and game): an iPad that locks its screen comes back to the same place
      // a connection that never said hello (old page with another version, probe) changes nothing for the others
      if (!c.token) return;
      for (const s of slots) if (s.kind === 'human' && s.token === c.token && !online(s)) s.offlineSince = Date.now();
      broadcastLobby();
    });
  };

  // heartbeat: a device that vanished without closing the socket (Wi-Fi gone, iOS suspended) is dropped
  // (a busy page can be slow to answer, so only several missed answers in a row count)
  const beat = opts.heartbeatMs ?? 5000;
  const heartbeat = setInterval(() => {
    if (invite && invite.expires <= Date.now()) { invite = null; broadcastLobby(); }
    // everybody left after the end: whoever comes next finds the lobby, not the finished game
    if (game?.over && ![...clients].some((c) => c.token)) stopGame();
    // lobby seats of devices that never came back are freed after a while
    if (!game) {
      const before = slots.length;
      slots = slots.filter((s) => s.kind !== 'human' || online(s) || Date.now() - (s.offlineSince ?? Date.now()) < (opts.seatGraceMs ?? 120_000));
      if (slots.length !== before) { reindex(); broadcastLobby(); }
    }
    for (const c of clients) {
      if (Date.now() - c.lastPong > beat * 3.5) { log(`${c.name}: no answer for ${Math.round((Date.now() - c.lastPong) / 1000)} s, dropping`); c.ws.terminate(); continue; }
      try { c.ws.ping(); } catch { /* closing */ }
    }
  }, beat);

  // autosave: an update or a crash of the host costs at most a minute of play
  const autosave = setInterval(() => {
    if (game && !game.over) saveGame('Autosave').catch((e) => log(`autosave failed: ${(e as Error).message}`));
  }, opts.autosaveMs ?? 60_000);
  void refreshSaves();

  if (net && netHttp) await new Promise<void>((r) => { netHttp.listen(net.port, r); });

  return new Promise<{ port: number; internetPort?: number; close: () => Promise<void>; game: () => Game | null; saveNow: () => void }>((res) => {
    http.listen(opts.port, opts.bind, () => {
      const addr = http.address();
      const port = typeof addr === 'object' && addr ? addr.port : opts.port;
      const na = netHttp?.address();
      res({
        port,
        internetPort: typeof na === 'object' && na ? na.port : undefined,
        game: () => game,
        saveNow: () => { try { saveGameSync('Autosave'); } catch (e) { log(`final save failed: ${(e as Error).message}`); } },
        close: () => new Promise((r) => { if (timer) clearInterval(timer); clearInterval(heartbeat); clearInterval(autosave); for (const c of clients) c.ws.terminate(); wss.close(); netHttp?.close(); http.close(() => r()); }),
      });
    });
  });
}

// run directly
if (process.argv[1] && /server\.ts$/.test(process.argv[1])) {
  const port = +(process.env.PORT ?? 5300);
  const dist = process.env.DIST ?? join(process.cwd(), 'dist');
  const saveDir = process.env.SAVE_DIR ?? join(process.cwd(), 'saves');
  const { LAN_BIND, INTERNET_PORT, PUBLIC_URL, HOST_KEY, GUEST_CODE, TRUST_PROXY } = process.env;
  const internet = INTERNET_PORT ? { port: +INTERNET_PORT, publicUrl: PUBLIC_URL || undefined, key: HOST_KEY || undefined, guestCode: GUEST_CODE || undefined, trustProxy: TRUST_PROXY === '1' } : undefined;
  if (internet && !internet.publicUrl?.startsWith('https://')) console.warn('PUBLIC_URL is not an https:// address: codes and the host key would travel unencrypted. See docs/internet-multiplayer.md');
  void startHost({ port, bind: LAN_BIND || undefined, dist, saveDir, internet }).then(({ port: p, internetPort, saveNow }) => {
    // docker stop / Ctrl+C: keep the running game
    for (const sig of ['SIGTERM', 'SIGINT'] as const) process.on(sig, () => { saveNow(); process.exit(0); });
    const ips = Object.values(networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i!.address);
    console.log(`Age of AI: Kingdoms LAN host on port ${p}`);
    for (const ip of ips) console.log(`  http://${ip}:${p}`);
    if (internetPort) console.log(`Internet port ${internetPort} (invite code needed)${internet?.publicUrl ? `: ${internet.publicUrl}` : ''}`);
  });
}
