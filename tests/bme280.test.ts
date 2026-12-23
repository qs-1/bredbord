// The BME280: its registers as the datasheet has them, and that the maths programs do on them comes to what's set
// on its card.

import { describe, expect, it } from 'vitest';
import { Bme280, DIG, fineTemperature, humidityOf, pressureOf } from '../src/engine/sim/modules/bme280';
import { Master } from './helpers/i2c';
import { onNano, onPico } from './helpers/rig';

const AIR = { temperature: 22, humidity: 45, pressure: 1013 };
/** One with power since 0. */
const made = (air: Record<string, number> = AIR): { bme: Bme280; bus: Master } => {
  const bme = new Bme280();
  bme.surround(0, air);
  const bus = new Master(bme, 0x76);
  bus.now = 0.01;
  return { bme, bus };
};
/** The raw numbers: temperature, pressure, humidity. */
const raw = (bus: Master): [number, number, number] => {
  const d = bus.read(0xf7, 8);
  return [(d[3] << 12) | (d[4] << 4) | (d[5] >> 4), (d[0] << 12) | (d[1] << 4) | (d[2] >> 4), (d[6] << 8) | d[7]];
};
/** What a program makes of them. */
const reading = (bus: Master): number[] => {
  const [t, p, h] = raw(bus);
  const fine = fineTemperature(t);
  return [fine / 5120, pressureOf(p, fine) / 100, humidityOf(h, fine)];
};

describe('its registers', () => {
  it('do the datasheet’s sums as its own example does', () => {
    expect(fineTemperature(519888) / 5120).toBeCloseTo(25.08, 2);
    expect(pressureOf(415148, fineTemperature(519888))).toBeCloseTo(100653.27, 1);
  });

  it('come up asleep, with nothing measured, and it says what it is', () => {
    const { bus, bme } = made();
    expect(bus.read(0xd0)).toEqual([0x60]);
    expect(raw(bus)).toEqual([0x80000, 0x80000, 0x8000]);
    expect(bme.says()).toBe('Asleep until a program asks it to measure');
    const [low, high] = bus.read(0x88, 2);
    expect(low | (high << 8)).toBe(DIG.T1);
    expect(new Master(bme, 0x77).read(0xd0)).toEqual([]);
  });

  it('measure once when they’re asked to, in the time that takes', () => {
    const { bus } = made();
    // Humidity's setting only counts once the other two have been written after it.
    bus.write(0xf2, 1, 0xf4, 0x25);
    bus.now += 0.005;
    expect(bus.read(0xf3)[0] & 8).toBe(8);
    expect(raw(bus)[0]).toBe(0x80000);
    bus.now += 0.004;
    expect(bus.read(0xf3)[0] & 8).toBe(0);
    const [t, p, h] = reading(bus);
    expect(t).toBeCloseTo(22, 1);
    expect(Math.abs(p - 1013)).toBeLessThan(0.15);
    expect(Math.abs(h - 45)).toBeLessThan(0.1);
    // And then it's asleep again, holding what it measured.
    expect(bus.read(0xf4)).toEqual([0x24]);
  });

  it('go on measuring in normal mode, and follow what’s set, slowly through the filter', () => {
    const { bme, bus } = made();
    bus.write(0xf5, 0, 0xf4, 0x27);
    bus.now = 1;
    expect(reading(bus)[0]).toBeCloseTo(22, 1);
    expect(raw(bus)[2]).toBe(0x8000);
    bme.surround(1, { ...AIR, temperature: -12.5, pressure: 700 });
    bus.now = 1.1;
    expect(reading(bus)[0]).toBeCloseTo(-12.5, 1);
    expect(Math.abs(reading(bus)[1] - 700)).toBeLessThan(0.15);
    // Sixteenths of the way at a time, one a second.
    bus.write(0xf5, 0xb0);
    bme.surround(1.1, { ...AIR, temperature: 40 });
    bus.now = 1.2;
    const first = reading(bus)[0];
    bus.now = 4.2;
    expect(first).toBeLessThan(0);
    expect(reading(bus)[0]).toBeGreaterThan(first + 5);
    expect(reading(bus)[0]).toBeLessThan(20);
  });

  it('go back to how they came up on a reset, and don’t go on by themselves when written', () => {
    const { bus } = made();
    bus.write(0xf4, 0x27);
    // A second register has to be named: these are 0xF5 = 0x10, not 0xF5 = 0xF5.
    bus.write(0xf5, 0x10);
    expect(bus.read(0xf4, 2)).toEqual([0x27, 0x10]);
    bus.write(0xe0, 0xb6);
    expect(bus.read(0xf3)[0] & 1).toBe(1);
    bus.now += 0.01;
    expect(bus.read(0xf2, 4)).toEqual([0, 0, 0, 0]);
  });

  it('cover all that can be set', () => {
    for (const [temperature, humidity, pressure] of [
      [-40, 0, 1100],
      [85, 100, 300],
      [0, 100, 1013],
      [50, 5, 850],
    ]) {
      const { bus } = made({ temperature, humidity, pressure });
      bus.write(0xf2, 5, 0xf4, 0xb7);
      bus.now = 1;
      const [t, p, h] = reading(bus);
      expect(Math.abs(t - temperature)).toBeLessThan(0.02);
      expect(Math.abs(p - pressure)).toBeLessThan(0.1);
      expect(Math.abs(h - humidity)).toBeLessThan(0.1);
    }
  });
});

const BME = { def: 'sensor-bme280', to: { SDA: 'A4', SCL: 'A5', GND: 'GND', VIN: '5V' } };

it('is read by Adafruit_BME280 on a Nano, over and over or when asked', async () => {
  const rig = await onNano(
    `#include <Adafruit_BME280.h>
    Adafruit_BME280 bme;
    void show() { Serial.print(bme.readTemperature()); Serial.print(' '); Serial.print(bme.readHumidity()); Serial.print(' ');
      Serial.print(bme.readPressure() / 100); Serial.print(' '); Serial.println(bme.readAltitude(1013.25)); }
    void setup() { Serial.begin(115200); Serial.print(bme.begin()); Serial.println(bme.begin(0x76)); show();
      bme.setSampling(Adafruit_BME280::MODE_FORCED, Adafruit_BME280::SAMPLING_X1, Adafruit_BME280::SAMPLING_NONE, Adafruit_BME280::SAMPLING_X1);
      delay(20); Serial.println("now"); delay(20); show(); bme.takeForcedMeasurement(); show(); Serial.println("end"); }
    void loop() {}`,
    [{ ...BME, around: { temperature: -7.5, humidity: 80, pressure: 900 } }],
  );
  await rig.until('now');
  rig.doc.parts[1].around = { temperature: 31, humidity: 20, pressure: 900 };
  rig.changed();
  await rig.until('end');
  const [ids, first, , old, asked] = rig.serial.split('\n').map((line) => line.trim());
  // Not at 0x77, where the library looks unless it's told.
  expect(ids).toBe('01');
  const near = (line: string, wanted: number[]): void =>
    line
      .split(' ')
      .forEach((v, i) => expect(Math.abs(Number(v) - wanted[i]), line).toBeLessThan([0.03, 0.2, 0.15, 1.5][i]));
  near(first, [-7.5, 80, 900, 988.7]);
  expect(old.startsWith('-7.')).toBe(true);
  expect(asked.split(' ').slice(1)).toEqual(
    ['20.00', 'nan', 'nan'].map((v, i) => (i ? v : expect.stringMatching(/^(19\.9|20\.0)/))),
  );
  near(asked.split(' ')[0], [31]);
}, 60_000);

it('is read by a Pico with bme280.py', async () => {
  const rig = onPico(
    `from machine import Pin, I2C
import bme280, bme280_float
i2c = I2C(0, sda=Pin(4), scl=Pin(5), freq=400000)
bme = bme280.BME280(i2c=i2c)
print(bme.values)
t, p, h = bme.read_compensated_data()
print(t // 10, p // 25600, h // 1024, round(bme.altitude, -1))
print([round(v) for v in bme280_float.BME280(i2c=i2c).read_compensated_data()], 'done')
`,
    [
      {
        ...BME,
        to: { SDA: 'GP4', SCL: 'GP5', GND: 'GND', VIN: '3V3' },
        around: { temperature: 24.5, humidity: 61, pressure: 990 },
      },
    ],
  );
  await rig.until('done');
  // The kinds of number each gives them in, noise and all.
  expect(rig.serial).toMatch(/'24\.[45]\dC', '9(89\.[89]|90\.[01])\dhPa', '6[01]\.\d\d%'/);
  expect(rig.serial).toMatch(/24[45] 9(89|90) 6[01] 19\d|200/);
  expect(rig.serial).toMatch(/\[2[45], 9(89[5-9]|900)\d, 61\] done/);
}, 60_000);
