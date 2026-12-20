// Browser end-to-end check of LAN multiplayer: a Mac (Chromium, mouse) and an iPad (WebKit, touch)
// Needs Playwright with Chromium and WebKit (not a project dependency), e.g. in a scratch folder:
//   npm i playwright && npx playwright install chromium webkit && node <repo>/scripts/mp-browsercheck.mjs http://<host-ip>:5300
// join the same host, form a team against an AI, give orders and see the same world.
// Usage: node e2e.mjs http://host:port [screenshotDir]
import { chromium, webkit, devices } from 'playwright';

const BASE = process.argv[2] ?? 'http://localhost:5311';
const SHOTS = process.argv[3] ?? '.';
let failed = 0;
const ok = (c, what) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${what}`); if (!c) failed++; };
const errors = { mac: [], ipad: [] };

const macB = await chromium.launch({ args: ['--mute-audio'] });
const ipadB = await webkit.launch();
const macCtx = await macB.newContext({ viewport: { width: 1440, height: 900 } });
await macCtx.addInitScript((() => { try { const p = JSON.parse(localStorage.getItem('aoak-prefs') || '{}'); p.muted = true; p.music = 0; p.sfx = 0; localStorage.setItem('aoak-prefs', JSON.stringify(p)); } catch {} }));
const mac = await macCtx.newPage();
const ipadCtx = await ipadB.newContext({ ...devices['iPad Pro 11 landscape'] });
await ipadCtx.addInitScript((() => { try { const p = JSON.parse(localStorage.getItem('aoak-prefs') || '{}'); p.muted = true; p.music = 0; p.sfx = 0; localStorage.setItem('aoak-prefs', JSON.stringify(p)); } catch {} })); // test runs stay silent
let ipad = await ipadCtx.newPage();
const watch = (p, who) => {
  p.on('pageerror', (e) => errors[who].push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errors[who].push('console: ' + m.text()); });
  p.on('dialog', (d) => { errors[who].push('dialog: ' + d.message()); void d.dismiss(); });
};
watch(mac, 'mac'); watch(ipad, 'ipad');

const lobbySlots = (p) => p.evaluate(() => window.app.net?.lobby?.slots.length ?? 0);
const mySlot = (p) => p.evaluate(() => window.app.net?.slot);
async function joinLobby(p) {
  await p.goto(BASE);
  await p.locator('#m-lan').waitFor({ state: 'visible', timeout: 15000 });
  await p.locator('#m-lan').click();
  await p.waitForFunction(() => window.app.net?.lobby, null, { timeout: 10000 });
}

try {
  await joinLobby(mac);
  // a host that already ran games keeps old seats (AIs, devices that went away): clear them for a clean table
  await mac.evaluate(async () => {
    const net = window.app.net;
    for (let k = 0; k < 8; k++) {
      const i = net.lobby.slots.findIndex((s, j) => j !== net.slot && (s.kind === 'ai' || !s.connected));
      if (i < 0) break;
      net.send({ t: 'removeSlot', slot: i });
      await new Promise((r) => setTimeout(r, 150));
    }
  });
  await joinLobby(ipad);
  await mac.waitForFunction(() => window.app.net.lobby.slots.length === 2, null, { timeout: 5000 });
  ok(await lobbySlots(mac) === 2 && await lobbySlots(ipad) === 2, 'both devices in the lobby');

  // teams through the real lobby form
  const ms = await mySlot(mac), is = await mySlot(ipad);
  await mac.locator(`.prow[data-i="${ms}"] select[data-f=team]`).selectOption('1');
  await ipad.locator(`.prow[data-i="${is}"] select[data-f=team]`).selectOption('1');
  await mac.locator('#n-add').click();
  await mac.waitForFunction(() => window.app.net.lobby.slots.length === 3);
  await mac.locator('.prow[data-i="2"] select[data-f=team]').selectOption('2');
  await mac.locator('.prow[data-i="2"] select[data-f=diff]').selectOption('0');
  await mac.locator('#n-size').selectOption('96');
  await mac.locator('#n-speed').selectOption('3');
  await ipad.waitForFunction(() => { const l = window.app.net.lobby; return l.slots[2]?.team === 2 && l.rules.speed === 3 && l.slots.filter((s) => s.team === 1).length === 2; }, null, { timeout: 5000 });
  ok(true, 'teams and rules set in the lobby are seen by the iPad');
  await mac.screenshot({ path: `${SHOTS}/1-lobby-mac.png` });

  await ipad.locator('#n-start').tap();
  const started = (p) => p.waitForFunction(() => window.app.game && window.app.renderer && !document.getElementById('hud')?.classList.contains('hidden') && window.app.game.tickCount > 5, null, { timeout: 45000 });
  await Promise.all([started(mac), started(ipad)]);
  ok(true, 'game started on both devices (renderer up, ticks arriving)');

  const info = (p) => p.evaluate(() => {
    const g = window.app.game;
    return { me: g.human, team: g.players[g.human].team, civ: g.players[g.human].civ, tick: g.tickCount };
  });
  const mi = await info(mac), ii = await info(ipad);
  ok(mi.me !== ii.me && mi.team === 1 && ii.team === 1, `different players on the same team (Mac P${mi.me} ${mi.civ}, iPad P${ii.me} ${ii.civ})`);

  // Mac: select own villagers, right-click a spot near the town centre (real mouse input)
  const plan = await mac.evaluate(() => {
    const app = window.app, g = app.game, r = app.renderer;
    const vils = [...g.units.values()].filter((u) => u.o === g.human && u.t === 'villager');
    const tc = [...g.buildings.values()].find((b) => b.o === g.human && b.t === 'town_center');
    const tx = tc.x + 9, ty = tc.y + 9;
    app.select(vils.map((u) => u.id));
    r.lookAt(tx, ty);
    app.frame(performance.now());
    const s = r.toScreen(tx, ty, g.grid.h(tx, ty));
    return { ids: vils.map((u) => u.id), start: vils.map((u) => [u.x, u.y]), tx, ty, sx: s.x, sy: s.y };
  });
  await mac.mouse.click(plan.sx, plan.sy, { button: 'right' });
  const progress = (p) => p.evaluate((pl) => {
    const g = window.app.game;
    return pl.ids.map((id, i) => { const u = g.units.get(id); return Math.hypot(pl.start[i][0] - pl.tx, pl.start[i][1] - pl.ty) - Math.hypot(u.x - pl.tx, u.y - pl.ty); });
  }, plan);
  const walked = (p) => p.waitForFunction((pl) => {
    const g = window.app.game;
    return pl.ids.every((id, i) => { const u = g.units.get(id); return Math.hypot(pl.start[i][0] - pl.tx, pl.start[i][1] - pl.ty) - Math.hypot(u.x - pl.tx, u.y - pl.ty) > 1.5; });
  }, plan, { timeout: 15000 }).catch(() => {});
  await Promise.all([walked(mac), walked(ipad)]);
  const pm = await progress(mac), pi = await progress(ipad);
  ok(pm.every((d) => d > 1.5), `Mac's right-click moved its villagers (${pm.map((d) => d.toFixed(1)).join(', ')} tiles closer)`);
  ok(pi.every((d) => d > 1.5), 'the iPad sees the ally villagers walking');

  // iPad: select own town centre and press the villager button (touch)
  const before = await ipad.evaluate(() => { const g = window.app.game; return [...g.units.values()].filter((u) => u.o === g.human && u.t === 'villager').length; });
  const btn = await ipad.evaluate(() => {
    const app = window.app, g = app.game;
    const tc = [...g.buildings.values()].find((b) => b.o === g.human && b.t === 'town_center');
    app.select([tc.id]);
    app.hud.dirty = true;
    app.frame(performance.now());
    const i = app.hud.cmds.findIndex((c) => c.key.includes('villager'));
    const el = app.hud.cmdEls[i];
    el.id = 'e2e-train';
    return { i, keys: app.hud.cmds.map((c) => c.key) };
  });
  ok(btn.i >= 0, `town centre offers a villager button (${btn.keys.slice(0, 6).join(', ')})`);
  await ipad.locator('#e2e-train').tap();
  const trained = async (p, owner) => p.waitForFunction(([o, n]) => { const g = window.app.game; return [...g.units.values()].filter((u) => u.o === o && u.t === 'villager').length > n; }, [owner, before], { timeout: 30000 }).then(() => true, () => false);
  ok(await trained(ipad, ii.me), 'iPad trained a villager by touch');
  ok(await trained(mac, ii.me), 'the Mac sees the iPad\'s new villager');

  // fog of war: allies share sight, the AI stays hidden at the start
  const fog = await mac.evaluate(() => {
    const g = window.app.game;
    const ally = [...g.units.values()].filter((u) => u.o !== g.human && g.allied(u.o, g.human) && u.o > 0);
    const enemy = [...g.units.values()].filter((u) => g.enemy(u.o, g.human) && u.o > 0 && u.t !== 'sheep');
    return { allySeen: ally.every((u) => g.canSee(u)), enemySeen: enemy.filter((u) => g.canSee(u)).length, enemies: enemy.length };
  });
  ok(fog.allySeen && fog.enemySeen < fog.enemies, `shared ally vision, enemy hidden in fog (${fog.enemySeen}/${fog.enemies} enemy units visible)`);

  // same world on both screens
  const pause = async (on) => { await mac.evaluate((v) => window.app.net.send({ t: 'pause', on: v }), on); await mac.waitForFunction((v) => window.app.paused === v, on); };
  await pause(true);
  await mac.waitForTimeout(500);
  const world = (p) => p.evaluate(() => {
    const g = window.app.game;
    const u = [...g.units.values()].map((x) => `${x.id}:${x.o}:${x.t}:${x.x.toFixed(3)}:${x.y.toFixed(3)}:${Math.round(x.hp)}`).sort().join('|');
    const b = [...g.buildings.values()].map((x) => `${x.id}:${x.o}:${x.t}:${Math.round(x.hp)}:${x.prog}`).sort().join('|');
    const p = g.players.map((x) => `${x.id}:${Math.floor(x.res.food)}:${Math.floor(x.res.wood)}:${x.pop}`).join('|');
    return { tick: g.tickCount, n: g.units.size, sig: u + '#' + b + '#' + p, paused: window.app.paused };
  });
  const wm = await world(mac), wi = await world(ipad);
  ok(wm.paused && wi.paused, 'pause applies to both devices');
  ok(wm.tick === wi.tick && wm.sig === wi.sig, `identical world on Mac and iPad (tick ${wm.tick}, ${wm.n} units)`);
  await mac.screenshot({ path: `${SHOTS}/2-game-mac.png` });
  await ipad.screenshot({ path: `${SHOTS}/3-game-ipad.png` });
  await pause(false);

  // iPad reloads (or Safari drops the tab): Mac waits, iPad rejoins its seat via the menu
  await ipad.close();
  await mac.waitForFunction(() => window.app.paused && (window.app.net.lobby.pauseReason ?? '').startsWith('Waiting'), null, { timeout: 8000 });
  ok(true, 'Mac pauses and waits while the iPad is gone');
  ipad = await ipadCtx.newPage();
  watch(ipad, 'ipad');
  await joinLobby(ipad);
  await started(ipad);
  const back = await info(ipad);
  ok(back.me === ii.me, `iPad is back in its own seat (P${back.me})`);
  await mac.waitForFunction(() => !window.app.paused, null, { timeout: 8000 });
  ok(true, 'game resumes when everyone is back');

  // chat
  await ipad.evaluate(() => window.app.game.cheat(0, 'hello from the iPad'));
  const chat = await mac.waitForFunction(() => [...document.querySelectorAll('#toasts *, .toast')].some((e) => e.textContent.includes('hello from the iPad')), null, { timeout: 5000 }).then(() => true, () => false);
  ok(chat, 'chat message shows on the Mac');

  // back to the lobby for everyone
  await mac.evaluate(() => window.app.net.send({ t: 'abort' }));
  await Promise.all([mac, ipad].map((p) => p.waitForFunction(() => !window.app.game && window.app.net?.lobby?.phase === 'lobby', null, { timeout: 8000 })));
  ok(true, 'ending the game returns both devices to the lobby');
} catch (e) {
  failed++;
  console.log('FAIL  ' + e.message.split('\n')[0]);
  await mac.screenshot({ path: `${SHOTS}/fail-mac.png` }).catch(() => {});
  await ipad.screenshot({ path: `${SHOTS}/fail-ipad.png` }).catch(() => {});
}
// WebKit sometimes logs a shadow-sampler warning; it happens in single player on the original code too.
const known = /Mismatch between texture format and sampler type/;
for (const [who, l] of Object.entries(errors)) if (l.some((e) => known.test(e))) console.log(`note  ${who}: WebKit shadow-sampler warning (pre-existing, also in single player)`);
const relevant = (l) => l.filter((e) => !/favicon|sw\.js|serviceWorker|AudioContext|autoplay|NotAllowedError/i.test(e) && !known.test(e));
ok(relevant(errors.mac).length === 0, `no errors on the Mac${relevant(errors.mac).length ? ': ' + relevant(errors.mac).slice(0, 3).join(' / ') : ''}`);
ok(relevant(errors.ipad).length === 0, `no errors on the iPad${relevant(errors.ipad).length ? ': ' + relevant(errors.ipad).slice(0, 3).join(' / ') : ''}`);
await macB.close(); await ipadB.close();
console.log(failed ? `\n${failed} check(s) failed` : '\nall browser checks passed');
process.exit(failed ? 1 : 0);
