import { WAVE_BOSS_EVERY_WAVES } from "@shared/constants";
import { type EffectKind, type EffectState } from "@shared/types";

export class SoundBank {
  private context: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private lastPlayed = new Map<EffectKind, number>();

  unlock(): void {
    const ctx = this.ensureContext();
    if (ctx && ctx.state === "suspended") {
      void ctx.resume();
    }
  }

  playEffect(effect: EffectState): void {
    const now = Date.now();
    const last = this.lastPlayed.get(effect.kind);

    if (last !== undefined && now - last < 85) {
      return;
    }

    this.lastPlayed.set(effect.kind, now);

    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== "running") {
      return;
    }

    switch (effect.kind) {
      case "explosion":
        this.noise(0.22, 0.16, 720);
        this.tone(112, 0.18, "sawtooth", 0.045, 44);
        break;
      case "split":
        this.noise(0.11, 0.08, 1600, "bandpass");
        break;
      case "dust":
        this.tone(720, 0.055, "triangle", 0.014, 540);
        break;
      case "powerup":
        this.tone(760, 0.075, "triangle", 0.032, 1180);
        break;
      case "pickup":
        this.tone(620, 0.07, "square", 0.032, 980);
        this.tone(980, 0.08, "square", 0.024, 1320, 0.055);
        break;
      case "laser":
        this.tone(1120, 0.065, "sawtooth", 0.024, 620);
        break;
      case "bomb":
        this.noise(0.34, 0.2, 360);
        this.tone(92, 0.26, "sine", 0.09, 38);
        break;
      case "shield":
        this.tone(440, 0.1, "sine", 0.042, 760);
        this.tone(660, 0.085, "sine", 0.026, 880, 0.05);
        break;
      case "waveStart": {
        const bossWave = Boolean(effect.size && effect.size % WAVE_BOSS_EVERY_WAVES === 0);
        if (bossWave) {
          this.noise(0.24, 0.055, 360, "lowpass");
          this.tone(180, 0.26, "square", 0.038, 112);
          this.tone(360, 0.24, "sine", 0.026, 168, 0.1);
        } else {
          this.tone(480, 0.08, "triangle", 0.025, 760);
          this.tone(760, 0.12, "sine", 0.022, 320, 0.08);
        }
        break;
      }
      default:
        break;
    }
  }

  private ensureContext(): AudioContext | null {
    if (this.context) {
      return this.context;
    }

    if (typeof AudioContext === "undefined") {
      return null;
    }

    try {
      this.context = new AudioContext();
      this.noiseBuffer = this.createNoiseBuffer();
    } catch {
      this.context = null;
      this.noiseBuffer = null;
    }

    return this.context;
  }

  private createNoiseBuffer(): AudioBuffer | null {
    const ctx = this.context;
    if (!ctx) {
      return null;
    }

    const length = Math.max(1, Math.floor(ctx.sampleRate * 0.45));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);

    for (let i = 0; i < length; i += 1) {
      data[i] = Math.random() * 2 - 1;
    }

    return buffer;
  }

  private tone(
    frequency: number,
    duration: number,
    type: OscillatorType,
    gain: number,
    endFrequency: number,
    offset = 0,
  ): void {
    const ctx = this.context;
    if (!ctx) {
      return;
    }

    const start = ctx.currentTime + offset;
    const end = start + duration;
    const osc = ctx.createOscillator();
    const gainNode = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(frequency, start);
    osc.frequency.exponentialRampToValueAtTime(Math.max(endFrequency, 1), end);

    gainNode.gain.setValueAtTime(0, start);
    gainNode.gain.linearRampToValueAtTime(gain, start + duration * 0.2);
    gainNode.gain.exponentialRampToValueAtTime(0.0001, end);

    osc.connect(gainNode);
    gainNode.connect(ctx.destination);
    osc.start(start);
    osc.stop(end + 0.01);
  }

  private noise(
    duration: number,
    gain: number,
    filterFrequency: number,
    filterType: BiquadFilterType = "lowpass",
    offset = 0,
  ): void {
    const ctx = this.context;
    if (!ctx || !this.noiseBuffer) {
      return;
    }

    const start = ctx.currentTime + offset;
    const end = start + duration;
    const source = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const gainNode = ctx.createGain();

    source.buffer = this.noiseBuffer;
    filter.type = filterType;
    filter.frequency.setValueAtTime(filterFrequency, start);
    filter.Q.setValueAtTime(filterType === "bandpass" ? 5 : 1, start);

    gainNode.gain.setValueAtTime(0, start);
    gainNode.gain.linearRampToValueAtTime(gain, start + duration * 0.12);
    gainNode.gain.exponentialRampToValueAtTime(0.0001, end);

    source.connect(filter);
    filter.connect(gainNode);
    gainNode.connect(ctx.destination);
    source.start(start);
    source.stop(end + 0.01);
  }
}
