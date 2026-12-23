// Headless checks on the balance rules — the same module the browser imports.
import {
  ARENA_R, waveSpec, comboMult, circleHit, ringPoint, clampToArena, scoreFor,
} from './rules.js';

let fail = 0;
const ok = (name, cond, extra = '') => {
  console.log((cond ? 'PASS' : 'FAIL') + '  ' + name + (extra ? '  ' + extra : ''));
  if (!cond) fail++;
};

// --- wave table climbs, then caps
const w0 = waveSpec(0), w5 = waveSpec(5), w40 = waveSpec(40);
ok('wave 0 is a warm-up', w0.seekers === 6 && w0.spitters === 0 && w0.speed === 1);
ok('seekers scale 6+2w', w5.seekers === 16, `w5 seekers ${w5.seekers}`);
ok('spitters appear every second wave', w5.spitters === 2 && waveSpec(4).spitters === 2 && waveSpec(3).spitters === 1);
ok('speed is capped at 2.2', w40.speed === 2.2, `w40 speed ${w40.speed}`);
ok('spitter fire rate floors at 0.9s', w40.spitterEvery === 0.9, `${w40.spitterEvery}`);
ok('speed is monotonic', waveSpec(10).speed >= w5.speed && w5.speed > w0.speed);

// --- combo math
ok('no kills = x1', comboMult(0) === 1);
ok('kills raise the multiplier', Math.abs(comboMult(5) - 1.5) < 1e-9, `${comboMult(5)}`);
ok('multiplier caps at x3', comboMult(500) === 3);
ok('negative kills are not a thing', comboMult(-4) === 1);

// --- hit test
ok('overlapping circles hit', circleHit(0, 0, 1, 1.5, 0, 1));
ok('far circles miss', !circleHit(0, 0, 1, 5, 0, 1));
ok('exactly touching hits (<=)', circleHit(0, 0, 1, 2, 0, 1));
ok('just short of touching hits', circleHit(0, 0, 1, 1.999, 0, 1));
ok('just past touching misses', !circleHit(0, 0, 1, 2.001, 0, 1));

// --- spawn ring
{
  const seeded = () => { let s = 42; return () => (s = (s * 16807) % 2147483647) / 2147483647; };
  const r = seeded();
  let onRing = true, farFromPlayer = true;
  for (let i = 0; i < 300; i++) {
    const p = ringPoint(r, ARENA_R - 1.4, 3, 4, 7);
    if (Math.abs(Math.hypot(p.x, p.z) - (ARENA_R - 1.4)) > 1e-6) onRing = false;
    if (Math.hypot(p.x - 3, p.z - 4) < 7) farFromPlayer = false;
  }
  ok('spawns land on the ring', onRing);
  ok('spawns keep their distance from the player', farFromPlayer);
}

// --- arena clamp
ok('inside is untouched', (() => { const c = clampToArena(3, 4, 1); return c.x === 3 && c.z === 4 && !c.hit; })());
{
  const c = clampToArena(ARENA_R * 3, 0, 1);
  ok('outside clamps to R-r', Math.abs(c.x - (ARENA_R - 1)) < 1e-6 && c.hit === true);
}
ok('diagonal clamp keeps the radius', (() => {
  const c = clampToArena(30, 30, 2);
  return Math.abs(Math.hypot(c.x, c.z) - (ARENA_R - 2)) < 1e-6 && c.hit;
})());

// --- scoring
ok('seeker base score', scoreFor('seeker', 0) === 10);
ok('spitter base score', scoreFor('spitter', 0) === 25);
ok('combo multiplies score', scoreFor('spitter', 5) === Math.round(25 * 1.5), `${scoreFor('spitter', 5)}`);
ok('score caps at x3', scoreFor('spitter', 999) === 75);

console.log(fail === 0 ? '\nALL PASS' : `\n${fail} FAILURES`);
process.exit(fail === 0 ? 0 : 1);
