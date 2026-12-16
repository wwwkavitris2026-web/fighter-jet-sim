// Main game controller: intro UI, input handling, targeting/radar scanning, and simulation loop.
import { MAPS, WORLD_HALF_SIZE } from './maps.js';
import { FighterJet, add, sub, scale, dot, len, norm } from './physics.js';
import { Renderer3D } from './engine3d.js';
import { EnemyJet, spawnMissile, updateCombat } from './ai.js';
import { CockpitHUD } from './hud.js';
import { SoundEngine } from './audio.js';

const introScreen = document.getElementById('intro-screen');
const gameScreen = document.getElementById('game-screen');
const mapCardsEl = document.getElementById('map-cards');
const glCanvas = document.getElementById('gl-canvas');
const hudCanvas = document.getElementById('hud-canvas');
const fullMapCanvas = document.getElementById('fullmap-canvas');

const helpOverlay = document.getElementById('help-overlay');
const mapOverlay = document.getElementById('map-overlay');
const endOverlay = document.getElementById('end-overlay');

const optMouseStick = document.getElementById('opt-mouse-stick');
const optInvertPitch = document.getElementById('opt-invert-pitch');
const optDifficulty = document.getElementById('opt-difficulty');

const btnLaunch = document.getElementById('btn-launch');
const btnMap = document.getElementById('btn-map');
const btnRadarZoom = document.getElementById('btn-radar-zoom');
const btnAudio = document.getElementById('btn-audio');
const btnHelp = document.getElementById('btn-help');
const btnPause = document.getElementById('btn-pause');

const sound = new SoundEngine();
const renderer = new Renderer3D(glCanvas);
const hud = new CockpitHUD(hudCanvas);

let selectedMap = MAPS[0];
let player = null;
let state = null;
let paused = false;
let running = false;
let lastTime = 0;

// Input state
const keys = new Set();
let mouseStickX = 0;
let mouseStickY = 0;
let mouseFiring = false;
let gunTimer = 0;
let flareCooldown = 0;
let trailTimer = 0;

// Populate Map Selection Cards on Intro
function renderMapCards() {
  mapCardsEl.innerHTML = '';
  for (const m of MAPS) {
    const card = document.createElement('div');
    card.className = `map-card ${m.id === selectedMap.id ? 'selected' : ''}`;
    card.innerHTML = `
      <div class="map-swatch" style="background:${m.swatch}"></div>
      <h3>${m.name}</h3>
      <p>${m.shortDesc}</p>
    `;
    card.addEventListener('click', () => {
      selectedMap = m;
      renderMapCards();
    });
    mapCardsEl.appendChild(card);
  }
}
renderMapCards();

function startMission() {
  sound.init();
  const difficulty = optDifficulty.value;
  const enemyCount = difficulty === 'rookie' ? 3 : difficulty === 'veteran' ? 5 : 8;

  renderer.loadMap(selectedMap);
  const [sx, sy, sz] = selectedMap.startPos;
  const maxGroundAhead = Math.max(
    selectedMap.getHeight(sx, sz),
    selectedMap.getHeight(sx, sz - 400),
    selectedMap.getHeight(sx, sz - 800)
  );
  player = new FighterJet([sx, Math.max(sy, maxGroundAhead + 480), sz]);

  const obstacles = selectedMap.buildObstacles(difficulty);
  const enemies = [];
  const callsigns = ['BANDIT-1', 'BANDIT-2', 'VIPER-X', 'COBRA-4', 'RAVEN-5', 'GHOST-6', 'TALON-7', 'APEX-8'];
  for (let i = 0; i < enemyCount; i++) {
    const angle = (i / enemyCount) * Math.PI * 1.4 - Math.PI * 0.7;
    const dist = 2400 + (i % 3) * 1100;
    const ex = Math.sin(angle) * dist;
    const ez = -Math.cos(angle) * dist + 400;
    const ey = Math.max(selectedMap.getHeight(ex, ez) + 450, 750 + (i % 3) * 260);
    enemies.push(new EnemyJet(`enemy-${i}`, callsigns[i], { x: ex, y: ey, z: ez }));
  }

  state = {
    time: 0,
    difficulty,
    obstacles,
    enemies,
    missiles: [],
    bullets: [],
    flares: [],
    explosions: [],
    trail: [{ x: player.pos.x, z: player.pos.z }],
    lockedTarget: enemies[0] || null,
    lockProgress: 0,
    kills: 0,
    score: 0,
    shotsFired: 0,
    missilesFired: 0,
    damageFlash: 0,
    incomingMissile: false,
    obstacleWarning: null,
    alertText: 'MISSION STARTED — GOOD HUNTING!',
    alertTimer: 3.0,
    ended: false,
    endReason: '',
  };

  paused = false;
  running = true;
  helpOverlay.classList.add('hidden');
  mapOverlay.classList.add('hidden');
  endOverlay.classList.add('hidden');
  introScreen.classList.remove('active');
  gameScreen.classList.add('active');
  document.getElementById('map-title-display').textContent = selectedMap.name.toUpperCase();
  btnRadarZoom.textContent = `RADAR ${(hud.getRadarRange() / 1000).toFixed(0)}KM`;

  lastTime = performance.now();
  requestAnimationFrame(loop);
}

function cycleTarget() {
  if (!state) return;
  const alive = state.enemies.filter((e) => e.alive);
  if (alive.length === 0) {
    state.lockedTarget = null;
    return;
  }
  // Sort by distance & forward alignment
  alive.sort((a, b) => len(sub(a.pos, player.pos)) - len(sub(b.pos, player.pos)));
  const curIdx = alive.indexOf(state.lockedTarget);
  state.lockedTarget = alive[(curIdx + 1) % alive.length];
  state.lockProgress = 0;
  sound.beep(720, 0.06, 0.12);
}

function fireMissile() {
  if (!state || !player.alive || paused || state.ended) return;
  if (player.missiles <= 0) {
    state.alertText = 'NO MISSILES REMAINING!';
    state.alertTimer = 1.6;
    return;
  }
  if (!state.lockedTarget || !state.lockedTarget.alive || state.lockProgress < 0.85) {
    state.alertText = 'NEED MISSILE LOCK! KEEP TARGET IN FRONT [TAB]';
    state.alertTimer = 1.8;
    sound.beep(320, 0.12, 0.14);
    return;
  }
  player.missiles--;
  state.missilesFired++;
  spawnMissile(state, player.pos, player.forward, state.lockedTarget, true, 'VIPER-1');
  sound.playMissileLaunch();
  state.lockProgress = 0.2;
}

function deployFlare() {
  if (!state || !player.alive || paused || state.ended || flareCooldown > 0) return;
  if (player.flares <= 0) return;
  player.flares--;
  flareCooldown = 0.45;
  sound.playFlare();
  for (const side of [-1, 1]) {
    state.flares.push({
      pos: add(player.pos, scale(player.right, side * 4)),
      vel: add(scale(player.vel, 0.35), add(scale(player.right, side * 38), { x: 0, y: -22, z: 0 })),
      life: 3.2,
    });
  }
}

function toggleModal(overlay) {
  if (!running || state?.ended) return;
  const isHidden = overlay.classList.contains('hidden');
  helpOverlay.classList.add('hidden');
  mapOverlay.classList.add('hidden');
  endOverlay.classList.add('hidden');
  if (isHidden) {
    overlay.classList.remove('hidden');
    paused = true;
    if (overlay === mapOverlay) {
      hud.drawFullMap(fullMapCanvas, player, selectedMap, state);
    }
  } else {
    paused = false;
  }
}

function showEndModal(victory) {
  state.ended = true;
  paused = true;
  sound.updateFlight(0, 0, 0, false, false);

  const title = document.getElementById('end-title');
  const subtitle = document.getElementById('end-subtitle');
  const statsEl = document.getElementById('end-stats');
  const btnResume = document.getElementById('btn-resume');

  btnResume.style.display = 'none';
  title.textContent = victory ? 'MISSION ACCOMPLISHED!' : 'AIRCRAFT LOST';
  title.style.color = victory ? '#4ade80' : '#ef4444';
  subtitle.textContent = victory
    ? `All enemy fighters neutralized over ${selectedMap.name}.`
    : state.endReason || 'Your fighter jet was destroyed.';

  const mins = Math.floor(state.time / 60);
  const secs = Math.floor(state.time % 60);
  statsEl.innerHTML = `
    <div class="stat-cell"><small>ENEMY JETS DOWN</small><strong>${state.kills} / ${state.enemies.length}</strong></div>
    <div class="stat-cell"><small>FINAL SCORE</small><strong>${state.score}</strong></div>
    <div class="stat-cell"><small>FLIGHT TIME</small><strong>${mins}m ${String(secs).padStart(2, '0')}s</strong></div>
    <div class="stat-cell"><small>HULL REMAINING</small><strong>${Math.round(player.hp)}%</strong></div>
  `;
  endOverlay.classList.remove('hidden');
}

function showPauseModal() {
  if (!running || state?.ended) return;
  const isHidden = endOverlay.classList.contains('hidden');
  helpOverlay.classList.add('hidden');
  mapOverlay.classList.add('hidden');
  if (isHidden) {
    paused = true;
    document.getElementById('end-title').textContent = 'MISSION PAUSED';
    document.getElementById('end-title').style.color = '#4ade80';
    document.getElementById('end-subtitle').textContent = `${selectedMap.name} — Press P or click Resume to continue flying.`;
    document.getElementById('btn-resume').style.display = 'inline-block';
    document.getElementById('end-stats').innerHTML = `
      <div class="stat-cell"><small>HOSTILES DESTROYED</small><strong>${state.kills} / ${state.enemies.length}</strong></div>
      <div class="stat-cell"><small>SCORE</small><strong>${state.score}</strong></div>
    `;
    endOverlay.classList.remove('hidden');
  } else {
    endOverlay.classList.add('hidden');
    paused = false;
  }
}

// Button listeners
btnLaunch.addEventListener('click', startMission);
btnMap.addEventListener('click', () => toggleModal(mapOverlay));
document.getElementById('btn-close-map').addEventListener('click', () => toggleModal(mapOverlay));
btnHelp.addEventListener('click', () => toggleModal(helpOverlay));
document.getElementById('btn-close-help').addEventListener('click', () => toggleModal(helpOverlay));
btnPause.addEventListener('click', showPauseModal);

btnRadarZoom.addEventListener('click', () => {
  const r = hud.cycleRadarRange();
  btnRadarZoom.textContent = `RADAR ${(r / 1000).toFixed(0)}KM`;
  sound.beep(980, 0.05, 0.1);
});

btnAudio.addEventListener('click', () => {
  sound.init();
  sound.setMuted(!sound.muted);
  btnAudio.textContent = sound.muted ? 'SOUND: OFF' : 'SOUND: ON';
});

document.getElementById('btn-resume').addEventListener('click', showPauseModal);
document.getElementById('btn-restart').addEventListener('click', startMission);
document.getElementById('btn-back-intro').addEventListener('click', () => {
  running = false;
  paused = true;
  sound.updateFlight(0, 0, 0, false, false);
  gameScreen.classList.remove('active');
  introScreen.classList.add('active');
});

// Keyboard events
window.addEventListener('keydown', (e) => {
  if (!running) return;
  const code = e.code;
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(code)) {
    e.preventDefault();
  }
  keys.add(code);

  if (code === 'KeyB' && player && !paused) {
    player.airbrake = !player.airbrake;
    sound.beep(550, 0.06, 0.1);
  } else if (code === 'Tab' && !paused) {
    cycleTarget();
  } else if ((code === 'KeyX' || code === 'Enter') && !paused) {
    fireMissile();
  } else if (code === 'KeyC' && !paused) {
    deployFlare();
  } else if (code === 'KeyM') {
    toggleModal(mapOverlay);
  } else if (code === 'KeyH') {
    toggleModal(helpOverlay);
  } else if (code === 'KeyP' || code === 'Escape') {
    if (!mapOverlay.classList.contains('hidden')) toggleModal(mapOverlay);
    else if (!helpOverlay.classList.contains('hidden')) toggleModal(helpOverlay);
    else showPauseModal();
  } else if (code === 'BracketLeft' || code === 'BracketRight') {
    const r = hud.cycleRadarRange();
    btnRadarZoom.textContent = `RADAR ${(r / 1000).toFixed(0)}KM`;
  }
});

window.addEventListener('keyup', (e) => {
  keys.delete(e.code);
});

// Mouse stick & weapons
glCanvas.addEventListener('mousemove', (e) => {
  if (!running || paused || !optMouseStick.checked) {
    mouseStickX = 0;
    mouseStickY = 0;
    return;
  }
  const rect = glCanvas.getBoundingClientRect();
  const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
  // Small central deadzone
  mouseStickX = Math.abs(nx) < 0.08 ? 0 : Math.max(-1, Math.min(1, nx * 1.25));
  mouseStickY = Math.abs(ny) < 0.08 ? 0 : Math.max(-1, Math.min(1, ny * 1.25));
});

glCanvas.addEventListener('mousedown', (e) => {
  if (!running || paused) return;
  if (e.button === 0) mouseFiring = true;
  if (e.button === 2) fireMissile();
});
window.addEventListener('mouseup', (e) => {
  if (e.button === 0) mouseFiring = false;
});
glCanvas.addEventListener('contextmenu', (e) => e.preventDefault());

glCanvas.addEventListener('wheel', (e) => {
  if (!running || paused || !player) return;
  player.throttle = Math.max(0, Math.min(1, player.throttle - Math.sign(e.deltaY) * 0.06));
});

function gatherControls() {
  const realisticPitch = optInvertPitch.checked;
  let pitch = 0;
  let roll = 0;
  let yaw = 0;

  const upKey = keys.has('KeyW') || keys.has('ArrowUp');
  const downKey = keys.has('KeyS') || keys.has('ArrowDown');
  if (upKey) pitch += realisticPitch ? -1 : 1;
  if (downKey) pitch += realisticPitch ? 1 : -1;

  if (keys.has('KeyA') || keys.has('ArrowLeft')) roll -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) roll += 1;
  if (keys.has('KeyQ')) yaw -= 1;
  if (keys.has('KeyE')) yaw += 1;

  if (optMouseStick.checked) {
    roll = Math.max(-1, Math.min(1, roll + mouseStickX));
    pitch = Math.max(-1, Math.min(1, pitch + (realisticPitch ? mouseStickY : -mouseStickY)));
  }

  return {
    pitch,
    roll,
    yaw,
    throttleUp: keys.has('ShiftLeft') || keys.has('ShiftRight') || keys.has('KeyR'),
    throttleDown: keys.has('ControlLeft') || keys.has('ControlRight') || keys.has('KeyF'),
  };
}

function updateSensorsAndLock(dt) {
  // Auto-select alive target if current target died
  if (!state.lockedTarget || !state.lockedTarget.alive) {
    const alive = state.enemies.filter((e) => e.alive);
    state.lockedTarget = alive.length > 0 ? alive[0] : null;
    state.lockProgress = 0;
  }

  // Missile lock progression when target is inside front cone (< 30 deg) & < 5000m
  if (state.lockedTarget && state.lockedTarget.alive) {
    const toT = sub(state.lockedTarget.pos, player.pos);
    const dist = len(toT);
    const align = dot(player.forward, norm(toT));
    if (align > 0.87 && dist < 5200) {
      state.lockProgress = Math.min(1, state.lockProgress + dt * 0.72);
    } else {
      state.lockProgress = Math.max(0, state.lockProgress - dt * 0.9);
    }
  } else {
    state.lockProgress = 0;
  }

  // Detect incoming missiles targeting player
  state.incomingMissile = state.missiles.some(
    (m) => !m.fromPlayer && !m.decoyed && m.target === player
  );

  // Forward obstacle detector (scans obstacles along flight path within 1150m)
  state.obstacleWarning = null;
  for (const obs of state.obstacles) {
    if (obs.type === 'tower' && obs.alive === false) continue;
    const obsPos = { x: obs.x, y: obs.y + obs.height * 0.5, z: obs.z };
    const toObs = sub(obsPos, player.pos);
    const dist = len(toObs);
    if (dist < 1150 && dot(player.forward, norm(toObs)) > 0.86) {
      if (player.pos.y < obs.y + obs.height + 90) {
        state.obstacleWarning = `${obs.name.toUpperCase()} (${Math.round(dist)}m)`;
        break;
      }
    }
  }

  // Soft theater boundary reminder & turnback
  if (Math.abs(player.pos.x) > WORLD_HALF_SIZE - 450 || Math.abs(player.pos.z) > WORLD_HALF_SIZE - 450) {
    state.alertText = 'LEAVING COMBAT ZONE — RETURN TO AREA';
    state.alertTimer = 0.8;
    // Gentle turn toward center if very close to edge
    if (Math.abs(player.pos.x) > WORLD_HALF_SIZE - 150 || Math.abs(player.pos.z) > WORLD_HALF_SIZE - 150) {
      player.pos.x = Math.max(-WORLD_HALF_SIZE + 160, Math.min(WORLD_HALF_SIZE - 160, player.pos.x));
      player.pos.z = Math.max(-WORLD_HALF_SIZE + 160, Math.min(WORLD_HALF_SIZE - 160, player.pos.z));
    }
  }
}

function loop(now) {
  if (!running) return;
  const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
  lastTime = now;

  if (!paused && !state.ended) {
    state.time += dt;
    if (state.damageFlash > 0) state.damageFlash = Math.max(0, state.damageFlash - dt * 1.4);
    if (state.alertTimer > 0) state.alertTimer = Math.max(0, state.alertTimer - dt);
    if (flareCooldown > 0) flareCooldown -= dt;

    const controls = gatherControls();
    player.update(dt, controls);

    // Cannon firing
    gunTimer -= dt;
    if ((keys.has('Space') || mouseFiring) && player.alive && player.ammo > 0 && gunTimer <= 0) {
      gunTimer = 0.085;
      player.ammo--;
      state.shotsFired++;
      sound.playCannon();
      const spread = 0.009;
      const dir = norm({
        x: player.forward.x + (Math.random() - 0.5) * spread,
        y: player.forward.y + (Math.random() - 0.5) * spread,
        z: player.forward.z + (Math.random() - 0.5) * spread,
      });
      state.bullets.push({
        pos: add(player.pos, add(scale(player.forward, 10), scale(player.up, -1))),
        vel: add(scale(dir, 820), player.vel),
        fromPlayer: true,
        life: 1.9,
      });
    }

    updateCombat(dt, player, selectedMap, state, sound, state.difficulty);
    updateSensorsAndLock(dt);

    // Record map flight trail
    trailTimer += dt;
    if (trailTimer > 1.2) {
      trailTimer = 0;
      state.trail.push({ x: player.pos.x, z: player.pos.z });
      if (state.trail.length > 180) state.trail.shift();
    }

    const hasWarning = state.incomingMissile || Boolean(state.obstacleWarning) || player.stall;
    sound.updateFlight(player.throttle, player.speed, state.lockProgress, hasWarning, player.alive);

    // Check victory / defeat
    const aliveEnemies = state.enemies.filter((e) => e.alive).length;
    if (aliveEnemies === 0) {
      showEndModal(true);
    } else if (!player.alive) {
      showEndModal(false);
    }
  } else {
    sound.updateFlight(0, 0, 0, false, false);
    if (!mapOverlay.classList.contains('hidden')) {
      hud.drawFullMap(fullMapCanvas, player, selectedMap, state);
    }
  }

  renderer.render(player, state);
  hud.render(dt, player, selectedMap, state, renderer);

  requestAnimationFrame(loop);
}
