// Browser side of LAN multiplayer: talks to server/server.ts and mirrors its Game.

import { Game } from '../sim/game';
import { canAfford, unitStats } from '../sim/stats';
import type { BuildingKey, UnitKey } from '../data/defs';
import {
  applyDelta, applyTerrain, NET_COMMANDS, NET_VERSION,
  type ClientMsg, type Delta, type LobbyState, type NetCommand, type ServerMsg,
} from './protocol';

const TOKEN_KEY = 'aoak-net-token';
const NAME_KEY = 'aoak-net-name';

export interface NetHandlers {
  lobby(l: LobbyState): void;
  init(g: Game): void;
  delta(d: Delta): void;
  chat(name: string, color: number, text: string, at: number): void;
  error(text: string): void;
  denied(text: string): void;
  closed(quiet?: boolean): void;
}

let pageName = '';

export function netName(): string {
  try { return pageName || localStorage.getItem(NAME_KEY) || defaultName(); } catch { return defaultName(); }
}

export function setNetName(n: string) {
  pageName = n; // for browsers without storage
  try { localStorage.setItem(NAME_KEY, n); } catch { /* ignore */ }
}

function defaultName() {
  return /iPad|iPhone/.test(navigator.userAgent) ? 'iPad' : /Macintosh/.test(navigator.userAgent) ? 'Mac' : 'Player';
}

/** For browsers without storage: the same token for as long as the page is open. */
const pageToken = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');

function token(): string {
  try {
    let t = localStorage.getItem(TOKEN_KEY);
    if (!t) { t = pageToken; localStorage.setItem(TOKEN_KEY, t); }
    return t;
  } catch {
    return pageToken;
  }
}

export class NetClient {
  ws: WebSocket | null = null;
  lobby: LobbyState | null = null;
  /** this device's lobby slot (null: watching only) */
  slot: number | null = null;
  game: Game | null = null;
  private closedByUs = false;
  private retry = 0;
  private claim?: number;

  /** `code`: invite code or host key, needed on the host's internet port */
  constructor(private h: NetHandlers, readonly code?: string) {}

  static url() {
    return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/mp`;
  }

  /** set by available(): did this page come from the host's internet port? */
  static internet = false;

  /** Is this page served by the multiplayer host? */
  static async available(): Promise<false | 'lan' | 'internet'> {
    try {
      const r = await fetch('/mp/info', { cache: 'no-store' });
      if (!r.ok) return false;
      const i = await r.json();
      NetClient.internet = !!i.internet;
      return i.v === NET_VERSION && (i.internet ? 'internet' : 'lan');
    } catch { return false; }
  }

  connect(claim?: number) {
    this.claim = claim;
    this.closedByUs = false;
    const ws = new WebSocket(NetClient.url());
    this.ws = ws;
    ws.onopen = () => { this.retry = 0; this.send({ t: 'hello', v: NET_VERSION, token: token(), name: netName(), claim: this.claim, code: this.code }); };
    ws.onmessage = (e) => this.onMessage(JSON.parse(String(e.data)) as ServerMsg);
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.closedByUs) return;
      // phone locked / Wi-Fi hiccup: keep trying, the server keeps our seat
      if (this.retry++ < 40) setTimeout(() => { if (!this.closedByUs) this.connect(this.claim); }, Math.min(5000, 500 * this.retry));
      else this.h.closed();
    };
  }

  close() {
    this.closedByUs = true;
    if (!this.game) this.send({ t: 'leave' });
    this.ws?.close();
    this.ws = null;
    this.game = null;
  }

  get connected() { return this.ws?.readyState === WebSocket.OPEN; }

  send(m: ClientMsg) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  private onMessage(m: ServerMsg) {
    switch (m.t) {
      case 'welcome': this.slot = m.you; this.claim = undefined; this.lobby = m.lobby; this.h.lobby(m.lobby); break;
      case 'lobby': this.lobby = m.lobby; this.slot = m.you; if (m.lobby.phase === 'lobby') this.game = null; this.h.lobby(m.lobby); break;
      case 'err': if (m.text.startsWith('Version mismatch')) this.closedByUs = true; this.h.error(m.text); break;
      case 'denied': this.closedByUs = true; this.h.denied(m.text); break;
      case 'chat': this.h.chat(m.name, m.color, m.text, m.at); break;
      case 'kicked':
        this.closedByUs = true;
        this.h.error('This game was opened on another tab or device.');
        this.h.closed(true);
        break;
      case 'init': {
        const g = new Game(m.save.settings, m.save);
        applyTerrain(g, m.terrain, m.height);
        g.human = m.you;
        applyDelta(g, { meta: m.extra });
        g.events = [];
        g.updateVisibility(true);
        this.install(g);
        this.game = g;
        this.h.init(g);
        break;
      }
      case 'd':
        if (!this.game) return;
        applyDelta(this.game, m.d);
        this.h.delta(m.d);
        break;
    }
  }

  /** Route the Game's command methods to the server. They return a local guess so the UI can react at once. */
  private install(g: Game) {
    const net = this;
    const p = () => g.players[g.human];
    const guess: Partial<Record<NetCommand, (...a: never[]) => unknown>> = {
      cmdBuild: (ids: number[], t: BuildingKey, x: number, y: number) => (ids.length && g.canPlace(g.human, t, x, y) ? {} : null),
      cmdBuildWall: (ids: number[], _t: BuildingKey, x0: number, y0: number, x1: number, y1: number) => (ids.length ? g.wallLine(x0, y0, x1, y1).length : 0),
      cmdTarget: (_ids: number[], id: number) => { const t = g.get(id); return t ? ((t.k === 'u' || t.k === 'b') && g.enemy(g.human, t.o) ? 'attack' : 'move') : null; },
      cmdTrain: (_bid: number, t: UnitKey, n: number) => (canAfford(p(), unitStats(p(), t).cost) ? n : 0),
      cmdResearch: () => true,
      cmdMarket: (action: 'buy' | 'sell', r: 'food' | 'wood' | 'stone') => g.hasBuilding(g.human, 'market') && (action === 'buy' ? p().res.gold >= g.marketPrice(g.human, 'buy', r) : p().res[r] >= 100),
    };
    const target = g as unknown as Record<string, (...a: unknown[]) => unknown>;
    for (const c of NET_COMMANDS) {
      target[c] = (_o: unknown, ...a: unknown[]) => {
        const m: ClientMsg = { t: 'cmd', c, a };
        if (c === 'cmdTarget') {
          const t = g.get(a[1] as number);
          if (t) { const [x, y] = g.epos(t); m.fb = [x, y, !!a[2]]; }
        }
        net.send(m);
        const f = guess[c] as ((...x: unknown[]) => unknown) | undefined;
        return f ? f(...a) : undefined;
      };
    }
    target.cheat = (_o: unknown, text: unknown) => { net.send({ t: 'chat', text: String(text) }); return 'Message sent.'; };
  }
}
