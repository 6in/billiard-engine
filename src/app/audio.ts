/** WebAudio による簡易衝突音（音源ファイル不要） */
export class Sfx {
  private ctx: AudioContext | null = null;
  enabled = true;
  private lastAt = 0;

  private ensure(): AudioContext | null {
    if (!this.enabled) return null;
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      this.ctx = new Ctor();
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  /** ユーザー操作時に呼んでオーディオを有効化 */
  unlock(): void {
    this.ensure();
  }

  private click(freq: number, gain: number, decay: number): void {
    const ctx = this.ensure();
    if (!ctx) return;
    const now = ctx.currentTime;
    // 同時多発を間引く
    if (now - this.lastAt < 0.004) return;
    this.lastAt = now;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.6, now + decay);
    const g = ctx.createGain();
    g.gain.setValueAtTime(Math.min(0.6, gain), now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + decay);
    // ノイズ成分
    const len = Math.floor(ctx.sampleRate * 0.01);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const noise = ctx.createBufferSource();
    noise.buffer = buf;
    const ng = ctx.createGain();
    ng.gain.value = Math.min(0.4, gain * 0.6);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = freq;
    osc.connect(g).connect(ctx.destination);
    noise.connect(hp).connect(ng).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + decay);
    noise.start(now);
  }

  ball(speed: number): void {
    this.click(2600, 0.08 + speed * 0.12, 0.05);
  }
  cushion(speed: number): void {
    this.click(320, 0.05 + speed * 0.08, 0.08);
  }
  pocket(): void {
    this.click(160, 0.35, 0.18);
  }
  cue(speed: number): void {
    this.click(1200, 0.05 + speed * 0.04, 0.04);
  }
}
