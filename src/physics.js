// F-16C Viper Fly-By-Wire 6-DOF Flight Physics (Gimbal-lock-free orthonormal basis).

export function vec3(x = 0, y = 0, z = 0) {
  return { x, y, z };
}

export function add(a, b) {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function sub(a, b) {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function scale(a, s) {
  return { x: a.x * s, y: a.y * s, z: a.z * s };
}

export function dot(a, b) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function cross(a, b) {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

export function len(a) {
  return Math.hypot(a.x, a.y, a.z);
}

export function norm(a) {
  const l = Math.hypot(a.x, a.y, a.z) || 1;
  return { x: a.x / l, y: a.y / l, z: a.z / l };
}

// Rodrigues' rotation of vector v around unit axis k by angle rad
export function rotateAroundAxis(v, k, angle) {
  if (Math.abs(angle) < 1e-7) return { ...v };
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const kv = cross(k, v);
  const kd = dot(k, v);
  return {
    x: v.x * c + kv.x * s + k.x * kd * (1 - c),
    y: v.y * c + kv.y * s + k.y * kd * (1 - c),
    z: v.z * c + kv.z * s + k.z * kd * (1 - c),
  };
}

export class FighterJet {
  constructor(startPos) {
    this.pos = { x: startPos[0], y: startPos[1], z: startPos[2] };
    // Forward points -Z initially
    this.forward = { x: 0, y: 0, z: -1 };
    this.up = { x: 0, y: 1, z: 0 };
    this.right = { x: 1, y: 0, z: 0 };

    this.speed = 210; // m/s (~408 knots)
    this.vel = scale(this.forward, this.speed);

    this.throttle = 0.72; // 0..1 (>0.85 = Afterburner)
    this.airbrake = false;

    // Angular rates (rad/s) for smooth fly-by-wire feel
    this.pitchRate = 0;
    this.rollRate = 0;
    this.yawRate = 0;

    // Telemetry
    this.gForce = 1.0;
    this.aoaDeg = 1.5;
    this.headingDeg = 0;
    this.pitchDeg = 0;
    this.rollDeg = 0;
    this.stall = false;
    this.afterburner = false;

    // Combat & systems
    this.hp = 100;
    this.maxHp = 100;
    this.fuel = 100;
    this.ammo = 500;
    this.missiles = 6;
    this.flares = 24;
    this.alive = true;

    // Visual stick/throttle state (-1..1)
    this.stickX = 0;
    this.stickY = 0;
  }

  reorthonormalize() {
    this.forward = norm(this.forward);
    this.right = norm(cross(this.forward, this.up));
    this.up = norm(cross(this.right, this.forward));
  }

  rotateLocal(pitchAngle, rollAngle, yawAngle) {
    if (pitchAngle) {
      this.forward = rotateAroundAxis(this.forward, this.right, pitchAngle);
      this.up = rotateAroundAxis(this.up, this.right, pitchAngle);
    }
    if (rollAngle) {
      this.up = rotateAroundAxis(this.up, this.forward, rollAngle);
      this.right = rotateAroundAxis(this.right, this.forward, rollAngle);
    }
    if (yawAngle) {
      this.forward = rotateAroundAxis(this.forward, this.up, yawAngle);
      this.right = rotateAroundAxis(this.right, this.up, yawAngle);
    }
    this.reorthonormalize();
  }

  update(dt, controls) {
    if (!this.alive) return;

    // Throttle adjustments
    if (controls.throttleUp) this.throttle = Math.min(1, this.throttle + 0.42 * dt);
    if (controls.throttleDown) this.throttle = Math.max(0, this.throttle - 0.42 * dt);
    if (this.fuel <= 0) this.throttle = 0;
    this.afterburner = this.throttle > 0.85 && this.fuel > 0;

    // Control stick smoothing
    this.stickX += (controls.roll - this.stickX) * Math.min(1, 14 * dt);
    this.stickY += (controls.pitch - this.stickY) * Math.min(1, 14 * dt);

    // Control authority scales with airspeed (corner speed ~195 m/s)
    const speedFactor = Math.max(0.32, Math.min(1.18, this.speed / 170));
    const maxPitchRate = 1.45 * speedFactor; // rad/s
    const maxRollRate = 2.65 * speedFactor;
    const maxYawRate = 0.55 * speedFactor;

    const targetPitch = controls.pitch * maxPitchRate;
    const targetRoll = -controls.roll * maxRollRate;
    const targetYaw = -controls.yaw * maxYawRate;

    const resp = 8.5 * dt;
    this.pitchRate += (targetPitch - this.pitchRate) * Math.min(1, resp);
    this.rollRate += (targetRoll - this.rollRate) * Math.min(1, resp * 1.2);
    this.yawRate += (targetYaw - this.yawRate) * Math.min(1, resp);

    // Apply rotations in local frame (pitch positive = nose up around +right)
    this.rotateLocal(this.pitchRate * dt, this.rollRate * dt, this.yawRate * dt);

    // Thrust, Drag, Lift & Gravity
    const maxThrust = this.afterburner ? 185 : 122;
    const thrust = this.fuel > 0 ? this.throttle * maxThrust : 0;

    // Fuel consumption
    const burnRate = (0.12 + this.throttle * 0.28 + (this.afterburner ? 0.55 : 0)) * dt;
    this.fuel = Math.max(0, this.fuel - burnRate);

    // Induced drag from turning + airbrake drag + parasitic drag
    const gTurn = Math.abs(this.pitchRate) * (this.speed / 9.81);
    const brakeDrag = this.airbrake ? 0.0022 : 0;
    const dragAccel = (0.00088 + brakeDrag + gTurn * 0.00018) * this.speed * this.speed;

    // Gravity component along flight path
    const gravAlongForward = -9.81 * this.forward.y * 2.2;

    this.speed += (thrust - dragAccel * 0.14 + gravAlongForward - 14) * dt;
    this.speed = Math.max(58, Math.min(460, this.speed)); // ~112 kts to ~895 kts (Mach 1.35)

    // Stall check below ~78 m/s (~152 kts)
    this.stall = this.speed < 78;
    if (this.stall) {
      // Nose gently drops in stall
      this.pos.y -= 18 * dt;
    }

    // Align velocity smoothly toward nose (AOA lag = realistic flight feel)
    const desiredVel = scale(this.forward, this.speed);
    const alignRate = this.stall ? 1.8 : 4.2;
    this.vel.x += (desiredVel.x - this.vel.x) * Math.min(1, alignRate * dt);
    this.vel.y += (desiredVel.y - this.vel.y) * Math.min(1, alignRate * dt);
    this.vel.z += (desiredVel.z - this.vel.z) * Math.min(1, alignRate * dt);

    // Integrate position
    this.pos.x += this.vel.x * dt;
    this.pos.y += this.vel.y * dt;
    this.pos.z += this.vel.z * dt;

    // World ceiling & soft theater boundary turnback
    if (this.pos.y > 5500) {
      this.pos.y = 5500;
      if (this.forward.y > 0) this.rotateLocal(-0.4 * dt, 0, 0);
    }

    // Telemetry calculations
    const velDir = norm(this.vel);
    const aoaRad = Math.asin(Math.max(-1, Math.min(1, dot(this.up, velDir) * -1)));
    this.aoaDeg = (aoaRad * 180) / Math.PI;

    // G-Force: gravity projection + centripetal pitch acceleration
    const baseG = this.up.y;
    const turnG = (this.pitchRate * this.speed) / 9.81;
    const rawG = baseG + turnG;
    this.gForce += (rawG - this.gForce) * Math.min(1, 10 * dt);

    // Heading (0 = North/-Z, 90 = East/+X, 180 = South/+Z, 270 = West/-X)
    let hdg = (Math.atan2(this.forward.x, -this.forward.z) * 180) / Math.PI;
    if (hdg < 0) hdg += 360;
    this.headingDeg = hdg;

    this.pitchDeg = (Math.asin(Math.max(-1, Math.min(1, this.forward.y))) * 180) / Math.PI;

    // Bank angle relative to world up
    const worldUp = { x: 0, y: 1, z: 0 };
    const flatRight = norm(cross(this.forward, worldUp));
    if (len(flatRight) > 0.01) {
      const cosR = Math.max(-1, Math.min(1, dot(this.right, flatRight)));
      const sinR = dot(this.up, flatRight);
      this.rollDeg = (Math.atan2(sinR, cosR) * 180) / Math.PI;
    }
  }
}
