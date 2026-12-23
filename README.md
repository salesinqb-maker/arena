# ARENA — hold the ring

A twin-stick arena shooter in three.js. It is deliberately **auto-aim**: you steer, the ship
shoots the nearest drone, and the skill lives in movement — dodge, cut through the pack, dash.

- waves climb: `6 + 2w` seekers, a spitter every other wave, slightly faster legs each time
  (all capped, so late waves are ugly rather than impossible)
- **SPACE** (or a tap on the right half on touch) dashes: 3.2× speed, i-frames, 1.1 s cooldown
- 3 hull, 1.4 s of invulnerability after a hit, one hull back for clearing a wave
- combo multiplies score up to ×3, dies after 2.6 s without a kill
- best score in localStorage; sound is synth blips (WebAudio, no assets)

## Files

| file | what it is |
| --- | --- |
| `index.html` | shell + HUD + overlay |
| `main.js` | scene, pools, AI, collisions, wave machine |
| `rules.js` | pure balance table (wave spec, combo, hit test, ring spawn, clamp, score) |
| `test_rules.mjs` | headless checks over the rules (`node test_rules.mjs`) |
| `vendor/` | three.js r188 + licence (no CDN, no build step) |

## Run it

`python3 -m http.server 8124` then <http://127.0.0.1:8124/>. ES modules need http://, not file://.

## How it works

- **Pools, not allocation.** 160 player shots, 160 hostile shots (InstancedMesh, inactive ones
  scaled to zero) and 700 particles in one Points cloud with additive blending. Nothing is
  created or destroyed mid-wave.
- **No physics engine.** Everything is circles: `dx² + dz² ≤ (r1+r2)²`. Enemies steer with an
  acceleration + exponential damping, which is the same integrator the player uses.
- **Wave machine.** breather → spawn queue (staggered by delay, each drone telegraphs for 0.6 s
  where it will land) → fighting → breather. Clearing a wave restores one hull.
- **Telegraph.** A ring grows on the floor where a drone is about to appear so spawns never
  feel like they come out of nowhere.

## Debug hooks

`window.__ARENA` — `info()`, `key(code, down)`, `tick(dt)`, `start()`, `dash()`, `place(x,z)`,
`spawn(kind, x, z)`, `killAll()`. `tick(dt)` exists because a background tab gets no
`requestAnimationFrame`: the headless tests advance the simulation one frame at a time.
