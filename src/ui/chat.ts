// Chat of multiplayer games. In the game, messages sit at the bottom left for two minutes, then fade;
// opening the chat (Enter or the button) shows the whole conversation again.
// In the lobby the same chat stays open below the form, and the conversation goes on in the game.

import { PLAYER_COLORS } from '../data/defs';
import type { App } from './app';
import { ICON } from './icons';

const VISIBLE_MS = 120_000;
const KEEP = 100;

export class Chat {
  private el = document.createElement('div');
  private list: HTMLElement;
  private input: HTMLInputElement;
  private inLobby = false;

  constructor(private app: App, private parent: HTMLElement) {
    this.el.id = 'chat';
    this.el.className = 'hidden';
    this.el.innerHTML = `<div id="chat-list" role="log"></div>
      <button class="side" id="chat-btn" title="Chat (Enter)">${ICON.chat}</button>
      <form id="chat-form"><input type="text" id="chat-input" maxlength="120" placeholder="Message to all players" autocomplete="off" enterkeyhint="send"><button class="btn small">Send</button></form>`;
    parent.prepend(this.el);
    this.list = this.el.querySelector('#chat-list')!;
    this.input = this.el.querySelector('#chat-input')!;
    this.el.querySelector('#chat-btn')!.addEventListener('click', () => this.open());
    this.el.querySelector('form')!.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = this.input.value.trim();
      if (text) this.app.net?.send({ t: 'chat', text });
      if (this.inLobby) { this.input.value = ''; this.input.focus(); } else this.close();
    });
    this.input.addEventListener('keydown', (e) => {
      e.stopPropagation(); // no game hotkeys while typing
      if (e.key === 'Escape') this.close();
    });
    // Safari and Chrome on Android put the keyboard over the page: keep the open chat above it
    const vv = window.visualViewport;
    let last = '';
    const lift = () => {
      const kb = `${Math.max(0, document.documentElement.clientHeight - vv!.offsetTop - vv!.height)}px`;
      if (last === (last = kb + vv!.height)) return; // nothing moved: leave a scrolled history alone
      this.el.style.setProperty('--kb', kb);
      this.el.classList.toggle('kb', vv!.height < document.documentElement.clientHeight - 100);
      this.el.style.setProperty('--vis', `${vv!.height}px`);
      this.toEnd();
    };
    vv?.addEventListener('resize', lift);
    vv?.addEventListener('scroll', lift);
    // Chrome on Android sometimes moves the visible part without an event: look again while typing
    let timer = 0;
    this.input.addEventListener('focus', () => { clearInterval(timer); if (vv) timer = window.setInterval(lift, 250); });
    this.input.addEventListener('blur', () => clearInterval(timer));
  }

  show(on: boolean, lobby = false) {
    if (lobby !== this.inLobby) {
      this.inLobby = lobby;
      this.el.classList.toggle('lobby', lobby);
      // outside the lobby form, which is rebuilt on every change: typing goes on undisturbed
      (lobby ? document.body : this.parent).prepend(this.el);
      this.close();
    }
    document.body.classList.toggle('lobby-chat', on && lobby);
    this.el.classList.toggle('hidden', !on);
    if (!on) this.close();
  }

  open() {
    this.el.classList.add('open');
    this.toEnd();
    this.input.focus();
  }

  close() {
    this.el.classList.toggle('open', this.inLobby);
    this.input.value = '';
    this.input.blur();
    this.toEnd();
  }

  clear() { this.list.innerHTML = ''; }

  /** `color`: lobby colour of the sender, `at`: when the host received the message (ms). */
  add(from: string, color: number, text: string, at: number) {
    const line = document.createElement('div');
    const name = document.createElement('b');
    const time = document.createElement('time');
    name.textContent = from;
    name.style.color = PLAYER_COLORS[color];
    time.textContent = new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    line.append(name, ' ', time, ' ', text); // text nodes only: markup in a message stays text
    this.list.append(line);
    while (this.list.children.length > KEEP) this.list.firstChild!.remove();
    this.toEnd();
    setTimeout(() => line.classList.add('old'), VISIBLE_MS);
  }

  private toEnd() { this.list.scrollTop = this.list.scrollHeight; }
}
