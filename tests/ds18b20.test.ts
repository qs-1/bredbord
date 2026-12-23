// The DS18B20: what it does on its wire slot by slot, and that several on one wire are found and read by the libraries
// people use, by commands written out, and on both boards.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ChipIO } from '../src/engine/sim/chips';
import { crc8, Ds18b20, numberOf } from '../src/engine/sim/modules/ds18b20';
import { onNano, onPico, type OnBoard, type Rig } from './helpers/rig';

/** Some of them on a wire of their own, and somebody who does things on it by the datasheet's timings. */
class Wire {
  now = 0;
  readonly all: { s: Ds18b20; io: { now: number; part: object } }[];
  private held = false;
  private was: 0 | 1 = 1;
  constructor(...on: { id: string; temperature: number }[]) {
    this.all = on.map(({ id, temperature }) => {
      const s = new Ds18b20();
      const io = { now: 0, part: { id, def: 'sensor-ds18b20', pins: [], around: { temperature } }, wrote() {} };
      // Memory nobody has written, as the simulator gives it.
      s.attach(io as unknown as ChipIO, new Uint8Array(3).fill(0xff));
      return { s, io };
    });
    this.wait(1e-3);
  }
  get level(): 0 | 1 {
    return this.held || this.all.some(({ s }) => s.low) ? 0 : 1;
  }
  private settle(): void {
    for (let i = 0; i < 4; i++) {
      const { level, was } = this;
      this.was = level;
      for (const { s, io } of this.all) {
        io.now = this.now;
        s.run(this.now, level, level === was ? 0 : level ? 1 : -1);
      }
      if (this.level === this.was) return;
    }
  }
  wait(seconds: number): void {
    const end = this.now + seconds;
    for (;;) {
      const next = Math.min(...this.all.map(({ s }) => s.wake));
      if (next > end) break;
      this.now = Math.max(this.now, next);
      this.settle();
    }
    this.now = end;
  }
  private hold(held: boolean): void {
    this.held = held;
    this.settle();
  }
  /** True if anybody is there. */
  reset(seconds = 480e-6): boolean {
    this.hold(true);
    this.wait(seconds);
    this.hold(false);
    this.wait(70e-6);
    const there = !this.level;
    this.wait(410e-6);
    return there;
  }
  bit(write?: 0 | 1): 0 | 1 {
    this.hold(true);
    this.wait(write === 0 ? 60e-6 : 5e-6);
    this.hold(false);
    this.wait(write === 0 ? 0 : 8e-6);
    const { level } = this;
    this.wait(60e-6);
    return level;
  }
  write(...bytes: number[]): this {
    for (const byte of bytes) for (let i = 0; i < 8; i++) this.bit(((byte >> i) & 1) as 0 | 1);
    return this;
  }
  read(count: number): number[] {
    return Array.from({ length: count }, () =>
      Array.from({ length: 8 }, (_, i) => this.bit() << i).reduce((a, b) => a | b, 0),
    );
  }
  /** Starts over and says it to all of them, or to the one with this number. */
  tell(command: number, to?: readonly number[]): this {
    expect(this.reset()).toBe(true);
    return to ? this.write(0x55, ...to, command) : this.write(0xcc, command);
  }
}
const degrees = ([low, high]: number[]): number => (((high << 24) >> 16) | low) / 16;

describe('its wire', () => {
  it('says 85 °C before it has measured, in the datasheet’s nine bytes', () => {
    const w = new Wire({ id: 'a', temperature: 21 });
    // The last byte is the check the real ones send with these.
    expect(w.tell(0xbe).read(9)).toEqual([0x50, 0x05, 0x4b, 0x46, 0x7f, 0xff, 0x0c, 0x10, 0x1c]);
    expect(w.all[0].s.says()).toContain('85 °C');
    // Whatever's read after them is the wire left alone.
    expect(w.read(2)).toEqual([0xff, 0xff]);
  });

  it('answers a low of 480 µs and not a much shorter one, and not a command it doesn’t have', () => {
    const w = new Wire({ id: 'a', temperature: 21 });
    expect(w.reset(200e-6)).toBe(false);
    expect(w.reset()).toBe(true);
    expect(w.write(0xcc, 0x11).read(1)).toEqual([0xff]);
    expect(new Wire().reset()).toBe(false);
  });

  it('measures when it’s told, for as long as its bits take, and says when it’s done', () => {
    const w = new Wire({ id: 'a', temperature: -10.125 });
    w.tell(0x44);
    const from = w.now;
    expect(w.bit()).toBe(0);
    expect(w.all[0].s.says()).toContain('Measuring');
    while (!w.bit()) w.wait(1e-3);
    expect(w.now - from).toBeGreaterThan(0.749);
    expect(w.now - from).toBeLessThan(0.753);
    expect(Math.abs(degrees(w.tell(0xbe).read(9)) + 10.125)).toBeLessThan(0.07);
    expect(w.all[0].s.says()).toMatch(/^Measured −10\.\d+ °C\. Its number is 28( [0-9A-F]{2}){7}$/);
    // Nine bits: eight times as quick, to half a degree.
    w.tell(0x4e).write(30, 0xf6, 0x1f);
    w.tell(0x44);
    const again = w.now;
    while (!w.bit()) w.wait(1e-3);
    expect(w.now - again).toBeLessThan(0.097);
    const pad = w.tell(0xbe).read(9);
    expect(degrees(pad)).toBe(-10);
    expect(pad.slice(2, 5)).toEqual([30, 0xf6, 0x1f]);
    expect(crc8(pad.slice(0, 8))).toBe(pad[8]);
  });

  it('gives the old temperature while it’s still measuring', () => {
    const w = new Wire({ id: 'a', temperature: 21 });
    w.tell(0x44).wait(0.3);
    expect(degrees(w.tell(0xbe).read(9))).toBe(85);
    w.wait(0.5);
    expect(Math.round(degrees(w.tell(0xbe).read(9)))).toBe(21);
  });

  it('keeps its settings when told to, and goes back to those it kept', () => {
    const w = new Wire({ id: 'a', temperature: 21 });
    w.tell(0x4e).write(1, 2, 0x5f);
    w.tell(0x48).wait(0.02);
    w.tell(0x4e).write(5, 6, 0x7f);
    expect(w.tell(0xbe).read(5).slice(2)).toEqual([5, 6, 0x7f]);
    w.tell(0xb8);
    expect(w.tell(0xbe).read(5).slice(2)).toEqual([1, 2, 0x5f]);
    expect(w.tell(0xb4).bit()).toBe(1);
  });

  it('has a number of its own that holds, and is told from others by it', () => {
    const number = numberOf('p7');
    expect(number).toEqual(numberOf('p7'));
    expect(number[0]).toBe(0x28);
    expect(crc8(number)).toBe(0);
    expect(numberOf('p8')).not.toEqual(number);
    // A number out of the datasheets, for the check.
    expect(crc8([0x02, 0x1c, 0xb8, 0x01, 0, 0, 0])).toBe(0xa2);
    const w = new Wire({ id: 'p7', temperature: 10 }, { id: 'p8', temperature: 40 });
    w.tell(0x44).wait(0.8);
    expect(Math.round(degrees(w.tell(0xbe, numberOf('p7')).read(9)))).toBe(10);
    expect(Math.round(degrees(w.tell(0xbe, numberOf('p8')).read(9)))).toBe(40);
    expect(w.tell(0xbe, numberOf('p9')).read(2)).toEqual([0xff, 0xff]);
    // Alone on the wire, it can just be asked.
    const alone = new Wire({ id: 'p7', temperature: 10 });
    alone.reset();
    expect(alone.write(0x33).read(8)).toEqual(number);
  });
});

const PULLUP: OnBoard = { def: 'resistor', value: 4700, holes: ['a50', 'a55'], to: { '1': '', '2': '' } };
/** Some of them side by side on one wire at column 50, with the resistor that holds it up at the other end of it. */
const thermometers = (vdd: string, dq: string, ...on: [id: string, temperature: number][]): OnBoard[] => [
  ...on.map(([id, temperature]): OnBoard => ({
    def: 'sensor-ds18b20',
    id,
    to: { GND: 'GND', DQ: id === on[0][0] ? 'b50' : id === on[1]?.[0] ? 'c50' : 'd50', VDD: vdd },
    around: { temperature },
  })),
  { ...PULLUP, to: { '1': dq, '2': vdd } },
];
const numbers = (text: string): number[] => (text.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
const quiet = (rig: Rig): void => expect(rig.now.problems).toEqual([]);

it('is found and read by the example on a Nano, three on a wire', async () => {
  const rig = await onNano(
    readFileSync('src/code/arduino/sketches/Thermometer.ino', 'utf8'),
    thermometers('5V', 'D2', ['p1', 4], ['p2', -18.5], ['p3', 61.5]),
  );
  await rig.until(() => rig.serial.split(' C').length === 4, 3);
  const [found, ...all] = numbers(rig.serial);
  expect(found).toBe(3);
  // They're found in the order of their numbers, lowest bit first.
  expect(all.map((c) => Math.round(c * 4) / 4).sort((a, b) => a - b)).toEqual([-18.5, 4, 61.5]);
  quiet(rig);
}, 60_000);

it('can be told how fine to be, alarms, and is missed when it’s gone', async () => {
  const rig = await onNano(
    `#include <DallasTemperature.h>
    OneWire wire(4); DallasTemperature sensors(&wire); DeviceAddress a;
    void setup() { Serial.begin(115200); sensors.begin(); sensors.getAddress(a, 0);
      sensors.setResolution(9); sensors.setHighAlarmTemp(a, 30); sensors.setLowAlarmTemp(a, -5);
      Serial.print(sensors.getResolution(a)); Serial.print(' '); Serial.print(sensors.getLowAlarmTemp(a)); Serial.print(' ');
      unsigned long t = millis(); sensors.requestTemperatures(); Serial.print(millis() - t); Serial.print(' ');
      Serial.print(sensors.getTempC(a)); Serial.print(' '); Serial.print(sensors.getTempF(a)); Serial.print(' ');
      Serial.print(sensors.hasAlarm()); Serial.print(' ');
      a[3] ^= 1; Serial.print(sensors.getTempC(a)); Serial.print(' '); Serial.println(sensors.getTempCByIndex(7)); }
    void loop() {}`,
    thermometers('5V', 'D4', ['p1', 33.5]),
  );
  await rig.until('\r\n');
  const [bits, low, took, ...rest] = numbers(rig.serial);
  expect([bits, low]).toEqual([9, -5]);
  expect(took).toBeGreaterThan(92);
  expect(took).toBeLessThan(100);
  expect(rest).toEqual([33.5, 92.3, 1, -127, -127]);
}, 60_000);

it('is read with OneWire’s own functions, as its example does', async () => {
  const rig = await onNano(
    `#include <OneWire.h>
    OneWire ds(10);
    void setup() { Serial.begin(115200); byte data[9], addr[8];
      while (ds.search(addr)) {
        if (OneWire::crc8(addr, 7) != addr[7]) Serial.print("CRC ");
        ds.reset(); ds.select(addr); ds.write(0x44, 1); delay(1000);
        ds.reset(); ds.select(addr); ds.write(0xBE); for (byte i = 0; i < 9; i++) data[i] = ds.read();
        for (byte i = 0; i < 8; i++) { Serial.print(addr[i], HEX); Serial.print(' '); }
        Serial.print((int16_t)(data[1] << 8 | data[0]) / 16.0);
        for (byte i = 2; i < 8; i++) { Serial.print(' '); Serial.print(data[i], HEX); }
        Serial.println(OneWire::crc8(data, 8) == data[8] ? " good" : " bad");
      }
      Serial.println("No more"); }
    void loop() {}`,
    thermometers('5V', 'D10', ['p1', 25.0625], ['p2', 50]),
  );
  await rig.until('No more', 4);
  const lines = rig.serial.trim().split('\r\n');
  const wanted = [
    ['p1', 25.0625],
    ['p2', 50],
  ] as const;
  for (const [id, c] of wanted) {
    const line = lines.find((l) =>
      l.startsWith(
        numberOf(id)
          .map((b) => `${b.toString(16).toUpperCase()} `)
          .join(''),
      ),
    )!;
    // Fresh from the factory it measures with all 12 bits, and says so.
    const [sixteenths, ...rest] = line.split(' ').slice(8);
    expect(Math.abs(Number(sixteenths) - c)).toBeLessThan(0.1);
    expect(rest.join(' ')).toBe('4B 46 7F FF C 10 good');
  }
}, 60_000);

it('takes three quarters of a second as it comes, and three of them run off a Nano’s 3.3 V pin', async () => {
  const [one, two, three, pullup] = thermometers('3V3', 'D2', ['p1', 19.5], ['p2', 21], ['p3', 22]);
  const rig = await onNano(
    `#include <DallasTemperature.h>
    OneWire wire(2); DallasTemperature sensors(&wire);
    void setup() { Serial.begin(115200); sensors.begin(); Serial.print(sensors.getResolution()); Serial.print(' ');
      Serial.print(sensors.getTempCByIndex(0)); Serial.print(' ');
      unsigned long t = millis(); sensors.requestTemperatures(); Serial.println(millis() - t); }
    void loop() {}`,
    [
      one,
      { ...two, to: { ...two.to, VDD: 'c36' } },
      { ...three, to: { ...three.to, VDD: 'd36' } },
      { ...pullup, to: { ...pullup.to, '2': 'e36' } },
    ],
  );
  await rig.until('\r\n');
  const [bits, before, took] = numbers(rig.serial);
  expect([bits, before]).toEqual([12, 85]);
  expect(took).toBeGreaterThan(745);
  expect(took).toBeLessThan(765);
  quiet(rig);
}, 60_000);

it('doesn’t answer without its resistor, and says that’s why', async () => {
  const [sensor] = thermometers('5V', 'D2', ['p1', 20]);
  const rig = await onNano(
    `#include <OneWire.h>
    OneWire ds(2);
    void setup() { Serial.begin(115200); Serial.println(ds.reset() ? "there" : "nobody"); }
    void loop() {}`,
    [{ ...sensor, to: { ...sensor.to, DQ: 'D2' } }],
  );
  await rig.until('\r\n');
  expect(rig.serial.trim()).toBe('nobody');
  expect(rig.now.problems.map((p) => p.message)).toEqual(['Nothing holds DQ up: it needs a 4.7 kΩ resistor to VDD.']);
}, 60_000);

it('is read by MicroPython’s own ds18x20 on a Pico, two on a wire', async () => {
  const [one, two, pullup] = thermometers('3V3', 'GP2', ['p1', 19.5], ['p2', -3]);
  // 3V3 has too few holes for them all, so the others get theirs from the first one's leg.
  const rig = onPico(readFileSync('src/code/pico/programs/Thermometer.py', 'utf8'), [
    one,
    { ...two, to: { ...two.to, VDD: 'c36' } },
    { ...pullup, to: { ...pullup.to, '2': 'd36' } },
  ]);
  await rig.until(() => rig.serial.split(' C').length === 3, 3);
  const all = numbers(rig.serial.slice(rig.serial.indexOf('Found')));
  expect(all[0]).toBe(2);
  expect(
    all
      .slice(1, 3)
      .map((c) => Math.round(c * 4) / 4)
      .sort((a, b) => a - b),
  ).toEqual([-3, 19.5]);
  quiet(rig);
}, 60_000);
