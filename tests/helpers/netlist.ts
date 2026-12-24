// Circuits from a list of what's joined to what, with every part on a board of its own: for tests of what a circuit
// does, where nobody cares how it's laid out.

import { createDoc, type CircuitDoc, type HoleRef, type PartDoc } from '../../src/engine/circuit';
import { dipPinHoles, PARTS, type DipDef } from '../../src/engine/parts';
import { sameStrip } from './bench';

export type Fit = string | ({ def: string } & Partial<PartDoc>);

/**
 * `parts` by id: a part's kind, or that and what else it's to have. `nets` by name: the pins on each, as `id.pin`
 * with the pin's name or number. The nets `+` and `-` have 5 V and ground.
 */
export function netlist(parts: Record<string, Fit>, nets: Record<string, readonly string[]>): CircuitDoc {
  const doc = createDoc();
  doc.boards = [];
  const strips = new Map<string, HoleRef[]>();
  const add = (id: string, fit: Fit): void => {
    const { def: kind, ...extra } = typeof fit === 'string' ? { def: fit } : fit;
    const def = PARTS[kind];
    const board = `on-${id}`;
    doc.boards.push({ id: board, type: 'bb830', x: doc.boards.length * 80, z: 0 } as CircuitDoc['boards'][number]);
    const across = def.kind === 'module' ? def.across : undefined;
    const dip = across && dipPinHoles({ pins: across.pins, wide: across.wide } as DipDef, 0, false);
    const holes =
      def.kind === 'dip'
        ? dipPinHoles(def, 0, false).map((p) => `${p.row}${p.col + 1}`)
        : def.kind === 'power'
          ? ['T+1', 'T-1', 'B+1', 'B-1']
          : dip
            ? across.legs.map((leg) => `${dip[leg - 1].row}${dip[leg - 1].col + 1}`)
            : Array.from({ length: 'pinNames' in def ? def.pinNames.length : 3 }, (_, i) => `c${1 + i * 2}`);
    const two = ['resistor', 'capacitor', 'inductor', 'led'].includes(def.kind);
    const legs = two ? 2 : holes.length;
    const pins = holes.slice(0, legs).map((hole) => ({ board, hole }));
    doc.parts.push({ id, def: kind, pins, ...extra });
    strips.set(
      id,
      pins.map((pin) => (def.kind === 'power' ? pin : { board, hole: sameStrip(pin.hole) })),
    );
  };
  add('pwr', { def: 'power', state: 1 });
  for (const [id, fit] of Object.entries(parts)) add(id, fit);
  /** The hole beside a part's pin. */
  const at = (name: string): HoleRef => {
    const [id, pin] = name.split('.');
    const part = doc.parts.find((p) => p.id === id);
    if (!part) throw new Error(`No part ${id}`);
    const def = PARTS[part.def];
    const names = 'pinNames' in def ? def.pinNames : [];
    const k = /^\d+$/.test(pin) && !names.includes(pin) ? Number(pin) - 1 : names.indexOf(pin);
    const hole = strips.get(id)![k];
    if (!hole) throw new Error(`No pin ${name}`);
    return hole;
  };
  let n = 0;
  for (const [name, pins] of Object.entries(nets)) {
    const ends = pins.map(at);
    if (name === '+') ends.unshift({ board: 'on-pwr', hole: 'T+2' });
    if (name === '-') ends.unshift({ board: 'on-pwr', hole: 'T-2' });
    for (let i = 1; i < ends.length; i++) doc.wires.push({ id: `w${n++}`, a: ends[0], b: ends[i], color: 'red' });
  }
  return doc;
}

/** Where to look at a pin, for a voltage or a probe. */
export function pinAt(doc: CircuitDoc, id: string, pin: number): HoleRef {
  return doc.parts.find((p) => p.id === id)!.pins[pin - 1];
}
