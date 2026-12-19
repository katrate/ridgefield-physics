// Procedural Web Audio engine: wind rush, thermals, rings, discoveries, and impacts.
export class FlightAudio {
  private ctx: AudioContext | null = null;
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private thermalGain: GainNode | null = null;
  private thermalOsc: OscillatorNode | null = null;
  private muted = false;
  private started = false;

  public get isMuted(): boolean {
    return this.muted;
  }

  public unlock(): void {
    if (this.started) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      this.ctx = ctx;

      // Soft pink-ish wind noise loop
      const bufferSize = ctx.sampleRate * 2;
      const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < bufferSize; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + white * 0.029;
        b1 = 0.985 * b1 + white * 0.032;
        b2 = 0.950 * b2 + white * 0.048;
        data[i] = (b0 + b1 + b2 + white * 0.1) * 0.85;
      }

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 320;
      filter.Q.value = 0.9;

      const gain = ctx.createGain();
      gain.gain.value = 0.0;

      source.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      source.start();

      this.windFilter = filter;
      this.windGain = gain;

      // Thermal updraft resonant hum
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = 185;
      const tGain = ctx.createGain();
      tGain.gain.value = 0;
      osc.connect(tGain);
      tGain.connect(ctx.destination);
      osc.start();
      this.thermalOsc = osc;
      this.thermalGain = tGain;

      this.started = true;
    } catch {
      // AudioContext unavailable in restricted headless context
    }
  }

  public setMuted(mute: boolean): void {
    this.muted = mute;
    if (mute && this.windGain && this.thermalGain && this.ctx) {
      this.windGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
      this.thermalGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
    }
  }

  public updateFlight(speedNorm: number, banking: number, inThermal: boolean, boosting: boolean, active: boolean): void {
    if (!this.ctx || !this.windGain || !this.windFilter || !this.thermalGain || !this.thermalOsc) return;
    const now = this.ctx.currentTime;
    if (this.muted || !active) {
      this.windGain.gain.setTargetAtTime(0, now, 0.12);
      this.thermalGain.gain.setTargetAtTime(0, now, 0.12);
      return;
    }
    const clampedSpeed = Math.max(0, Math.min(1.6, speedNorm));
    const targetFreq = 220 + clampedSpeed * 680 + Math.abs(banking) * 160 + (boosting ? 340 : 0);
    const targetVol = Math.min(0.22, 0.025 + clampedSpeed * 0.095 + Math.abs(banking) * 0.02 + (boosting ? 0.05 : 0));
    this.windFilter.frequency.setTargetAtTime(targetFreq, now, 0.07);
    this.windGain.gain.setTargetAtTime(targetVol, now, 0.08);

    this.thermalGain.gain.setTargetAtTime(inThermal ? 0.045 : 0, now, 0.16);
    this.thermalOsc.frequency.setTargetAtTime(inThermal ? 210 + clampedSpeed * 90 : 160, now, 0.2);
  }

  public playRing(combo: number): void {
    if (this.muted || !this.ctx) return;
    const scale = [392, 440, 493.88, 587.33, 659.25, 783.99, 880];
    const freq = scale[Math.min(combo, scale.length - 1)];
    this.chime(freq, 0.14, 0.42, 'triangle');
    this.chime(freq * 1.5, 0.07, 0.35, 'sine', 0.05);
  }

  public playSkim(): void {
    if (this.muted || !this.ctx) return;
    this.chime(523.25, 0.045, 0.16, 'sine');
  }

  public playDiscovery(): void {
    if (this.muted || !this.ctx) return;
    const chord = [293.66, 369.99, 440, 587.33, 739.99];
    chord.forEach((f, i) => {
      this.chime(f, 0.085, 1.35, 'sine', i * 0.085);
    });
  }

  public playImpact(strength = 1): void {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(120 + strength * 40, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.38);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 340;

    gain.gain.setValueAtTime(Math.min(0.28, 0.14 + strength * 0.12), now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.44);
  }

  private chime(freq: number, volume: number, duration: number, type: OscillatorType, delay = 0): void {
    if (!this.ctx) return;
    const start = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(volume, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(start);
    osc.stop(start + duration + 0.05);
  }

  public dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
    this.started = false;
  }
}
