// The 0.96" OLED module, to its maker's drawing: a glass nearly as wide as its blue board, lit over its upper part, and
// its film folded round the board's lower edge, where a piece is cut out for it.

import * as THREE from 'three';
import { OLED_H, OLED_W, type Ssd1306 } from '../../engine/sim/modules/ssd1306';
import { block, mergeGeometries } from '../solids';
import { rounds } from './smd';
import { board, boardRooms, PCB_TOP, pinX, plain, screen, SPACER, type BoardSpec, type ModuleModel } from './kit';

const NAMES = ['GND', 'VCC', 'SCL', 'SDA'];
const EDGE = { x: 13.65, z0: -1.65, z1: 25.65 };
const HOLES = [-10.35, 10.35].flatMap((x) => [0.4, 23.6].map((z) => [x, z] as const));
/** The piece cut out of its lower edge. */
const CUT = { x: 6.35, z: EDGE.z1 - 1.6, round: 0.5 };

function outline(): THREE.Shape {
  const { x, z0, z1 } = EDGE;
  const r = 2.6;
  const s = new THREE.Shape();
  s.moveTo(-x + r, -z0);
  s.lineTo(x - r, -z0).quadraticCurveTo(x, -z0, x, -z0 - r);
  s.lineTo(x, -z1 + r).quadraticCurveTo(x, -z1, x - r, -z1);
  s.lineTo(CUT.x, -z1).lineTo(CUT.x, -CUT.z - CUT.round);
  s.quadraticCurveTo(CUT.x, -CUT.z, CUT.x - CUT.round, -CUT.z);
  s.lineTo(-CUT.x + CUT.round, -CUT.z).quadraticCurveTo(-CUT.x, -CUT.z, -CUT.x, -CUT.z - CUT.round);
  s.lineTo(-CUT.x, -z1).lineTo(-x + r, -z1);
  s.quadraticCurveTo(-x, -z1, -x, -z1 + r);
  s.lineTo(-x, -z0 - r).quadraticCurveTo(-x, -z0, -x + r, -z0);
  for (const [hx, hz] of HOLES) s.holes.push(new THREE.Path().absellipse(hx, -hz, 1.25, 1.25, 0, Math.PI * 2));
  return s;
}

const SPEC: BoardSpec = {
  x0: -EDGE.x,
  x1: EDGE.x,
  z0: EDGE.z0,
  z1: EDGE.z1,
  color: 'cobalt',
  pins: NAMES,
  names: 'none',
  hole: 2.5,
  holes: HOLES,
  shape: outline,
  print(p) {
    const at = NAMES.map((name, i) => ({ name, x: pinX(i, NAMES.length) }));
    rounds(p, '#c9ccd1', 0.92, ...at.slice(1).map(({ x }) => [x, 0] as const));
    p.g.fillStyle = '#c9ccd1';
    p.g.fillRect(p.x(at[0].x - 0.86), p.z(-0.86), p.mm(1.72), p.mm(1.72));
    for (const { name, x } of at) p.text(name, x, 1.42, 0.8);
    p.outline(-13.45, GLASS.z0 - 0.1, 13.45, LEDGE.z1 + 0.1, 0.14);
  },
};
/**
 * The glass over the dots, and the lower one that reaches out from under it to the film. They're 0.5 mm thinner than on
 * a real one, for the names of the pins to be seen past them.
 */
const GLASS = { width: 26.7, z0: 2.37, z1: 17.85, height: 0.85 };
const LEDGE = { z1: 21.63, height: 0.5 };
/** The part of it that lights, towards the header. */
const LIT = { width: 21.74, depth: 10.86, z: GLASS.z0 + 2.44 + 10.86 / 2 };
const TOP = PCB_TOP + GLASS.height;
/** The tape over the film: as wide as the film's root on the glass, and narrower where they go round the edge. */
const TAPE = { wide: 7.1, z0: 17.95, narrow: 5, end: 25.6 };

const box = (x: number, y0: number, y1: number, z0: number, z1: number): THREE.BufferGeometry =>
  block(2 * x, y1 - y0, z1 - z0, 0, (y0 + y1) / 2, (z0 + z1) / 2);

/** The light of its dots: the white ones, which lean to blue. */
const DOT = [214, 236, 255];

export const OLED: ModuleModel = {
  shapes: [
    ...board(SPEC),
    {
      // Clear at its edges, where the board shows through.
      name: 'glass',
      material: plain(0x173a48, 0.1, 0.2),
      geometry: () => box(GLASS.width / 2, PCB_TOP, TOP, GLASS.z0, GLASS.z1),
    },
    {
      name: 'dark',
      material: plain(0x07080b, 0.1, 0.2),
      geometry: () =>
        mergeGeometries([
          box(GLASS.width / 2 - 0.55, TOP, TOP + 0.02, GLASS.z0 + 0.7, GLASS.z1 - 0.05),
          // The lower glass, where its driver sits.
          box(GLASS.width / 2, PCB_TOP, PCB_TOP + LEDGE.height, GLASS.z1 - 0.1, LEDGE.z1),
        ])!,
    },
    {
      // The dots with nothing on them.
      name: 'dots',
      material: plain(0x15151c, 0.16, 0.2),
      geometry: () => box(LIT.width / 2, TOP + 0.02, TOP + 0.03, LIT.z - LIT.depth / 2, LIT.z + LIT.depth / 2),
    },
    {
      name: 'tape',
      material: plain(0x222326, 0.7),
      geometry: () => {
        const up = PCB_TOP + LEDGE.height;
        return mergeGeometries([
          box(TAPE.wide, up, up + 0.2, TAPE.z0, LEDGE.z1 + 0.1),
          box(TAPE.narrow, up, up + 0.2, LEDGE.z1 + 0.1, TAPE.end),
          box(TAPE.narrow, SPACER - 0.3, up + 0.2, TAPE.end - 0.1, TAPE.end + 0.05),
        ])!;
      },
    },
    {
      name: 'film',
      material: plain(0xd08a1c, 0.4),
      geometry: () => {
        const up = PCB_TOP + LEDGE.height;
        const { wide, narrow, end } = TAPE;
        // Its two shoulders, either side of the tape, that go down through the cut in the board.
        const s = new THREE.Shape();
        s.moveTo(-wide, -LEDGE.z1 - 0.05).lineTo(wide, -LEDGE.z1 - 0.05);
        for (const [x, z] of [
          [narrow + 1, LEDGE.z1 + 0.9],
          [narrow + 1, end - 1.5],
          [wide, end - 0.7],
          [wide, end - 0.1],
          [-wide, end - 0.1],
          [-wide, end - 0.7],
          [-narrow - 1, end - 1.5],
          [-narrow - 1, LEDGE.z1 + 0.9],
        ])
          s.lineTo(x, -z);
        s.closePath();
        return mergeGeometries([
          new THREE.ExtrudeGeometry(s, { depth: 0.1, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(0, up, 0),
          box(CUT.x - 0.1, SPACER - 0.2, up + 0.1, end - 0.14, end - 0.04),
        ])!;
      },
    },
  ],
  rooms: boardRooms(SPEC, TOP + 0.3),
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
