// Solving the same set of equations thousands of times a second: which numbers are zero never changes, only the
// others do, so what has to be done is worked out once and kept as a list of sums. The unknowns that only resistors
// and capacitors touch go first. Their part of the work is done once for a length of step, and only what's left,
// the few unknowns at transistors and diodes, is done again each time those are looked at.
//
// The list is either gone through as it is, or written into the WebAssembly made for the circuit (kernel.ts).

/** What one entry of a list does, with the three places it has; `m` is the memory, `f` a number kept between entries. */
export const Op = {
  /** m[a] = 1 / m[b] */
  Invert: 0,
  /** f = m[a] · m[b] */
  Factor: 1,
  /** m[a] = f */
  Keep: 2,
  /** m[a] −= f · m[b] */
  Less: 3,
  /** m[a] −= m[b] · m[c] */
  LessProduct: 4,
  /** m[a] ·= m[b] */
  Scale: 5,
} as const;

class Ops {
  readonly list: number[] = [];
  add(op: number, a: number, b = 0, c = 0): void {
    this.list.push(op, a, b, c);
  }
}

/** The most new numbers an early unknown may bring. */
const MOST_NEW = 12;

export class Elimination {
  /**
   * Room it needs in the memory, from the start of it: the matrix's numbers that aren't always zero, then the
   * right-hand side, then the pivots turned over.
   */
  readonly size: number;
  /** Where the right-hand side starts, which the solution takes the place of. */
  readonly rhs: number;
  /** The part of the matrix that `solveLate` uses up: from `lateFrom` to `lateTo`. */
  readonly lateFrom: number;
  readonly lateTo: number;

  // The work, in the order it's done.
  /** Takes the early unknowns out of the matrix. */
  readonly reduce: Int32Array;
  /** Takes them out of the right-hand side. */
  readonly forward: Int32Array;
  /** Solves for the late unknowns, leaving nothing of their part of the matrix. */
  readonly solveLate: Int32Array;
  /** Then the early ones, from those. */
  readonly back: Int32Array;
  /** The unknowns `solveLate` solves for: those asked for, and any that had better wait for them. */
  readonly lates: Int32Array;

  private readonly where = new Map<number, number>();

  /**
   * For `n` unknowns. `pairs` are the places in the matrix (row, column, row, column…) that can be other than zero;
   * the diagonal always can. `late` says which unknowns have changing things at them.
   */
  constructor(
    readonly n: number,
    pairs: readonly number[],
    lateFor: ArrayLike<number | boolean>,
  ) {
    const late = Array.from({ length: n }, (_, i) => !!lateFor[i]);
    const cols = Array.from({ length: n }, (_, i) => new Set([i]));
    const rows = Array.from({ length: n }, (_, i) => new Set([i]));
    const put = (r: number, c: number): void => {
      cols[r].add(c);
      rows[c].add(r);
    };
    for (let i = 0; i < pairs.length; i += 2) put(pairs[i], pairs[i + 1]);

    // Whichever unknown brings the fewest new numbers goes next, the early ones before the late. One that would tie
    // too many others together (a supply that everything hangs on) waits with the late ones, where it can go last.
    const left = new Set(Array.from({ length: n }, (_, i) => i));
    const order: number[] = [];
    let early = late.filter((l) => !l).length;
    const others = (of: Set<number>, but: number): number[] => [...of].filter((i) => i !== but && left.has(i));
    while (order.length < n) {
      let best = -1;
      let least = Infinity;
      for (const i of left) {
        if (order.length < early && late[i]) continue;
        const cost = others(cols[i], i).length * others(rows[i], i).length;
        if (cost < least) [best, least] = [i, cost];
      }
      const across = others(cols[best], best);
      const down = others(rows[best], best);
      if (order.length < early) {
        const more = down.reduce((sum, r) => sum + across.filter((c) => !cols[r].has(c)).length, 0);
        if (more > MOST_NEW) {
          late[best] = true;
          early--;
          continue;
        }
      }
      for (const r of down) for (const c of across) put(r, c);
      left.delete(best);
      order.push(best);
    }

    // The late part of the matrix is kept together, so that it can be put back in one go.
    let size = 0;
    const place = (isLate: boolean): void => {
      for (let r = 0; r < n; r++)
        for (const c of cols[r]) if ((late[r] && late[c]) === isLate) this.where.set(r * n + c, size++);
    };
    place(false);
    this.lateFrom = size;
    place(true);
    this.lateTo = size;
    this.rhs = size;
    const pivot = size + n;

    const at = (r: number, c: number): number => this.where.get(r * n + c)!;
    const [reduce, forward, solveLate, back] = [new Ops(), new Ops(), new Ops(), new Ops()];
    const turn = new Int32Array(n);
    order.forEach((i, k) => (turn[i] = k));
    for (const p of order) {
      const isLate = turn[p] >= early;
      const ops = isLate ? solveLate : reduce;
      const across = [...cols[p]].filter((c) => turn[c] > turn[p]);
      ops.add(Op.Invert, pivot + p, at(p, p));
      for (const r of rows[p]) {
        if (turn[r] <= turn[p]) continue;
        ops.add(Op.Factor, at(r, p), pivot + p);
        for (const c of across) ops.add(Op.Less, at(r, c), at(p, c));
        if (isLate) ops.add(Op.Less, this.rhs + r, this.rhs + p);
        else {
          ops.add(Op.Keep, at(r, p));
          forward.add(Op.LessProduct, this.rhs + r, at(r, p), this.rhs + p);
        }
      }
    }
    for (const p of [...order].reverse()) {
      const ops = turn[p] >= early ? solveLate : back;
      for (const c of cols[p]) if (turn[c] > turn[p]) ops.add(Op.LessProduct, this.rhs + p, at(p, c), this.rhs + c);
      ops.add(Op.Scale, this.rhs + p, pivot + p);
    }

    [this.reduce, this.forward, this.solveLate, this.back] = [reduce, forward, solveLate, back].map((o) =>
      Int32Array.from(o.list),
    );
    this.size = pivot + n;
    this.lates = Int32Array.from(order.slice(early));
  }

  /** Whether there's anything at (row, column) of the matrix. */
  has(row: number, col: number): boolean {
    return this.where.has(row * this.n + col);
  }

  /** Where the matrix's number at (row, column) is in `memory`; it has to be one of the `pairs`, or the diagonal. */
  at(row: number, col: number): number {
    const i = this.where.get(row * this.n + col);
    if (i === undefined) throw new Error(`Nothing at ${row}, ${col}`);
    return i;
  }
}

/** Does what a list says. */
export function follow(list: Int32Array, m: Float64Array): void {
  let f = 0;
  for (let i = 0; i < list.length; i += 4) {
    const a = list[i + 1];
    const b = list[i + 2];
    switch (list[i]) {
      case Op.Invert:
        m[a] = 1 / m[b];
        break;
      case Op.Factor:
        f = m[a] * m[b];
        break;
      case Op.Keep:
        m[a] = f;
        break;
      case Op.Less:
        m[a] -= f * m[b];
        break;
      case Op.LessProduct:
        m[a] -= m[b] * m[list[i + 3]];
        break;
      case Op.Scale:
        m[a] *= m[b];
        break;
    }
  }
}
