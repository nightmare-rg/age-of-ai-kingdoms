// The chat in Chrome on an Android emulator or a connected device, with the real on-screen keyboard:
//   npm run build && npm run check:android     (one device in "adb devices", Playwright installed)
// DIST: another build to check, SHOTS: folder for screenshots.
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { startHost } from '../server/server.ts';
import { closedProblems, lobbyFormProblems, lobbyProblems, openLobby, openProblems, startMatch } from './chat-in-page.mjs';
const { _android } = createRequire(import.meta.url)('playwright');

const adb = (...a) => execFileSync('adb', a, { encoding: 'utf8' }).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTS = process.env.SHOTS ?? 'shots';
mkdirSync(SHOTS, { recursive: true });
let failed = 0;
const report = (what, problems) => { if (problems.length) failed++; console.log(`${problems.length ? 'FAIL' : 'PASS'}  ${what}${problems.length ? ': ' + problems.join('; ') : ''}`); };
async function until(f, what, ms = 20000) {
  for (const t0 = Date.now(); !(await f());) { if (Date.now() - t0 > ms) throw new Error('timeout: ' + what); await sleep(300); }
}

const host = await startHost({ port: 0, log: () => {}, dist: process.env.DIST ?? new URL('../dist', import.meta.url).pathname });
adb('reverse', `tcp:${host.port}`, `tcp:${host.port}`);
adb('shell', 'settings', 'put', 'secure', 'show_ime_with_hard_keyboard', '1');
adb('shell', 'settings', 'put', 'system', 'accelerometer_rotation', '0');
adb('shell', 'settings', 'put', 'system', 'user_rotation', '0');
adb('shell', 'pm', 'grant', 'com.android.chrome', 'android.permission.POST_NOTIFICATIONS'); // otherwise Chrome covers the page with a question
const [device] = await _android.devices();
console.log(`${device.model()}, Android ${adb('shell', 'getprop', 'ro.build.version.release')}, Chrome ${/versionName=(\S+)/.exec(adb('shell', 'dumpsys', 'package', 'com.android.chrome'))?.[1]}`);
const inFront = () => /mCurrentFocus=.*/.exec(adb('shell', 'dumpsys', 'window'))?.[0] ?? '';
/** A slow emulator reports its own launcher as "not responding", on top of the page: end that app, which closes the dialog. */
function closeSystemDialog() {
  const app = /Application Not Responding: ([\w.]+)/.exec(inFront())?.[1];
  if (app && app !== 'com.android.chrome') { console.log(`      closed "not responding" of ${app}`); adb('shell', 'am', 'force-stop', app); }
}
/** A finger tap by Android itself: taps from the test driver do not open the keyboard. */
async function osTap(p, selector) {
  // where the page starts on the screen: tap once without effect and compare
  const [w, h] = await p.evaluate(() => {
    // a clear layer takes the tap, so it neither presses anything below nor moves the focus
    window.tapAt = null;
    const layer = document.createElement('div');
    layer.style.cssText = 'position:fixed;inset:0;z-index:9999';
    layer.addEventListener('mousedown', (e) => e.preventDefault());
    layer.addEventListener('click', (e) => { window.tapAt = [e.clientX, e.clientY]; layer.remove(); });
    document.body.append(layer);
    return [screen.width * devicePixelRatio, screen.height * devicePixelRatio];
  });
  const probe = [Math.round(w * 0.5), Math.round(h * 0.4)];
  // repeated in case Android drops one
  await until(async () => { closeSystemDialog(); adb('shell', 'input', 'tap', ...probe.map(String)); await sleep(1000); return p.evaluate(() => !!window.tapAt); }, 'probe tap', 30000);
  const [x, y] = await p.evaluate(([px, py, sel]) => {
    const d = devicePixelRatio, r = document.querySelector(sel).getBoundingClientRect();
    return [px + (r.x + r.width / 2 - window.tapAt[0]) * d, py + (r.y + r.height / 2 - window.tapAt[1]) * d];
  }, [...probe, selector]);
  adb('shell', 'input', 'tap', String(Math.round(x)), String(Math.round(y)));
}

let ctx;
try {
  await device.shell('am force-stop com.android.chrome');
  ctx = await device.launchBrowser({ hasTouch: true });
  const p = ctx.pages()[0] ?? await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.addInitScript(() => {
    localStorage.setItem('aoak-prefs', JSON.stringify({ quality: 'low', realism: false, haze: false, muted: true }));
    // the emulator's software graphics crash on the 3D scene; the controls under test are plain HTML
    const nop = () => {};
    for (const f of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'drawRangeElements', 'generateMipmap', 'blitFramebuffer']) WebGL2RenderingContext.prototype[f] = nop;
  });
  await p.goto(`http://localhost:${host.port}`, { timeout: 90000 });
  await openLobby(p);
  let sent = 0;
  report('lobby, no keyboard', await p.evaluate(lobbyFormProblems));
  const height = await p.evaluate(() => visualViewport.height);
  const smaller = () => p.evaluate((h) => visualViewport.height < h - 100, height);
  await osTap(p, '#chat-input');
  await until(smaller, 'on-screen keyboard in the lobby');
  adb('shell', 'input', 'text', 'bigger%smap%splease');
  await sleep(2500); // keyboard animation
  console.log(`      typed in the lobby: "${await p.inputValue('#chat-input')}"`);
  await osTap(p, '#chat-form button');
  await p.waitForFunction((n) => document.querySelectorAll('#chat-list > div').length >= n, ++sent);
  await sleep(1500);
  adb('shell', 'screencap', '-p', '/sdcard/s.png');
  adb('pull', '/sdcard/s.png', `${SHOTS}/android-lobby.png`);
  const lobby = await p.evaluate(lobbyProblems, await p.evaluate(() => ({ top: visualViewport.offsetTop, bottom: visualViewport.offsetTop + visualViewport.height })));
  if (!(await smaller())) lobby.push('the keyboard closed after sending');
  report('lobby, keyboard up', lobby);
  await p.evaluate(() => document.activeElement.blur());
  await until(async () => !(await smaller()), 'keyboard closes in the lobby');
  await startMatch(p);
  const orientation = () => p.evaluate(() => (innerWidth > innerHeight ? 'landscape' : 'portrait'));
  const first = await orientation();
  for (const rotation of ['0', '1']) {
    adb('shell', 'settings', 'put', 'system', 'user_rotation', rotation);
    // the setting alone is sometimes ignored: also tell the window manager, until the page has turned
    if (rotation === '1') await until(async () => { adb('shell', 'wm', 'user-rotation', 'lock', rotation); await sleep(2000); return (await orientation()) !== first; }, 'the page turns with the device', 60000);
    await sleep(3000);
    const turn = await orientation();
    const full = await p.evaluate(() => visualViewport.height);
    const keyboardUp = async () => (await p.evaluate(() => visualViewport.height)) < full - 100;
    await osTap(p, '#chat-btn');
    await until(keyboardUp, 'on-screen keyboard');
    adb('shell', 'input', 'text', 'need%shelp%sat%sthe%sriver');
    await p.evaluate(() => window.app.net.send({ t: 'chat', text: 'A long message from another player that needs more than one line on a small screen' }));
    sent++;
    await sleep(2500); // keyboard animation
    const m = await p.evaluate(() => {
      const v = visualViewport, r = document.getElementById('chat-form').getBoundingClientRect();
      return { page: `${innerWidth}x${innerHeight}`, layout: document.documentElement.clientHeight, top: v.offsetTop, bottom: v.offsetTop + v.height, form: [r.top, r.bottom], kb: document.getElementById('chat').style.getPropertyValue('--kb'), typed: document.getElementById('chat-input').value };
    });
    console.log('      ' + JSON.stringify(m));
    adb('shell', 'screencap', '-p', '/sdcard/s.png');
    adb('pull', '/sdcard/s.png', `${SHOTS}/android-${turn}.png`);
    const problems = await p.evaluate(openProblems, { top: m.top, bottom: m.bottom });
    if (m.typed.toLowerCase() !== 'need help at the river') problems.push(`typed text arrived as "${m.typed}"`);
    report(`${turn}, keyboard up`, problems);
    await osTap(p, '#chat-form button');
    await p.waitForFunction((n) => document.querySelectorAll('#chat-list > div').length >= n, ++sent);
    await until(async () => !(await keyboardUp()), 'keyboard closes after sending');
    await sleep(1500);
    report(`${turn}, chat closed again`, await p.evaluate(closedProblems));
  }
  report('no script errors', errors);
} catch (e) {
  report('run', [e.message.split('\n').slice(0, 3).join(' ')]);
  try { console.log('      in front: ' + inFront()); } catch { /* device gone */ }
  try { adb('shell', 'screencap', '-p', '/sdcard/s.png'); adb('pull', '/sdcard/s.png', `${SHOTS}/android-fail.png`); } catch { /* device gone */ }
}
await ctx?.close().catch(() => {});
await device.close();
await host.close();
console.log(failed ? `\n${failed} check(s) failed` : '\nall Android checks passed');
process.exit(failed ? 1 : 0);
