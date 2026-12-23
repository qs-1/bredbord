// The 0.96" OLED module: a glass nearly as wide as its blue board, lit over its upper part, its flex folded round
// the board's lower edge.

import { OLED_H, OLED_W, type Ssd1306 } from '../../engine/sim/modules/ssd1306';
import { block, mergeGeometries } from '../solids';
import { board, boardRooms, PCB, PCB_TOP, plain, screen, SPACER, type BoardSpec, type ModuleModel } from './kit';

const SPEC: BoardSpec = {
  x0: -13.65,
  x1: 13.65,
  z0: -1.7,
  z1: 26.1,
  color: 'blue',
  pins: ['GND', 'VCC', 'SCL', 'SDA'],
  corner: 1.2,
  hole: 2.4,
  holes: [
    [-11.6, 0.3],
    [11.6, 0.3],
    [-11.6, 24.1],
    [11.6, 24.1],
  ],
};
const GLASS = { width: 26.7, depth: 19.3, height: 1.5, z: 3.1 + 19.3 / 2 };
/** The part of it that lights, towards the header. */
const LIT = { width: 21.74, depth: 10.86, z: 3.1 + 2.1 + 10.86 / 2 };
const TOP = PCB_TOP + GLASS.height;
const FLEX = { width: 12.5, z: GLASS.z + GLASS.depth / 2 };

/** The light of its dots: the white ones, which lean to blue. */
const DOT = [214, 236, 255];

export const OLED: ModuleModel = {
  shapes: [
    ...board(SPEC),
    {
      name: 'glass',
      material: plain(0x0a0b10, 0.08, 0.2),
      geometry: () => block(GLASS.width, GLASS.height, GLASS.depth, 0, PCB_TOP + GLASS.height / 2, GLASS.z),
    },
    {
      // The strip along the bottom of the glass where its driver sits, under the black tape round the edge.
      name: 'tape',
      material: plain(0x17181b, 0.6),
      geometry: () => block(GLASS.width, 0.06, 4.4, 0, TOP + 0.03, GLASS.z + GLASS.depth / 2 - 2.2),
    },
    {
      name: 'flex',
      material: plain(0xb06a1e, 0.45),
      geometry: () =>
        mergeGeometries([
          block(FLEX.width, 0.16, 26.35 - FLEX.z, 0, PCB_TOP + 0.5, (FLEX.z + 26.35) / 2),
          block(FLEX.width, PCB + 0.9, 0.16, 0, SPACER + PCB / 2, 26.35),
        ])!,
    },
  ],
  rooms: boardRooms(SPEC, TOP + 0.1),
  live: () =>
    screen({
      w: OLED_W,
      h: OLED_H,
      width: LIT.width,
      depth: LIT.depth,
      at: [0, TOP + 0.05, LIT.z],
      seq: ({ state }) => {
        const oled = state as Ssd1306 | null;
        return oled && oled.glow > 0 ? `${oled.seq}` : null;
      },
      draw({ state }, rgba) {
        const oled = state as Ssd1306;
        for (let y = 0, o = 0; y < OLED_H; y++)
          for (let x = 0; x < OLED_W; x++, o += 4) {
            const lit = oled.lit(x, y) ? 1 : 0;
            for (let c = 0; c < 3; c++) rgba[o + c] = lit * DOT[c];
            rgba[o + 3] = 255;
          }
        return oled.glow;
      },
    }),
};
