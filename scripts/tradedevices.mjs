// Traders on tablets and phones: plays a trade with an escort by touch, upright and sideways, against a real host.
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
  const market = (o) => {
    const tc = [...g.buildings.values()].find((b) => b.o === o && b.t === 'town_center');
    for (let r = 5; r < 45; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) === r && g.canPlace(o, 'market', tc.x + dx, tc.y + dy, false)) return g.addBuilding('market', o, tc.x + dx, tc.y + dy, true);
    }
  };
  g.players[1].techs.push('merchants');
  const [x, y] = g.bcenter(market(1)), [bx, by] = g.bcenter(market(2));
  const trader = g.spawnUnit('trade_cart', 1, x, y + 3).id;
  const riders = [0, 1, 2, 3].map((i) => g.spawnUnit('knight', 1, x - 3 + i * 1.4, y + 6).id);
  // halfway, out of reach of both towns
  const raiders = [0, 1].map((i) => g.spawnUnit('champion', 3, (x + bx) / 2 + i, (y + by) / 2).id);
  const slots = players.map((p, i) => ({ kind: p.human ? 'human' : 'ai', name: p.name, civ: p.civ, team: p.team, color: p.color, diff: 0, token: `x${i}` }));
  return { trader, riders, raiders, save: JSON.stringify({ v: 1, name: 'Trade', t: Date.now(), rules, slotPlayer: [1, 2, 3], data: g.save(), slots }) };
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
  const { trader, riders, raiders, save } = stage();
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
      if (SHOTS) await p.screenshot({ path: `${SHOTS}/trade-${name.replace(/\W+/g, '-')}-${turn}.png` });
    }

    // riders selected, trader tapped in the world
    await p.evaluate((id) => { const a = window.app, u = a.game.units.get(id); a.renderer.zoom = 9; a.renderer.lookAt(u.x, u.y); }, trader);
    await select(riders);
    await frames();
    const at = await p.evaluate((id) => {
      const pts = [];
      for (let x = innerWidth / 2 - 90; x < innerWidth / 2 + 90; x += 6) for (let y = innerHeight / 2 - 90; y < innerHeight / 2 + 90; y += 6) if (window.app.renderer.pickEntity(x, y)?.id === id) pts.push([x, y]);
      return pts[pts.length >> 1];
    }, trader);
    if (at) await p.touchscreen.tap(...at);
    ok(at && await until((ids) => ids.every((i) => window.app.game.units.get(i)?.task?.k === 'guard'), riders), 'tapping the trader with riders selected starts the escort');

    await select([trader]);
    for (const key of ['give-wood', 'take-gold', 'tr-2']) await press(key);
    ok(await until((id) => { const u = window.app.game.units.get(id); return u?.ca === 200 && u.sub === 1; }, trader), 'the trader loads and leaves');
    ok(await until((ids) => ids.every((i) => { const u = window.app.game.units.get(i); return !u || u.dead !== undefined; }), raiders), 'the escort beats the raiders on the way');
    ok(await until((id) => { const u = window.app.game.units.get(id); return !u || u.dead !== undefined || (!u.task && u.ca === 0); }, trader)
      && await p.evaluate((id) => window.app.game.units.get(id)?.hp === 100, trader), 'the trader is back unharmed after one trip');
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
console.log(failed ? `\n${failed} check(s) failed` : `\nall trade device checks passed (${wanted.length} devices)`);
process.exit(failed ? 1 : 0);
