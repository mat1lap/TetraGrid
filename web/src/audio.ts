/**
 * Procedural Web Audio SFX tuned for crisp, low-fatigue tactile feedback.
 */
export class SoundEffects {
    private ctx: AudioContext | undefined;
    private master: GainNode | undefined;
    private level = 0.65;
    private muted = false;

    configure(volume: number, muted: boolean): void {
        this.level = Math.max(0, Math.min(1, volume / 100));
        this.muted = muted;
        if (this.master && this.ctx) {
            this.master.gain.setTargetAtTime(this.muted ? 0 : this.level * 0.4, this.ctx.currentTime, 0.015);
        }
    }

    private ensure(): { ctx: AudioContext; out: GainNode } | null {
        if (this.muted || this.level <= 0) return null;
        if (!this.ctx) {
            const Ctx = window.AudioContext;
            if (!Ctx) return null;
            this.ctx = new Ctx();
            this.master = this.ctx.createGain();
            this.master.gain.value = this.level * 0.4;
            this.master.connect(this.ctx.destination);
        }
        if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => undefined);
        return this.master ? { ctx: this.ctx, out: this.master } : null;
    }

    private tone(freq: number, endFreq: number, duration: number, type: OscillatorType, gain = 0.25, delay = 0): void {
        const audio = this.ensure();
        if (!audio) return;
        const { ctx, out } = audio;
        const now = ctx.currentTime + delay;
        const osc = ctx.createOscillator();
        const amp = ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, now);
        osc.frequency.exponentialRampToValueAtTime(Math.max(30, endFreq), now + duration);
        amp.gain.setValueAtTime(0.0001, now);
        amp.gain.linearRampToValueAtTime(gain, now + 0.005);
        amp.gain.exponentialRampToValueAtTime(0.0001, now + duration);
        osc.connect(amp).connect(out);
        osc.start(now);
        osc.stop(now + duration + 0.02);
        osc.onended = () => { osc.disconnect(); amp.disconnect(); };
    }

    move(): void { this.tone(360, 260, 0.03, 'triangle', 0.12); }
    rotate(spin: boolean): void {
        if (spin) {
            this.tone(720, 1080, 0.09, 'sine', 0.26);
            this.tone(960, 1380, 0.08, 'triangle', 0.14, 0.02);
        } else {
            this.tone(520, 620, 0.035, 'triangle', 0.14);
        }
    }
    hold(): void { this.tone(420, 560, 0.05, 'sine', 0.18); }
    hardDrop(): void { this.tone(150, 52, 0.085, 'triangle', 0.34); }
    lock(): void { this.tone(210, 120, 0.045, 'square', 0.06); }
    clear(lines: number, combo: number, allClear: boolean): void {
        const pitch = Math.pow(1.06, Math.min(combo, 12));
        if (allClear) {
            [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => this.tone(f * pitch, f * pitch * 1.02, 0.36, 'triangle', 0.22, i * 0.045));
            return;
        }
        const base = lines === 4 ? 587.33 : lines === 3 ? 523.25 : lines === 2 ? 440 : 392;
        this.tone(base * pitch, base * pitch * 1.15, 0.14, 'triangle', 0.22);
        if (lines >= 2) {
            this.tone(base * 1.5 * pitch, base * 1.5 * pitch, 0.16, 'sine', 0.16, 0.035);
        }
        if (lines === 4) {
            this.tone(base * 2 * pitch, base * 2 * pitch, 0.22, 'sine', 0.18, 0.07);
        }
    }
    garbage(lines: number): void {
        this.tone(120, 70, Math.min(0.24, 0.09 + lines * 0.02), 'sawtooth', 0.2);
    }
    countdown(go: boolean): void {
        this.tone(go ? 880 : 440, go ? 920 : 440, go ? 0.22 : 0.11, 'triangle', go ? 0.28 : 0.2);
    }
    ko(): void {
        this.tone(240, 62, 0.45, 'sawtooth', 0.24);
        this.tone(180, 50, 0.5, 'triangle', 0.18, 0.08);
    }
    victory(): void {
        [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => this.tone(f, f, 0.24, 'triangle', 0.2, i * 0.065));
    }
}
