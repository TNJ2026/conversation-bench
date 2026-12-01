// Synthesised sound design (WebAudio): every sound is generated at runtime so the project ships
// without binary audio. Each category has a distinct spectral signature:
//   player rifle  – broadband crack + low thump + long filtered tail (stereo centre)
//   robot gun     – narrow, metallic buzz-zap, panned to the source
//   impacts       – metal: ringing partials; concrete: dull noise thud; snow: soft muffled puff
//   reload        – mechanical clicks; alert – two rising square-wave beeps; wind – looping bed.
import { Vector3 } from "@babylonjs/core";

export class Audio {
  ctx: AudioContext | null = null;
  master!: GainNode;
  private noiseBuf!: AudioBuffer;
  private windGain!: GainNode;
  private windFilter!: BiquadFilterNode;
  private listenerPos = new Vector3();
  private listenerRight = new Vector3(1, 0, 0);
  private reverb!: ConvolverNode;
  private reverbGain!: GainNode;

  init() {
    if (this.ctx) {
      if (this.ctx.state === "suspended") this.ctx.resume();
      return;
    }
    const ctx = new AudioContext();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0.8;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    this.master.connect(comp).connect(ctx.destination);
    // noise buffer
    const len = ctx.sampleRate * 2;
    this.noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    // outdoor slap-back reverb (short, sparse)
    this.reverb = ctx.createConvolver();
    const irLen = Math.floor(ctx.sampleRate * 1.6);
    const ir = ctx.createBuffer(2, irLen, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const ch = ir.getChannelData(c);
      for (let i = 0; i < irLen; i++) {
        const t = i / ctx.sampleRate;
        const echo = t > 0.11 && t < 0.13 ? 0.6 : t > 0.27 && t < 0.29 ? 0.35 : 0;
        ch[i] = (Math.random() * 2 - 1) * (Math.exp(-t * 3.2) * 0.5 + echo);
      }
    }
    this.reverb.buffer = ir;
    this.reverbGain = ctx.createGain();
    this.reverbGain.gain.value = 0.22;
    this.reverb.connect(this.reverbGain).connect(this.master);
    this.startWind();
  }

  setListener(pos: Vector3, right: Vector3) {
    this.listenerPos.copyFrom(pos);
    this.listenerRight.copyFrom(right);
  }

  private now() {
    return this.ctx!.currentTime;
  }

  private noise(dur: number, at = 0): AudioBufferSourceNode {
    const s = this.ctx!.createBufferSource();
    s.buffer = this.noiseBuf;
    s.loop = true;
    const off = Math.random() * 1.5;
    s.start(this.now() + at, off, dur + 0.05);
    return s;
  }

  private env(g: GainNode, peak: number, a: number, dcy: number, at = 0) {
    const t = this.now() + at;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + dcy);
  }

  /** spatial chain: distance attenuation + stereo pan */
  private spatial(pos: Vector3 | null, base = 1): AudioNode {
    const ctx = this.ctx!;
    const g = ctx.createGain();
    const p = ctx.createStereoPanner();
    if (pos) {
      const d = pos.subtract(this.listenerPos);
      const dist = d.length();
      g.gain.value = base / (1 + dist * 0.09);
      p.pan.value = Math.max(-0.85, Math.min(0.85, Vector3.Dot(d.normalize(), this.listenerRight)));
    } else g.gain.value = base;
    g.connect(p).connect(this.master);
    const send = ctx.createGain();
    send.gain.value = 0.6;
    g.connect(send).connect(this.reverb);
    return g;
  }

  private startWind() {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = "bandpass";
    this.windFilter.frequency.value = 420;
    this.windFilter.Q.value = 0.6;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 1100;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0.0;
    src.connect(this.windFilter).connect(lp).connect(this.windGain).connect(this.master);
    src.start();
    // gusts
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.09;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 160;
    lfo.connect(lfoGain).connect(this.windFilter.frequency);
    lfo.start();
    const lfo2 = ctx.createOscillator();
    lfo2.frequency.value = 0.13;
    const lfo2g = ctx.createGain();
    lfo2g.gain.value = 0.05;
    lfo2.connect(lfo2g).connect(this.windGain.gain);
    lfo2.start();
    this.windGain.gain.setTargetAtTime(0.16, ctx.currentTime, 1.5);
    // distant howl: two detuned sines
    for (const f of [190, 287]) {
      const o = ctx.createOscillator();
      o.frequency.value = f;
      const og = ctx.createGain();
      og.gain.value = 0.004;
      const ol = ctx.createOscillator();
      ol.frequency.value = 0.05 + Math.random() * 0.05;
      const olg = ctx.createGain();
      olg.gain.value = 18;
      ol.connect(olg).connect(o.frequency);
      o.connect(og).connect(this.master);
      o.start();
      ol.start();
    }
  }

  setPaused(p: boolean) {
    if (!this.ctx) return;
    if (p) this.ctx.suspend();
    else this.ctx.resume();
  }

  // ------------------------------------------------------------------ player rifle
  rifle() {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const out = this.spatial(null, 0.9);
    // crack
    const n = this.noise(0.25);
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 900;
    const g = ctx.createGain();
    n.connect(hp).connect(g).connect(out);
    this.env(g, 0.9, 0.001, 0.09);
    // body
    const n2 = this.noise(0.45);
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(2400, this.now());
    lp.frequency.exponentialRampToValueAtTime(260, this.now() + 0.35);
    const g2 = ctx.createGain();
    n2.connect(lp).connect(g2).connect(out);
    this.env(g2, 0.8, 0.002, 0.42);
    // thump
    const o = ctx.createOscillator();
    o.type = "sine";
    o.frequency.setValueAtTime(120, this.now());
    o.frequency.exponentialRampToValueAtTime(42, this.now() + 0.14);
    const g3 = ctx.createGain();
    o.connect(g3).connect(out);
    this.env(g3, 0.9, 0.002, 0.16);
    o.start();
    o.stop(this.now() + 0.2);
    // mechanical clack
    this.click(0.03, 3200, 0.12);
  }

  dryFire() {
    this.click(0, 2600, 0.25);
    this.click(0.05, 1800, 0.12);
  }

  private click(at: number, freq: number, vol: number, pos: Vector3 | null = null) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const out = this.spatial(pos, 1);
    const n = this.noise(0.05, at);
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = freq;
    bp.Q.value = 6;
    const g = ctx.createGain();
    n.connect(bp).connect(g).connect(out);
    this.env(g, vol, 0.001, 0.04, at);
  }

  reload() {
    // mag release, mag out slide, mag in seat, bolt release
    this.click(0.15, 2200, 0.25);
    this.slide(0.3, 0.18, 900);
    this.click(1.05, 1500, 0.5);
    this.click(1.12, 2500, 0.35);
    this.slide(1.55, 0.08, 1400);
    this.click(1.68, 3000, 0.55);
    this.click(1.72, 1200, 0.4);
  }

  private slide(at: number, dur: number, freq: number) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const out = this.spatial(null, 1);
    const n = this.noise(dur + 0.05, at);
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = freq;
    bp.Q.value = 2;
    const g = ctx.createGain();
    n.connect(bp).connect(g).connect(out);
    this.env(g, 0.18, 0.01, dur, at);
  }

  // ------------------------------------------------------------------ robots
  robotGun(pos: Vector3) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const out = this.spatial(pos, 1.1);
    const o = ctx.createOscillator();
    o.type = "sawtooth";
    o.frequency.setValueAtTime(1500, this.now());
    o.frequency.exponentialRampToValueAtTime(240, this.now() + 0.09);
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 1300;
    bp.Q.value = 3;
    const g = ctx.createGain();
    o.connect(bp).connect(g).connect(out);
    this.env(g, 0.5, 0.001, 0.11);
    o.start();
    o.stop(this.now() + 0.14);
    const n = this.noise(0.12);
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 2500;
    const g2 = ctx.createGain();
    n.connect(hp).connect(g2).connect(out);
    this.env(g2, 0.35, 0.001, 0.07);
  }

  alert(pos: Vector3) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const out = this.spatial(pos, 1.3);
    [0, 0.14].forEach((at, i) => {
      const o = ctx.createOscillator();
      o.type = "square";
      o.frequency.setValueAtTime(i ? 1760 : 1320, this.now() + at);
      const g = ctx.createGain();
      g.gain.value = 0;
      o.connect(g).connect(out);
      const t = this.now() + at;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.18, t + 0.005);
      g.gain.setValueAtTime(0.18, t + 0.08);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);
      o.start(t);
      o.stop(t + 0.12);
    });
  }

  servo(pos: Vector3) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const out = this.spatial(pos, 0.25);
    const o = ctx.createOscillator();
    o.type = "triangle";
    o.frequency.setValueAtTime(300, this.now());
    o.frequency.linearRampToValueAtTime(420, this.now() + 0.3);
    const g = ctx.createGain();
    o.connect(g).connect(out);
    this.env(g, 0.06, 0.05, 0.3);
    o.start();
    o.stop(this.now() + 0.4);
  }

  robotDeath(pos: Vector3) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const out = this.spatial(pos, 1.4);
    const o = ctx.createOscillator();
    o.type = "sawtooth";
    o.frequency.setValueAtTime(900, this.now());
    o.frequency.exponentialRampToValueAtTime(40, this.now() + 1.1);
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 1400;
    const g = ctx.createGain();
    o.connect(lp).connect(g).connect(out);
    this.env(g, 0.25, 0.01, 1.1);
    o.start();
    o.stop(this.now() + 1.2);
    const n = this.noise(0.8);
    const lp2 = ctx.createBiquadFilter();
    lp2.type = "lowpass";
    lp2.frequency.value = 700;
    const g2 = ctx.createGain();
    n.connect(lp2).connect(g2).connect(out);
    this.env(g2, 0.9, 0.003, 0.7);
    for (let i = 0; i < 6; i++) this.click(0.05 + Math.random() * 0.5, 2000 + Math.random() * 3000, 0.25, pos);
  }

  // ------------------------------------------------------------------ impacts
  impact(kind: "metal" | "concrete" | "snow" | "robot", pos: Vector3) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const out = this.spatial(pos, 0.9);
    if (kind === "metal" || kind === "robot") {
      const freqs = kind === "robot" ? [1800, 2650, 4100] : [2400, 3550, 5300];
      for (const f of freqs) {
        const o = ctx.createOscillator();
        o.type = "sine";
        o.frequency.value = f * (0.95 + Math.random() * 0.1);
        const g = ctx.createGain();
        o.connect(g).connect(out);
        this.env(g, 0.08, 0.001, kind === "robot" ? 0.18 : 0.3);
        o.start();
        o.stop(this.now() + 0.35);
      }
      this.click(0, 4000, 0.35, pos);
    } else if (kind === "concrete") {
      const n = this.noise(0.15);
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = 700;
      bp.Q.value = 0.8;
      const g = ctx.createGain();
      n.connect(bp).connect(g).connect(out);
      this.env(g, 0.5, 0.001, 0.12);
    } else {
      const n = this.noise(0.12);
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 480;
      const g = ctx.createGain();
      n.connect(lp).connect(g).connect(out);
      this.env(g, 0.35, 0.003, 0.1);
    }
  }

  /** bullet passing close to the player */
  whiz(pos: Vector3) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const out = this.spatial(pos, 0.6);
    const n = this.noise(0.14);
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(5200, this.now());
    bp.frequency.exponentialRampToValueAtTime(1800, this.now() + 0.12);
    bp.Q.value = 5;
    const g = ctx.createGain();
    n.connect(bp).connect(g).connect(out);
    this.env(g, 0.4, 0.01, 0.12);
  }

  hurt() {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const out = this.spatial(null, 1);
    const o = ctx.createOscillator();
    o.type = "sine";
    o.frequency.setValueAtTime(160, this.now());
    o.frequency.exponentialRampToValueAtTime(70, this.now() + 0.2);
    const g = ctx.createGain();
    o.connect(g).connect(out);
    this.env(g, 0.5, 0.004, 0.22);
    o.start();
    o.stop(this.now() + 0.3);
  }

  hitMarker() {
    this.click(0, 5200, 0.18);
  }

  step(sprint: boolean, crouch: boolean) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const out = this.spatial(null, crouch ? 0.35 : sprint ? 0.9 : 0.6);
    // snow crunch: a burst of tiny filtered noise grains
    for (let i = 0; i < 5; i++) {
      const at = i * 0.012 + Math.random() * 0.01;
      const n = this.noise(0.04, at);
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = 1400 + Math.random() * 1600;
      bp.Q.value = 1.4;
      const g = ctx.createGain();
      n.connect(bp).connect(g).connect(out);
      this.env(g, 0.12, 0.002, 0.03, at);
    }
  }

  ui(win: boolean) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const out = this.spatial(null, 0.6);
    const notes = win ? [523, 659, 784, 1046] : [392, 330, 262];
    notes.forEach((f, i) => {
      const o = ctx.createOscillator();
      o.type = "triangle";
      o.frequency.value = f;
      const g = ctx.createGain();
      o.connect(g).connect(out);
      this.env(g, 0.25, 0.01, 0.35, i * 0.14);
      o.start(this.now() + i * 0.14);
      o.stop(this.now() + i * 0.14 + 0.45);
    });
  }
}
