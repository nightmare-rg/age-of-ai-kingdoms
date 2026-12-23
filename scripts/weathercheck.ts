/** Day, night and weather: the same for everybody, without jumps, and every kind of home has windows to light. */
import assert from 'node:assert/strict';
import { getModel } from '../src/render/models';
import { DAY, SPELL, skyAt, spell, type Sky } from '../src/render/weather';
import { Game } from '../src/sim/game';
import type { Settings } from '../src/sim/types';

const MAPS: Settings['mapType'][] = ['arabia', 'black_forest', 'lakes', 'coastal', 'highland', 'oasis', 'islands'];
let checks = 0;
const ok = (cond: unknown, msg: string) => { assert(cond, msg); checks++; };

// 1. no jumps, no values out of range, never sun and moon together (their shadows would swap sides in plain sight)
for (const map of MAPS) for (const seed of [1, 1234, 987654321]) {
  let last: Sky | null = null, nights = 0, n = 0;
  for (let t = 0; t < 20 * DAY; t += 1) {
    const s = skyAt(seed, t, map);
    for (const [k, v] of Object.entries(s)) assert(v >= 0 && v <= 1, `${map}: ${k} is ${v} at ${t}`);
    assert(Math.min(s.sun, s.moon) === 0, `${map}: sun and moon at ${t}`);
    if (last) for (const k of Object.keys(s) as (keyof Sky)[]) if (k !== 'path') assert(Math.abs(s[k] - last[k]) < 0.07, `${map}: ${k} jumps from ${last[k]} to ${s[k]} at ${t}`);
    if (last && Math.abs(s.path - last.path) > 0.1) assert(Math.max(s.sun, s.moon, last.sun, last.moon) < 0.01, `${map}: the shadows turn while the sun or the moon shines, at ${t}`);
    if (s.night > 0.5) nights++;
    n++; last = s;
  }
  ok(nights / n > 0.3 && nights / n < 0.45, `${map}: about a third of the time is night (${(nights / n).toFixed(2)})`);
  const start = skyAt(seed, 0, map);
  ok(start.night === 0 && start.rain + start.snow + start.mist === 0, `${map}: a match starts on a sunny morning`);
}

// 2. snow belongs to the mountains
const share = (map: Settings['mapType'], kind: string) => Array.from({ length: 5000 }, (_, i) => spell(i % 50, i, map)).filter((k) => k === kind).length / 5000;
ok(share('highland', 'snow') > 0.3, 'It often snows on Highland');
for (const map of MAPS) if (map !== 'highland') ok(share(map, 'snow') < 0.12, `Snow is rare on ${map}`);
for (const map of ['arabia', 'oasis'] as const) ok(share(map, 'snow') === 0, `No snow on ${map}`);
for (const map of MAPS) for (const kind of ['clear', 'rain', 'mist']) ok(share(map, kind) > 0.02, `${map} has ${kind}`);

// 3. a loaded game carries on under the same sky
{
  const g = new Game({
    mapType: 'highland', mapSize: 96, startRes: 'standard', startAge: 1, popCap: 100, victory: 'standard', reveal: 'normal', speed: 1, seed: 77,
    players: [{ civ: 'franks', human: true, team: 0, diff: 1, color: 1, name: 'A' }, { civ: 'britons', human: true, team: 0, diff: 1, color: 2, name: 'B' }],
  });
  g.time = 7.3 * SPELL;
  const save = g.save(), h = new Game(save.settings, JSON.parse(JSON.stringify(save)));
  assert.deepEqual(skyAt(h.settings.seed, h.time, h.settings.mapType), skyAt(g.settings.seed, g.time, g.settings.mapType)); checks++;
}

// 4. windows (or a fire) to light up in every age, in both art styles
for (const real of [true, false]) for (const type of ['house', 'town_center']) for (const age of [1, 2, 3, 4, 5, 6]) for (const r of ['w', 'n', 'o', 'e']) {
  const tag = getModel(`b:${type}:${age}:0:${r}`, real).base.getAttribute('aTag');
  ok(Array.from(tag.array).some((v) => v >= 1), `${type}, age ${age} (${r}, ${real ? 'realistic' : 'classic'}): something to light at night`);
}
console.log(`Weather checks passed (${checks}).`);
