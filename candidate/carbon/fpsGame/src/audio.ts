/**
 * Procedural Web Audio Synthesizer for RELAY / 09 · 风雪堆场
 * Produces distinct acoustic signatures for wind ambience, K-09 gunfire, dry-fire,
 * 3-stage reload, metal/concrete/snow impacts, enemy lock-on telegraph, and bot shutdown.
 */
export class SoundSystem {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private windGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private initialized = false;

  public ensureInit(): void {
    if (this.initialized && this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.72;
      this.masterGain.connect(this.ctx.destination);

      // Generate 3-second white/pink-ish noise buffer once
      const len = this.ctx.sampleRate * 3;
      this.noiseBuffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = this.noiseBuffer.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + white * 0.029;
        b1 = 0.985 * b1 + white * 0.032;
        b2 = 0.950 * b2 + white * 0.048;
        data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + white * 0.18) * 1.45));
      }

      this.setupWindAmbience();
      this.initialized = true;
    } catch {
      // Ignore audio init failure in restricted headless environments
    }
  }

  private setupWindAmbience(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;

    this.windGain = this.ctx.createGain();
    this.windGain.gain.value = 0.0;
    this.windGain.connect(this.masterGain);

    // Layer 1: Low howling yard wind
    const src1 = this.ctx.createBufferSource();
    src1.buffer = this.noiseBuffer;
    src1.loop = true;

    const filter1 = this.ctx.createBiquadFilter();
    filter1.type = 'bandpass';
    filter1.frequency.value = 260;
    filter1.Q.value = 2.6;

    const lfo1 = this.ctx.createOscillator();
    lfo1.type = 'sine';
    lfo1.frequency.value = 0.16;
    const lfoGain1 = this.ctx.createGain();
    lfoGain1.gain.value = 110;
    lfo1.connect(lfoGain1);
    lfoGain1.connect(filter1.frequency);

    src1.connect(filter1);
    filter1.connect(this.windGain);

    // Layer 2: High icy whistle across container ribs
    const src2 = this.ctx.createBufferSource();
    src2.buffer = this.noiseBuffer;
    src2.loop = true;

    const filter2 = this.ctx.createBiquadFilter();
    filter2.type = 'bandpass';
    filter2.frequency.value = 690;
    filter2.Q.value = 5.2;

    const whistleGain = this.ctx.createGain();
    whistleGain.gain.value = 0.34;

    const lfo2 = this.ctx.createOscillator();
    lfo2.type = 'sine';
    lfo2.frequency.value = 0.09;
    const lfoGain2 = this.ctx.createGain();
    lfoGain2.gain.value = 220;
    lfo2.connect(lfoGain2);
    lfoGain2.connect(filter2.frequency);

    src2.connect(filter2);
    filter2.connect(whistleGain);
    whistleGain.connect(this.windGain);

    src1.start();
    src2.start();
    lfo1.start();
    lfo2.start();
  }

  public setWindActive(active: boolean): void {
    if (!this.ctx || !this.windGain) return;
    const now = this.ctx.currentTime;
    this.windGain.gain.cancelScheduledValues(now);
    this.windGain.gain.setTargetAtTime(active ? 0.22 : 0.0, now, 0.12);
  }

  /** K-09 Rifle Shot: crisp supersonic crack + punchy low-end body + outdoor yard tail */
  public playPlayerGunshot(ads: boolean): void {
    this.ensureInit();
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    // 1. Sub punch
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(ads ? 155 : 145, now);
    osc.frequency.exponentialRampToValueAtTime(38, now + 0.085);

    const punchGain = this.ctx.createGain();
    punchGain.gain.setValueAtTime(0.55, now);
    punchGain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    osc.connect(punchGain);
    punchGain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.095);

    // 2. High transient crack
    const crack = this.ctx.createBufferSource();
    crack.buffer = this.noiseBuffer;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.setValueAtTime(1650, now);
    hp.Q.value = 0.85;

    const crackGain = this.ctx.createGain();
    crackGain.gain.setValueAtTime(0.65, now);
    crackGain.gain.exponentialRampToValueAtTime(0.08, now + 0.045);
    crackGain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);

    crack.connect(hp);
    hp.connect(crackGain);
    crackGain.connect(this.masterGain);
    crack.start(now, Math.random() * 1.5, 0.26);
  }

  public playDryFire(): void {
    this.ensureInit();
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(2200, now);
    osc.frequency.exponentialRampToValueAtTime(780, now + 0.022);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.18, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.025);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.028);
  }

  public playReloadStage(stage: 'out' | 'in' | 'bolt'): void {
    this.ensureInit();
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    if (stage === 'out') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(240, now + 0.07);
      g.gain.setValueAtTime(0.22, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    } else if (stage === 'in') {
      osc.type = 'square';
      osc.frequency.setValueAtTime(340, now);
      osc.frequency.setValueAtTime(860, now + 0.03);
      g.gain.setValueAtTime(0.24, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    } else {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(680, now);
      osc.frequency.setValueAtTime(1180, now + 0.045);
      g.gain.setValueAtTime(0.22, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.10);
    }
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.11);
  }

  /** Distinct enemy telegraph chirp before opening fire */
  public playBotAlert(distMeters: number): void {
    this.ensureInit();
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const atten = Math.max(0.08, Math.min(0.42, 6.5 / Math.max(4, distMeters)));

    for (let i = 0; i < 2; i++) {
      const t = now + i * 0.11;
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(1080 + i * 380, t);
      osc.frequency.exponentialRampToValueAtTime(1420 + i * 420, t + 0.075);

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(atten, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.085);

      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.09);
    }
  }

  public playBotShot(distMeters: number): void {
    this.ensureInit();
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const atten = Math.max(0.06, Math.min(0.38, 7.0 / Math.max(4, distMeters)));

    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(320, now);
    osc.frequency.exponentialRampToValueAtTime(75, now + 0.09);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(atten, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.10);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.11);
  }

  public playImpact(kind: 'metal' | 'concrete' | 'snow' | 'bot', distMeters: number): void {
    this.ensureInit();
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const atten = Math.max(0.06, Math.min(0.36, 5.5 / Math.max(2.5, distMeters)));

    if (kind === 'metal' || kind === 'bot') {
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(kind === 'bot' ? 1480 : 2350 + Math.random() * 500, now);
      osc.frequency.exponentialRampToValueAtTime(520, now + 0.09);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(kind === 'bot' ? 0.30 : atten, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.095);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.10);
    } else {
      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = kind === 'snow' ? 900 : 420;
      bp.Q.value = 1.2;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(atten * 0.9, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
      noise.connect(bp);
      bp.connect(g);
      g.connect(this.masterGain);
      noise.start(now, Math.random() * 1.2, 0.085);
    }
  }

  public playBotKill(): void {
    this.ensureInit();
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    // Power-down whine
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(840, now);
    osc.frequency.exponentialRampToValueAtTime(58, now + 0.52);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.34, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.56);

    // Metallic burst
    const burst = this.ctx.createBufferSource();
    burst.buffer = this.noiseBuffer;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1400, now);
    lp.frequency.exponentialRampToValueAtTime(180, now + 0.35);
    const bg = this.ctx.createGain();
    bg.gain.setValueAtTime(0.42, now);
    bg.gain.exponentialRampToValueAtTime(0.001, now + 0.36);
    burst.connect(lp);
    lp.connect(bg);
    bg.connect(this.masterGain);
    burst.start(now, 0.2, 0.38);
  }
}
