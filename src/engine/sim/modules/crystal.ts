// A quartz crystal. By itself it does nothing; between a chip's two crystal pins it sets how fast that goes, which the
// chip asks the circuit (`ChipIO.clockOf`). Its frequency is the part's value (`speedOf`).

import type { ChipModel } from '../chips';

export const CRYSTAL_MODEL: ChipModel = {
  family: 'HC',
  vcc: 0,
  gnd: 0,
  passive: true,
  inputs: [],
  outputs: [],
  eval() {},
};
