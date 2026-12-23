// Pure rules — no DOM, no three.js, so the whole balance table can be tested headless in node.

export const ARENA_R = 15;
export const PLAYER_R = 0.55;
export const SEEKER_R = 0.62;
export const SPITTER_R = 0.9;
export const SHOT_R = 0.16;
export const LIVES = 3;
export const INVULN = 1.4;
export const DASH_TIME = 0.16;
export const DASH_COOLDOWN = 1.1;
export const DASH_MULT = 3.2;
export const COMBO_WINDOW = 2.6;

// Wave w: more drones, tougher flies, faster legs — hard-capped so late waves stay ugly rather
// than impossible (the cap is the difference between "one more run" and "why bother").
export function waveSpec(w) {
  return {
    seekers: 6 + 2 * w,
    spitters: Math.floor(w / 2),
    speed: Math.min(2.2, 1 + 0.08 * w),
    spitterEvery: Math.max(0.9, 1.8 - 0.06 * w),
    telegraph: 0.6,
  };
}

export function comboMult(kills) {
  return Math.min(3, 1 + 0.1 * Math.max(0, kills));
}

export function circleHit(ax, az, ar, bx, bz, br) {
  const dx = ax - bx, dz = az - bz, r = ar + br;
  return dx * dx + dz * dz <= r * r;
}

// A spawn point on the arena edge, never on top of the player: samples the ring and pushes the
// angle away from them if it lands too close.
export function ringPoint(rand, radius, px = 0, pz = 0, minDist = 6) {
  for (let i = 0; i < 8; i++) {
    const a = rand() * Math.PI * 2;
    const x = Math.cos(a) * radius, z = Math.sin(a) * radius;
    const d = Math.hypot(x - px, z - pz);
    if (d >= minDist) return { x, z };
  }
  // fall back to the point diametrically opposite the player
  const d = Math.hypot(px, pz) || 1;
  return { x: (-px / d) * radius, z: (-pz / d) * radius };
}

export function clampToArena(x, z, r) {
  const lim = ARENA_R - r;
  const d = Math.hypot(x, z);
  if (d <= lim) return { x, z, hit: false };
  return { x: (x / d) * lim, z: (z / d) * lim, hit: true };
}

export function scoreFor(kind, combo) {
  const base = kind === 'spitter' ? 25 : 10;
  return Math.round(base * comboMult(combo));
}
