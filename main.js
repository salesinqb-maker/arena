// ARENA — hold the ring.
// Twin-stick lite: you move, the ship aims itself at the nearest drone, SPACE dashes through gaps.
// Waves climb until the ring eats you. No physics engine, no post-processing, no assets.
import * as THREE from './vendor/three.module.js';
import {
  ARENA_R, PLAYER_R, SEEKER_R, SPITTER_R, SHOT_R, LIVES, INVULN,
  DASH_TIME, DASH_COOLDOWN, DASH_MULT, COMBO_WINDOW,
  waveSpec, comboMult, circleHit, ringPoint, clampToArena, scoreFor,
} from './rules.js?v=3';

// ---------------------------------------------------------------- tuning
const PLAYER_ACCEL = 95;
const PLAYER_MAX = 13;
const PLAYER_DAMP = 7.5;
const SHOT_SPEED = 34;
const SHOT_LIFE = 1.15;
const FIRE_EVERY = 0.12;
const SEEKER_ACCEL = 17;
const SEEKER_BASE_SPEED = 3.4;
const SPITTER_SPEED = 2.2;
const SPITTER_SHOT_SPEED = 9.5;
const SPITTER_SHOT_LIFE = 4.2;
const PARTICLES = 700;

// ---------------------------------------------------------------- renderer / scene
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x05060a);
scene.fog = new THREE.Fog(0x05060a, 46, 96);

const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 220);
const CAM_BASE = new THREE.Vector3(0, 27, 17.5);
camera.position.copy(CAM_BASE);
camera.lookAt(0, 0, 0);

// Portrait phones have a narrow horizontal FOV: recompute the rig distance so the whole ring
// stays in frame on any aspect. CAM_BASE is the landscape framing and the floor for the rest.
const CAM_UNIT = new THREE.Vector3(0, 0.8393, 0.5439); // normalised (0, 27, 17.5)
const CAM_DIST_LANDSCAPE = 34.0;
function frameCamera() {
  const fv = camera.fov * Math.PI / 180;
  const halfNeed = ARENA_R + 2.2;
  const needH = halfNeed / (Math.tan(fv / 2) * camera.aspect);   // fit across
  const needV = halfNeed / Math.tan(fv / 2) * 0.70;              // fit down (foreshortened)
  const dist = Math.max(CAM_DIST_LANDSCAPE, needH, needV);
  CAM_BASE.copy(CAM_UNIT).multiplyScalar(dist);
  // moving the camera without re-aiming would push the ring off centre, so look again
  camera.position.copy(CAM_BASE);
  camera.lookAt(0, 0, 0);
}
frameCamera();

scene.add(new THREE.AmbientLight(0xffffff, 1.6));
const key = new THREE.DirectionalLight(0x9fd0ff, 0.6);
key.position.set(6, 18, 8);
scene.add(key);

// ---------------------------------------------------------------- floor (neon grid, drawn once)
function floorTexture() {
  const s = 1024;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d');
  g.fillStyle = '#070a10';
  g.fillRect(0, 0, s, s);

  g.strokeStyle = '#10202c';
  g.lineWidth = 2;
  const step = s / 18;
  for (let i = 0; i <= 18; i++) {
    const p = i * step;
    g.beginPath(); g.moveTo(p, 0); g.lineTo(p, s); g.stroke();
    g.beginPath(); g.moveTo(0, p); g.lineTo(s, p); g.stroke();
  }
  g.strokeStyle = '#1d4f66';
  g.lineWidth = 3;
  for (const r of [0.25, 0.5, 0.75, 1]) {
    g.beginPath();
    g.arc(s / 2, s / 2, (s / 2) * r * 0.96, 0, Math.PI * 2);
    g.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

const floor = new THREE.Mesh(
  new THREE.CircleGeometry(ARENA_R + 0.4, 96),
  new THREE.MeshBasicMaterial({ map: floorTexture() })
);
floor.rotation.x = -Math.PI / 2;
scene.add(floor);

const rim = new THREE.Mesh(
  new THREE.TorusGeometry(ARENA_R, 0.11, 8, 140),
  new THREE.MeshBasicMaterial({ color: 0x3fd0f0 })
);
rim.rotation.x = -Math.PI / 2;
rim.position.y = 0.08;
scene.add(rim);

// ---------------------------------------------------------------- player
const player = new THREE.Group();
const hullGeo = new THREE.ConeGeometry(0.46, 1.15, 6);
hullGeo.rotateZ(-Math.PI / 2);                  // point down +X so rotation.y = -aim angle
const hull = new THREE.Mesh(hullGeo, new THREE.MeshBasicMaterial({ color: 0x8ff0ff }));
player.add(hull);
const core = new THREE.Mesh(
  new THREE.SphereGeometry(0.2, 12, 10),
  new THREE.MeshBasicMaterial({ color: 0xffffff })
);
player.add(core);
scene.add(player);

// ---------------------------------------------------------------- pools
const bulletGeo = new THREE.SphereGeometry(SHOT_R, 8, 6);
const shots = {
  mesh: new THREE.InstancedMesh(bulletGeo, new THREE.MeshBasicMaterial({ color: 0x9df6ff }), 160),
  list: Array.from({ length: 160 }, () => ({ active: false, x: 0, z: 0, vx: 0, vz: 0, life: 0 })),
};
scene.add(shots.mesh);

const hostileShots = {
  mesh: new THREE.InstancedMesh(bulletGeo, new THREE.MeshBasicMaterial({ color: 0xff6a52 }), 160),
  list: Array.from({ length: 160 }, () => ({ active: false, x: 0, z: 0, vx: 0, vz: 0, life: 0 })),
};
scene.add(hostileShots.mesh);

// particles: one Points cloud, additive, recycled
const pPos = new Float32Array(PARTICLES * 3);
const pCol = new Float32Array(PARTICLES * 3);
const pVel = new Float32Array(PARTICLES * 3);
const pLife = new Float32Array(PARTICLES);
const pGeo = new THREE.BufferGeometry();
pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
pGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 3));
const particles = new THREE.Points(pGeo, new THREE.PointsMaterial({
  size: 0.42, vertexColors: true, transparent: true, opacity: 0.95,
  blending: THREE.AdditiveBlending, depthWrite: false,
}));
scene.add(particles);
let pCursor = 0;

function emit(x, z, n, color, speed = 6, spread = 0.8) {
  const c = new THREE.Color(color);
  for (let k = 0; k < n; k++) {
    const i = pCursor;
    pCursor = (pCursor + 1) % PARTICLES;
    const a = Math.random() * Math.PI * 2;
    const v = speed * (0.35 + Math.random());
    pPos[i * 3] = x; pPos[i * 3 + 1] = 0.5; pPos[i * 3 + 2] = z;
    pVel[i * 3] = Math.cos(a) * v; pVel[i * 3 + 1] = Math.random() * spread * 4; pVel[i * 3 + 2] = Math.sin(a) * v;
    pCol[i * 3] = c.r; pCol[i * 3 + 1] = c.g; pCol[i * 3 + 2] = c.b;
    pLife[i] = 0.45 + Math.random() * 0.35;
  }
}

// enemies are few (≤ 60), so real meshes, one geometry set shared
const enemyGeo = {
  seeker: new THREE.OctahedronGeometry(SEEKER_R, 0),
  spitter: new THREE.BoxGeometry(1.3, 1.3, 1.3),
};
const enemyMat = {
  seeker: new THREE.MeshBasicMaterial({ color: 0xff5a72 }),
  spitter: new THREE.MeshBasicMaterial({ color: 0xc06bff }),
};
// spawn telegraph: a flat ring that grows where a drone is about to appear
const teleGeo = new THREE.RingGeometry(0.55, 0.75, 24);
const teleMat = new THREE.MeshBasicMaterial({ color: 0xff5a72, transparent: true, opacity: 0.65, side: THREE.DoubleSide });

// ---------------------------------------------------------------- game state
let state = 'idle';          // idle | play | dead
let enemies = [];
let spawnQueue = [];
let wave = 0;
let wavePhase = 'breather';  // breather | spawning | fighting
let breatherT = 0;
let score = 0, best = Number(localStorage.getItem('arena.best') || 0);
let combo = 0, comboT = 0;
let lives = LIVES;
let invulnT = 0;
let shake = 0;
let runT = 0;

const P = { x: 0, z: 0, vx: 0, vz: 0, aimX: 1, aimZ: 0, fireT: 0, dashT: 0, dashCd: 0 };
const keys = Object.create(null);

// ---------------------------------------------------------------- HUD
const el = {
  score: document.getElementById('hScore'), wave: document.getElementById('hWave'),
  combo: document.getElementById('hCombo'), best: document.getElementById('hBest'),
  lives: document.getElementById('lives'), dash: document.getElementById('dashBar'),
  overlay: document.getElementById('overlay'), ovTitle: document.getElementById('ovTitle'),
  ovText: document.getElementById('ovText'), ovBtn: document.getElementById('ovBtn'),
  mute: document.getElementById('mute'),
};
function drawLives() {
  el.lives.innerHTML = Array.from({ length: LIVES }, (_, i) => `<i class="${i < lives ? '' : 'dead'}"></i>`).join('');
}
function syncHud() {
  el.score.textContent = score;
  el.wave.textContent = Math.max(1, wave);
  el.combo.textContent = '×' + comboMult(combo).toFixed(1);
  el.best.textContent = best;
}

// ---------------------------------------------------------------- sound (no assets)
let actx = null, muted = false;
function audio() {
  if (!actx) { try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch { /* ignore */ } }
  if (actx && actx.state === 'suspended') actx.resume();
  return actx;
}
function blip(freq, dur = 0.07, type = 'square', gain = 0.02, slideTo = null) {
  if (muted) return;
  const a = audio(); if (!a) return;
  const o = a.createOscillator(), g = a.createGain();
  o.type = type; o.frequency.value = freq;
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, a.currentTime + dur);
  g.gain.value = gain;
  g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + dur);
  o.connect(g).connect(a.destination);
  o.start(); o.stop(a.currentTime + dur);
}
const sfx = {
  shoot: () => blip(1150, 0.045, 'square', 0.012, 720),
  hit: () => blip(210, 0.07, 'sawtooth', 0.02, 120),
  kill: () => { blip(130, 0.16, 'sawtooth', 0.028, 50); },
  hurt: () => blip(300, 0.32, 'sawtooth', 0.035, 70),
  dash: () => blip(700, 0.12, 'sine', 0.02, 1500),
  wave: () => { blip(520, 0.1, 'sine', 0.025); setTimeout(() => blip(780, 0.14, 'sine', 0.025), 110); },
  dead: () => { [420, 320, 220, 140].forEach((f, i) => setTimeout(() => blip(f, 0.22, 'sawtooth', 0.03), i * 130)); },
};

el.mute.addEventListener('click', () => { muted = !muted; el.mute.textContent = muted ? '♪ off' : '♪ on'; });

// ---------------------------------------------------------------- input
addEventListener('keydown', e => {
  if (e.repeat) return;
  keys[e.code] = true;
  if (e.code === 'Space') { dash(); e.preventDefault(); }
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
  if (e.code === 'Enter' && state !== 'play') el.ovBtn.click();
});
addEventListener('keyup', e => { keys[e.code] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; });

let stickId = null;
const stick = { ox: 0, oy: 0, x: 0, y: 0 };
const cvs = renderer.domElement;
cvs.addEventListener('pointerdown', e => {
  audio();
  if (e.clientX < window.innerWidth * 0.55) {
    if (stickId !== null) return;
    stickId = e.pointerId;
    stick.ox = e.clientX; stick.oy = e.clientY; stick.x = 0; stick.y = 0;
    cvs.setPointerCapture(e.pointerId);
  } else {
    dash();
  }
});
cvs.addEventListener('pointermove', e => {
  if (e.pointerId !== stickId) return;
  stick.x = Math.max(-1, Math.min(1, (e.clientX - stick.ox) / 58));
  stick.y = Math.max(-1, Math.min(1, (e.clientY - stick.oy) / 58));
});
const endStick = e => {
  if (e.pointerId !== stickId) return;
  stickId = null; stick.x = 0; stick.y = 0;
};
cvs.addEventListener('pointerup', endStick);
cvs.addEventListener('pointercancel', endStick);

// ---------------------------------------------------------------- helpers
function spawnEnemy(kind, x, z, spec) {
  const geo = kind === 'spitter' ? enemyGeo.spitter : enemyGeo.seeker;
  const mesh = new THREE.Mesh(geo, enemyMat[kind]);
  mesh.position.set(x, kind === 'spitter' ? 0.9 : 0.75, z);
  scene.add(mesh);
  const tele = new THREE.Mesh(teleGeo, teleMat.clone());
  tele.rotation.x = -Math.PI / 2;
  tele.position.set(x, 0.06, z);
  scene.add(tele);
  enemies.push({
    kind, x, z, vx: 0, vz: 0, mesh, tele,
    hp: kind === 'spitter' ? 3 : 1,
    r: kind === 'spitter' ? SPITTER_R : SEEKER_R,
    speed: spec.speed,
    spawnT: spec.telegraph,
    fireT: 0.6 + Math.random() * 0.8,
    every: spec.spitterEvery,
  });
  return mesh;
}

function killEnemy(e, i) {
  scene.remove(e.mesh);
  scene.remove(e.tele);
  enemies.splice(i, 1);
  emit(e.x, e.z, e.kind === 'spitter' ? 26 : 14, e.kind === 'spitter' ? 0xc06bff : 0xff6a52, 7);
  combo++; comboT = COMBO_WINDOW;
  score += scoreFor(e.kind, combo);
  shake = Math.min(0.5, shake + 0.12);
  sfx.kill();
  syncHud();
}

function hurtPlayer() {
  if (invulnT > 0 || state !== 'play') return;
  lives--;
  invulnT = INVULN;
  combo = 0;
  emit(P.x, P.z, 22, 0x63e6ff, 8);
  shake = 0.75;
  sfx.hurt();
  drawLives();
  if (lives <= 0) die();
}

function die() {
  state = 'dead';
  sfx.dead();
  emit(P.x, P.z, 48, 0x9df6ff, 11);
  player.visible = false;
  if (score > best) { best = score; localStorage.setItem('arena.best', String(best)); }
  syncHud();
  showOverlay('Hull <em>lost</em>',
    `Wave ${wave} · score <b>${score}</b> · best <b>${best}</b>`, 'Run it again');
}

function dash() {
  if (state !== 'play' || P.dashCd > 0) return;
  P.dashT = DASH_TIME;
  P.dashCd = DASH_COOLDOWN;
  P.invulnDash = true;
  emit(P.x, P.z, 10, 0x63e6ff, 4);
  sfx.dash();
}

function startWave() {
  wave++;
  const spec = waveSpec(wave - 1);
  spawnQueue = [];
  for (let i = 0; i < spec.seekers; i++) {
    const p = ringPoint(Math.random, ARENA_R - 1.4, P.x, P.z, 7);
    spawnQueue.push({ kind: 'seeker', x: p.x, z: p.z, delay: 0.2 + i * 0.05, spec });
  }
  for (let i = 0; i < spec.spitters; i++) {
    const p = ringPoint(Math.random, ARENA_R - 2.2, P.x, P.z, 9);
    spawnQueue.push({ kind: 'spitter', x: p.x, z: p.z, delay: 0.6 + i * 0.35, spec });
  }
  wavePhase = 'spawning';
  sfx.wave();
  syncHud();
}

function resetRun() {
  for (const e of enemies) { scene.remove(e.mesh); scene.remove(e.tele); }
  enemies = [];
  spawnQueue = [];
  for (const s of shots.list) s.active = false;
  for (const s of hostileShots.list) s.active = false;
  for (let i = 0; i < PARTICLES; i++) pLife[i] = 0;
  P.x = 0; P.z = 0; P.vx = 0; P.vz = 0; P.fireT = 0; P.dashT = 0; P.dashCd = 0;
  score = 0; combo = 0; comboT = 0; lives = LIVES; invulnT = 0; shake = 0;
  wave = 0; wavePhase = 'breather'; breatherT = 0.9; runT = 0;
  player.visible = true;
  state = 'play';
  drawLives();
  syncHud();
}

function showOverlay(title, text, btn) {
  el.ovTitle.innerHTML = title; el.ovText.innerHTML = text;
  el.ovBtn.textContent = btn; el.overlay.classList.add('on');
}
function hideOverlay() { el.overlay.classList.remove('on'); }

el.ovBtn.addEventListener('click', () => { hideOverlay(); resetRun(); audio(); });

// ---------------------------------------------------------------- simulation
function step(dt) {
  // particles always tick (they look good on the death screen too)
  for (let i = 0; i < PARTICLES; i++) {
    if (pLife[i] <= 0) continue;
    pLife[i] -= dt;
    pPos[i * 3] += pVel[i * 3] * dt;
    pPos[i * 3 + 1] += pVel[i * 3 + 1] * dt;
    pPos[i * 3 + 2] += pVel[i * 3 + 2] * dt;
    pVel[i * 3 + 1] -= 14 * dt;
    if (pLife[i] <= 0) { pPos[i * 3 + 1] = -999; }
  }
  pGeo.attributes.position.needsUpdate = true;
  pGeo.attributes.color.needsUpdate = true;

  shake = Math.max(0, shake - dt * 2.4);
  camera.position.set(
    CAM_BASE.x + (Math.random() - 0.5) * shake,
    CAM_BASE.y + (Math.random() - 0.5) * shake,
    CAM_BASE.z + (Math.random() - 0.5) * shake
  );

  if (state !== 'play') return;
  runT += dt;

  // --- timers
  invulnT = Math.max(0, invulnT - dt);
  P.dashCd = Math.max(0, P.dashCd - dt);
  comboT = Math.max(0, comboT - dt);
  if (comboT === 0 && combo > 0) { combo = 0; syncHud(); }
  el.dash.style.width = (100 * (1 - P.dashCd / DASH_COOLDOWN)) + '%';

  // --- movement input
  let ix = 0, iz = 0;
  if (keys.KeyA || keys.ArrowLeft) ix -= 1;
  if (keys.KeyD || keys.ArrowRight) ix += 1;
  if (keys.KeyW || keys.ArrowUp) iz -= 1;
  if (keys.KeyS || keys.ArrowDown) iz += 1;
  ix += stick.x; iz += stick.y;
  const im = Math.hypot(ix, iz);
  if (im > 1) { ix /= im; iz /= im; }

  if (P.dashT > 0) P.dashT -= dt;
  const mult = P.dashT > 0 ? DASH_MULT : 1;
  P.vx += ix * PLAYER_ACCEL * dt;
  P.vz += iz * PLAYER_ACCEL * dt;
  const damp = Math.exp(-PLAYER_DAMP * dt);
  P.vx *= damp; P.vz *= damp;
  const sp = Math.hypot(P.vx, P.vz);
  const cap = PLAYER_MAX * mult;
  if (sp > cap) { P.vx = P.vx / sp * cap; P.vz = P.vz / sp * cap; }

  P.x += P.vx * dt; P.z += P.vz * dt;
  const clamped = clampToArena(P.x, P.z, PLAYER_R);
  if (clamped.hit) { P.x = clamped.x; P.z = clamped.z; P.vx *= -0.2; P.vz *= -0.2; }

  // --- aim: nearest live drone, else hold the last heading
  let target = null, bestD = Infinity;
  for (const e of enemies) {
    if (e.spawnT > 0) continue;
    const d = (e.x - P.x) ** 2 + (e.z - P.z) ** 2;
    if (d < bestD) { bestD = d; target = e; }
  }
  if (target) {
    const dx = target.x - P.x, dz = target.z - P.z;
    const l = Math.hypot(dx, dz) || 1;
    P.aimX = dx / l; P.aimZ = dz / l;
  }
  player.position.set(P.x, 0.55, P.z);
  player.rotation.y = -Math.atan2(P.aimZ, P.aimX);
  // blink while invulnerable (dash i-frames count too)
  const blinking = invulnT > 0 && Math.floor(runT * 18) % 2 === 0;
  hull.material.color.setHex(blinking ? 0x2a3a44 : (P.dashT > 0 ? 0xffffff : 0x8ff0ff));

  // --- fire
  P.fireT -= dt;
  if (P.fireT <= 0 && target) {
    P.fireT = FIRE_EVERY;
    const s = shots.list.find(b => !b.active);
    if (s) {
      s.active = true;
      s.x = P.x + P.aimX * 0.9; s.z = P.z + P.aimZ * 0.9;
      s.vx = P.aimX * SHOT_SPEED; s.vz = P.aimZ * SHOT_SPEED;
      s.life = SHOT_LIFE;
      sfx.shoot();
    }
  }

  // --- shots
  const m4 = new THREE.Matrix4();
  for (let i = 0; i < shots.list.length; i++) {
    const s = shots.list[i];
    if (!s.active) { m4.makeScale(0, 0, 0); shots.mesh.setMatrixAt(i, m4); continue; }
    s.life -= dt;
    s.x += s.vx * dt; s.z += s.vz * dt;
    if (s.life <= 0 || Math.hypot(s.x, s.z) > ARENA_R) { s.active = false; m4.makeScale(0, 0, 0); shots.mesh.setMatrixAt(i, m4); continue; }
    m4.makeTranslation(s.x, 0.8, s.z);
    shots.mesh.setMatrixAt(i, m4);
  }
  shots.mesh.instanceMatrix.needsUpdate = true;

  for (let i = 0; i < hostileShots.list.length; i++) {
    const s = hostileShots.list[i];
    if (!s.active) { m4.makeScale(0, 0, 0); hostileShots.mesh.setMatrixAt(i, m4); continue; }
    s.life -= dt;
    s.x += s.vx * dt; s.z += s.vz * dt;
    if (s.life <= 0 || Math.hypot(s.x, s.z) > ARENA_R) { s.active = false; m4.makeScale(0, 0, 0); hostileShots.mesh.setMatrixAt(i, m4); continue; }
    m4.makeTranslation(s.x, 0.85, s.z);
    hostileShots.mesh.setMatrixAt(i, m4);
    if (invulnT <= 0 && P.dashT <= 0 && circleHit(s.x, s.z, SHOT_R, P.x, P.z, PLAYER_R)) {
      s.active = false;
      hurtPlayer();
    }
  }
  hostileShots.mesh.instanceMatrix.needsUpdate = true;

  // --- enemies
  for (let i = enemies.length - 1; i >= 0; i--) {
    const e = enemies[i];
    if (e.spawnT > 0) {
      e.spawnT -= dt;
      const k = 1 - Math.max(0, e.spawnT) / 0.75;
      e.mesh.scale.setScalar(0.25 + 0.75 * k);
      e.mesh.rotation.y += dt * 6;
      e.tele.scale.setScalar(0.4 + 1.6 * k);
      e.tele.material.opacity = 0.25 + 0.5 * (1 - k);
      if (e.spawnT <= 0) { e.tele.scale.setScalar(0.001); }
      continue;
    }

    const dx = P.x - e.x, dz = P.z - e.z;
    const d = Math.hypot(dx, dz) || 1;

    if (e.kind === 'seeker') {
      const acc = SEEKER_ACCEL;
      e.vx += (dx / d) * acc * dt;
      e.vz += (dz / d) * acc * dt;
      const vd = Math.exp(-2.2 * dt);
      e.vx *= vd; e.vz *= vd;
      const vcap = SEEKER_BASE_SPEED * e.speed;
      const vs = Math.hypot(e.vx, e.vz);
      if (vs > vcap) { e.vx = e.vx / vs * vcap; e.vz = e.vz / vs * vcap; }
      e.mesh.rotation.y += dt * 2.2;
      e.mesh.rotation.x += dt * 1.4;
    } else {
      // spitters keep their distance and shoot
      const want = 9.5;
      const dir = d > want ? 1 : -1;
      e.vx += (dx / d) * SPITTER_SPEED * dir * dt * 2.2;
      e.vz += (dz / d) * SPITTER_SPEED * dir * dt * 2.2;
      // orbit
      e.vx += (-dz / d) * SPITTER_SPEED * 0.7 * dt * 2.2;
      e.vz += (dx / d) * SPITTER_SPEED * 0.7 * dt * 2.2;
      const vd = Math.exp(-2.0 * dt);
      e.vx *= vd; e.vz *= vd;
      e.mesh.rotation.y += dt * 0.9;
      e.fireT -= dt;
      if (e.fireT <= 0) {
        e.fireT = e.every;
        const hs = hostileShots.list.find(b => !b.active);
        if (hs) {
          hs.active = true;
          hs.x = e.x; hs.z = e.z;
          hs.vx = (dx / d) * SPITTER_SHOT_SPEED;
          hs.vz = (dz / d) * SPITTER_SHOT_SPEED;
          hs.life = SPITTER_SHOT_LIFE;
        }
      }
    }

    e.x += e.vx * dt; e.z += e.vz * dt;

    // keep drones inside the ring, and apart from each other
    const cl = clampToArena(e.x, e.z, e.r);
    if (cl.hit) { e.x = cl.x; e.z = cl.z; }

    for (let j = i - 1; j >= 0; j--) {
      const o = enemies[j];
      if (o.spawnT > 0) continue;
      const ox = e.x - o.x, oz = e.z - o.z;
      const od = Math.hypot(ox, oz);
      const min = e.r + o.r;
      if (od > 0 && od < min) {
        const push = (min - od) * 0.5;
        e.x += ox / od * push; e.z += oz / od * push;
        o.x -= ox / od * push; o.z -= oz / od * push;
      }
    }

    e.mesh.position.set(e.x, e.mesh.position.y, e.z);

    // body check
    if (invulnT <= 0 && P.dashT <= 0 && circleHit(e.x, e.z, e.r, P.x, P.z, PLAYER_R)) {
      hurtPlayer();
      e.vx = -dx / d * 8; e.vz = -dz / d * 8;     // knock it back so it doesn't grind
      if (e.kind === 'seeker') { killEnemy(e, i); continue; }
    }

    // shot hits
    let killed = false;
    for (const s of shots.list) {
      if (!s.active) continue;
      if (circleHit(s.x, s.z, SHOT_R, e.x, e.z, e.r)) {
        s.active = false;
        e.hp--;
        emit(s.x, s.z, 4, 0xffd166, 5, 0.4);
        sfx.hit();
        if (e.hp <= 0) { killEnemy(e, i); killed = true; break; }
      }
    }
    if (killed) continue;
  }

  // --- wave machine
  if (wavePhase === 'breather') {
    breatherT -= dt;
    if (breatherT <= 0) startWave();
  } else {
    for (let i = spawnQueue.length - 1; i >= 0; i--) {
      spawnQueue[i].delay -= dt;
      if (spawnQueue[i].delay <= 0) {
        const q = spawnQueue.splice(i, 1)[0];
        spawnEnemy(q.kind, q.x, q.z, q.spec);
      }
    }
    if (wavePhase === 'spawning' && spawnQueue.length === 0) wavePhase = 'fighting';
    if (wavePhase === 'fighting' && enemies.length === 0) {
      wavePhase = 'breather';
      breatherT = 1.7;
      // a little prize for clearing a wave: one hull back, once
      if (lives < LIVES) { lives++; drawLives(); emit(P.x, P.z, 12, 0x8ff0ff, 5); }
    }
  }
}

// ---------------------------------------------------------------- loop
const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.05);
  step(dt);
  renderer.render(scene, camera);
});

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  frameCamera();          // portrait crops the ring otherwise
}
addEventListener('resize', resize);
resize();

// ---------------------------------------------------------------- boot
drawLives();
syncHud();
showOverlay('ARENA', 'Move to dodge, the ship aims itself.<br><b>SPACE</b> (or tap the right side) to dash through a gap.', 'Start');

// ---------------------------------------------------------------- debug hooks (headless tests)
window.__ARENA = {
  info: () => ({
    state, wave, wavePhase, score, combo, lives, invulnT, shake, runT,
    player: { x: P.x, z: P.z, vx: P.vx, vz: P.vz, dashT: P.dashT, dashCd: P.dashCd },
    enemies: enemies.map(e => ({ kind: e.kind, x: e.x, z: e.z, hp: e.hp, spawnT: e.spawnT })),
    shots: shots.list.filter(s => s.active).length,
    hostile: hostileShots.list.filter(s => s.active).length,
    spawnQueue: spawnQueue.length,
  }),
  key: (code, down) => { keys[code] = !!down; },
  tick: (dt) => step(dt),
  start: () => { hideOverlay(); resetRun(); },
  dash: () => dash(),
  place: (x, z) => { P.x = x; P.z = z; P.vx = 0; P.vz = 0; },
  spawn: (kind, x, z) => spawnEnemy(kind, x, z, waveSpec(wave)),
  killAll: () => { for (let i = enemies.length - 1; i >= 0; i--) killEnemy(enemies[i], i); },
  ringInView: () => {
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();
    let maxX = 0, maxY = 0;
    const v = new THREE.Vector3();
    for (let i = 0; i < 32; i++) {
      const t = (i / 32) * Math.PI * 2;
      v.set(Math.cos(t) * ARENA_R, 0, Math.sin(t) * ARENA_R).project(camera);
      maxX = Math.max(maxX, Math.abs(v.x));
      maxY = Math.max(maxY, Math.abs(v.y));
    }
    return { maxX: +maxX.toFixed(3), maxY: +maxY.toFixed(3), fitsX: maxX <= 1, fitsY: maxY <= 1 };
  },
};
