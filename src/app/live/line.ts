// What comes back from a live circuit, in a queue for the speakers. As many samples go out as come in, so what's in
// the queue and still on its way is always as much: that's the delay. When something comes too late there's a gap, and
// from then on that much more delay, which is what it takes. When it turns out not to be needed it's given up again.

/** Samples it starts with in the queue, and at least has left over each time once it's settled. */
const START = 384;
const SPARE = 96;
/** How long it looks for some that's never needed, samples: twice as long after every gap, so there are fewer and fewer. */
const LOOKS = 48_000 / 2;
const LONGEST = 48_000 * 60;
/** Fewer than this aren't worth it. */
const WORTH = 64;
/** Samples to fade over, at either side of a gap and where some are left out. */
const EDGE = 48;

export class Line {
  /** How often it has run out. */
  gaps = 0;
  private queue: Float32Array[] = [];
  private at = 0;
  private queued = 0;
  private started = false;
  private sent = 0;
  private played = 0;
  private last = 0;
  /** Samples of fading in still to go. */
  private rising = 0;
  private least = Infinity;
  private looked = 0;
  private looks = LOOKS;

  /** How many samples behind what comes in it is. */
  get delay(): number {
    return this.sent - this.played;
  }

  /** So many have been sent off to the circuit. */
  send(n: number): void {
    this.sent += n;
  }

  push(samples: Float32Array): void {
    this.queue.push(samples);
    this.queued += samples.length;
  }

  /** Nothing comes for `n` of what was sent: it starts again, with no more delay than at first. */
  skip(n: number): void {
    this.sent -= n + this.queued;
    this.queue = [];
    this.at = this.queued = 0;
    this.started = false;
    this.settle();
  }

  private settle(): void {
    this.least = Infinity;
    this.looked = 0;
  }

  /** Fills `out` with what's next, or with silence. */
  pull(out: Float32Array): void {
    out.fill(0);
    if (!this.started) {
      if (this.queued < START) {
        if (this.last) this.fade(out);
        return;
      }
      this.started = true;
      this.rising = EDGE;
    }
    this.giveUp(out.length);
    const n = Math.min(out.length, this.queued);
    const short = n < out.length;
    for (let i = 0; i < n; i++) {
      let v = this.take();
      if (this.rising) v *= 1 - this.rising-- / EDGE;
      if (short) v *= Math.min(1, (n - i) / EDGE);
      out[i] = v;
    }
    if (short) {
      if (!n) this.fade(out);
      if (!this.rising) {
        this.gaps++;
        this.looks = Math.min(LONGEST, this.looks * 2);
      }
      this.rising = EDGE;
      this.last = 0;
      this.settle();
    } else this.last = out[out.length - 1];
    this.least = Math.min(this.least, this.queued);
    this.looked += out.length;
  }

  /** From where it was, down to nothing. */
  private fade(out: Float32Array): void {
    for (let i = 0; i < EDGE; i++) out[i] = this.last * (1 - i / EDGE);
    this.last = 0;
  }

  /** Lets go of what hasn't been needed for a good while, going from the one side of it to the other. */
  private giveUp(next: number): void {
    if (this.looked < this.looks) return;
    const spare = this.least - SPARE;
    this.settle();
    if (!(spare >= WORTH) || this.queued < next + spare + EDGE) return;
    const gone = Array.from({ length: spare }, () => this.take());
    const over = Float32Array.from({ length: EDGE }, (_, i) => {
      const u = (i + 1) / (EDGE + 1);
      return (gone[i] ?? 0) * (1 - u) + this.take() * u;
    });
    const rest = this.queue.shift()?.subarray(this.at) ?? new Float32Array(0);
    this.queue.unshift(over, rest);
    this.at = 0;
    this.queued += EDGE;
    this.played -= EDGE;
  }

  private take(): number {
    while (this.queue.length && this.at >= this.queue[0].length) {
      this.queue.shift();
      this.at = 0;
    }
    if (!this.queue.length) return 0;
    this.queued--;
    this.played++;
    return this.queue[0][this.at++];
  }
}
