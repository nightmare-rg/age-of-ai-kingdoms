// Single-player autosaves on the LAN host. Some browsers (the one for children on Fire tablets, private windows)
// forget everything on a reload, so a page served by the host keeps its autosaves there as well.

export interface SaveMeta { t: number; civ: string; time: number; map: string; age: number }
/** `ua`: the browser that saved it. */
export interface SoloSave extends SaveMeta { id: number; ua: string }

/** Read once at the start: while a page closes, a browser with a changed user agent reports the original one. */
export const UA = navigator.userAgent;
const URL_BASE = '/mp/solo';
/** Requests run one after the other, so a list never misses a save that is still on its way. */
let queue: Promise<unknown> = Promise.resolve();
const request = (path: string, init?: RequestInit): Promise<Response | null> => {
  const r = queue.then(() => fetch(URL_BASE + path, { cache: 'no-store', ...init })).then((x) => (x.ok ? x : null), () => null);
  queue = r;
  return r;
};

/** The game is known by its map seed: one file per game, whatever device it was played on. */
export const putSolo = async (id: number, meta: SaveMeta, data: string) => !!(await request(`/${id}`, { method: 'PUT', body: `${JSON.stringify({ ...meta, ua: UA })}\n${data}` }));
export const deleteSolo = (id: number) => request(`/${id}`, { method: 'DELETE' });
export const getSolo = async (id: number): Promise<unknown> => (await request(`/${id}`))?.json();
/** Newest first. */
export const listSolo = async (): Promise<SoloSave[]> => (await request(''))?.json() ?? [];
