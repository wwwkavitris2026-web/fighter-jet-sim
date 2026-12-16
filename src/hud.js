// Fighter Jet Cockpit Interior, Green HUD, Sweeping Radar (Left MFD), Mini-Map/RWR (Right MFD), and Full Tactical Map.
import { WORLD_HALF_SIZE } from './maps.js';
import { sub, dot, len } from './physics.js';

const RADAR_RANGES = [4000, 8000, 14000]; // meters

export class CockpitHUD {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.radarRangeIdx = 1; // default 8000m
    this.sweepAngle = 0;
    this.terrainGridCache = null;
    this.cachedMapId = null;
  }

  cycleRadarRange() {
    this.radarRangeIdx = (this.radarRangeIdx + 1) % RADAR_RANGES.length;
    return RADAR_RANGES[this.radarRangeIdx];
  }

  getRadarRange() {
    return RADAR_RANGES[this.radarRangeIdx];
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.floor(this.canvas.clientWidth * dpr);
    const h = Math.floor(this.canvas.clientHeight * dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    return { w, h, dpr };
  }

  ensureTerrainCache(map) {
    if (this.cachedMapId === map.id && this.terrainGridCache) return;
    this.cachedMapId = map.id;
    const size = 90;
    const off = document.createElement('canvas');
    off.width = size;
    off.height = size;
    const octx = off.getContext('2d');
    const img = octx.createImageData(size, size);
    const span = WORLD_HALF_SIZE * 2;
    for (let py = 0; py < size; py++) {
      const z = -WORLD_HALF_SIZE + (py / (size - 1)) * span;
      for (let px = 0; px < size; px++) {
        const x = -WORLD_HALF_SIZE + (px / (size - 1)) * span;
        const h = map.getHeight(x, z);
        const idx = (py * size + px) * 4;
        if (map.id === 'ocean' && h <= 6) {
          img.data[idx] = 8;
          img.data[idx + 1] = 28;
          img.data[idx + 2] = 48;
          img.data[idx + 3] = 255;
        } else {
          const normH = Math.min(1, h / 1100);
          img.data[idx] = Math.floor(20 + normH * 85);
          img.data[idx + 1] = Math.floor(45 + normH * 115);
          img.data[idx + 2] = Math.floor(32 + normH * 55);
          img.data[idx + 3] = 255;
        }
      }
    }
    octx.putImageData(img, 0, 0);
    this.terrainGridCache = off;
  }

  render(dt, player, map, state, renderer) {
    const { w, h, dpr } = this.resize();
    const ctx = this.ctx;
    ctx.clearRect(0, 0, w, h);

    this.ensureTerrainCache(map);
    this.sweepAngle = (this.sweepAngle + dt * 2.6) % (Math.PI * 2);

    // High-G & Damage screen effects
    if (player.gForce > 6.5) {
      const alpha = Math.min(0.45, (player.gForce - 6.5) * 0.12);
      const grad = ctx.createRadialGradient(w / 2, h / 2, h * 0.25, w / 2, h / 2, w * 0.65);
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(1, `rgba(0,0,0,${alpha})`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    }
    if (state.damageFlash > 0) {
      ctx.fillStyle = `rgba(239, 68, 68, ${Math.min(0.42, state.damageFlash * 0.55)})`;
      ctx.fillRect(0, 0, w, h);
    }

    // 1. Draw Green Fighter HUD (behind cockpit frame edges)
    this.drawFighterHUD(ctx, w, h, dpr, player, map, state, renderer);

    // 2. Draw Physical Cockpit Frame, Glareshield, Stick, Throttle & MFDs
    this.drawCockpitInterior(ctx, w, h, dpr, player, map, state);
  }

  drawFighterHUD(ctx, w, h, dpr, player, map, state, renderer) {
    const cx = w / 2;
    const cy = h * 0.43;
    const hudCol = '#4ade80';
    const warnCol = '#f87171';
    const amberCol = '#fbbf24';

    ctx.save();
    ctx.strokeStyle = hudCol;
    ctx.fillStyle = hudCol;
    ctx.lineWidth = Math.max(1.4, 1.6 * dpr);
    ctx.font = `700 ${Math.round(12 * dpr)}px Consolas, monospace`;

    // HUD Glass Combiner subtle tint & frame
    const glassW = Math.min(w * 0.36, 460 * dpr);
    const glassH = Math.min(h * 0.46, 360 * dpr);
    ctx.save();
    ctx.fillStyle = 'rgba(34, 197, 94, 0.035)';
    ctx.strokeStyle = 'rgba(74, 222, 128, 0.28)';
    ctx.lineWidth = 2 * dpr;
    ctx.beginPath();
    ctx.roundRect(cx - glassW / 2, cy - glassH / 2, glassW, glassH, 18 * dpr);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // Pitch Ladder clipped inside central HUD region
    ctx.save();
    ctx.beginPath();
    ctx.rect(cx - glassW * 0.46, cy - glassH * 0.44, glassW * 0.92, glassH * 0.88);
    ctx.clip();

    const pxPerDeg = 5.2 * dpr;
    const rollRad = (player.rollDeg * Math.PI) / 180;
    ctx.translate(cx, cy);
    ctx.rotate(-rollRad);
    ctx.translate(0, player.pitchDeg * pxPerDeg);

    for (let deg = -60; deg <= 60; deg += 10) {
      const y = -deg * pxPerDeg;
      if (deg === 0) {
        // Horizon line
        ctx.beginPath();
        ctx.moveTo(-140 * dpr, y);
        ctx.lineTo(-32 * dpr, y);
        ctx.moveTo(32 * dpr, y);
        ctx.lineTo(140 * dpr, y);
        ctx.stroke();
      } else {
        ctx.save();
        if (deg < 0) ctx.setLineDash([5 * dpr, 4 * dpr]);
        const half = 48 * dpr;
        const gap = 22 * dpr;
        const tick = deg > 0 ? 7 * dpr : -7 * dpr;
        ctx.beginPath();
        ctx.moveTo(-half, y);
        ctx.lineTo(-gap, y);
        ctx.moveTo(-half, y);
        ctx.lineTo(-half, y + tick);
        ctx.moveTo(gap, y);
        ctx.lineTo(half, y);
        ctx.moveTo(half, y);
        ctx.lineTo(half, y + tick);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.textAlign = 'right';
        ctx.fillText(`${deg}`, -half - 5 * dpr, y + 4 * dpr);
        ctx.textAlign = 'left';
        ctx.fillText(`${deg}`, half + 5 * dpr, y + 4 * dpr);
        ctx.restore();
      }
    }
    ctx.restore();

    // Boresight / Gun Cross at screen center of view
    const centerProj = renderer.projectToScreen(
      {
        x: player.pos.x + player.forward.x * 1200,
        y: player.pos.y + player.forward.y * 1200,
        z: player.pos.z + player.forward.z * 1200,
      },
      w,
      h
    );
    const bx = centerProj ? centerProj.x : cx;
    const by = centerProj ? centerProj.y : cy;

    // Gun reticle
    ctx.beginPath();
    ctx.arc(bx, by, 10 * dpr, 0, Math.PI * 2);
    ctx.moveTo(bx - 18 * dpr, by);
    ctx.lineTo(bx - 10 * dpr, by);
    ctx.moveTo(bx + 10 * dpr, by);
    ctx.lineTo(bx + 18 * dpr, by);
    ctx.moveTo(bx, by - 18 * dpr);
    ctx.lineTo(bx, by - 10 * dpr);
    ctx.stroke();

    // Flight Path Vector (velocity vector)
    const fpvProj = renderer.projectToScreen(
      {
        x: player.pos.x + player.vel.x * 8,
        y: player.pos.y + player.vel.y * 8,
        z: player.pos.z + player.vel.z * 8,
      },
      w,
      h
    );
    if (fpvProj && fpvProj.inView) {
      ctx.beginPath();
      ctx.arc(fpvProj.x, fpvProj.y, 7 * dpr, 0, Math.PI * 2);
      ctx.moveTo(fpvProj.x - 14 * dpr, fpvProj.y);
      ctx.lineTo(fpvProj.x - 7 * dpr, fpvProj.y);
      ctx.moveTo(fpvProj.x + 7 * dpr, fpvProj.y);
      ctx.lineTo(fpvProj.x + 14 * dpr, fpvProj.y);
      ctx.moveTo(fpvProj.x, fpvProj.y - 7 * dpr);
      ctx.lineTo(fpvProj.x, fpvProj.y - 13 * dpr);
      ctx.stroke();
    }

    // Airspeed Tape (Left of HUD)
    const knots = Math.round(player.speed * 1.94384);
    const mach = (player.speed / 340).toFixed(2);
    const spdX = cx - glassW * 0.42;
    ctx.strokeRect(spdX - 54 * dpr, cy - 14 * dpr, 52 * dpr, 26 * dpr);
    ctx.textAlign = 'right';
    ctx.font = `700 ${Math.round(14 * dpr)}px Consolas, monospace`;
    ctx.fillText(`${knots}`, spdX - 8 * dpr, cy + 4 * dpr);
    ctx.font = `700 ${Math.round(10 * dpr)}px Consolas, monospace`;
    ctx.fillText(`M ${mach}`, spdX - 6 * dpr, cy + 28 * dpr);
    ctx.fillText(`KTS`, spdX - 6 * dpr, cy - 20 * dpr);

    // Altitude Tape (Right of HUD)
    const altFt = Math.round(player.pos.y * 3.28084);
    const groundFt = Math.round(Math.max(0, (player.pos.y - map.getHeight(player.pos.x, player.pos.z)) * 3.28084));
    const altX = cx + glassW * 0.42;
    ctx.strokeRect(altX + 2 * dpr, cy - 14 * dpr, 64 * dpr, 26 * dpr);
    ctx.textAlign = 'left';
    ctx.font = `700 ${Math.round(14 * dpr)}px Consolas, monospace`;
    ctx.fillText(`${altFt}`, altX + 8 * dpr, cy + 4 * dpr);
    ctx.font = `700 ${Math.round(10 * dpr)}px Consolas, monospace`;
    ctx.fillText(`R ${groundFt}`, altX + 6 * dpr, cy + 28 * dpr);
    ctx.fillText(`ALT FT`, altX + 6 * dpr, cy - 20 * dpr);

    // Top Heading Compass
    const hdg = Math.round(player.headingDeg) % 360;
    const compY = cy - glassH * 0.43;
    ctx.strokeRect(cx - 26 * dpr, compY - 12 * dpr, 52 * dpr, 22 * dpr);
    ctx.textAlign = 'center';
    ctx.font = `700 ${Math.round(13 * dpr)}px Consolas, monospace`;
    ctx.fillText(String(hdg).padStart(3, '0'), cx, compY + 4 * dpr);

    // G-Force, Throttle, AOA readouts
    ctx.textAlign = 'left';
    ctx.font = `700 ${Math.round(11 * dpr)}px Consolas, monospace`;
    ctx.fillText(`G  ${player.gForce.toFixed(1)}`, spdX - 54 * dpr, cy + 68 * dpr);
    ctx.fillText(`AOA ${player.aoaDeg.toFixed(1)}°`, spdX - 54 * dpr, cy + 84 * dpr);
    ctx.fillText(`THR ${Math.round(player.throttle * 100)}%${player.afterburner ? ' AB' : ''}`, spdX - 54 * dpr, cy + 100 * dpr);

    // Target Designator (TD) Boxes for Enemy Jets & Gun Lead Pipper
    for (const enemy of state.enemies) {
      if (!enemy.alive) continue;
      const isLocked = state.lockedTarget === enemy;
      const dist = len(sub(enemy.pos, player.pos));
      const p = renderer.projectToScreen(enemy.pos, w, h);

      if (p && p.inView) {
        ctx.save();
        ctx.strokeStyle = isLocked ? '#ef4444' : '#fbbf24';
        ctx.fillStyle = isLocked ? '#ef4444' : '#fbbf24';
        const s = isLocked ? 18 * dpr : 13 * dpr;
        if (!isLocked) ctx.setLineDash([4 * dpr, 3 * dpr]);
        ctx.strokeRect(p.x - s, p.y - s, s * 2, s * 2);
        ctx.setLineDash([]);
        ctx.font = `700 ${Math.round(10 * dpr)}px Consolas, monospace`;
        ctx.textAlign = 'center';
        const distStr = dist >= 1000 ? `${(dist / 1000).toFixed(1)}km` : `${Math.round(dist)}m`;
        ctx.fillText(`${enemy.callsign} ${distStr}`, p.x, p.y - s - 6 * dpr);

        // Enemy HP bar
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillRect(p.x - s, p.y + s + 4 * dpr, s * 2, 3 * dpr);
        ctx.fillStyle = '#ef4444';
        ctx.fillRect(p.x - s, p.y + s + 4 * dpr, s * 2 * (enemy.hp / enemy.maxHp), 3 * dpr);
        ctx.restore();

        // Gun Lead Pipper & Missile Lock Circle on locked target
        if (isLocked) {
          const bulletSpeed = 820;
          const tHit = dist / bulletSpeed;
          const leadPos = {
            x: enemy.pos.x + enemy.forward.x * enemy.speed * tHit,
            y: enemy.pos.y + enemy.forward.y * enemy.speed * tHit,
            z: enemy.pos.z + enemy.forward.z * enemy.speed * tHit,
          };
          const lp = renderer.projectToScreen(leadPos, w, h);
          if (lp && lp.inView) {
            ctx.save();
            ctx.strokeStyle = '#4ade80';
            ctx.beginPath();
            ctx.arc(lp.x, lp.y, 9 * dpr, 0, Math.PI * 2);
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(lp.x, lp.y);
            ctx.stroke();
            ctx.restore();
          }

          // Missile lock progress ring around center
          ctx.save();
          ctx.strokeStyle = state.lockProgress >= 0.99 ? '#ef4444' : '#fbbf24';
          ctx.lineWidth = 2.5 * dpr;
          ctx.beginPath();
          ctx.arc(bx, by, 38 * dpr, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * state.lockProgress);
          ctx.stroke();
          if (state.lockProgress >= 0.99) {
            ctx.fillStyle = '#ef4444';
            ctx.font = `800 ${Math.round(13 * dpr)}px Consolas, monospace`;
            ctx.textAlign = 'center';
            ctx.fillText('SHOOT [X / ENTER]', bx, by + 58 * dpr);
          }
          ctx.restore();
        }
      } else if (isLocked) {
        // Off-screen directional arrow pointing toward locked enemy
        const dirTo = sub(enemy.pos, player.pos);
        const rx = dot(dirTo, player.right);
        const ry = dot(dirTo, player.up);
        const ang = Math.atan2(-ry, rx);
        const radius = Math.min(w, h) * 0.28;
        const ax = cx + Math.cos(ang) * radius;
        const ay = cy + Math.sin(ang) * radius;
        ctx.save();
        ctx.translate(ax, ay);
        ctx.rotate(ang);
        ctx.fillStyle = '#ef4444';
        ctx.beginPath();
        ctx.moveTo(14 * dpr, 0);
        ctx.lineTo(-8 * dpr, -7 * dpr);
        ctx.lineTo(-8 * dpr, 7 * dpr);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }

    // Warnings (Stall / Ground Proximity / Incoming Missile / Alerts)
    ctx.textAlign = 'center';
    const terrainAheadY = map.getHeight(
      player.pos.x + player.forward.x * 420,
      player.pos.z + player.forward.z * 420
    );
    const agl = player.pos.y - map.getHeight(player.pos.x, player.pos.z);
    const pullUp = agl < 110 || player.pos.y + player.vel.y * 1.5 < terrainAheadY + 60;

    if (pullUp && Math.sin(state.time * 14) > 0) {
      ctx.fillStyle = warnCol;
      ctx.font = `800 ${Math.round(20 * dpr)}px Consolas, monospace`;
      ctx.fillText('▲ PULL UP! TERRAIN ▲', cx, cy - glassH * 0.25);
    } else if (player.stall) {
      ctx.fillStyle = amberCol;
      ctx.font = `800 ${Math.round(17 * dpr)}px Consolas, monospace`;
      ctx.fillText('STALL — INCREASE THROTTLE [SHIFT]', cx, cy - glassH * 0.25);
    }

    if (state.obstacleWarning) {
      ctx.fillStyle = amberCol;
      ctx.font = `800 ${Math.round(14 * dpr)}px Consolas, monospace`;
      ctx.fillText(`⚠ OBSTACLE AHEAD: ${state.obstacleWarning}`, cx, cy + glassH * 0.34);
    }

    if (state.incomingMissile) {
      ctx.fillStyle = warnCol;
      ctx.font = `800 ${Math.round(16 * dpr)}px Consolas, monospace`;
      ctx.fillText('⚠ MISSILE INBOUND! PRESS [C] FOR FLARES ⚠', cx, cy + glassH * 0.26);
    }

    if (state.alertTimer > 0 && state.alertText) {
      ctx.fillStyle = '#86efac';
      ctx.font = `700 ${Math.round(14 * dpr)}px Consolas, monospace`;
      ctx.fillText(state.alertText, cx, cy - glassH * 0.52);
    }

    // Mission Status pill top-left
    const aliveEnemies = state.enemies.filter((e) => e.alive).length;
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(7, 17, 24, 0.72)';
    ctx.fillRect(14 * dpr, 12 * dpr, 235 * dpr, 48 * dpr);
    ctx.strokeStyle = 'rgba(74, 222, 128, 0.45)';
    ctx.strokeRect(14 * dpr, 12 * dpr, 235 * dpr, 48 * dpr);
    ctx.fillStyle = '#4ade80';
    ctx.font = `700 ${Math.round(12 * dpr)}px Consolas, monospace`;
    ctx.fillText(`HOSTILES LEFT: ${aliveEnemies} / ${state.enemies.length}`, 24 * dpr, 32 * dpr);
    ctx.fillStyle = '#cbd5e1';
    ctx.fillText(`MAP: ${map.name.toUpperCase()}  |  SCORE: ${state.score}`, 24 * dpr, 50 * dpr);

    ctx.restore();
  }

  drawCockpitInterior(ctx, w, h, dpr, player, map, state) {
    const dashTop = h * 0.70;

    // Upper Canopy Frame Arch
    ctx.save();
    ctx.strokeStyle = '#111820';
    ctx.lineWidth = 18 * dpr;
    ctx.beginPath();
    ctx.moveTo(0, h * 0.34);
    ctx.quadraticCurveTo(w * 0.08, h * 0.03, w * 0.5, h * 0.015);
    ctx.quadraticCurveTo(w * 0.92, h * 0.03, w, h * 0.34);
    ctx.stroke();

    // Canopy rivets/inner highlight
    ctx.strokeStyle = '#253240';
    ctx.lineWidth = 2.5 * dpr;
    ctx.beginPath();
    ctx.moveTo(0, h * 0.355);
    ctx.quadraticCurveTo(w * 0.09, h * 0.045, w * 0.5, h * 0.03);
    ctx.quadraticCurveTo(w * 0.91, h * 0.045, w, h * 0.355);
    ctx.stroke();

    // Cockpit Dashboard / Glareshield
    const dashGrad = ctx.createLinearGradient(0, dashTop, 0, h);
    dashGrad.addColorStop(0, '#18212b');
    dashGrad.addColorStop(0.25, '#0f161e');
    dashGrad.addColorStop(1, '#080c11');
    ctx.fillStyle = dashGrad;
    ctx.beginPath();
    ctx.moveTo(0, dashTop + 26 * dpr);
    ctx.lineTo(w * 0.24, dashTop);
    ctx.lineTo(w * 0.76, dashTop);
    ctx.lineTo(w, dashTop + 26 * dpr);
    ctx.lineTo(w, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fill();

    // Metallic bevel edge
    ctx.strokeStyle = '#334455';
    ctx.lineWidth = 3 * dpr;
    ctx.beginPath();
    ctx.moveTo(0, dashTop + 26 * dpr);
    ctx.lineTo(w * 0.24, dashTop);
    ctx.lineTo(w * 0.76, dashTop);
    ctx.lineTo(w, dashTop + 26 * dpr);
    ctx.stroke();

    const mfdSize = Math.min(h * 0.255, w * 0.195);
    const mfdY = h - mfdSize - 14 * dpr;

    // LEFT MFD: Sweeping Radar (Enemies + Obstacles)
    const leftMfdX = Math.max(110 * dpr, w * 0.16);
    this.drawRadarMFD(ctx, leftMfdX, mfdY, mfdSize, dpr, player, map, state);

    // RIGHT MFD: Mini-Map & RWR
    const rightMfdX = Math.min(w - mfdSize - 110 * dpr, w * 0.84 - mfdSize);
    this.drawMiniMapMFD(ctx, rightMfdX, mfdY, mfdSize, dpr, player, map, state);

    // LEFT THROTTLE QUADRANT (animated with player.throttle)
    const thrX = leftMfdX - 78 * dpr;
    const thrY = mfdY + 14 * dpr;
    const thrH = mfdSize - 24 * dpr;
    ctx.fillStyle = '#0a1017';
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 2 * dpr;
    ctx.fillRect(thrX, thrY, 44 * dpr, thrH);
    ctx.strokeRect(thrX, thrY, 44 * dpr, thrH);

    // Afterburner zone marker
    ctx.fillStyle = 'rgba(239, 68, 68, 0.28)';
    ctx.fillRect(thrX + 2 * dpr, thrY + 2 * dpr, 40 * dpr, thrH * 0.16);
    // Throttle knob
    const knobY = thrY + (1 - player.throttle) * (thrH - 20 * dpr);
    ctx.fillStyle = player.afterburner ? '#f97316' : '#64748b';
    ctx.fillRect(thrX - 4 * dpr, knobY, 52 * dpr, 20 * dpr);
    ctx.strokeStyle = '#cbd5e1';
    ctx.strokeRect(thrX - 4 * dpr, knobY, 52 * dpr, 20 * dpr);
    ctx.fillStyle = '#cbd5e1';
    ctx.font = `700 ${Math.round(9 * dpr)}px Consolas, monospace`;
    ctx.textAlign = 'center';
    ctx.fillText('THROT', thrX + 22 * dpr, thrY + thrH + 14 * dpr);

    // CENTER UFC / SYSTEMS CONSOLE
    const ufcW = Math.min(260 * dpr, rightMfdX - (leftMfdX + mfdSize) - 24 * dpr);
    if (ufcW > 110 * dpr) {
      const ufcX = (w - ufcW) / 2;
      const ufcY = dashTop + 14 * dpr;
      const ufcH = mfdSize * 0.58;
      ctx.fillStyle = '#071210';
      ctx.strokeStyle = '#2c4a3e';
      ctx.lineWidth = 2 * dpr;
      ctx.fillRect(ufcX, ufcY, ufcW, ufcH);
      ctx.strokeRect(ufcX, ufcY, ufcW, ufcH);

      ctx.fillStyle = '#4ade80';
      ctx.font = `700 ${Math.round(11 * dpr)}px Consolas, monospace`;
      ctx.textAlign = 'left';
      const pad = 10 * dpr;
      ctx.fillText(`HULL: ${Math.round(player.hp)}%`, ufcX + pad, ufcY + 20 * dpr);
      ctx.fillText(`FUEL: ${Math.round(player.fuel)}%`, ufcX + pad, ufcY + 38 * dpr);
      ctx.fillText(`GUN : ${player.ammo}`, ufcX + pad, ufcY + 56 * dpr);
      ctx.fillText(`MSL : ${player.missiles}`, ufcX + ufcW * 0.52, ufcY + 20 * dpr);
      ctx.fillText(`FLAR: ${player.flares}`, ufcX + ufcW * 0.52, ufcY + 38 * dpr);
      ctx.fillStyle = player.airbrake ? '#fbbf24' : '#64748b';
      ctx.fillText(`BRK : ${player.airbrake ? 'ON' : 'OFF'}`, ufcX + ufcW * 0.52, ufcY + 56 * dpr);

      // Hull & Fuel mini bars
      ctx.fillStyle = player.hp > 35 ? '#22c55e' : '#ef4444';
      ctx.fillRect(ufcX + pad, ufcY + 66 * dpr, (ufcW - pad * 2) * (player.hp / 100), 6 * dpr);
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(ufcX + pad, ufcY + 76 * dpr, (ufcW - pad * 2) * (player.fuel / 100), 5 * dpr);
    }

    // RIGHT/CENTER VIRTUAL FLIGHT STICK (visualizes stick deflection!)
    const stickBaseX = w * 0.5;
    const stickBaseY = h - 32 * dpr;
    const stickHeadX = stickBaseX + player.stickX * 26 * dpr;
    const stickHeadY = stickBaseY - player.stickY * 20 * dpr;
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 8 * dpr;
    ctx.beginPath();
    ctx.moveTo(stickBaseX, stickBaseY + 18 * dpr);
    ctx.lineTo(stickHeadX, stickHeadY);
    ctx.stroke();
    ctx.fillStyle = '#1e293b';
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 2 * dpr;
    ctx.beginPath();
    ctx.arc(stickHeadX, stickHeadY, 13 * dpr, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.arc(stickHeadX, stickHeadY - 3 * dpr, 3.5 * dpr, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  drawRadarMFD(ctx, x, y, size, dpr, player, map, state) {
    ctx.save();
    // MFD Bezel
    ctx.fillStyle = '#131b24';
    ctx.strokeStyle = '#3b4a59';
    ctx.lineWidth = 3 * dpr;
    ctx.fillRect(x - 6 * dpr, y - 18 * dpr, size + 12 * dpr, size + 24 * dpr);
    ctx.strokeRect(x - 6 * dpr, y - 18 * dpr, size + 12 * dpr, size + 24 * dpr);

    const range = this.getRadarRange();
    ctx.fillStyle = '#86efac';
    ctx.font = `700 ${Math.round(10 * dpr)}px Consolas, monospace`;
    ctx.textAlign = 'left';
    ctx.fillText(`RADAR  ${(range / 1000).toFixed(0)}KM`, x, y - 5 * dpr);

    // Screen background
    ctx.fillStyle = '#03130c';
    ctx.fillRect(x, y, size, size);
    ctx.beginPath();
    ctx.rect(x, y, size, size);
    ctx.clip();

    const cx = x + size / 2;
    const cy = y + size / 2;
    const rMax = size * 0.46;

    // Range rings & crosshairs
    ctx.strokeStyle = 'rgba(74, 222, 128, 0.25)';
    ctx.lineWidth = 1 * dpr;
    for (const frac of [0.33, 0.66, 1.0]) {
      ctx.beginPath();
      ctx.arc(cx, cy, rMax * frac, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(cx, y);
    ctx.lineTo(cx, y + size);
    ctx.moveTo(x, cy);
    ctx.lineTo(x + size, cy);
    ctx.stroke();

    // Rotating radar sweep wedge
    const sweepGrad = ctx.createRadialGradient(cx, cy, 0, cx, cy, rMax);
    sweepGrad.addColorStop(0, 'rgba(74, 222, 128, 0.05)');
    sweepGrad.addColorStop(1, 'rgba(74, 222, 128, 0.28)');
    ctx.fillStyle = sweepGrad;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, rMax, this.sweepAngle - 0.45, this.sweepAngle);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = 'rgba(134, 239, 172, 0.85)';
    ctx.lineWidth = 1.6 * dpr;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(this.sweepAngle) * rMax, cy + Math.sin(this.sweepAngle) * rMax);
    ctx.stroke();

    // Forward basis projected onto horizontal XZ plane
    const fwdXZLen = Math.hypot(player.forward.x, player.forward.z) || 1;
    const fx = player.forward.x / fwdXZLen;
    const fz = player.forward.z / fwdXZLen;
    // Right in XZ plane: (fx, fz) rotated +90 deg clockwise in (x,z) -> (-fz, fx)
    const rx = -fz;
    const rz = fx;

    const toRadarXY = (wx, wz) => {
      const dx = wx - player.pos.x;
      const dz = wz - player.pos.z;
      const fwdDist = dx * fx + dz * fz;
      const rightDist = dx * rx + dz * rz;
      return {
        px: cx + (rightDist / range) * rMax,
        py: cy - (fwdDist / range) * rMax,
        fwdDist,
        rightDist,
      };
    };

    // 1. Terrain Hazard Contours (high ground near/above player altitude)
    const gridN = 18;
    for (let gx = -gridN; gx <= gridN; gx += 2) {
      for (let gz = -gridN; gz <= gridN; gz += 2) {
        const sx = (gx / gridN) * range;
        const sz = (gz / gridN) * range;
        if (sx * sx + sz * sz > range * range) continue;
        const wx = player.pos.x + rx * sx + fx * sz;
        const wz = player.pos.z + rz * sx + fz * sz;
        const th = map.getHeight(wx, wz);
        if (th > player.pos.y - 120) {
          const px = cx + (sx / range) * rMax;
          const py = cy - (sz / range) * rMax;
          ctx.fillStyle = th > player.pos.y ? 'rgba(239, 68, 68, 0.55)' : 'rgba(251, 191, 36, 0.35)';
          ctx.fillRect(px - 1.5 * dpr, py - 1.5 * dpr, 3 * dpr, 3 * dpr);
        }
      }
    }

    // 2. Obstacles (Rock Spires / Peaks & SAM Radar Towers)
    for (const obs of state.obstacles) {
      if (obs.type === 'tower' && obs.alive === false) continue;
      const p = toRadarXY(obs.x, obs.z);
      if (Math.hypot(p.px - cx, p.py - cy) > rMax) continue;
      const topY = obs.y + obs.height;
      const danger = topY > player.pos.y - 140;
      if (obs.type === 'rock') {
        ctx.fillStyle = danger ? '#fbbf24' : 'rgba(251, 191, 36, 0.55)';
        ctx.beginPath();
        ctx.moveTo(p.px, p.py - 4 * dpr);
        ctx.lineTo(p.px - 4 * dpr, p.py + 3 * dpr);
        ctx.lineTo(p.px + 4 * dpr, p.py + 3 * dpr);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.fillStyle = '#e879f9';
        ctx.fillRect(p.px - 3 * dpr, p.py - 3 * dpr, 6 * dpr, 6 * dpr);
      }
    }

    // 3. Incoming / Active Missiles on Radar
    for (const m of state.missiles) {
      const p = toRadarXY(m.pos.x, m.pos.z);
      if (Math.hypot(p.px - cx, p.py - cy) > rMax) continue;
      ctx.fillStyle = m.fromPlayer ? '#38bdf8' : '#ff3b3b';
      ctx.beginPath();
      ctx.moveTo(p.px, p.py - 4 * dpr);
      ctx.lineTo(p.px + 4 * dpr, p.py);
      ctx.lineTo(p.px, p.py + 4 * dpr);
      ctx.lineTo(p.px - 4 * dpr, p.py);
      ctx.closePath();
      ctx.fill();
    }

    // 4. Enemy Fighter Jets
    for (const enemy of state.enemies) {
      if (!enemy.alive) continue;
      const p = toRadarXY(enemy.pos.x, enemy.pos.z);
      const dist = Math.hypot(p.px - cx, p.py - cy);
      const clampedScale = dist > rMax ? rMax / dist : 1;
      const ex = cx + (p.px - cx) * clampedScale;
      const ey = cy + (p.py - cy) * clampedScale;

      ctx.fillStyle = '#ef4444';
      ctx.beginPath();
      ctx.arc(ex, ey, 3.6 * dpr, 0, Math.PI * 2);
      ctx.fill();

      // Heading vector line
      const eFwdR = enemy.forward.x * rx + enemy.forward.z * rz;
      const eFwdF = enemy.forward.x * fx + enemy.forward.z * fz;
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 1.4 * dpr;
      ctx.beginPath();
      ctx.moveTo(ex, ey);
      ctx.lineTo(ex + eFwdR * 9 * dpr, ey - eFwdF * 9 * dpr);
      ctx.stroke();

      // Altitude relative symbol (+ higher, - lower)
      const dAlt = enemy.pos.y - player.pos.y;
      ctx.fillStyle = '#fca5a5';
      ctx.font = `700 ${Math.round(8 * dpr)}px Consolas, monospace`;
      ctx.fillText(dAlt > 120 ? '+' : dAlt < -120 ? '-' : '=', ex + 5 * dpr, ey + 3 * dpr);

      if (state.lockedTarget === enemy) {
        ctx.strokeStyle = '#4ade80';
        ctx.strokeRect(ex - 6 * dpr, ey - 6 * dpr, 12 * dpr, 12 * dpr);
      }
    }

    // Player jet icon at center
    ctx.fillStyle = '#4ade80';
    ctx.beginPath();
    ctx.moveTo(cx, cy - 6 * dpr);
    ctx.lineTo(cx - 4 * dpr, cy + 5 * dpr);
    ctx.lineTo(cx + 4 * dpr, cy + 5 * dpr);
    ctx.closePath();
    ctx.fill();

    ctx.restore();
  }

  drawMiniMapMFD(ctx, x, y, size, dpr, player, map, state) {
    ctx.save();
    ctx.fillStyle = '#131b24';
    ctx.strokeStyle = '#3b4a59';
    ctx.lineWidth = 3 * dpr;
    ctx.fillRect(x - 6 * dpr, y - 18 * dpr, size + 12 * dpr, size + 24 * dpr);
    ctx.strokeRect(x - 6 * dpr, y - 18 * dpr, size + 12 * dpr, size + 24 * dpr);

    ctx.fillStyle = state.incomingMissile ? '#ef4444' : '#38bdf8';
    ctx.font = `700 ${Math.round(10 * dpr)}px Consolas, monospace`;
    ctx.textAlign = 'left';
    ctx.fillText(state.incomingMissile ? 'RWR: MISSILE!' : 'TAC MAP / RWR', x, y - 5 * dpr);

    // Draw cached terrain map
    ctx.drawImage(this.terrainGridCache, x, y, size, size);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.4)';
    ctx.lineWidth = 1 * dpr;
    ctx.strokeRect(x, y, size, size);

    const span = WORLD_HALF_SIZE * 2;
    const toMap = (wx, wz) => ({
      mx: x + ((wx + WORLD_HALF_SIZE) / span) * size,
      my: y + ((wz + WORLD_HALF_SIZE) / span) * size,
    });

    // Obstacles & SAMs
    for (const obs of state.obstacles) {
      if (obs.type === 'tower' && obs.alive === false) continue;
      const p = toMap(obs.x, obs.z);
      ctx.fillStyle = obs.type === 'tower' ? '#e879f9' : '#f59e0b';
      ctx.fillRect(p.mx - 2 * dpr, p.my - 2 * dpr, 4 * dpr, 4 * dpr);
    }

    // Enemies
    for (const enemy of state.enemies) {
      if (!enemy.alive) continue;
      const p = toMap(enemy.pos.x, enemy.pos.z);
      ctx.fillStyle = '#ef4444';
      ctx.beginPath();
      ctx.arc(p.mx, p.my, 3 * dpr, 0, Math.PI * 2);
      ctx.fill();
    }

    // Player arrow
    const pp = toMap(player.pos.x, player.pos.z);
    const yaw = Math.atan2(player.forward.x, -player.forward.z);
    ctx.save();
    ctx.translate(pp.mx, pp.my);
    ctx.rotate(yaw);
    ctx.fillStyle = '#4ade80';
    ctx.beginPath();
    ctx.moveTo(0, -6 * dpr);
    ctx.lineTo(-4 * dpr, 5 * dpr);
    ctx.lineTo(4 * dpr, 5 * dpr);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    ctx.restore();
  }

  drawFullMap(fullCanvas, player, map, state) {
    this.ensureTerrainCache(map);
    const ctx = fullCanvas.getContext('2d');
    const w = fullCanvas.width;
    const h = fullCanvas.height;
    ctx.clearRect(0, 0, w, h);

    const mapSize = Math.min(w, h) - 24;
    const ox = (w - mapSize) / 2;
    const oy = (h - mapSize) / 2;

    ctx.drawImage(this.terrainGridCache, ox, oy, mapSize, mapSize);
    ctx.strokeStyle = 'rgba(74, 222, 128, 0.5)';
    ctx.lineWidth = 2;
    ctx.strokeRect(ox, oy, mapSize, mapSize);

    // Grid lines
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      const p = (i / 4) * mapSize;
      ctx.beginPath();
      ctx.moveTo(ox + p, oy);
      ctx.lineTo(ox + p, oy + mapSize);
      ctx.moveTo(ox, oy + p);
      ctx.lineTo(ox + mapSize, oy + p);
      ctx.stroke();
    }

    const span = WORLD_HALF_SIZE * 2;
    const toXY = (wx, wz) => ({
      mx: ox + ((wx + WORLD_HALF_SIZE) / span) * mapSize,
      my: oy + ((wz + WORLD_HALF_SIZE) / span) * mapSize,
    });

    // Flight trail
    if (state.trail.length > 1) {
      ctx.strokeStyle = 'rgba(74, 222, 128, 0.5)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      state.trail.forEach((pt, idx) => {
        const p = toXY(pt.x, pt.z);
        if (idx === 0) ctx.moveTo(p.mx, p.my);
        else ctx.lineTo(p.mx, p.my);
      });
      ctx.stroke();
    }

    // Obstacles & SAMs
    ctx.font = '11px Consolas, monospace';
    for (const obs of state.obstacles) {
      if (obs.type === 'tower' && obs.alive === false) continue;
      const p = toXY(obs.x, obs.z);
      if (obs.type === 'rock') {
        ctx.fillStyle = '#f59e0b';
        ctx.beginPath();
        ctx.moveTo(p.mx, p.my - 6);
        ctx.lineTo(p.mx - 5, p.my + 4);
        ctx.lineTo(p.mx + 5, p.my + 4);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.fillStyle = '#e879f9';
        ctx.beginPath();
        ctx.arc(p.mx, p.my, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillText(obs.name, p.mx + 8, p.my + 4);
      }
    }

    // Missiles
    for (const m of state.missiles) {
      const p = toXY(m.pos.x, m.pos.z);
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(p.mx - 3, p.my - 3, 6, 6);
    }

    // Enemies
    for (const enemy of state.enemies) {
      if (!enemy.alive) continue;
      const p = toXY(enemy.pos.x, enemy.pos.z);
      ctx.fillStyle = '#ef4444';
      ctx.beginPath();
      ctx.arc(p.mx, p.my, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fca5a5';
      ctx.fillText(`${enemy.callsign} (${Math.round(enemy.pos.y)}m)`, p.mx + 9, p.my + 4);
    }

    // Player
    const pp = toXY(player.pos.x, player.pos.z);
    const yaw = Math.atan2(player.forward.x, -player.forward.z);
    ctx.save();
    ctx.translate(pp.mx, pp.my);
    ctx.rotate(yaw);
    ctx.fillStyle = '#4ade80';
    ctx.beginPath();
    ctx.moveTo(0, -10);
    ctx.lineTo(-7, 7);
    ctx.lineTo(7, 7);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = '#4ade80';
    ctx.fillText(`VIPER-1 (YOU)`, pp.mx + 12, pp.my + 4);
  }
}
