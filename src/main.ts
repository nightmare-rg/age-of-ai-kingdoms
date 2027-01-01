import './ui/style.css';
import { App } from './ui/app';
import { setNetName } from './net/client';
import { applyAudioSettings, audioSettings, music } from './audio/sfx';

if (location.hash.startsWith('#gallery')) {
  // debug: model gallery
  void import('./gallery').then((m) => m.runGallery(location.hash.split('=')[1] ?? ''));
} else {
  const app = new App();
  Object.assign(audioSettings, { sfx: app.prefs.sfx, music: app.prefs.music, muted: app.prefs.muted, extraMusic: app.prefs.extraMusic });
  applyAudioSettings();
  app.menus.showMain();
  music.play('menu');
  // invite link: https://<host>/#join=<code> (the part after # never reaches the server or its logs)
  // with &name=<name> it goes straight into the lobby
  const invited = () => {
    const link = new URLSearchParams(location.hash.slice(1)), code = link.get('join'), name = link.get('name')?.trim();
    if (!code || !/^[\w-]+$/.test(code) || app.game || app.net) return;
    history.replaceState(null, '', location.pathname + location.search);
    if (name) { setNetName(name.slice(0, 16)); app.openNet(undefined, code); } else app.menus.showJoin(code);
  };
  invited();
  window.addEventListener('hashchange', invited);
  // expose for debugging in the console
  (window as unknown as { app: App }).app = app;
  if (import.meta.env.DEV) void import('./debug').then((m) => m.installDebug(app));
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    window.addEventListener('load', () => { navigator.serviceWorker.register('./sw.js').catch(() => { /* offline support is optional */ }); });
  }
}
