// How much current goes through each wire. The simulator only knows what every leg gives and draws: all that's wired
// together is one net to it, at one voltage. Where the wires make a tree there's only one way for the current to go.
// Where they make a ring it goes both ways round, the less the longer the way: shared as it would be if every wire
// had the same resistance and the strips they're in had none.

/** The legs one source gives power by at one voltage, which are joined inside it: how much it gives isn't said. */
export interface Hub {
  /** Whose it is: what comes out of a source by some of its legs goes back in by the others. */
  readonly source: number;
  readonly strips: readonly number[];
}

/** Joined to `to` by `siemens` each, `total` in all: one step of putting the wires away one place at a time. */
interface Step {
  readonly node: number;
  readonly to: Int32Array;
  readonly siemens: Float64Array;
  readonly total: number;
}

/** Off by no more than this share of the most there is, or this many amps, and what comes in counts as what goes out. */
const SHARE_OFF = 0.02;
const AMPS_OFF = 1e-5;

export class WireFlow {
  /** What the legs at each place give it, amps, less what they draw: filled in before `solve`. */
  readonly into: Float64Array;
  /** What goes through each wire, amps, from its first end to its second; NaN where that can't be told. */
  readonly amps: Float64Array;
  /** How far the sources are from taking back all they give, amps, as last solved: nothing, if all is counted. */
  gap = 0;

  private readonly nodes = new Map<number, number>();
  /** Which lot of joined-up places each is in. */
  private readonly lot: Int32Array;
  private readonly lots: number;
  /** In which order to find what each hub gives, and what it's found by: its own lot's balance, or its source's. */
  private readonly found: { hub: number; by: 'lot' | 'source' }[] = [];
  /** Lots where more than one hub is left over, with the first of them. */
  private readonly shared: { lot: number; hub: number }[] = [];
  /** Lots all of whose current is known without their own balance, which then has to come out. */
  private readonly checked: number[] = [];
  private readonly steps: Step[] = [];
  /** Wires whose current depends on how sources beside each other share what's asked of them, which nobody can say. */
  private readonly loose: Uint8Array;
  private readonly work: Float64Array;
  private readonly rest: Float64Array;
  private readonly most: Float64Array;
  private readonly sums: Float64Array;

  /** `wires`: the strips each has its ends in, -1 for an end that's nowhere. */
  constructor(
    private readonly wires: readonly (readonly [number, number])[],
    private readonly hubs: readonly Hub[],
  ) {
    const place = (strip: number): number => {
      let n = this.nodes.get(strip);
      if (n === undefined) this.nodes.set(strip, (n = this.nodes.size));
      return n;
    };
    const edges: [number, number][] = [];
    for (const [a, b] of wires) if (a >= 0 && b >= 0 && a !== b) edges.push([place(a), place(b)]);
    const legs = hubs.map(({ strips }) => [...new Set(strips)].map(place));
    const count = this.nodes.size + hubs.length;
    legs.forEach((list, k) => {
      for (const n of list) edges.push([this.nodes.size + k, n]);
    });
    this.into = new Float64Array(count);
    this.work = new Float64Array(count);
    this.amps = new Float64Array(wires.length);
    this.loose = new Uint8Array(wires.length);
    this.lot = new Int32Array(count).fill(-1);
    const near: Map<number, number>[] = Array.from({ length: count }, () => new Map());
    for (const [a, b] of edges) {
      near[a].set(b, (near[a].get(b) ?? 0) + 1);
      near[b].set(a, (near[b].get(a) ?? 0) + 1);
    }
    this.lots = this.findLots(near);
    this.rest = new Float64Array(this.lots);
    this.most = new Float64Array(this.lots);
    this.sums = new Float64Array(Math.max(0, ...hubs.map((h) => h.source + 1)));
    this.putAway(near);
    this.findHubs();
  }

  /** The place a strip is, or -1 if no wire or source is in it. */
  at(strip: number): number {
    return this.nodes.get(strip) ?? -1;
  }

  /** The place hub `k` is: what the source itself draws or gives inside goes there. */
  hubAt(k: number): number {
    return this.nodes.size + k;
  }

  /** Whether this is for the same wires and sources. */
  isFor(wires: readonly (readonly [number, number])[], hubs: readonly Hub[]): boolean {
    return (
      wires.length === this.wires.length &&
      wires.every(([a, b], k) => a === this.wires[k][0] && b === this.wires[k][1]) &&
      hubs.length === this.hubs.length &&
      hubs.every(({ source, strips }, k) => {
        const was = this.hubs[k];
        return (
          source === was.source && strips.length === was.strips.length && strips.every((s, i) => s === was.strips[i])
        );
      })
    );
  }

  /** Works out `amps` from `into`. */
  solve(): void {
    const { into, work, lot, rest, most, sums, amps } = this;
    work.set(into);
    rest.fill(0);
    most.fill(0);
    sums.fill(0);
    const give = (n: number, i: number): void => {
      rest[lot[n]] += i;
      most[lot[n]] = Math.max(most[lot[n]], Math.abs(i));
    };
    for (let n = 0; n < work.length; n++) if (work[n]) give(n, work[n]);
    for (const { hub, by } of this.found) {
      const n = this.hubAt(hub);
      const { source } = this.hubs[hub];
      const i = by === 'lot' ? -rest[lot[n]] : -sums[source];
      give(n, i);
      sums[source] += i;
      work[n] += i;
    }
    this.gap = sums.reduce((worst, i) => Math.max(worst, Math.abs(i)), 0);
    for (const { lot: l, hub } of this.shared) work[this.hubAt(hub)] -= rest[l];
    this.share(work, amps);
    const wrong = new Set(this.checked.filter((l) => Math.abs(rest[l]) > Math.max(AMPS_OFF, SHARE_OFF * most[l])));
    this.wires.forEach(([a, b], k) => {
      if (a < 0 || b < 0 || this.loose[k]) amps[k] = NaN;
      else if (wrong.size && a !== b && wrong.has(lot[this.at(a)])) amps[k] = NaN;
    });
  }

  /** Has what's in `work` at each place find its way through the wires to where it's drawn. */
  private share(work: Float64Array, amps: Float64Array): void {
    for (const { node, to, siemens, total } of this.steps)
      for (let k = 0; k < to.length; k++) work[to[k]] += (work[node] * siemens[k]) / total;
    for (let s = this.steps.length - 1; s >= 0; s--) {
      const { node, to, siemens, total } = this.steps[s];
      let v = total ? work[node] : 0;
      for (let k = 0; k < to.length; k++) v += siemens[k] * work[to[k]];
      work[node] = total ? v / total : 0;
    }
    this.wires.forEach(([a, b], k) => {
      amps[k] = a < 0 || b < 0 || a === b ? 0 : work[this.at(a)] - work[this.at(b)];
    });
  }

  private findLots(near: readonly ReadonlyMap<number, number>[]): number {
    let lots = 0;
    for (let n = 0; n < near.length; n++) {
      if (this.lot[n] >= 0) continue;
      const todo = [n];
      this.lot[n] = lots;
      for (let at = todo.pop(); at !== undefined; at = todo.pop())
        for (const to of near[at].keys())
          if (this.lot[to] < 0) {
            this.lot[to] = lots;
            todo.push(to);
          }
      lots++;
    }
    return lots;
  }

  /**
   * Takes the places out one at a time, those with the fewest others beside them first, joining what's round each as
   * it was through it. A tree goes from its tips in, a wire at a time, and only rings take more than that.
   */
  private putAway(near: Map<number, number>[]): void {
    const left = new Set(near.keys());
    while (left.size) {
      let node = -1;
      let least = Infinity;
      for (const n of left) {
        if (near[n].size >= least) continue;
        [node, least] = [n, near[n].size];
        if (least <= 1) break;
      }
      left.delete(node);
      const to = [...near[node].keys()];
      const siemens = [...near[node].values()];
      const total = siemens.reduce((sum, g) => sum + g, 0);
      this.steps.push({ node, to: Int32Array.from(to), siemens: Float64Array.from(siemens), total });
      to.forEach((a, i) => {
        near[a].delete(node);
        for (let j = 0; j < i; j++) {
          const b = to[j];
          const g = (near[a].get(b) ?? 0) + (siemens[i] * siemens[j]) / total;
          near[a].set(b, g);
          near[b].set(a, g);
        }
      });
    }
  }

  private findHubs(): void {
    const lotOf = (hub: number): number => this.lot[this.hubAt(hub)];
    const sourceOf = (hub: number): number => this.hubs[hub].source;
    const left = new Set(this.hubs.keys());
    /** One that's the last left to find of its lot, or of its source. */
    const last = (of: (hub: number) => number): number | undefined =>
      [...left].find((a) => ![...left].some((b) => b !== a && of(a) === of(b)));
    const byLot = new Set<number>();
    while (left.size) {
      const inLot = last(lotOf);
      const hub = inLot ?? last(sourceOf);
      if (hub === undefined) break;
      left.delete(hub);
      if (inLot !== undefined) byLot.add(lotOf(hub));
      this.found.push({ hub, by: inLot === undefined ? 'source' : 'lot' });
    }
    for (const hub of left) {
      const lot = lotOf(hub);
      const first = this.shared.find((s) => s.lot === lot);
      if (!first) {
        this.shared.push({ lot, hub });
        byLot.add(lot);
        continue;
      }
      // Whichever of the two gives an amp more and the other an amp less, the rest is as it was.
      const work = new Float64Array(this.work.length);
      const amps = new Float64Array(this.wires.length);
      work[this.hubAt(first.hub)] = 1;
      work[this.hubAt(hub)] = -1;
      this.share(work, amps);
      amps.forEach((i, k) => {
        if (Math.abs(i) > 1e-9) this.loose[k] = 1;
      });
    }
    for (let l = 0; l < this.lots; l++) if (!byLot.has(l)) this.checked.push(l);
  }
}
