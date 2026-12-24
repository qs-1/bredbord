// What gives a circuit its power, and the voltage each net it's wired to is held at. A source only says how far
// apart its own terminals are: two bench supplies with one's + on the other's − make 24 V, or +12 V and −12 V,
// and where 0 V is among them comes from what else is wired there.

import type { CircuitDoc, HoleRef, Id, PartDoc } from './circuit';
import type { Connectivity } from './netlist';
import { PARTS, PICO_POWER, powerSideVolts } from './parts';
import { USB_SERIAL_PIN } from './sim/modules/usb-serial';
import { NANO_POWER } from './sim/nano';

/** What a Nano's 5V and 3V3 pins, and a Pico's VBUS and 3V3, are held at. */
export const BOARD_VOLTS = { v5: 5, v3: 3.3 } as const;

export interface Source {
  id: Id;
  kind: 'power' | 'nano' | 'pico' | 'serial' | 'supply' | 'generator';
  /** Each hole it holds, and at what, volts above its own ground. */
  holds: readonly { at: HoleRef; volts: number }[];
}

/** Everything in a circuit that gives power, `on` saying which parts count. */
export function sourcesOf(doc: CircuitDoc, conn: Connectivity, on: (part: PartDoc) => boolean): Source[] {
  const out: Source[] = [];
  for (const part of doc.parts) {
    const kind = part.def === 'usb-serial' ? 'serial' : PARTS[part.def]?.kind;
    if (kind !== 'power' && kind !== 'nano' && kind !== 'pico' && kind !== 'serial') continue;
    if (part.unplugged || !on(part)) continue;
    const { pins } = part;
    if (pins.some((ref) => conn.netOf(ref) < 0)) continue;
    const pin = (n: number, volts: number): Source['holds'][number] => ({ at: pins[n - 1], volts });
    const holds =
      kind === 'nano'
        ? [
            pin(NANO_POWER.v5, BOARD_VOLTS.v5),
            pin(NANO_POWER.v3, BOARD_VOLTS.v3),
            ...NANO_POWER.gnd.map((n) => pin(n, 0)),
          ]
        : kind === 'pico'
          ? [
              pin(PICO_POWER.vbus, BOARD_VOLTS.v5),
              pin(PICO_POWER.v3, BOARD_VOLTS.v3),
              ...PICO_POWER.gnd.map((n) => pin(n, 0)),
            ]
          : kind === 'serial'
            ? [pin(USB_SERIAL_PIN.vcc, BOARD_VOLTS.v5), pin(USB_SERIAL_PIN.gnd, 0)]
            : // Each side's jumper picks what its + rail gets, or leaves it unconnected; − is always ground.
              ([0, 1] as const).flatMap((side) => {
                const volts = powerSideVolts(part.state, side);
                return [...(volts === null ? [] : [pin(2 * side + 1, volts)]), pin(2 * side + 2, 0)];
              });
    out.push({ id: part.id, kind, holds });
  }
  for (const s of doc.supplies ?? []) {
    const plus = { board: s.id, hole: '+' };
    const minus = { board: s.id, hole: '-' };
    // One only counts once both its terminals are wired to something.
    if (s.off || conn.members(plus).length < 2 || conn.members(minus).length < 2) continue;
    // Leads joined: a real one just sits at its current limit with nothing across it.
    const joined = conn.netOf(plus) === conn.netOf(minus);
    out.push({
      id: s.id,
      kind: 'supply',
      holds: joined
        ? [{ at: minus, volts: 0 }]
        : [
            { at: minus, volts: 0 },
            { at: plus, volts: s.volts },
          ],
    });
  }
  // A signal generator's wave is above whatever its GND is wired to, which without anything else there is 0 V.
  for (const g of doc.generators ?? []) {
    const [ground, signal] = ['GND', 'OUT'].map((hole) => ({ board: g.id, hole }));
    if (g.off || conn.members(ground).length < 2 || conn.members(signal).length < 2) continue;
    out.push({ id: g.id, kind: 'generator', holds: [{ at: ground, volts: 0 }] });
  }
  return out;
}

export interface Levels {
  /** Volts on each net a source holds, by the connectivity's number for it. */
  volts: Map<number, number>;
  /** A source at odds with itself or with those before it, which is a short circuit. */
  clash: Source | null;
}

/**
 * The voltage of every net the sources hold. 0 V is a board's ground if there's one among those wired together;
 * without one it's where two supplies meet, if anything else is on there too, as with +12 V and −12 V; or else
 * the lowest there is.
 */
export function levelsOf(sources: readonly Source[], doc: CircuitDoc, conn: Connectivity): Levels {
  // Each net's volts above another it's held against, on the way to the one that stands for all of them.
  const up = new Map<number, { to: number; volts: number }>();
  const above = (n: number): { root: number; volts: number } => {
    let volts = 0;
    for (let step = up.get(n); step; step = up.get(n)) {
      volts += step.volts;
      n = step.to;
    }
    return { root: n, volts };
  };
  const nets = new Set<number>();
  let clash: Source | null = null;
  for (const source of sources) {
    const held = source.holds.map(({ at, volts }) => ({ n: conn.netOf(at), volts }));
    const base = held[0];
    for (const { n, volts } of held) {
      nets.add(n);
      const [a, b] = [above(n), above(base.n)];
      const apart = volts - base.volts;
      if (a.root !== b.root) up.set(a.root, { to: b.root, volts: b.volts + apart - a.volts });
      else if (Math.abs(a.volts - b.volts - apart) > 1e-6) clash ??= source;
    }
  }
  const users = new Set(doc.parts.flatMap((p) => p.pins.map((ref) => conn.netOf(ref))));
  /** Where 0 V is in each lot of nets held together, by its root, and how good a reason there is for it. */
  const zero = new Map<number, { volts: number; why: number }>();
  const ground = (n: number, why: number): void => {
    const { root, volts } = above(n);
    const best = zero.get(root);
    if (!best || why > best.why || (why === best.why && why < 3 && volts < best.volts)) zero.set(root, { volts, why });
  };
  const ends = (kind: number): Set<number> =>
    new Set(sources.flatMap((s) => (s.kind === 'supply' && s.holds[kind] ? [conn.netOf(s.holds[kind].at)] : [])));
  const [minuses, pluses] = [ends(0), ends(1)];
  for (const n of nets) ground(n, minuses.has(n) && pluses.has(n) && users.has(n) ? 2 : 1);
  for (const s of sources) {
    if (s.kind === 'supply' || s.kind === 'generator') continue;
    const at = s.holds.find((h) => h.volts === 0);
    if (at) ground(conn.netOf(at.at), 3);
  }
  const volts = new Map<number, number>();
  for (const n of nets) {
    const { root, volts: v } = above(n);
    // Sums of tenths come out a hair off.
    volts.set(n, Math.round((v - zero.get(root)!.volts) * 1e9) / 1e9);
  }
  return { volts, clash };
}
