// Guards for the internet port: invite codes, failed-attempt limits, message rate limits.

import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

/** No I, L, O, U: codes are read out and typed by hand. 32 characters = 5 bits each. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CODE_LENGTH = 12; // 60 random bits

export function makeCode(): string {
  let s = '';
  for (let i = 0; i < CODE_LENGTH; i++) s += (i && i % 4 === 0 ? '-' : '') + ALPHABET[randomInt(ALPHABET.length)];
  return s;
}

/** Forgives lower case, missing dashes and the usual mix-ups (O/0, I/L/1). */
export const normalizeCode = (s: string) => s.toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');

/** Compares two secrets without leaking through timing how much of them matches. */
export function sameSecret(a: string, b: string): boolean {
  const h = (s: string) => createHash('sha256').update(s).digest();
  return timingSafeEqual(h(a), h(b));
}

/** Who is asking: the socket's address, or the one the reverse proxy saw. IPv6 counts per /64 (one household). */
export function clientIp(req: IncomingMessage, trustProxy: boolean): string {
  // the last entry is the one our own proxy added; everything before it can be made up by the client
  const fwd = trustProxy ? String(req.headers['x-forwarded-for'] ?? '').split(',').at(-1)!.trim() : '';
  const ip = (fwd || req.socket.remoteAddress || '?').replace(/^::ffff:(?=\d+\.)/i, '');
  if (!ip.includes(':')) return ip;
  const [head, tail] = ip.split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const full = tail === undefined ? h : [...h, ...Array<string>(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
  return full.slice(0, 4).map((x) => x.toLowerCase().replace(/^0+(?=.)/, '')).join(':') + '::/64';
}

/** Blocks an address after too many wrong codes. */
export class AttemptLimiter {
  private m = new Map<string, { n: number; until: number }>();
  constructor(private max = 10, private windowMs = 10 * 60_000) {}

  blocked(ip: string): boolean {
    const e = this.m.get(ip);
    return !!e && e.until > Date.now() && e.n >= this.max;
  }

  fail(ip: string) {
    const now = Date.now();
    const e = this.m.get(ip);
    const n = e && e.until > now ? e.n + 1 : 1;
    this.m.delete(ip); // re-insert at the end: the map stays ordered by last failure
    this.m.set(ip, { n, until: now + this.windowMs });
    if (this.m.size > 10_000) this.m.delete(this.m.keys().next().value!);
  }
}

/** Token bucket: `burst` messages at once, `rate` per second after that. */
export class RateLimit {
  private left: number;
  private last = Date.now();
  constructor(private rate = 50, private burst = 200) { this.left = burst; }

  take(cost = 1): boolean {
    const now = Date.now();
    this.left = Math.min(this.burst, this.left + ((now - this.last) / 1000) * this.rate);
    this.last = now;
    if (this.left < cost) return false;
    this.left -= cost;
    return true;
  }
}
