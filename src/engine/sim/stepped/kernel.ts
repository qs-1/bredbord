// The part of a stepped solve that runs a hundred thousand times a second, written as WebAssembly for one circuit:
// every address, every gain and every zero is already in it, so nothing is looked up and nothing is skipped over.
// It does what `solveStage` in stepped.ts does, which stands in for it where a browser won't make code, and which
// the tests hold it to.

import { Op } from './elimination';
import {
  abs,
  add,
  addInt,
  and,
  assemble,
  call,
  div,
  either,
  eq,
  f64,
  ge,
  get,
  gt,
  i32,
  iff,
  le,
  less,
  load,
  loop,
  lt,
  ltInt,
  max,
  min,
  mul,
  neg,
  nearest,
  not,
  or,
  plus,
  power2,
  set,
  store,
  sub,
  type Code,
  type Fn,
} from './wasm';

/** A junction's curve, and the voltages that go with it (see `Curve` in stepped.ts). */
export interface CurveOf {
  slope: number;
  volts: number;
  ohms: number;
  critical: number;
  silent: number;
  faint: number;
  /** Where it goes on as a straight line; Infinity if it doesn't. */
  top: number;
}

/** The circuit, and where each of its numbers is kept: `at` has the start of each list of them. */
export interface Plan {
  m: number;
  doubles: number;
  rhs: number;
  lateFrom: number;
  lateTo: number;
  reduce: Int32Array;
  forward: Int32Array;
  solveLate: Int32Array;
  back: Int32Array;
  lates: Int32Array;
  at: Record<
    | 'x'
    | 'r'
    | 'fNew'
    | 'j'
    | 'jI'
    | 'jG'
    | 'jLine'
    | 'lateA'
    | 'lateB'
    | 'steadyB'
    | 'sI'
    | 'cG'
    | 'K'
    | 'keep'
    | 'k'
    | 'dAmps'
    | 'dSat'
    | 'aLim'
    | 'aIn'
    | 'aOut'
    | 'aAlpha'
    | 'aBeta'
    | 'aFlow'
    | 'aMode',
    number
  >;
  sources: Int32Array;
  caps: { a: number; b: number; farads: number }[];
  coils: { first: number; n: number; K: number; a: number[]; b: number[] }[];
  /** Those without a curve are valves: conductances that only let current through one way. */
  diodes: { a: number; b: number; curve: CurveOf | null; spot: readonly number[] }[];
  transistors: {
    c: number;
    b: number;
    e: number;
    pnp: boolean;
    is: number;
    betaF: number;
    betaR: number;
    curve: CurveOf;
    spots: ArrayLike<number>;
  }[];
  amps: {
    p: number;
    m: number;
    o: number;
    g: number;
    w: number;
    gain: number;
    slew: number;
    spots: ArrayLike<number>;
  }[];
  /** Conductance across every junction whatever it does. */
  leak: number;
  patience: number;
  still: number;
  stillFaint: number;
  /** So close to where a valve opens it makes no difference whether it's open, volts. */
  shut: number;
}

/** Numbers kept for each amplifier in `aLim`: its limits, and whether it has any power. */
export const LIMITS = 6;

const EXP = 0;
/** Doubles the stage keeps, by name. */
const [FACTOR, E, F, GF, GR, U, V, P, Q, S_, T] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const DOUBLES = 11;
const [PASS, GOOD] = [DOUBLES + 1, DOUBLES + 2];

function sums(list: Int32Array): number[] {
  const out: number[] = [];
  const put = (c: Code): void => {
    for (const b of c) out.push(b);
  };
  for (let i = 0; i < list.length; i += 4) {
    const [op, a, b, c] = [list[i], list[i + 1], list[i + 2], list[i + 3]];
    if (op === Op.Invert) put(store(a, div(f64(1), load(b))));
    else if (op === Op.Factor) put(set(FACTOR, mul(load(a), load(b))));
    else if (op === Op.Keep) put(store(a, get(FACTOR)));
    else if (op === Op.Less) put(less(a, mul(get(FACTOR), load(b))));
    else if (op === Op.LessProduct) put(less(a, mul(load(b), load(c))));
    else put(store(a, mul(load(a), load(b))));
  }
  return out;
}

/** e to the power of a double: 2 to a whole number times a series for the rest, good to the last place or so. */
function exponential(): Fn {
  const [x, n, r, r2] = [0, 1, 2, 3];
  const series = (terms: number[]): Code =>
    terms.reduceRight<Code>((sum, t) => (sum.length ? add(f64(t), mul(get(r2), sum)) : f64(t)), []);
  const over = (k: number): number => {
    let p = 1;
    for (let i = 2; i <= k; i++) p *= i;
    return 1 / p;
  };
  return {
    takes: 'double',
    gives: 'double',
    doubles: 3,
    ints: 0,
    body: [
      ...set(x, max(f64(-700), min(f64(700), get(x)))),
      ...set(n, nearest(mul(get(x), f64(Math.LOG2E)))),
      ...set(r, sub(sub(get(x), mul(get(n), f64(0.6931471803691238))), mul(get(n), f64(1.9082149292705877e-10)))),
      ...set(r2, mul(get(r), get(r))),
      ...mul(
        add(series([0, 2, 4, 6, 8, 10, 12].map(over)), mul(get(r), series([1, 3, 5, 7, 9, 11].map(over)))),
        power2(get(n)),
      ),
    ],
  };
}

/** The base-e logarithm of `v`, more or less: from how the double is written. Only for how far to let a guess go. */
const roughLog = (v: Code): Code => mul(sub(mul([...v, 0xbd, 0xb9], f64(2 ** -52)), f64(1023)), f64(Math.LN2));

/**
 * Makes the circuit's two functions: `reduce`, for a new length of step, and `stage`, which takes the most looks it
 * may have at the junctions and gives back how many it had, below 0 if that wasn't enough.
 */
export function kernel(
  plan: Plan,
): { memory: Float64Array; reduce: () => void; stage: (most: number) => number } | null {
  const { m, rhs, at, lates } = plan;
  const body: number[] = [];
  const looks: number[] = [];
  let out = body;
  const put = (...codes: Code[]): void => {
    for (const c of codes) for (const b of c) out.push(b);
  };
  const x = (n: number): Code => load(at.x + n);
  /** Into row `r`: a current `g` times the voltage at `c` flowing out of it. */
  const stamp = (r: number, c: number, spot: number, g: Code): void => {
    if (r >= m) return;
    if (c < m) put(plus(spot, g));
    else put(less(rhs + r, mul(g, x(c))));
  };

  for (let i = 0; i < m; i++) put(store(rhs + i, load(at.steadyB + i)));
  plan.sources.forEach((n, i) => n < m && put(plus(rhs + n, load(at.sI + i))));
  plan.caps.forEach(({ a, b }, i) => {
    if (a >= m && b >= m) return;
    put(set(U, mul(load(at.cG + i), load(at.r + i))));
    if (a < m) put(plus(rhs + a, get(U)));
    if (b < m) put(less(rhs + b, get(U)));
  });
  for (const { first, n, K, a, b } of plan.coils)
    for (let p = 0; p < n; p++) {
      put(set(U, f64(0)));
      for (let q = 0; q < n; q++) put(set(U, add(get(U), mul(load(at.keep + K + p * n + q), load(at.r + first + q)))));
      if (a[p] < m) put(less(rhs + a[p], get(U)));
      if (b[p] < m) put(plus(rhs + b[p], get(U)));
    }
  for (const b of sums(plan.forward)) out.push(b);
  lates.forEach((n, i) => put(store(at.lateB + i, load(rhs + n))));

  out = looks;
  lates.forEach((n, i) => put(store(rhs + n, load(at.lateB + i))));
  for (let i = plan.lateFrom; i < plan.lateTo; i++) put(store(i, load(at.lateA + i - plan.lateFrom)));
  put(set(GOOD, i32(1)));

  plan.diodes.forEach(({ a, b, curve, spot }, d) => {
    if (curve) {
      const { slope, volts, ohms } = curve;
      put(set(E, mul(load(at.dAmps + d), call(EXP, mul(sub(load(at.j + d), f64(volts)), f64(1 / slope))))));
      put(set(U, sub(get(E), load(at.dSat + d))));
      put(set(GF, add(mul(get(E), f64(1 / slope)), f64(plan.leak))));
      put(set(V, div(get(GF), add(f64(1), mul(get(GF), f64(ohms))))));
      put(set(P, sub(get(U), mul(get(V), add(load(at.j + d), mul(f64(ohms), get(U)))))));
    } else {
      // A valve's conductance and where it opens are kept where a diode's amps are.
      const [g, opens] = [load(at.dAmps + d), load(at.dSat + d)];
      const open = gt(load(at.j + d), opens);
      put(set(V, add(either(open, g, f64(0)), f64(plan.leak))));
      put(set(P, either(open, neg(mul(g, opens)), f64(0))));
    }
    put(store(at.jG + d, get(V)), store(at.jLine + d, get(P)));
    if (a < m) put(less(rhs + a, get(P)));
    if (b < m) put(plus(rhs + b, get(P)));
    stamp(a, a, spot[0], get(V));
    stamp(b, b, spot[1], get(V));
    stamp(a, b, spot[2], neg(get(V)));
    stamp(b, a, spot[3], neg(get(V)));
  });
  const nD = plan.diodes.length;
  plan.transistors.forEach(({ c, b, e, pnp, is, betaF, betaR, curve, spots: S }, q) => {
    const [f, r] = [nD + 2 * q, nD + 2 * q + 1];
    const each = f64(1 / curve.slope);
    const { slope, top } = curve;
    for (const [d, g, i] of [
      [f, GF, E],
      [r, GR, F],
    ]) {
      put(set(g, mul(f64(is / slope), call(EXP, mul(min(load(at.j + d), f64(top)), each)))));
      put(set(i, mul(get(g), add(f64(slope), max(f64(0), sub(load(at.j + d), f64(top)))))));
    }
    put(set(P, add(mul(get(GF), f64(1 / betaF)), f64(plan.leak))));
    put(set(Q, add(mul(get(GR), f64(1 / betaR)), f64(plan.leak))));
    put(store(at.jG + f, get(P)), store(at.jG + r, get(Q)));
    // The two junctions' lines, and the current across from collector to emitter.
    put(set(U, sub(mul(sub(get(E), f64(is)), f64(1 / betaF)), mul(get(P), load(at.j + f)))));
    put(set(V, sub(mul(sub(get(F), f64(is)), f64(1 / betaR)), mul(get(Q), load(at.j + r)))));
    put(store(at.jLine + f, get(U)), store(at.jLine + r, get(V)));
    const across = add(sub(sub(get(E), get(F)), mul(get(GF), load(at.j + f))), mul(get(GR), load(at.j + r)));
    put(set(S_, sub(across, get(V))), set(T, add(get(U), get(V))));
    const [ic, ib] = pnp ? [neg(get(S_)), neg(get(T))] : [get(S_), get(T)];
    if (c < m) put(less(rhs + c, ic));
    if (b < m) put(less(rhs + b, ib));
    if (e < m) put(plus(rhs + e, add(ic, ib)));
    stamp(c, c, S[0], add(get(GR), get(Q)));
    stamp(c, b, S[1], sub(sub(get(GF), get(GR)), get(Q)));
    stamp(c, e, S[2], neg(get(GF)));
    stamp(b, c, S[3], neg(get(Q)));
    stamp(b, b, S[4], add(get(P), get(Q)));
    stamp(b, e, S[5], neg(get(P)));
    stamp(e, c, S[6], neg(get(GR)));
    stamp(e, b, S[7], sub(sub(get(GR), get(GF)), get(P)));
    stamp(e, e, S[8], add(get(GF), get(P)));
  });

  const nW = plan.caps.length + plan.coils.reduce((s, c) => s + c.n, 0);
  /** Into V: what amplifier `i` would have its output at, with U between its inputs. */
  const wanted = (i: number): Code => {
    const { w, gain, slew } = plan.amps[i];
    const lim = at.aLim + i * LIMITS;
    const rate = div(mul(f64(w), get(U)), add(f64(1), mul(abs(get(U)), f64(w / slew))));
    const y = div(
      add(load(at.r + nW + i), mul(load(at.k), add(rate, mul(f64(w / gain), load(lim + 2))))),
      add(f64(1), mul(load(at.k), f64(w / gain))),
    );
    return set(V, max(load(lim), min(load(lim + 1), y)));
  };
  /** Into P what amplifier `i` would give with its output wanting V and at `is`, and into Q whether that's its limit. */
  const flowing = (i: number, is: Code): Code => {
    const lim = at.aLim + i * LIMITS;
    return [
      ...set(P, mul(mul(f64(plan.amps[i].g), load(lim + 5)), sub(get(V), is))),
      ...set(Q, either(gt(get(P), load(lim + 3)), f64(1), either(lt(get(P), neg(load(lim + 4))), f64(-1), f64(0)))),
    ];
  };
  plan.amps.forEach(({ p, m: minus, o, g, w, gain, slew, spots }, i) => {
    if (o >= m) return;
    const lim = at.aLim + i * LIMITS;
    const on = mul(f64(g), load(lim + 5));
    put(set(U, load(at.aIn + i)), wanted(i), flowing(i, load(at.aOut + i)));
    // From giving all it can to taking all it can, it goes by way of neither.
    put(set(Q, either(eq(mul(get(Q), load(at.aMode + i)), f64(-1)), f64(0), get(Q))));
    put(store(at.aMode + i, get(Q)));
    put(set(T, add(f64(1), mul(abs(get(U)), f64(w / slew)))));
    put(
      set(
        S_,
        either(
          or(le(get(V), load(lim)), ge(get(V), load(lim + 1))),
          f64(0),
          div(mul(load(at.k), f64(w)), mul(mul(get(T), get(T)), add(f64(1), mul(load(at.k), f64(w / gain))))),
        ),
      ),
    );
    put(store(at.aBeta + i, get(S_)), store(at.aAlpha + i, sub(get(V), mul(get(S_), get(U)))));
    // Giving all it can, its output is a current and nothing else.
    put(set(T, either(eq(get(Q), f64(0)), on, f64(0))));
    put(
      set(
        U,
        either(
          eq(get(Q), f64(0)),
          mul(get(T), load(at.aAlpha + i)),
          either(gt(get(Q), f64(0)), load(lim + 3), neg(load(lim + 4))),
        ),
      ),
    );
    put(plus(rhs + o, get(U)));
    stamp(o, o, spots[0], get(T));
    stamp(o, p, spots[1], neg(mul(get(T), get(S_))));
    stamp(o, minus, spots[2], mul(get(T), get(S_)));
  });

  for (const b of sums(plan.solveLate)) out.push(b);
  for (const n of lates) put(store(at.x + n, load(rhs + n)));

  /** How much of the way it goes at each look. */
  const share = either(ltInt(get(PASS), i32(plan.patience)), f64(1), f64(0.5));
  /** Moves junction `d` on to U, or as far towards it as it's let, and sees whether that was far. */
  const moveOn = (d: number, { slope, critical, silent, faint, top }: CurveOf): void => {
    put(set(V, load(at.j + d)), set(P, max(get(V), f64(critical))));
    put(
      iff(gt(sub(get(U), get(P)), f64(2 * slope)), [
        ...set(Q, add(get(P), mul(f64(slope), roughLog(add(f64(1), mul(sub(get(U), get(P)), f64(1 / slope))))))),
        ...set(U, either(gt(get(Q), f64(top)), get(U), get(Q))),
      ]),
    );
    put(set(Q, abs(sub(get(U), get(V)))), set(T, max(get(U), get(V))));
    const still = or(
      or(le(get(Q), f64(plan.still)), lt(get(T), f64(silent))),
      and(le(get(Q), f64(plan.stillFaint)), lt(get(T), f64(faint))),
    );
    put(iff(not(still), set(GOOD, i32(0))));
    put(store(at.j + d, add(get(V), mul(share, sub(get(U), get(V))))));
  };
  plan.diodes.forEach(({ a, b, curve }, d) => {
    put(set(E, sub(x(a), x(b))));
    put(set(F, add(load(at.jLine + d), mul(load(at.jG + d), get(E)))), store(at.jI + d, get(F)));
    if (curve) {
      put(set(U, sub(get(E), mul(f64(curve.ohms), get(F)))));
      moveOn(d, curve);
      return;
    }
    put(set(P, sub(get(E), load(at.dSat + d))), set(V, load(at.j + d)));
    const right = or(
      or(eq(load(at.dAmps + d), f64(0)), gt(mul(get(P), sub(get(V), load(at.dSat + d))), f64(0))),
      le(abs(get(P)), f64(plan.shut)),
    );
    put(iff(not(right), set(GOOD, i32(0))));
    put(store(at.j + d, add(get(V), mul(share, sub(get(E), get(V))))));
  });
  plan.transistors.forEach(({ c, b, e, pnp, curve }, q) => {
    [e, c].forEach((n, side) => {
      const d = nD + 2 * q + side;
      put(set(U, pnp ? sub(x(n), x(b)) : sub(x(b), x(n))));
      put(store(at.jI + d, add(load(at.jLine + d), mul(load(at.jG + d), get(U)))));
      moveOn(d, curve);
    });
  });
  plan.amps.forEach(({ p, m: minus, o }, i) => {
    put(set(U, sub(x(p), x(minus))), wanted(i), flowing(i, x(o)));
    const off = abs(sub(sub(get(V), load(at.aAlpha + i)), mul(load(at.aBeta + i), get(U))));
    const same = and(eq(get(Q), load(at.aMode + i)), le(off, f64(plan.still)));
    if (o < m) put(iff(not(same), set(GOOD, i32(0))));
    put(store(at.aIn + i, get(U)), store(at.aOut + i, x(o)));
  });
  put(set(PASS, addInt(get(PASS), i32(1))));

  out = body;
  if (lates.length) for (const b of loop(looks, and(not(get(GOOD)), ltInt(get(PASS), get(0))))) out.push(b);
  else put(set(GOOD, i32(1)));
  for (const b of sums(plan.back)) out.push(b);
  // Not a number is not below anything either.
  for (let i = 0; i < m; i++) put(store(at.x + i, load(rhs + i)), iff(not(lt(abs(x(i)), f64(1e9))), set(GOOD, i32(0))));
  plan.caps.forEach(({ a, b, farads }, i) =>
    put(store(at.fNew + i, mul(mul(load(at.cG + i), sub(sub(x(a), x(b)), load(at.r + i))), f64(1 / farads)))),
  );
  for (const { first, n, K, a, b } of plan.coils)
    for (let p = 0; p < n; p++) {
      put(set(U, f64(0)));
      for (let q = 0; q < n; q++)
        put(
          set(
            U,
            add(
              add(get(U), mul(load(at.keep + K + p * n + q), load(at.r + first + q))),
              mul(load(at.K + K + p * n + q), sub(x(a[q]), x(b[q]))),
            ),
          ),
        );
      put(store(at.fNew + first + p, div(sub(get(U), load(at.r + first + p)), load(at.k))));
    }
  plan.amps.forEach(({ p, m: minus }, i) => {
    put(set(U, sub(x(p), x(minus))), wanted(i));
    put(
      store(at.fNew + nW + i, mul(load(at.aLim + i * LIMITS + 5), div(sub(get(V), load(at.r + nW + i)), load(at.k)))),
    );
  });
  // Passes, or less them: a whole number either way.
  put(get(PASS), [0x41, 0], get(PASS), [0x6b], get(GOOD), [0x1b]);

  const stage: Fn = { takes: 'int', gives: 'int', doubles: DOUBLES, ints: 2, body };
  const reduce: Fn = {
    takes: 'int',
    gives: 'int',
    doubles: 1,
    ints: 0,
    body: [...sums(plan.reduce), ...i32(0)],
  };
  const made = assemble([exponential(), stage, reduce], plan.doubles);
  if (!made) return null;
  return { memory: made.memory, stage: made.run[1], reduce: () => void made.run[2](0) };
}
