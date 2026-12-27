// Makes the examples with a program on a Nano, a Pico or an ESP32, and the one on the bench instruments. Not used by the app at
// run time: tests/projects.test.ts writes the files when run with MAKE_EXAMPLES=1, and checks they work.

import type { CircuitDoc, PartDoc, WireColor } from '../../../engine/circuit';
import { Builder, railHole } from './builder';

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

export const wifiLamp = (program: Program): CircuitDoc =>
  // Its light in front, clear of the page beside it.
  new Builder('WiFi lamp')
    .brain('esp32', 2, program)
    .join('5V', 'B+', 'red')
    .join('GND', 'B-', 'black')
    .part('pixels-ws2812-16', 'j33 j34 j35 j36')
    .join('j33', 'B-', 'black')
    .join('j34', 'P13', 'green')
    .join('j35', 'B+', 'red')
    .finish();

/** A light that runs along ten LEDs with no program: a 555 for a clock, as fast as the knob says, and a CD4017 to count. */
export function runningLight(): CircuitDoc {
  const [first, step] = [32, 3];
  const colors: readonly WireColor[] = ['yellow', 'green', 'blue', 'orange', 'white'];
  const b = new Builder('Running light')
    .part('battery-9v', 'T+2 T-2')
    .rails()
    .chip('NE555', 5)
    .join('NE555.VCC', 'T+', 'red')
    .join('NE555.RESET', 'B+', 'red')
    .join('NE555.GND', 'B-', 'black')
    // 1 kΩ, and the knob and 4.7 kΩ more to and from the capacitor: 7 to 130 steps a second.
    .part('resistor', 'b6 T+8', { value: 1000 })
    .part('pot', 'c11 c12 c13', { value: 100_000, state: 500 })
    .join('NE555.DIS', 'c11', 'white')
    .part('resistor', 'a12 a17', { value: 4700 })
    .join('e17', 'NE555.THR', 'white')
    .join('NE555.THR', 'NE555.TRIG', 'white')
    .part('cap-electrolytic', 'g15 g16', { value: 1e-6 })
    .join('NE555.TRIG', 'g15', 'white')
    .join('g16', 'B-', 'black')
    .chip('CD4017', 20)
    .join('NE555.OUT', 'CD4017.CLK', 'purple')
    .join('CD4017.VDD', 'T+', 'red')
    .join('CD4017.VSS', 'B-', 'black')
    .join('CD4017.INH', 'T-', 'black')
    .join('CD4017.RST', 'T-', 'black');
  for (let n = 0; n < 10; n++) {
    const col = first + n * step;
    b.part('led-red', `f${col} f${col + 1}`).part('resistor', `j${col + 1} ${railHole('B-', col + 1)}`, { value: 470 });
    b.join(`CD4017.Q${n}`, `f${col}`, colors[n % 5]);
  }
  return b.finish();
}

/**
 * A fuzz pedal, as guitars have been put through since 1966: two transistors, the second holding the first where it
 * is, that together make a string loud enough to be cut flat at the top and the bottom. The resistors that set them
 * are the usual ones for silicon transistors. The pot on the left is how much, and the one on the right how loud.
 * The 10 kΩ at the start is the guitar's: its pickup is that much, and how much fuzz there is goes by it.
 */
export function fuzzPedal(): CircuitDoc {
  const doc = new Builder('Fuzz pedal')
    .part('resistor', 'd9 d15', { value: 10_000 })
    // In through a capacitor to the first, whose collector is the second's base.
    .part('cap-electrolytic', 'b17 b15', { value: 2.2e-6 })
    .part('2N3904', 'e16 e17 e18')
    .join('e16', 'T-', 'black')
    .part('resistor', 'a18 T+14', { value: 33_000 })
    .part('2N3904', 'e24 e25 e26')
    .join('e18', 'e25', 'green')
    // Back from the second's emitter, to hold both.
    .part('resistor', 'c17 c24', { value: 100_000 })
    .part('resistor', 'c26 c30', { value: 8200 })
    .part('resistor', 'b30 T+24', { value: 330 })
    .part('pot', 'h24 h25 h26', { value: 1000, state: 0 })
    .join('e24', 'h24', 'blue')
    .join('h26', 'B-', 'black')
    .part('cap-electrolytic', 'j25 B-20', { value: 22e-6 })
    // Out through another, and down to as loud as is wanted.
    .part('cap-ceramic', 'e30 e32', { value: 10e-9 })
    .part('pot', 'h32 h33 h34', { value: 500_000, state: 0 })
    .join('e32', 'h32', 'white')
    .join('h34', 'B-', 'black')
    .join('h33', 'e37', 'orange')
    .join('T->', 'B->', 'black')
    .finish();
  doc.supplies = [{ id: `s${doc.nextId++}`, x: -174, z: -98, volts: 9, limit: 0.1 }];
  doc.generators = [{ id: `g${doc.nextId++}`, x: -72, z: -92, wave: 'guitar', hz: 1000, volts: 0.2, offset: 0 }];
  doc.scopes = [{ id: `s${doc.nextId++}`, x: 78, z: -98, timebase: 0.02, voltsPerDiv: 0.05, voltsPerDiv2: 0.1 }];
  const lead = leads(doc);
  const [supply, from, scope] = [doc.supplies[0].id, doc.generators[0].id, doc.scopes[0].id];
  lead(supply, '+', 'T+3', 'red');
  lead(supply, '-', 'T-3', 'black');
  lead(from, 'OUT', 'a9', 'red');
  lead(from, 'GND', 'T-9', 'black');
  lead(scope, 'CH1', 'c9', 'yellow');
  lead(scope, 'CH2', 'a37', 'purple');
  lead(scope, 'GND', 'T-34', 'black');
  doc.probes = ['e9', 'c37'].map((hole) => ({ id: `p${doc.nextId++}`, at: { board: 'b1', hole } }));
  return doc;
}

/** Puts a lead from a jack of something on the desk in a hole. */
const leads =
  (doc: CircuitDoc) =>
  (from: string, jack: string, hole: string, color: WireColor): void =>
    void doc.wires.push({
      id: `w${doc.nextId++}`,
      a: { board: from, hole: jack },
      b: { board: 'b1', hole },
      color,
    });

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
  const lead = leads(doc);
  lead(from, 'OUT', 'a26', 'red');
  lead(from, 'GND', 'T-18', 'black');
  lead(scope, 'CH1', 'b26', 'yellow');
  lead(scope, 'CH2', 'a32', 'purple');
  lead(scope, 'GND', 'T-34', 'black');
  return doc;
}
