// Single-player autosaves of the devices in the own network (never on the internet port).
// One file per game: a line with { ua, meta }, then the save exactly as the browser sent it.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { SoloSave } from '../src/net/solo';

const KEEP = 20, MAX_BYTES = 8e6;

export function soloSaves(dir: string) {
  const head = async (id: number): Promise<{ ua: string; meta: Omit<SoloSave, 'id' | 'mine'> } | null> => {
    try { return JSON.parse((await readFile(join(dir, `${id}.json`), 'utf8')).split('\n', 1)[0]); } catch { return null; }
  };
  const list = async (ua: string): Promise<SoloSave[]> => {
    const ids = (await readdir(dir).catch(() => [] as string[])).filter((f) => /^\d+\.json$/.test(f)).map((f) => parseInt(f, 10));
    const all = await Promise.all(ids.map(async (id) => { const h = await head(id); return h && { ...h.meta, id, mine: h.ua === ua }; }));
    return all.filter((s) => s !== null).sort((a, b) => b.t - a.t);
  };

  return async (req: IncomingMessage, res: ServerResponse, path: string) => {
    const ua = req.headers['user-agent'] ?? '';
    const reply = (code: number, body = '') => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(body); };
    if (path === '' && req.method === 'GET') return reply(200, JSON.stringify(await list(ua)));
    const id = /^\/(\d{1,10})$/.exec(path)?.[1];
    if (!id) return reply(404);
    const file = join(dir, `${+id}.json`);
    if (req.method === 'GET') {
      const raw = await readFile(file, 'utf8').catch(() => null);
      return raw === null ? reply(404) : reply(200, raw.slice(raw.indexOf('\n') + 1));
    }
    if (req.method === 'DELETE') { await rm(file, { force: true }); return reply(204); }
    // PUT and DELETE need the browser's permission across sites, so other websites cannot use them
    if (req.method !== 'PUT') return reply(405);
    const parts: Buffer[] = [];
    let size = 0;
    for await (const part of req) {
      if ((size += part.length) > MAX_BYTES) { res.setHeader('connection', 'close'); return reply(413); }
      parts.push(part);
    }
    const body = Buffer.concat(parts).toString('utf8');
    const nl = body.indexOf('\n');
    let meta;
    try {
      const m = JSON.parse(body.slice(0, nl));
      JSON.parse(body.slice(nl + 1));
      meta = { t: Date.now(), civ: String(m.civ), time: +m.time || 0, map: String(m.map), age: +m.age || 1 };
    } catch { return reply(400); }
    await mkdir(dir, { recursive: true });
    await writeFile(file + '.tmp', `${JSON.stringify({ ua, meta })}\n${body.slice(nl + 1)}`);
    await rename(file + '.tmp', file);
    for (const old of (await list(ua)).slice(KEEP)) await rm(join(dir, `${old.id}.json`), { force: true });
    reply(204);
  };
}
