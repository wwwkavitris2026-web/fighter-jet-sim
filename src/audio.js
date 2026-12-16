// Procedural Web Audio sound synthesizer for realistic fighter jet audio cues.

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.initialized = false;
    this.engineGain = null;
    this.engineOsc = null;
    this.abGain = null;
    this.lockOsc = null;
    this.lockGain = null;
    this.lastBeep = 0;
  }

  init() {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    this.ctx = new AudioCtx();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.38;
    this.master.connect(this.ctx.destination);

    // Turbine hum
    this.engineOsc = this.ctx.createOscillator();
    this.engineOsc.type = 'sawtooth';
    this.engineOsc.frequency.value = 95;
    const engineFilter = this.ctx.createBiquadFilter();
    engineFilter.type = 'lowpass';
    engineFilter.frequency.value = 260;
    this.engineGain = this.ctx.createGain();
    this.engineGain.gain.value = 0.08;
    this.engineOsc.connect(engineFilter);
    engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.master);
    this.engineOsc.start();

    // Jet roar / afterburner noise
    const bufSize = this.ctx.sampleRate * 2;
    const noiseBuf = this.ctx.createBuffer(1, bufSize, this.ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < bufSize; i++) data[i] = Math.random() * 2 - 1;
    const noise = this.ctx.createBufferSource();
    noise.buffer = noiseBuf;
    noise.loop = true;
    const abFilter = this.ctx.createBiquadFilter();
    abFilter.type = 'bandpass';
    abFilter.frequency.value = 340;
    abFilter.Q.value = 0.7;
    this.abGain = this.ctx.createGain();
    this.abGain.gain.value = 0.05;
    noise.connect(abFilter);
    abFilter.connect(this.abGain);
    this.abGain.connect(this.master);
    noise.start();

    // Missile lock tone oscillator
    this.lockOsc = this.ctx.createOscillator();
    this.lockOsc.type = 'square';
    this.lockOsc.frequency.value = 880;
    this.lockGain = this.ctx.createGain();
    this.lockGain.gain.value = 0;
    this.lockOsc.connect(this.lockGain);
    this.lockGain.connect(this.master);
    this.lockOsc.start();

    this.initialized = true;
  }

  setMuted(m) {
    this.muted = m;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(m ? 0 : 0.38, this.ctx.currentTime, 0.04);
    }
  }

  updateFlight(throttle, airspeed, lockProgress, hasWarning, active) {
    if (!this.initialized || !this.ctx) return;
    const now = this.ctx.currentTime;
    if (!active) {
      this.engineGain.gain.setTargetAtTime(0, now, 0.08);
      this.abGain.gain.setTargetAtTime(0, now, 0.08);
      this.lockGain.gain.setTargetAtTime(0, now, 0.04);
      return;
    }

    const rpmFreq = 75 + throttle * 130 + (airspeed / 450) * 35;
    this.engineOsc.frequency.setTargetAtTime(rpmFreq, now, 0.08);
    this.engineGain.gain.setTargetAtTime(0.05 + throttle * 0.09, now, 0.08);
    const abLevel = throttle > 0.85 ? 0.24 : 0.04 + throttle * 0.09;
    this.abGain.gain.setTargetAtTime(abLevel, now, 0.08);

    // Sidewinder growl / solid lock tone
    if (lockProgress >= 0.99) {
      this.lockOsc.frequency.setTargetAtTime(1180, now, 0.02);
      this.lockGain.gain.setTargetAtTime(0.06, now, 0.02);
    } else if (lockProgress > 0.1) {
      const pulse = Math.sin(now * 22) > 0 ? 0.035 : 0.008;
      this.lockOsc.frequency.setTargetAtTime(520 + lockProgress * 280, now, 0.02);
      this.lockGain.gain.setTargetAtTime(pulse, now, 0.02);
    } else {
      this.lockGain.gain.setTargetAtTime(0, now, 0.03);
    }

    if (hasWarning && now - this.lastBeep > 0.42) {
      this.lastBeep = now;
      this.beep(1420, 0.11, 0.14, 'sawtooth');
    }
  }

  beep(freq = 900, dur = 0.09, vol = 0.15, type = 'sine') {
    if (!this.initialized || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    g.gain.setValueAtTime(vol, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + dur);
  }

  playCannon() {
    if (!this.initialized || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(210, now);
    osc.frequency.exponentialRampToValueAtTime(58, now + 0.055);
    g.gain.setValueAtTime(0.22, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    osc.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.065);
  }

  playMissileLaunch() {
    if (!this.initialized || this.muted) return;
    const now = this.ctx.currentTime;
    const buf = this.ctx.createBuffer(1, this.ctx.sampleRate * 0.45, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(900, now);
    filter.frequency.exponentialRampToValueAtTime(320, now + 0.45);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.36, now);
    g.gain.exponentialRampToValueAtTime(0.01, now + 0.45);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.master);
    src.start(now);
  }

  playExplosion(distance = 500) {
    if (!this.initialized || this.muted) return;
    const vol = Math.max(0.08, Math.min(0.55, 400 / Math.max(120, distance)));
    const now = this.ctx.currentTime;
    const buf = this.ctx.createBuffer(1, this.ctx.sampleRate * 0.65, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 1.5);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(380, now);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, now);
    g.gain.exponentialRampToValueAtTime(0.005, now + 0.65);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.master);
    src.start(now);
  }

  playFlare() {
    this.beep(1650, 0.07, 0.14, 'triangle');
  }
}
