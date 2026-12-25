// One of each kind of thing a circuit is drawn with. Its shaders are compiled from this while the desk is
// idle (see boot.ts): without it an empty desk stands still for a second or two when a big circuit arrives.

import * as THREE from 'three';
import { BOARD_HEIGHT as H } from '../engine/breadboard';
import { pinCount, PARTS } from '../engine/parts';
import { InstanceBatcher } from './batcher';
import { boardPiece } from './board';
import { burntPieces } from './burnt';
import { partPieces } from './components';
import { Glow } from './glow';
import { LED_HEX } from './materials';
import { Smoke } from './smoke';
import { WireLayer } from './wires';

/** Between them these have every material parts are made of. */
const KINDS = ['74LS00', 'led-red', 'resistor', 'cap-ceramic', 'cap-electrolytic', 'button', '7seg-cc', 'power'];
const PITCH = 2.54;

/** Never put on the desk: it's only for `View.precompile`. */
export function sample(): THREE.Group {
  const at = (col: number, row: number): THREE.Vector3 => new THREE.Vector3(col * PITCH, H, row * PITCH);
  const batcher = new InstanceBatcher();
  batcher.rebuild([
    boardPiece('bb830', 0, 0),
    ...KINDS.flatMap((id) => {
      const def = PARTS[id];
      const half = Math.ceil(pinCount(def) / 2);
      // Two rows of pins, counted round as a chip's are; a part with two legs has them side by side.
      const pins = Array.from({ length: pinCount(def) }, (_, i) =>
        half === 1 ? at(i, 0) : i < half ? at(i, 0) : at(2 * half - 1 - i, -3),
      );
      const pieces = partPieces(def, pins);
      // A chip with a hole burnt in it: the soot round that is drawn in a way of its own.
      const burnt = def.kind === 'dip' ? [{ by: 'amps', at: 1, made: 1 } as const] : undefined;
      return burntPieces(def, burnt, pieces, pieces, pins);
    }),
  ]);
  const wires = new WireLayer();
  wires.update(
    [{ id: 'w', a: { board: 'a', hole: '' }, b: { board: 'b', hole: '' }, color: 'red' }],
    (r) => at(r.board === 'a' ? 0 : 8, 0),
    [],
  );
  const glow = new Glow(false);
  const light = { matrix: new THREE.Matrix4(), color: LED_HEX.red, level: 1, center: at(0, 0) };
  glow.update([
    { kind: 'led', size: 5, ...light },
    { kind: 'segment', segment: 0, ...light },
  ]);
  const smoke = new Smoke();
  smoke.mesh.visible = true;
  const group = new THREE.Group();
  group.add(batcher.group, wires.group, glow.group, smoke.mesh);
  return group;
}
