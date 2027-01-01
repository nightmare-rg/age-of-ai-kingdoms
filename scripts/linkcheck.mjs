// Fixed links (#join=<code>&name=<name>) on two tablets: one tap and both are in the same lobby.
//   npm run build && npm run check:links     (needs Playwright with Chromium and WebKit, see devicecheck.mjs)
import { createRequire } from 'node:module';
import { startHost } from '../server/server.ts';
const { chromium, webkit, devices } = createRequire(import.meta.url)('playwright');

const KEY = 'host-key-for-this-test', GUEST = 'guest-code-for-this-test';
let failed = 0;
const ok = (c, what) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${what}`); if (!c) failed++; };
for (const [engine, device] of [[chromium, 'Galaxy Tab S4 landscape'], [webkit, 'iPad Mini landscape']]) {
  const host = await startHost({ port: 0, log: () => {}, dist: new URL('../dist', import.meta.url).pathname, internet: { port: 0, key: KEY, guestCode: GUEST } });
  const browser = await engine.launch(engine === chromium ? { args: ['--mute-audio', '--enable-unsafe-swiftshader'] } : {});
  const errors = [];
  // a new context each time: a browser that remembers nothing from the last visit
  const open = async (code, name) => {
    const { defaultBrowserType, ...rest } = devices[device];
    const p = await (await browser.newContext(rest)).newPage();
    p.setDefaultTimeout(20000);
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(`http://localhost:${host.internetPort}/#join=${code}&name=${encodeURIComponent(name)}`);
    return p;
  };
  const seats = (p) => p.evaluate(() => window.app.net.lobby.slots.map((s) => s.name).join());
  try {
    const guest = await open(GUEST, 'Zoë B');
    await guest.waitForSelector('#n-name');
    ok(await guest.locator('#n-start').isDisabled() && await guest.evaluate(() => location.hash) === '', `${device}: the guest's link leads straight into the lobby, the code leaves the address bar`);
    let owner = await open(KEY, 'Anna');
    await owner.waitForSelector('#n-start:not([disabled])');
    await guest.waitForFunction(() => window.app.net.lobby.slots.length === 2);
    ok(await seats(owner) === 'Zoë B,Anna' && await seats(guest) === 'Zoë B,Anna', `${device}: both are in the same lobby, the owner can start`);
    await owner.context().close();
    owner = await open(KEY, 'Anna');
    await owner.waitForSelector('#n-start:not([disabled])');
    ok(await seats(owner) === 'Zoë B,Anna', `${device}: the owner comes back through the link without a second seat`);
    const wrong = await open('not-the-right-code', 'X');
    await wrong.waitForSelector('#j-err');
    ok(true, `${device}: a wrong link shows the form with the reason`);
    ok(!errors.length, `${device}: no script errors ${errors.join('; ')}`);
  } catch (e) { ok(false, `${device}: ${e.message.split('\n')[0]}`); }
  await browser.close();
  await host.close();
}
console.log(failed ? `\n${failed} check(s) failed` : '\nall link checks passed');
process.exit(failed ? 1 : 0);
