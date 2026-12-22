// In-game chat of multiplayer games: messages sit at the bottom left for two minutes, then fade.
// Opening the chat (Enter or the button) shows the whole conversation again.

import type { App } from './app';
import { ICON } from './icons';

const VISIBLE_MS = 120_000;
const KEEP = 100;

export class Chat {
  private el = document.createElement('div');
  private list: HTMLElement;
  private input: HTMLInputElement;

  constructor(private app: App, parent: HTMLElement) {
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
      this.close();
    });
    this.input.addEventListener('keydown', (e) => {
      e.stopPropagation(); // no game hotkeys while typing
      if (e.key === 'Escape') this.close();
    });
    // Safari and Chrome on Android put the keyboard over the page: keep the open chat above it
    const vv = window.visualViewport;
    const lift = () => {
      this.el.style.setProperty('--kb', `${Math.max(0, document.documentElement.clientHeight - vv!.offsetTop - vv!.height)}px`);
      this.toEnd();
    };
    vv?.addEventListener('resize', lift);
    vv?.addEventListener('scroll', lift);
  }

  show(on: boolean) {
    this.el.classList.toggle('hidden', !on);
    if (!on) this.close();
  }

  open() {
    this.el.classList.add('open');
    this.toEnd();
    this.input.focus();
  }

  close() {
    this.el.classList.remove('open');
    this.input.value = '';
    this.input.blur();
    this.toEnd();
  }

  clear() { this.list.innerHTML = ''; }

  /** `o`: player id of the sender, `at`: when the host received the message (ms). */
  add(o: number, text: string, at: number) {
    const p = this.app.game?.players[o];
    if (!p) return;
    const line = document.createElement('div');
    const name = document.createElement('b');
    const time = document.createElement('time');
    name.textContent = p.name;
    name.style.color = p.color;
    time.textContent = new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    line.append(name, ' ', time, ' ', text); // text nodes only: markup in a message stays text
    this.list.append(line);
    while (this.list.children.length > KEEP) this.list.firstChild!.remove();
    this.toEnd();
    setTimeout(() => line.classList.add('old'), VISIBLE_MS);
  }

  private toEnd() { this.list.scrollTop = this.list.scrollHeight; }
}
