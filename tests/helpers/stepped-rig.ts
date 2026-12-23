import type { Element } from './reference';
import { Stepped, THERMAL, type TransistorModel } from '../../src/engine/sim/stepped/stepped';

export const Q: TransistorModel = { pnp: false, is: 6.734e-15, betaF: 150, betaR: 3 };
/** The usual 1N4148: 2.52 nA, 1.752 times the thermal voltage. */
export const D = { is: 2.52e-9, slope: 1.752 * THERMAL };

export const sine = (amp: number, hz = 1000, dc = 0) => ({ dc, amp, omega: 2 * Math.PI * hz, lambda: 0, from: 0 });
export const steady = (dc: number) => ({ dc, amp: 0, omega: 0, lambda: 0, from: 0 });

/** A circuit said once for both solvers. Net 0 is 0 V, as in the reference; the stepped one has it last. */
export function rig(nets: number, els: Element[], waves: ReturnType<typeof sine>[], compile = true): Stepped {
  const m = nets - 1;
  const at = (n: number): number => (n ? n - 1 : m);
  const s = new Stepped(m, [0], compile);
  let w = 0;
  for (const e of els) if (e.k === 'd') s.diode(at(e.a), at(e.b), { amps: e.is, volts: 0, slope: e.slope, ohms: 0 });
  for (const e of els) {
    if (e.k === 'r') s.conductance(at(e.a), at(e.b), 1 / e.ohms);
    else if (e.k === 'v') s.source(at(e.a), 1 / e.ohms, waves[w++]);
    else if (e.k === 'c') s.capacitor(at(e.a), at(e.b), e.farads);
    else if (e.k === 'q') s.transistor(at(e.c), at(e.b), at(e.e), { ...Q, is: e.is, betaF: e.bf, betaR: e.br });
  }
  s.begin(0);
  return s;
}

/** Runs it on, reading net `n` (0 the first to be worked out) every `every` seconds from `from` to `to`. */
export function readings(s: Stepped, n: number, from: number, to: number, every: number): number[] {
  const out: number[] = [];
  for (let k = 1; k * every <= to + every / 2; k++) {
    const t = k * every;
    while (s.front < t) s.ahead(s.front);
    if (t < from - every / 2) continue;
    s.read(t);
    out.push(s.volts[n]);
  }
  return out;
}

/** One transistor amplifier: 33k and 10k to its base, 2.2k and 470 ohms, on 5 V. Nets: supply, in, b, c, e. */
export function amplifier(
  amp: number,
  bypass = true,
): { nets: number; els: Element[]; waves: ReturnType<typeof sine>[]; out: number } {
  const [V, IN, B, C, E] = [1, 2, 3, 4, 5];
  const els: Element[] = [
    { k: 'v', a: V, ohms: 0.01, at: () => 5 },
    { k: 'v', a: IN, ohms: 50, at: (t) => amp * Math.sin(2000 * Math.PI * t) },
    { k: 'r', a: V, b: B, ohms: 33e3 },
    { k: 'r', a: B, b: 0, ohms: 10e3 },
    { k: 'r', a: V, b: C, ohms: 2200 },
    { k: 'r', a: E, b: 0, ohms: 470 },
    { k: 'c', a: IN, b: B, farads: 1e-6 },
    { k: 'q', c: C, b: B, e: E, is: Q.is, bf: Q.betaF, br: Q.betaR },
  ];
  if (bypass) els.push({ k: 'c', a: E, b: 0, farads: 100e-6 });
  return { nets: 6, els, waves: [steady(5), sine(amp)], out: C };
}

/** The silicon fuzz face, on 9 V: two transistors driven a long way past what they can follow. */
export function fuzzFace(amp: number): ReturnType<typeof amplifier> {
  const els: Element[] = [
    { k: 'v', a: 1, ohms: 0.01, at: () => 9 },
    { k: 'v', a: 2, ohms: 50, at: (t) => amp * Math.sin(2000 * Math.PI * t) },
    { k: 'r', a: 1, b: 4, ohms: 33e3 },
    { k: 'r', a: 3, b: 6, ohms: 100e3 },
    { k: 'r', a: 1, b: 7, ohms: 470 },
    { k: 'r', a: 7, b: 5, ohms: 8200 },
    { k: 'r', a: 6, b: 0, ohms: 1000 },
    { k: 'c', a: 2, b: 3, farads: 2.2e-6 },
    { k: 'c', a: 6, b: 0, farads: 22e-6 },
    { k: 'q', c: 4, b: 3, e: 0, is: Q.is, bf: Q.betaF, br: Q.betaR },
    { k: 'q', c: 5, b: 4, e: 6, is: Q.is, bf: Q.betaF, br: Q.betaR },
  ];
  return { nets: 8, els, waves: [steady(9), sine(amp)], out: 5 };
}

/** `n` transistor stages one after another, each losing about what it gains. */
export function stages(n: number, amp: number): ReturnType<typeof amplifier> {
  const els: Element[] = [
    { k: 'v', a: 1, ohms: 0.01, at: () => 5 },
    { k: 'v', a: 2, ohms: 50, at: (t) => amp * Math.sin(2000 * Math.PI * t) },
  ];
  let [from, next] = [2, 3];
  for (let k = 0; k < n; k++) {
    let j = from;
    if (k) els.push({ k: 'r', a: from, b: (j = next++), ohms: 33e3 });
    const [b, c, e] = [next++, next++, next++];
    els.push({ k: 'c', a: j, b, farads: 10e-6 });
    els.push({ k: 'r', a: 1, b, ohms: 33e3 }, { k: 'r', a: b, b: 0, ohms: 10e3 });
    els.push({ k: 'r', a: 1, b: c, ohms: 2200 }, { k: 'r', a: e, b: 0, ohms: 470 });
    els.push({ k: 'q', c, b, e, is: Q.is, bf: Q.betaF, br: Q.betaR });
    from = c;
  }
  return { nets: next, els, waves: [steady(5), sine(amp)], out: from };
}
