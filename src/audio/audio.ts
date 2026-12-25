import type { DeathReason, GameEvent } from '../types';

/** D major pentatonic, in semitones. The musical sounds are all tuned to it. */
const PENTATONIC = [0, 2, 4, 7, 9];
const D4 = 293.66;
/** Scale steps cycled by repeated zooms, so a run of taps plays a phrase. */
const PHRASE = [0, 2, 1, 3, 2, 4, 3, 1];

const MASTER_LEVEL = 0.5;
const MAX_VOICES = 48;
/** Quietest value an exponential ramp can reach. */
const SILENCE = 0.0001;

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

function pentatonic(root: number, degree: number): number {
  const octave = Math.floor(degree / PENTATONIC.length);
  const step = degree - octave * PENTATONIC.length;
  return root * 2 ** (octave + PENTATONIC[step] / 12);
}

interface Tone {
  freq: number;
  /** Glide target in Hz. */
  to?: number;
  type?: OscillatorType;
  gain: number;
  /** Seconds from now. */
  at?: number;
  attack?: number;
  /** Seconds until silent. */
  decay: number;
  /** Cents. */
  detune?: number;
  /** Low-pass cutoff in Hz. */
  cutoff?: number;
  /** Send to the echo, 0..1. */
  echo?: number;
}

interface NoiseBurst {
  gain: number;
  decay: number;
  filter: BiquadFilterType;
  freq: number;
  to?: number;
  q?: number;
  echo?: number;
}

interface Graph {
  ctx: AudioContext;
  master: GainNode;
  echo: GainNode;
  noise: AudioBuffer;
}

interface Drones {
  tension: GainNode;
  tensionFilter: BiquadFilterNode;
  tensionPitch: AudioParam[];
  tensionRate: AudioParam;
  portal: GainNode;
  portalFilter: BiquadFilterNode;
}

export class SoundEngine {
  private graph: Graph | null = null;
  private drones: Drones | null = null;
  private muted = false;
  private voices = 0;
  private phrase = 0;
  private lastPluck = -1;
  private lastBump = -1;
  private charge = 0;
  private progress = 0;
  /** Until this performance.now() time, sounds may queue while the context starts. */
  private startingUntil = 0;

  /** Call from a user gesture. Safe to call repeatedly. */
  unlock(): void {
    if (!this.graph) {
      try {
        this.graph = this.build(new AudioContext({ latencyHint: 'interactive' }));
      } catch {
        // No audio device or no Web Audio: the game plays silently.
        return;
      }
      // Frames stop in a hidden tab, so a held drone would otherwise never end.
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) this.graph?.ctx.suspend().catch(() => undefined);
        else this.resume();
      });
    }
    this.resume();
  }

  handleEvent(event: GameEvent, muted: boolean): void {
    const now = this.ready(muted);
    if (now === null) return;

    switch (event.type) {
      case 'zoom_impulse':
        this.zoomPluck(event, now);
        break;
      case 'wall_bump':
        this.wallBump(event.intensity, event.crystal, now);
        break;
      case 'crystal_shatter':
        this.crystalShatter();
        break;
      case 'slingshot_charge':
        [0, 2, 4, 5, 7].forEach((degree, i) => {
          this.tone({
            freq: pentatonic(D4 * 2, degree),
            type: 'triangle',
            gain: 0.17,
            at: i * 0.045,
            decay: 0.3,
            echo: 0.4,
          });
        });
        break;
      case 'switch_activate':
        this.noise({ gain: 0.3, decay: 0.025, filter: 'highpass', freq: 3200 });
        this.tone({ freq: 1500, to: 500, type: 'square', gain: 0.08, decay: 0.03 });
        for (const ratio of [1, 1.25, 1.5, 2]) {
          this.tone({
            freq: D4 * ratio,
            type: 'triangle',
            gain: 0.12,
            at: 0.05,
            attack: 0.012,
            decay: 0.75,
            cutoff: 1800,
            echo: 0.25,
          });
        }
        break;
      case 'player_death':
        this.death(event.reason);
        break;
      case 'level_complete':
        this.fanfare(event.parTime || event.parActions);
        break;
      case 'restart':
        this.tone({ freq: 620, to: 380, type: 'triangle', gain: 0.12, decay: 0.045 });
        break;
      case 'sentinel_see':
      case 'portal_progress':
        // Heard through updateContinuous.
        break;
    }
  }

  /** Call every frame, with zeros when no level is running. Both values run 0..1. */
  updateContinuous(sentinelMaxCharge: number, portalProgress: number, muted: boolean): void {
    const now = this.ready(muted);
    const charge = now === null ? 0 : clamp(sentinelMaxCharge || 0, 0, 1);
    const progress = now === null ? 0 : clamp(portalProgress || 0, 0, 1);
    const graph = this.graph;
    if (!graph || (!this.drones && charge === 0 && progress === 0)) return;

    const drones = (this.drones ??= this.buildDrones(graph));
    const t = graph.ctx.currentTime;
    // Skip tiny steps: at 240 fps they would pile up automation for no audible change.
    if (this.moved(this.charge, charge)) {
      this.charge = charge;
      drones.tension.gain.setTargetAtTime(charge === 0 ? 0 : 0.03 + 0.12 * charge, t, 0.04);
      drones.tensionFilter.frequency.setTargetAtTime(260 + 1500 * charge * charge, t, 0.05);
      drones.tensionRate.setTargetAtTime(4 + 12 * charge, t, 0.05);
      for (const pitch of drones.tensionPitch) pitch.setTargetAtTime(1200 * charge, t, 0.05);
    }
    if (this.moved(this.progress, progress)) {
      this.progress = progress;
      drones.portal.gain.setTargetAtTime(progress === 0 ? 0 : 0.05 + 0.13 * progress, t, 0.05);
      drones.portalFilter.frequency.setTargetAtTime(400 + 2600 * progress, t, 0.05);
    }
  }

  playUiClick(muted: boolean): void {
    this.unlock();
    if (this.ready(muted) === null) return;
    this.tone({ freq: D4 * 4, to: D4 * 3, type: 'triangle', gain: 0.12, decay: 0.05 });
  }

  playEnterLevel(muted: boolean): void {
    this.unlock();
    if (this.ready(muted) === null) return;
    this.tone({ freq: D4 / 2, to: D4 * 2, gain: 0.2, attack: 0.05, decay: 0.45 });
    this.noise({ gain: 0.1, decay: 0.4, filter: 'bandpass', freq: 300, to: 4000, q: 1.5 });
    [0, 3, 5].forEach((degree, i) => {
      this.tone({
        freq: pentatonic(D4, degree),
        type: 'triangle',
        gain: 0.13,
        at: 0.16 + i * 0.07,
        decay: 0.6,
        echo: 0.4,
      });
    });
  }

  // ---------------------------------------------------------------- Sounds

  private zoomPluck(event: Extract<GameEvent, { type: 'zoom_impulse' }>, now: number): void {
    // A held zoom or a fast wheel can fire every frame; keep it a rhythm, not a buzz.
    if (now - this.lastPluck < (event.boosted ? 0.03 : 0.07)) return;
    this.lastPluck = now;

    const octaves = event.zoom > 0 ? Math.log2(event.zoom) : 0;
    // Speed is in world units, so scale it to what the player sees on screen.
    const pace = clamp((event.speed * event.zoom) / 2000 || 0, 0, 1);
    const step = PHRASE[this.phrase++ % PHRASE.length];
    const degree = clamp(Math.round(octaves * 0.6 + pace * 2), -4, 9) + step;
    const inward = event.dir === 1;
    const freq = pentatonic(inward ? D4 : D4 / 2, degree);

    if (inward) {
      this.tone({
        freq,
        type: 'triangle',
        gain: 0.2 + 0.06 * pace,
        decay: 0.26,
        cutoff: 3000 + 4000 * pace,
        echo: 0.22,
      });
      this.tone({ freq: freq * 2, gain: 0.07 + 0.05 * pace, decay: 0.14, echo: 0.2 });
    } else {
      this.tone({
        freq,
        type: 'triangle',
        gain: 0.27,
        attack: 0.006,
        decay: 0.42,
        cutoff: 1100 + 900 * pace,
        echo: 0.15,
      });
      this.tone({ freq: freq / 2, gain: 0.17, attack: 0.008, decay: 0.36 });
    }
    if (event.boosted) {
      this.tone({ freq: freq * 1.5, type: 'triangle', gain: 0.16, at: 0.02, decay: 0.45, echo: 0.45 });
      this.tone({ freq: freq * 3, gain: 0.08, at: 0.04, decay: 0.5, echo: 0.5 });
    }
    if (event.inverted) {
      this.tone({ freq, type: 'triangle', gain: 0.09, detune: 24, decay: 0.4, echo: 0.5 });
      this.tone({ freq, type: 'triangle', gain: 0.09, detune: -24, decay: 0.4, echo: 0.5 });
    }
  }

  private wallBump(intensity: number, crystal: boolean, now: number): void {
    if (now - this.lastBump < 0.08) return;
    this.lastBump = now;
    const force = clamp(intensity || 0, 0.15, 1);
    if (crystal) {
      // Uneven partials make it read as struck glass.
      [1, 2.76, 5.4].forEach((ratio, i) => {
        this.tone({ freq: 1240 * ratio, gain: (0.15 * force) / (i + 1), decay: 0.22 / (i + 1), echo: 0.3 });
      });
      return;
    }
    this.tone({ freq: 150, to: 52, gain: 0.5 * force, decay: 0.13 });
    this.noise({ gain: 0.2 * force, decay: 0.05, filter: 'lowpass', freq: 700 });
  }

  private crystalShatter(): void {
    this.noise({ gain: 0.35, decay: 0.07, filter: 'highpass', freq: 1800 });
    this.noise({ gain: 0.18, decay: 0.7, filter: 'bandpass', freq: 8500, to: 3200, q: 0.8, echo: 0.4 });
    this.tone({ freq: 170, to: 48, gain: 0.42, decay: 0.2 });
    [0, 2, 4, 5, 7, 8, 10].forEach((degree, i) => {
      this.tone({
        freq: pentatonic(D4 * 2, degree),
        type: i % 2 === 0 ? 'triangle' : 'sine',
        gain: 0.1,
        at: i * 0.018 + Math.random() * 0.02,
        decay: 0.55 + i * 0.06,
        detune: (Math.random() - 0.5) * 14,
        echo: 0.5,
      });
    });
  }

  private death(reason: DeathReason): void {
    if (reason === 'spike') {
      // A blade snap: a bright click, then short inharmonic partials of struck steel.
      this.noise({ gain: 0.42, decay: 0.035, filter: 'highpass', freq: 4200 });
      [1, 1.47, 2.09, 3.31].forEach((ratio, i) => {
        this.tone({
          freq: 1480 * ratio,
          to: 1390 * ratio,
          type: i === 0 ? 'square' : 'triangle',
          gain: 0.13 / (i + 1),
          decay: 0.26 - i * 0.045,
          echo: 0.2,
        });
      });
      this.tone({ freq: 210, to: 46, gain: 0.5, decay: 0.2 });
      return;
    }
    if (reason === 'chasm') {
      // The floor goes: a long fall with the air closing over it, and a distant thud.
      this.tone({ freq: 420, to: 28, type: 'triangle', gain: 0.4, attack: 0.012, decay: 0.75, echo: 0.35 });
      this.tone({ freq: 428, to: 24, gain: 0.28, attack: 0.012, decay: 0.85 });
      this.noise({ gain: 0.26, decay: 0.7, filter: 'lowpass', freq: 1600, to: 60, echo: 0.3 });
      this.tone({ freq: 58, to: 30, gain: 0.5, at: 0.42, attack: 0.02, decay: 0.45 });
      return;
    }
    this.tone({ freq: 1100, to: 55, type: 'sawtooth', gain: 0.24, decay: 0.32, cutoff: 3200 });
    this.tone({ freq: 130, to: 32, gain: 0.6, decay: 0.7 });
    this.noise({ gain: 0.25, decay: 0.22, filter: 'lowpass', freq: 3500, to: 200 });
  }

  private fanfare(par: boolean): void {
    // D, F sharp, A, D: the last note holds over an open chord.
    [1, 1.25, 1.5, 2].forEach((ratio, i) => {
      const at = i * 0.12;
      const decay = i === 3 ? 1.6 : 0.5;
      this.tone({ freq: D4 * 2 * ratio, type: 'triangle', gain: 0.22, at, decay, echo: 0.4 });
      this.tone({ freq: D4 * ratio, gain: 0.14, at, decay });
    });
    for (const ratio of [0.5, 0.75, 1, 1.25]) {
      this.tone({ freq: D4 * ratio, type: 'triangle', gain: 0.1, at: 0.36, attack: 0.05, decay: 1.8, cutoff: 1400 });
    }
    if (par) {
      [5, 7, 9, 10].forEach((degree, i) => {
        this.tone({ freq: pentatonic(D4 * 2, degree), gain: 0.07, at: 0.6 + i * 0.07, decay: 0.7, echo: 0.6 });
      });
    }
  }

  // ---------------------------------------------------------------- Voices

  private tone(t: Tone): void {
    const graph = this.graph;
    if (!graph || this.voices >= MAX_VOICES) return;
    const { ctx } = graph;
    const start = ctx.currentTime + (t.at ?? 0);
    const attack = t.attack ?? 0.003;
    const end = start + attack + t.decay;

    const osc = ctx.createOscillator();
    osc.type = t.type ?? 'sine';
    osc.frequency.setValueAtTime(t.freq, start);
    if (t.to !== undefined) osc.frequency.exponentialRampToValueAtTime(t.to, end);
    if (t.detune) osc.detune.value = t.detune;

    let tail: AudioNode = osc;
    if (t.cutoff !== undefined) {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = t.cutoff;
      tail = osc.connect(filter);
    }
    this.envelope(graph, tail, t.gain, start, attack, end, t.echo ?? 0);
    this.run(osc, start, end);
  }

  private noise(n: NoiseBurst): void {
    const graph = this.graph;
    if (!graph || this.voices >= MAX_VOICES) return;
    const { ctx } = graph;
    const start = ctx.currentTime;
    const attack = 0.002;
    const end = start + attack + n.decay;

    const source = ctx.createBufferSource();
    source.buffer = graph.noise;
    source.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = n.filter;
    filter.Q.value = n.q ?? 0.7;
    filter.frequency.setValueAtTime(n.freq, start);
    if (n.to !== undefined) filter.frequency.exponentialRampToValueAtTime(n.to, end);
    this.envelope(graph, source.connect(filter), n.gain, start, attack, end, n.echo ?? 0);
    this.run(source, start, end);
  }

  private envelope(
    graph: Graph,
    input: AudioNode,
    peak: number,
    start: number,
    attack: number,
    end: number,
    echo: number,
  ): void {
    const amp = graph.ctx.createGain();
    amp.gain.setValueAtTime(0, start);
    amp.gain.linearRampToValueAtTime(peak, start + attack);
    amp.gain.exponentialRampToValueAtTime(SILENCE, end);
    input.connect(amp).connect(graph.master);
    if (echo > 0) {
      const send = graph.ctx.createGain();
      send.gain.value = echo;
      amp.connect(send).connect(graph.echo);
    }
  }

  private run(source: AudioScheduledSourceNode, start: number, end: number): void {
    this.voices++;
    source.onended = () => {
      this.voices--;
      source.disconnect();
    };
    source.start(start);
    source.stop(end + 0.02);
  }

  // ---------------------------------------------------------------- Graph

  /** Applies mute and returns the audio time, or null when nothing should play. */
  private ready(muted: boolean): number | null {
    const graph = this.graph;
    if (!graph) return null;
    const { ctx, master } = graph;
    if (muted !== this.muted) {
      this.muted = muted;
      master.gain.setTargetAtTime(muted ? 0 : MASTER_LEVEL, ctx.currentTime, 0.015);
    }
    // A suspended clock is frozen, so queued sounds would all fire at once on resume.
    // The exception is the gesture that starts the audio: its own sound should be heard.
    const awake = ctx.state === 'running' || performance.now() < this.startingUntil;
    return muted || !awake ? null : ctx.currentTime;
  }

  private resume(): void {
    const ctx = this.graph?.ctx;
    if (!ctx || ctx.state === 'running') return;
    this.startingUntil = performance.now() + 250;
    ctx.resume().catch(() => undefined);
  }

  private moved(from: number, to: number): boolean {
    return from !== to && (to === 0 || to === 1 || Math.abs(to - from) > 0.01);
  }

  private build(ctx: AudioContext): Graph {
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -12;
    limiter.ratio.value = 8;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.15;
    limiter.connect(ctx.destination);

    const master = ctx.createGain();
    master.gain.value = MASTER_LEVEL;
    master.connect(limiter);

    // Short, dark feedback echo: space without a reverb impulse.
    const echo = ctx.createGain();
    const delay = ctx.createDelay(0.5);
    delay.delayTime.value = 0.17;
    const damping = ctx.createBiquadFilter();
    damping.type = 'lowpass';
    damping.frequency.value = 3600;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.36;
    echo.connect(delay).connect(damping).connect(master);
    damping.connect(feedback).connect(delay);

    const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const samples = noise.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;

    return { ctx, master, echo, noise };
  }

  private buildDrones({ ctx, master }: Graph): Drones {
    const oscillator = (type: OscillatorType, freq: number, to: AudioNode): OscillatorNode => {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.value = freq;
      osc.connect(to);
      osc.start();
      return osc;
    };

    // Tension: a low minor second, chopped by an LFO that speeds up with the charge.
    const tension = ctx.createGain();
    tension.gain.value = 0;
    tension.connect(master);
    const chop = ctx.createGain();
    chop.gain.value = 0.5;
    chop.connect(tension);
    const tensionFilter = ctx.createBiquadFilter();
    tensionFilter.type = 'lowpass';
    tensionFilter.frequency.value = 260;
    tensionFilter.Q.value = 4;
    tensionFilter.connect(chop);
    const low = oscillator('sawtooth', D4 / 4, tensionFilter);
    const clash = oscillator('sawtooth', (D4 / 4) * 2 ** (1 / 12), tensionFilter);
    const depth = ctx.createGain();
    depth.gain.value = 0.5;
    depth.connect(chop.gain);
    const lfo = oscillator('sine', 4, depth);

    // Portal: a D major chord that opens up as the lock completes.
    const portal = ctx.createGain();
    portal.gain.value = 0;
    portal.connect(master);
    const portalFilter = ctx.createBiquadFilter();
    portalFilter.type = 'lowpass';
    portalFilter.frequency.value = 400;
    portalFilter.connect(portal);
    // The last fifth is a hair sharp, for a slow beat inside the chord.
    for (const ratio of [0.5, 0.75, 1, 1.25, 1.503]) oscillator('triangle', D4 * ratio, portalFilter);

    return {
      tension,
      tensionFilter,
      tensionPitch: [low.detune, clash.detune],
      tensionRate: lfo.frequency,
      portal,
      portalFilter,
    };
  }
}
