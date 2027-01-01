// Internet port end-to-end check without a browser: node --import tsx scripts/invitetest.ts
// Invite codes, what strangers can see, guest rights, removing guests, limits.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { WebSocket } from 'ws';
import { startHost } from '../server/server';
import { AttemptLimiter, clientIp, makeCode, normalizeCode, RateLimit } from '../server/gate';
import { NET_VERSION, type ClientMsg, type LobbyState, type ServerMsg } from '../src/net/protocol';

let failed = 0;
const ok = (cond: unknown, what: string) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${what}`); if (!cond) failed++; };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(f: () => unknown, what: string, ms = 5000) {
  const t0 = Date.now();
  while (!f()) { if (Date.now() - t0 > ms) throw new Error('timeout waiting for ' + what); await sleep(15); }
}
const tok = () => randomBytes(12).toString('hex');

class C {
  ws!: WebSocket;
  lobby: LobbyState | null = null;
  slot: number | null = null;
  inits = 0;
  denied = ''; errors: string[] = []; raw: string[] = [];
  open = false; closed = 0;
  constructor(public url: string, public name: string, public token = tok(), public ip = '198.51.100.1') {}
  connect(o: { code?: string; claim?: number; hello?: boolean; origin?: string } = {}) {
    this.denied = ''; this.closed = 0;
    return new Promise<this>((res, rej) => {
      this.ws = new WebSocket(this.url, { headers: { 'x-forwarded-for': `6.6.6.6, ${this.ip}`, ...(o.origin ? { origin: o.origin } : {}) } });
      this.ws.on('error', rej);
      this.ws.on('close', (code) => { this.open = false; this.closed = code; });
      this.ws.on('open', () => { this.open = true; if (o.hello !== false) this.send({ t: 'hello', v: NET_VERSION, token: this.token, name: this.name, code: o.code, claim: o.claim }); res(this); });
      this.ws.on('message', (d) => {
        const m = JSON.parse(String(d)) as ServerMsg;
        this.raw.push(String(d));
        if (m.t === 'welcome' || m.t === 'lobby') { this.lobby = m.lobby; this.slot = m.you; }
        if (m.t === 'init') this.inits++;
        if (m.t === 'denied') this.denied = m.text;
        if (m.t === 'err') this.errors.push(m.text);
      });
    });
  }
  send(m: ClientMsg) { this.ws.send(JSON.stringify(m)); }
  /** Connect and wait for the answer: in (true) or refused (false). */
  async join(o: Parameters<C['connect']>[0] = {}) {
    this.lobby = null;
    await this.connect(o);
    await until(() => this.lobby || this.denied, `${this.name}: answer`);
    return !this.denied;
  }
}

// ---------------------------------------------------------------- building blocks
{
  const codes = new Set(Array.from({ length: 5000 }, makeCode));
  ok(codes.size === 5000 && [...codes].every((c) => /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){2}$/.test(c)), 'codes: 12 characters, no look-alikes, no repeats in 5000');
  ok(normalizeCode(' oi1l-abcd efgh ') === '0111ABCDEFGH', 'codes: lower case, spaces and O/0, I/L/1 mix-ups are forgiven');
  const req = (fwd: string, addr = '::ffff:10.0.0.9') => ({ headers: { 'x-forwarded-for': fwd }, socket: { remoteAddress: addr } }) as unknown as IncomingMessage;
  ok(clientIp(req('1.2.3.4, 5.6.7.8'), true) === '5.6.7.8' && clientIp(req('1.2.3.4'), false) === '10.0.0.9', 'address: last proxy entry only, header ignored without TRUST_PROXY');
  ok(clientIp(req('2001:db8:0:7::1'), true) === clientIp(req('2001:0db8:0000:0007:9999::2'), true) && clientIp(req('2001:db8:0:8::1'), true) !== clientIp(req('2001:db8:0:7::1'), true), 'address: IPv6 counts per /64');
  const l = new AttemptLimiter(3, 80);
  l.fail('a'); l.fail('a'); const two = l.blocked('a'); l.fail('a');
  const three = l.blocked('a'), other = l.blocked('b');
  await sleep(100);
  ok(!two && three && !other && !l.blocked('a'), 'limiter: blocks one address after the limit and lets it in again later');
  const r = new RateLimit(100, 5);
  const burst = Array.from({ length: 7 }, () => r.take()).filter(Boolean).length;
  await sleep(60);
  ok(burst === 5 && r.take(), 'rate limit: burst, then refill');
  let threw = false;
  try { await startHost({ port: 0, log: () => {}, internet: { port: 0, key: 'short' } }); } catch { threw = true; }
  ok(threw, 'a short host key is refused at start');
}

// ---------------------------------------------------------------- the port
const saveDir = mkdtempSync(join(tmpdir(), 'kingdoms-inv-'));
const KEY = randomBytes(24).toString('base64');
const logs: string[] = [];
const host = await startHost({
  port: 0, log: (s) => logs.push(s), dist: new URL('../public', import.meta.url).pathname, heartbeatMs: 200, seatGraceMs: 60_000, saveDir,
  internet: { port: 0, key: KEY, trustProxy: true, publicUrl: 'https://play.example', inviteMs: 60_000, helloMs: 400 },
});
const lan = `ws://127.0.0.1:${host.port}/mp`, net = `ws://127.0.0.1:${host.internetPort}/mp`;
try {
  const info = await (await fetch(`http://127.0.0.1:${host.internetPort}/mp/info`)).text();
  ok(info === JSON.stringify({ v: NET_VERSION, internet: true }), `status page tells strangers nothing about the lobby (${info})`);

  const owner = new C(lan, 'Owner');
  await owner.join();
  ok(owner.lobby!.internet && !owner.lobby!.internet.code, 'the lobby starts without an invite code');

  // no code yet
  const stranger = new C(net, 'Stranger', tok(), '203.0.113.5');
  ok(!(await stranger.join()) && !(await stranger.join({ code: '' })) && !(await stranger.join({ code: 'AAAA-AAAA-AAAA' })), 'without an invite nobody gets in');
  const quiet = new C(net, 'Quiet', tok(), '203.0.113.6');
  await quiet.connect({ hello: false });

  owner.send({ t: 'invite', on: true });
  await until(() => owner.lobby?.internet?.code, 'invite code');
  const code1 = owner.lobby!.internet!.code!;
  ok(owner.lobby!.internet!.url === 'https://play.example' && owner.lobby!.internet!.expires! > Date.now(), 'the owner gets code, address and expiry');

  // friend with the code
  const pal = new C(net, 'Pal');
  ok(await pal.join({ code: code1.toLowerCase().replaceAll('-', ' ') }) && pal.slot === 1, 'a friend joins with the code');
  ok(pal.lobby!.slots[1].net === true && pal.lobby!.host === 0, 'the friend is marked as an internet guest and does not own the lobby');
  await until(() => quiet.closed, 'silent connection closed');
  ok(quiet.raw.length === 0, 'a connection that does not identify itself hears nothing and is closed');
  ok(!pal.raw.join().includes(code1) && !pal.raw.join().includes(pal.token) && !pal.raw.join().includes(owner.token), 'guests are never sent the code or anyone\'s token');
  ok(stranger.raw.every((r) => r.startsWith('{"t":"denied"')), 'refused visitors only get the refusal');

  // guest rights
  const before = JSON.stringify([owner.lobby!.rules, owner.lobby!.slots]);
  pal.send({ t: 'rules', patch: { mapSize: 512 } }); pal.send({ t: 'addAi' }); pal.send({ t: 'invite', on: true }); pal.send({ t: 'invite', on: false });
  pal.send({ t: 'kick', slot: 0 }); pal.send({ t: 'kick', slot: 1 }); pal.send({ t: 'removeSlot', slot: 0 }); pal.send({ t: 'load', file: 'autosave.json' });
  for (const p of ['__proto__', 'map', 'constructor']) pal.send({ t: 'slot', slot: p as never, patch: { team: 3, civ: 'franks', name: 'x' } });
  pal.send({ t: 'start' });
  await until(() => pal.errors.length, 'start refused');
  await sleep(100);
  ok(JSON.stringify([owner.lobby!.rules, owner.lobby!.slots]) === before && owner.lobby!.internet!.code === code1 && pal.open, 'a guest cannot change rules, seats, AI players or the invite, nor start');
  ok(!('team' in Array.prototype) && !('civ' in Array.prototype), 'odd seat names in a message do not reach built-in objects');

  // another website cannot use a visitor's browser
  let blocked = false;
  await new C(net, 'X').connect({ origin: 'https://evil.example' }).catch(() => { blocked = true; });
  const good = await new C(net, 'Y').connect({ origin: 'https://play.example', hello: false });
  ok(blocked && good.open, 'connections from other websites are refused');
  good.ws.close();

  // reconnect without the code, also after it was turned off
  owner.send({ t: 'invite', on: false });
  await until(() => !owner.lobby?.internet?.code, 'invite off');
  pal.ws.close();
  await until(() => owner.lobby?.slots[1].connected === false, 'pal offline');
  ok(await pal.join() && pal.slot === 1, 'a friend who drops comes back to their seat without a code');
  const late = new C(net, 'Late', tok(), '203.0.113.7');
  ok(!(await late.join({ code: code1 })), 'a code that was turned off no longer works');

  // kick in the lobby
  owner.send({ t: 'invite', on: true });
  await until(() => owner.lobby?.internet?.code, 'second code');
  const code2 = owner.lobby!.internet!.code!;
  const troll = new C(net, 'Troll', tok(), '203.0.113.8');
  await troll.join({ code: code2 });
  await until(() => owner.lobby?.slots.length === 3, 'troll seat');
  owner.send({ t: 'kick', slot: 2 });
  await until(() => troll.denied && troll.closed && owner.lobby?.slots.length === 2, 'troll removed');
  const code3 = owner.lobby!.internet!.code!;
  ok(code3 && code3 !== code2 && !(await troll.join({ code: code2 })) && !(await troll.join()), 'a removed guest is out: the code changed and the seat is gone');

  // brute force
  const bot = new C(net, 'Bot', tok(), '203.0.113.66');
  for (let i = 0; i < 10; i++) await bot.join({ code: makeCode() });
  ok(!(await bot.join({ code: code3 })) && bot.denied.includes('Too many'), 'after 10 wrong codes even the right one is refused for that address');
  ok(!(await bot.join({ code: KEY })), 'the host key is behind the same limit');
  const pal2 = new C(net, 'Pal2', tok(), '203.0.113.67');
  ok(await pal2.join({ code: code3 }), 'other addresses are not affected');
  ok(!logs.join().includes(code3) && !logs.join().includes(KEY), 'codes and the host key are not in the log');

  // full lobby: a guest does not push anyone out
  owner.send({ t: 'addAi' }); owner.send({ t: 'addAi' }); owner.send({ t: 'addAi' });
  await until(() => owner.lobby?.slots.length === 6, 'full lobby');
  const seventh = new C(net, 'Seventh', tok(), '203.0.113.68');
  ok(!(await seventh.join({ code: code3 })) && seventh.denied.includes('full') && owner.lobby!.slots.filter((s) => s.kind === 'ai').length === 3, 'a full lobby refuses guests instead of removing an AI player');
  owner.send({ t: 'removeSlot', slot: 5 }); owner.send({ t: 'removeSlot', slot: 4 });
  owner.send({ t: 'rules', patch: { mapSize: 96 } });
  await until(() => owner.lobby?.slots.length === 4 && owner.lobby.rules.mapSize === 96, 'seats free');

  // flooding
  const flood = new C(net, 'Flood', tok(), '203.0.113.69');
  await flood.join({ code: code3 });
  for (let i = 0; i < 400; i++) flood.send({ t: 'pause', on: true });
  await until(() => flood.closed, 'flood closed');
  ok(flood.closed === 1008 && pal.open, 'a flooding guest is disconnected, the others stay');
  await until(() => owner.lobby?.slots[4]?.connected === false, 'flood offline');
  owner.send({ t: 'removeSlot', slot: 4 });
  await until(() => owner.lobby?.slots.length === 4, 'flood seat removed');

  // connections per address
  const many: C[] = [];
  let refused = 0;
  for (let i = 0; i < 15; i++) await new C(net, 'M', tok(), '203.0.113.70').connect({ hello: false }).then((c) => many.push(c), () => refused++);
  ok(many.length === 12 && refused === 3, `at most 12 connections per address (${many.length} open, ${refused} refused)`);

  // in the game
  owner.send({ t: 'start' });
  await until(() => owner.inits && pal.inits && pal2.inits, 'game start', 15000);
  pal.errors = [];
  pal.send({ t: 'abort' }); pal.send({ t: 'save', name: 'Spam' });
  await until(() => pal.errors.length === 2, 'abort and save refused');
  ok(!!host.game() && !owner.lobby!.saves, 'a guest cannot end the game for everyone or write save files');
  owner.send({ t: 'save', name: 'Mine' });
  await until(() => owner.lobby?.saves?.length, 'owner save');
  ok(!pal.lobby!.saves && !pal.lobby!.internet, 'guests do not see the saved games');

  // the owner's seat is not up for grabs
  owner.ws.close();
  await until(() => pal.lobby?.pauseReason?.includes('Owner'), 'owner offline');
  const thief = new C(net, 'Thief', tok(), '203.0.113.71');
  await thief.join({ code: code3, claim: 0 });
  ok(thief.slot === null && thief.inits === 0, 'a guest cannot take over the owner\'s seat');
  thief.ws.close();
  await owner.connect();
  await until(() => owner.lobby?.slots[0].connected && !owner.lobby.paused, 'owner back');

  // a vanished guest does not hold up the match: the owner removes them
  pal2.ws.close();
  await until(() => owner.lobby?.pauseReason?.includes('Pal2'), 'waiting for Pal2');
  owner.send({ t: 'kick', slot: pal2.slot! });
  await until(() => !owner.lobby?.paused, 'game goes on');
  const t0 = host.game()!.tickCount;
  await until(() => host.game()!.tickCount > t0 + 5, 'ticks');
  ok(host.game()!.players[pal2.slot! + 1].defeated && !(await pal2.join()), 'a guest removed during the game resigns, the match goes on, the seat stays closed');

  // back in the lobby with nobody but guests: no owner
  owner.send({ t: 'abort' });
  await until(() => pal.lobby?.phase === 'lobby', 'lobby');
  owner.send({ t: 'leave' }); owner.ws.close();
  await until(() => pal.lobby?.slots.every((s) => s.name !== 'Owner'), 'owner left');
  ok(pal.lobby!.host === undefined, 'when the owner leaves, no guest becomes the owner');

  // the owner from outside, with the host key
  const remote = new C(net, 'Remote', tok(), '203.0.113.90');
  ok(await remote.join({ code: KEY }) && remote.lobby!.host === remote.slot && !remote.lobby!.slots[remote.slot!].net, 'with the host key the owner sets up the lobby from outside');
  ok(!!remote.lobby!.internet?.code, 'and sees the invite code');
} catch (e) {
  failed++;
  console.log('FAIL  ' + (e as Error).message);
} finally {
  await host.close();
}

// fixed guest code: always the same link, the guest never owns the lobby, a forgetful browser gets its seat back
{
  const GUEST = 'fixed-guest-code-1234', log: string[] = [];
  const h = await startHost({ port: 0, log: (s) => log.push(s), heartbeatMs: 100, internet: { port: 0, key: KEY, guestCode: GUEST, trustProxy: true } });
  const url = `ws://127.0.0.1:${h.internetPort}/mp`;
  const ben = new C(url, 'Ben', tok(), '203.0.113.1'), anna = new C(url, 'Anna', tok(), '203.0.113.2');
  ok(await ben.join({ code: GUEST }) && ben.lobby!.host === undefined && ben.lobby!.slots[0].net === true, 'fixed code: the guest gets in first and does not own the lobby');
  ok(await anna.join({ code: KEY }) && anna.lobby!.host === anna.slot, 'fixed code: the player with the host key owns it');
  ok(!(await new C(url, 'X', tok(), '203.0.113.3').join({ code: GUEST + 'x' })), 'fixed code: a wrong one is refused');
  anna.ws.close(); ben.ws.close();
  await until(() => !anna.open && !ben.open, 'both gone');
  const anna2 = new C(url, 'Anna', tok(), '203.0.113.2'), ben2 = new C(url, 'Ben', tok(), '203.0.113.1');
  await anna2.join({ code: KEY }); await ben2.join({ code: GUEST });
  ok(anna2.slot === 1 && ben2.slot === 0 && anna2.lobby!.host === 1 && ben2.lobby!.slots.length === 2, 'fixed code: both come back to their own seats without the old device id');
  const annaToo = new C(url, 'Anna', tok(), '203.0.113.4');
  await annaToo.join({ code: GUEST });
  ok(annaToo.slot === 2 && anna2.open && annaToo.lobby!.host === 1, 'fixed code: the same name does not get a guest into the owner\'s seat');
  annaToo.send({ t: 'leave' });
  await until(() => anna2.lobby?.slots.length === 2, 'two seats');
  anna2.send({ t: 'rules', patch: { mapSize: 96 } }); anna2.send({ t: 'start' });
  await until(() => anna2.inits && ben2.inits, 'start', 15000);
  ben2.ws.close();
  await until(() => anna2.lobby?.pauseReason?.includes('Ben'), 'waiting for Ben');
  const ben3 = new C(url, 'Ben', tok(), '203.0.113.1');
  await ben3.join({ code: GUEST });
  await until(() => ben3.inits && !anna2.lobby?.paused, 'Ben plays on');
  ok(ben3.slot === 0, 'fixed code: back into the running match through the link');
  h.game()!.over = true;
  anna2.ws.close(); ben3.ws.close();
  await until(() => !h.game(), 'finished game cleared');
  const ben4 = new C(url, 'Ben', tok(), '203.0.113.1');
  ok(await ben4.join({ code: GUEST }) && ben4.lobby!.phase === 'lobby', 'after a finished match everybody left, the link leads to the lobby');
  ok(!log.join().includes(GUEST), 'the fixed code is not in the log');
  await h.close();
  const bad = await Promise.all([{ guestCode: 'short' }, { key: KEY, guestCode: KEY }].map((o) => startHost({ port: 0, log: () => {}, internet: { port: 0, ...o } }).then(() => false, () => true)));
  ok(bad.every(Boolean), 'a short fixed code, or the host key as one, is refused at start');
}

// expiry; and the port is off unless it is configured
{
  const h = await startHost({ port: 0, log: () => {}, heartbeatMs: 100, internet: { port: 0, inviteMs: 300 } });
  const o = new C(`ws://127.0.0.1:${h.port}/mp`, 'Owner');
  await o.join();
  o.send({ t: 'invite', on: true });
  await until(() => o.lobby?.internet?.code, 'short code');
  const code = o.lobby!.internet!.code!;
  await sleep(320);
  const f = new C(`ws://127.0.0.1:${h.internetPort}/mp`, 'F');
  ok(!(await f.join({ code })), 'an expired code is refused');
  await until(() => !o.lobby?.internet?.code, 'expired code disappears');
  ok(true, 'an expired code disappears from the lobby');
  await h.close();
  const plain = await startHost({ port: 0, log: () => {} });
  const p = new C(`ws://127.0.0.1:${plain.port}/mp`, 'Owner');
  await p.join();
  p.send({ t: 'invite', on: true });
  await sleep(100);
  ok(plain.internetPort === undefined && !p.lobby!.internet, 'without INTERNET_PORT nothing changes: no port, no invites');
  await plain.close();
}
rmSync(saveDir, { recursive: true, force: true });
console.log(failed ? `\n${failed} check(s) failed` : '\nall invite checks passed');
process.exit(failed ? 1 : 0);
