// The 16 × 2 LCD with its I2C board: the same LCD as the plain one (lcd-model.ts), its row of 16 pins in the end of
// a black board that carries a PCF8574, a trimmer for the contrast and the backlight's jumper.
//
// Sold, that board is usually folded away behind the screen with its four pins out at the side, where nobody could
// plug it in and read it as well. Here it's soldered the other way out, so it lies flat in front of you with its
// pins in the breadboard, and the screen reaches out from it.

import * as THREE from 'three';
import type { Lcd1602I2c } from '../../engine/sim/modules/lcd1602-i2c';
import { grounded } from '../grounding';
import { LCD, LCD_CENTER, LCD_PARTS, LCD_PCB_COLOR, LCD_SCREEN } from '../lcd-model';
import { glassLights, LcdGlass } from '../lcd-screen';
import { epoxyMaterial } from '../materials';
import { block, mergeGeometries } from '../solids';
import { canvas2d, toTexture } from '../textures';
import { once, PCB_TOP, pinX, type BoardSpec, type Live, type ModuleModel, type Room, type Shape } from './kit';
import {
  capacitor,
  chip,
  lamp,
  led,
  letters,
  moved,
  pads,
  populated,
  resistor,
  row,
  together,
  tracks,
  type Smd,
} from './smd';

const PINS = ['GND', 'VCC', 'SDA', 'SCL'];

/** The black board, from the middle of its own four pins. */
const SPEC: BoardSpec = {
  x0: -6.6,
  x1: 35.1,
  z0: -1.7,
  z1: 17.3,
  color: 'black',
  pins: PINS,
  names: 'none',
  corner: 0.4,
  print(p) {
    tracks(
      p,
      '#2b2e33',
      0.3,
      [
        [pinX(2, 4), 0],
        [pinX(2, 4), 3.4],
        [2.6, 4.4],
        [7, 4.4],
      ],
      [
        [pinX(3, 4), 0],
        [pinX(3, 4), 3],
        [4.6, 3.8],
        [7, 3.8],
      ],
      [
        [20.4, 5],
        [21.4, 6],
        [21.4, 13],
        [20.6, 13.6],
      ],
      [
        [20.4, 7.6],
        [22.2, 8.4],
        [22.2, 12],
        [27, 12.4],
      ],
    );
    PINS.forEach((name, i) => p.text(name, pinX(i, 4), 2.25, 0.98));
    p.outline(-5.2, -1.45, 5.2, 1.4);
    ['A0', 'A1', 'A2'].forEach((name, i) => p.text(name, 7.35 + i * 2.25, 1.95, 0.85));
    p.text('POWER', 30.6, 1.7, 0.95);
    p.text('LED', 33.6, 4.95, 0.9);
    // Where the LCD's own row of pins goes.
    p.outline(-5.4, 14.1, 33.9, 17, 0.18);
  },
};

/** Where the LCD's own frame is: its pins in the row along the far edge of the black board, its plastic standing on it. */
const LCD_AT = new THREE.Vector3(14.35, PCB_TOP, 15.55);
const TRIMMER = { x: 2.7, z: 8.7, size: 6.7, height: 4.8, knob: 1.65 };
/** The knob turns this far from one end to the other. */
const TURN = 1.5 * Math.PI;

/** The trimmer: a blue box with a dial printed round its knob, which is `knob`. */
const trimmer: Smd = {
  x: TRIMMER.x,
  z: TRIMMER.z,
  box: [TRIMMER.size + 0.5, TRIMMER.size + 0.5],
  print(g) {
    g.fillStyle = '#1f5fc4';
    g.fillRect(-3.4, -3.4, 6.8, 6.8);
    g.strokeStyle = '#123a80';
    g.lineWidth = 0.16;
    for (let i = 0; i <= 10; i++) {
      const a = -TURN / 2 + (TURN * i) / 10;
      g.beginPath();
      g.moveTo(Math.sin(a) * 2.15, -Math.cos(a) * 2.15);
      g.lineTo(Math.sin(a) * 2.6, -Math.cos(a) * 2.6);
      g.stroke();
    }
    letters(g, '103', 0, 2.72, 0.72, '#cfdcf5');
  },
  build(put) {
    put.body(0x2464c8, block(TRIMMER.size, TRIMMER.height, TRIMMER.size, 0, TRIMMER.height / 2, 0, 0.2));
    put.face(TRIMMER.size - 0.44, TRIMMER.size - 0.44, TRIMMER.height);
  },
};

/** The two pins at its end with a jumper on them: without it, the backlight stays off. */
const jumper: Smd = {
  x: 33.4,
  z: 8.5,
  box: [2.8, 5.4],
  print() {},
  build(put) {
    put.body(0x26272a, block(2.5, 2.5, 5.08, 0.1, 1.25, 0), block(5.6, 2.5, 5, 5.2, 1.3, 0, 0.3));
    put.metal(
      ...[-1.27, 1.27].flatMap((z) => [block(0.64, 0.64, 1.9, -0.9, 1.3, z), block(2, 0.64, 0.64, 1.8, 1.3, z)]),
      block(0.12, 1.2, 3, 8.02, 1.3, 0),
    );
  },
};

const PARTS: Smd[] = [
  trimmer,
  jumper,
  chip([14, 7.75, 1], {
    length: 10.3,
    width: 7.5,
    height: 2.4,
    span: 10.3,
    pitch: 1.27,
    legs: [row(8), row(8)],
    marks: ['PCF8574T'],
    mark: 1.35,
    dot: true,
  }),
  ...[0, 1, 2].map((i) => pads([7.35 + i * 2.25, 0, 1], 2, 1.05, 0.8, 1.05, [2.4, 1.5])),
  // The transistor that switches the backlight, and what goes with it.
  chip([29.9, 9.6], {
    length: 2.9,
    width: 1.3,
    height: 1,
    span: 2.6,
    pitch: 0.95,
    legs: [[0], [-1, 1]],
    marks: ['J3Y'],
    mark: 0.7,
  }),
  resistor([26.3, 9.6, 1], '0805', '102', [3.5, 1.9]),
  capacitor([23.6, 9.6, 1], '0805', [3.5, 1.9]),
  led([30.6, 4.6, 1], '0805', [3.7, 1.9]),
  ...[28, 25.6, 23.2].map((x) => resistor([x, 4.6, 1], '0805', x > 27 ? '102' : '472', [3.5, 1.9])),
  ...[16.6, 20.6, 24.6].map((x) => resistor([x, 0, 0], '0805', '103', [3.5, 1.9])),
];

/** What the LCD's board says by its row of pins, which the frame leaves a strip of. */
const NAMES = ['VSS', 'VDD', 'V0', 'RS', 'RW', 'E', 'D0', 'D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'A', 'K'];
const STRIP = { width: LCD.length - 7, depth: 5 };
const printed = once(() => {
  const px = 24;
  const [canvas, g] = canvas2d(STRIP.width * px, STRIP.depth * px);
  g.fillStyle = `#${new THREE.Color(LCD_PCB_COLOR).getHexString()}`;
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.scale(px, px);
  g.translate(STRIP.width / 2 - LCD_CENTER.x, 1.75);
  NAMES.forEach((name, i) => letters(g, name, pinX(i, 16), 2.05, 0.92));
  letters(g, '1', pinX(0, 16) - 2, 0, 1.3);
  letters(g, '16', pinX(15, 16) + 2.2, 0, 1.3);
  g.fillStyle = '#c3c7cc';
  for (const i of row(16)) {
    g.beginPath();
    g.arc(i * 2.54, 0, 0.92, 0, Math.PI * 2);
    g.fill();
  }
  return new THREE.MeshStandardMaterial({ map: toTexture(canvas), roughness: 0.36 });
});

const LCD_FRAME = new THREE.Matrix4().makeTranslation(LCD_AT.x, LCD_AT.y, LCD_AT.z);
const lcd: Shape[] = [
  ...LCD_PARTS.map(({ key, geometry, material }) => ({ name: key, geometry, material })),
  {
    name: 'lcd-names',
    material: printed,
    geometry: () =>
      new THREE.PlaneGeometry(STRIP.width, STRIP.depth)
        .rotateX(-Math.PI / 2)
        .translate(LCD_CENTER.x, PCB_TOP + 0.015, STRIP.depth / 2 - 1.75),
  },
];

const knobTin = once(() =>
  grounded(new THREE.MeshStandardMaterial({ color: 0xd8d9da, metalness: 0.7, roughness: 0.35 })),
);

/** The trimmer's knob, turned to how the contrast is set. */
function knob(): Live {
  const r = TRIMMER.knob;
  const disc = new THREE.CylinderGeometry(r, r, 0.5, 28).translate(0, 0.25, 0);
  // A cross to turn it by, one arm of it an arrow that says where it points.
  const slot = mergeGeometries([
    new THREE.BoxGeometry(0.42, 0.04, 2.3),
    new THREE.BoxGeometry(2.1, 0.04, 0.42),
    new THREE.CylinderGeometry(0.62, 0.62, 0.04, 3).rotateY(Math.PI).translate(0, 0, -0.95),
  ])!.translate(0, 0.52, 0);
  const object = new THREE.Group();
  object.add(new THREE.Mesh(disc, knobTin()), new THREE.Mesh(slot, epoxyMaterial));
  object.position.set(TRIMMER.x, PCB_TOP + TRIMMER.height, TRIMMER.z);
  let shown = NaN;
  return {
    object,
    update({ around }) {
      if (around.contrast === shown) return false;
      shown = around.contrast;
      object.rotation.y = TURN / 2 - (TURN * shown) / 100;
      return true;
    },
    dispose() {
      disc.dispose();
      slot.dispose();
    },
  };
}

/** The glass, painted as the plain LCD's is. */
function glass(): Live {
  const pane = new LcdGlass();
  pane.mesh.position.copy(LCD_SCREEN.center).add(LCD_AT);
  pane.show(undefined, 0);
  let [seq, glow] = [-1, 0];
  return {
    object: pane.mesh,
    update({ state }) {
      const chip = state as Lcd1602I2c | null;
      const now = chip?.seq ?? -1;
      if (now === seq) return false;
      seq = now;
      glow = chip?.glow ?? 0;
      return pane.show(chip?.reading(), glow);
    },
    lights: () => glassLights(LCD_FRAME, glow),
    dispose: () => pane.dispose(),
  };
}

const LCD_X = LCD_AT.x + LCD_CENTER.x;
const LCD_Z = LCD_AT.z + LCD_CENTER.z;
const ROOMS: Room[] = [
  {
    x0: LCD_X - LCD.length / 2,
    x1: LCD_X + LCD.length / 2,
    z0: LCD_Z - LCD.width / 2,
    z1: LCD_Z + LCD.width / 2,
    top: LCD_AT.y + LCD_SCREEN.center.y + 0.3,
    bottom: LCD_AT.y + LCD.spacer,
  },
  { x0: SPEC.x0, x1: SPEC.x1, z0: SPEC.z0, z1: SPEC.z1, top: PCB_TOP + 2.8, bottom: 1.6 },
  { x0: TRIMMER.x - 3.4, x1: TRIMMER.x + 3.4, z0: TRIMMER.z - 3.4, z1: TRIMMER.z + 3.4, top: 9.5, bottom: PCB_TOP },
  { x0: SPEC.x1, x1: 41.5, z0: 5.9, z1: 11.1, top: PCB_TOP + 2.7, bottom: PCB_TOP },
  { x0: -5.08, x1: 5.08, z0: -1.25, z1: 1.25, top: 2.5 },
];

export const LCD_1602_I2C: ModuleModel = {
  shapes: [...populated(SPEC, PARTS), ...moved(lcd, LCD_FRAME)],
  rooms: ROOMS,
  live: () =>
    together(
      glass(),
      knob(),
      lamp({
        at: new THREE.Vector3(30.6, PCB_TOP + 0.36, 4.6),
        size: [1.3, 0.68, 1.36],
        color: 0xff3524,
        on: ({ state }) => !!state,
      }),
    ),
};
