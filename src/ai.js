// Enemy fighter AI, SAM radar towers, missiles, cannon projectiles, flares, and collisions.
import { add, sub, scale, dot, cross, len, norm, rotateAroundAxis } from './physics.js';
import { WORLD_HALF_SIZE } from './maps.js';

export class EnemyJet {
  constructor(id, callsign, pos, speed = 175) {
    this.id = id;
    this.callsign = callsign;
    this.pos = { ...pos };
    this.forward = norm({ x: -pos.x, y: 0, z: -pos.z });
    this.up = { x: 0, y: 1, z: 0 };
    this.right = norm(cross(this.forward, this.up));
    this.speed = speed;
    this.hp = 100;
    this.maxHp = 100;
    this.alive = true;

    this.fireCooldown = 1.5 + Math.random() * 2;
    this.missileCooldown = 8 + Math.random() * 6;
    this.evadeTimer = 0;
    this.rolePhase = Math.random() * Math.PI * 2;
  }

  steerToward(targetDir, maxTurnRate, dt) {
    const desired = norm(targetDir);
    const axis = cross(this.forward, desired);
    const axisLen = len(axis);
    if (axisLen < 1e-5) return;

    const angle = Math.acos(Math.max(-1, Math.min(1, dot(this.forward, desired))));
    const step = Math.min(angle, maxTurnRate * dt);
    const rotAxis = scale(axis, 1 / axisLen);

    this.forward = norm(rotateAroundAxis(this.forward, rotAxis, step));
    // Bank wings realistically toward the turn
    const worldUp = { x: 0, y: 1, z: 0 };
    const turnRight = dot(desired, this.right);
    const desiredUp = norm(add(worldUp, scale(this.right, turnRight * 1.4)));
    this.up.x += (desiredUp.x - this.up.x) * Math.min(1, 3.2 * dt);
    this.up.y += (desiredUp.y - this.up.y) * Math.min(1, 3.2 * dt);
    this.up.z += (desiredUp.z - this.up.z) * Math.min(1, 3.2 * dt);
    this.right = norm(cross(this.forward, this.up));
    this.up = norm(cross(this.right, this.forward));
  }

  update(dt, player, map, state, difficulty) {
    if (!this.alive) return;

    const toPlayer = sub(player.pos, this.pos);
    const dist = len(toPlayer);
    const dirToPlayer = norm(toPlayer);

    // Terrain avoidance
    const groundY = map.getHeight(this.pos.x, this.pos.z);
    const aheadX = this.pos.x + this.forward.x * 450;
    const aheadZ = this.pos.z + this.forward.z * 450;
    const aheadGroundY = map.getHeight(aheadX, aheadZ);
    const minSafeAlt = Math.max(groundY, aheadGroundY) + 260;

    let goalDir = dirToPlayer;
    if (this.pos.y < minSafeAlt) {
      goalDir = norm({ x: this.forward.x, y: 0.75, z: this.forward.z });
    } else if (dist < 420) {
      // Break off to avoid collision
      this.evadeTimer = 2.6;
    }

    if (this.evadeTimer > 0) {
      this.evadeTimer -= dt;
      const side = Math.sin(this.rolePhase + state.time) > 0 ? 1 : -1;
      goalDir = norm(add(scale(this.right, side * 0.9), { x: 0, y: 0.25, z: 0 }));
    } else if (dist > 4500) {
      goalDir = dirToPlayer;
    } else {
      // Tactical weaving
      const weave = Math.sin(state.time * 0.7 + this.rolePhase) * 0.28;
      goalDir = norm(add(dirToPlayer, scale(this.right, weave)));
    }

    // Keep inside theater
    if (Math.abs(this.pos.x) > WORLD_HALF_SIZE - 800 || Math.abs(this.pos.z) > WORLD_HALF_SIZE - 800) {
      goalDir = norm({ x: -this.pos.x, y: 0.15, z: -this.pos.z });
    }

    const turnRate = difficulty === 'rookie' ? 0.48 : difficulty === 'veteran' ? 0.68 : 0.88;
    this.steerToward(goalDir, turnRate, dt);

    const targetSpeed = difficulty === 'rookie' ? 148 : difficulty === 'veteran' ? 178 : 205;
    this.speed += (targetSpeed - this.speed) * Math.min(1, 2 * dt);
    this.pos = add(this.pos, scale(this.forward, this.speed * dt));

    // Prevent ground clip
    const floor = map.getHeight(this.pos.x, this.pos.z) + 45;
    if (this.pos.y < floor) this.pos.y = floor;

    // Weapons engagement
    this.fireCooldown -= dt;
    this.missileCooldown -= dt;

    const align = dot(this.forward, dirToPlayer);
    if (player.alive && dist < 1550 && align > 0.965 && this.fireCooldown <= 0) {
      this.fireCooldown = difficulty === 'rookie' ? 0.28 : 0.16;
      const spread = difficulty === 'rookie' ? 0.045 : 0.022;
      const shotDir = norm({
        x: this.forward.x + (Math.random() - 0.5) * spread,
        y: this.forward.y + (Math.random() - 0.5) * spread,
        z: this.forward.z + (Math.random() - 0.5) * spread,
      });
      state.bullets.push({
        pos: add(this.pos, scale(this.forward, 14)),
        vel: add(scale(shotDir, 760), scale(this.forward, this.speed * 0.4)),
        fromPlayer: false,
        life: 2.2,
      });
    }

    const missileInterval = difficulty === 'rookie' ? 18 : difficulty === 'veteran' ? 12 : 8.5;
    if (player.alive && dist < 3600 && dist > 650 && align > 0.88 && this.missileCooldown <= 0) {
      this.missileCooldown = missileInterval + Math.random() * 4;
      spawnMissile(state, this.pos, this.forward, player, false, this.callsign);
    }
  }
}

export function spawnMissile(state, origin, dir, target, fromPlayer, launcherName = '') {
  const f = norm(dir);
  const up = Math.abs(f.y) > 0.9 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
  const right = norm(cross(f, up));
  const realUp = norm(cross(right, f));
  state.missiles.push({
    pos: add(origin, scale(f, 12)),
    forward: f,
    up: realUp,
    right,
    speed: fromPlayer ? 490 : 390,
    target,
    fromPlayer,
    launcherName,
    life: 9.5,
    decoyed: false,
  });
}

export function spawnExplosion(state, pos, radius = 32, sound = null, playerPos = null) {
  state.explosions.push({
    pos: { ...pos },
    radius,
    life: 0.75,
    maxLife: 0.75,
  });
  if (sound && playerPos) {
    sound.playExplosion(len(sub(pos, playerPos)));
  }
}

export function updateCombat(dt, player, map, state, sound, difficulty) {
  // Update SAM radar towers
  for (const obs of state.obstacles) {
    if (obs.type !== 'tower' || !obs.hasRadar || obs.alive === false) continue;
    obs.cooldown = (obs.cooldown ?? (6 + Math.random() * 5)) - dt;
    const towerTop = { x: obs.x, y: obs.y + obs.height * 0.9, z: obs.z };
    const dist = len(sub(player.pos, towerTop));
    if (player.alive && dist < 3200 && obs.cooldown <= 0) {
      obs.cooldown = difficulty === 'rookie' ? 20 : difficulty === 'veteran' ? 13 : 9;
      const dir = norm(sub(player.pos, towerTop));
      spawnMissile(state, towerTop, dir, player, false, obs.name);
      state.alertText = `SAM LAUNCH DETECTED — ${obs.name.toUpperCase()}!`;
      state.alertTimer = 2.6;
    }
  }

  // Update enemies
  for (const enemy of state.enemies) {
    enemy.update(dt, player, map, state, difficulty);
  }

  // Update flares
  for (let i = state.flares.length - 1; i >= 0; i--) {
    const f = state.flares[i];
    f.life -= dt;
    f.vel.y -= 9.8 * dt;
    f.pos = add(f.pos, scale(f.vel, dt));
    if (f.life <= 0) state.flares.splice(i, 1);
  }

  // Update bullets
  for (let i = state.bullets.length - 1; i >= 0; i--) {
    const b = state.bullets[i];
    b.life -= dt;
    b.pos = add(b.pos, scale(b.vel, dt));

    let hit = false;
    if (b.fromPlayer) {
      for (const enemy of state.enemies) {
        if (!enemy.alive) continue;
        if (len(sub(b.pos, enemy.pos)) < 26) {
          enemy.hp -= 24;
          hit = true;
          spawnExplosion(state, b.pos, 10);
          if (enemy.hp <= 0) {
            enemy.alive = false;
            state.kills++;
            state.score += 500;
            spawnExplosion(state, enemy.pos, 48, sound, player.pos);
            state.alertText = `SPLASH ONE! ${enemy.callsign} DESTROYED`;
            state.alertTimer = 2.5;
          }
          break;
        }
      }
      if (!hit) {
        for (const obs of state.obstacles) {
          if (obs.type !== 'tower' || obs.alive === false) continue;
          const dx = b.pos.x - obs.x;
          const dz = b.pos.z - obs.z;
          if (dx * dx + dz * dz < (obs.radius + 14) ** 2 && b.pos.y >= obs.y && b.pos.y <= obs.y + obs.height + 15) {
            obs.hp -= 20;
            hit = true;
            spawnExplosion(state, b.pos, 10);
            if (obs.hp <= 0) {
              obs.alive = false;
              state.score += 250;
              spawnExplosion(state, { x: obs.x, y: obs.y + obs.height * 0.5, z: obs.z }, 40, sound, player.pos);
              state.alertText = `${obs.name.toUpperCase()} NEUTRALIZED`;
              state.alertTimer = 2.2;
            }
            break;
          }
        }
      }
    } else if (player.alive && len(sub(b.pos, player.pos)) < 16) {
      player.hp = Math.max(0, player.hp - (difficulty === 'rookie' ? 5 : 9));
      hit = true;
      state.damageFlash = 0.45;
      sound.beep(260, 0.14, 0.25, 'sawtooth');
    }

    if (hit || b.life <= 0 || b.pos.y < map.getHeight(b.pos.x, b.pos.z)) {
      state.bullets.splice(i, 1);
    }
  }

  // Update missiles
  for (let i = state.missiles.length - 1; i >= 0; i--) {
    const m = state.missiles[i];
    m.life -= dt;

    // Check flare decoy for incoming enemy missiles
    if (!m.fromPlayer && !m.decoyed && state.flares.length > 0) {
      for (const fl of state.flares) {
        if (len(sub(m.pos, fl.pos)) < 290) {
          m.decoyed = true;
          m.target = fl;
          break;
        }
      }
    }

    if (m.target && (m.target.alive !== false)) {
      const targetPos = m.target.pos || { x: m.target.x, y: m.target.y + (m.target.height || 0) * 0.6, z: m.target.z };
      const toT = sub(targetPos, m.pos);
      const dist = len(toT);
      const desired = norm(toT);
      const axis = cross(m.forward, desired);
      const al = len(axis);
      if (al > 1e-5) {
        const maxTurn = (m.fromPlayer ? 2.4 : 1.55) * dt;
        const ang = Math.min(maxTurn, Math.acos(Math.max(-1, Math.min(1, dot(m.forward, desired)))));
        m.forward = norm(rotateAroundAxis(m.forward, scale(axis, 1 / al), ang));
        m.right = norm(cross(m.forward, { x: 0, y: 1, z: 0 }));
        m.up = norm(cross(m.right, m.forward));
      }

      if (m.fromPlayer && dist < 34) {
        if (m.target instanceof EnemyJet) {
          m.target.hp = 0;
          m.target.alive = false;
          state.kills++;
          state.score += 500;
          spawnExplosion(state, m.target.pos, 52, sound, player.pos);
          state.alertText = `MISSILE HIT! ${m.target.callsign} DOWN`;
          state.alertTimer = 2.6;
        } else if (m.target.type === 'tower') {
          m.target.alive = false;
          state.score += 250;
          spawnExplosion(state, targetPos, 45, sound, player.pos);
          state.alertText = `${m.target.name.toUpperCase()} DESTROYED`;
          state.alertTimer = 2.4;
        }
        state.missiles.splice(i, 1);
        continue;
      } else if (!m.fromPlayer && !m.decoyed && player.alive && dist < 24) {
        player.hp = Math.max(0, player.hp - (difficulty === 'rookie' ? 24 : 36));
        state.damageFlash = 0.8;
        spawnExplosion(state, player.pos, 32, sound, player.pos);
        state.missiles.splice(i, 1);
        continue;
      } else if (m.decoyed && dist < 26) {
        spawnExplosion(state, m.pos, 22, sound, player.pos);
        state.missiles.splice(i, 1);
        continue;
      }
    }

    m.pos = add(m.pos, scale(m.forward, m.speed * dt));
    if (m.life <= 0 || m.pos.y < map.getHeight(m.pos.x, m.pos.z)) {
      spawnExplosion(state, m.pos, 18);
      state.missiles.splice(i, 1);
    }
  }

  // Update explosions
  for (let i = state.explosions.length - 1; i >= 0; i--) {
    state.explosions[i].life -= dt;
    if (state.explosions[i].life <= 0) state.explosions.splice(i, 1);
  }

  // Player terrain & obstacle collision check
  if (player.alive) {
    const terrainY = map.getHeight(player.pos.x, player.pos.z);
    if (player.pos.y <= terrainY + 4) {
      player.hp = 0;
      player.alive = false;
      spawnExplosion(state, player.pos, 60, sound, player.pos);
      state.endReason = 'TERRAIN IMPACT — ALTITUDE TOO LOW';
    } else {
      for (const obs of state.obstacles) {
        if (obs.type === 'tower' && obs.alive === false) continue;
        const dx = player.pos.x - obs.x;
        const dz = player.pos.z - obs.z;
        const horiz = Math.hypot(dx, dz);
        // Tapered collision for conical rocks
        const relH = (player.pos.y - obs.y) / Math.max(1, obs.height);
        if (relH >= 0 && relH <= 1.02) {
          const effR = obs.type === 'rock' ? obs.radius * (1.02 - relH * 0.85) : obs.radius;
          if (horiz < effR + 5) {
            player.hp = 0;
            player.alive = false;
            spawnExplosion(state, player.pos, 60, sound, player.pos);
            state.endReason = `COLLIDED WITH ${obs.name.toUpperCase()}`;
            break;
          }
        }
      }
    }

    if (player.hp <= 0 && player.alive) {
      player.alive = false;
      spawnExplosion(state, player.pos, 60, sound, player.pos);
      state.endReason = 'AIRCRAFT SHOT DOWN BY ENEMY FIRE';
    }
  }
}
