// The circuits lessons start from: half a breadboard, with a power module on its end.

import type { CircuitDoc, HoleRef, PartDoc, WireColor } from '../engine/circuit';

type StartPart = [def: string, holes: string, more?: Partial<Pick<PartDoc, 'value' | 'state' | 'source'>>];
type StartWire = [a: string, b: string, color: WireColor];

const at = (hole: string): HoleRef => ({ board: 'b1', hole });

export function start(parts: StartPart[] = [], wires: StartWire[] = [], power = true): CircuitDoc {
  const all: StartPart[] = [...(power ? ([['power', 'T+1 T-1 B+1 B-1']] as StartPart[]) : []), ...parts];
  return {
    version: 1,
    boards: [{ id: 'b1', type: 'bb400', x: 0, z: 0 }],
    parts: all.map(([def, holes, more], i) => ({ id: `p${i + 2}`, def, pins: holes.split(' ').map(at), ...more })),
    wires: wires.map(([a, b, color], i) => ({ id: `w${all.length + i + 2}`, a: at(a), b: at(b), color })),
    nextId: all.length + wires.length + 2,
  };
}
