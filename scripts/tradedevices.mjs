// Traders and trains on tablets and phones: plays a trade with an escort and a train ride by touch, upright and sideways, against a real host.
//   npm run build && npm run check:tradedevices [-- iPad]
// Needs Playwright (not a project dependency), see devicecheck.mjs.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startHost } from '../server/server.ts';
import { AIController } from '../src/sim/ai.ts';
import { Game } from '../src/sim/game.ts';
const { chromium, webkit, devices } = createRequire(import.meta.url)('playwright');

const DEVICES = ['iPad Mini', 'iPad (gen 7)', 'iPad (gen 11)', 'iPad Pro 11', 'Galaxy Tab S4', 'Galaxy Tab S9', 'Nexus 7', 'Nexus 10', 'iPhone 13', 'Pixel 7'];
const SHOTS = process.env.SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const wanted = DEVICES.filter((d) => d.includes(process.argv[2] ?? ''));
if (!wanted.length) throw new Error('no such device');

// The computer players stand still, or Eve would call her raiders home.
AIController.prototype.tick = () => {};

/** A saved game: Ann with a trader and four knights, her ally Bob, and two raiders of Eve waiting on the way. */
function stage() {
  const players = ['Ann', 'Bob', 'Eve'].map((name, i) => ({ civ: ['franks', 'britons', 'teutons'][i], human: i === 0, team: i < 2 ? 1 : 2, diff: 0, color: i + 1, name }));
  const rules = { mapType: 'arabia', mapSize: 72, startRes: 'high', startAge: 3, popCap: 200, victory: 'conquest', reveal: 'all', speed: 3 };
  const g = new Game({ ...rules, seed: 42, multiplayer: true, players });
  const put = (o, t, from = 5) => {
    const tc = [...g.buildings.values()].find((b) => b.o === o && b.t === 'town_center');
    for (let r = from; r < 45; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) === r && g.canPlace(o, t, tc.x + dx, tc.y + dy, false)) return g.addBuilding(t, o, tc.x + dx, tc.y + dy, true);
    }
  };
  g.players[1].techs.push('merchants');
  const [x, y] = g.bcenter(put(1, 'market')), [bx, by] = g.bcenter(put(2, 'market'));
  const trader = g.spawnUnit('trade_cart', 1, x, y + 3).id;
  const riders = [0, 1, 2, 3].map((i) => g.spawnUnit('knight', 1, x - 3 + i * 1.4, y + 6).id);
  const stations = [0, 10, 20].map((from) => put(1, 'train_station', 8 + from).id);
  // halfway, out of reach of both towns
  const raiders = [0, 1].map((i) => g.spawnUnit('champion', 3, (x + bx) / 2 + i, (y + by) / 2).id);
  const slots = players.map((p, i) => ({ kind: p.human ? 'human' : 'ai', name: p.name, civ: p.civ, team: p.team, color: p.color, diff: 0, token: `x${i}` }));
  return { trader, riders, raiders, stations, save: JSON.stringify({ v: 1, name: 'Trade', t: Date.now(), rules, slotPlayer: [1, 2, 3], data: g.save(), slots }) };
}

/** In the page: which command buttons can't be tapped (off screen, covered or too small)? */
const badButtons = () => window.app.hud.cmdEls.map((el, i) => {
  const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
  const key = window.app.hud.cmds[i].key;
  if (r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight) return `${key} off screen`;
  if (Math.min(r.width, r.height) < 32) return `${key} only ${Math.round(Math.min(r.width, r.height))}px`;
  return el.contains(document.elementFromPoint(x, y)) ? '' : `${key} covered`;
}).filter(Boolean);

let failed = 0;
const cr = await chromium.launch({ args: ['--mute-audio', '--enable-unsafe-swiftshader'] });
const wk = await webkit.launch().catch(() => null);

async function check(name) {
  const { defaultBrowserType, ...opts } = devices[name];
  const apple = defaultBrowserType === 'webkit' && wk;
  const lines = [];
  const ok = (good, what) => { if (!good) failed++; lines.push(`${good ? 'PASS' : 'FAIL'}  ${name} (${apple ? 'WebKit' : 'Chromium'}) ${what}`); };
  const { trader, riders, raiders, stations, save } = stage();
  const saveDir = mkdtempSync(join(tmpdir(), 'trade-'));
  writeFileSync(join(saveDir, 't.json'), save);
  const said = []; // what the host reported, shown when something fails
  const t0 = performance.now();
  const host = await startHost({ port: 0, log: (m) => said.push(`${((performance.now() - t0) / 1000).toFixed(0)}s ${m}`), dist: new URL('../dist', import.meta.url).pathname, saveDir });
  const ctx = await (apple ? wk : cr).newContext({ ...opts, deviceScaleFactor: 1 });
  try {
    const p = await ctx.newPage();
    p.setDefaultTimeout(60000);
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    // No 3D drawing: without a graphics chip a frame can take so long that the host drops the player.
    // Camera, picking and all controls still work.
    await p.addInitScript(() => { for (const f of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) WebGL2RenderingContext.prototype[f] = () => {}; });
    await p.addInitScript(() => { localStorage.setItem('aoak-prefs', JSON.stringify({ quality: 'low', muted: true })); localStorage.setItem('aoak-net-name', 'Ann'); });
    await p.goto(`http://127.0.0.1:${host.port}`);
    await p.locator('#m-lan').tap();
    await p.waitForFunction(() => window.app.net?.lobby);
    await p.evaluate(() => window.app.net.send({ t: 'load', file: 't.json' }));
    await p.waitForFunction(() => window.app.game && window.app.renderer && window.app.running);
    const frames = () => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const until = (f, arg) => p.waitForFunction(f, arg).then(() => true, () => false);
    const select = (ids) => p.evaluate((v) => { window.app.select(v); window.app.hud.dirty = true; window.app.frame(performance.now()); }, ids);
    const press = async (key) => {
      await p.evaluate((k) => { const h = window.app.hud; h.dirty = true; window.app.frame(performance.now()); h.cmdEls[h.cmds.findIndex((c) => c.key === k)].id = 'e2e-' + k; }, key);
      await p.locator('#e2e-' + key).tap();
    };
    await p.evaluate(() => window.app.net.send({ t: 'pause', on: false }));

    const { width: w, height: h } = opts.viewport;
    for (const turn of ['landscape', 'portrait']) {
      await p.setViewportSize(turn === 'portrait' ? { width: w, height: h } : { width: h, height: w });
      await select([trader]);
      await frames();
      const bad = await p.evaluate(badButtons);
      ok(!bad.length, `${turn}: all trade buttons can be tapped${bad.length ? `: ${bad.join(', ')}` : ''}`);
      // one tap switches the choice on, a second one off again
      const look = (key) => p.evaluate((k) => {
        const h = window.app.hud; h.dirty = true; window.app.frame(performance.now());
        const el = h.cmdEls[h.cmds.findIndex((c) => c.key === k)], s = getComputedStyle(el);
        return { on: el.getAttribute('aria-pressed') === 'true', frame: parseFloat(s.borderTopWidth) >= 3, tick: getComputedStyle(el, '::after').content !== 'none', caption: getComputedStyle(el.nextSibling).backgroundColor !== 'rgba(0, 0, 0, 0)' };
      }, key);
      const all = (o, v) => Object.values(o).every((x) => x === v);
      const before = await look('give-food');
      await press('give-food');
      const during = await look('give-food');
      if (SHOTS) await p.screenshot({ path: `${SHOTS}/active-${name.replace(/\W+/g, '-')}-${turn}.png` });
      await press('give-food');
      ok(all(before, false) && all(during, true) && all(await look('give-food'), false), `${turn}: an active choice has a thick frame, a tick and a marked caption, an idle one none of them`);
      if (SHOTS) await p.screenshot({ path: `${SHOTS}/trade-${name.replace(/\W+/g, '-')}-${turn}.png` });
    }

    // riders selected, trader tapped in the world
    const tapOn = async (id) => {
      await p.evaluate((i) => { const a = window.app; a.renderer.zoom = 9; a.renderer.lookAt(...a.game.epos(a.game.get(i))); }, id);
      await frames();
      const at = await p.evaluate((i) => {
        const pts = [];
        for (let x = innerWidth / 2 - 90; x < innerWidth / 2 + 90; x += 6) for (let y = innerHeight / 2 - 90; y < innerHeight / 2 + 90; y += 6) if (window.app.renderer.pickEntity(x, y)?.id === i) pts.push([x, y]);
        return pts[pts.length >> 1];
      }, id);
      if (at) await p.touchscreen.tap(...at);
      return !!at;
    };
    await select(riders);
    ok(await tapOn(trader) && await until((ids) => ids.every((i) => window.app.game.units.get(i)?.task?.k === 'guard'), riders), 'tapping the trader with riders selected starts the escort');

    await select([trader]);
    for (const key of ['give-wood', 'take-gold', 'tr-2']) await press(key);
    ok(await until((id) => { const u = window.app.game.units.get(id); return u?.ca === 200 && u.sub === 1; }, trader), 'the trader loads and leaves');
    const active = () => p.evaluate(() => { const h = window.app.hud; h.dirty = true; window.app.frame(performance.now()); return h.cmds.filter((c) => c.on).map((c) => c.key).join(); });
    const road = await active();
    await press('give-food');
    const changed = await active();
    await select(riders); await select([trader]);
    const again = await active();
    ok(road === 'tr-2,give-wood,take-gold' && changed === 'give-food,take-gold' && again === road, `the panel shows the running order, a new choice is not sent yet (${road} | ${changed} | ${again})`);
    ok(await until((ids) => ids.every((i) => { const u = window.app.game.units.get(i); return !u || u.dead !== undefined; }), raiders), 'the escort beats the raiders on the way');
    ok(await until((id) => { const u = window.app.game.units.get(id); return !u || u.dead !== undefined || (!u.task && u.ca === 0); }, trader)
      && await p.evaluate((id) => window.app.game.units.get(id)?.hp === 100, trader), 'the trader is back unharmed after one trip');
    // the riders take the train to the third station
    await select(riders);
    await press('gar');
    ok(await tapOn(stations[0]) && await until(([s, n]) => window.app.game.buildings.get(s).gar.length === n, [stations[0], riders.length]), 'Garrison and a tap on the station: the riders board');
    await select([stations[0]]);
    const badTrain = await p.evaluate(badButtons);
    ok(!badTrain.length, `all station buttons can be tapped ${badTrain.join(', ')}`);
    await press('rail');
    ok(await tapOn(stations[2]) && await until((n) => [...window.app.game.units.values()].some((u) => u.t === 'train' && u.cargo.length === n), riders.length), 'Send Train and a tap on another station: the train leaves');
    ok(await until(() => [...window.app.game.buildings.values()].filter((b) => b.t === 'rail_track').length > 3), 'the crew lays the track');
    ok(await until(([ids, s]) => { const g = window.app.game, b = g.buildings.get(s); return ids.every((i) => { const u = g.units.get(i); return !u.inside && Math.hypot(u.x - b.x, u.y - b.y) < 14; }); }, [riders, stations[2]]), 'the riders get off there');
    ok(!errors.length, `no script errors ${errors.join('; ')}`);
  } catch (e) {
    ok(false, `run: ${e.message.split('\n')[0]}`);
  }
  if (lines.some((l) => l.startsWith('FAIL'))) lines.push(`      host: ${said.join(' | ')}`);
  console.log(lines.join('\n'));
  await ctx.close();
  await host.close();
  rmSync(saveDir, { recursive: true, force: true });
}

const queue = [...wanted];
await Promise.all([1, 2, 3, 4].map(async () => { while (queue.length) await check(queue.shift()); }));
await cr.close(); await wk?.close();
console.log(failed ? `\n${failed} check(s) failed` : `\nall trade and train device checks passed (${wanted.length} devices)`);
process.exit(failed ? 1 : 0);
