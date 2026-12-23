// One thing being recorded on the desk: a net under a probe, or one against another on a scope or a meter.

import { type Curve, Recording } from '../engine/recording';
import { readingsBetween } from '../engine/scope';
import type { Simulator } from '../engine/sim/simulator';

export class Input {
  /** The two nets' curves (or voltages, standing still) that `curve` is the one above the other of. */
  private from: readonly unknown[] = [];
  private curve: Curve | null = null;

  constructor(
    private readonly sim: Simulator,
    readonly recording: Recording,
    private readonly net: number,
    /** What it's measured against: a net, or null for the 0 V everything is measured from. */
    private readonly com: number | null = null,
  ) {}

  private volts(t: number): number {
    const v = this.sim.netVoltsAt(this.net, t);
    return this.com === null ? v : v - this.sim.netVoltsAt(this.com, t);
  }

  /** The wave it's going along from `t` on, if it is one: the same one till something disturbs it. */
  private wave(t: number): Curve | null {
    const { sim, net, com } = this;
    const [a, b] = [sim.netCurve(net), com === null ? null : sim.netCurve(com)];
    if (!a?.turns && !b?.turns) return null;
    const [va, vb] = [a ? 0 : sim.netVoltsAt(net, t), b || com === null ? 0 : sim.netVoltsAt(com, t)];
    const from = [a, b, va, vb];
    if (this.curve && from.every((x, i) => Object.is(x, this.from[i]))) return this.curve;
    this.from = from;
    const most = (of: 'turns' | 'until' | 'rate', least: number): number =>
      Math.max(a?.[of] ?? least, b?.[of] ?? least);
    return (this.curve = {
      at: (at) => (a ? a.at(at) : va) - (b ? b.at(at) : vb),
      turns: most('turns', 0),
      until: most('until', -Infinity),
      rate: most('rate', 0),
    });
  }

  /** Records it on the way from `from` to `to`, with nothing switching in between. */
  follow(from: number, to: number): void {
    if (this.net < 0) return;
    const wave = this.wave(from);
    if (wave) return this.recording.follow(wave, from, to);
    const rate = Math.max(this.sim.netRate(this.net), this.com === null ? 0 : this.sim.netRate(this.com));
    for (const t of readingsBetween(from, to, rate)) this.recording.read(t, this.volts(t));
    this.recording.read(to, this.volts(to));
  }

  /** Records how it reads now. */
  read(now: number): void {
    const wave = this.net < 0 ? null : this.wave(now);
    if (!wave || !this.recording.following(wave, now)) this.recording.read(now, this.volts(now));
  }
}
