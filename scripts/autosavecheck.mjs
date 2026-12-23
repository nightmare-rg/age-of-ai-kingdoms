// Single player on the LAN host: does a game survive a browser that forgets everything (like the one for children on Fire tablets)?
// Runs the built game (npm run build first) in Chromium and, when installed, WebKit:  npm run check:autosave
// Needs Playwright (not a project dependency): npm i --no-save playwright && npx playwright install chromium webkit
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startHost } from '../server/server.ts';
const { chromium, webkit } = createRequire(import.meta.url)('playwright');

async function check(browser) {
  const saveDir = mkdtempSync(join(tmpdir(), 'kingdoms-solo-'));
  const host = await startHost({ port: 0, internet: { port: 0 }, log: () => {}, saveDir, dist: new URL('../dist', import.meta.url).pathname });
  const lan = `http://127.0.0.1:${host.port}`, solo = `${lan}/mp/solo`;
  const problems = [];
  /** A device with empty storage. */
  const open = async (userAgent, storage = true) => {
    const ctx = await browser.newContext({ viewport: { width: 1000, height: 600 }, userAgent });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => problems.push(e.message));
    p.on('dialog', (d) => { problems.push(d.message()); void d.accept(); });
    await p.addInitScript((works) => {
      if (works) localStorage.setItem('aoak-prefs', JSON.stringify({ quality: 'low', realism: false, muted: true }));
      else Storage.prototype.setItem = () => { throw new Error('no storage'); };
    }, storage);
    await p.goto(lan);
    await p.locator('#m-lan').waitFor(); // the page knows its host
    return p;
  };
  // no 3D drawing once a game runs: slow without a graphics chip
  const running = async (p) => {
    await p.waitForFunction(() => window.app.running && window.app.game, null, { timeout: 60000 });
    await p.evaluate(() => { window.app.renderer.render = () => {}; });
  };
  const newGame = async (p) => { await p.locator('#m-new').click(); await p.locator('#s-start').click(); await running(p); return p.evaluate(() => window.app.game.settings.seed); };
  /** Play some minutes, then let the one-minute timer fire. */
  const play = async (p, min) => {
    const put = p.waitForResponse((r) => r.request().method() === 'PUT', { timeout: 30000 });
    const t = await p.evaluate((m) => { const { app } = window; app.game.ais = []; for (let i = 0; i < m * 600; i++) app.game.tick(); app.autosaveT = 61; return app.game.time; }, min);
    assert.equal((await put).status(), 204);
    return t;
  };
  const list = async () => (await fetch(solo)).json();
  try {
    const KID = 'Fire tablet', DAD = 'Laptop';
    // 1. a browser without any storage plays, and comes back after a reload with nothing left
    const kid = await open(KID, false);
    assert.ok(!(await kid.locator('#m-continue').isVisible()), 'nothing to continue yet');
    const seed = await newGame(kid);
    const t = await play(kid, 6);
    await kid.reload();
    await kid.locator('#m-continue').click();
    await running(kid);
    const back = await kid.evaluate(() => ({ seed: window.app.game.settings.seed, time: window.app.game.time }));
    assert.equal(back.seed, seed, 'the same game');
    assert.ok(back.time >= t, `nothing is lost (${back.time}, before ${t})`);

    // 2. a new game leaves the old one alone, both are in the list
    for (let i = 0; i < 3; i++) { // each reload saves once more while the page closes
      await kid.reload();
      await kid.locator('#m-continue').click();
      await running(kid);
    }
    await kid.reload();
    await kid.locator('#m-continue').waitFor();
    const second = await newGame(kid);
    await play(kid, 1);
    assert.deepEqual((await list()).map((s) => s.id), [second, seed]);

    // 3. another device is not offered the child's game as its own, but can load it
    const dad = await open(DAD);
    await dad.locator('#m-load').click();
    await dad.locator(`[data-solo="${seed}"]`).waitFor();
    await dad.locator('#ld-back').click();
    assert.ok(!(await dad.locator('#m-continue').isVisible()), 'no foreign game under Continue');
    await dad.locator('#m-load').click();
    await dad.locator(`[data-solo="${seed}"]`).click();
    await running(dad);
    assert.equal(await dad.evaluate(() => window.app.game.settings.seed), seed);

    // 4. a finished game disappears
    const del = dad.waitForResponse((r) => r.request().method() === 'DELETE');
    await dad.evaluate(() => { window.app.game.over = true; });
    await del;
    assert.deepEqual((await list()).map((s) => s.id), [second]);

    // 5. the host keeps the newest 20, refuses rubbish, and the internet port knows nothing of it
    const put = (id, body) => fetch(`${solo}/${id}`, { method: 'PUT', body }).then((r) => r.status);
    assert.equal(await put(1, 'x'), 400);
    assert.equal(await put('..%2f..%2fx', '{}\n{}'), 404);
    for (let i = 1; i <= 21; i++) assert.equal(await put(i, '{}\n{}'), 204);
    assert.equal((await list()).length, 20);
    assert.equal((await fetch(`http://127.0.0.1:${host.internetPort}/mp/solo`)).status, 404);

    // 6. a browser keeps the big graphics files and only asks whether they changed
    const file = `${lan}/realism/daylight.hdr`, etag = (await fetch(file)).headers.get('etag');
    const ask = (tag) => fetch(file, { headers: { 'if-none-match': tag } });
    const same = await ask(etag);
    assert.equal(same.status, 304);
    assert.equal((await same.arrayBuffer()).byteLength, 0);
    assert.equal((await ask(`W/${etag}`)).status, 304, 'a proxy may weaken the tag');
    assert.equal((await ask('"older"')).status, 200);
    assert.deepEqual(problems, []);
  } finally {
    await host.close();
    rmSync(saveDir, { recursive: true, force: true });
  }
}

const browsers = [['Chromium', await chromium.launch({ args: ['--mute-audio', '--enable-unsafe-swiftshader'] })]];
const wk = await webkit.launch().catch(() => null);
if (wk) browsers.push(['WebKit', wk]); else console.log('WebKit is not installed, skipped');
const results = await Promise.allSettled(browsers.map(([, b]) => check(b)));
results.forEach((r, i) => console.log(r.status === 'fulfilled' ? `PASS  ${browsers[i][0]}` : `FAIL  ${browsers[i][0]}: ${r.reason.stack}`));
process.exit(results.some((r) => r.status === 'rejected') ? 1 : 0);
