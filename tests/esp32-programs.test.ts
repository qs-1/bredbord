// Every ready program for a part, on an ESP32 with the part wired as the program's first lines say.

import { beforeAll, describe, expect, it, vi } from 'vitest';
import { checkMicroPython } from '../src/engine/sim/pico/check';
import { ESP32_PYTHON } from '../src/code/python';
import { lcdText } from '../src/engine/sim/lcd';
import { HELD } from '../src/engine/sim/modules/rc522';
import type { PassiveBuzzer } from '../src/engine/sim/modules/buzzer';
import type { Lcd1602I2c } from '../src/engine/sim/modules/lcd1602-i2c';
import type { Motor } from '../src/engine/sim/modules/motor';
import type { Pixels } from '../src/engine/sim/modules/pixels';
import type { Relay } from '../src/engine/sim/modules/relay';
import type { Servo } from '../src/engine/sim/modules/servo';
import type { Stepper } from '../src/engine/sim/modules/stepper';
import { Rig, useEsp32, usePico, type OnBoard } from './helpers/rig';

vi.setConfig({ testTimeout: 120_000 });
beforeAll(useEsp32);

const I2C = { SDA: 'P21', SCL: 'P22' };
const near = (got: number, want: number, by: number): void => {
  expect(got).toBeGreaterThan(want - by);
  expect(got).toBeLessThan(want + by);
};
const says = (rig: Rig, id: string): string => rig.module<{ says?(): string } | undefined>(id)?.says?.() ?? '';
const numbers = (rig: Rig, after = 'reboot'): number[] =>
  (rig.serial.slice(rig.serial.indexOf(after) + after.length).match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
const printed = (rig: Rig, text: string | RegExp): boolean => {
  const own = rig.serial.slice(rig.serial.indexOf('reboot') + 6);
  return typeof text === 'string' ? own.includes(text) : text.test(own);
};
const switchedBy = (volts: number): OnBoard[] => [
  { def: 'resistor', value: volts, holes: ['a55', 'a51'], to: { 1: 'P15', 2: '' } },
  { def: '2N2222', holes: ['b49', 'b51', 'b50'], to: { 1: 'GND', 2: '', 3: '' } },
];

/** A program by its title: what's on the board, what to wait for, and what's so then. */
interface Case {
  parts: OnBoard[];
  done: (rig: Rig) => boolean;
  then?: (rig: Rig) => void | Promise<void>;
  seconds?: number;
}
const PROGRAMS: Readonly<Record<string, Case>> = {
  'OLED screen': {
    parts: [{ def: 'oled-ssd1306', to: { GND: 'GND', VCC: '3V3', ...I2C } }],
    done: (rig) => says(rig, 'oled-ssd1306') === 'On',
  },
  Screen: {
    parts: [
      {
        def: 'tft-st7735',
        to: { GND: 'GND', VCC: '3V3', SCL: 'P18', SDA: 'P23', RES: 'P19', DC: 'P4', CS: 'P5', BL: 'c35' },
      },
    ],
    done: (rig) => !!rig.now.tfts.get('tft-st7735')?.ram.some((dot) => dot === 0xffff),
  },
  'I2C LCD': {
    parts: [{ def: 'lcd-1602-i2c', to: { GND: 'GND', VCC: '3V3', ...I2C } }],
    done: (rig) => {
      const lcd = rig.module<Lcd1602I2c | undefined>('lcd-1602-i2c');
      return !!lcd && /^Hello, ESP32! *On for \d/.test(lcdText(lcd.reading()).join(' '));
    },
  },
  'Weather sensor': {
    parts: [{ def: 'sensor-bme280', to: { ...I2C, GND: 'GND', VIN: '3V3' } }],
    done: (rig) => printed(rig, /\d+\.\d+C .*%\r\n/),
  },
  'Real-time clock': {
    parts: [{ def: 'sensor-ds3231', to: { '32K': '', SQW: '', ...I2C, VCC: '3V3', GND: 'GND' } }],
    done: (rig) => printed(rig, /\d+-\d\d-\d\d \d\d:\d\d:\d\d/),
  },
  'Tilt sensor': {
    parts: [
      {
        def: 'sensor-mpu6050',
        to: { INT: '', AD0: '', XCL: '', XDA: '', ...I2C, GND: 'GND', VCC: '3V3' },
        around: { tiltX: 30 },
      },
    ],
    done: (rig) => printed(rig, /about Y -?\d+/),
  },
  'Clock display': {
    parts: [{ def: 'tm1637', to: { CLK: 'P16', DIO: 'P17', VCC: '3V3', GND: 'GND' } }],
    done: (rig) => says(rig, 'tm1637').startsWith('Showing 00:00'),
  },
  'LED matrix': {
    parts: [{ def: 'matrix-max7219', to: { DOUT: '', VCC: '5V', GND: 'GND', DIN: 'P23', CS: 'P5', CLK: 'P18' } }],
    done: (rig) => !!rig.module<{ rows: Uint8Array }>('matrix-max7219')?.rows.some((row) => row > 0),
  },
  'LED ring': {
    parts: [{ def: 'pixels-ws2812-16', to: { GND: 'GND', DIN: 'P15', VCC: '5V', DOUT: '' } }],
    done: (rig) => (rig.module<Pixels>('pixels-ws2812-16')?.colors.filter((c) => c > 0).length ?? 0) > 9,
  },
  'LED panel': {
    parts: [{ def: 'pixels-ws2812-64', to: { GND: 'GND', DIN: 'P15', VCC: '5V', DOUT: '' } }],
    done: (rig) => (rig.module<Pixels>('pixels-ws2812-64')?.colors.filter((c) => c > 0).length ?? 0) > 9,
  },
  'LED strip': {
    parts: [{ def: 'pixels-ws2812-30', to: { GND: 'GND', DIN: 'P15', VCC: '5V', DOUT: '' } }],
    done: (rig) => (rig.module<Pixels>('pixels-ws2812-30')?.colors.filter((c) => c > 0).length ?? 0) > 9,
  },
  'LED stick': {
    parts: [{ def: 'pixels-ws2812-8', to: { GND: 'GND', DIN: 'P15', VCC: '5V', DOUT: '' } }],
    done: (rig) => (rig.module<Pixels>('pixels-ws2812-8')?.colors.filter((c) => c > 0).length ?? 0) > 9,
  },
  'DHT11 sensor': {
    parts: [
      { def: 'sensor-dht11', to: { '+': '3V3', OUT: 'P16', '−': 'GND' }, around: { temperature: 31, humidity: 72 } },
    ],
    done: (rig) => printed(rig, 'humidity\r\n'),
    then: (rig) => expect(rig.serial).toContain('31 C, 72 % humidity'),
    seconds: 4,
  },
  'Humidity sensor': {
    parts: [
      { def: 'sensor-dht22', to: { '+': '3V3', OUT: 'P16', '−': 'GND' }, around: { temperature: 27.5, humidity: 38 } },
    ],
    done: (rig) => printed(rig, 'humidity\r\n'),
    then: (rig) => near(numbers(rig)[0], 27.5, 0.3),
    seconds: 4,
  },
  'Distance sensor': {
    parts: [
      { def: 'sensor-hcsr04', to: { VCC: '5V', TRIG: 'P16', ECHO: 'e50', GND: 'GND' }, around: { distance: 64 } },
      { def: 'resistor', value: 1000, holes: ['a50', 'a55'], to: { 1: '', 2: 'P17' } },
      { def: 'resistor', value: 1000, holes: ['c55', 'c60'], to: { 1: '', 2: 'GND' } },
    ],
    done: (rig) => printed(rig, 'cm\r\n'),
    then: (rig) => near(numbers(rig)[0], 64, 1.5),
  },
  Thermometer: {
    parts: [
      { def: 'sensor-ds18b20', to: { GND: 'GND', DQ: 'P16', VDD: '3V3' }, around: { temperature: 19.5 } },
      { def: 'resistor', value: 4700, holes: ['c35', 'c36'], to: { 1: '', 2: '' } },
    ],
    done: (rig) => printed(rig, ' C\r\n'),
    then: (rig) => near(numbers(rig, 'Found')[1], 19.5, 0.3),
    seconds: 4,
  },
  'Temperature sensor': {
    parts: [{ def: 'sensor-tmp36', to: { '+VS': '3V3', VOUT: 'P34', GND: 'GND' }, around: { temperature: 25 } }],
    done: (rig) => printed(rig, ' C\r\n'),
    then: (rig) => near(numbers(rig)[0], 25, 3),
  },
  'Water level sensor': {
    parts: [{ def: 'sensor-water', to: { S: 'P34', '+': '3V3', '−': 'GND' }, around: { water: 40 } }],
    done: (rig) => printed(rig, ' V\r\n'),
    then: (rig) => near(numbers(rig)[0], 1.48, 0.15),
  },
  'Soil sensor': {
    parts: [{ def: 'sensor-soil', to: { GND: 'GND', VCC: '3V3', AOUT: 'P34' }, around: { moisture: 60 } }],
    done: (rig) => printed(rig, ' %\r\n'),
    then: (rig) => near(numbers(rig)[0], 60, 6),
  },
  'Sound sensor': {
    parts: [{ def: 'sensor-sound', to: { DO: 'P16', AO: 'P34', '+': '3V3', G: 'GND' }, around: { trimmer: 6.7 } }],
    done: (rig) => printed(rig, ' V\r\n'),
    then: (rig) => near(numbers(rig)[0], 1.7, 0.15),
  },
  'RFID reader': {
    parts: [
      {
        def: 'rfid-rc522',
        to: { SDA: 'P22', SCK: 'P16', MOSI: 'P17', MISO: 'P21', RST: 'P25', IRQ: '', GND: 'GND', '3.3V': '3V3' },
        around: { held: HELD.card },
      },
    ],
    done: (rig) => printed(rig, 'Open'),
    then: (rig) => expect(printed(rig, '5A 1C 9E 33 Open')).toBe(true),
  },
  '4-digit display': {
    parts: [
      {
        def: 'digits-4-cc',
        holes: [...[45, 46, 47, 48, 49, 50].map((c) => `h${c}`), ...[50, 49, 48, 47, 46, 45].map((c) => `d${c}`)],
        to: {
          ...{
            e: '',
            d: '',
            dp: '',
            c: '',
            g: '',
            DIG4: 'P23',
            b: '',
            DIG3: 'P18',
            DIG2: 'P5',
            f: '',
            a: '',
            DIG1: 'P4',
          },
        },
      },
      // Each segment through a resistor, four on each side of the channel.
      ...(
        [
          ...[
            ['P16', 'a46'],
            ['P25', 'j45'],
            ['P17', 'a50'],
            ['P22', 'j46'],
          ],
          ...[
            ['P26', 'a47'],
            ['P33', 'j47'],
            ['P21', 'j48'],
            ['P32', 'j49'],
          ],
        ] as const
      ).map(([pin, to], i): OnBoard => ({
        id: `r${i}`,
        def: 'resistor',
        value: 1000,
        holes: [22, 25].map((col) => `${i % 2 ? 'g' : 'd'}${col + (i >> 1) * 4}`),
        to: { 1: pin, 2: to },
      })),
    ],
    done: (rig) => rig.sim.time > 2.5,
    then: (rig) => {
      rig.sim.frame();
      rig.run(0.05);
      rig.sim.frame();
      // Seconds, their point and tenths: the first two digits are dark.
      const lit = rig.now.segments.get('digits-4-cc')!.map((s) => s.brightness > 0.05);
      expect([0, 1].map((d) => lit.slice(d * 8, d * 8 + 8).includes(true))).toEqual([false, false]);
      expect([2, 3].map((d) => lit.slice(d * 8, d * 8 + 7).filter(Boolean).length > 1)).toEqual([true, true]);
      expect([lit[23], lit[31]]).toEqual([true, false]);
    },
  },
  'Rotary encoder': {
    parts: [
      { def: 'encoder-ky040', to: { CLK: 'P16', DT: 'P17', SW: 'P21', '+': '3V3', GND: 'GND' }, around: { turn: 0 } },
    ],
    done: (rig) => printed(rig, '0\r\n'),
  },
  'Tilt switch': {
    parts: [{ def: 'tilt-switch', holes: ['a40', 'a41'], to: { 1: 'P16', 2: 'GND' }, around: { lean: 60 } }],
    done: (rig) => printed(rig, 'Tilted'),
  },
  Thermistor: {
    parts: [
      { def: 'resistor', value: 10000, holes: ['a40', 'a45'], to: { 1: '3V3', 2: 'P34' } },
      { def: 'sensor-thermistor', holes: ['c45', 'c46'], to: { 1: '', 2: 'GND' }, around: { temperature: 25 } },
    ],
    done: (rig) => printed(rig, ' C\r\n'),
    then: (rig) => near(numbers(rig)[0], 25, 3),
  },
  'Light sensor': {
    parts: [
      { def: 'sensor-light', holes: ['a40', 'a45'], to: { 1: '3V3', 2: 'P34' } },
      { def: 'resistor', value: 10000, holes: ['c45', 'c50'], to: { 1: '', 2: 'GND' } },
    ],
    done: (rig) => numbers(rig).length > 1,
  },
  Joystick: {
    parts: [{ def: 'joystick-ky023', to: { GND: 'GND', '+5V': '3V3', VRx: 'P34', VRy: 'P35', SW: 'P27' } }],
    done: (rig) => printed(rig, /x \d+ {2}y \d+/),
    then: (rig) => near(numbers(rig)[0], 32768, 6000),
  },
  'Motion sensor': {
    parts: [{ def: 'sensor-pir', to: { VCC: '5V', OUT: 'P16', GND: 'GND' } }],
    done: (rig) => printed(rig, 'Watching'),
  },
  Keypad: {
    parts: [
      {
        def: 'keypad-4x4',
        to: { R1: 'P16', R2: 'P17', R3: 'P21', R4: 'P22', C1: 'P25', C2: 'P26', C3: 'P32', C4: 'P33' },
      },
    ],
    done: (rig) => printed(rig, '\n'),
    then: (rig) => {
      rig
        .run(0.1)
        .press(new Set(['keypad-4x4:0']))
        .run(0.06)
        .press(new Set())
        .run(0.05);
      rig
        .press(new Set(['keypad-4x4:A']))
        .run(0.06)
        .press(new Set())
        .run(0.05);
      expect(rig.serial.split(/\r?\n/).filter(Boolean).slice(-2)).toEqual(['0', 'A']);
    },
  },
  'Remote control': {
    parts: [{ def: 'sensor-ir', to: { OUT: 'P15', GND: 'GND', VCC: '3V3' } }],
    done: (rig) => printed(rig, '\n'),
    then: (rig) => {
      rig
        .run(0.1)
        .press(new Set(['sensor-ir:up']))
        .run(0.25)
        .press(new Set())
        .run(0.1);
      expect(rig.serial).toContain('Key 0x18');
    },
  },
  'RGB LED': {
    parts: [
      { def: 'rgb-led', holes: ['a40', 'a41', 'a42', 'a43'], to: { R: '', '−': 'GND', G: '', B: '' } },
      { def: 'resistor', id: 'r', value: 100, holes: ['c40', 'c50'], to: { 1: '', 2: 'P13' } },
      { def: 'resistor', id: 'g', value: 100, holes: ['c42', 'c52'], to: { 1: '', 2: 'P14' } },
      { def: 'resistor', id: 'b', value: 100, holes: ['c43', 'c53'], to: { 1: '', 2: 'P15' } },
    ],
    done: (rig) => rig.sim.time > 0.7,
    then: (rig) => expect(Math.max(...rig.now.segments.get('rgb-led')!.map((c) => c.current))).toBeGreaterThan(0.002),
  },
  Servo: {
    parts: [{ def: 'servo-sg90', to: { GND: 'GND', VCC: '5V', SIG: 'P15' } }],
    done: (rig) => rig.module<Servo>('servo-sg90')?.angle > 45,
  },
  'Stepper motor': {
    parts: [{ def: 'stepper-28byj48', to: { IN1: 'P16', IN2: 'P17', IN3: 'P21', IN4: 'P22', '−': 'GND', '+': '5V' } }],
    done: (rig) => rig.module<Stepper>('stepper-28byj48')?.degrees > 40,
  },
  'Motor driver': {
    parts: [
      {
        def: 'L293D',
        holes: [...'01234567'].map((n) => `f4${n}`).concat([...'76543210'].map((n) => `e4${n}`)),
        to: {
          ...{ '1Y': '', '2Y': '', 'EN3,4': '', '3A': '', '3Y': '', '4Y': '', '4A': '', GND: 'GND' },
          ...{ 'EN1,2': 'P15', '1A': 'P14', '2A': 'P13', VCC1: '5V', VCC2: 'a40' },
        },
      },
      { def: 'motor-dc', to: { '+': 'h42', '−': 'h45' } },
    ],
    done: (rig) => rig.module<Motor>('motor-dc')?.rpm > 1000,
  },
  'DC motor': {
    parts: [{ def: 'motor-dc', to: { '+': '5V', '−': 'c50' } }, ...switchedBy(220)],
    done: (rig) => rig.module<Motor>('motor-dc')?.rpm > 1000,
  },
  Relay: {
    parts: [
      {
        def: 'relay-5v',
        holes: ['f40', 'f43', 'f45', 'f47', 'e47', 'e45', 'e43', 'e40'],
        to: { 'COIL A': '5V', COM1: '', NC1: '', NO1: '', NO2: '', NC2: '', COM2: '', 'COIL B': 'c50' },
      },
      ...switchedBy(470),
    ],
    done: (rig) => rig.module<Relay>('relay-5v')?.on,
  },
  'Active buzzer': {
    parts: [{ def: 'buzzer-active', to: { '+': 'P15', '−': 'GND' } }],
    done: (rig) => says(rig, 'buzzer-active') === 'Beeping',
  },
  'Passive buzzer': {
    parts: [{ def: 'buzzer-passive', to: { '+': 'P15', '−': 'GND' } }],
    done: (rig) => rig.module<PassiveBuzzer>('buzzer-passive')?.tone > 0,
    then: (rig) => expect(rig.run(0.2) && says(rig, 'buzzer-passive')).toBe('Playing 523 Hz'),
  },
};

describe('a program for an ESP32 to start from', () => {
  it('has no mistakes in it, whichever it is', async () => {
    usePico();
    for (const e of ESP32_PYTHON.examples!) expect(await checkMicroPython(e.source), e.title).toEqual([]);
  });
});

// Each starts MicroPython from cold, which takes seconds, so they're only in `npm run test:all` (and so in CI).
describe.skipIf(import.meta.env.MODE !== 'all')('a program for an ESP32 to start from, run', () => {
  for (const [title, { parts, done, then, seconds = 3 }] of Object.entries(PROGRAMS))
    it(title, async () => {
      const { source } = ESP32_PYTHON.examples!.find((e) => e.title === title)!;
      const rig = new Rig('esp32', source, parts).start();
      await rig.until(() => done(rig), seconds);
      await then?.(rig);
      expect(rig.now.problems.map((p) => p.message)).toEqual([]);
    });
});
