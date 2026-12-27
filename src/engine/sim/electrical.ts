// The electrical side of the simulation: the voltage of every net, now and as time goes on.
//
// Nets are grouped into clusters joined through resistors, switches, diodes and capacitors. Supply
// rails have a fixed voltage, so they split clusters apart instead of joining them. A cluster is
// solved again (nodal analysis) only when something feeding it changes: a chip output switching,
// a diode turning on. Chip outputs and TTL inputs feed in as Thevenin sources ("slots").
//
// A transistor is two junction diodes (so its cutoff, active and saturated regions are diode events
// like any other) plus a transport current from collector to emitter of βF times the base–emitter
// diode's current minus βR times the base–collector one's. An op-amp is a voltage set by the one between its
// inputs, within limits: which limit it's at, if any, is an event like a diode turning on.
//
// Clusters with capacitors run in time. Between changes everything in a cluster is linear, so its
// capacitor voltages follow sums of decaying exponentials exactly. With something in it that amplifies, its
// matrix is lopsided and they can ring or grow as well (eigen.ts). Whenever such a cluster changes,
// its time constants are worked out once (an eigen-decomposition the size of its capacitor count)
// and the next moment a watched voltage is crossed — a chip input's threshold, a diode's forward
// voltage — is predicted directly. Nothing is stepped in between, so a 555 ticking at a few hundred
// hertz costs a few hundred small calculations a second.
//
// A diode here is off or on, a transistor with it, and an amplifier is there at once. That's what they are to anything
// that switches, but not to a signal: a cluster where what they really do shows is gone through in small steps instead,
// with their real curves (stepped/stepped.ts). One a chip switches faster than that can keep up with comes back here.
// One with a coil in it always goes that way, and never comes back: nothing here knows of coils.

import type { Curve } from '../recording';
import { eigen } from './eigen';
import { Stepped, THERMAL, type Junction } from './stepped/stepped';
import { waveAt, type Wave } from './wave';

/** Conductance of a diode that's off. */
const G_OFF = 1e-9;
/** Ties every net very weakly to 0 V so no matrix is ever singular. */
const G_LEAK = 1e-12;
/** What pulls a net less than this doesn't hold it, and what joins two less than this doesn't, for what's floating. */
const G_ANCHOR = 1e-7;
const G_JOINED = 5e-9;
/** Series resistance of every capacitor, ohms. Also keeps loops of capacitors solvable. */
const ESR = 0.01;
const MAX_DIODE_PASSES = 40;
/** Diodes that can't settle by flipping one at a time are tried in every combination, up to this many. */
const MAX_UNDECIDED = 12;
/** Nor through more ways of setting them than this: a diode has two, an amplifier five. */
const MAX_COMBOS = 1 << MAX_UNDECIDED;
/** Voltages this close to where they're heading count as settled. */
const SETTLED_VOLTS = 1e-4;
/** Time constants longer than this are leakage, not something anyone would sit and watch. */
const SLOWEST_VISIBLE = 1e4;

const BRANCH = 0;
const DIODE = 1;
const CAP = 2;
const COIL = 3;

interface Cluster {
  readonly nets: Int32Array;
  readonly branches: Int32Array;
  readonly diodes: Int32Array;
  readonly transistors: Int32Array;
  readonly amps: Int32Array;
  /** Capacitor groups: capacitors across the same two nets act as one. */
  readonly caps: Int32Array;
  readonly coils: Int32Array;
  readonly slots: Int32Array;
  readonly drives: Int32Array;
  /** Elements touching each local net: entries adjStart[i] .. adjStart[i + 1]. */
  readonly adjStart: Int32Array;
  readonly adjKind: Uint8Array;
  readonly adjIndex: Int32Array;
  readonly floating: Uint8Array;
  readonly A: Float64Array;
  /** Right-hand sides, row-major: the circuit's own, then a unit current through each capacitor. */
  readonly B: Float64Array;
  readonly cols: number;
  dirty: boolean;
  /** Only clusters with capacitors use what follows. */
  readonly t: TimeState | null;
  /** What goes through it in steps, once it has been set going, for one that needs that. */
  readonly bends: boolean;
  s: Bent | null;
  /** How much it's disturbed, for one that nothing but chips drives. */
  readonly pace: Pace;
}

/** How much a cluster gone through in steps is disturbed, and what each time costs. */
interface Pace {
  /** Since when, how often since then, and the looks at its junctions there had been by then. */
  from: number;
  times: number;
  looks: number;
  /** Looks each time takes, as last seen, and whether that's more than there's time for: then it's left to switch. */
  each: number;
  aside: boolean;
}

/** A cluster gone through in steps, and what of the network each thing in it is. */
interface Bent {
  readonly run: Stepped;
  /** The rails it's wired to, in the order it has them; before them comes 0 V. */
  readonly rails: number[];
  /** Where each of the cluster's diodes is among its junctions, and how much of its charge has been counted. */
  readonly junction: Int32Array;
  readonly counted: Float64Array;
  /** The same for the conductances in it whose charge is added up. */
  readonly tallies: readonly { readonly tally: Tally; readonly index: number; counted: number }[];
  readonly since: number;
  /** Up to when `passing` has been told what it did. */
  told: number;
}

/** A conductance whose charge is added up. */
interface Tally {
  readonly k: number;
  /** The cluster it's in, or -1. */
  cluster: number;
  /** Coulombs from its a to its b, up to when. */
  charge: number;
  at: number;
  /** The least and the most amps seen in it since that was last asked. */
  low: number;
  high: number;
}

/**
 * How a cluster with capacitors moves after t0, until something changes:
 * node voltages x(t) = x0 − G·(h ∘ e^{−λ(t − t0)}), capacitor voltages vc(t) = voc + U·(h ∘ e^{−λ(t − t0)}).
 */
interface TimeState {
  readonly x0: Float64Array;
  readonly G: Float64Array;
  readonly h: Float64Array;
  /** The cluster's own modes, one for each capacitor, and after them two for each drive. */
  /** How fast each mode dies away, and how fast it rings: a ringing pair has +ω on the first and −ω on the second. */
  readonly lambda: Float64Array;
  readonly omega: Float64Array;
  readonly U: Float64Array;
  readonly voc: Float64Array;
  readonly gap: Float64Array;
  // scratch
  readonly x: Float64Array;
  readonly vc: Float64Array;
  readonly R: Float64Array;
  readonly Rinv: Float64Array;
  readonly Rtmp: Float64Array;
  readonly W: Float64Array;
  readonly S: Float64Array;
  readonly Q: Float64Array;
  readonly e: Float64Array;
  readonly beta: Float64Array;
  t0: number;
  configured: boolean;
  /** Its nets' curves since t0, those that have been asked for. */
  curves: Map<number, NetCurve | null>;
  evaluatedAt: number;
  /** When the next watched voltage is crossed (Infinity if never). */
  next: number;
  /** The diode that event is for, or -1 when it's a net reaching a threshold. */
  nextDiode: number;
  /** Or the amplifier, and what its output comes to do then. */
  nextAmp: number;
  nextRegion: Region;
  /** After this, nothing in the cluster visibly moves any more. */
  settleAt: number;
  predict: boolean;
}

/** How a net moves till something disturbs it (see recording.ts). */
export interface NetCurve extends Curve {
  /** Where it settles, or what it swings about, volts, and how far it swings to either side for good. */
  readonly middle: number;
  readonly reach: number;
}

/** How long a cluster's disturbances are counted for before anything is made of them, seconds. */
const COUNTED = 0.02;
/** How long one that was left to switch is watched before it's gone through in steps again. */
const WATCHED = 0.25;
/** What a look at a cluster's junctions takes, seconds: for any, and more for each net; and the most a second may have. */
const [LOOK, LOOK_NET, LOOKING] = [0.6e-6, 0.075e-6, 0.12];

/** What's left of a mode once it can't be seen any more, volts. */
const SEEN = 1e-3;

/** What a small transistor's saturation current usually is, amps, for one that doesn't say. */
const USUAL_IS = 6.734e-15;
/** By how much of itself that can differ between two of the same kind. */
const ALIKE = 0.01;
/** How fast an amplifier is that doesn't say: where its gain comes down to 1, hertz, and volts a second. */
const USUAL_SPEED = { bandwidth: 1e6, slew: 5e5 };
/** A diode known only by its forward voltage has that across it, and its resistance's share more, at this many amps. */
const USUAL_AMPS = 0.01;

/** What a transistor is made of; see Network.addTransistor. */
export interface TransistorSpec {
  /** Saturation current, amps, for its real curve. */
  is?: number;
  pnp: boolean;
  betaF: number;
  betaR: number;
  emitter: { vf: number; ohms: number };
  collector: { vf: number; ohms: number };
}

/** An amplifier's output just now: following its inputs, stopped at its highest or lowest, or giving all the current it can. */
const enum Region {
  Linear,
  High,
  Low,
  Source,
  Sink,
}
const REGIONS = 5;

/** What an amplifier's output can do: volts against the 0 V everything's measured from, and amps. */
export interface AmpLimits {
  high: number;
  low: number;
  /** Where it sits when both inputs are the same. */
  mid: number;
  source: number;
  sink: number;
}

export type ThresholdSource = (net: number, out: number[]) => void;

export class Network {
  /** Present voltage of every net; NaN where nothing gives it one (floating). */
  readonly volts: Float64Array;
  /** Where each net ends up if nothing else changes: equal to `volts` except while capacitors charge. */
  readonly steady: Float64Array;
  /** Charge that has flowed through each diode so far (∫ i dt), so lights can be averaged over a frame. */
  dQ = new Float64Array(0);

  private readonly fixed: Float64Array;
  /** For each rail, the clusters with something wired to it, which a change of its voltage moves. */
  private railClusters = new Map<number, number[]>();
  /** Diodes straight across two rails, whose current is worked out from the rails alone. */
  private railDiodes: number[] = [];
  private readonly bA: number[] = [];
  private readonly bB: number[] = [];
  private readonly bG: number[] = [];
  private readonly bV: number[] = [];
  /** Those that are only a load, and those whose charge is added up. */
  private readonly loads = new Set<number>();
  private readonly tallies = new Map<number, Tally>();
  private readonly dA: number[] = [];
  private readonly dB: number[] = [];
  private readonly dVf: number[] = [];
  private readonly dG: number[] = [];
  /** Junctions of transistors: off, they still pass a trickle that is zero exactly at `vf`, so on and off agree there. */
  private readonly dKnee: boolean[] = [];
  /** Each one's real curve, where a wave goes through it. */
  private readonly dCurve: Junction[] = [];
  /** Whether that was said, rather than made up from its forward voltage. */
  private readonly dKnown: boolean[] = [];
  /** Those that are valves (see `addValve`). */
  private readonly dValve: boolean[] = [];
  private dOn = new Uint8Array(0);
  private dI = new Float64Array(0);
  private dT = new Float64Array(0);
  private dCluster = new Int32Array(0);
  /** Transistors: the nodes the transport current runs between, its two junction diodes, and the gains. */
  private readonly tP: number[] = [];
  private readonly tQ: number[] = [];
  private readonly tF: number[] = [];
  private readonly tR: number[] = [];
  private readonly tBF: number[] = [];
  private readonly tBR: number[] = [];
  private readonly tIs: number[] = [];
  private readonly tPnp: boolean[] = [];
  /** Amplifiers: inputs, output, gain, the output's conductance, its limits (null with no power) and what it's doing. */
  private readonly aP: number[] = [];
  private readonly aM: number[] = [];
  private readonly aO: number[] = [];
  private readonly aGain: number[] = [];
  private readonly aG: number[] = [];
  private readonly aLim: (AmpLimits | null)[] = [];
  private readonly aSpeed: { bandwidth: number; slew: number }[] = [];
  private aRegion: Region[] = [];
  private aCluster = new Int32Array(0);
  private readonly kA: number[] = [];
  private readonly kB: number[] = [];
  private readonly kC: number[] = [];
  private readonly kV: number[] = [];
  private kGroup = new Int32Array(0);
  private kSign = new Float64Array(0);
  private readonly gA: number[] = [];
  private readonly gB: number[] = [];
  private readonly gC: number[] = [];
  private gV = new Float64Array(0);
  private gCluster = new Int32Array(0);
  private gLocal = new Int32Array(0);
  /** Coils: between which nets, henries, and the current each starts with, from the first to the second. */
  private readonly lA: number[] = [];
  private readonly lB: number[] = [];
  private readonly lH: number[] = [];
  private readonly lI: number[] = [];
  /** The most volts there have been across each, and the most amps through it, since that was last asked. */
  private readonly lVolts: number[] = [];
  private readonly lAmps: number[] = [];
  private lCluster = new Int32Array(0);
  private lLocal = new Int32Array(0);
  private readonly sNet: number[] = [];
  private readonly sG: number[] = [];
  private readonly sV: number[] = [];
  /** Those that keep a net from floating however little they pull. */
  private readonly sTies: boolean[] = [];
  private sCluster = new Int32Array(0);

  /** Voltages that move by themselves, each reaching its net through a conductance. */
  private readonly vNet: number[] = [];
  private readonly vG: number[] = [];
  private readonly vWave: Wave[] = [];
  private vCluster = new Int32Array(0);

  private clusters: Cluster[] = [];
  private clusterOf = new Int32Array(0);
  private localOf = new Int32Array(0);
  private timed: Cluster[] = [];
  private dirtyList: Cluster[] = [];
  private spareList: Cluster[] = [];
  private queue = new Int32Array(16);
  private readonly thresholds: number[] = [];
  /** Told where a net was on the way, step by step, in what's gone through in steps: between events it can turn round. */
  passing: ((net: number, volts: number, t: number) => void) | null = null;
  /** Whether the last solve was a balance that holds: no part of it would run away from a nudge. */
  private stable = true;

  constructor(
    readonly netCount: number,
    fixed: ReadonlyMap<number, number>,
  ) {
    this.volts = new Float64Array(netCount).fill(NaN);
    this.steady = new Float64Array(netCount).fill(NaN);
    this.fixed = new Float64Array(netCount).fill(NaN);
    for (const [n, v] of fixed) this.fixed[n] = this.volts[n] = this.steady[n] = v;
  }

  // ---- building ----

  /** A conductance `g` from a to b with `v` volts in series: i(a → b) = g·(Va − Vb − v). */
  addBranch(a: number, b: number, g: number, v = 0): number {
    this.bA.push(a);
    this.bB.push(b);
    this.bG.push(g);
    return this.bV.push(v) - 1;
  }

  /** A conductance that's a load on what's there, such as a meter's, but nothing for a floating net to be held by. */
  addLoad(a: number, b: number, g: number): void {
    this.loads.add(this.addBranch(a, b, g));
  }

  /** Changes a conductance; what it's in is solved again on the next solveDirty. */
  setBranch(k: number, g: number, v = 0): void {
    if (this.bG[k] === g && (this.bV[k] === v || g === 0)) return;
    this.bG[k] = g;
    this.bV[k] = v;
    for (const n of [this.bA[k], this.bB[k]]) {
      const c = this.clusterOf[n];
      if (c >= 0) this.markDirty(this.clusters[c]);
    }
  }

  /**
   * Has the charge that goes through a conductance added up; before `compile`. What it carries at the moments anybody
   * looks doesn't say: between two of them a coil's current goes up and down again.
   */
  tally(k: number): void {
    this.tallies.set(k, { k, cluster: -1, charge: 0, at: 0, low: Infinity, high: -Infinity });
  }

  /** The charge that has gone through such a one, coulombs from its a to its b, up to the last `advanceTo`. */
  chargeThrough(k: number): number {
    return this.tallies.get(k)?.charge ?? 0;
  }

  /** The least and the most amps there have been in it since it was last told to start over, as `over` does. */
  swing(k: number, over = false): { low: number; high: number } {
    const tally = this.tallies.get(k);
    if (!tally) return { low: Infinity, high: -Infinity };
    const { low, high } = tally;
    if (over) [tally.low, tally.high] = [Infinity, -Infinity];
    return { low, high };
  }

  /** Current through a conductance right now, amps, from its a to its b. */
  branchCurrent(k: number): number {
    return this.bG[k] ? this.bG[k] * (this.at(this.bA[k]) - this.at(this.bB[k]) - this.bV[k]) : 0;
  }

  /**
   * A diode from anode a to cathode b: off below `vf`, then `vf` plus a series conductance `g`. `curve` is what it
   * really does, for where that shows.
   */
  addDiode(a: number, b: number, vf: number, g: number, curve?: Junction): number {
    this.dA.push(a);
    this.dB.push(b);
    this.dVf.push(vf);
    this.dG.push(g);
    this.dKnee.push(false);
    this.dKnown.push(!!curve);
    this.dValve.push(false);
    this.dCurve.push(curve ?? { amps: USUAL_AMPS, volts: vf, slope: 2 * THERMAL, ohms: g ? 1 / g : 0 });
    return this.dA.length - 1;
  }

  /**
   * A transistor in a chip that only passes current one way, from `a` to `b`, and is as straight as a resistor when
   * it does. Counted among the diodes; `setValve` switches it on.
   */
  addValve(a: number, b: number): number {
    const k = this.addDiode(a, b, Infinity, 0);
    this.dValve[k] = true;
    return k;
  }

  /** How many conductances there are so far, and diodes: the next of each gets that number. */
  get counts(): { branches: number; diodes: number } {
    return { branches: this.bA.length, diodes: this.dA.length };
  }

  /** The nets conductance `k` runs between, as it was added. */
  branchEnds(k: number): readonly [number, number] {
    return [this.bA[k], this.bB[k]];
  }

  /** A diode's anode and cathode. */
  diodeEnds(k: number): readonly [number, number] {
    return [this.dA[k], this.dB[k]];
  }

  /** Changes a valve: `g` times what there is over `vf` across it goes through it, or with `g` 0, nothing. */
  setValve(k: number, g: number, vf: number): void {
    const from = g ? vf : Infinity;
    if (this.dG[k] === g && this.dVf[k] === from) return;
    this.dG[k] = g;
    this.dVf[k] = from;
    // Off, it can't be left as carrying: that would upset every diode round it, and what they remember.
    if (!g) this.dOn[k] = 0;
    const c = this.dCluster[k];
    if (c >= 0) this.markDirty(this.clusters[c]);
    else if (this.railDiodes.includes(k)) this.railDiode(k);
  }

  /**
   * A bipolar transistor. Each junction is a diode that conducts above `vf` with series resistance
   * `ohms`; the collector carries βF times the base–emitter diode's current less βR times the
   * base–collector one's, which is what makes it saturate when the collector junction turns on.
   */
  addTransistor(c: number, b: number, e: number, spec: TransistorSpec): number {
    const [f, r] = spec.pnp
      ? [
          this.addDiode(e, b, spec.emitter.vf, 1 / spec.emitter.ohms),
          this.addDiode(c, b, spec.collector.vf, 1 / spec.collector.ohms),
        ]
      : [
          this.addDiode(b, e, spec.emitter.vf, 1 / spec.emitter.ohms),
          this.addDiode(b, c, spec.collector.vf, 1 / spec.collector.ohms),
        ];
    // The transport current runs collector to emitter in an NPN, emitter to collector in a PNP.
    this.dKnee[f] = this.dKnee[r] = true;
    this.tP.push(spec.pnp ? e : c);
    this.tQ.push(spec.pnp ? c : e);
    this.tF.push(f);
    this.tR.push(r);
    this.tBF.push(spec.betaF);
    this.tBR.push(spec.betaR);
    this.tIs.push(spec.is ?? USUAL_IS);
    this.tPnp.push(spec.pnp);
    return this.tP.length - 1;
  }

  /**
   * An amplifier: its output heads for `gain` times what's between its inputs, through a conductance `g`, as far as
   * its limits let it. An op-amp, or with nothing to give but a pull down, a comparator. No power till `setAmp`.
   * How fast it is only counts where it's gone through in steps: otherwise it's there at once.
   */
  addAmp(plus: number, minus: number, out: number, gain: number, g: number, speed = USUAL_SPEED): number {
    this.aSpeed.push(speed);
    this.aP.push(plus);
    this.aM.push(minus);
    this.aO.push(out);
    this.aGain.push(gain);
    this.aG.push(g);
    this.aRegion.push(Region.Linear);
    return this.aLim.push(null) - 1;
  }

  /** What amplifier `k` can do has changed: its supply has moved, or gone (null). */
  setAmp(k: number, limits: AmpLimits | null): void {
    const was = this.aLim[k];
    if (was === limits) return;
    if (was && limits && (Object.keys(limits) as (keyof AmpLimits)[]).every((key) => was[key] === limits[key])) return;
    this.aLim[k] = limits;
    const c = this.aCluster[k];
    if (c !== undefined && c >= 0) this.markDirty(this.clusters[c]);
  }

  /** What amplifier `k`'s output is doing, to be given back to it with `putAmp`: which way feedback last sent it. */
  ampDoes(k: number): number {
    const cluster = this.clusters[this.aCluster[k]];
    if (cluster?.s) this.aRegion[k] = this.regionIn(cluster, cluster.s, k);
    return this.aRegion[k];
  }

  putAmp(k: number, does: number): void {
    this.aRegion[k] = does;
  }

  /** Whether amplifier `k`'s output is giving or taking all the current it can. */
  ampAtLimit(k: number): boolean {
    const does = this.ampDoes(k);
    return does === Region.Source || does === Region.Sink;
  }

  /** Whether a coil is wired to net `n`, straight or by way of nets that nothing holds. */
  leadsToCoil(n: number): boolean {
    const pairs = [
      [this.bA, this.bB],
      [this.dA, this.dB],
      [this.kA, this.kB],
      [this.lA, this.lB],
      [this.tP, this.tQ],
      [this.aO, this.aP],
      [this.aO, this.aM],
    ];
    const seen = new Set([n]);
    for (let more = true; more;) {
      more = false;
      for (const [from, to] of pairs)
        from.forEach((a, i) => {
          const b = to[i];
          if (seen.has(a) === seen.has(b)) return;
          const next = seen.has(a) ? b : a;
          if (!Number.isNaN(this.fixed[next])) return;
          seen.add(next);
          more = true;
        });
    }
    return this.lA.some((a, k) => seen.has(a) || seen.has(this.lB[k]));
  }

  /** Has a net that was held be worked out like any other; before `compile`. */
  letGo(n: number): void {
    this.fixed[n] = NaN;
  }

  /** A capacitor charged to `volts` (a minus b). */
  addCapacitor(a: number, b: number, farads: number, volts: number): number {
    this.kA.push(a);
    this.kB.push(b);
    this.kC.push(farads);
    this.kV.push(volts);
    return this.kA.length - 1;
  }

  /**
   * A coil without any resistance, `amps` going through it from `a` to `b`. One of its ends has to be a net that
   * nothing holds.
   */
  addCoil(a: number, b: number, henries: number, amps: number): number {
    this.lA.push(a);
    this.lB.push(b);
    this.lH.push(henries);
    this.lI.push(amps);
    this.lVolts.push(0);
    return this.lAmps.push(Math.abs(amps)) - 1;
  }

  /** What goes through coil `k`, amps from its first net to its second. */
  coilAmps(k: number): number {
    const c = this.clusters[this.lCluster[k]];
    return c?.s ? c.s.run.coilAmps(this.lLocal[k], c.t!.evaluatedAt) : this.lI[k];
  }

  /** The most volts there have been across coil `k`, and amps through it, since this was last asked. */
  coilPeak(k: number): { volts: number; amps: number } {
    const peak = { volts: this.lVolts[k], amps: this.lAmps[k] };
    [this.lVolts[k], this.lAmps[k]] = [0, Math.abs(this.coilAmps(k))];
    return peak;
  }

  /** Somewhere a chip can pull a net towards a voltage; switched with setSlot. */
  addSlot(net: number, ties = false): number {
    this.sNet.push(net);
    this.sTies.push(ties);
    this.sG.push(0);
    this.sV.push(0);
    return this.sNet.length - 1;
  }

  /** Something outside that drives a net with a voltage that moves by itself, through a conductance `g`. */
  addDrive(net: number, g: number, wave: Wave): number {
    this.vNet.push(net);
    this.vG.push(g);
    return this.vWave.push(wave) - 1;
  }

  setDrive(k: number, wave: Wave): void {
    this.vWave[k] = wave;
    const c = this.vCluster[k];
    if (c !== undefined && c >= 0) this.markDirty(this.clusters[c]);
  }

  /** What drive `k` puts into its net at time `t`, amps, the net's voltage having been read then. */
  driveCurrent(k: number, t: number): number {
    return this.vG[k] * (waveAt(this.vWave[k], t) - this.at(this.vNet[k]));
  }

  /** Works out the clusters and solves everything as of time `t`. */
  compile(t: number): void {
    const n = this.netCount;
    const fixed = this.fixed;
    const isFixed = (i: number): boolean => !Number.isNaN(fixed[i]);
    const nD = this.dA.length;
    this.dOn = new Uint8Array(nD);
    this.dI = new Float64Array(nD);
    this.dT = new Float64Array(nD).fill(t);
    this.dQ = new Float64Array(nD);
    this.dCluster = new Int32Array(nD).fill(-1);
    const nS = this.sNet.length;
    this.sCluster = new Int32Array(nS).fill(-1);

    // Capacitors across the same pair of nets become one group.
    const groupOf = new Map<number, number>();
    const charge: number[] = [];
    const nK = this.kA.length;
    this.kGroup = new Int32Array(nK).fill(-1);
    this.kSign = new Float64Array(nK);
    for (let k = 0; k < nK; k++) {
      let a = this.kA[k];
      let b = this.kB[k];
      if (a === b) continue;
      let sign = 1;
      if (a > b) {
        [a, b] = [b, a];
        sign = -1;
      }
      let g = groupOf.get(a * n + b);
      if (g === undefined) {
        g = this.gA.length;
        groupOf.set(a * n + b, g);
        this.gA.push(a);
        this.gB.push(b);
        this.gC.push(0);
        charge.push(0);
      }
      this.gC[g] += this.kC[k];
      charge[g] += this.kC[k] * this.kV[k] * sign;
      this.kGroup[k] = g;
      this.kSign[k] = sign;
    }
    const nG = this.gA.length;
    this.gV = Float64Array.from(charge, (q, g) => q / this.gC[g]);
    this.gCluster = new Int32Array(nG).fill(-1);
    this.gLocal = new Int32Array(nG).fill(-1);

    // Nets joined by two-terminal parts share a cluster; rails don't join anything.
    const parent = new Int32Array(n);
    for (let i = 0; i < n; i++) parent[i] = i;
    const find = (i: number): number => {
      while (parent[i] !== i) {
        parent[i] = parent[parent[i]];
        i = parent[i];
      }
      return i;
    };
    const join = (a: number, b: number): void => {
      if (a === b || isFixed(a) || isFixed(b)) return;
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent[rb] = ra;
    };
    for (let k = 0; k < this.bA.length; k++) join(this.bA[k], this.bB[k]);
    for (let k = 0; k < nD; k++) join(this.dA[k], this.dB[k]);
    for (let g = 0; g < nG; g++) join(this.gA[g], this.gB[g]);
    for (let k = 0; k < this.lA.length; k++) join(this.lA[k], this.lB[k]);
    const nA = this.aP.length;
    for (let k = 0; k < nA; k++) {
      join(this.aO[k], this.aP[k]);
      join(this.aO[k], this.aM[k]);
    }
    // A transistor ties its three nets together even when its base sits on a rail.
    for (let t = 0; t < this.tP.length; t++) join(this.tP[t], this.tQ[t]);

    this.clusterOf = new Int32Array(n).fill(-1);
    this.localOf = new Int32Array(n).fill(-1);
    const rootCluster = new Map<number, number>();
    const nets: number[][] = [];
    for (let i = 0; i < n; i++) {
      if (isFixed(i)) continue;
      const r = find(i);
      let c = rootCluster.get(r);
      if (c === undefined) {
        c = nets.length;
        rootCluster.set(r, c);
        nets.push([]);
      }
      this.clusterOf[i] = c;
      this.localOf[i] = nets[c].length;
      nets[c].push(i);
    }
    const count = nets.length;
    const branches = nets.map((): number[] => []);
    const diodes = nets.map((): number[] => []);
    const transistors = nets.map((): number[] => []);
    const amps = nets.map((): number[] => []);
    const caps = nets.map((): number[] => []);
    const coils = nets.map((): number[] => []);
    const slots = nets.map((): number[] => []);
    const drives = nets.map((): number[] => []);
    this.vCluster = Int32Array.from(this.vNet, (n) => this.clusterOf[n]);
    this.vCluster.forEach((c, k) => c >= 0 && drives[c].push(k));
    const home = (a: number, b: number): number => (this.clusterOf[a] >= 0 ? this.clusterOf[a] : this.clusterOf[b]);
    for (let k = 0; k < this.bA.length; k++) {
      const c = this.bA[k] === this.bB[k] ? -1 : home(this.bA[k], this.bB[k]);
      if (c >= 0) branches[c].push(k);
      const tally = this.tallies.get(k);
      if (tally) [tally.cluster, tally.at] = [c, t];
    }
    const railDiodes: number[] = (this.railDiodes = []);
    const railClusters = new Map<number, Set<number>>();
    const touch = (c: number, ...ends: number[]): void => {
      if (c < 0) return;
      for (const e of ends) {
        if (!isFixed(e)) continue;
        let set = railClusters.get(e);
        if (!set) railClusters.set(e, (set = new Set()));
        set.add(c);
      }
    };
    for (let k = 0; k < this.bA.length; k++) touch(home(this.bA[k], this.bB[k]), this.bA[k], this.bB[k]);
    for (let k = 0; k < nD; k++) touch(home(this.dA[k], this.dB[k]), this.dA[k], this.dB[k]);
    for (let t = 0; t < this.tP.length; t++) touch(home(this.tP[t], this.tQ[t]), this.tP[t], this.tQ[t]);
    for (let g = 0; g < nG; g++) touch(home(this.gA[g], this.gB[g]), this.gA[g], this.gB[g]);
    this.lCluster = Int32Array.from(this.lA, (a, k) => home(a, this.lB[k]));
    this.lLocal = this.lCluster.map((c, k) => {
      if (c < 0) return -1;
      touch(c, this.lA[k], this.lB[k]);
      return coils[c].push(k) - 1;
    });
    // One whose output is on a rail moves nothing.
    this.aCluster = Int32Array.from(this.aO, (o) => this.clusterOf[o]);
    this.aCluster.forEach((c, k) => {
      if (c < 0) return;
      amps[c].push(k);
      touch(c, this.aP[k], this.aM[k]);
    });
    this.railClusters = new Map([...railClusters].map(([net, set]) => [net, [...set]]));
    for (let k = 0; k < nD; k++) {
      const c = this.dA[k] === this.dB[k] ? -1 : home(this.dA[k], this.dB[k]);
      this.dCluster[k] = c;
      if (c >= 0) diodes[c].push(k);
      else if (this.dA[k] !== this.dB[k]) {
        // Straight across two rails: nothing to solve, but an LED there still lights.
        railDiodes.push(k);
        this.railDiode(k);
      }
    }
    for (let t = 0; t < this.tP.length; t++) {
      const c = home(this.tP[t], this.tQ[t]);
      if (c >= 0) transistors[c].push(t);
    }
    for (let g = 0; g < nG; g++) {
      const c = home(this.gA[g], this.gB[g]);
      if (c < 0) continue;
      this.gCluster[g] = c;
      this.gLocal[g] = caps[c].length;
      caps[c].push(g);
    }
    for (let s = 0; s < nS; s++) {
      const c = this.clusterOf[this.sNet[s]];
      this.sCluster[s] = c;
      if (c >= 0) slots[c].push(s);
    }

    this.clusters = [];
    this.timed = [];
    for (let c = 0; c < count; c++) {
      const cluster = this.makeCluster(
        c,
        nets[c],
        branches[c],
        diodes[c],
        transistors[c],
        amps[c],
        caps[c],
        coils[c],
        slots[c],
        drives[c],
      );
      this.clusters.push(cluster);
      if (cluster.t) this.timed.push(cluster);
    }
    this.dirtyList = [];
    for (const c of this.clusters) {
      if (c.t) this.configure(c, t, null);
      else this.solveStatic(c, t, null);
    }
  }

  private makeCluster(
    index: number,
    nets: number[],
    branches: number[],
    diodes: number[],
    transistors: number[],
    amps: number[],
    caps: number[],
    coils: number[],
    slots: number[],
    drives: number[],
  ): Cluster {
    const m = nets.length;
    const N = caps.length;
    const M = N + 2 * drives.length;
    // Where a curve shows: in what amplifies, in a diode that isn't there to give light, and in anything that changes
    // little by little. An LED with a resistor on a chip's output is neither, and there can be hundreds of those. And a
    // sound that's played isn't a curve anybody has worked out.
    const bends =
      coils.length > 0 ||
      transistors.length > 0 ||
      diodes.some((d) => this.dKnown[d]) ||
      (M > 0 && (diodes.some((d) => !this.dValve[d]) || amps.length > 0)) ||
      drives.some((k) => this.vWave[k].play);
    const cols = 1 + N + drives.length;
    // Which elements touch each local net.
    const start = new Int32Array(m + 1);
    const ends = (a: number, b: number, fn: (i: number) => void): void => {
      if (this.clusterOf[a] === index) fn(this.localOf[a]);
      if (b !== a && this.clusterOf[b] === index) fn(this.localOf[b]);
    };
    const each = (fn: (kind: number, k: number, a: number, b: number) => void): void => {
      for (const k of branches) fn(BRANCH, k, this.bA[k], this.bB[k]);
      for (const k of diodes) fn(DIODE, k, this.dA[k], this.dB[k]);
      for (const g of caps) fn(CAP, g, this.gA[g], this.gB[g]);
      for (const k of coils) fn(COIL, k, this.lA[k], this.lB[k]);
    };
    each((_kind, _k, a, b) => ends(a, b, (i) => start[i + 1]++));
    for (let i = 0; i < m; i++) start[i + 1] += start[i];
    const fill = start.slice(0, m);
    const adjKind = new Uint8Array(start[m]);
    const adjIndex = new Int32Array(start[m]);
    each((kind, k, a, b) =>
      ends(a, b, (i) => {
        adjKind[fill[i]] = kind;
        adjIndex[fill[i]++] = k;
      }),
    );
    return {
      nets: Int32Array.from(nets),
      branches: Int32Array.from(branches),
      diodes: Int32Array.from(diodes),
      transistors: Int32Array.from(transistors),
      amps: Int32Array.from(amps),
      caps: Int32Array.from(caps),
      coils: Int32Array.from(coils),
      slots: Int32Array.from(slots),
      drives: Int32Array.from(drives),
      adjStart: start,
      adjKind,
      adjIndex,
      bends,
      s: null,
      pace: { from: 0, times: 0, looks: 0, each: 0, aside: false },
      floating: new Uint8Array(m),
      A: new Float64Array(m * m),
      B: new Float64Array(m * cols),
      cols,
      dirty: false,
      t:
        M || bends
          ? {
              x0: new Float64Array(m),
              G: new Float64Array(m * M),
              h: new Float64Array(M),
              lambda: new Float64Array(M),
              omega: new Float64Array(M),
              U: new Float64Array(N * M),
              voc: new Float64Array(N),
              gap: new Float64Array(N),
              x: new Float64Array(m),
              vc: new Float64Array(N),
              R: new Float64Array(N * N),
              Rinv: new Float64Array(N * N),
              Rtmp: new Float64Array(N * N),
              W: new Float64Array(m * N),
              S: new Float64Array(N * N),
              Q: new Float64Array(N * N),
              e: new Float64Array(M),
              beta: new Float64Array(M),
              t0: 0,
              configured: false,
              curves: new Map(),
              evaluatedAt: -Infinity,
              next: Infinity,
              nextDiode: -1,
              nextAmp: -1,
              nextRegion: Region.Linear,
              settleAt: 0,
              predict: true,
            }
          : null,
    };
  }

  // ---- running ----

  /** Changes what a slot pulls its net towards; the cluster is solved again on the next solveDirty. */
  setSlot(slot: number, g: number, volts: number): void {
    if (this.sG[slot] === g && (this.sV[slot] === volts || g === 0)) return;
    this.sG[slot] = g;
    this.sV[slot] = volts;
    const c = this.sCluster[slot];
    if (c !== undefined && c >= 0) this.markDirty(this.clusters[c]);
  }

  /**
   * Moves a rail to another voltage (a bench supply holding its current at the limit). Bring the network
   * up to now with advanceTo first; the clusters wired to it are solved again on the next solveDirty.
   */
  setFixed(n: number, volts: number): void {
    if (Number.isNaN(this.fixed[n]) || this.fixed[n] === volts) return;
    this.fixed[n] = this.volts[n] = this.steady[n] = volts;
    for (const k of this.railDiodes) if (this.dA[k] === n || this.dB[k] === n) this.railDiode(k);
    for (const c of this.railClusters.get(n) ?? []) this.markDirty(this.clusters[c]);
  }

  /** A diode straight across two rails: on or off, and its current, from the rails alone. */
  private railDiode(k: number): void {
    const across = this.fixed[this.dA[k]] - this.fixed[this.dB[k]] - this.dVf[k];
    this.dOn[k] = across > 0 ? 1 : 0;
    this.dI[k] = this.dOn[k] ? this.dG[k] * across : 0;
  }

  /** Solves every cluster something changed in, as of time `t`, and reports nets whose voltage moved. */
  solveDirty(t: number, changed: (net: number) => void): void {
    while (this.dirtyList.length) {
      const list = this.dirtyList;
      this.dirtyList = this.spareList;
      this.spareList = list;
      for (const c of list) {
        c.dirty = false;
        if (c.t) this.configure(c, t, changed);
        else this.solveStatic(c, t, changed);
      }
      list.length = 0;
    }
  }

  /** Brings every capacitor cluster (and every light's running charge) up to time `t`. */
  advanceTo(t: number): void {
    for (const tally of this.tallies.values()) this.addUp(tally, t);
    for (const c of this.timed) this.evaluate(c, t);
    for (const tally of this.tallies.values()) this.noteAmps(tally);
    for (let d = 0; d < this.dA.length; d++) {
      const c = this.dCluster[d];
      if (c >= 0 && this.clusters[c].t) continue;
      this.dQ[d] += this.dI[d] * (t - this.dT[d]);
      this.dT[d] = t;
    }
  }

  /** Adds up what has gone through a conductance till time `t`, nothing having changed since it was last done. */
  private addUp(tally: Tally, t: number): void {
    const { k, cluster, at } = tally;
    if (t <= at) return;
    this.noteAmps(tally);
    // One that's gone through in steps is added up as those are taken (`countBent`).
    if (this.clusters[cluster]?.s) return;
    const [a, b] = [this.bA[k], this.bB[k]];
    const across = a === b ? 0 : this.areaUnder(a, at, t) - this.areaUnder(b, at, t);
    tally.charge += this.bG[k] * (across - this.bV[k] * (t - at));
    tally.at = t;
  }

  /** The area under net `n`'s curve between two times, volt-seconds, exactly; not for one gone through in steps. */
  private areaUnder(n: number, from: number, to: number): number {
    const c = this.clusterOf[n];
    const cluster = c >= 0 ? this.clusters[c] : undefined;
    const s = cluster?.t;
    if (!cluster || !s?.configured || cluster.s) return this.at(n) * (to - from);
    const i = this.localOf[n];
    return cluster.floating[i] ? 0 : this.areaOf(s, i, to) - this.areaOf(s, i, from);
  }

  /** Notes what a conductance carries, `inside` saying what the nets of its cluster are at if that isn't what they are now. */
  private noteAmps(tally: Tally, inside = (n: number): number => this.at(n)): void {
    const { k } = tally;
    const at = (n: number): number => (this.clusterOf[n] < 0 ? this.fixed[n] : inside(n));
    const amps = this.bG[k] * (at(this.bA[k]) - at(this.bB[k]) - this.bV[k]);
    if (amps < tally.low) tally.low = amps;
    if (amps > tally.high) tally.high = amps;
  }

  /** The earliest predicted event. */
  nextEvent(): number {
    let next = Infinity;
    for (const c of this.timed) if (c.t!.next < next) next = c.t!.next;
    return next;
  }

  /** Until when something in a capacitor cluster is still visibly moving. */
  settleTime(): number {
    let at = -Infinity;
    for (const c of this.timed) if (c.t!.settleAt > at) at = c.t!.settleAt;
    return at;
  }

  /** Handles every event due by `t`: flips the diodes involved and reports every net of those clusters. */
  fire(t: number, touched: (net: number) => void): void {
    for (const c of this.timed) {
      const s = c.t!;
      if (s.next > t) continue;
      if (s.nextDiode >= 0) {
        this.dOn[s.nextDiode] ^= 1;
        this.markDirty(c);
      }
      if (s.nextAmp >= 0) {
        this.aRegion[s.nextAmp] = s.nextRegion;
        this.markDirty(c);
      }
      for (const n of c.nets) touched(n);
      s.next = Infinity;
      s.nextDiode = s.nextAmp = -1;
      s.predict = true;
    }
  }

  /** The thresholds watched on this net changed: predict its cluster's next event again. */
  watchChanged(net: number): void {
    const c = this.clusterOf[net];
    if (c >= 0 && this.clusters[c].t) this.clusters[c].t!.predict = true;
  }

  /** Predicts the next event of every capacitor cluster that needs it. */
  predict(t: number, thresholdsOf: ThresholdSource): void {
    for (const c of this.timed) if (c.t!.predict) this.predictCluster(c, t, thresholdsOf);
  }

  /**
   * Net `n`'s voltage at time `t` (no earlier than its cluster last changed), bringing only that
   * cluster up to then: for reading a charging capacitor's curve between events. One that's gone through in steps
   * isn't even brought up to then, as all of it is far more to work out than the one net.
   */
  voltsAt(n: number, t: number): number {
    const c = this.clusterOf[n];
    const cluster = c >= 0 ? this.clusters[c] : undefined;
    const run = cluster?.t?.configured ? cluster.s?.run : undefined;
    if (cluster && run && t <= run.front) {
      const i = cluster.nets.indexOf(n);
      return cluster.floating[i] ? this.volts[n] : run.voltsAt(i, t);
    }
    if (cluster?.t) this.evaluate(cluster, t);
    return this.volts[n];
  }

  /**
   * Adds net `n`'s volt-seconds from `from` to `to`, with nothing disturbing it on the way, to `out`: a number for each
   * `width` of time, the first the one that `from` is in. Times `sign`, to take one net's from another's.
   */
  sum(n: number, from: number, to: number, width: number, out: Float64Array, sign = 1): void {
    const c = this.clusterOf[n];
    const cluster = c >= 0 ? this.clusters[c] : undefined;
    const first = Math.floor(from / width);
    const s = cluster?.t;
    if (cluster && s?.configured) {
      const i = cluster.nets.indexOf(n);
      if (cluster.floating[i]) return;
      if (cluster.s) return cluster.s.run.sum(i, from, to, width, out, sign);
      if (this.rateAt(n, from)) {
        let was = this.areaOf(s, i, from);
        let at = from;
        for (let k = 0; at < to; k++) {
          const next = Math.min(to, (first + k + 1) * width);
          const area = this.areaOf(s, i, next);
          out[k] += sign * (area - was);
          [at, was] = [next, area];
        }
        return;
      }
    }
    const v = sign * this.voltsAt(n, from);
    if (!v) return;
    let at = from;
    for (let k = 0; at < to; k++) {
      const next = Math.min(to, (first + k + 1) * width);
      out[k] += v * (next - at);
      at = next;
    }
  }

  /** The area under net `i`'s curve from when its cluster last changed to time `t`, volt-seconds. */
  private areaOf(s: TimeState, i: number, t: number): number {
    const { G, h, lambda, omega } = s;
    const M = lambda.length;
    const d = t - s.t0;
    let area = s.x0[i] * d;
    for (let l = 0; l < M; l++) {
      const [a, w] = [lambda[l], omega[l]];
      const left = Math.exp(-a * d);
      if (!w) {
        area -= G[i * M + l] * h[l] * (a ? -Math.expm1(-a * d) / a : d);
        continue;
      }
      const size = a * a + w * w;
      const [cos, sin] = [Math.cos(w * d) * left, Math.sin(w * d) * left];
      const [c, z] = [(a * (1 - cos) + w * sin) / size, (w * (1 - cos) - a * sin) / size];
      const g = i * M + l;
      area -= G[g] * (h[l] * c + h[l + 1] * z) + G[g + 1] * (h[l + 1] * c - h[l] * z);
      l++;
    }
    return area;
  }

  /**
   * How quickly net `n`'s voltage is still moving at time `t`: the fastest rate (1 / time constant)
   * among the parts of its curve that still add a visible amount. 0 if it's holding steady.
   */
  rateAt(n: number, t: number): number {
    const c = this.clusterOf[n];
    const cluster = c >= 0 ? this.clusters[c] : undefined;
    const s = cluster?.t;
    if (!cluster || !s?.configured) return 0;
    // Enough readings that each step has one: a dozen go to each of these.
    if (cluster.s) return cluster.s.run.resting ? 0 : 1 / (12 * cluster.s.run.pace);
    const i = cluster.nets.indexOf(n);
    if (i < 0 || cluster.floating[i]) return 0;
    let rate = 0;
    for (const { size, lambda, omega } of this.modesOf(s, i))
      if (size * Math.exp(-lambda * (t - s.t0)) > SEEN) rate = Math.max(rate, Math.abs(lambda), omega);
    return rate;
  }

  /** The modes that move net `i` of a cluster, and how much of each it had at t0, volts; a ringing pair is one. */
  private *modesOf(s: TimeState, i: number): Generator<{ size: number; lambda: number; omega: number }> {
    const { G, h, lambda, omega } = s;
    const M = lambda.length;
    for (let l = 0; l < M; l++) {
      const pair = omega[l] > 0;
      const size = pair
        ? Math.hypot(G[i * M + l], G[i * M + l + 1]) * Math.hypot(h[l], h[l + 1])
        : Math.abs(G[i * M + l] * h[l]);
      yield { size, lambda: lambda[l], omega: omega[l] };
      if (pair) l++;
    }
  }

  /**
   * How net `n` moves till something disturbs it, to be read later, however far on the circuit is by then. The same
   * one each time till then; null for a net that doesn't move by itself.
   */
  curveOf(n: number): NetCurve | null {
    const c = this.clusterOf[n];
    const cluster = c >= 0 ? this.clusters[c] : undefined;
    const s = cluster?.t;
    if (!cluster || !s?.configured || cluster.s) return null;
    let curve = s.curves.get(n);
    if (curve === undefined) s.curves.set(n, (curve = this.drawCurve(cluster, s, cluster.nets.indexOf(n))));
    return curve;
  }

  private drawCurve(cluster: Cluster, s: TimeState, i: number): NetCurve | null {
    if (i < 0 || cluster.floating[i]) return null;
    let [turns, until, reach, rate] = [0, -Infinity, 0, 0];
    for (const { size, lambda, omega } of this.modesOf(s, i)) {
      if (size <= SEEN) continue;
      if (!omega) {
        rate = Math.max(rate, Math.abs(lambda));
        continue;
      }
      turns = Math.max(turns, omega);
      if (lambda <= 0) reach += size;
      until = Math.max(until, lambda > 0 ? s.t0 + Math.log(size / SEEN) / lambda : Infinity);
    }
    const M = s.lambda.length;
    const [middle, t0] = [s.x0[i], s.t0];
    const [g, h, lambda, omega] = [s.G.slice(i * M, (i + 1) * M), s.h.slice(), s.lambda.slice(), s.omega.slice()];
    const at = (t: number): number => {
      let v = middle;
      for (let l = 0; l < M; l++) {
        const left = Math.exp(-lambda[l] * (t - t0));
        if (!omega[l]) {
          v -= g[l] * h[l] * left;
          continue;
        }
        const cos = Math.cos(omega[l] * (t - t0)) * left;
        const sin = Math.sin(omega[l] * (t - t0)) * left;
        v -= g[l] * (h[l] * cos + h[l + 1] * sin) + g[l + 1] * (h[l + 1] * cos - h[l] * sin);
        l++;
      }
      return v;
    };
    return { at, turns, until, rate, middle, reach };
  }

  /** Voltage across a capacitor (as added: a minus b), right now. */
  capacitorVolts(k: number): number {
    const g = this.kGroup[k];
    if (g < 0) return 0;
    const c = this.gCluster[g];
    const sign = this.kSign[k];
    if (c < 0) return sign * (this.fixed[this.gA[g]] - this.fixed[this.gB[g]]);
    return sign * this.chargedTo(this.clusters[c], g);
  }

  /** Voltage across the capacitors that are one as far as the cluster goes, `g`, as last read. */
  private chargedTo(c: Cluster, g: number): number {
    const s = c.t!;
    if (!s.configured) return this.gV[g];
    const j = this.gLocal[g];
    if (c.s) return c.s.run.capacitorVolts(j, s.evaluatedAt);
    const M = s.h.length;
    let v = s.voc[j];
    this.modesAt(s, s.evaluatedAt);
    for (let l = 0; l < M; l++) v += s.U[j * M + l] * s.e[l];
    return v;
  }

  /** What goes into a capacitor at its first net and out at its second, amps, as last read: what's charging it. */
  capacitorCurrent(k: number): number {
    const g = this.kGroup[k];
    const c = g < 0 ? -1 : this.gCluster[g];
    const s = c < 0 ? null : this.clusters[c].t!;
    if (!s?.configured) return 0;
    const j = this.gLocal[g];
    const { run } = this.clusters[c].s ?? {};
    let rate = 0;
    if (run) rate = run.capacitorRate(j, s.evaluatedAt);
    else {
      const { U, e, lambda, omega } = s;
      const M = e.length;
      this.modesAt(s, s.evaluatedAt);
      for (let l = 0; l < M; l++) {
        // Each of a ringing pair is turned into the other as it goes.
        const other = omega[l] > 0 ? e[l + 1] : omega[l] < 0 ? e[l - 1] : 0;
        rate += U[j * M + l] * (omega[l] * other - lambda[l] * e[l]);
      }
    }
    return this.kSign[k] * this.kC[k] * rate;
  }

  /**
   * Current flowing out of net `n` into everything wired to it (capacitors charging aside). `settled`:
   * what it will be once the capacitors have charged, from the voltages the nets are heading to.
   */
  outflow(n: number, settled = false): number {
    const v = settled ? this.steady : this.volts;
    let i = 0;
    for (let k = 0; k < this.bA.length; k++) {
      if (this.bA[k] !== n && this.bB[k] !== n) continue;
      const flow = this.bG[k] * (this.at(this.bA[k], v) - this.at(this.bB[k], v) - this.bV[k]);
      i += this.bA[k] === n ? flow : -flow;
    }
    for (let d = 0; d < this.dA.length; d++) {
      if (this.dA[d] === n) i += this.diodeCurrent(d, v);
      else if (this.dB[d] === n) i -= this.diodeCurrent(d, v);
    }
    for (let t = 0; t < this.tP.length; t++) {
      if (this.tP[t] === n) i += this.transportCurrent(t, v);
      else if (this.tQ[t] === n) i -= this.transportCurrent(t, v);
    }
    for (let k = 0; k < this.sNet.length; k++) if (this.sNet[k] === n) i += this.sG[k] * (this.at(n, v) - this.sV[k]);
    for (let k = 0; k < this.aO.length; k++) if (this.aO[k] === n) i -= this.ampCurrent(k, v);
    // What a coil passes doesn't hang on the voltages just now.
    for (let k = 0; k < this.lA.length; k++) {
      if (this.lA[k] === n) i += this.coilAmps(k);
      if (this.lB[k] === n) i -= this.coilAmps(k);
    }
    return i;
  }

  /** What amplifier `k`'s output gives, amps: right now, or at the voltages `v` given. Negative when it sinks. */
  ampCurrent(k: number, v = this.volts): number {
    const lim = this.aLim[k];
    if (!lim) return 0;
    const cluster = this.clusters[this.aCluster[k]];
    if (cluster?.s) return cluster.s.run.ampAmps(cluster.amps.indexOf(k), cluster.t!.evaluatedAt);
    const wants = this.aGain[k] * (this.at(this.aP[k], v) - this.at(this.aM[k], v)) + lim.mid;
    const i = this.aG[k] * (Math.max(lim.low, Math.min(lim.high, wants)) - this.at(this.aO[k], v));
    return Math.max(-lim.sink, Math.min(lim.source, i));
  }

  /** The transistor's transport current, amps from collector to emitter (emitter to collector in a PNP). */
  private transportCurrent(t: number, v = this.volts): number {
    return this.tBF[t] * this.diodeCurrent(this.tF[t], v) - this.tBR[t] * this.diodeCurrent(this.tR[t], v);
  }

  /** Base and collector current of a transistor, amps flowing into the part (out of it for a PNP). */
  transistorCurrents(t: number): { base: number; collector: number } {
    const base = this.diodeCurrent(this.tF[t]) + this.diodeCurrent(this.tR[t]);
    return { base, collector: this.transportCurrent(t) - this.diodeCurrent(this.tR[t]) };
  }

  /** Current a slot pushes into its net (negative when it sinks); `settled` as for outflow. */
  slotCurrent(slot: number, settled = false): number {
    return this.sG[slot] * (this.sV[slot] - this.at(this.sNet[slot], settled ? this.steady : this.volts));
  }

  /** Current through a diode, amps: right now, or at the voltages `v` given. */
  diodeCurrent(d: number, v = this.volts): number {
    if (this.clusters[this.dCluster[d]]?.s) return this.dI[d];
    return this.dOn[d] ? Math.max(0, this.dG[d] * (this.at(this.dA[d], v) - this.at(this.dB[d], v) - this.dVf[d])) : 0;
  }

  // ---- solving ----

  private at(n: number, volts = this.volts): number {
    const v = volts[n];
    return Number.isFinite(v) ? v : 0;
  }

  private markDirty(c: Cluster): void {
    if (c.dirty) return;
    c.dirty = true;
    this.dirtyList.push(c);
  }

  /** Nodal equations for the cluster as it is now, capacitors left out, into A and column 0 of B. */
  private stamp(c: Cluster): void {
    const m = c.nets.length;
    const { A, B, cols } = c;
    A.fill(0);
    B.fill(0);
    for (let i = 0; i < m; i++) A[i * m + i] = G_LEAK;
    for (const s of c.slots) {
      const g = this.sG[s];
      if (g === 0) continue;
      const i = this.localOf[this.sNet[s]];
      A[i * m + i] += g;
      B[i * cols] += g * this.sV[s];
    }
    for (const k of c.branches) this.stampBranch(c, this.bA[k], this.bB[k], this.bG[k], this.bV[k]);
    for (const d of c.diodes) {
      if (this.dOn[d]) this.stampBranch(c, this.dA[d], this.dB[d], this.dG[d], this.dVf[d]);
      else this.stampBranch(c, this.dA[d], this.dB[d], G_OFF, this.dKnee[d] ? this.dVf[d] : 0);
    }
    for (const t of c.transistors) {
      const f = this.tF[t];
      const r = this.tR[t];
      if (this.dOn[f])
        this.stampTransport(c, this.tP[t], this.tQ[t], this.dA[f], this.dB[f], this.tBF[t] * this.dG[f], this.dVf[f]);
      if (this.dOn[r])
        this.stampTransport(c, this.tP[t], this.tQ[t], this.dA[r], this.dB[r], -this.tBR[t] * this.dG[r], this.dVf[r]);
    }
    for (const k of c.amps) this.stampAmp(c, k);
    for (const k of c.drives) {
      const i = this.localOf[this.vNet[k]];
      A[i * m + i] += this.vG[k];
      B[i * cols] += this.vG[k] * this.vWave[k].dc;
    }
  }

  private stampAmp(c: Cluster, k: number): void {
    const lim = this.aLim[k];
    if (!lim) return;
    const m = c.nets.length;
    const { A, B, cols } = c;
    const i = this.localOf[this.aO[k]];
    const region = this.aRegion[k];
    if (region === Region.Source) B[i * cols] += lim.source;
    else if (region === Region.Sink) B[i * cols] -= lim.sink;
    else {
      const g = this.aG[k];
      A[i * m + i] += g;
      B[i * cols] += g * (region === Region.High ? lim.high : region === Region.Low ? lim.low : lim.mid);
      if (region !== Region.Linear) return;
      const gm = g * this.aGain[k];
      for (const [n, coef] of [
        [this.aP[k], gm],
        [this.aM[k], -gm],
      ] as const) {
        if (this.clusterOf[n] >= 0) A[i * m + this.localOf[n]] -= coef;
        else B[i * cols] += coef * this.fixed[n];
      }
    }
  }

  /** What amplifier `k`'s output does at the voltages `x`, and how far from it what it's down as doing is, volts. */
  private judgeAmp(k: number, x: Float64Array): { region: Region; off: number } {
    const lim = this.aLim[k];
    if (!lim) return { region: this.aRegion[k], off: 0 };
    const across = this.valueIn(x, this.aP[k]) - this.valueIn(x, this.aM[k]);
    const gain = this.aGain[k];
    const top = (lim.high - lim.mid) / gain;
    const bottom = (lim.low - lim.mid) / gain;
    const wants = across > top ? lim.high : across < bottom ? lim.low : gain * across + lim.mid;
    const pull = wants - this.valueIn(x, this.aO[k]);
    const most = lim.source / this.aG[k];
    const least = -lim.sink / this.aG[k];
    const region =
      pull > most
        ? Region.Source
        : pull < least
          ? Region.Sink
          : across > top
            ? Region.High
            : across < bottom
              ? Region.Low
              : Region.Linear;
    const was = this.aRegion[k];
    if (region === was) return { region, off: 0 };
    // Volts at the output count for less than volts at the input, which are all but nothing in the linear part.
    const past =
      was === Region.Source
        ? // A comparator told to pull down what's already at the bottom: it holds it there, not lets it be.
          Math.max((most - pull) * OUT, pull === 0 ? bottom - across : 0)
        : was === Region.Sink
          ? (pull - least) * OUT
          : Math.max(
              (pull - most) * OUT,
              (least - pull) * OUT,
              was === Region.High ? top - across : was === Region.Low ? across - bottom : 0,
              was === Region.Linear ? Math.max(across - top, bottom - across) : 0,
            );
    return { region, off: Math.max(0, past) };
  }

  /** A current k·(Va − Vb − vf) from node p to node q, which depends on voltages elsewhere. */
  private stampTransport(c: Cluster, p: number, q: number, a: number, b: number, k: number, vf: number): void {
    const m = c.nets.length;
    const { A, B, cols } = c;
    const row = (node: number, sign: number): void => {
      if (this.clusterOf[node] < 0) return;
      const i = this.localOf[node];
      for (const [n, coef] of [
        [a, sign * k],
        [b, -sign * k],
      ] as const) {
        if (this.clusterOf[n] >= 0) A[i * m + this.localOf[n]] += coef;
        else B[i * cols] -= coef * this.fixed[n];
      }
      B[i * cols] += sign * k * vf;
    };
    row(p, 1);
    row(q, -1);
  }

  private stampBranch(c: Cluster, a: number, b: number, g: number, v: number): void {
    const m = c.nets.length;
    const { A, B, cols } = c;
    const ia = this.clusterOf[a] >= 0 ? this.localOf[a] : -1;
    const ib = this.clusterOf[b] >= 0 ? this.localOf[b] : -1;
    if (ia >= 0) {
      A[ia * m + ia] += g;
      if (ib >= 0) A[ia * m + ib] -= g;
      else B[ia * cols] += g * this.fixed[b];
      B[ia * cols] += g * v;
    }
    if (ib >= 0) {
      A[ib * m + ib] += g;
      if (ia >= 0) A[ib * m + ia] -= g;
      else B[ib * cols] += g * this.fixed[a];
      B[ib * cols] -= g * v;
    }
  }

  /** A net's value in column `col` of a solution: a rail's own voltage in column 0, nothing elsewhere. */
  private column(c: Cluster, n: number, col: number): number {
    return this.clusterOf[n] >= 0 ? c.B[this.localOf[n] * c.cols + col] : col === 0 ? this.fixed[n] : 0;
  }

  private valueIn(x: Float64Array, n: number): number {
    return this.clusterOf[n] >= 0 ? x[this.localOf[n]] : this.fixed[n];
  }

  /** Flips diodes whose on/off guess disagrees with the voltages `x`. Returns true if any did. */
  private fixDiodes(c: Cluster, x: Float64Array, pass: number): boolean {
    let worst = -1;
    let worstBy = 0;
    let wrong = false;
    for (const d of c.diodes) {
      const vd = this.valueIn(x, this.dA[d]) - this.valueIn(x, this.dB[d]);
      const violation = this.dOn[d] ? this.dVf[d] - vd : vd - this.dVf[d];
      if (violation <= 1e-9) continue;
      wrong = true;
      // Flip everything at first; one at a time later, so diodes that depend on each other settle.
      if (pass < 8) this.dOn[d] ^= 1;
      else if (violation > worstBy) {
        worstBy = violation;
        worst = d;
      }
    }
    let amp = -1;
    let does = Region.Linear;
    for (const k of c.amps) {
      const { region, off } = this.judgeAmp(k, x);
      if (off <= 1e-9) continue;
      wrong = true;
      if (pass < 8) this.aRegion[k] = region;
      else if (off > worstBy) {
        worstBy = off;
        amp = k;
        does = region;
      }
    }
    if (amp >= 0) this.aRegion[amp] = does;
    else if (worst >= 0) this.dOn[worst] ^= 1;
    return wrong;
  }

  /**
   * Solves the cluster with `solve`, which stamps it as the diodes are now and returns the node voltages (and
   * sets `stable`), and flips diodes until every one agrees with its voltage. Diodes that depend on each other
   * can keep undoing each other's flips, and a circuit with transistors in it can settle on a balance that
   * would topple at the first nudge (two transistors both half on in a multivibrator). In either case the
   * diodes involved are tried in every combination, and the consistent, stable one closest to where they are wins.
   */
  private settleDiodes(c: Cluster, solve: () => Float64Array): void {
    let x = solve();
    const nD = c.diodes.length;
    const nA = c.amps.length;
    if (!nD && !nA) return;
    let before: Uint8Array | null = null;
    let moved: Uint8Array | null = null;
    let agreed = false;
    const now = (i: number): number => (i < nD ? this.dOn[c.diodes[i]] : this.aRegion[c.amps[i - nD]]);
    for (let pass = 0; pass < MAX_DIODE_PASSES; pass++) {
      // An amplifier's feedback shows itself at once, and trying it all ways is dearer the longer it's put off.
      if (pass === (nA ? 3 : 8)) {
        before = new Uint8Array(nD + nA);
        moved = new Uint8Array(nD + nA);
      }
      if (before) for (let i = 0; i < nD + nA; i++) before[i] = now(i);
      if (!this.fixDiodes(c, x, pass)) {
        agreed = true;
        break;
      }
      if (before) for (let i = 0; i < nD + nA; i++) if (before[i] !== now(i)) moved![i] = 1;
      x = solve();
      if (nA && moved && pass >= 8) break;
    }
    if (agreed && this.stable) return;

    const undecided = Array.from(c.diodes).filter((_, i) => moved?.[i]);
    for (const t of c.transistors)
      for (const d of [this.tF[t], this.tR[t]]) if (!undecided.includes(d)) undecided.push(d);
    const amps = Array.from(c.amps).filter((k, i) => this.aLim[k] && (!agreed || moved?.[nD + i] || !this.stable));
    const combos = 2 ** undecided.length * REGIONS ** amps.length;
    if (undecided.length > MAX_UNDECIDED || combos > MAX_COMBOS) return;
    const start = undecided.map((d) => this.dOn[d]);
    const doing = amps.map((k) => this.aRegion[k]);
    /** Sets them as combination `combo` has them; returns how many that changes. */
    const set = (combo: number): number => {
      let distance = 0;
      for (let i = 0; i < undecided.length; i++) {
        const on = (combo >> i) & 1;
        this.dOn[undecided[i]] = on;
        if (on !== start[i]) distance++;
      }
      let rest = combo >> undecided.length;
      for (let i = 0; i < amps.length; i++) {
        this.aRegion[amps[i]] = rest % REGIONS;
        if (rest % REGIONS !== doing[i]) distance++;
        rest = Math.floor(rest / REGIONS);
      }
      return distance;
    };
    let best = 0;
    let bestScore = Infinity;
    // The nearest first: one that's consistent and stable can't be bettered by any further off.
    for (let away = 0; away <= undecided.length + amps.length && bestScore > away / 100; away++) {
      for (let combo = 0; combo < combos; combo++) {
        if (set(combo) !== away) continue;
        const worst = this.worstViolation(c, solve());
        // Consistent and stable beats consistent but unstable, which beats anything else; then the fewest changes.
        const score = (worst > 1e-9 ? 1000 + worst : 0) + (this.stable ? 0 : 500) + away / 100;
        if (score < bestScore) {
          bestScore = score;
          best = combo;
        }
        if (score === away / 100) break;
      }
    }
    set(best);
    solve();
  }

  private worstViolation(c: Cluster, x: Float64Array): number {
    let worst = 0;
    for (const d of c.diodes) {
      const vd = this.valueIn(x, this.dA[d]) - this.valueIn(x, this.dB[d]);
      worst = Math.max(worst, this.dOn[d] ? this.dVf[d] - vd : vd - this.dVf[d]);
    }
    for (const k of c.amps) worst = Math.max(worst, this.judgeAmp(k, x).off);
    return worst;
  }

  private solveStatic(c: Cluster, t: number, changed: ((net: number) => void) | null): void {
    const m = c.nets.length;
    for (const d of c.diodes) {
      this.dQ[d] += this.dI[d] * (t - this.dT[d]);
      this.dT[d] = t;
    }
    const x = c.B;
    if (m === 1 && !c.branches.length && !c.diodes.length && !c.amps.length) {
      // Only chip pins on this net: they share it out between them.
      let g = G_LEAK;
      let s = 0;
      for (const k of c.slots) {
        g += this.sG[k];
        s += this.sG[k] * this.sV[k];
      }
      x[0] = s / g;
    } else {
      this.settleDiodes(c, () => {
        this.stamp(c);
        this.stable = solveLinear(c.A, c.B, m, 1) >= 0;
        return x;
      });
    }
    this.markFloating(c);
    this.publish(c, x, x, changed);
    for (const d of c.diodes) this.dI[d] = this.diodeCurrent(d);
  }

  /**
   * Sets up how a capacitor cluster moves from time `t` on: the capacitors keep the voltages they
   * had, everything else is linear around them.
   */
  private configure(c: Cluster, t: number, changed: ((net: number) => void) | null): void {
    if (c.bends && !this.leaveAside(c, t)) return this.configureBent(c, t, changed);
    const s = c.t!;
    const m = c.nets.length;
    const N = c.caps.length;
    const F = c.drives.length;
    const M = N + 2 * F;
    const { B, cols } = c;
    const { x, vc, voc, R, Rinv, W, x0 } = s;
    if (s.configured) {
      this.evaluate(c, t);
      this.modesAt(s, t);
      for (let j = 0; j < N; j++) {
        let v = voc[j];
        for (let l = 0; l < M; l++) v += s.U[j * M + l] * s.e[l];
        vc[j] = v;
      }
    } else for (let j = 0; j < N; j++) vc[j] = this.gV[c.caps[j]];
    // What each drive is up to now, as its two modes have it from here on.
    c.drives.forEach((k, f) => {
      const { amp, omega, lambda, from } = this.vWave[k];
      const l = N + 2 * f;
      s.lambda[l] = s.lambda[l + 1] = omega ? 0 : lambda;
      s.omega[l] = omega;
      s.omega[l + 1] = -omega;
      s.h[l] = amp * (omega ? Math.sin(omega * (t - from)) : Math.exp(-lambda * (t - from)));
      s.h[l + 1] = omega ? amp * Math.cos(omega * (t - from)) : 0;
    });

    this.settleDiodes(c, () => {
      this.stamp(c);
      c.drives.forEach((k, f) => (B[this.localOf[this.vNet[k]] * cols + 1 + N + f] += this.vG[k]));
      for (let j = 0; j < N; j++) {
        const g = c.caps[j];
        // One amp through capacitor j, from its a side to its b side.
        if (this.clusterOf[this.gA[g]] >= 0) B[this.localOf[this.gA[g]] * cols + 1 + j] -= 1;
        if (this.clusterOf[this.gB[g]] >= 0) B[this.localOf[this.gB[g]] * cols + 1 + j] += 1;
      }
      const openSign = solveLinear(c.A, B, m, cols);
      // How far each capacitor's voltage moves per amp through each capacitor, and where they'd sit with no current.
      for (let j = 0; j < N; j++) {
        const g = c.caps[j];
        voc[j] = this.column(c, this.gA[g], 0) - this.column(c, this.gB[g], 0);
        for (let l = 0; l < N; l++) {
          R[j * N + l] = this.column(c, this.gB[g], 1 + l) - this.column(c, this.gA[g], 1 + l) + (j === l ? ESR : 0);
        }
      }
      s.Rtmp.set(R);
      Rinv.fill(0);
      for (let j = 0; j < N; j++) Rinv[j * N + j] = 1;
      // Held at their voltages, as they are for anything fast, the capacitors make a loop of their own: it
      // runs away if the circuit alone and the capacitors' view of it disagree in sign.
      this.stable = openSign * solveLinear(s.Rtmp, Rinv, N, N) >= 0;
      // Node voltages: x = x0 + W·(voc − vc), with W = Z·R⁻¹.
      for (let i = 0; i < m; i++) {
        x0[i] = B[i * cols];
        let v = x0[i];
        for (let f = 0; f < F; f++) v += B[i * cols + 1 + N + f] * s.h[N + 2 * f];
        for (let l = 0; l < N; l++) {
          let w = 0;
          for (let j = 0; j < N; j++) w += B[i * cols + 1 + j] * Rinv[j * N + l];
          W[i * N + l] = w;
          let open = voc[l];
          for (let f = 0; f < F; f++) open += this.across(c, l, 1 + N + f) * s.h[N + 2 * f];
          v += w * (open - vc[l]);
        }
        x[i] = v;
      }
      return x;
    });
    if (F) this.driveModes(c);

    const { S, Q, U, h, G, lambda, omega } = s;
    // How far each capacitor is from where it would be by now if it had always been driven so.
    const { gap } = s;
    for (let j = 0; j < N; j++) {
      gap[j] = vc[j] - voc[j];
      for (let l = N; l < M; l++) gap[j] -= U[j * M + l] * h[l];
    }
    if (!N) {
      // Nothing in it remembers: it only follows.
    } else if (this.reciprocal(R, N)) {
      // Time constants: S = C^-½·R⁻¹·C^-½ = Q·Λ·Qᵀ, so the motion splits into independent exponentials.
      for (let j = 0; j < N; j++) {
        for (let l = 0; l < N; l++) {
          S[j * N + l] = (Rinv[j * N + l] + Rinv[l * N + j]) / 2 / Math.sqrt(this.gC[c.caps[j]] * this.gC[c.caps[l]]);
        }
      }
      jacobi(S, N, lambda, Q);
      for (let l = 0; l < N; l++) {
        omega[l] = 0;
        lambda[l] = Math.max(lambda[l], 1e-15);
        let v = 0;
        for (let j = 0; j < N; j++) v += Q[j * N + l] * Math.sqrt(this.gC[c.caps[j]]) * gap[j];
        h[l] = v;
      }
    } else this.freeModes(c);
    for (let j = 0; j < N; j++) {
      const root = Math.sqrt(this.gC[c.caps[j]]);
      for (let l = 0; l < N; l++) U[j * M + l] = Q[j * N + l] / root;
    }
    for (let i = 0; i < m; i++) {
      for (let l = 0; l < N; l++) {
        let v = 0;
        for (let j = 0; j < N; j++) v += W[i * N + j] * U[j * M + l];
        G[i * M + l] = v;
      }
    }
    s.t0 = t;
    s.evaluatedAt = t;
    s.curves.clear();
    s.configured = true;
    s.predict = true;

    let settle = t;
    let grows = false;
    for (let l = 0; l < M; l++) {
      if (l >= N) {
        // Driven: it goes on as long as the drive does.
        if (!h[l]) continue;
        grows = true;
        settle = Infinity;
        break;
      }
      if (Math.abs(1 / lambda[l]) > SLOWEST_VISIBLE && !omega[l]) continue;
      let amp = 0;
      const size = omega[l] ? Math.hypot(h[l], h[omega[l] > 0 ? l + 1 : l - 1]) : Math.abs(h[l]);
      for (let i = 0; i < m; i++) amp = Math.max(amp, Math.abs(G[i * M + l]) * size);
      for (let j = 0; j < N; j++) amp = Math.max(amp, Math.abs(U[j * M + l]) * size);
      if (lambda[l] <= 0) {
        grows = true;
        if (amp > 0) settle = Infinity;
      } else if (amp > SETTLED_VOLTS) settle = Math.max(settle, t + Math.log(amp / SETTLED_VOLTS) / lambda[l]);
    }
    s.settleAt = settle;

    this.markFloating(c);
    // Where it's heading means nothing if an amplifier's output runs out on the way there.
    const arrives = !grows && c.amps.every((k) => this.judgeAmp(k, x0).off <= 1e-9);
    this.publish(c, x, arrives ? x0 : x, changed);
    for (const d of c.diodes) {
      this.dI[d] = this.diodeCurrent(d);
      this.dT[d] = t;
    }
  }

  /** The volts across capacitor `j` in column `col` of a solution with all of them left out. */
  private across(c: Cluster, j: number, col: number): number {
    const g = c.caps[j];
    return this.column(c, this.gA[g], col) - this.column(c, this.gB[g], col);
  }

  /**
   * How a cluster follows its drives once anything of its own has died away: for each, how much of the drive as it is
   * and of it a quarter turn on is in every capacitor (`U`) and every net (`G`).
   */
  private driveModes(c: Cluster): void {
    const s = c.t!;
    const m = c.nets.length;
    const N = c.caps.length;
    const M = N + 2 * c.drives.length;
    const { U, G, W, R } = s;
    const { B, cols } = c;
    c.drives.forEach((_, f) => {
      const l = N + 2 * f;
      const col = 1 + N + f;
      const [w, a] = [s.omega[l], s.lambda[l]];
      // C·v′ = R⁻¹·(open − v), so with v = P·e + Q·e⊥ and e′ = −a·e + ω·e⊥: (1 − a·RC)·P − ω·RC·Q = open, and
      // ω·RC·P + (1 − a·RC)·Q = 0.
      const A = new Float64Array(4 * N * N);
      const y = new Float64Array(2 * N);
      for (let j = 0; j < N; j++) {
        y[j] = this.across(c, j, col);
        for (let k = 0; k < N; k++) {
          const rc = R[j * N + k] * this.gC[c.caps[k]];
          const own = (j === k ? 1 : 0) - a * rc;
          A[j * 2 * N + k] = A[(N + j) * 2 * N + N + k] = own;
          A[j * 2 * N + N + k] = -w * rc;
          A[(N + j) * 2 * N + k] = w * rc;
        }
      }
      if (N) solveLinear(A, y, 2 * N, 1);
      for (let j = 0; j < N; j++) {
        U[j * M + l] = y[j];
        U[j * M + l + 1] = y[N + j];
      }
      for (let i = 0; i < m; i++) {
        let p = B[i * cols + col];
        let q = 0;
        for (let j = 0; j < N; j++) {
          p += W[i * N + j] * (this.across(c, j, col) - y[j]);
          q -= W[i * N + j] * y[N + j];
        }
        // Nets go by minus what's in G, as they do for a mode of their own.
        G[i * M + l] = -p;
        G[i * M + l + 1] = -q;
      }
    });
  }

  /** Whether each capacitor moves each other as much as it's moved by it, as resistors and diodes alone have it. */
  private reciprocal(R: Float64Array, N: number): boolean {
    for (let j = 1; j < N; j++) {
      for (let l = 0; l < j; l++) {
        const [a, b] = [R[j * N + l], R[l * N + j]];
        if (Math.abs(a - b) > 1e-7 * Math.sqrt(Math.abs(R[j * N + j] * R[l * N + l]))) return false;
      }
    }
    // One alone always does, but an amplifier can have it charge itself up instead.
    return N > 1 || R[0] > 0;
  }

  /**
   * The modes of a cluster with something in it that amplifies: with T = C^½·R·C^½, each is an eigenvector of T and
   * its eigenvalue is a time constant, so the slow ones, which are what's seen, come out the most exact.
   */
  private freeModes(c: Cluster): void {
    const s = c.t!;
    const N = c.caps.length;
    const { Q, h, lambda, omega, R, gap } = s;
    const root = Array.from(c.caps, (g) => Math.sqrt(this.gC[g]));
    for (let slack = 0; ; slack = slack ? slack * 10 : 3e-4) {
      // Two stages exactly alike have a mode between them that isn't an exponential. No two capacitors are.
      for (let j = 0; j < N; j++)
        for (let l = 0; l < N; l++) s.S[j * N + l] = root[j] * R[j * N + l] * root[l] * (1 + slack * j);
      const { re, im, V } = eigen(s.S, N);
      for (let l = 0; l < N; l++) {
        const size = re[l] * re[l] + im[l] * im[l];
        lambda[l] = size ? re[l] / size : 1e15;
        omega[l] = size ? im[l] / size : 0;
      }
      Q.set(V);
      const own = h.subarray(0, N);
      for (let j = 0; j < N; j++) own[j] = root[j] * gap[j];
      const whole = Math.hypot(...own);
      const definite = solveLinear(V, own, N, 1) !== 0;
      if (slack > 0.01 || (definite && own.every((v) => Math.abs(v) <= 1e6 * whole))) return;
    }
  }

  /** How much of each mode there is at time `t`, into `e`. */
  private modesAt(s: TimeState, t: number): void {
    const { e, h, lambda, omega } = s;
    const dt = t - s.t0;
    for (let l = 0; l < e.length; l++) {
      const left = Math.exp(-lambda[l] * dt);
      if (!omega[l]) {
        e[l] = h[l] * left;
        continue;
      }
      const cos = Math.cos(omega[l] * dt) * left;
      const sin = Math.sin(omega[l] * dt) * left;
      e[l] = h[l] * cos + h[l + 1] * sin;
      e[l + 1] = h[l + 1] * cos - h[l] * sin;
      l++;
    }
  }

  /** Moves a capacitor cluster's voltages on to time `t` along its exponentials. */
  private evaluate(c: Cluster, t: number): void {
    const s = c.t!;
    if (!s.configured || s.evaluatedAt === t) return;
    if (c.s) return this.evaluateBent(c, c.s, t);
    const m = c.nets.length;
    const M = s.h.length;
    const swings = c.diodes.length > 0 && s.omega.some((w) => w !== 0);
    const before = swings ? (this.modesAt(s, s.evaluatedAt), s.e.slice()) : null;
    this.modesAt(s, t);
    for (let i = 0; i < m; i++) {
      if (c.floating[i]) continue;
      let v = s.x0[i];
      for (let l = 0; l < M; l++) v -= s.G[i * M + l] * s.e[l];
      this.volts[c.nets[i]] = v;
    }
    if (before) {
      this.swingCharge(c, before, t);
      s.evaluatedAt = t;
      return;
    }
    s.evaluatedAt = t;
    for (const d of c.diodes) {
      const now = this.diodeCurrent(d);
      this.dQ[d] += ((this.dI[d] + now) / 2) * (t - this.dT[d]);
      this.dI[d] = now;
      this.dT[d] = t;
    }
  }

  /**
   * The charge through each diode from the last time looked at to `t`, exactly, for a cluster that swings: from its
   * current at the two ends alone, a light on a tone would look as if it were off.
   */
  private swingCharge(c: Cluster, before: Float64Array, t: number): void {
    const s = c.t!;
    const M = s.h.length;
    const dt = t - s.evaluatedAt;
    // What each mode adds up to over the time: from e′ = −λ·e + ω·e⊥, turned round.
    const sum = s.beta;
    for (let l = 0; l < M; l++) {
      const [a, w] = [s.lambda[l], s.omega[l]];
      const d = s.e[l] - before[l];
      if (w) {
        const next = s.e[l + 1] - before[l + 1];
        const size = a * a + w * w;
        sum[l] = (-a * d - w * next) / size;
        sum[l + 1] = (w * d - a * next) / size;
        l++;
      } else sum[l] = Math.abs(a * dt) > 1e-6 ? -d / a : ((s.e[l] + before[l]) / 2) * dt;
    }
    const over = (n: number): number => {
      const i = this.clusterOf[n] >= 0 ? this.localOf[n] : -1;
      if (i < 0) return this.fixed[n] * dt;
      let v = s.x0[i] * dt;
      for (let l = 0; l < M; l++) v -= s.G[i * M + l] * sum[l];
      return v;
    };
    for (const d of c.diodes) {
      if (this.dOn[d]) this.dQ[d] += Math.max(0, this.dG[d] * (over(this.dA[d]) - over(this.dB[d]) - this.dVf[d] * dt));
      this.dI[d] = this.diodeCurrent(d);
      this.dT[d] = t;
    }
  }

  // ---- clusters gone through in steps ----

  private isBent(d: number): boolean {
    const cluster = this.clusters[this.dCluster[d]];
    return !!cluster?.bends && !cluster.pace.aside;
  }

  /**
   * Whether a cluster that's to be gone through in steps had better not be, now that it's disturbed at time `t`: a
   * transistor that dims a light at 30 kHz is a switch, and every edge of it takes as long to follow as a millisecond
   * of music. Never one that a wave drives or that has a coil: that would sooner be slow than wrong.
   */
  private leaveAside(c: Cluster, t: number): boolean {
    const p = c.pace;
    if (c.drives.length || c.coils.length || !c.t!.configured) return p.aside;
    p.times++;
    const span = t - p.from;
    if (p.aside) {
      if (span < WATCHED) return true;
      const cost = (p.times / span) * p.each * (LOOK + LOOK_NET * c.nets.length);
      [p.from, p.times] = [t, 0];
      // Not back at the first lull: only when it would be well within what there's time for.
      if (cost > LOOKING / 4) return true;
      this.evaluate(c, t);
      c.caps.forEach((g) => (this.gV[g] = this.chargedTo(c, g)));
      c.t!.configured = false;
      p.aside = false;
      return false;
    }
    const looks = c.s!.run.work.passes;
    if (span < COUNTED) return false;
    const cost = ((looks - p.looks) / span) * (LOOK + LOOK_NET * c.nets.length);
    p.each = (looks - p.looks) / p.times;
    const many = p.times > 4;
    [p.from, p.times, p.looks] = [t, 0, looks];
    if (cost < LOOKING || !many) return false;
    this.evaluate(c, t);
    c.caps.forEach((g) => (this.gV[g] = this.chargedTo(c, g)));
    for (const k of c.amps) this.aRegion[k] = this.regionIn(c, c.s!, k);
    for (const d of c.diodes) this.dOn[d] = this.dI[d] > 1e-6 ? 1 : 0;
    c.s = null;
    c.t!.configured = false;
    return (p.aside = true);
  }

  private regionIn(c: Cluster, { run }: Bent, k: number): Region {
    const does = run.ampDoes(c.amps.indexOf(k), c.t!.evaluatedAt);
    return does === 0
      ? Region.Linear
      : does === 1
        ? Region.High
        : does === -1
          ? Region.Low
          : does > 0
            ? Region.Source
            : Region.Sink;
  }

  /** Sets a cluster up to be gone through in steps, with everything in it in the order the cluster has it. */
  private bend(c: Cluster, t: number): Bent {
    const m = c.nets.length;
    const index = this.clusterOf[c.nets[0]];
    const rails: number[] = [];
    const at = (n: number): number => {
      if (this.clusterOf[n] === index) return this.localOf[n];
      if (!rails.includes(n)) rails.push(n);
      return m + 1 + rails.indexOf(n);
    };
    const pairs = (list: Int32Array, a: number[], b: number[]): [number, number][] =>
      Array.from(list, (k) => [at(a[k]), at(b[k])]);
    const branches = pairs(c.branches, this.bA, this.bB);
    const caps = pairs(c.caps, this.gA, this.gB);
    const coils = pairs(c.coils, this.lA, this.lB);
    const junctions = new Set(Array.from(c.transistors).flatMap((k) => [this.tF[k], this.tR[k]]));
    const alone = c.diodes.filter((d) => !junctions.has(d));
    const diodes = pairs(alone, this.dA, this.dB);
    const legs = Array.from(c.transistors, (k): [number, number, number] => {
      const [f, r] = [this.tF[k], this.tR[k]];
      return this.tPnp[k]
        ? [at(this.dA[r]), at(this.dB[f]), at(this.dA[f])]
        : [at(this.dB[r]), at(this.dA[f]), at(this.dB[f])];
    });
    const amps = Array.from(c.amps, (k): [number, number, number] => [at(this.aP[k]), at(this.aM[k]), at(this.aO[k])]);

    const run = new Stepped(m, [0, ...rails.map((n) => this.fixed[n])]);
    c.branches.forEach((k, i) => run.conductance(...branches[i], this.bG[k], this.bV[k]));
    c.slots.forEach((k) => run.conductance(this.localOf[this.sNet[k]], m, this.sG[k], this.sV[k]));
    c.caps.forEach((g, i) => run.capacitor(...caps[i], this.gC[g], this.gV[g]));
    c.coils.forEach((k, i) =>
      run.coilsOn([{ a: coils[i][0], b: coils[i][1], henries: this.lH[k], ohms: 0, amps: this.lI[k] }]),
    );
    c.drives.forEach((k) => run.source(this.localOf[this.vNet[k]], this.vG[k], this.vWave[k]));
    alone.forEach((d, i) => (this.dValve[d] ? run.valve(...diodes[i]) : run.diode(...diodes[i], this.dCurve[d])));
    c.transistors.forEach((k, i) =>
      // No two are quite the same, which is what lets a flip-flop made of two pick a side.
      run.transistor(...legs[i], {
        ...{ pnp: this.tPnp[k], is: this.tIs[k] * (1 + ALIKE * ((k * 0.618) % 1)) },
        ...{ betaF: this.tBF[k], betaR: this.tBR[k] },
      }),
    );
    c.amps.forEach((k, i) => {
      const does = this.aRegion[k];
      const start =
        does === Region.High || does === Region.Source ? 1 : does === Region.Low || does === Region.Sink ? -1 : 0;
      run.amp(...amps[i], { gain: this.aGain[k], g: this.aG[k], ...this.aSpeed[k] }, start);
    });
    const junction = c.diodes.map((d) => {
      const own = alone.indexOf(d);
      if (own >= 0) return own;
      const q = c.transistors.findIndex((k) => this.tF[k] === d || this.tR[k] === d);
      return run.junctionsOf(q) + (this.tR[c.transistors[q]] === d ? 1 : 0);
    });
    const tallies = Array.from(c.branches).flatMap((k, i) => {
      const tally = this.tallies.get(k);
      return tally ? [{ tally, index: run.meter(i), counted: 0 }] : [];
    });
    return { run, rails, junction, counted: new Float64Array(c.diodes.length), tallies, since: t, told: t };
  }

  /** Has a cluster that's gone through in steps go on from time `t` as everything round it is now. */
  private configureBent(c: Cluster, t: number, changed: ((net: number) => void) | null): void {
    const s = c.t!;
    if (s.configured) this.evaluate(c, t);
    // At the very start the chips round it are only just coming to say what they do: it hasn't begun till they have.
    const fresh = !c.s || (c.s.since === t && s.h.length + c.coils.length > 0);
    const bent = (c.s ??= this.bend(c, t));
    const { run, rails } = bent;
    const nB = c.branches.length;
    c.branches.forEach((k, i) => run.setConductance(i, this.bG[k], this.bV[k]));
    c.slots.forEach((k, i) => run.setConductance(nB + i, this.sG[k], this.sV[k]));
    rails.forEach((n, i) => run.setHeld(1 + i, this.fixed[n]));
    c.drives.forEach((k, i) => run.setSource(i, this.vWave[k]));
    c.amps.forEach((k, i) => run.setAmp(i, this.aLim[k]));
    let i = 0;
    for (const d of c.diodes) {
      if (this.dKnee[d]) continue;
      if (this.dValve[d]) run.setValve(i++, this.dG[d], this.dVf[d]);
      else run.setDiode(i++, this.dG[d] > 0);
    }
    if (fresh) {
      run.begin(t);
      bent.counted.fill(0);
      for (const own of bent.tallies) own.counted = 0;
    } else run.disturb(t);
    s.t0 = t;
    s.configured = s.predict = true;
    s.settleAt = Infinity;
    if (fresh) [c.pace.from, c.pace.times, c.pace.looks] = [t, 0, run.work.passes];
    this.markFloating(c);
    run.read(t);
    this.publish(c, run.volts, run.volts, changed);
    this.countBent(c, bent, t);
    s.evaluatedAt = t;
    for (const k of c.coils) this.noteCoil(k, this.coilAmps(k), (n) => this.volts[n]);
  }

  /** Brings a cluster that's gone through in steps to time `t`, working out more of them if it has to. */
  private evaluateBent(c: Cluster, bent: Bent, t: number): void {
    const { run } = bent;
    const tell = (): void => {
      if (this.passing)
        run.along(bent.told, t, (at, volts, from) => {
          for (let i = 0; i < c.nets.length; i++) if (!c.floating[i]) this.passing!(c.nets[i], volts[from + i], at);
          const inside = (n: number): number => volts[from + this.localOf[n]];
          for (const k of c.coils) this.noteCoil(k, run.coilAmps(this.lLocal[k], at), inside);
          for (const { tally } of bent.tallies) this.noteAmps(tally, inside);
        });
      bent.told = Math.max(bent.told, Math.min(t, run.front));
    };
    tell();
    while (t > run.front) {
      run.ahead(run.front);
      tell();
    }
    run.read(t);
    c.nets.forEach((n, i) => {
      if (!c.floating[i]) this.volts[n] = this.steady[n] = run.volts[i];
    });
    this.countBent(c, bent, t);
    c.t!.evaluatedAt = t;
  }

  /** Notes the current through each of its diodes, and the charge since the last time; and that of what's added up. */
  private countBent(c: Cluster, { run, junction, counted, tallies }: Bent, t: number): void {
    for (const own of tallies) {
      const now = run.carried[own.index];
      own.tally.charge += now - own.counted;
      own.tally.at = t;
      own.counted = now;
    }
    c.diodes.forEach((d, i) => {
      const j = junction[i];
      this.dI[d] = run.current[j];
      this.dQ[d] += run.charge[j] - counted[i];
      counted[i] = run.charge[j];
      this.dT[d] = t;
    });
  }

  /** The next time anything watched is passed in a cluster gone through in steps, or it has to be gone on with. */
  private predictBent(c: Cluster, { run }: Bent, t: number, thresholdsOf: ThresholdSource): void {
    const s = c.t!;
    const out = this.thresholds;
    run.ahead(t);
    let first = -1;
    let level = 0;
    // At rest there's nothing more to come, and nothing to see.
    s.next = run.resting ? Infinity : run.front;
    s.settleAt = run.resting ? run.calmFrom : Infinity;
    c.nets.forEach((n, i) => {
      if (c.floating[i]) return;
      out.length = 0;
      thresholdsOf(n, out);
      for (const theta of out) {
        const at = run.passes(i, theta, t);
        if (at < s.next) [s.next, first, level] = [at, i, theta];
      }
    });
    if (first >= 0) s.next = run.land(first, level, t, s.next);
  }

  private publish(c: Cluster, now: Float64Array, settled: Float64Array, changed: ((net: number) => void) | null): void {
    for (let i = 0; i < c.nets.length; i++) {
      const n = c.nets[i];
      const v = c.floating[i] ? NaN : now[i];
      const old = this.volts[n];
      this.volts[n] = v;
      this.steady[n] = c.floating[i] ? NaN : settled[i];
      if (changed && !(v === old || (Number.isNaN(v) && Number.isNaN(old)) || Math.abs(v - old) < 1e-9)) changed(n);
    }
  }

  /** A net is floating if nothing that sets a voltage reaches it through real connections. */
  private markFloating(c: Cluster): void {
    const m = c.nets.length;
    const fl = c.floating;
    fl.fill(1);
    if (this.queue.length < m) this.queue = new Int32Array(m * 2);
    const q = this.queue;
    let head = 0;
    let tail = 0;
    for (const s of c.slots) {
      if (this.sG[s] <= G_ANCHOR && !this.sTies[s]) continue;
      const i = this.localOf[this.sNet[s]];
      if (fl[i]) {
        fl[i] = 0;
        q[tail++] = i;
      }
    }
    for (const k of c.drives) {
      const i = this.localOf[this.vNet[k]];
      if (!fl[i]) continue;
      fl[i] = 0;
      q[tail++] = i;
    }
    for (const k of c.amps) {
      const lim = this.aLim[k];
      const i = this.localOf[this.aO[k]];
      // A comparator that isn't pulling down leaves its output alone.
      if (!lim || !fl[i] || (this.aRegion[k] === Region.Source && !lim.source)) continue;
      fl[i] = 0;
      q[tail++] = i;
    }
    for (let i = 0; i < m; i++) {
      if (!fl[i]) continue;
      for (let e = c.adjStart[i]; e < c.adjStart[i + 1]; e++) {
        const other = this.otherEnd(c.adjKind[e], c.adjIndex[e], c.nets[i]);
        if (this.clusterOf[other] < 0 && this.strong(c.adjKind[e], c.adjIndex[e])) {
          fl[i] = 0;
          q[tail++] = i;
          break;
        }
      }
    }
    while (head < tail) {
      const i = q[head++];
      for (let e = c.adjStart[i]; e < c.adjStart[i + 1]; e++) {
        if (!this.strong(c.adjKind[e], c.adjIndex[e])) continue;
        const other = this.otherEnd(c.adjKind[e], c.adjIndex[e], c.nets[i]);
        if (this.clusterOf[other] < 0) continue;
        const j = this.localOf[other];
        if (fl[j]) {
          fl[j] = 0;
          q[tail++] = j;
        }
      }
    }
  }

  /** Notes what coil `k` is doing if it's the most yet, `inside` saying what the nets of its cluster are at. */
  private noteCoil(k: number, amps: number, inside: (n: number) => number): void {
    const [a, b] = [this.lA[k], this.lB[k]];
    const at = (n: number): number => (this.clusterOf[n] < 0 ? this.fixed[n] : inside(n));
    const across = Math.abs(at(a) - at(b));
    if (across > this.lVolts[k]) this.lVolts[k] = across;
    if (Math.abs(amps) > this.lAmps[k]) this.lAmps[k] = Math.abs(amps);
  }

  private otherEnd(kind: number, k: number, n: number): number {
    const [a, b] =
      kind === BRANCH
        ? [this.bA[k], this.bB[k]]
        : kind === DIODE
          ? [this.dA[k], this.dB[k]]
          : kind === CAP
            ? [this.gA[k], this.gB[k]]
            : [this.lA[k], this.lB[k]];
    return a === n ? b : a;
  }

  private strong(kind: number, k: number): boolean {
    return kind === BRANCH
      ? this.bG[k] >= G_JOINED && !this.loads.has(k)
      : kind === DIODE
        ? this.dOn[k] === 1 || this.isBent(k)
        : true;
  }

  private predictCluster(c: Cluster, t: number, thresholdsOf: ThresholdSource): void {
    const s = c.t!;
    s.predict = false;
    s.next = Infinity;
    s.nextDiode = s.nextAmp = -1;
    if (!s.configured) return;
    if (c.s) return this.predictBent(c, c.s, t, thresholdsOf);
    const m = c.nets.length;
    const M = s.h.length;
    const { beta, G } = s;
    const out = this.thresholds;
    /** When what `beta` says and `alpha` make passes `theta`, if that's before anything else. */
    const crosses = (alpha: number, theta: number, past = PAST, above?: boolean): boolean => {
      const at = crossing(alpha, beta, s.lambda, s.omega, M, s.t0, theta, t, past, above);
      if (Math.abs(at) >= s.next) return false;
      s.next = Math.abs(at);
      s.nextDiode = s.nextAmp = -1;
      // Below 0: not by then, but look again.
      return at > 0 || Object.is(at, 0);
    };
    for (let i = 0; i < m; i++) {
      if (c.floating[i]) continue;
      out.length = 0;
      thresholdsOf(c.nets[i], out);
      if (!out.length) continue;
      for (let l = 0; l < M; l++) beta[l] = -G[i * M + l];
      if (!this.spread(s)) continue;
      for (const theta of out) crosses(s.x0[i], theta);
    }
    for (const d of c.diodes) {
      const a = this.dA[d];
      const b = this.dB[d];
      const ia = this.clusterOf[a] >= 0 ? this.localOf[a] : -1;
      const ib = this.clusterOf[b] >= 0 ? this.localOf[b] : -1;
      const alpha = (ia >= 0 ? s.x0[ia] : this.fixed[a]) - (ib >= 0 ? s.x0[ib] : this.fixed[b]);
      for (let l = 0; l < M; l++) beta[l] = -((ia >= 0 ? G[ia * M + l] : 0) - (ib >= 0 ? G[ib * M + l] : 0));
      if (this.spread(s) && crosses(alpha, this.dVf[d], PAST, this.dOn[d] === 1)) s.nextDiode = d;
    }
    if (c.amps.length) this.modesAt(s, t);
    // An input with nothing on it has no voltage to show, but there's one its amplifier goes by.
    const inside = (n: number): number => {
      if (this.clusterOf[n] < 0) return this.fixed[n];
      const i = this.localOf[n];
      let v = s.x0[i];
      for (let l = 0; l < M; l++) v -= G[i * M + l] * s.e[l];
      return v;
    };
    for (const k of c.amps) {
      const lim = this.aLim[k];
      if (!lim) continue;
      const gain = this.aGain[k];
      /** When `coefs` of its + input, − input and output pass `theta`, which they're `above` now, it comes to do `next`. */
      const watch = (coefs: readonly [number, number, number], theta: number, above: boolean, next: Region): void => {
        let alpha = 0;
        beta.fill(0);
        [this.aP[k], this.aM[k], this.aO[k]].forEach((n, i) => {
          const coef = coefs[i];
          const at = this.clusterOf[n] >= 0 ? this.localOf[n] : -1;
          alpha += coef * (at >= 0 ? s.x0[at] : this.fixed[n]);
          if (at >= 0) for (let l = 0; l < M; l++) beta[l] -= coef * G[at * M + l];
        });
        // Well past it, as what an amplifier does next hangs on which side it's on.
        const past = 1e-8 * Math.max(1, Math.abs(coefs[0]), Math.abs(coefs[2]) / OUT);
        if (!this.spread(s) || !crosses(alpha, theta, past, above)) return;
        s.nextAmp = k;
        s.nextRegion = next;
      };
      const region = this.aRegion[k];
      const limited = region === Region.Source || region === Region.Sink;
      const across = inside(this.aP[k]) - inside(this.aM[k]);
      const top = (lim.high - lim.mid) / gain;
      const bottom = (lim.low - lim.mid) / gain;
      const inner = !limited ? region : across > top ? Region.High : across < bottom ? Region.Low : Region.Linear;
      if (inner !== Region.Low)
        watch(
          [1, -1, 0],
          top,
          inner === Region.High,
          limited ? region : inner === Region.High ? Region.Linear : Region.High,
        );
      if (inner !== Region.High)
        watch(
          [1, -1, 0],
          bottom,
          inner !== Region.Low,
          limited ? region : inner === Region.Low ? Region.Linear : Region.Low,
        );
      // What it wants less what's there, against what its output can bring about.
      const own = inner === Region.Linear ? gain : 0;
      const base = inner === Region.High ? lim.high : inner === Region.Low ? lim.low : lim.mid;
      if (region !== Region.Sink)
        watch(
          [own, -own, -1],
          lim.source / this.aG[k] - base,
          region === Region.Source,
          region === Region.Source ? inner : Region.Source,
        );
      if (region !== Region.Source)
        watch(
          [own, -own, -1],
          -lim.sink / this.aG[k] - base,
          region !== Region.Sink,
          region === Region.Sink ? inner : Region.Sink,
        );
    }
  }

  /** Turns `beta` from how much of each mode is in something to its size and phase now; false if it isn't moving. */
  private spread({ beta, h, omega }: TimeState): boolean {
    let moving = false;
    for (let l = 0; l < beta.length; l++) {
      if (omega[l]) {
        const [a, b] = [beta[l], beta[l + 1]];
        beta[l] = a * h[l] + b * h[l + 1];
        beta[l + 1] = a * h[l + 1] - b * h[l];
        moving ||= beta[l] !== 0 || beta[l + 1] !== 0;
        l++;
      } else {
        beta[l] *= h[l];
        moving ||= beta[l] !== 0;
      }
    }
    return moving;
  }
}

/** Events land this far past the threshold they're for, so rounding can't leave a watcher short of it. */
const PAST = 1e-9;
/** What a volt at an amplifier's output counts for beside one at its input, in how far off a guess is. */
const OUT = 0.01;

/**
 * The first time after `from` that α + Σ βₖ·e^{−λₖ(t − t0)} crosses θ, landing just past it so
 * whoever is watching sees it crossed. A mode that rings (ω) has its cosine and sine in βₖ and βₖ₊₁. Infinity if
 * it never does; minus a time if it hasn't by then, and only looking again from there will tell. `side` says which
 * side of θ it's down as being on (true is above): something else happening just then can leave it a hair past θ
 * with nobody having seen it cross.
 */
export function crossing(
  alpha: number,
  beta: Float64Array,
  lambda: Float64Array,
  omega: Float64Array,
  n: number,
  t0: number,
  threshold: number,
  from: number,
  past = PAST,
  side?: boolean,
): number {
  const q = (t: number): number => {
    let v = alpha;
    for (let k = 0; k < n; k++) {
      const left = Math.exp(-lambda[k] * (t - t0));
      if (omega[k]) {
        const turn = omega[k] * (t - t0);
        v += left * (beta[k] * Math.cos(turn) + beta[k + 1] * Math.sin(turn));
        k++;
      } else v += beta[k] * left;
    }
    return v;
  };
  const start = q(from) - threshold;
  // What stopped it there was a `past` over θ too, if it was for the very same voltage, and a bit for rounding.
  const hair = Math.abs(start) <= 4 * past;
  if ((start === 0 && side === undefined) || !Number.isFinite(start)) return Infinity;
  const above = hair && side !== undefined ? side : start > 0;
  const theta = threshold + (above ? -past : past);
  if (n === 1 && lambda[0] > 0) {
    // One exponential heads straight for α, so it crosses only if θ lies between here and there.
    if (alpha - theta > 0 === above || alpha === theta) return Infinity;
    let t = t0 - Math.log((theta - alpha) / beta[0]) / lambda[0];
    if (!(t >= from)) t = from;
    let nudge = Math.max(1e-15, Math.abs(t) * 1e-14);
    for (let i = 0; i < 100 && q(t) - theta > 0 === above; i++) {
      t += nudge;
      nudge *= 2;
    }
    return t;
  }
  // A sum of exponentials can turn around: walk forward in growing steps until it's across, then bisect.
  let fast = 0;
  let slow = Infinity;
  let endless = false;
  let grows = false;
  for (let k = 0; k < n; k++) {
    if (beta[k] === 0) continue;
    fast = Math.max(fast, Math.abs(lambda[k]), Math.abs(omega[k]));
    if (lambda[k] > 0) slow = Math.min(slow, lambda[k]);
    else endless = true;
    if (lambda[k] < 0) grows = true;
  }
  if (!fast) return Infinity;
  const gap = Math.abs(alpha - theta);
  const headingAway = alpha - theta > 0 === above;
  /** How far short of θ it is; below 0 once it's across. */
  const short = (t: number): number => (above ? q(t) - theta : theta - q(t));
  let lo = from;
  let hi = Infinity;
  let step = 0.1 / fast;
  let was = short(lo);
  let earlier = -1;
  for (let i = 0; i < 500; i++) {
    let left = 0;
    for (let k = 0; k < n; k++) {
      const pair = omega[k] !== 0;
      const size = (pair ? Math.hypot(beta[k], beta[k + 1]) : Math.abs(beta[k])) * Math.exp(-lambda[k] * (lo - t0));
      left += size;
      // No step so long that a ring, or something growing, goes by inside it.
      if (size > past) step = Math.min(step, 0.3 / Math.max(Math.abs(omega[k]), -lambda[k], 0));
      if (pair) k++;
    }
    // Stop once what's left of them can't carry it across any more.
    if (headingAway && !grows && left < gap) return Infinity;
    const t = lo + step;
    const now = short(t);
    if (now < 0) {
      hi = t;
      break;
    }
    // It came closer and is going away again: it may have dipped across in between.
    if (earlier >= 0 && was <= now) {
      let [a, b] = [earlier, t];
      for (let k = 0; k < 40 && hi === Infinity && b - a > 1e-15 + 1e-14 * Math.abs(b); k++) {
        const [c, d] = [a + 0.382 * (b - a), a + 0.618 * (b - a)];
        const [atC, atD] = [short(c), short(d)];
        if (atC < 0 || atD < 0) [lo, hi] = [earlier, atC < 0 ? c : d];
        else if (atC < atD) b = d;
        else a = c;
      }
      if (hi < Infinity) break;
    }
    if (!endless && t - from > 60 / slow) return Infinity;
    earlier = now < was ? lo : -1;
    was = now;
    lo = t;
    step *= 1.3;
  }
  if (hi === Infinity) return -lo;
  for (let i = 0; i < 200 && hi - lo > 1e-15 + 1e-14 * Math.abs(hi); i++) {
    const mid = (lo + hi) / 2;
    if (short(mid) < 0) hi = mid;
    else lo = mid;
  }
  return hi;
}

/** Solves A·X = B in place (A is m×m, B is m×k row-major; X ends up in B), with partial pivoting. */
export function solveLinear(A: Float64Array, B: Float64Array, m: number, k: number): number {
  let sign = 1;
  for (let col = 0; col < m; col++) {
    let pivot = col;
    let best = Math.abs(A[col * m + col]);
    for (let r = col + 1; r < m; r++) {
      const v = Math.abs(A[r * m + col]);
      if (v > best) {
        best = v;
        pivot = r;
      }
    }
    if (best === 0) {
      sign = 0;
      continue;
    }
    if (pivot !== col) {
      sign = -sign;
      for (let c = col; c < m; c++) {
        const t = A[col * m + c];
        A[col * m + c] = A[pivot * m + c];
        A[pivot * m + c] = t;
      }
      for (let c = 0; c < k; c++) {
        const t = B[col * k + c];
        B[col * k + c] = B[pivot * k + c];
        B[pivot * k + c] = t;
      }
    }
    const diag = A[col * m + col];
    if (diag < 0) sign = -sign;
    for (let r = col + 1; r < m; r++) {
      const f = A[r * m + col] / diag;
      if (f === 0) continue;
      for (let c = col; c < m; c++) A[r * m + c] -= f * A[col * m + c];
      for (let c = 0; c < k; c++) B[r * k + c] -= f * B[col * k + c];
    }
  }
  for (let r = m - 1; r >= 0; r--) {
    const diag = A[r * m + r];
    for (let c = 0; c < k; c++) {
      let sum = B[r * k + c];
      for (let j = r + 1; j < m; j++) sum -= A[r * m + j] * B[j * k + c];
      B[r * k + c] = diag === 0 ? 0 : sum / diag;
    }
  }
  return sign;
}

/** Eigenvalues and eigenvectors (columns of V) of a small symmetric matrix S, by Jacobi rotations. S is destroyed. */
export function jacobi(S: Float64Array, n: number, values: Float64Array, V: Float64Array): void {
  V.fill(0);
  for (let i = 0; i < n; i++) V[i * n + i] = 1;
  for (let sweep = 0; sweep < 60; sweep++) {
    let off = 0;
    let diag = 0;
    for (let p = 0; p < n; p++) {
      diag += S[p * n + p] ** 2;
      for (let q = p + 1; q < n; q++) off += S[p * n + q] ** 2;
    }
    if (off <= 1e-30 * diag) break;
    for (let p = 0; p < n; p++) {
      for (let q = p + 1; q < n; q++) {
        const apq = S[p * n + q];
        if (apq === 0) continue;
        const theta = (S[q * n + q] - S[p * n + p]) / (2 * apq);
        const t = (theta >= 0 ? 1 : -1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const cs = 1 / Math.sqrt(t * t + 1);
        const sn = t * cs;
        for (let k = 0; k < n; k++) {
          const kp = S[k * n + p];
          const kq = S[k * n + q];
          S[k * n + p] = cs * kp - sn * kq;
          S[k * n + q] = sn * kp + cs * kq;
        }
        for (let k = 0; k < n; k++) {
          const pk = S[p * n + k];
          const qk = S[q * n + k];
          S[p * n + k] = cs * pk - sn * qk;
          S[q * n + k] = sn * pk + cs * qk;
        }
        for (let k = 0; k < n; k++) {
          const kp = V[k * n + p];
          const kq = V[k * n + q];
          V[k * n + p] = cs * kp - sn * kq;
          V[k * n + q] = sn * kp + cs * kq;
        }
      }
    }
  }
  for (let i = 0; i < n; i++) values[i] = S[i * n + i];
}
