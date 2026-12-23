// The 16 × 2 character LCD as it's built, for the plain one and the one with an I2C board: an 80 × 36 mm board on a
// row of 16 header pins, a metal frame round the glass. What it shows is drawn over it, by lcd-screen.ts.
//
// In its own frame pin 1 is at the left, the pins run along x, and the board reaches out towards +z, so the text
// reads the right way up from the front of the desk.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { PITCH } from '../engine/breadboard';
import { epoxyMaterial, tinMaterial } from './materials';
import { block, cached, HOLE_DEPTH, mergeGeometries } from './solids';

export const LCD = { length: 80, width: 36, spacer: 2.5, pcb: 1.6, frame: { length: 71.2, width: 24.2, height: 7 } };
export const LCD_PCB_TOP = LCD.spacer + LCD.pcb;
/** Where the board's middle is from the middle of the pins: pin 1 is 8 mm in from its left edge and 2.5 mm from its top. */
export const LCD_CENTER = { x: LCD.length / 2 - 8 - 7.5 * PITCH, z: LCD.width / 2 - 2.5 };
/** The window in the frame where the glass shows, in the LCD's frame. The live screen is drawn on it. */
export const LCD_SCREEN = {
  center: new THREE.Vector3(LCD_CENTER.x, LCD_PCB_TOP + LCD.frame.height + 0.02, LCD_CENTER.z),
  length: 64.5,
  width: 16,
};

export const LCD_PCB_COLOR = 0x2c6a36;
const pcbMaterial = new THREE.MeshStandardMaterial({ color: LCD_PCB_COLOR, roughness: 0.36 });
const frameMaterial = new THREE.MeshStandardMaterial({ color: 0x2a2b2c, metalness: 0.55, roughness: 0.45 });
/** The glass with the backlight off: a dull olive green. */
const glassMaterial = new THREE.MeshStandardMaterial({ color: 0x8d985a, roughness: 0.3 });

const pinX = (i: number): number => (i - 7.5) * PITCH;
const { x: cx, z: cz } = LCD_CENTER;

/** All of it but the live screen, in its own frame. */
export const LCD_PARTS: readonly { key: string; material: THREE.Material; geometry: () => THREE.BufferGeometry }[] = [
  {
    key: 'lcd-pcb',
    material: pcbMaterial,
    geometry: () =>
      cached('lcd-pcb', () =>
        new RoundedBoxGeometry(LCD.length, LCD.pcb, LCD.width, 2, 0.4).translate(cx, LCD.spacer + LCD.pcb / 2, cz),
      ),
  },
  {
    key: 'lcd-frame',
    material: frameMaterial,
    geometry: () =>
      cached('lcd-frame', () =>
        new RoundedBoxGeometry(LCD.frame.length, LCD.frame.height, LCD.frame.width, 2, 0.6).translate(
          cx,
          LCD_PCB_TOP + LCD.frame.height / 2,
          cz,
        ),
      ),
  },
  {
    key: 'lcd-glass',
    material: glassMaterial,
    geometry: () =>
      cached('lcd-glass', () =>
        new THREE.PlaneGeometry(LCD_SCREEN.length, LCD_SCREEN.width)
          .rotateX(-Math.PI / 2)
          .translate(cx, LCD_PCB_TOP + LCD.frame.height + 0.01, cz),
      ),
  },
  {
    key: 'lcd-black',
    material: epoxyMaterial,
    geometry: () =>
      cached('lcd-black', () =>
        mergeGeometries([
          // the header's plastic strip under the board
          block(16 * PITCH, LCD.spacer, 2.5, 0, LCD.spacer / 2, 0),
          // the four mounting holes, seen as dark rings on the board
          ...[-1, 1].flatMap((sx) =>
            [-1, 1].map((sz) =>
              new THREE.CylinderGeometry(1.6, 1.6, 0.05, 20).translate(
                cx + sx * (LCD.length / 2 - 2.5),
                LCD_PCB_TOP + 0.03,
                cz + sz * (LCD.width / 2 - 2.5),
              ),
            ),
          ),
        ])!,
      ),
  },
  {
    key: 'lcd-metal',
    material: tinMaterial,
    geometry: () =>
      cached('lcd-metal', () =>
        mergeGeometries(
          Array.from({ length: 16 }, (_, i) => [
            block(0.64, LCD_PCB_TOP + HOLE_DEPTH + 0.8, 0.64, pinX(i), (LCD_PCB_TOP + 0.8 - HOLE_DEPTH) / 2, 0),
            new THREE.SphereGeometry(0.75, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2)
              .scale(1, 0.6, 1)
              .translate(pinX(i), LCD_PCB_TOP, 0),
          ]).flat(),
        )!,
      ),
  },
];
