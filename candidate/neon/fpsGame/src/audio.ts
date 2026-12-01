import type { SurfaceType } from './types';

// Pure Web Audio API procedural sound synthesizer
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private windGain: GainNode | null = null;
  private masterGain: GainNode | null = null;
  private started = false;

  public unlock(): void {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.55;
      this.masterGain.connect(this.ctx.destination);
      this.noiseBuffer = this.createNoiseBuffer(this.ctx);
      this.startAmbientWind();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    this.started = true;
  }

  public setMuted(muted: boolean): void {
    if (!this.ctx || !this.masterGain) return;
    this.masterGain.gain.setTargetAtTime(muted ? 0.0 : 0.55, this.ctx.currentTime, 0.05);
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buf;
  }

  private startAmbientWind(): void {
    if (!this.ctx || !this.noiseBuffer || !this.masterGain) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 340;
    filter.Q.value = 2.2;

    // Slow wind gust LFO
    const lfo = this.ctx.createOscillator();
    lfo.frequency.value = 0.17;
    const lfoGain = this.ctx.createGain();
    lfoGain.gain.value = 170;
    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);
    lfo.start();

    this.windGain = this.ctx.createGain();
    this.windGain.gain.value = 0.14;

    src.connect(filter);
    filter.connect(this.windGain);
    this.windGain.connect(this.masterGain);
    src.start();
  }

  public playRifleShot(): void {
    if (!this.started || !this.ctx || !this.noiseBuffer || !this.masterGain) return;
    const t = this.ctx.currentTime;

    // 1. Punchy low-mid body thump
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(165, t);
    osc.frequency.exponentialRampToValueAtTime(42, t + 0.095);
    const oscGain = this.ctx.createGain();
    oscGain.gain.setValueAtTime(0.65, t);
    oscGain.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
    osc.connect(oscGain);
    oscGain.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.12);

    // 2. Sharp supersonic crack + outdoor winter tail
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1650, t);
    bp.frequency.exponentialRampToValueAtTime(480, t + 0.18);
    bp.Q.value = 0.85;

    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.85, t);
    nGain.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    noise.connect(bp);
    bp.connect(nGain);
    nGain.connect(this.masterGain);
    noise.start(t);
    noise.stop(t + 0.23);
  }

  public playDryFire(): void {
    if (!this.started || !this.ctx || !this.masterGain) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(920, t);
    osc.frequency.exponentialRampToValueAtTime(320, t + 0.03);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.18, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.035);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.04);
  }

  public playReloadStage(stage: 'out' | 'in' | 'rack'): void {
    if (!this.started || !this.ctx || !this.masterGain) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';

    if (stage === 'out') {
      osc.frequency.setValueAtTime(520, t);
      osc.frequency.exponentialRampToValueAtTime(220, t + 0.07);
      g.gain.setValueAtTime(0.22, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.09);
    } else if (stage === 'in') {
      osc.frequency.setValueAtTime(190, t);
      osc.frequency.exponentialRampToValueAtTime(480, t + 0.08);
      g.gain.setValueAtTime(0.28, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.11);
    } else {
      // Metallic charging handle rack (two quick clicks)
      osc.frequency.setValueAtTime(760, t);
      osc.frequency.setValueAtTime(1120, t + 0.06);
      osc.frequency.exponentialRampToValueAtTime(340, t + 0.14);
      g.gain.setValueAtTime(0.24, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.16);
    }
  }

  public playImpact(surface: SurfaceType): void {
    if (!this.started || !this.ctx || !this.noiseBuffer || !this.masterGain) return;
    const t = this.ctx.currentTime;

    if (surface === 'metal' || surface === 'robot') {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      const base = surface === 'robot' ? 1240 : 1680 + Math.random() * 420;
      osc.frequency.setValueAtTime(base, t);
      osc.frequency.exponentialRampToValueAtTime(base * 0.48, t + 0.12);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(surface === 'robot' ? 0.34 : 0.24, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.14);
    } else {
      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = surface === 'snow' ? 600 : 1200;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(surface === 'snow' ? 0.16 : 0.28, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
      noise.connect(lp);
      lp.connect(g);
      g.connect(this.masterGain);
      noise.start(t);
      noise.stop(t + 0.1);
    }
  }

  public playRobotWarning(): void {
    if (!this.started || !this.ctx || !this.masterGain) return;
    const t = this.ctx.currentTime;
    // Distinct sharp dual-tone warning chirp
    [0, 0.11].forEach((offset, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      osc.type = 'square';
      osc.frequency.setValueAtTime(idx === 0 ? 880 : 1320, t + offset);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.22, t + offset);
      g.gain.exponentialRampToValueAtTime(0.001, t + offset + 0.085);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t + offset);
      osc.stop(t + offset + 0.09);
    });
  }

  public playRobotShot(): void {
    if (!this.started || !this.ctx || !this.noiseBuffer || !this.masterGain) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(420, t);
    osc.frequency.exponentialRampToValueAtTime(110, t + 0.11);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.32, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.13);
  }

  public playRobotDestroy(): void {
    if (!this.started || !this.ctx || !this.noiseBuffer || !this.masterGain) return;
    const t = this.ctx.currentTime;

    // Power-down whine
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(640, t);
    osc.frequency.exponentialRampToValueAtTime(55, t + 0.45);
    const og = this.ctx.createGain();
    og.gain.setValueAtTime(0.35, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.48);
    osc.connect(og);
    og.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.5);

    // Burst noise
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1400, t);
    lp.frequency.exponentialRampToValueAtTime(220, t + 0.38);
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.55, t);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.4);
    noise.connect(lp);
    lp.connect(ng);
    ng.connect(this.masterGain);
    noise.start(t);
    noise.stop(t + 0.42);
  }

  public playFootstep(isSprint: boolean): void {
    if (!this.started || !this.ctx || !this.noiseBuffer || !this.masterGain) return;
    const t = this.ctx.currentTime;
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 520 + Math.random() * 180;
    bp.Q.value = 1.4;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(isSprint ? 0.14 : 0.08, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.075);
    noise.connect(bp);
    bp.connect(g);
    g.connect(this.masterGain);
    noise.start(t);
    noise.stop(t + 0.08);
  }
}
