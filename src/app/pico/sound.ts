// What a Pico sends to an I2S amplifier, played. Chunks come from its worker as they're made and are laid
// end to end a little ahead of time, so one that's late doesn't leave a gap.

/** How far ahead of the speakers the sound is kept, seconds; more than `MOST` of it waiting is dropped. */
const LEAD = 0.09;
const MOST = 0.3;

/** How loud each side of the stereo sound is in what an amplifier plays. */
export interface Loudness {
  left: number;
  right: number;
}

export class PicoSound {
  private ctx: AudioContext | null = null;
  private next = 0;
  // A browser lets a page play only once it's been clicked or typed in.
  private readonly wake = (): void => void this.ctx?.resume();

  constructor() {
    for (const type of ['pointerdown', 'keydown']) window.addEventListener(type, this.wake, true);
  }

  /** `pcm` is 16-bit left, right, left…, `hz` pairs a second. */
  play(pcm: Int16Array, hz: number, { left, right }: Loudness): void {
    const frames = pcm.length / 2;
    if (hz < 8000 || hz > 96000 || !frames) return;
    // At the sound's own rate, so chunks meet exactly.
    this.ctx ??= new AudioContext({ sampleRate: hz });
    const { ctx } = this;
    if (ctx.state !== 'running') {
      void ctx.resume();
      return;
    }
    const now = ctx.currentTime;
    if (this.next < now) this.next = now + LEAD;
    if (this.next > now + MOST) return;
    const buffer = ctx.createBuffer(1, frames, hz);
    const out = buffer.getChannelData(0);
    for (let i = 0; i < frames; i++) out[i] = (pcm[2 * i] * left + pcm[2 * i + 1] * right) / 32768;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.start(this.next);
    this.next += frames / hz;
  }

  close(): void {
    for (const type of ['pointerdown', 'keydown']) window.removeEventListener(type, this.wake, true);
    void this.ctx?.close();
    this.ctx = null;
  }
}
