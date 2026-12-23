// Makes the examples with a program on a Nano or a Pico, and the one on the bench instruments. Not used by the app at
// run time: tests/projects.test.ts writes the files when run with MAKE_EXAMPLES=1, and checks they work.

import type { CircuitDoc, PartDoc, WireColor } from '../../../engine/circuit';
import { Builder } from './builder';

/** What's on a board: what the Code panel shows, and what the board runs. */
export type Program = Pick<PartDoc, 'source' | 'firmware' | 'data' | 'firmwareName'>;

/** A Nano at the left, plugged into the computer, with the rails fed from its 5V pin. */
const nano = (name: string, program: Program): Builder =>
  new Builder(name).brain('nano', 2, program).join('5V', 'T+', 'red').join('GND', 'T-', 'black').rails();

export const parkingSensor = (program: Program): CircuitDoc =>
  nano('Parking sensor', program)
    .part('sensor-hcsr04', 'j27 j28 j29 j30', { around: { distance: 42 } })
    .join('j27', 'B+', 'red')
    .join('j28', 'D12', 'yellow')
    .join('j29', 'D11', 'green')
    .join('j30', 'B-', 'black')
    .part('tm1637', 'a27 a28 a29 a30')
    .join('a27', 'D2', 'blue')
    .join('a28', 'D3', 'white')
    .join('a29', 'T+', 'red')
    .join('a30', 'T-', 'black')
    .part('buzzer-active', 'a36 a39')
    .join('a36', 'D8', 'orange')
    .join('a39', 'T-', 'black')
    // A light each, its long leg on the Nano's side, and a resistor from the other to the ground rail.
    .part('led-green', 'f44 f45')
    .part('led-yellow', 'f49 f50')
    .part('led-red', 'f54 f55')
    .join('f44', 'D4', 'green')
    .join('f49', 'D5', 'yellow')
    .join('f54', 'D6', 'red')
    .part('resistor', 'j45 B-38', { value: 220 })
    .part('resistor', 'j50 B-42', { value: 220 })
    .part('resistor', 'j55 B-46', { value: 220 })
    .finish();

export const keypadLock = (program: Program): CircuitDoc =>
  nano('Keypad lock', program)
    // Straight into the strips of D2 to D9.
    .part('keypad-4x4', 'j6 j7 j8 j9 j10 j11 j12 j13')
    .part('lcd-1602-i2c', 'j36 j37 j38 j39')
    .join('j36', 'B-', 'black')
    .join('j37', 'B+', 'red')
    .join('j38', 'A4', 'blue')
    .join('j39', 'A5', 'yellow')
    .part('servo-sg90', 'a50 a51 a52')
    .join('a50', 'T-', 'black')
    .join('a51', 'T+', 'red')
    .join('a52', 'D10', 'orange')
    .finish();

export const ledRing = (program: Program): CircuitDoc =>
  nano('LED ring', program)
    .part('pixels-ws2812-16', 'a33 a34 a35 a36')
    .join('a33', 'T-', 'black')
    .join('a34', 'D6', 'green')
    .join('a35', 'T+', 'red')
    .part('pot', 'f27 f28 f29', { value: 10000, state: 580 })
    .part('pot', 'f38 f39 f40', { value: 10000, state: 350 })
    .join('f27', 'B-', 'black')
    .join('f28', 'A0', 'blue')
    .join('f29', 'B+', 'red')
    .join('f38', 'B-', 'black')
    .join('f39', 'A1', 'yellow')
    .join('f40', 'B+', 'red')
    .finish();

export const weatherStation = (program: Program): CircuitDoc =>
  new Builder('Weather station')
    .brain('pico', 2, program)
    .join('3V3', 'T+', 'red')
    .join('c4', 'T-', 'black')
    .rails()
    .part('oled-ssd1306', 'e34 e35 e36 e37')
    .join('e34', 'T-', 'black')
    .join('e35', 'T+', 'red')
    .join('e36', 'GP17', 'yellow')
    .join('e37', 'GP16', 'blue')
    .part('sensor-bme280', 'e48 e49 e50 e51', { around: { temperature: 21 } })
    .join('e48', 'GP16', 'blue')
    .join('e49', 'GP17', 'yellow')
    .join('e50', 'T-', 'black')
    .join('e51', 'T+', 'red')
    .finish();

/** 1.6 kΩ and 100 nF: what's over 1 kHz gets through smaller and later. The generator starts right at that. */
export function lowPassFilter(): CircuitDoc {
  const doc = new Builder('Low-pass filter')
    .part('resistor', 'c26 c32', { value: 1600 })
    .part('cap-ceramic', 'd32 d34', { value: 100e-9 })
    .join('b34', 'T-', 'black')
    .finish();
  doc.generators = [{ id: `g${doc.nextId++}`, x: -82, z: -92, wave: 'sine', hz: 1000, volts: 4, offset: 0 }];
  doc.scopes = [{ id: `s${doc.nextId++}`, x: 62, z: -98, timebase: 0.002, voltsPerDiv: 1, voltsPerDiv2: 1 }];
  const [from, scope] = [doc.generators[0].id, doc.scopes[0].id];
  const lead = (board: string, jack: string, hole: string, color: WireColor): void =>
    void doc.wires.push({ id: `w${doc.nextId++}`, a: { board, hole: jack }, b: { board: 'b1', hole }, color });
  lead(from, 'OUT', 'a26', 'red');
  lead(from, 'GND', 'T-18', 'black');
  lead(scope, 'CH1', 'b26', 'yellow');
  lead(scope, 'CH2', 'a32', 'purple');
  lead(scope, 'GND', 'T-34', 'black');
  return doc;
}
