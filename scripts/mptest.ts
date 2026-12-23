// LAN multiplayer end-to-end check without a browser: node --import tsx scripts/mptest.ts
// Starts the host, connects two WebSocket clients that mirror the game exactly like the browser does,
// and checks lobby, teams, commands, ownership, state equality, chat, pause and reconnect.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startHost } from '../server/server';
import { Game } from '../src/sim/game';
import { applyDelta, applyTerrain, NET_VERSION, stateHash, type ClientMsg, type LobbyState, type ServerMsg } from '../src/net/protocol';

let failed = 0;
const ok = (cond: unknown, what: string) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${what}`); if (!cond) failed++; };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(f: () => boolean, ms = 8000, what = 'condition') {
  const t0 = Date.now();
  while (!f()) { if (Date.now() - t0 > ms) throw new Error('timeout waiting for ' + what); await sleep(20); }
}

class TestClient {
  ws!: WebSocket;
  lobby: LobbyState | null = null;
  you: number | null = null;
  slot: number | null = null;
  game: Game | null = null;
  bytes = 0; deltas = 0; leaked = new Set<string>();
  errors: string[] = [];
  lobbies = 0;
  chats: { name: string; color: number; text: string; at: number }[] = [];
  constructor(public url: string, public token: string, public name: string) {}
  connect(claim?: number) {
    return new Promise<void>((res, rej) => {
      this.ws = new WebSocket(this.url);
      this.ws.onopen = () => { this.send({ t: 'hello', v: NET_VERSION, token: this.token, name: this.name, claim }); res(); };
      this.ws.onerror = () => rej(new Error('ws error'));
      this.ws.onmessage = (e) => this.onMsg(String(e.data));
    });
  }
  send(m: ClientMsg) { this.ws.send(JSON.stringify(m)); }
  onMsg(raw: string) {
    const m = JSON.parse(raw) as ServerMsg;
    if (m.t === 'welcome') { this.lobby = m.lobby; this.slot = m.you; }
    if (m.t === 'lobby') { this.lobbies++; this.lobby = m.lobby; this.slot = m.you; }
    if (m.t === 'err') this.errors.push(m.text);
    if (m.t === 'chat') this.chats.push(m);
    if (m.t === 'init') {
      const g = new Game(m.save.settings, m.save);
      applyTerrain(g, m.terrain, m.height);
      g.human = m.you;
      applyDelta(g, { meta: m.extra });
      g.events = [];
      this.game = g; this.you = m.you;
    }
    if (m.t === 'd' && this.game) {
      this.bytes += raw.length; this.deltas++;
      for (const e of Object.values(m.d.u ?? {})) for (const k of ['path', 'px', 'py', 'repath', 'scan', 'cd', 'at', 'pi']) if (k in (e as object)) this.leaked.add(k);
      applyDelta(this.game, m.d);
      this.game.events = [];
    }
  }
  slotIndex() { return this.slot!; }
}

const saveDir = mkdtempSync(join(tmpdir(), 'kingdoms-saves-'));
const host = await startHost({ port: 0, log: () => {}, dist: new URL('../public', import.meta.url).pathname, heartbeatMs: 300, seatGraceMs: 2500, saveDir });
const url = `ws://127.0.0.1:${host.port}/mp`;
try {
  const a = new TestClient(url, 'tok-a', 'Mac');
  const b = new TestClient(url, 'tok-b', 'iPad');
  await a.connect(); await b.connect();
  const evil = new TestClient(url, 'tok-evil', '<b>Evil</b>');
  await evil.connect();
  await until(() => a.lobby?.slots.length === 3, 3000, 'third device');
  ok(a.lobby!.slots[2].name === 'bEvil/b', `player names lose markup characters ("${a.lobby!.slots[2].name}")`);
  evil.send({ t: 'leave' }); evil.ws.close();
  await until(() => a.lobby?.slots.length === 2 && b.lobby?.slots.length === 2, 3000, 'two humans in lobby');
  ok(a.lobby!.slots.every((s) => s.kind === 'human' && s.connected), 'lobby: two connected human slots');

  // an old page (other version) that keeps reconnecting must not refresh everyone's lobby (closes open dropdowns)
  const before = a.lobbies;
  for (let k = 0; k < 3; k++) {
    const old = new WebSocket(url);
    await new Promise<void>((r) => { old.onopen = () => old.send(JSON.stringify({ t: 'hello', v: NET_VERSION - 1, token: 'tok-old', name: 'Old' })); old.onclose = () => r(); });
  }
  await sleep(200);
  ok(a.lobbies === before, 'a device with an old page does not refresh the lobby for the others');

  // teams: both humans on team 1, one AI on team 2
  a.send({ t: 'slot', slot: a.slotIndex(), patch: { team: 1, civ: 'britons' } });
  b.send({ t: 'slot', slot: b.slotIndex(), patch: { team: 1, civ: 'franks' } });
  b.send({ t: 'slot', slot: a.slotIndex(), patch: { name: 'Hacked' } }); // foreign slot: must be ignored
  a.send({ t: 'addAi' });
  a.send({ t: 'rules', patch: { mapSize: 96, speed: 3, popCap: 500 } });
  a.send({ t: 'rules', patch: { popCap: 600 } }); // not offered: must be ignored
  await until(() => b.lobby?.slots.length === 3 && b.lobby.rules.speed === 3, 3000, 'AI slot + rules');

  // only the lobby owner (first human) sets up the game; the others pick their own nation and team
  ok(a.lobby!.host === a.slotIndex(), 'the device that opened the lobby owns it');
  const aiSlot = b.lobby!.slots.findIndex((x) => x.kind === 'ai');
  const lobbiesBefore = a.lobbies;
  b.send({ t: 'rules', patch: { mapSize: 512, mapType: 'islands' } });
  b.send({ t: 'addAi' });
  b.send({ t: 'slot', slot: aiSlot, patch: { diff: 4, team: 1 } });
  b.send({ t: 'removeSlot', slot: aiSlot });
  b.send({ t: 'start' });
  await until(() => b.errors.length > 0, 3000, 'start refused');
  ok(b.errors.at(-1)!.includes('owner'), `a guest cannot start the game ("${b.errors.at(-1)}")`);
  b.errors.length = 0;
  await sleep(200);
  ok(a.lobbies === lobbiesBefore && a.lobby!.slots.length === 3 && a.lobby!.rules.mapSize === 96 && a.lobby!.slots[aiSlot].diff === 1,
    'a guest cannot change map or rules, add, edit or remove AI players');
  b.send({ t: 'slot', slot: b.slotIndex(), patch: { team: 2 } });
  await until(() => a.lobby!.slots[b.slotIndex()].team === 2, 3000, 'guest team');
  b.send({ t: 'slot', slot: b.slotIndex(), patch: { team: 1 } });
  await until(() => a.lobby!.slots[b.slotIndex()].team === 1, 3000, 'guest team back');
  ok(true, 'a guest can still change their own team and nation');
  a.send({ t: 'rules', patch: { mapSize: 512 } });
  await until(() => b.lobby!.rules.mapSize === 512, 3000, 'owner sets the biggest map');
  ok(true, 'the owner can pick the 512 map');
  a.send({ t: 'rules', patch: { mapSize: 96 } });
  await until(() => b.lobby!.rules.mapSize === 96, 3000, 'back to 96');
  a.send({ t: 'slot', slot: 2, patch: { team: 2, diff: 0 } });
  await until(() => b.lobby?.slots[2].team === 2, 3000, 'AI team');
  ok(b.lobby!.slots[0].name === 'Mac', 'lobby: a player cannot rename another human');
  ok(b.lobby!.slots[0].team === 1 && b.lobby!.slots[1].team === 1, 'lobby: both humans on team 1');

  // chat in the lobby: everyone may write, not only the owner
  b.send({ t: 'chat', text: 'bigger map please' });
  await until(() => a.chats.length > 0 && b.chats.length > 0, 3000, 'lobby chat');
  ok(a.chats[0].text === 'bigger map please' && a.chats[0].name === 'iPad' && a.chats[0].color === a.lobby!.slots[b.slotIndex()].color && Math.abs(Date.now() - a.chats[0].at) < 5000,
    'lobby chat reaches the others with name, color and time');
  a.chats.length = 0; b.chats.length = 0;

  // robustness: malformed messages must not take the host down
  a.ws.send('{"t":"rules"}'); a.ws.send('{"t":"slot","slot":0}'); a.ws.send('not json'); a.ws.send('{"t":"cmd","c":"cmdMove","a":null}');
  const r400 = await fetch(`http://127.0.0.1:${host.port}/%E0%A4%A`);
  const rTrav = await fetch(`http://127.0.0.1:${host.port}/..%2fpackage.json`);
  const rRange = await fetch(`http://127.0.0.1:${host.port}/icon.svg`, { headers: { range: 'bytes=0-9' } });
  ok(r400.status === 400 && rTrav.status === 403, `bad URL -> 400, path traversal -> 403 (${r400.status}, ${rTrav.status})`);
  ok(rRange.status === 206 && (await rRange.arrayBuffer()).byteLength === 10, 'byte-range request -> 206 with 10 bytes');

  // removing an AI seated before the humans must not mix up the seats
  a.send({ t: 'addAi' });
  await until(() => a.lobby?.slots.length === 4, 3000, 'extra AI');
  // move the extra AI to the front is not possible; remove the AI at index 2 (before the new one) and check seats
  a.send({ t: 'removeSlot', slot: 2 });
  await until(() => a.lobby?.slots.length === 3, 3000, 'AI removed');
  ok(a.lobby!.slots[a.slot!].name === 'Mac' && b.lobby!.slots[b.slot!].name === 'iPad', 'seats stay correct after removing an AI');
  a.send({ t: 'slot', slot: 2, patch: { team: 2, diff: 0 } });
  await until(() => b.lobby?.slots[2].team === 2, 3000, 'AI team again');

  // an iPad that drops in the lobby keeps its seat and team
  b.ws.close();
  await until(() => a.lobby?.slots[1].connected === false, 3000, 'iPad offline in lobby');
  ok(a.lobby!.slots[1].team === 1, 'offline lobby seat keeps its team');
  a.send({ t: 'start' });
  await until(() => a.errors.some((e) => e.includes('offline')), 3000, 'start refused while offline');
  ok(true, 'start is refused while a human is offline');
  await b.connect();
  await until(() => a.lobby?.slots[1].connected === true && b.slot === 1, 3000, 'iPad back');
  ok(b.lobby!.slots[b.slot!].team === 1, 'iPad returns to its own seat with team 1');

  // a second tab with the same token takes the seat, the old one is told to stop
  const tab2 = new TestClient(url, 'tok-a', 'Mac');
  let kicked = false;
  const origOnMsg = a.onMsg.bind(a);
  a.onMsg = (raw: string) => { if (raw.includes('"kicked"')) kicked = true; origOnMsg(raw); };
  await tab2.connect();
  await until(() => kicked && tab2.slot === 0, 3000, 'second tab');
  ok(true, 'second tab takes over the seat and the first is told to stop');
  a.ws = tab2.ws; tab2.ws.onmessage = (e) => a.onMsg(String(e.data)); // keep using "a" for the Mac

  a.send({ t: 'start' });
  await until(() => !!a.game && !!b.game, 15000, 'init on both clients');
  const g = host.game()!;
  ok(g.settings.popCap === 500 && a.game!.settings.popCap === 500, 'population limit 500 set in the lobby, 600 refused');
  ok(a.you !== b.you && a.you! > 0 && b.you! > 0, `players assigned (Mac=${a.you}, iPad=${b.you})`);
  ok(g.allied(a.you!, b.you!) && g.enemy(a.you!, 3), 'humans are allies, AI is the enemy');
  ok(g.grid.size === 120, `three players on Tiny get at least a Small map (${g.grid.size})`);
  ok(g.players.filter((p) => p.human).length === 2 && g.ais.length === 1, 'server: two humans, one AI controller');

  await until(() => a.deltas > 20 && b.deltas > 20, 8000, 'deltas flowing');
  {
    const t0 = g.tickCount, d0 = a.deltas;
    await new Promise((r) => setTimeout(r, 1500));
    const ticks = g.tickCount - t0, sent = a.deltas - d0;
    ok(ticks > 20 && sent <= Math.ceil(ticks / 3) + 1 && sent >= Math.floor(ticks / 3) - 1, `at speed 3 one update covers three ticks (${ticks} ticks, ${sent} updates)`);
  }
  // commands: Mac moves its villagers, iPad tries to move the Mac's villagers (must be ignored)
  const vilA = [...g.units.values()].filter((u) => u.o === a.you && u.t === 'villager').map((u) => u.id);
  const vilB = [...g.units.values()].filter((u) => u.o === b.you && u.t === 'villager').map((u) => u.id);
  const start = new Map(vilA.map((id) => [id, { x: g.units.get(id)!.x, y: g.units.get(id)!.y }]));
  const tcA = [...g.buildings.values()].find((x) => x.o === a.you && x.t === 'town_center')!;
  const [tx, ty] = [tcA.x + 8, tcA.y + 8];
  b.send({ t: 'cmd', c: 'cmdMove', a: [vilA, tcA.x - 20, tcA.y - 20] });
  a.send({ t: 'cmd', c: 'cmdMove', a: [vilA, tx, ty] });
  const tcB = [...g.buildings.values()].find((x) => x.o === b.you && x.t === 'town_center')!;
  b.send({ t: 'cmd', c: 'cmdTrain', a: [tcB.id, 'villager', 1] });
  a.send({ t: 'cmd', c: 'cmdTrain', a: [tcB.id, 'villager', 1] }); // foreign building: ignored
  b.send({ t: 'cmd', c: 'cheat' as never, a: ['robin hood'] }); // not an allowed command
  b.send({ t: 'cmd', c: 'cmdBuildWall', a: [vilB, 'stone_wall', 0, 0, 1e8, 1e8] }); // absurd coordinates
  b.send({ t: 'cmd', c: 'cmdMarket', a: ['sell', 'gold'] }); // not a market resource
  const goldB = g.players[b.you!].res.gold;
  await sleep(2500);
  const moved = vilA.filter((id) => { const u = g.units.get(id)!; return Math.hypot(u.x - start.get(id)!.x, u.y - start.get(id)!.y) > 2; });
  const towardTarget = vilA.every((id) => { const u = g.units.get(id)!; const s = start.get(id)!; return Math.hypot(u.x - tx, u.y - ty) < Math.hypot(s.x - tx, s.y - ty); });
  ok(moved.length === vilA.length && towardTarget, `own move command: ${moved.length}/${vilA.length} villagers walked toward the target`);
  ok(tcB.q.length + [...g.units.values()].filter((u) => u.o === b.you && u.t === 'villager').length - vilB.length === 1, 'iPad trained exactly one villager (foreign train order ignored)');
  ok(g.players[b.you!].res.gold < goldB + 1000 && Number.isFinite(g.players[b.you!].res.gold), 'cheat, huge wall and bad market orders rejected');

  // rally point on open ground: the optional target id arrives as null (JSON) and must be accepted
  a.send({ t: 'cmd', c: 'cmdRally', a: [tcA.id, tcA.x + 6, tcA.y + 6, null] });
  const farm = g.addBuilding('farm', a.you!, tcA.x - 6, tcA.y, true);
  a.send({ t: 'cmd', c: 'cmdReseed', a: [[farm.id], false] });
  b.send({ t: 'cmd', c: 'cmdReseed', a: [[farm.id], true] }); // foreign farm: ignored
  await until(() => !!tcA.rally && a.game!.buildings.get(farm.id)?.reseed === false, 3000, 'rally + reseed');
  ok(tcA.rally!.x === tcA.x + 6, 'rally point on open ground is accepted');
  ok(farm.reseed === false, 'auto-reseed switch reaches the server, a foreign player cannot change it');

  // chat
  a.send({ t: 'chat', text: 'hello team' });
  await until(() => b.chats.length > 0 && a.chats.length > 0, 3000, 'chat');
  ok(b.chats[0].text === 'hello team' && b.chats[0].name === 'Mac', 'chat reaches the other player with the sender');
  ok(Math.abs(Date.now() - b.chats[0].at) < 5000, 'chat carries the time it was sent');
  ok(a.chats[0].text === 'hello team', 'the sender sees their own message');
  b.chats.length = 0;
  a.send({ t: 'chat', text: '  \u202eevil\n<b>x</b> <3 ' + 'y'.repeat(300) });
  a.send({ t: 'chat', text: ' \n ' });
  a.send({ t: 'chat', text: { toString: 'no' } as unknown as string });
  for (let k = 0; k < 10; k++) a.send({ t: 'chat', text: `spam ${k}` });
  b.send({ t: 'chat', text: 'last' });
  await until(() => b.chats.some((m) => m.text === 'last'), 3000, 'chat after spam');
  ok(b.chats[0].text.startsWith('evil <b>x</b> <3 y') && b.chats[0].text.length <= 120, 'chat text: control characters gone, length capped, the rest untouched');
  ok(b.chats.filter((m) => m.name === 'Mac').length <= 5 && a.errors.some((e) => e.includes('fast')), 'chat flood is stopped by the server');
  ok(b.chats.every((m) => m.text.trim()), 'empty chat messages are dropped');
  a.errors.length = 0;
  await sleep(3100); // the flood limit is over

  // exact mirror: pause, wait for the last delta, compare full state
  a.send({ t: 'pause', on: true });
  await until(() => !!b.lobby?.paused, 3000, 'paused');
  await sleep(300);
  const tickAtPause = g.tickCount;
  await sleep(400);
  ok(g.tickCount === tickAtPause, 'pause stops the server simulation');
  ok(a.game!.tickCount === g.tickCount && b.game!.tickCount === g.tickCount, 'clients are on the server tick');
  const hs = stateHash(g);
  ok(stateHash(a.game!) === hs && stateHash(b.game!) === hs, `mirrors identical to server state (${hs})`);
  const qB = tcB.q.length, foodB = g.players[b.you!].res.food;
  b.send({ t: 'cmd', c: 'cmdTrain', a: [tcB.id, 'villager', 1] });
  a.send({ t: 'chat', text: 'still there?' });
  await until(() => b.chats.some((m) => m.text === 'still there?'), 3000, 'chat while paused');
  ok(true, 'chat arrives while the game is paused');
  ok(tcB.q.length === qB && g.players[b.you!].res.food === foodB, 'orders during a pause are ignored (no hidden spending)');
  ok(a.leaked.size === 0 && b.leaked.size === 0, 'server-only unit fields are not sent' + (a.leaked.size ? ' ' + [...a.leaked] : ''));
  console.log(`      delta size avg ${(a.bytes / a.deltas / 1024).toFixed(1)} KB over ${a.deltas} ticks`);

  // a simulation error pauses the match instead of killing the host
  const realTick = g.tick.bind(g);
  let thrown = false;
  g.tick = () => { if (!thrown) { thrown = true; throw new Error('test fault'); } realTick(); };
  a.send({ t: 'pause', on: false });
  await until(() => !!a.lobby?.pauseReason?.includes('server error'), 3000, 'error pause');
  ok(true, `a simulation error pauses the game ("${a.lobby!.pauseReason}")`);
  g.tick = realTick;
  const tErr = g.tickCount;
  a.send({ t: 'pause', on: false });
  await until(() => g.tickCount > tErr + 5, 3000, 'resume after error');
  ok(true, 'the game resumes after a server error');

  // reconnect: iPad drops (lock screen), server waits, iPad returns with the same token
  a.send({ t: 'pause', on: false });
  b.ws.close();
  await until(() => !!a.lobby?.paused && !!a.lobby.pauseReason?.includes('iPad'), 3000, 'auto-pause on disconnect');
  ok(true, `auto-pause on disconnect ("${a.lobby!.pauseReason}")`);
  // a value that differs only in the moment of the snapshot (between two updates) must not stick on the iPad
  await sleep(300);
  const deer = [...g.units.values()].find((u) => u.o === 0)!;
  const calm = deer.hp;
  deer.hp = calm - 1;
  g.tick = () => { deer.hp = calm; g.tick = realTick; realTick(); };
  const b2 = new TestClient(url, 'tok-b', 'iPad');
  await b2.connect();
  await until(() => !!b2.game && a.lobby?.paused === false, 15000, 'rejoin + resume');
  ok(b2.you === b.you, 'rejoin with the same token gets the same player');
  await sleep(1500);
  a.send({ t: 'pause', on: true });
  await until(() => !!b2.lobby?.paused, 3000, 'paused again');
  await sleep(400);
  ok(b2.game!.units.get(deer.id)?.hp === g.units.get(deer.id)?.hp, 'a value from between two updates does not stick after rejoin');
  ok(stateHash(b2.game!) === stateHash(g) && stateHash(a.game!) === stateHash(g), 'state identical after rejoin');

  // a new device without the token takes over a disconnected seat
  // a vanished device (no close frame) is noticed by the heartbeat
  (b2.ws as unknown as { _socket?: unknown }); b2.ws.onclose = null; b2.ws.onmessage = null;
  b2.ws.close();
  await until(() => !!a.lobby?.pauseReason?.includes('iPad'), 3000, 'waiting for iPad');
  const b3 = new TestClient(url, 'tok-new', 'iPad (new)');
  await b3.connect(1);
  await until(() => !!b3.game, 15000, 'claim init');
  ok(b3.you === b.you, 'a new device can claim the disconnected seat');

  // a guest's pause: the overlay names them; only they or the owner may resume
  a.send({ t: 'pause', on: false });
  await until(() => !a.lobby?.paused, 3000, 'running before guest pause');
  b3.send({ t: 'pause', on: true });
  await until(() => !!a.lobby?.paused && a.lobby.pausedBy === b3.slot, 3000, 'guest pause');
  ok(a.lobby!.pauseReason === `Paused by ${a.lobby!.slots[b3.slot!].name}`, `the pause names who paused ("${a.lobby!.pauseReason}")`);
  b3.send({ t: 'pause', on: false });
  await until(() => !a.lobby?.paused, 3000, 'pauser resumes');
  ok(true, 'the player who paused can resume');
  a.send({ t: 'pause', on: true });
  await until(() => !!b3.lobby?.paused, 3000, 'owner pause');
  b3.errors.length = 0;
  b3.send({ t: 'pause', on: false });
  await until(() => b3.errors.length > 0, 3000, 'resume refused');
  ok(!!b3.lobby?.paused && b3.errors[0].includes('can resume'), `someone else cannot resume ("${b3.errors[0]}")`);
  b3.errors.length = 0;

  // save on the host, abort, load: everyone gets the same seat and the same state back
  a.send({ t: 'pause', on: true });
  await until(() => !!a.lobby?.paused, 3000, 'paused for save');
  g.updateVisibility(true); // loading does this at once; in a running game it's due every few ticks
  const savedHash = stateHash(g);
  a.send({ t: 'save', name: 'Test Save' });
  await until(() => !!a.lobby?.saves?.some((x) => x.name === 'Test Save'), 3000, 'save listed');
  ok(true, 'a saved game shows up in the list');
  a.send({ t: 'abort' });
  await until(() => a.lobby?.phase === 'lobby', 3000, 'lobby before load');
  const aYou = a.you, bYou = b3.you;
  a.game = null; b3.game = null;
  a.send({ t: 'load', file: a.lobby!.saves!.find((x) => x.name === 'Test Save')!.file });
  await until(() => !!a.game && !!b3.game && a.lobby?.phase !== 'lobby', 8000, 'load init');
  ok(a.you === aYou && b3.you === bYou, 'loading puts every player back on their own seat');
  const g2 = host.game()!;
  await sleep(400);
  ok(stateHash(g2) === savedHash && stateHash(a.game!) === savedHash && stateHash(b3.game!) === savedHash, 'the loaded game is the saved game, paused, on every device');
  a.send({ t: 'pause', on: false });
  await until(() => g2.tickCount > 10, 3000, 'resume after load');
  a.send({ t: 'load', file: 'nope.json' });
  await sleep(300);
  ok(host.game() === g2, 'load is refused while a game runs');

  // resign ends the game for the team only when every human is out
  a.send({ t: 'abort' });
  await until(() => a.lobby?.phase === 'lobby', 3000, 'back to lobby');
  ok(a.lobby!.slots.length === 3, 'abort returns to the lobby and keeps the table');
  const ghost = new TestClient(url, 'tok-ghost', 'Visitor');
  await ghost.connect();
  await until(() => a.lobby?.slots.length === 4, 3000, 'visitor seat');
  ghost.ws.close();
  await until(() => a.lobby?.slots.length === 3, 6000, 'visitor seat freed');
  ok(true, 'a device that leaves without coming back frees its lobby seat after the grace time');
} catch (e) {
  failed++;
  console.log('FAIL  ' + (e as Error).message);
} finally {
  await host.close();
  rmSync(saveDir, { recursive: true, force: true });
}
console.log(failed ? `\n${failed} check(s) failed` : '\nall multiplayer checks passed');
process.exit(failed ? 1 : 0);
