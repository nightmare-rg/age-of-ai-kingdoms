// Tablets and phones: is the multiplayer chat usable while the on-screen keyboard is up?
// Runs the built game (npm run build first) on emulated devices, upright and sideways:
//   npm run check:devices            all devices
//   npm run check:devices -- iPad    only devices whose name contains "iPad"
// Needs Playwright (not a project dependency): npm i --no-save playwright && npx playwright install chromium webkit
// iPads and iPhones use WebKit when it is installed, otherwise Chromium (the output says which).
//
// Browser emulation has no real keyboard, so its effect on the page is reproduced, in the two ways that exist:
//   overlay: the page keeps its size and only the visible part (visualViewport) shrinks: Safari, Chrome on Android
//   resize:  the whole page gets shorter: Firefox and older browsers on Android
// The keyboard is taller here than on most real devices, and the browser does not scroll to help.
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { startHost } from '../server/server.ts';
const { chromium, webkit, devices } = createRequire(import.meta.url)('playwright');

const DEVICES = ['iPad Mini', 'iPad (gen 7)', 'iPad (gen 11)', 'iPad Pro 11', 'Galaxy Tab S4', 'Galaxy Tab S9', 'Nexus 7', 'Nexus 10', 'iPhone 13', 'Pixel 7'];
const KEYBOARD = { portrait: 0.42, landscape: 0.55 }; // share of the screen height
const SHOTS = process.env.SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const wanted = DEVICES.filter((d) => d.includes(process.argv[2] ?? ''));
if (!wanted.length) throw new Error('no such device');

let failed = 0;
const args = ['--mute-audio', '--enable-unsafe-swiftshader'];
const cr = await chromium.launch({ args });
const wk = await webkit.launch().catch(() => null);

/** In the page: a stand-in for visualViewport whose height the test controls. */
const fakeViewport = () => {
  const vv = new EventTarget();
  let kb = 0;
  Object.defineProperties(vv, {
    width: { get: () => innerWidth }, height: { get: () => innerHeight - kb }, scale: { value: 1 },
    offsetTop: { value: 0 }, offsetLeft: { value: 0 }, pageTop: { value: 0 }, pageLeft: { value: 0 },
  });
  Object.defineProperty(window, 'visualViewport', { value: vv });
  window.setKeyboard = (h) => {
    kb = h;
    vv.dispatchEvent(new Event('resize'));
    let el = document.getElementById('fake-kb');
    if (!el) { el = document.createElement('div'); el.id = 'fake-kb'; el.textContent = 'keyboard'; document.body.append(el); }
    el.style.cssText = `position:fixed;left:0;right:0;bottom:0;height:${h}px;z-index:999;background:#9aa0a8;color:#333;font:20px sans-serif;display:${h ? 'grid' : 'none'};place-items:center`;
  };
  localStorage.setItem('aoak-prefs', JSON.stringify({ quality: 'low', muted: true }));
};

/** In the page: problems with the open chat, given the height that is really visible. */
const openProblems = (visible) => {
  const out = [];
  const top = document.getElementById('topbar').getBoundingClientRect().bottom;
  const last = document.querySelector('#chat-list > div:last-child');
  for (const [name, el] of [['input', document.getElementById('chat-input')], ['send button', document.querySelector('#chat-form button')], ['newest message', last]]) {
    const r = el.getBoundingClientRect();
    if (r.bottom > visible + 0.5) out.push(`${name} is ${Math.round(r.bottom - visible)}px behind the keyboard`);
    if (r.top < top - 0.5 || r.left < 0 || r.right > innerWidth) out.push(`${name} leaves the screen or is under the top bar`);
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    if (!el.contains(hit)) out.push(`${name} is covered by ${hit?.id || hit?.className || hit?.tagName}`);
  }
  const list = document.getElementById('chat-list').getBoundingClientRect();
  if (list.top < top - 0.5) out.push('message list runs under the top bar');
  if (document.activeElement?.id !== 'chat-input') out.push('input lost the focus');
  return out;
};

/** In the page: does the closed chat overlap or hide any other control? */
const closedProblems = () => {
  const out = [];
  const box = (el) => el.getBoundingClientRect();
  const parts = [...document.querySelectorAll('#chat-btn, #chat-list')].map(box);
  for (const sel of ['#topbar', '#minimap-wrap', '#info', '#cmds', '#sidebtns']) {
    const b = box(document.querySelector(sel));
    if (b.width && parts.some((a) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5)) out.push(`closed chat overlaps ${sel}`);
  }
  const r = box(document.getElementById('chat-btn'));
  if (!document.getElementById('chat-btn').contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))) out.push('chat button is covered');
  return out;
};

async function check(name) {
  const { defaultBrowserType, ...opts } = devices[name];
  const apple = defaultBrowserType === 'webkit';
  const engine = apple && wk ? 'WebKit' : 'Chromium';
  const lines = [];
  const report = (what, problems) => { if (problems.length) failed++; lines.push(`${problems.length ? 'FAIL' : 'PASS'}  ${name} (${engine}) ${what}${problems.length ? ': ' + problems.join('; ') : ''}`); };
  const host = await startHost({ port: 0, log: () => {}, dist: new URL('../dist', import.meta.url).pathname });
  const ctx = await (apple && wk ? wk : cr).newContext({ ...opts, deviceScaleFactor: 1 });
  try {
    const p = await ctx.newPage();
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.addInitScript(fakeViewport);
    await p.goto(`http://127.0.0.1:${host.port}`);
    await p.locator('#m-lan').tap();
    await p.waitForFunction(() => window.app.net?.lobby?.slots.length === 1);
    await p.evaluate(() => { window.app.net.send({ t: 'addAi' }); window.app.net.send({ t: 'rules', patch: { mapSize: 96 } }); });
    await p.waitForFunction(() => window.app.net.lobby.slots.length === 2);
    await p.evaluate(() => window.app.net.send({ t: 'start' }));
    await p.waitForFunction(() => window.app.running && window.app.renderer && window.app.game?.tickCount > 2, null, { timeout: 90000 });
    // no 3D drawing from here on (slow without a graphics chip, and only the controls matter);
    // the busiest dock: villagers selected
    await p.evaluate(() => { const { app } = window; app.renderer.render = () => {}; const g = app.game; app.select([...g.units.values()].filter((u) => u.o === g.human && u.t === 'villager').map((u) => u.id)); });
    const { width: w, height: h } = opts.viewport;
    let sent = 0;
    const settle = () => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const count = (n) => p.waitForFunction((k) => document.querySelectorAll('#chat-list > div').length >= k, n);
    for (const turn of ['portrait', 'landscape']) {
      const size = turn === 'portrait' ? { width: w, height: h } : { width: h, height: w };
      const kb = Math.round(size.height * KEYBOARD[turn]);
      for (const mode of apple ? ['overlay'] : ['overlay', 'resize']) {
        await p.setViewportSize(size);
        await settle();
        await p.locator('#chat-btn').tap();
        if (mode === 'overlay') await p.evaluate((k) => window.setKeyboard(k), kb);
        else await p.setViewportSize({ width: size.width, height: size.height - kb });
        await p.locator('#chat-input').fill('Need help at the river, bring knights and rams please');
        // a message arrives while typing
        await p.evaluate(() => window.app.net.send({ t: 'chat', text: 'A long message from another player that needs more than one line on a small screen' }));
        await count(++sent);
        await settle();
        const problems = await p.evaluate(openProblems, size.height - kb);
        if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name.replace(/\W+/g, '-')}-${turn}-${mode}.png` });
        // send by touch while the keyboard is up
        if (problems.length) await p.evaluate(() => document.getElementById('chat-form').requestSubmit());
        else await p.locator('#chat-form button').tap();
        await count(++sent);
        report(`${turn}, keyboard ${mode} ${kb}px`, problems);
        if (mode === 'overlay') await p.evaluate(() => window.setKeyboard(0));
        else await p.setViewportSize(size);
        await settle();
        report(`${turn}, chat closed again`, await p.evaluate(closedProblems));
        await p.waitForTimeout(1300); // stay below the host's flood limit
      }
    }
    report('no script errors', errors);
  } catch (e) {
    report('run', [e.message.split('\n')[0]]);
  }
  console.log(lines.join('\n'));
  await ctx.close();
  await host.close();
}

const queue = [...wanted];
await Promise.all([1, 2, 3, 4].map(async () => { while (queue.length) await check(queue.shift()); }));
await cr.close(); await wk?.close();
console.log(failed ? `\n${failed} check(s) failed` : `\nall device checks passed (${wanted.length} devices)`);
process.exit(failed ? 1 : 0);
