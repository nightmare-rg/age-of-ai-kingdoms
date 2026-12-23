// Day, night and weather. Only for the eye: no rule of the game depends on it.
// Everything follows from the map seed and the game clock, so all players of a match see the same sky
// and a loaded game carries on with the weather it was saved in, without storing or sending anything.

import type { Settings } from '../sim/types';

/** Game seconds from one sunrise to the next (about nine minutes at normal speed). */
export const DAY = 900;
/** Game seconds one kind of weather lasts, and how long it takes to change. */
export const SPELL = 180;
const CHANGE = 25;
/** Share of the day at which a match starts (morning) and at which the sun is down. */
const START = 0.12, SUNSET = 0.66;

export interface Sky {
  /** 0 by day, 1 at night. */
  night: number;
  /** Strength of the sun and of the moon; never both, the shadows change sides while neither shines. */
  sun: number; moon: number;
  /** Warm light around sunrise and sunset. */
  glow: number;
  /** Way of the sun (or moon) across the sky, 0 to 1. */
  path: number;
  cloud: number; rain: number; snow: number; mist: number;
  /** Snow lying on the ground, and how wet the ground is. */
  cover: number; wet: number;
}

/** The fixed daylight used when weather is switched off. */
export const DAYLIGHT: Sky = { night: 0, sun: 1, moon: 0, glow: 0, path: 0.5, cloud: 0, rain: 0, snow: 0, mist: 0, cover: 0, wet: 0 };

type Kind = 'clear' | 'rain' | 'mist' | 'snow';
type MapType = Settings['mapType'];
/** Chance of each kind; the rest is sunshine. Snow belongs to the mountains and never falls in the desert. */
const CHANCE: Record<MapType, { rain: number; mist: number; snow: number }> = {
  highland: { rain: 0.15, mist: 0.15, snow: 0.38 },
  black_forest: { rain: 0.28, mist: 0.2, snow: 0.08 },
  coastal: { rain: 0.27, mist: 0.17, snow: 0.05 },
  lakes: { rain: 0.27, mist: 0.17, snow: 0.05 },
  islands: { rain: 0.27, mist: 0.17, snow: 0.03 },
  arabia: { rain: 0.18, mist: 0.1, snow: 0 },
  oasis: { rain: 0.05, mist: 0.1, snow: 0 },
};

const clamp = (v: number) => Math.max(0, Math.min(1, v));
const smooth = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Weather of the n-th spell of a match. The first one is always sunny. */
export function spell(seed: number, n: number, map: MapType): Kind {
  if (n <= 0) return 'clear';
  let h = Math.imul(seed ^ Math.imul(n, 0x9e3779b1), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  const r = ((h ^ (h >>> 16)) >>> 0) / 4294967296, c = CHANCE[map];
  return r < c.rain ? 'rain' : r < c.rain + c.mist ? 'mist' : r < c.rain + c.mist + c.snow ? 'snow' : 'clear';
}

export function skyAt(seed: number, time: number, map: MapType): Sky {
  const p = (time / DAY + START) % 1;
  const day = p < SUNSET;
  const n = Math.floor(time / SPELL), into = time - n * SPELL;
  const was = spell(seed, n - 1, map), is = spell(seed, n, map), k = smooth(0, CHANGE, into);
  const amount = (kind: Kind) => mix(was === kind ? 1 : 0, is === kind ? 1 : 0, k);
  // what lies on the ground builds up while it falls and goes away afterwards
  const melt = map === 'highland' ? 500 : 200;
  let cover = 0, wet = 0;
  for (let i = n - 6; i <= n; i++) {
    const kind = spell(seed, i, map), s = i === n ? into : SPELL;
    cover = clamp(cover + (kind === 'snow' ? s / 70 : -s / melt));
    wet = clamp(wet + (kind === 'rain' ? s / 30 : -s / 90));
  }
  const rain = amount('rain'), snow = amount('snow'), mist = amount('mist');
  return {
    night: day ? 1 - smooth(0, 0.06, p) + smooth(0.57, SUNSET, p) : 1,
    sun: smooth(0, 0.07, p) * (1 - smooth(0.58, SUNSET, p)),
    moon: smooth(SUNSET, 0.73, p) * (1 - smooth(0.94, 1, p)),
    glow: Math.max(1 - smooth(0.03, 0.15, p), day ? smooth(0.47, 0.6, p) : 1 - smooth(SUNSET, 0.72, p), smooth(0.96, 1, p)),
    path: day ? p / SUNSET : (p - SUNSET) / (1 - SUNSET),
    cloud: clamp(rain + snow * 0.8 + mist * 0.5), rain, snow, mist, cover, wet,
  };
}
