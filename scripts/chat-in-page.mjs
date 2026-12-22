// Shared by devicecheck.mjs and androidcheck.mjs: open the lobby, start a match and look for hidden or covered chat controls.

export async function openLobby(p) {
  await p.locator('#m-lan').tap();
  await p.waitForFunction(() => window.app.net?.lobby?.slots.length === 1);
}

/** From the lobby into a running match against one AI, with the villagers selected. */
export async function startMatch(p) {
  await p.evaluate(() => { window.app.net.send({ t: 'addAi' }); window.app.net.send({ t: 'rules', patch: { mapSize: 96 } }); });
  await p.waitForFunction(() => window.app.net.lobby.slots.length === 2);
  await p.evaluate(() => window.app.net.send({ t: 'start' }));
  await p.waitForFunction(() => window.app.running && window.app.renderer && window.app.game?.tickCount > 2, null, { timeout: 90000 });
  // no 3D drawing from here on (slow without a graphics chip, and only the controls matter);
  // the busiest dock: villagers selected
  await p.evaluate(() => { const { app } = window; app.renderer.render = () => {}; const g = app.game; app.select([...g.units.values()].filter((u) => u.o === g.human && u.t === 'villager').map((u) => u.id)); });
}

/** In the page: problems with the open chat, given the part of the page that is really visible. */
export const openProblems = (visible) => {
  const out = [];
  const top = Math.max(visible.top, document.getElementById('topbar').getBoundingClientRect().bottom);
  const last = document.querySelector('#chat-list > div:last-child');
  for (const [name, el] of [['input', document.getElementById('chat-input')], ['send button', document.querySelector('#chat-form button')], ['newest message', last]]) {
    const r = el.getBoundingClientRect();
    if (r.bottom > visible.bottom + 0.5) out.push(`${name} is ${Math.round(r.bottom - visible.bottom)}px behind the keyboard`);
    if (r.top < top - 0.5 || r.left < 0 || r.right > innerWidth) out.push(`${name} leaves the screen or is under the top bar`);
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    if (!el.contains(hit)) out.push(`${name} is covered by ${hit?.id || hit?.className || hit?.tagName}`);
  }
  const list = document.getElementById('chat-list').getBoundingClientRect();
  if (list.top < top - 0.5) out.push('message list runs under the top bar');
  if (document.activeElement?.id !== 'chat-input') out.push('input lost the focus');
  return out;
};

/** In the page: problems with the chat in the lobby, given the part of the page that is really visible. */
export const lobbyProblems = (visible) => {
  const out = [];
  for (const [name, el] of [['input', document.getElementById('chat-input')], ['send button', document.querySelector('#chat-form button')], ['newest message', document.querySelector('#chat-list > div:last-child')]]) {
    const r = el.getBoundingClientRect();
    if (r.bottom > visible.bottom + 0.5) out.push(`${name} is ${Math.round(r.bottom - visible.bottom)}px behind the keyboard`);
    if (r.top < visible.top - 0.5 || r.left < 0 || r.right > innerWidth) out.push(`${name} leaves the screen`);
    if (!el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))) out.push(`${name} is covered`);
  }
  return out;
};

/** In the page, no keyboard: the chat leaves the lobby form alone, down to its last button. */
export const lobbyFormProblems = () => {
  const out = [];
  const card = document.querySelector('.screen .card'), start = document.getElementById('n-start');
  if (card.getBoundingClientRect().bottom > document.getElementById('chat').getBoundingClientRect().top + 0.5) out.push('chat overlaps the lobby form');
  if (card.clientHeight < 150) out.push(`only ${card.clientHeight}px left for the lobby form`);
  start.scrollIntoView();
  const r = start.getBoundingClientRect();
  if (!start.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))) out.push('start button is covered');
  card.scrollTop = 0;
  return out;
};

/** In the page: does the closed chat overlap or hide any other control? */
export const closedProblems = () => {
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
