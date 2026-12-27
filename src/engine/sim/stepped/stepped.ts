// A part of the circuit gone through in small steps of time, for what the exact solver (electrical.ts) can't have
// exactly: transistors amplifying, diodes rounding a wave off, coils. Those bend all the time rather than now and
// then, so here they have their real curves (Shockley's for a junction, Ebers and Moll's for a transistor), and
// every step is solved by going back over it until it holds.
//
// The steps are TR-BDF2: two solves each, exact to the second order, and still where it should be on something far
// quicker than the step. How long each is comes from how far off the last one was. What's quick and doesn't matter
// (a few picofarads in every transistor) is followed only as closely as the rest needs, and is there because a real
// circuit has it: one that flips over by itself then has a way across.
//
// It works a short stretch ahead and is read from that, so to the rest of the engine it's like any other part of
// the circuit: a curve till something disturbs it, and then another from there. Once nothing in it moves any more, and
// it isn't only balanced on a point (modes.ts), there's nothing left to work out and it rests.

import type { AmpLimits } from '../electrical';
import { waveAt, type Wave } from '../wave';
import { Elimination, follow } from './elimination';
import { kernel, LIMITS, type CurveOf, type Plan } from './kernel';
import { growing, type Growth } from './modes';

/** A junction: it carries `amps` at `volts`, and e times that `slope` volts further on. */
export interface Junction {
  amps: number;
  volts: number;
  slope: number;
  /** In series with it. */
  ohms: number;
}

/** What one that only lets current through one way goes by where a curve's asked for: it has none. */
const VALVE: Junction = { amps: 1, volts: 0, slope: 1, ohms: 0 };

/** kT/q in a warm room, volts. */
export const THERMAL = 0.02585;

export interface TransistorModel {
  pnp: boolean;
  /** Saturation current, amps. */
  is: number;
  betaF: number;
  betaR: number;
}

export interface AmpModel {
  gain: number;
  /** The output's conductance. */
  g: number;
  /** Where its gain has come down to 1, hertz, and the fastest its output moves, volts a second. */
  bandwidth: number;
  slew: number;
}

export interface Winding {
  a: number;
  b: number;
  henries: number;
  ohms: number;
  amps?: number;
}

/** Ties every net weakly to 0 V, as in electrical.ts, and every junction to itself. */
const G_LEAK = 1e-12;
/** Series resistance of a capacitor, ohms, and of the stray ones, which nothing hangs on. */
const ESR = 0.01;
const STRAY_ESR = 1;
/** Between a small transistor's base and its emitter, and its base and its collector, farads. */
const [C_BE, C_BC] = [4.5e-12, 3.6e-12];
/**
 * Amps across a transistor past which its curve goes on straight. What there is of plain resistance in one takes over
 * about there; without it, one straight across a supply would carry more than any number can say.
 */
const STRAIGHT = 1;
/** Windings share no more of their field than this. */
const TIGHTEST = 0.9999;

// TR-BDF2 as three stages: the first is the end of the step before.
const GAMMA = 2 - Math.SQRT2;
const D = GAMMA / 2;
const W = Math.SQRT2 / 4;
/** What the step comes to, less what a third-order one through the same points would. */
const [E1, E2, E3] = [W - (1 - W) / 3, W - (3 * W + 1) / 3, D - D / 3];

/** Steps to one turn of a sine that drives it. */
const PER_TURN = 48;
const LONGEST = 1e-3;
const SHORTEST = 1e-12;
/** "At once" for something that has just changed, seconds. */
const MOMENT = 1e-9;
/** Long enough for anything, seconds. */
const AGES = 10;
/** How far off a step may be: volts across a capacitor or out of an amplifier, amps in a coil; and as a share. */
const [OFF_VOLTS, OFF_AMP, OFF_COIL, OFF_SHARE] = [2e-4, 1e-3, 1e-6, 2e-4];
/** How far a net may bend away from a straight line within a step, volts and as a share. */
const [BEND, BEND_SHARE] = [0.01, 0.005];
const MOST_PASSES = 14;
/** After this many looks it may be going to and fro between two guesses: from then on it goes half way. */
const PATIENCE = 9;
/** A junction that has moved less than this since the last look is right to its square: while it carries much, and not. */
const [STILL, STILL_FAINT] = [1e-4, 1e-3];
/** So close to where a valve opens, volts, it makes no difference whether it's open. */
const SHUT = 1e-7;
/** Currents too small for that to matter, and too small for anything to, amps. */
const [FAINT, SILENT] = [1e-6, 1e-12];
/** The longest stretch worked ahead, steps. */
const STRETCH = 64;
/** After this many looks at its junctions it's worth making code for a circuit; many are switched once and rest. */
const WORTH_MAKING = 600;
/** How long it's left alone, once begun and once disturbed, before it's asked whether it has come to rest, seconds. */
const [SOON, LATER] = [5e-3, 0.05];
/** Nothing in it has moved by more than this over a stretch if it might have, volts, and has further to go than this. */
const [HARDLY, ARRIVED] = [1e-3, 2e-4];
/**
 * A tone no higher than this, volts, may be one that's only starting. Steps as long as so small a one needs lose about as
 * much of it as it gains, so it could stay there for good: it's asked for, and then gets the steps to grow in.
 */
const STARTING = 0.5;
/** How far a flip-flop that's balanced between its sides is tipped, volts at its junctions, and how often. */
const [TIP, TIPS] = [0.2, 4];
/** What moves less than this in as long as this isn't seen to, seconds: it rests until something disturbs it. */
const [IN_VIEW, FOR_EVER] = [10, 1e9];
/** A stage so short that everything there is in a circuit shows, seconds; and a push to what's balanced on a point, volts. */
const [INSTANT, PUSH] = [1e-11, 1e-3];
/** How far past a voltage counts as having passed it. */
const PAST = 1e-7;
/** And how close to it a step is made to end, volts. */
const NEAR_ENOUGH = 1e-4;

/** A stretch of time that has been worked out: at each step's start, middle (at GAMMA) and end. */
interface Stretch {
  steps: number;
  readonly t: Float64Array;
  /** Net voltages, unknowns only: rows of `m`. */
  readonly x: Float64Array;
  readonly mid: Float64Array;
  readonly y: Float64Array;
  readonly f: Float64Array;
  /** Junction currents, and the charge that has gone through each since the stretch began. */
  readonly i: Float64Array;
  readonly iMid: Float64Array;
  readonly q: Float64Array;
  /** The charge that has gone through each conductance that's metered, likewise. */
  readonly c: Float64Array;
}

interface Coils {
  /** The first of its windings, and where its part of `K` and `keep` starts. */
  readonly at: number;
  readonly from: number;
  readonly n: number;
  readonly L: Float64Array;
  readonly ohms: Float64Array;
}

/** Where a conductance between two nets goes in the matrix: at a·a, b·b, a·b and b·a, -1 where a net is held. */
type Spot = readonly [number, number, number, number];

export class Stepped {
  /** Voltage of every net as last read, the held ones after the unknown ones. */
  readonly volts: Float64Array;
  /** Current through each junction as last read: the diodes', and each transistor's base–emitter and base–collector. */
  current = new Float64Array(0);
  /** Charge through each junction since `begin`. */
  charge = new Float64Array(0);
  /** And through each conductance that's metered, in the order they were asked for. */
  carried = new Float64Array(0);
  /** Steps taken, looks at the junctions, steps taken again shorter, and steps given up on. */
  readonly work = { steps: 0, passes: 0, retries: 0, missed: 0 };

  private readonly gA: number[] = [];
  private readonly gB: number[] = [];
  private readonly gG: number[] = [];
  private readonly gV: number[] = [];
  private readonly metered: number[] = [];
  private readonly sNet: number[] = [];
  private readonly sG: number[] = [];
  private readonly sWave: Wave[] = [];
  private readonly cA: number[] = [];
  private readonly cB: number[] = [];
  private readonly cC: number[] = [];
  private readonly cV: number[] = [];
  private readonly cStray: boolean[] = [];
  private readonly windings: Winding[][] = [];
  private readonly couplings: number[] = [];
  private readonly wA: number[] = [];
  private readonly wB: number[] = [];
  private coils: Coils[] = [];

  private readonly dA: number[] = [];
  private readonly dB: number[] = [];
  private readonly dOf: Junction[] = [];
  private readonly dOn: boolean[] = [];
  /** For one that's a valve, its conductance and the voltage it opens at; null for a real diode. */
  private readonly dValve: ([g: number, volts: number] | null)[] = [];
  private readonly qC: number[] = [];
  private readonly qB: number[] = [];
  private readonly qE: number[] = [];
  private readonly qOf: TransistorModel[] = [];
  private readonly aP: number[] = [];
  private readonly aM: number[] = [];
  private readonly aO: number[] = [];
  private readonly aOf: AmpModel[] = [];
  private readonly aLim: (AmpLimits | null)[] = [];
  /** Which way each amplifier's output is when it begins: 1 as high as it goes, -1 as low, 0 somewhere between. */
  private readonly aStart: number[] = [];

  private el!: Elimination;
  /** Everything a solve reads and writes, in one piece, so that it can be the kernel's own memory; the rest are parts of it. */
  private memory: Float64Array = new Float64Array(0);
  private kernel: ReturnType<typeof kernel> = null;
  private lates: Int32Array = new Int32Array(0);
  private diagonal = new Int32Array(0);
  private spots: Spot[] = [];
  private cSpots = new Int32Array(0);
  private wSpots: Spot[][][] = [];
  private dSpots: Spot[] = [];
  private qSpots: Int32Array[] = [];
  private aSpots: Int32Array[] = [];
  private dCurve: CurveOf[] = [];
  private qCurve: CurveOf[] = [];
  /** The matrix and the right-hand side of what doesn't depend on the length of the step. */
  private fixedA = new Float64Array(0);
  private fixedB = new Float64Array(0);
  /** The held nets' and series voltages' part of the right-hand side. */
  private steadyB = this.memory;
  private lateB = this.memory;
  private lateA = this.memory;
  /** Amps each source would give into 0 V, and each capacitor's conductance over a stage. */
  private sI = this.memory;
  private cG = this.memory;
  /** Each group of coils' amps per volt over a stage, and how much of the current before is left. */
  private K = this.memory;
  private keep = this.memory;
  private stage = this.memory;

  /** What it remembers: capacitor volts, coil amps, amplifier volts; and how fast each is changing. */
  private y = new Float64Array(0);
  private f = new Float64Array(0);
  private f2 = new Float64Array(0);
  private r = this.memory;
  private fNew = this.memory;
  private x = this.memory;
  /** Each junction's voltage as last looked at: the diodes', then two for each transistor. */
  private j = this.memory;
  private jI = this.memory;
  /** Straight line put for each junction: its amps at 0 V and its conductance. */
  private jLine = this.memory;
  private jG = this.memory;
  /** Where the junctions were at three moments before now, to guess where they're going, and when those were. */
  private past = [0, 0, 0].map(() => new Float64Array(0));
  private readonly when = [0, 0, 0];
  private known = 0;
  private jSlope = new Float64Array(0);
  private dAmps = this.memory;
  private dSat = this.memory;
  /** The same for each amplifier: output wanted is α + β·(what's between its inputs), or a set current. */
  private limits = this.memory;
  private aAlpha = this.memory;
  private aBeta = this.memory;
  private aFlow = this.memory;
  /** 1 while it gives all the current it can, -1 while it takes all it can, 0 otherwise. */
  private aMode = this.memory;
  private aIn = this.memory;
  private aOut = this.memory;

  /** The length of stage the matrix is made for, and whether anything but that has changed since. */
  private k = -1;
  private stale = true;
  private strays = true;
  private t = 0;
  private h = 0;
  private stretch: Stretch | null = null;
  private chargeFrom = new Float64Array(0);
  private carriedFrom = new Float64Array(0);
  private plan = 8;
  private leap = MOMENT;
  /** When it was last disturbed, how long from then till it may rest, and whether it does. */
  private since = 0;
  private wait = SOON;
  private rests = false;
  /** When it was last solved as it was at one moment, and what it remembered as it came there. */
  private settledAt = NaN;
  private cameWith = new Float64Array(0);
  /** The longest step that still shows a tone it makes by itself. */
  private finest = Infinity;
  /** Where everything the kernel has in its memory is, for when it's made. */
  private parts: { at: Plan['at']; doubles: number } | null = null;

  /** `m` nets to work out, numbered from 0, then those held at `held` volts. */
  constructor(
    readonly m: number,
    held: ArrayLike<number>,
    private readonly compile = true,
  ) {
    this.volts = new Float64Array(m + held.length);
    for (let i = 0; i < held.length; i++) this.volts[m + i] = held[i];
  }

  // ---- building ----

  /** A conductance with `v` volts in series: i(a → b) = g·(Va − Vb − v). */
  conductance(a: number, b: number, g: number, v = 0): number {
    this.gA.push(a);
    this.gB.push(b);
    this.gG.push(g);
    return this.gV.push(v) - 1;
  }

  /** Has the charge through conductance `k` added up: where it's to be found in `carried`. */
  meter(k: number): number {
    return this.metered.push(k) - 1;
  }

  source(net: number, g: number, wave: Wave): number {
    this.sNet.push(net);
    this.sG.push(g);
    return this.sWave.push(wave) - 1;
  }

  capacitor(a: number, b: number, farads: number, volts = 0, stray = false): number {
    this.cA.push(a);
    this.cB.push(b);
    this.cC.push(farads);
    this.cV.push(volts);
    return this.cStray.push(stray) - 1;
  }

  /** Coils on one core, each sharing `coupling` of its field with the others: one is a coil, two a transformer. */
  coilsOn(windings: Winding[], coupling = 0): number {
    this.windings.push(windings);
    this.couplings.push(Math.min(coupling, TIGHTEST));
    const first = this.wA.length;
    for (const w of windings) {
      this.wA.push(w.a);
      this.wB.push(w.b);
    }
    return first;
  }

  /** A diode from anode `a` to cathode `b`. All of these before any transistor. */
  diode(a: number, b: number, junction: Junction): number {
    this.dA.push(a);
    this.dB.push(b);
    this.dOf.push(junction);
    this.dValve.push(null);
    return this.dOn.push(true) - 1;
  }

  /**
   * A conductance that only lets current through one way, from `a` to `b`: a chip's output that gives and doesn't
   * take. It's counted among the diodes, and as straight as they're curved. `setValve` opens it.
   */
  valve(a: number, b: number): number {
    const k = this.diode(a, b, VALVE);
    this.dValve[k] = [0, 0];
    return k;
  }

  transistor(c: number, b: number, e: number, model: TransistorModel): number {
    this.qC.push(c);
    this.qB.push(b);
    this.qE.push(e);
    this.capacitor(b, e, C_BE, 0, true);
    this.capacitor(b, c, C_BC, 0, true);
    return this.qOf.push(model) - 1;
  }

  amp(plus: number, minus: number, out: number, model: AmpModel, start = 0): number {
    this.aStart.push(start);
    this.aP.push(plus);
    this.aM.push(minus);
    this.aO.push(out);
    this.aOf.push(model);
    return this.aLim.push(null) - 1;
  }

  // Changes to it: each counts from the next `disturb`, and not before, for up to then it may have to go over a part of a
  // step again as it was.

  setConductance(k: number, g: number, v = 0): void {
    if (!this.due.length && this.gG[k] === g && this.gV[k] === v) return;
    this.due.push(() => {
      this.gG[k] = g;
      this.gV[k] = v;
      this.stale = true;
    });
  }

  setHeld(i: number, volts: number): void {
    if (!this.due.length && this.volts[this.m + i] === volts) return;
    this.due.push(() => {
      this.volts[this.m + i] = volts;
      this.stale = true;
    });
  }

  setSource(k: number, wave: Wave): void {
    if (this.due.length || this.sWave[k] !== wave) this.due.push(() => (this.sWave[k] = wave));
  }

  /** Lets a diode conduct or not (a transistor in a chip that's switched off). */
  setDiode(k: number, on: boolean): void {
    if (!this.due.length && this.dOn[k] === on) return;
    this.due.push(() => {
      this.dOn[k] = on;
      if (this.el) this.powerDiode(k);
    });
  }

  /** Valve `k` carries `g` times what there is over `volts` across it from now on; with `g` 0, nothing. */
  setValve(k: number, g: number, volts: number): void {
    const [was, at] = this.dValve[k]!;
    const opens = g ? volts : 0;
    if (!this.due.length && was === g && at === opens) return;
    this.due.push(() => {
      this.dValve[k] = [g, opens];
      if (this.el) this.powerDiode(k);
    });
  }

  setAmp(k: number, limits: AmpLimits | null): void {
    if (!this.due.length && this.aLim[k] === limits) return;
    this.due.push(() => {
      this.aLim[k] = limits;
      if (this.el) this.powerAmp(k);
    });
  }

  private readonly due: (() => unknown)[] = [];
  private change(): void {
    for (const to of this.due) to();
    this.due.length = 0;
  }

  /** Where the first of transistor `k`'s two junctions is in `current` and `charge`. */
  junctionsOf(k: number): number {
    return this.dA.length + 2 * k;
  }

  // ---- running ----

  /**
   * Everything's there: finds where it stands at time `t`, with the capacitors as charged as they were said to be.
   * Again, it starts afresh.
   */
  begin(t: number): void {
    this.change();
    if (!this.stretch) this.layOut();
    else {
      this.stretch.steps = 0;
      this.stretch.q.fill(0);
      this.stretch.c.fill(0);
      this.chargeFrom.fill(0);
      this.carriedFrom.fill(0);
      this.j.fill(0);
    }
    this.settledAt = NaN;
    const nC = this.cA.length;
    for (let c = 0; c < nC; c++) this.y[c] = this.cV[c];
    this.windings.flat().forEach((w, i) => (this.y[nC + i] = w.amps ?? 0));
    this.aLim.forEach((lim, i) => {
      const from = this.aStart[i];
      this.y[nC + this.wA.length + i] = !lim
        ? 0
        : from
          ? from > 0
            ? lim.high
            : lim.low
          : clamp(lim.mid, lim.low, lim.high);
    });
    this.t = t;
    this.rests = false;
    const first = nC + this.wA.length;
    for (let i = 0; i < this.aP.length; i++)
      [this.aIn[i], this.aOut[i], this.aMode[i]] = [this.aStart[i], this.y[first + i], 0];
    // The strays are as charged as the rest leaves them; where that has no answer, they start empty and find one.
    this.strays = false;
    this.r.set(this.y);
    this.stale = true;
    this.prepare(MOMENT);
    // The amplifiers have had time to get where they're going, too.
    this.stage[0] = AGES;
    if (this.solve(t, 100)) {
      for (let c = 0; c < nC; c++) if (this.cStray[c]) this.y[c] = this.x[this.cA[c]] - this.x[this.cB[c]];
      for (let i = nC + this.wA.length; i < this.y.length; i++) this.y[i] += AGES * this.fNew[i];
    }
    this.strays = this.stale = true;
    this.j.fill(0);
    this.goOn();
    this.wait = SOON;
  }

  /** Something about it changed at time `t`: it goes on from how it was by then. */
  disturb(t: number): void {
    this.backTo(t);
    this.change();
    this.finest = Infinity;
    this.goOn();
    this.wait = LATER;
  }

  /** How far it has been worked out. */
  get front(): number {
    return this.t;
  }

  /** Whether that's for ever, with nothing in it moving. */
  get resting(): boolean {
    return this.rests;
  }

  /** Since when, while it does. */
  get calmFrom(): number {
    const s = this.stretch!;
    return s.t[s.steps - 1];
  }

  /** What amplifier `k`'s output is up to at time `t`, the last one read: 1 as high as it goes, -1 as low, 2 and -2 giving and taking all it can. */
  ampDoes(k: number, t: number): number {
    const lim = this.aLim[k];
    if (!lim) return 0;
    const y = this.remembers(this.cA.length + this.wA.length + k, t);
    const { mode } = this.flowing(k, y, this.volts[this.aO[k]]);
    return mode ? 2 * mode : y >= lim.high ? 1 : y <= lim.low ? -1 : 0;
  }

  /** Works out another stretch from the front on, if `t` has got there. */
  ahead(t: number): void {
    if (t < this.t) return;
    if (this.parts && this.work.passes > WORTH_MAKING) this.make();
    this.newStretch();
    const s = this.stretch!;
    const most = this.plan;
    this.plan = Math.min(STRETCH, this.plan * 2);
    // One short of all there's room for, which is for resting.
    // Nor past what's known of a sound that's still coming in, unless somebody has asked for more than that.
    const known = this.sWave.reduce(
      (least, { amp, play }) => (amp ? Math.min(least, play?.known ?? Infinity) : least),
      Infinity,
    );
    const until = known > this.t ? known : Infinity;
    while (s.steps < most - 1 && this.t < until) this.step(until);
    if (this.calm() && this.stays()) this.rest();
  }

  /** Reads everything at time `t`, no earlier than the last disturbance and no later than the front. */
  read(t: number): void {
    const s = this.stretch!;
    const m = this.m;
    const nJ = this.current.length;
    if (!s.steps || t <= s.t[0]) {
      for (let i = 0; i < m; i++) this.volts[i] = s.x[i];
      for (let d = 0; d < nJ; d++) [this.current[d], this.charge[d]] = [s.i[d], this.chargeFrom[d]];
      this.carried.set(this.carriedFrom);
      return;
    }
    const n = this.stepAt(s, t);
    const u = Math.min(1, (t - s.t[n]) / (s.t[n + 1] - s.t[n]));
    const [a, b, c] = parabola(u);
    for (let i = 0; i < m; i++) this.volts[i] = a * s.x[n * m + i] + b * s.mid[n * m + i] + c * s.x[(n + 1) * m + i];
    for (let d = 0; d < nJ; d++) {
      const [at, next] = [n * nJ + d, (n + 1) * nJ + d];
      // A straight line where the parabola would swing below nothing.
      const i = a * s.i[at] + b * s.iMid[at] + c * s.i[next];
      this.current[d] = i < Math.min(s.i[at], s.iMid[at], s.i[next]) ? (1 - u) * s.i[at] + u * s.i[next] : i;
      this.charge[d] = this.chargeFrom[d] + (1 - u) * s.q[at] + u * s.q[next];
    }
    const nG = this.metered.length;
    for (let i = 0; i < nG; i++)
      this.carried[i] = this.carriedFrom[i] + (1 - u) * s.c[n * nG + i] + u * s.c[(n + 1) * nG + i];
  }

  /** Net `i`'s voltage at time `t`, as `read` has it, and nothing else: whoever draws one net reads it at every step. */
  voltsAt(i: number, t: number): number {
    const s = this.stretch!;
    const m = this.m;
    if (!s.steps || t <= s.t[0]) return s.x[i];
    const n = this.stepAt(s, t);
    const [a, b, c] = parabola(Math.min(1, (t - s.t[n]) / (s.t[n + 1] - s.t[n])));
    return a * s.x[n * m + i] + b * s.mid[n * m + i] + c * s.x[(n + 1) * m + i];
  }

  /** Goes over the ends of the steps after time `from` up to `to`: `volts` has every net's there, from `at` on. */
  along(from: number, to: number, each: (t: number, volts: Float64Array, at: number) => void): void {
    const s = this.stretch!;
    for (let n = s.steps && from >= s.t[0] ? this.stepAt(s, from) + 1 : 0; n <= s.steps && s.t[n] <= to; n++)
      if (s.t[n] > from) each(s.t[n], s.x, n * this.m);
  }

  /** Adds net `i`'s volt-seconds from `from` to `to`, times `sign`, to `out`: a number for each `width` of time from the one `from` is in. */
  sum(i: number, from: number, to: number, width: number, out: Float64Array, sign: number): void {
    const s = this.stretch!;
    const m = this.m;
    const first = Math.floor(from / width);
    let [k, at] = [0, from];
    if (s.steps)
      for (let n = this.stepAt(s, from); n < s.steps && at < to; n++) {
        const [t0, h] = [s.t[n], s.t[n + 1] - s.t[n]];
        const [v0, v1, v2] = [s.x[n * m + i], s.mid[n * m + i], s.x[(n + 1) * m + i]];
        // The parabola through the three, as a sum of powers of how far through the step it is.
        const [p, q] = [v1 / (GAMMA * (GAMMA - 1)), v2 / (1 - GAMMA)];
        const [one, two] = [-(1 + 1 / GAMMA) * v0 - p - GAMMA * q, v0 / GAMMA + p + q];
        const area = (t: number): number => {
          const u = (t - t0) / h;
          return h * u * (v0 + u * (one / 2 + (u * two) / 3));
        };
        const end = Math.min(to, t0 + h);
        let was = area(at);
        while (at < end) {
          const edge = (first + k + 1) * width;
          const next = Math.min(end, edge);
          const now = area(next);
          out[k] += sign * (now - was);
          [at, was] = [next, now];
          if (next === edge) k++;
        }
      }
    const v = sign * s.x[s.steps * m + i];
    for (; at < to; k++) {
      const next = Math.min(to, (first + k + 1) * width);
      out[k] += v * (next - at);
      at = next;
    }
  }

  /** When net `i` next passes `theta` volts after time `t`, as far as has been worked out; Infinity if it doesn't. */
  passes(i: number, theta: number, t: number): number {
    const s = this.stretch!;
    const m = this.m;
    if (!s.steps || t >= this.t) return Infinity;
    let side = 0;
    for (let n = this.stepAt(s, t); n < s.steps; n++) {
      const [t0, h] = [s.t[n], s.t[n + 1] - s.t[n]];
      const [v0, v1, v2] = [s.x[n * m + i] - theta, s.mid[n * m + i] - theta, s.x[(n + 1) * m + i] - theta];
      const at = (u: number): number => {
        const [a, b, c] = parabola(u);
        return a * v0 + b * v1 + c * v2;
      };
      let from = Math.max(0, Math.min(1, (t - t0) / h));
      if (!side) side = Math.sign(at(from));
      for (const to of [GAMMA, 1]) {
        if (to <= from) continue;
        const v = to === 1 ? v2 : v1;
        // On it exactly: whichever way it leaves.
        if (!side) side = Math.abs(v) > PAST ? Math.sign(v) : 0;
        else if (v * side < -PAST) {
          let [lo, hi] = [from, to];
          for (let k = 0; k < 60 && hi - lo > 1e-12; k++) {
            const u = (lo + hi) / 2;
            if (at(u) * side < -PAST) hi = u;
            else lo = u;
          }
          return Math.max(t, t0 + hi * h);
        }
        from = to;
      }
    }
    return Infinity;
  }

  /**
   * Goes back to just past where net `i` passes `theta` at about `at`, as `passes` has it from the curve through a
   * step, and has a step end there. Anything that comes of it then starts from what was solved: from the curve,
   * which can be some way off in the middle of a steep step, a chip could see the same edge twice.
   */
  land(i: number, theta: number, now: number, at: number): number {
    const s = this.stretch!;
    this.read(now);
    let [lo, was] = [now, this.volts[i] - theta];
    let hi = s.t[this.stepAt(s, at) + 1];
    const side = Math.sign(was) || -Math.sign(s.x[(this.stepAt(s, at) + 1) * this.m + i] - theta);
    for (let k = 0; k < 12; k++) {
      this.backTo(at);
      while (at - this.t > SHORTEST) this.step(at);
      const v = this.x[i] - theta;
      const past = v * side < -PAST;
      if (past && Math.abs(v) < NEAR_ENOUGH) break;
      const last = [at, v];
      if (past) hi = at;
      else if (at >= hi) break;
      // Along the line through the last two, a little past where it says; or halfway, if that's outside.
      const slope = (v - was) / (at - lo || 1);
      let next = at - (v + (side * NEAR_ENOUGH) / 2) / slope;
      if (!past) [lo, was] = [last[0], last[1]];
      if (!(next > lo && next < hi)) next = past ? (lo + hi) / 2 : hi;
      if (next === at) break;
      at = next;
    }
    return this.t;
  }

  /** Voltage across capacitor `k` and current in winding `k` at time `t`, for keeping. */
  capacitorVolts(k: number, t: number): number {
    return this.remembers(k, t);
  }

  /** How fast the voltage across capacitor `k` is changing at time `t`, volts a second. */
  capacitorRate(k: number, t: number): number {
    const s = this.stretch!;
    const n = s.steps && t > s.t[0] ? this.stepAt(s, t) : 0;
    // At rest, what it was changing by at the last is too little to see but still written down.
    if (this.rests && n === s.steps - 1) return 0;
    return this.written(s.f, k, t);
  }

  /** What amplifier `k`'s output gives at time `t`, the last one read. */
  ampAmps(k: number, t: number): number {
    const out = this.volts[this.aO[k]];
    return this.flowing(k, this.remembers(this.cA.length + this.wA.length + k, t), out).flow;
  }

  coilAmps(k: number, t: number): number {
    return this.remembers(this.cA.length + k, t);
  }

  /** Whether its solves run as code made for it. */
  get compiled(): boolean {
    return this.kernel !== null;
  }

  /** About how long a step it takes just now, seconds. */
  get pace(): number {
    return this.h;
  }

  private remembers(k: number, t: number): number {
    return this.written(this.stretch!.y, k, t);
  }

  /** The `k`th of what's written down at each step in `list`, a number for each thing remembered, at time `t`. */
  private written(list: Float64Array, k: number, t: number): number {
    const s = this.stretch!;
    const M = this.y.length;
    if (!s.steps || t <= s.t[0]) return list[k];
    const n = this.stepAt(s, t);
    const u = Math.min(1, (t - s.t[n]) / (s.t[n + 1] - s.t[n]));
    return (1 - u) * list[n * M + k] + u * list[(n + 1) * M + k];
  }

  private stepAt(s: Stretch, t: number): number {
    let [lo, hi] = [0, s.steps - 1];
    while (lo < hi) {
      const n = (lo + hi + 1) >> 1;
      if (s.t[n] <= t) lo = n;
      else hi = n - 1;
    }
    return lo;
  }

  /** Starts another stretch where the last one ended, in its place: nothing reads one that's over. */
  private newStretch(): void {
    const { m, x, y, f, jI, chargeFrom } = this;
    const [M, nJ, nG] = [y.length, jI.length, this.metered.length];
    const s = (this.stretch ??= makeStretch(m, M, nJ, nG));
    const last = s.steps * nJ;
    for (let i = 0; i < nG; i++) {
      this.carriedFrom[i] += s.c[s.steps * nG + i];
      s.c[i] = 0;
    }
    s.steps = 0;
    s.t[0] = this.t;
    for (let i = 0; i < m; i++) s.x[i] = x[i];
    for (let i = 0; i < M; i++) {
      s.y[i] = y[i];
      s.f[i] = f[i];
    }
    for (let d = 0; d < nJ; d++) {
      chargeFrom[d] += s.q[last + d];
      s.q[d] = 0;
      s.i[d] = jI[d];
    }
  }

  /** Forgets what was worked out past time `t`, and stands there. */
  private backTo(t: number): void {
    const s = this.stretch!;
    if (t >= this.t) return;
    const [m, M, nJ] = [this.m, this.y.length, this.current.length];
    const n = this.stepAt(s, t);
    if (this.rests && n === s.steps - 1) return this.wake(n, t);
    this.rests = false;
    // The next stretch had better not be much longer than what was used of this one.
    this.plan = Math.max(4, Math.min(STRETCH, 2 * (n + 1)));
    this.y.set(s.y.subarray(n * M, (n + 1) * M));
    this.f.set(s.f.subarray(n * M, (n + 1) * M));
    this.x.set(s.x.subarray(n * m, (n + 1) * m));
    this.jI.set(s.i.subarray(n * nJ, (n + 1) * nJ));
    this.junctionsFrom();
    this.known = 0;
    s.steps = n;
    this.t = s.t[n];
    while (t - this.t > SHORTEST) this.step(t);
  }

  /** Goes on from this moment with everything as it is now. */
  private goOn(): void {
    if (!this.jump()) this.settleNow();
  }

  /**
   * Where nothing takes any time but transistors and amplifiers, which are quicker than anything that would notice, it
   * goes straight to where it will end up, and rests. Not if that's only a balance: then it's seen how it leaves it.
   */
  private jump(): boolean {
    if (this.wA.length || !this.cStray.every((stray) => stray) || this.sWave.some(({ amp }) => amp)) return false;
    const { x, y, r, j, jI, aIn, aOut, aMode, fNew } = this;
    const lists = [x, j, jI, aIn, aOut, aMode];
    const before = lists.map((list) => list.slice());
    r.set(y);
    this.prepare(AGES);
    let there = this.solve(this.t, 100);
    let rates = fNew.slice();
    // One transistor by itself has no two ways to be.
    for (let tip = 0; there && y.length > 2; tip++) {
      const growth = this.growth();
      if (!growth) break;
      there = tip < TIPS && !growth.turning;
      if (!there) break;
      const size = growth.way.reduce((most, w) => Math.max(most, Math.abs(w)), 0);
      this.cA.forEach((a, c) => {
        // Each stray lies across a junction, and they're in the same order.
        const d = this.dA.length + c;
        const sign = this.qOf[c >> 1].pnp ? -1 : 1;
        j[d] = sign * (x[a] - x[this.cB[c]] + (TIP / size) * growth.way[c]);
      });
      this.prepare(AGES);
      there = this.solve(this.t, 100);
      rates = fNew.slice();
    }
    if (!there) {
      lists.forEach((list, i) => list.set(before[i]));
      return false;
    }
    for (let i = 0; i < y.length; i++) y[i] += AGES * rates[i];
    this.f.fill(0);
    this.known = 0;
    this.h = MOMENT;
    this.newStretch();
    this.rest();
    return true;
  }

  /** Whether not much in it has moved for a while, and nothing that drives it has. */
  private calm(): boolean {
    if (this.t - this.since < this.wait || this.sWave.some(({ amp }) => amp)) return false;
    const { x, steps } = this.stretch!;
    for (let n = 0; n < steps; n++)
      for (let i = 0; i < this.m; i++) if (Math.abs(x[n * this.m + i] - this.x[i]) > STARTING) return false;
    return true;
  }

  /** Whether it has got to where it was going, and would come back there if it were pushed. If it wouldn't, it is. */
  private stays(): boolean {
    const { x, y, r, j, jI, aIn, aOut, aMode, fNew } = this;
    const lists = [x, j, jI, aIn, aOut, aMode, fNew];
    const before = lists.map((list) => list.slice());
    const back = (): void => lists.forEach((list, i) => list.set(before[i]));
    r.set(y);
    this.prepare(IN_VIEW);
    const solved = this.solve(this.t, 40);
    let off = 0;
    for (let i = 0; i < this.m; i++) off = Math.max(off, Math.abs(x[i] - before[0][i]));
    let further = 0;
    for (let c = 0; c < y.length; c++) further = Math.max(further, Math.abs(IN_VIEW * fNew[c]) / (1 + Math.abs(y[c])));
    const near = solved && off < STARTING;
    const growth = near ? this.growth() : null;
    back();
    this.since = this.t;
    this.wait = LATER;
    if (near)
      this.finest = growth && growth.turning > growth.rate ? (2 * Math.PI) / (growth.turning * PER_TURN) : Infinity;
    if (growth) this.push(growth);
    return near && !growth && off < HARDLY && further < ARRIVED;
  }

  /** How it would move away from where it has just been solved, if it would. */
  private growth(): Growth | null {
    const { m, el, memory: A, r, y, cA, cB, cC, cG, wA, wB, K, keep, aBeta, aMode } = this;
    const k = INSTANT;
    const [nC, M] = [cA.length, y.length];
    const nW = nC + wA.length;
    if (!M) return null;
    // It counts for as much as so many looks at the junctions.
    this.work.passes += m >> 1;
    r.set(y);
    this.assemble(k);
    this.k = -1;
    this.stampJunctions();
    this.stampAmps(k, nW);
    const G = new Float64Array(m * m);
    for (let a = 0; a < m; a++) for (let b = 0; b < m; b++) if (el.has(a, b)) G[a * m + b] = A[el.at(a, b)];
    const Z = invert(G, m);
    /** What a push of 1 to each thing it remembers does to the nets, and through them to how fast each is changing. */
    const P = new Float64Array(M * M);
    const v = new Float64Array(m + this.volts.length);
    const push = (n: number, amps: number): void => {
      if (n < m && amps) for (let i = 0; i < m; i++) v[i] += Z[i * m + n] * amps;
    };
    const own = this.aOf.map(({ gain, bandwidth }, i) => {
      const held = !this.aLim[i] || (!aBeta[i] && this.limits[i * LIMITS] < this.limits[i * LIMITS + 1]);
      return held ? 0 : 1 / (1 + (k * 2 * Math.PI * bandwidth) / gain);
    });
    for (let c = 0; c < M; c++) {
      v.fill(0);
      if (c < nC) {
        push(cA[c], cG[c]);
        push(cB[c], -cG[c]);
      } else if (c >= nW) {
        const i = c - nW;
        if (!aMode[i] && this.aLim[i]) push(this.aO[i], this.aOf[i].g * own[i]);
      } else
        for (const { n, at, from } of this.coils)
          for (let p = 0; p < n && c - nC >= at && c - nC < at + n; p++) {
            const amps = keep[from + p * n + c - nC - at];
            push(wA[at + p], -amps);
            push(wB[at + p], amps);
          }
      for (let i = 0; i < nC; i++) P[i * M + c] = (cG[i] * (v[cA[i]] - v[cB[i]] - (i === c ? 1 : 0))) / cC[i];
      for (const { n, at, from } of this.coils)
        for (let p = 0; p < n; p++) {
          let amps = nC + at + p === c ? -1 : 0;
          for (let q = 0; q < n; q++) {
            if (nC + at + q === c) amps += keep[from + p * n + q];
            amps += K[from + p * n + q] * (v[wA[at + q]] - v[wB[at + q]]);
          }
          P[(nC + at + p) * M + c] = amps / k;
        }
      for (let i = 0; i < this.aP.length; i++)
        if (this.aLim[i])
          P[(nW + i) * M + c] = (aBeta[i] * (v[this.aP[i]] - v[this.aM[i]]) + (nW + i === c ? own[i] - 1 : 0)) / k;
    }
    return growing(P, M, k);
  }

  /** Starts it off the way it would go by itself, sooner or later, from the least disturbance. */
  private push({ rate, turning, way }: Growth): void {
    const s = this.stretch!;
    const { m, y, f, x, r, fNew } = this;
    const size = way.reduce((most, w) => Math.max(most, Math.abs(w)), 0);
    for (let i = 0; i < y.length; i++) r[i] = y[i] += (PUSH / size) * way[i];
    this.h = Math.max(SHORTEST, Math.min(this.h, this.finest, 0.1 / Math.hypot(rate, turning)));
    this.known = 0;
    this.prepare(MOMENT);
    if (!this.solve(this.t, 40)) return;
    f.set(fNew);
    s.x.set(x, s.steps * m);
    s.y.set(y, s.steps * y.length);
    s.f.set(f, s.steps * y.length);
  }

  /** Has it stay as it is from now on, as one last step that never ends. */
  private rest(): void {
    this.rests = true;
    this.lastStep(this.t + FOR_EVER);
  }

  /** Ends the step that never ends, the one from `n` on, at time `t`. */
  private wake(n: number, t: number): void {
    this.rests = false;
    this.known = 0;
    this.stretch!.steps = n;
    this.t = this.stretch!.t[n];
    this.lastStep(t);
  }

  /** Writes down a step till `t` in which nothing moves. */
  private lastStep(t: number): void {
    const s = this.stretch!;
    const n = s.steps++;
    for (const list of [s.x, s.y, s.f, s.i]) {
      const width = list.length / (STRETCH + 1);
      list.copyWithin((n + 1) * width, n * width, (n + 1) * width);
    }
    for (let i = 0; i < this.m; i++) s.mid[n * this.m + i] = s.x[n * this.m + i];
    const nJ = this.jI.length;
    for (let d = 0; d < nJ; d++) {
      s.iMid[n * nJ + d] = s.i[n * nJ + d];
      s.q[(n + 1) * nJ + d] = s.q[n * nJ + d] + (t - s.t[n]) * s.i[n * nJ + d];
    }
    const nG = this.metered.length;
    for (let i = 0; i < nG; i++)
      s.c[(n + 1) * nG + i] = s.c[n * nG + i] + (t - s.t[n]) * this.carries(this.metered[i], s.x, n * this.m);
    s.t[n + 1] = this.t = t;
  }

  /** What conductance `k` carries, amps, with the nets at what `list` has for them from `at` on. */
  private carries(k: number, list: Float64Array, at: number): number {
    const { m, volts } = this;
    const [a, b] = [this.gA[k], this.gB[k]];
    return this.gG[k] * ((a < m ? list[at + a] : volts[a]) - (b < m ? list[at + b] : volts[b]) - this.gV[k]);
  }

  /** The junctions' voltages, from the nets' and the currents. */
  private junctionsFrom(): void {
    const { x, j, jI } = this;
    const nD = this.dA.length;
    for (let d = 0; d < nD; d++) j[d] = x[this.dA[d]] - x[this.dB[d]] - this.dOf[d].ohms * jI[d];
    for (let q = 0; q < this.qC.length; q++) {
      const sign = this.qOf[q].pnp ? -1 : 1;
      j[nD + 2 * q] = sign * (x[this.qB[q]] - x[this.qE[q]]);
      j[nD + 2 * q + 1] = sign * (x[this.qB[q]] - x[this.qC[q]]);
    }
    for (let k = 0; k < this.aP.length; k++) {
      this.aIn[k] = x[this.aP[k]] - x[this.aM[k]];
      this.aOut[k] = x[this.aO[k]];
    }
  }

  /**
   * Solves it as it is this moment, what it remembers held, and starts a new stretch from there. That takes a `MOMENT`,
   * which a small capacitor on a lot of current notices. So a part that looks again and again in the same moment has it
   * start from the same each time: it would run away from it otherwise, and never settle.
   */
  private settleNow(): void {
    if (this.settledAt === this.t) this.y.set(this.cameWith);
    else this.cameWith.set(this.y);
    this.settledAt = this.t;
    this.known = 0;
    let k = MOMENT;
    const before = this.j.slice();
    for (;;) {
      this.r.set(this.y);
      this.prepare(k);
      if (this.solve(this.t, 40)) break;
      this.j.set(before);
      if ((k /= 8) < 1e-14) {
        this.work.missed++;
        for (let i = 0; i < this.m; i++) this.x[i] = finite(this.x[i]);
        this.fNew.fill(0);
        break;
      }
    }
    for (let i = 0; i < this.y.length; i++) this.y[i] += k * this.fNew[i];
    this.f.set(this.fNew);
    this.since = this.t;
    // A first step that no capacitor would move far in: the ones after it find their own length.
    let h = this.longest();
    for (let c = 0; c < this.cA.length; c++) {
      const rate = Math.abs(this.f[c]);
      if (rate > 0) h = Math.min(h, Math.max(MOMENT, (this.cStray[c] ? 0.1 : 0.02) / rate));
    }
    this.h = h;
    this.newStretch();
  }

  private longest(): number {
    let h = Math.min(LONGEST, this.finest);
    for (const { omega, amp, play } of this.sWave)
      if (amp && (play || omega)) h = Math.min(h, play ? play.step : (2 * Math.PI) / (omega * PER_TURN));
    return h;
  }

  /** Takes one step, no further than `until`, and writes it down. */
  private step(until: number): void {
    if (this.stretch!.steps >= STRETCH) this.newStretch();
    const s = this.stretch!;
    const { y, f, r, f2, fNew, m, j, jI, x } = this;
    const M = y.length;
    const nJ = jI.length;
    const n = s.steps;
    const from = n * m;
    const longest = this.longest();
    let h = Math.min(this.h, longest);
    let cut = false;
    if (this.t + h > until) {
      h = until - this.t;
      cut = true;
    }
    this.remember(this.t);
    const start = this.past[2];
    for (;;) {
      const k = D * h;
      this.prepare(k);
      for (let i = 0; i < M; i++) r[i] = y[i] + k * f[i];
      this.guess(this.t + GAMMA * h);
      let good = this.solve(this.t + GAMMA * h, MOST_PASSES);
      if (good) {
        for (let i = 0; i < m; i++) s.mid[from + i] = x[i];
        for (let d = 0; d < nJ; d++) s.iMid[n * nJ + d] = jI[d];
        for (let i = 0; i < M; i++) {
          f2[i] = fNew[i];
          r[i] = y[i] + h * W * (f[i] + f2[i]);
        }
        this.remember(this.t + GAMMA * h);
        this.guess(this.t + h);
        good = this.solve(this.t + h, MOST_PASSES);
        if (!good) this.forget();
      }
      const last = h <= SHORTEST;
      let grow = 0.1;
      if (good) {
        const off = this.howFarOff(h);
        const bent = this.howBent(from);
        grow = 0.9 * Math.min(off > 0 ? Math.cbrt(1 / off) : 9, bent > 0 ? Math.sqrt(1 / bent) : 9);
        good = off <= 1 && bent <= 4;
        if (!good && !last) this.forget();
      }
      if (!good && !last) {
        this.work.retries++;
        h = Math.max(SHORTEST, h * Math.max(0.1, Math.min(0.5, grow)));
        cut = false;
        j.set(start);
        continue;
      }
      if (!good) {
        // No answer, however short a step: it stays as it is, for longer each time, so that time does go on.
        this.giveUp(n, start);
        this.leap = Math.min(LONGEST, this.leap * 2);
        h = Math.min(this.leap, until - this.t);
        cut = this.t + h >= until;
        this.h = MOMENT;
        break;
      }
      this.leap = MOMENT;
      // Longer only when it's worth having the matrix made again for.
      if (!cut)
        this.h = grow >= 2 ? Math.min(longest, h * Math.min(grow, 4)) : grow < 0.7 ? Math.max(SHORTEST, h * 0.7) : h;
      break;
    }
    const k = D * h;
    this.t = cut ? until : this.t + h;
    s.steps = n + 1;
    s.t[n + 1] = this.t;
    for (let i = 0; i < M; i++) {
      s.y[(n + 1) * M + i] = y[i] = r[i] + k * fNew[i];
      s.f[(n + 1) * M + i] = f[i] = fNew[i];
    }
    for (let i = 0; i < m; i++) s.x[from + m + i] = x[i];
    for (let d = 0; d < nJ; d++) {
      const at = n * nJ + d;
      s.i[at + nJ] = jI[d];
      s.q[at + nJ] = s.q[at] + h * (W * (s.i[at] + s.iMid[at]) + D * jI[d]);
    }
    const nG = this.metered.length;
    for (let i = 0; i < nG; i++) {
      const g = this.metered[i];
      const amps = W * (this.carries(g, s.x, from) + this.carries(g, s.mid, from)) + D * this.carries(g, s.x, from + m);
      s.c[(n + 1) * nG + i] = s.c[n * nG + i] + h * amps;
    }
    this.work.steps++;
  }

  /** There's no answer even a moment on from the start of step `n`: everything stays as it was there. */
  private giveUp(n: number, junctions: Float64Array): void {
    const s = this.stretch!;
    const { m, x, r, y, fNew, j, jI } = this;
    this.work.missed++;
    this.known = 0;
    for (let i = 0; i < m; i++) x[i] = s.mid[n * m + i] = s.x[n * m + i];
    for (let i = 0; i < y.length; i++) {
      r[i] = y[i];
      fNew[i] = 0;
    }
    for (let d = 0; d < j.length; d++) {
      j[d] = junctions[d];
      jI[d] = s.iMid[n * j.length + d] = s.i[n * j.length + d];
    }
    for (let i = 0; i < this.aP.length; i++) {
      [this.aIn[i], this.aOut[i]] = [x[this.aP[i]] - x[this.aM[i]], x[this.aO[i]]];
      this.aMode[i] = 0;
    }
  }

  /** Keeps where the junctions are, at time `t`. */
  private remember(t: number): void {
    const { past, when } = this;
    const oldest = past[0];
    [past[0], past[1]] = [past[1], past[2]];
    [when[0], when[1]] = [when[1], when[2]];
    past[2] = oldest;
    when[2] = t;
    const { j } = this;
    for (let d = 0; d < j.length; d++) oldest[d] = j[d];
    if (this.known < 3) this.known++;
  }

  /** Undoes the last `remember`, but for the oldest moment, which is gone. */
  private forget(): void {
    const { past, when } = this;
    const newest = past[2];
    [past[2], past[1]] = [past[1], past[0]];
    [when[2], when[1]] = [when[1], when[0]];
    past[0] = newest;
    this.known = Math.min(2, this.known - 1);
  }

  /** Starts the junctions off where a curve through where they've been has them at time `t`. */
  private guess(t: number): void {
    const { past, when, known, j, jSlope } = this;
    if (known < 2) return;
    const [t0, t1, t2] = when;
    const [p0, p1, p2] = past;
    let [a, b] = [0, (t2 - t) / (t2 - t1)];
    if (known > 2) {
      a = ((t - t1) * (t - t2)) / ((t0 - t1) * (t0 - t2));
      b = ((t - t0) * (t - t2)) / ((t1 - t0) * (t1 - t2));
    }
    for (let d = 0; d < j.length; d++) {
      const by = a * (p0[d] - p2[d]) + b * (p1[d] - p2[d]);
      const most = 2 * jSlope[d];
      j[d] = p2[d] + (by > most ? most : by < -most ? -most : by);
    }
  }

  /** How far off a step of `h` just solved is, 1 being as far as it may be. */
  private howFarOff(h: number): number {
    const { y, f, f2, fNew } = this;
    const nC = this.cA.length;
    const nW = nC + this.wA.length;
    let worst = 0;
    for (let i = 0; i < y.length; i++) {
      if (i < nC && this.cStray[i]) continue;
      const off = h * Math.abs(E1 * f[i] + E2 * f2[i] + E3 * fNew[i]);
      const may = (i < nC ? OFF_VOLTS : i < nW ? OFF_COIL : OFF_AMP) + OFF_SHARE * Math.abs(y[i]);
      if (off > worst * may) worst = off / may;
    }
    return worst;
  }

  /** How far its nets bend within the step, 1 being as far as they should: they're read from a curve through it. */
  private howBent(from: number): number {
    const { x, m } = this;
    const s = this.stretch!;
    let worst = 0;
    for (let i = 0; i < m; i++) {
      const bend = Math.abs(s.mid[from + i] - (1 - GAMMA) * s.x[from + i] - GAMMA * x[i]);
      const may = BEND + BEND_SHARE * Math.abs(x[i]);
      if (bend > worst * may) worst = bend / may;
    }
    return worst;
  }

  // ---- solving ----

  private layOut(): void {
    const { m } = this;
    const pairs: number[] = [];
    const late = new Uint8Array(m);
    const pair = (a: number, b: number): void => {
      if (a < m && b < m) pairs.push(a, b, b, a);
    };
    const mark = (...nets: number[]): void => {
      for (const a of nets) {
        if (a >= m) continue;
        late[a] = 1;
        for (const b of nets) pair(a, b);
      }
    };
    this.gA.forEach((a, k) => pair(a, this.gB[k]));
    this.cA.forEach((a, k) => pair(a, this.cB[k]));
    for (const ws of this.windings) {
      const ends = ws.flatMap((w) => [w.a, w.b]);
      for (const a of ends) for (const b of ends) pair(a, b);
    }
    this.dA.forEach((a, k) => mark(a, this.dB[k]));
    this.qC.forEach((c, k) => mark(c, this.qB[k], this.qE[k]));
    this.aP.forEach((p, k) => mark(p, this.aM[k], this.aO[k]));

    const el = (this.el = new Elimination(m, pairs, late));
    const where = (r: number, c: number): number => (r < m && c < m ? el.at(r, c) : -1);
    const spot = (a: number, b: number): Spot => [where(a, a), where(b, b), where(a, b), where(b, a)];
    this.diagonal = Int32Array.from({ length: m }, (_, i) => el.at(i, i));
    this.spots = this.gA.map((a, k) => spot(a, this.gB[k]));
    this.cSpots = Int32Array.from(this.cA.flatMap((a, k) => spot(a, this.cB[k])));
    this.dSpots = this.dA.map((a, k) => spot(a, this.dB[k]));
    this.qSpots = this.qC.map((c, k) => {
      const nets = [c, this.qB[k], this.qE[k]];
      return Int32Array.from(nets.flatMap((r) => nets.map((col) => where(r, col))));
    });
    this.aSpots = this.aO.map((o, k) => Int32Array.of(where(o, o), where(o, this.aP[k]), where(o, this.aM[k])));
    this.wSpots = this.windings.map((ws) =>
      ws.map((p) => ws.map((q): Spot => [where(p.a, q.a), where(p.b, q.b), where(p.a, q.b), where(p.b, q.a)])),
    );
    this.coils = [];
    let [first, square] = [0, 0];
    this.windings.forEach((ws, g) => {
      const n = ws.length;
      const L = new Float64Array(n * n);
      for (let p = 0; p < n; p++)
        for (let q = 0; q < n; q++)
          L[p * n + q] = (p === q ? 1 : this.couplings[g]) * Math.sqrt(ws[p].henries * ws[q].henries);
      this.coils.push({ at: first, from: square, n, L, ohms: Float64Array.from(ws, (w) => w.ohms) });
      first += n;
      square += n * n;
    });
    this.lates = el.lates;
    this.dCurve = this.dOf.map(curveOf);
    this.qCurve = this.qOf.map(({ is }) => ({
      ...curveOf({ amps: is, volts: 0, slope: THERMAL, ohms: 0 }),
      top: THERMAL * Math.log(STRAIGHT / is),
    }));

    const nA = this.aP.length;
    const M = this.cA.length + this.wA.length + nA;
    const nJ = this.dA.length + 2 * this.qC.length;
    const nD = this.dA.length;
    const lengths = {
      ...{ x: this.volts.length, r: M, fNew: M, j: nJ, jI: nJ, jG: nJ, jLine: nJ },
      ...{ lateA: el.lateTo - el.lateFrom, lateB: this.lates.length, steadyB: m, sI: this.sNet.length },
      ...{ cG: this.cA.length, K: square, keep: square, k: 1, dAmps: nD, dSat: nD },
      ...{ aLim: nA * LIMITS, aIn: nA, aOut: nA, aAlpha: nA, aBeta: nA, aFlow: nA, aMode: nA },
    };
    const at = {} as Plan['at'];
    let doubles = el.size;
    for (const name of Object.keys(lengths) as (keyof typeof lengths)[]) {
      at[name] = doubles;
      doubles += lengths[name];
    }
    this.parts = this.compile ? { at, doubles } : null;
    this.share(new Float64Array(doubles), at, lengths);

    [this.y, this.f, this.f2] = [0, 0, 0].map(() => new Float64Array(M));
    this.past = [0, 0, 0].map(() => new Float64Array(nJ));
    this.jSlope = Float64Array.from({ length: nJ }, (_, d) => (d < nD ? this.dOf[d].slope : THERMAL));
    [this.current, this.charge, this.chargeFrom] = [0, 0, 0].map(() => new Float64Array(nJ));
    [this.carried, this.carriedFrom] = [0, 0].map(() => new Float64Array(this.metered.length));
    this.cameWith = new Float64Array(M);
    [this.fixedA, this.fixedB] = [new Float64Array(el.rhs), new Float64Array(m)];
    this.x.set(this.volts);
    for (let d = 0; d < nD; d++) this.powerDiode(d);
    for (let k = 0; k < nA; k++) this.powerAmp(k);
    this.stale = true;
  }

  /** Has code made for its solves, which goes on with everything as it is. */
  private make(): void {
    const { at, doubles } = this.parts!;
    this.parts = null;
    this.kernel = kernel(this.plans(at, doubles));
    if (!this.kernel) return;
    const lengths = Object.fromEntries(Object.entries(this.named()).map(([name, list]) => [name, list.length]));
    this.kernel.memory.set(this.memory);
    this.share(this.kernel.memory, at, lengths);
  }

  /** Everything a solve reads and writes, by the name it goes by in the kernel. */
  private named(): Record<keyof Plan['at'], Float64Array> {
    const { x, r, fNew, j, jI, jG, jLine, lateA, lateB, steadyB, sI, cG, K, keep, stage, dAmps, dSat } = this;
    const { limits, aIn, aOut, aAlpha, aBeta, aFlow, aMode } = this;
    return {
      ...{ x, r, fNew, j, jI, jG, jLine, lateA, lateB, steadyB, sI, cG, K, keep, k: stage, dAmps, dSat },
      ...{ aLim: limits, aIn, aOut, aAlpha, aBeta, aFlow, aMode },
    };
  }

  /** Shares `memory` out among everything a solve reads and writes. */
  private share(memory: Float64Array, at: Plan['at'], lengths: Record<string, number>): void {
    this.memory = memory;
    const part = (name: keyof Plan['at']): Float64Array => memory.subarray(at[name], at[name] + lengths[name]);
    this.x = part('x');
    [this.r, this.fNew] = [part('r'), part('fNew')];
    [this.j, this.jI, this.jG, this.jLine] = [part('j'), part('jI'), part('jG'), part('jLine')];
    [this.lateA, this.lateB, this.steadyB] = [part('lateA'), part('lateB'), part('steadyB')];
    [this.sI, this.cG, this.K, this.keep, this.stage] = [part('sI'), part('cG'), part('K'), part('keep'), part('k')];
    [this.dAmps, this.dSat, this.limits] = [part('dAmps'), part('dSat'), part('aLim')];
    [this.aIn, this.aOut, this.aAlpha, this.aBeta] = [part('aIn'), part('aOut'), part('aAlpha'), part('aBeta')];
    [this.aFlow, this.aMode] = [part('aFlow'), part('aMode')];
  }

  /** The circuit as the kernel wants it. */
  private plans(at: Plan['at'], doubles: number): Plan {
    const { m, el, lates } = this;
    return {
      ...{ m, doubles, lates, at, leak: G_LEAK, patience: PATIENCE, still: STILL, stillFaint: STILL_FAINT, shut: SHUT },
      ...{ rhs: el.rhs, lateFrom: el.lateFrom, lateTo: el.lateTo },
      ...{ reduce: el.reduce, forward: el.forward, solveLate: el.solveLate, back: el.back },
      sources: Int32Array.from(this.sNet),
      caps: this.cA.map((a, k) => ({ a, b: this.cB[k], farads: this.cC[k] })),
      coils: this.coils.map(({ at: first, from, n }) => ({
        ...{ first: this.cA.length + first, n, K: from },
        a: this.wA.slice(first, first + n),
        b: this.wB.slice(first, first + n),
      })),
      diodes: this.dA.map((a, k) => ({
        ...{ a, b: this.dB[k], curve: this.dValve[k] ? null : this.dCurve[k], spot: this.dSpots[k] },
      })),
      transistors: this.qC.map((c, k) => ({
        ...{ c, b: this.qB[k], e: this.qE[k], curve: this.qCurve[k], spots: this.qSpots[k] },
        ...this.qOf[k],
      })),
      amps: this.aP.map((p, k) => ({
        ...{ p, m: this.aM[k], o: this.aO[k], spots: this.aSpots[k] },
        ...{ g: this.aOf[k].g, w: 2 * Math.PI * this.aOf[k].bandwidth, gain: this.aOf[k].gain, slew: this.aOf[k].slew },
      })),
    };
  }

  private powerDiode(k: number): void {
    const valve = this.dValve[k];
    if (valve) {
      [this.dAmps[k], this.dSat[k]] = valve;
      return;
    }
    const { amps, volts, slope } = this.dOf[k];
    this.dAmps[k] = this.dOn[k] ? amps : 0;
    this.dSat[k] = this.dOn[k] ? amps * Math.exp(-volts / slope) : 0;
  }

  private powerAmp(k: number): void {
    const lim = this.aLim[k];
    this.limits.set(lim ? [lim.low, lim.high, lim.mid, lim.source, lim.sink, 1] : [0, 0, 0, 1, 1, 0], k * LIMITS);
  }

  /** The held voltage at net `n`, or 0 for one that's to be worked out. */
  private heldAt(n: number): number {
    return n < this.m ? 0 : this.volts[n];
  }

  /** What's the same whatever the length of the step: resistances, sources and what's held. */
  private fix(): void {
    const { m, fixedA: A, fixedB: B, x, volts } = this;
    for (let n = m; n < volts.length; n++) x[n] = volts[n];
    A.fill(0);
    B.fill(0);
    for (const i of this.diagonal) A[i] = G_LEAK;
    this.gA.forEach((a, i) => {
      const [b, g, v] = [this.gB[i], this.gG[i], this.gV[i]];
      if (!g || a === b) return;
      const [aa, bb, ab, ba] = this.spots[i];
      if (aa >= 0) {
        A[aa] += g;
        B[a] += g * (this.heldAt(b) + v);
      }
      if (bb >= 0) {
        A[bb] += g;
        B[b] += g * (this.heldAt(a) - v);
      }
      if (ab >= 0) {
        A[ab] -= g;
        A[ba] -= g;
      }
    });
    this.sNet.forEach((n, i) => n < m && (A[this.diagonal[n]] += this.sG[i]));
    this.stale = false;
    this.k = -1;
  }

  /** Makes the matrix, but for the junctions and amplifiers, for stages of length `k`. */
  private prepare(k: number): void {
    if (this.stale) this.fix();
    if (k === this.k) return;
    this.assemble(k);
    const { el, memory: A } = this;
    if (this.kernel) this.kernel.reduce();
    else follow(el.reduce, A);
    for (let i = el.lateFrom; i < el.lateTo; i++) this.lateA[i - el.lateFrom] = A[i];
  }

  /** Puts everything in the matrix, as it is before any of it is worked out. */
  private assemble(k: number): void {
    this.k = k;
    const { memory: A, steadyB, cG, cA, cB, cC, cStray, cSpots, volts, m } = this;
    this.stage[0] = k;
    A.set(this.fixedA);
    steadyB.set(this.fixedB);
    for (let i = 0; i < cA.length; i++) {
      const g = cStray[i] && !this.strays ? 0 : 1 / ((cStray[i] ? STRAY_ESR : ESR) + k / cC[i]);
      const [a, b] = [cA[i], cB[i]];
      cG[i] = g;
      if (a === b) continue;
      if (a < m) A[cSpots[4 * i]] += g;
      if (b < m) A[cSpots[4 * i + 1]] += g;
      if (a < m && b < m) {
        A[cSpots[4 * i + 2]] -= g;
        A[cSpots[4 * i + 3]] -= g;
      } else if (a < m) steadyB[a] += g * volts[b];
      else if (b < m) steadyB[b] += g * volts[a];
    }
    for (let g = 0; g < this.coils.length; g++) this.stampCoils(this.coils[g], this.wSpots[g], k);
  }

  private stampCoils({ n, L, ohms, at, from }: Coils, spots: Spot[][], k: number): void {
    const { memory: A, steadyB, wA, wB, K, keep } = this;
    // L·di/dt = v − R·i over the stage: i = K·(L/k)·(i before) + K·v, with K = (L/k + R)⁻¹.
    const Z = new Float64Array(n * n);
    for (let p = 0; p < n; p++) for (let q = 0; q < n; q++) Z[p * n + q] = L[p * n + q] / k + (p === q ? ohms[p] : 0);
    const Y = invert(Z, n);
    for (let p = 0; p < n; p++)
      for (let q = 0; q < n; q++) {
        let sum = 0;
        for (let l = 0; l < n; l++) sum += Y[p * n + l] * L[l * n + q];
        const g = (K[from + p * n + q] = Y[p * n + q]);
        keep[from + p * n + q] = sum / k;
        const [aa, bb, ab, ba] = spots[p][q];
        if (aa >= 0) A[aa] += g;
        if (bb >= 0) A[bb] += g;
        if (ab >= 0) A[ab] -= g;
        if (ba >= 0) A[ba] -= g;
        const push = g * (this.heldAt(wA[at + q]) - this.heldAt(wB[at + q]));
        if (wA[at + p] < this.m) steadyB[wA[at + p]] -= push;
        if (wB[at + p] < this.m) steadyB[wB[at + p]] += push;
      }
  }

  /**
   * Solves one stage that ends at `t`, of the length it's prepared for: `r` is what it remembers before the stage's own part, and
   * `fNew` comes out as how fast each of those is changing at its end. False if `most` looks weren't enough.
   */
  private solve(t: number, most: number): boolean {
    for (let i = 0; i < this.sNet.length; i++) this.sI[i] = this.sG[i] * waveAt(this.sWave[i], t);
    const looks = this.kernel ? this.kernel.stage(most) : this.solveStage(most);
    this.work.passes += Math.abs(looks);
    return looks > 0 || (looks === 0 && !this.lates.length && Number.isFinite(this.x[0]));
  }

  /** What the kernel does, as it is: the looks it took at the junctions, below 0 if they weren't enough. */
  private solveStage(most: number): number {
    const k = this.stage[0];
    const { el, memory, m, x, r, fNew, steadyB, lates, lateB, lateA, cG, cA, cB, sI, sNet } = this;
    const { rhs } = el;
    const nC = cA.length;
    const nW = nC + this.wA.length;
    memory.set(steadyB, rhs);
    for (let i = 0; i < sNet.length; i++) if (sNet[i] < m) memory[rhs + sNet[i]] += sI[i];
    for (let i = 0; i < nC; i++) {
      const flow = cG[i] * r[i];
      if (cA[i] < m) memory[rhs + cA[i]] += flow;
      if (cB[i] < m) memory[rhs + cB[i]] -= flow;
    }
    for (const { n, at, from } of this.coils)
      for (let p = 0; p < n; p++) {
        let flow = 0;
        for (let q = 0; q < n; q++) flow += this.keep[from + p * n + q] * r[nC + at + q];
        const [a, b] = [this.wA[at + p], this.wB[at + p]];
        if (a < m) memory[rhs + a] -= flow;
        if (b < m) memory[rhs + b] += flow;
      }
    follow(el.forward, memory);
    let good = !lates.length;
    let looks = 0;
    for (let i = 0; i < lates.length; i++) lateB[i] = memory[rhs + lates[i]];
    while (!good && looks < most) {
      for (let i = 0; i < lates.length; i++) memory[rhs + lates[i]] = lateB[i];
      memory.set(lateA, el.lateFrom);
      this.stampJunctions();
      this.stampAmps(k, nW);
      follow(el.solveLate, memory);
      for (let i = 0; i < lates.length; i++) x[lates[i]] = memory[rhs + lates[i]];
      good = this.look(looks < PATIENCE ? 1 : 0.5);
      if (!this.lookAtAmps(k, nW)) good = false;
      looks++;
    }
    follow(el.back, memory);
    for (let i = 0; i < m; i++) {
      x[i] = memory[rhs + i];
      if (!(Math.abs(x[i]) < 1e9)) good = false;
    }

    for (let i = 0; i < nC; i++) fNew[i] = (cG[i] * (x[cA[i]] - x[cB[i]] - r[i])) / this.cC[i];
    for (const { n, at, from } of this.coils)
      for (let p = 0; p < n; p++) {
        let i = 0;
        for (let q = 0; q < n; q++) {
          const l = from + p * n + q;
          i += this.keep[l] * r[nC + at + q] + this.K[l] * (x[this.wA[at + q]] - x[this.wB[at + q]]);
        }
        fNew[nC + at + p] = (i - r[nC + at + p]) / k;
      }
    for (let i = 0; i < this.aP.length; i++)
      fNew[nW + i] = this.aLim[i] ? (this.wanted(i, k, nW, x[this.aP[i]] - x[this.aM[i]]) - r[nW + i]) / k : 0;
    return good ? looks : -looks;
  }

  /** Puts the straight line that touches each junction's curve where it's thought to be into the late equations. */
  private stampJunctions(): void {
    const { m, j, jLine, jG, x, memory: A } = this;
    const { rhs } = this.el;
    const nD = this.dA.length;
    /** A current of `g` times the voltage at `c`, out of row `r`. */
    const stamp = (r: number, c: number, spot: number, g: number): void => {
      if (r >= m) return;
      if (c < m) A[spot] += g;
      else A[rhs + r] -= g * x[c];
    };
    for (let d = 0; d < nD; d++) {
      if (this.dValve[d]) {
        // Already a line, or nothing.
        const open = j[d] > this.dSat[d];
        jG[d] = (open ? this.dAmps[d] : 0) + G_LEAK;
        jLine[d] = open ? -(this.dAmps[d] * this.dSat[d]) : 0;
      } else {
        const { slope, volts, ohms } = this.dCurve[d];
        const e = this.dAmps[d] * Math.exp((j[d] - volts) / slope);
        const i = e - this.dSat[d];
        const g = e / slope + G_LEAK;
        // With its series resistance: the line through the same point, seen from outside.
        jG[d] = g / (1 + g * ohms);
        jLine[d] = i - jG[d] * (j[d] + ohms * i);
      }
      const [G, line] = [jG[d], jLine[d]];
      const [a, b] = [this.dA[d], this.dB[d]];
      const [aa, bb, ab, ba] = this.dSpots[d];
      if (a < m) A[rhs + a] -= line;
      if (b < m) A[rhs + b] += line;
      stamp(a, a, aa, G);
      stamp(b, b, bb, G);
      stamp(a, b, ab, -G);
      stamp(b, a, ba, -G);
    }
    for (let q = 0; q < this.qC.length; q++) {
      const { pnp, is, betaF, betaR } = this.qOf[q];
      const [f, r] = [nD + 2 * q, nD + 2 * q + 1];
      const { top } = this.qCurve[q];
      const [gf, gr] = [j[f], j[r]].map((v) => (is / THERMAL) * Math.exp(Math.min(v, top) / THERMAL));
      const ef = gf * (THERMAL + Math.max(0, j[f] - top));
      const er = gr * (THERMAL + Math.max(0, j[r] - top));
      const gpi = (jG[f] = gf / betaF + G_LEAK);
      const gmu = (jG[r] = gr / betaR + G_LEAK);
      jLine[f] = (ef - is) / betaF - gpi * j[f];
      jLine[r] = (er - is) / betaR - gmu * j[r];
      // Into the collector and the base; a PNP's constants point the other way.
      const sign = pnp ? -1 : 1;
      const ic = sign * (ef - er - gf * j[f] + gr * j[r] - jLine[r]);
      const ib = sign * (jLine[f] + jLine[r]);
      const S = this.qSpots[q];
      const [c, b, e] = [this.qC[q], this.qB[q], this.qE[q]];
      if (c < m) A[rhs + c] -= ic;
      if (b < m) A[rhs + b] -= ib;
      if (e < m) A[rhs + e] += ic + ib;
      stamp(c, c, S[0], gr + gmu);
      stamp(c, b, S[1], gf - gr - gmu);
      stamp(c, e, S[2], -gf);
      stamp(b, c, S[3], -gmu);
      stamp(b, b, S[4], gpi + gmu);
      stamp(b, e, S[5], -gpi);
      stamp(e, c, S[6], -gr);
      stamp(e, b, S[7], gr - gf - gpi);
      stamp(e, e, S[8], gf + gpi);
    }
  }

  /** Moves the junctions on to what the last solve makes them; true if none had far to go. */
  private look(share: number): boolean {
    const { x, j, jG, jLine, jI } = this;
    const nD = this.dA.length;
    let still = true;
    for (let d = 0; d < nD; d++) {
      const across = x[this.dA[d]] - x[this.dB[d]];
      jI[d] = jLine[d] + jG[d] * across;
      if (this.dValve[d]) {
        // Right if it's on the side of where it opens that it was thought to be.
        const [now, was] = [across - this.dSat[d], j[d] - this.dSat[d]];
        if (this.dAmps[d] !== 0 && !(now * was > 0) && Math.abs(now) > SHUT) still = false;
        j[d] += share * (across - j[d]);
        continue;
      }
      const next = limited(across - this.dCurve[d].ohms * jI[d], j[d], this.dCurve[d]);
      if (!atRest(next, j[d], this.dCurve[d])) still = false;
      j[d] += share * (next - j[d]);
    }
    for (let q = 0; q < this.qC.length; q++) {
      const sign = this.qOf[q].pnp ? -1 : 1;
      const curve = this.qCurve[q];
      for (let side = 0; side < 2; side++) {
        const d = nD + 2 * q + side;
        const across = sign * (x[this.qB[q]] - x[side ? this.qC[q] : this.qE[q]]);
        jI[d] = jLine[d] + jG[d] * across;
        const next = limited(across, j[d], curve);
        if (!atRest(next, j[d], curve)) still = false;
        j[d] += share * (next - j[d]);
      }
    }
    return still;
  }

  /** What amplifier `i` would have its output at by the end of a stage of `k`, with `across` between its inputs. */
  private wanted(i: number, k: number, first: number, across: number): number {
    const { gain, bandwidth, slew } = this.aOf[i];
    const [low, high, mid] = this.limits.subarray(i * LIMITS);
    const w = 2 * Math.PI * bandwidth;
    const rate = (w * across) / (1 + Math.abs(w * across) / slew);
    const y = (this.r[first + i] + k * (rate + (w * mid) / gain)) / (1 + (k * w) / gain);
    return clamp(y, low, high);
  }

  /** What amplifier `i` gives, wanting its output at `y` when it's at `out`; and whether that's all it can. */
  private flowing(i: number, y: number, out: number): { flow: number; mode: number } {
    const [source, sink, on] = this.limits.subarray(i * LIMITS + 3);
    const flow = this.aOf[i].g * on * (y - out);
    return flow > source ? { flow: source, mode: 1 } : flow < -sink ? { flow: -sink, mode: -1 } : { flow, mode: 0 };
  }

  private stampAmps(k: number, first: number): void {
    const { m, x, aAlpha, aBeta, aFlow, aMode, aIn, memory: A } = this;
    const { rhs } = this.el;
    for (let i = 0; i < this.aP.length; i++) {
      const o = this.aO[i];
      if (o >= m) continue;
      const { gain, g, bandwidth, slew } = this.aOf[i];
      const [low, high, , , , on] = this.limits.subarray(i * LIMITS);
      const w = 2 * Math.PI * bandwidth;
      const y = this.wanted(i, k, first, aIn[i]);
      const bend = 1 + Math.abs(w * aIn[i]) / slew;
      const beta = y <= low || y >= high ? 0 : (k * w) / (bend * bend) / (1 + (k * w) / gain);
      aBeta[i] = beta;
      aAlpha[i] = y - beta * aIn[i];
      const { flow, mode: now } = this.flowing(i, y, this.aOut[i]);
      // From giving all it can to taking all it can, it goes by way of neither.
      const mode = now * aMode[i] === -1 ? 0 : now;
      aFlow[i] = flow;
      aMode[i] = mode;
      if (mode) {
        A[rhs + o] += flow;
        continue;
      }
      const G = g * on;
      const [oo, op, om] = this.aSpots[i];
      A[oo] += G;
      A[rhs + o] += G * aAlpha[i];
      if (op >= 0) A[op] -= G * beta;
      else A[rhs + o] += G * beta * x[this.aP[i]];
      if (om >= 0) A[om] += G * beta;
      else A[rhs + o] -= G * beta * x[this.aM[i]];
    }
  }

  private lookAtAmps(k: number, first: number): boolean {
    const { x, aIn, aOut, aAlpha, aBeta, aMode } = this;
    let still = true;
    for (let i = 0; i < this.aP.length; i++) {
      const across = x[this.aP[i]] - x[this.aM[i]];
      const out = x[this.aO[i]];
      const y = this.wanted(i, k, first, across);
      const { mode } = this.flowing(i, y, out);
      if (this.aO[i] < this.m && (mode !== aMode[i] || Math.abs(y - aAlpha[i] - aBeta[i] * across) > STILL))
        still = false;
      aIn[i] = across;
      aOut[i] = out;
    }
    return still;
  }
}

function makeStretch(m: number, M: number, junctions: number, metered: number): Stretch {
  const rows = (width: number): Float64Array => new Float64Array((STRETCH + 1) * width);
  return {
    ...{ steps: 0, t: rows(1), x: rows(m), mid: rows(m), y: rows(M), f: rows(M) },
    ...{ i: rows(junctions), iMid: rows(junctions), q: rows(junctions), c: rows(metered) },
  };
}

const finite = (v: number): number => (Math.abs(v) < 1e9 ? v : 0);
const clamp = (v: number, low: number, high: number): number => (v < low ? low : v > high ? high : v);

/** How much of a step's start, middle and end there is `u` of the way through it. */
function parabola(u: number): readonly [number, number, number] {
  return [((u - GAMMA) * (u - 1)) / GAMMA, (u * (u - 1)) / (GAMMA * (GAMMA - 1)), (u * (u - GAMMA)) / (1 - GAMMA)];
}

/**
 * A junction can't be believed to have jumped far up its curve, where a little more voltage is a great deal more
 * current: past its knee it goes only as far as the current it was going for would take it.
 */
function limited(next: number, was: number, { slope, critical, top }: CurveOf): number {
  const from = Math.max(was, critical);
  if (next - from <= 2 * slope) return next;
  const so = from + slope * Math.log(1 + (next - from) / slope);
  return so > top ? next : so;
}

function atRest(next: number, was: number, { silent, faint }: CurveOf): boolean {
  const moved = Math.abs(next - was);
  const top = Math.max(next, was);
  return moved <= STILL || top < silent || (moved <= STILL_FAINT && top < faint);
}

/** A junction's curve with what follows from it: its knee, and below what voltage it carries next to nothing. */
function curveOf({ amps, volts, slope, ohms }: Junction): CurveOf {
  const at = (i: number): number => volts + slope * Math.log(i / amps);
  return { slope, volts, ohms, critical: at(slope / Math.SQRT2), silent: at(SILENT), faint: at(FAINT), top: Infinity };
}

/** The inverse of a small matrix, `n` by `n`. */
function invert(from: Float64Array, n: number): Float64Array {
  const a = from.slice();
  const out = new Float64Array(n * n);
  for (let i = 0; i < n; i++) out[i * n + i] = 1;
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(a[r * n + c]) > Math.abs(a[p * n + c])) p = r;
    for (let k = 0; k < n; k++) {
      [a[c * n + k], a[p * n + k]] = [a[p * n + k], a[c * n + k]];
      [out[c * n + k], out[p * n + k]] = [out[p * n + k], out[c * n + k]];
    }
    const pivot = a[c * n + c];
    for (let k = 0; k < n; k++) {
      a[c * n + k] /= pivot;
      out[c * n + k] /= pivot;
    }
    for (let r = 0; r < n; r++) {
      const f = a[r * n + c];
      if (r === c || !f) continue;
      for (let k = 0; k < n; k++) {
        a[r * n + k] -= f * a[c * n + k];
        out[r * n + k] -= f * out[c * n + k];
      }
    }
  }
  return out;
}
