/**
 * Zero-dependency Web Audio procedural ship SFX synth.
 * Plays crisp tactile feedback (build thud, wall click, upgrade chime, foghorn, ship's bell, cash)
 * with zero external audio files and full mute toggle support.
 */
class SoundFxEngine {
  private ctx: AudioContext | null = null;
  private muted = false;

  private getCtx(): AudioContext | null {
    if (this.muted || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  isMuted(): boolean {
    return this.muted;
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    return this.muted;
  }

  playBuild(): void {
    const ctx = this.getCtx();
    if (!ctx) return;
    const t = ctx.currentTime;
    this.tone(ctx, 'triangle', 190, 260, t, 0.08, 0.11);
    this.tone(ctx, 'sine', 340, 420, t + 0.04, 0.07, 0.07);
  }

  playWall(): void {
    const ctx = this.getCtx();
    if (!ctx) return;
    const t = ctx.currentTime;
    this.tone(ctx, 'square', 280, 150, t, 0.055, 0.06);
  }

  playDemolish(): void {
    const ctx = this.getCtx();
    if (!ctx) return;
    const t = ctx.currentTime;
    this.tone(ctx, 'sawtooth', 165, 68, t, 0.12, 0.09);
  }

  playUpgrade(): void {
    const ctx = this.getCtx();
    if (!ctx) return;
    const t = ctx.currentTime;
    this.tone(ctx, 'triangle', 440, 440, t, 0.09, 0.09);
    this.tone(ctx, 'triangle', 554, 554, t + 0.08, 0.09, 0.09);
    this.tone(ctx, 'triangle', 659, 880, t + 0.16, 0.16, 0.11);
  }

  playCash(): void {
    const ctx = this.getCtx();
    if (!ctx) return;
    const t = ctx.currentTime;
    this.tone(ctx, 'sine', 988, 988, t, 0.06, 0.08);
    this.tone(ctx, 'sine', 1318, 1318, t + 0.06, 0.14, 0.09);
  }

  playFoghorn(): void {
    const ctx = this.getCtx();
    if (!ctx) return;
    const t = ctx.currentTime;
    // Deep dual-reed cruise liner horn (Bb1 + F2)
    this.tone(ctx, 'sawtooth', 116.5, 113.5, t, 0.65, 0.09);
    this.tone(ctx, 'triangle', 174.6, 171, t, 0.65, 0.08);
  }

  playDockBell(): void {
    const ctx = this.getCtx();
    if (!ctx) return;
    const t = ctx.currentTime;
    this.tone(ctx, 'sine', 784, 784, t, 0.18, 0.11);
    this.tone(ctx, 'sine', 1046, 1046, t + 0.16, 0.3, 0.1);
  }

  playAlert(): void {
    const ctx = this.getCtx();
    if (!ctx) return;
    const t = ctx.currentTime;
    this.tone(ctx, 'triangle', 520, 420, t, 0.12, 0.09);
    this.tone(ctx, 'triangle', 420, 340, t + 0.12, 0.14, 0.08);
  }

  private tone(
    ctx: AudioContext,
    type: OscillatorType,
    startFreq: number,
    endFreq: number,
    startTime: number,
    duration: number,
    peakGain: number
  ): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(startFreq, startTime);
    if (endFreq !== startFreq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), startTime + duration);
    }
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + Math.min(0.02, duration * 0.25));
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.02);
  }
}

export const soundFx = new SoundFxEngine();
