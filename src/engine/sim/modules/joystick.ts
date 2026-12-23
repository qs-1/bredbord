// A KY-023 joystick: two 10 kΩ potentiometers from +5V to GND that the stick turns, one across and one up and down,
// and a switch from SW to GND that pushing it straight down closes.

import type { ChipModel } from '../chips';
import { Around } from './around';
import type { ModuleState } from './index';

const [GND, VCC, VRX, VRY, SW] = [1, 2, 3, 4, 5];
const OHMS = 10e3;
/** Neither track quite reaches its end, and let go of, the stick rests a little off the middle, as they all do. */
const END = 0.002;
const REST = { x: 0.006, y: -0.009 };
const CONTACT = 1 / 0.1;

/** What pressing the stick is called, among the controls. */
export const STICK = 'stick';

class Joystick implements ModuleState {
  readonly around = new Around('joystick-ky023');
  x = 0;
  y = 0;
  down = false;

  says(): string {
    const { x, y } = this;
    const way = [y < 0 ? 'up' : y > 0 ? 'down' : '', x < 0 ? 'left' : x > 0 ? 'right' : '']
      .filter(Boolean)
      .join(' and ');
    const how = way ? `Pushed ${way}` : 'In the middle';
    return this.down ? `${how}, pressed` : how;
  }
}

export const JOYSTICK_MODEL: ChipModel = {
  family: 'HC',
  vcc: 0,
  gnd: 0,
  passive: true,
  inputs: [],
  outputs: [],
  joins: [
    [VCC, VRX],
    [VRX, GND],
    [VCC, VRY],
    [VRY, GND],
    [SW, GND],
  ],
  init: () => ({ module: new Joystick() }),
  eval(io, s) {
    const m = s.module as Joystick;
    ({ x: m.x, y: m.y } = m.around.of(io) as { x: number; y: number });
    m.down = !!io.pressed?.(STICK);
    // To the left and up is towards 0 V, held with its pins at the left.
    [m.x / 100 + REST.x, m.y / 100 + REST.y].forEach((way, axis) => {
      const share = Math.min(1 - END, Math.max(END, (way + 1) / 2));
      io.join!(2 * axis, 1 / (OHMS * (1 - share)));
      io.join!(2 * axis + 1, 1 / (OHMS * share));
    });
    io.join!(4, m.down ? CONTACT : 0);
  },
};
