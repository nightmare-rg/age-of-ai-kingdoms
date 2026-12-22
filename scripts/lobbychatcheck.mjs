// The chat in the multiplayer lobby with two browsers: the owner on a computer, a guest on a tablet.
//   npm run build && npm run check:lobby     (needs Playwright with Chromium, see devicecheck.mjs)
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { startHost } from '../server/server.ts';
const { chromium, devices } = createRequire(import.meta.url)('playwright');

const SHOTS = process.env.SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
let failed = 0;
const ok = (c, what) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${what}`); if (!c) failed++; };
const host = await startHost({ port: 0, log: () => {}, dist: new URL('../dist', import.meta.url).pathname });
const browser = await chromium.launch({ args: ['--mute-audio', '--enable-unsafe-swiftshader'] });
const errors = [];
async function join(name, opts) {
  const { defaultBrowserType, ...rest } = opts;
  const p = await (await browser.newContext(rest)).newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  await p.addInitScript((n) => { localStorage.setItem('aoak-prefs', JSON.stringify({ quality: 'low', muted: true })); localStorage.setItem('aoak-net-name', n); }, name);
  await p.goto(`http://127.0.0.1:${host.port}`);
  await p.locator('#m-lan').click();
  await p.waitForFunction(() => window.app.net?.lobby);
  return p;
}
const lines = (p) => p.locator('#chat-list > div').allTextContents();
const seen = (p, text) => p.waitForFunction((t) => [...document.querySelectorAll('#chat-list > div')].some((d) => d.textContent.includes(t)), text, { timeout: 5000 });

try {
  const owner = await join('Anna', { viewport: { width: 1280, height: 800 } });
  const guest = await join('Ben', devices['iPad Mini landscape']);
  await owner.waitForFunction(() => window.app.net.lobby.slots.length === 2);

  await guest.locator('#chat-input').fill('Can we play a bigger map?');
  await guest.locator('#chat-form button').tap();
  await seen(owner, 'bigger map'); await seen(guest, 'bigger map');
  const [line] = await lines(owner);
  ok(/^Ben \d\d:\d\d.* Can we play a bigger map\?$/.test(line), `the owner reads the guest's message with name and time ("${line}")`);
  ok(await guest.evaluate(() => document.activeElement?.id === 'chat-input' && document.activeElement.value === ''), 'after sending, the cursor (and a tablet keyboard) stays for the next message');

  // the owner answers and changes the map while the guest is typing
  await guest.locator('#chat-input').focus();
  await guest.keyboard.type('Isla');
  await owner.locator('#chat-input').fill('<b>Sure</b>, islands');
  await owner.locator('#chat-input').press('Enter');
  await owner.locator('#n-map').selectOption('islands');
  await guest.waitForFunction(() => document.getElementById('n-map').value === 'islands', null, { timeout: 5000 });
  await guest.keyboard.type('nds!');
  ok(await guest.locator('#chat-input').inputValue() === 'Islands!', 'a change of the map does not disturb typing');
  await seen(guest, '<b>Sure</b>, islands');
  ok((await lines(guest)).length === 2, 'the conversation stays when the lobby changes, markup stays text');
  await guest.keyboard.press('Enter');
  await seen(owner, 'Islands!');
  if (SHOTS) { await owner.screenshot({ path: `${SHOTS}/lobby-owner.png` }); await guest.screenshot({ path: `${SHOTS}/lobby-guest.png` }); }

  // into the game: same conversation, normal chat; and back
  await owner.locator('#n-map').selectOption('arabia');
  await owner.locator('#n-size').selectOption('96');
  await owner.locator('#n-start').click();
  for (const p of [owner, guest]) {
    await p.waitForFunction(() => window.app.running && window.app.renderer && window.app.game?.tickCount > 2, null, { timeout: 45000 });
    await p.evaluate(() => { window.app.renderer.render = () => {}; });
  }
  ok((await lines(guest)).length === 3 && !(await guest.locator('#chat-input').isVisible()) && await guest.locator('#bottom #chat-btn').isVisible(), 'in the game the chat is closed and still has the conversation');
  await guest.locator('#chat-btn').tap();
  await guest.locator('#chat-input').fill('Good luck');
  await guest.locator('#chat-form button').tap();
  await seen(owner, 'Good luck');
  ok(!(await guest.locator('#chat-input').isVisible()), 'in the game the chat closes after sending');
  await owner.evaluate(() => window.app.net.send({ t: 'abort' }));
  await guest.locator('#n-map').waitFor();
  ok(await guest.locator('#chat-input').isVisible() && (await lines(guest)).length === 4, 'back in the lobby the chat is open again');
  await guest.locator('#n-back').tap();
  ok(!(await guest.locator('#chat').isVisible()) && (await lines(guest)).length === 0, 'after leaving, the chat is gone');
  ok(!errors.length, `no script errors ${errors.join('; ')}`);
} catch (e) { ok(false, e.message.split('\n').slice(0, 3).join(' ')); }
await browser.close();
await host.close();
console.log(failed ? `\n${failed} check(s) failed` : '\nall lobby chat checks passed');
process.exit(failed ? 1 : 0);
