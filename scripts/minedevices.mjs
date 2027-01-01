// Naval mines on tablets and phones: lays mines by touch, upright and sideways, against a real host.
// Then a villager repairs a ram: by tapping it and with the Repair command.
//   npm run build && npm run check:minedevices [-- iPad]
// Needs Playwright (not a project dependency), see devicecheck.mjs.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startHost } from '../server/server.ts';
import { AIController } from '../src/sim/ai.ts';
import { Game } from '../src/sim/game.ts';
import { nearestFree } from '../src/sim/grid.ts';
const { chromium, webkit, devices } = createRequire(import.meta.url)('playwright');

const DEVICES = ['iPad Mini', 'iPad (gen 7)', 'iPad (gen 11)', 'iPad Pro 11', 'Galaxy Tab S4', 'Galaxy Tab S9', 'Nexus 7', 'Nexus 10', 'iPhone 13', 'Pixel 7'];
const SHOTS = process.env.SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const wanted = DEVICES.filter((d) => d.includes(process.argv[2] ?? ''));
if (!wanted.length) throw new Error('no such device');

AIController.prototype.tick = () => {}; // the computer player stands still

/** A saved game: Ann with two Ironclads and a mine in the water, and a frigate of Eve on its way right into it. */
function stage() {
  const players = ['Ann', 'Eve'].map((name, i) => ({ civ: ['franks', 'teutons'][i], human: i === 0, team: i + 1, diff: 0, color: i + 1, name }));
  const rules = { mapType: 'islands', mapSize: 96, startRes: 'high', startAge: 6, popCap: 200, victory: 'conquest', reveal: 'all', speed: 3 };
  const g = new Game({ ...rules, seed: 42, multiplayer: true, players });
  const S = g.grid.size, R = 9;
  const open = (x, y) => { for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) if (!g.grid.inb(x + i, y + j) || !g.grid.waterOk((y + j) * S + x + i)) return false; return true; };
  let sea;
  for (let y = R; y < S - R && !sea; y++) for (let x = R; x < S - R && !sea; x++) if (open(x, y)) sea = [x + 0.5, y + 0.5];
  const [x, y] = sea;
  g.players[1].techs.push('naval_mines');
  const ships = [0, 1].map((i) => g.spawnUnit('ironclad_ship', 1, x - 7, y - 1 + i * 2).id);
  for (const id of ships) g.units.get(id).stance = 3;
  g.mines.set(g.nextId, { id: g.nextId++, o: 1, x: x + 1, y: y - 6, at: 0 });
  const tc = [...g.buildings.values()].find((b) => b.o === 1 && b.t === 'town_center');
  const spot = (dx) => nearestFree(g.grid, tc.x + dx, tc.y + 7, false, 6);
  const ram = g.spawnUnit('battering_ram', 1, ...spot(0)), vil = g.spawnUnit('villager', 1, ...spot(4));
  ram.hp = 20;
  const raider = g.spawnUnit('frigate', 2, x + 7, y - 6);
  raider.stance = 3;
  raider.task = { k: 'move', x: x + 1, y: y - 6 };
  const slots = players.map((p, i) => ({ kind: p.human ? 'human' : 'ai', name: p.name, civ: p.civ, team: p.team, color: p.color, diff: 0, token: `x${i}` }));
  return { sea, ships, raider: raider.id, hp: raider.hp, ram: ram.id, vil: vil.id, save: JSON.stringify({ v: 1, name: 'Mines', t: Date.now(), rules, slotPlayer: [1, 2], data: g.save(), slots }) };
}

let failed = 0;
const cr = await chromium.launch({ args: ['--mute-audio', '--enable-unsafe-swiftshader'] });
const wk = await webkit.launch().catch(() => null);

async function check(name) {
  const { defaultBrowserType, ...opts } = devices[name];
  const apple = defaultBrowserType === 'webkit' && wk;
  const lines = [];
  const ok = (good, what) => { if (!good) failed++; lines.push(`${good ? 'PASS' : 'FAIL'}  ${name} (${apple ? 'WebKit' : 'Chromium'}) ${what}`); };
  const { sea, ships, raider, hp, ram, vil, save } = stage();
  const saveDir = mkdtempSync(join(tmpdir(), 'mines-'));
  writeFileSync(join(saveDir, 'm.json'), save);
  const host = await startHost({ port: 0, log: () => {}, dist: new URL('../dist', import.meta.url).pathname, saveDir });
  const ctx = await (apple ? wk : cr).newContext({ ...opts, deviceScaleFactor: 1 });
  try {
    const p = await ctx.newPage();
    p.setDefaultTimeout(20000);
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    // no 3D drawing, see tradedevices.mjs
    await p.addInitScript(() => { for (const f of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) WebGL2RenderingContext.prototype[f] = () => {}; });
    await p.addInitScript(() => { localStorage.setItem('aoak-prefs', JSON.stringify({ quality: 'low', muted: true })); localStorage.setItem('aoak-net-name', 'Ann'); });
    await p.goto(`http://127.0.0.1:${host.port}`);
    await p.locator('#m-lan').tap();
    await p.waitForFunction(() => window.app.net?.lobby);
    await p.evaluate(() => window.app.net.send({ t: 'load', file: 'm.json' }));
    await p.waitForFunction(() => window.app.game && window.app.renderer && window.app.running);
    const until = (f, arg) => p.waitForFunction(f, arg).then(() => true, () => false);
    ok(await p.evaluate(() => window.app.game.mines.size) === 1, 'the saved mine is there');
    await p.evaluate(() => window.app.net.send({ t: 'pause', on: false }));
    ok(await until(([id, full]) => { const a = window.app.game, u = a.units.get(id); return a.mines.size === 0 && u.hp < full && u.hp > 0; }, [raider, hp]), 'the enemy frigate sets it off and is damaged');

    const { width: w, height: h } = opts.viewport;
    let laid = 0;
    for (const turn of ['landscape', 'portrait']) {
      await p.setViewportSize(turn === 'portrait' ? { width: w, height: h } : { width: h, height: w });
      await p.evaluate((ids) => { const a = window.app; a.select(ids); a.hud.dirty = true; a.frame(performance.now()); }, ships);
      const button = () => p.evaluate(() => { const h = window.app.hud, el = h.cmdEls[h.cmds.findIndex((c) => c.key === 'mine')]; el.id = 'e2e-mine'; const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) && Math.min(r.width, r.height); });
      ok(await button() >= 32, `${turn}: Lay Mines is in reach and big enough to tap`);
      if (SHOTS) await p.screenshot({ path: `${SHOTS}/mines-${name.replace(/\W+/g, '-')}-${turn}.png` });
      await button(); // the buttons may have been redrawn since
      await p.locator('#e2e-mine').tap();
      for (const dx of [-2, 2]) {
        const at = await p.evaluate(([x, y]) => { const a = window.app; a.renderer.zoom = 9; a.renderer.lookAt(x, y); a.frame(performance.now()); return a.renderer.toScreen(x, y, a.game.grid.h(x, y)); }, [sea[0] + dx, sea[1] + laid]);
        await p.touchscreen.tap(at.x, at.y);
        laid++;
      }
      await p.locator('#mb-no').tap();
      ok(await until((n) => window.app.game.mines.size === n, laid), `${turn}: two taps on the water, two more mines`);
      ok(await p.evaluate(() => window.app.mode.k) === 'normal', `${turn}: ✕ ends laying`);
    }
    for (const how of ['tap', 'Repair command', 'right-click']) {
      await p.evaluate((id) => { const a = window.app; a.game.cmdStop(a.game.human, [id]); }, vil);
      await until((id) => !window.app.game.units.get(id).task, vil);
      await p.evaluate((id) => { const a = window.app; a.select([id]); a.hud.dirty = true; a.frame(performance.now()); }, vil);
      if (how === 'Repair command') {
        await p.evaluate(() => { const h = window.app.hud; h.cmdEls[h.cmds.findIndex((c) => c.key === 'repair')].id = 'e2e-repair'; });
        await p.locator('#e2e-repair').tap();
      }
      const at = await p.evaluate((id) => { const a = window.app, u = a.game.units.get(id); a.renderer.zoom = 9; a.renderer.lookAt(u.x, u.y); a.frame(performance.now()); return a.renderer.toScreen(u.x, u.y, a.game.grid.h(u.x, u.y) + 0.3); }, ram);
      if (how === 'right-click') await p.mouse.click(at.x, at.y, { button: 'right' });
      else await p.touchscreen.tap(at.x, at.y);
      ok(await until(([v, id]) => { const t = window.app.game.units.get(v).task; return t?.k === 'repair' && t.id === id; }, [vil, ram]), `${how}: the villager goes to repair the ram`);
    }
    ok(await until((id) => window.app.game.units.get(id).hp > 25, ram), 'the ram gets better');
    ok(!errors.length, `no script errors ${errors.join('; ')}`);
  } catch (e) {
    ok(false, `run: ${e.message.split('\n')[0]}`);
  }
  console.log(lines.join('\n'));
  await ctx.close();
  await host.close();
  rmSync(saveDir, { recursive: true, force: true });
}

const queue = [...wanted];
await Promise.all([1, 2, 3, 4].map(async () => { while (queue.length) await check(queue.shift()); }));
await cr.close(); await wk?.close();
console.log(failed ? `\n${failed} check(s) failed` : `\nall naval mine device checks passed (${wanted.length} devices)`);
process.exit(failed ? 1 : 0);
