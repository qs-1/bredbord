// The MPU-6050: its registers as the datasheet has them, and the libraries people read it with.

import { describe, expect, it } from 'vitest';
import { Mpu6050 } from '../src/engine/sim/modules/mpu6050';
import { h } from './helpers/bench';
import { Master } from './helpers/i2c';
import { onNano, onPico, type Rig } from './helpers/rig';

const LEVEL = { x: 0, y: 0 };
/** One with power since 0, asleep as it comes. */
const made = (around = LEVEL): { mpu: Mpu6050; bus: Master } => {
  const mpu = new Mpu6050();
  mpu.tilt(0, around, 0);
  return { mpu, bus: new Master(mpu, 0x68) };
};
const near = (got: readonly number[], wanted: readonly number[], by: number): void =>
  got.forEach((v, i) => expect(Math.abs(v - wanted[i]), `${got}`).toBeLessThan(by));

describe('its registers', () => {
  it('come up asleep, showing nothing, and it says what it is', () => {
    const { bus, mpu } = made({ x: 30, y: 0 });
    expect([bus.read(0x75)[0], bus.read(0x6b)[0]]).toEqual([0x68, 0x40]);
    bus.now = 0.1;
    expect(bus.words(0x3b, 7)).toEqual([0, 0, 0, 0, 0, 0, 0]);
    bus.write(0x6b, 0);
    bus.now = 0.2;
    expect(bus.words(0x3b, 7)[2]).toBeGreaterThan(13000);
    // A reset puts it back to sleep, and what it is can't be written over.
    bus.write(0x75, 0);
    bus.write(0x6b, 0x80);
    expect([bus.read(0x75)[0], bus.read(0x6b)[0]]).toEqual([0x68, 0x40]);
    expect(mpu.says()).toBe('Tilted 30° about X and 0° about Y, asleep until a program wakes it');
  });

  it('answer at 0x69 with AD0 high', () => {
    const { mpu, bus } = made();
    mpu.tilt(0.1, LEVEL, 1);
    expect(bus.write(0x75)).toBe(-1);
    expect(new Master(mpu, 0x69).read(0x75)).toEqual([0x68]);
  });

  it('show gravity by how it’s tilted, in the range it’s set to', () => {
    const { mpu, bus } = made();
    bus.write(0x6b, 0);
    bus.write(0x1a, 6);
    bus.now = 0.01;
    near(bus.words(0x3b, 3), [0, 0, 16384], 80);
    mpu.tilt(1, { x: 30, y: 0 }, 0);
    bus.now = 3;
    near(bus.words(0x3b, 3), [0, 8192, 14189], 80);
    mpu.tilt(3, { x: 0, y: 90 }, 0);
    bus.now = 5;
    near(bus.words(0x3b, 3), [-16384, 0, 0], 80);
    bus.write(0x1c, 0x18);
    bus.now = 5.1;
    near(bus.words(0x3b, 3), [-2048, 0, 0], 12);
    // 25 °C, by the datasheet's sum.
    near([bus.words(0x41, 1)[0] / 340 + 36.53], [25], 0.1);
  });

  it('show how fast it turns while it’s being tilted: added up, that’s the tilt', () => {
    const { mpu, bus } = made();
    bus.write(0x6b, 0);
    bus.write(0x1b, 0x08);
    mpu.tilt(1, { x: 40, y: 0 }, 0);
    let angle = 0;
    for (bus.now = 1; bus.now < 2; bus.now += 0.002) angle += (bus.words(0x43, 1)[0] / 65.5) * 0.002;
    expect(angle).toBeGreaterThan(39);
    expect(angle).toBeLessThan(41);
    near(bus.words(0x43, 3), [0, 0, 0], 40);
  });

  it('hold a sample still while it’s read, and come to the same noise each time', () => {
    const { bus } = made();
    bus.write(0x6b, 0);
    bus.now = 0.01;
    const once = bus.words(0x3b, 7);
    expect(bus.words(0x3b, 7)).toEqual(once);
    bus.now = 0.02;
    expect(bus.words(0x3b, 7)).not.toEqual(once);
    const other = made().bus;
    other.write(0x6b, 0);
    other.now = 0.01;
    expect(other.words(0x3b, 7)).toEqual(once);
  });

  it('fill the FIFO at the sample rate, with what’s asked for, and say when it’s too full', () => {
    const { bus } = made();
    bus.write(0x6b, 0);
    // 100 samples a second, and acceleration alone.
    bus.write(0x19, 9, 1);
    bus.write(0x23, 0x08);
    bus.write(0x6a, 0x44);
    bus.now = 0.101;
    expect(bus.words(0x72, 1)).toEqual([60]);
    expect(bus.words(0x74, 3)[2]).toBeGreaterThan(15000);
    expect(bus.words(0x72, 1)).toEqual([54]);
    bus.now = 3;
    expect(bus.words(0x72, 1)).toEqual([1024]);
    expect(bus.read(0x3a)[0] & 0x10).toBe(0x10);
  });

  it('notice movement past the threshold, for as long as it’s asked to last', () => {
    const { mpu, bus } = made();
    bus.write(0x6b, 0);
    bus.write(0x1c, 4);
    bus.write(0x1f, 10, 20);
    bus.now = 1;
    expect(bus.read(0x3a)[0] & 0x40).toBe(0);
    mpu.tilt(1, { x: 20, y: 0 }, 0);
    bus.now = 1.015;
    expect(bus.read(0x3a)[0] & 0x40).toBe(0);
    bus.now = 1.03;
    expect(bus.read(0x3a)[0] & 0x40).toBe(0x40);
    expect(bus.read(0x3a)[0] & 0x40).toBe(0);
  });
});

const MPU = {
  def: 'sensor-mpu6050',
  to: { INT: '', AD0: '', XCL: '', XDA: '', SDA: 'A4', SCL: 'A5', GND: 'GND', VCC: '5V' },
};
/** Tilts it as its card does. */
const tilt = (rig: Rig, x: number, y: number): void => {
  rig.doc.parts[1].around = { x, y };
  rig.changed();
};
const numbers = (line: string): number[] => line.trim().split(' ').map(Number);
const last = (rig: Rig): number[] => numbers(rig.serial.trim().split('\n').at(-1)!);

describe('on a Nano', () => {
  it('is read by Adafruit_MPU6050', async () => {
    const rig = await onNano(
      `#include <Adafruit_MPU6050.h>
      #include <Adafruit_Sensor.h>
      Adafruit_MPU6050 mpu;
      void setup() { Serial.begin(115200); Serial.println(mpu.begin()); mpu.setAccelerometerRange(MPU6050_RANGE_8_G);
        mpu.setGyroRange(MPU6050_RANGE_500_DEG); mpu.setFilterBandwidth(MPU6050_BAND_5_HZ);
        Serial.println(mpu.getAccelerometerRange()); }
      void loop() { sensors_event_t a, g, t; mpu.getEvent(&a, &g, &t);
        Serial.print(a.acceleration.x); Serial.print(' '); Serial.print(a.acceleration.y); Serial.print(' ');
        Serial.print(a.acceleration.z); Serial.print(' '); Serial.print(g.gyro.x); Serial.print(' ');
        Serial.println(t.temperature); delay(20); }`,
      [{ ...MPU, around: { x: 0, y: 30 } }],
    );
    await rig.until(() => rig.serial.split('\n').length > 4);
    expect(rig.serial.startsWith('1\r\n2\r\n')).toBe(true);
    near(last(rig), [-4.9, 0, 8.49, 0, 25], 0.1);
    tilt(rig, 90, 0);
    rig.run(0.05);
    expect(last(rig)[3]).toBeGreaterThan(3);
    rig.run(1);
    near(last(rig), [0, 9.81, 0, 0, 25], 0.1);
  }, 60_000);

  it('gives angles through MPU6050_light', async () => {
    const rig = await onNano(
      `#include <Wire.h>
      #include <MPU6050_light.h>
      MPU6050 mpu(Wire);
      void setup() { Serial.begin(115200); Wire.begin(); Serial.println(mpu.begin()); delay(20); mpu.calcOffsets(); Serial.println("ready"); }
      void loop() { mpu.update(); static long at; if (millis() - at > 20) { at = millis();
        Serial.print(mpu.getAngleX()); Serial.print(' '); Serial.println(mpu.getAngleY()); } }`,
      [MPU],
    );
    await rig.until('ready', 4);
    expect(rig.serial.startsWith('0\r\n')).toBe(true);
    rig.run(0.1);
    near(last(rig), [0, 0], 0.5);
    tilt(rig, 35, 0);
    rig.run(1);
    near(last(rig), [35, 0], 1);
    tilt(rig, 0, -20);
    rig.run(1);
    near(last(rig), [0, -20], 1);
  }, 60_000);

  it('is read by the older MPU6050 library, and by plain Wire at its other address', async () => {
    const rig = await onNano(
      `#include "I2Cdev.h"
      #include "MPU6050.h"
      MPU6050 mpu(0x69); int16_t ax, ay, az, gx, gy, gz;
      void setup() { Wire.begin(); Serial.begin(115200); mpu.initialize(); Serial.println(mpu.testConnection());
        mpu.setDLPFMode(MPU6050_DLPF_BW_5); delay(5);
        mpu.getMotion6(&ax, &ay, &az, &gx, &gy, &gz); Serial.print(ax); Serial.print(' '); Serial.print(ay);
        Serial.print(' '); Serial.println(az);
        Wire.beginTransmission(0x69); Wire.write(0x3B); Wire.endTransmission(false); Wire.requestFrom(0x69, 6, true);
        for (int i = 0; i < 3; i++) { int16_t v = Wire.read() << 8 | Wire.read(); Serial.print(v); Serial.print(' '); }
        Wire.beginTransmission(0x68); Serial.println(Wire.endTransmission()); }
      void loop() {}`,
      [{ ...MPU, to: { ...MPU.to, AD0: '3V3' }, around: { x: -90, y: 0 } }],
    );
    await rig.until(() => rig.serial.split('\n').length > 3);
    const [ok, first, second] = rig.serial.split('\n');
    expect(ok.trim()).toBe('1');
    near(numbers(first), [0, -16384, 0], 80);
    near(numbers(second), [0, -16384, 0, 2], 80);
  }, 60_000);

  it('pulls INT for each sample, held till it’s read, and never above 3.3 V', async () => {
    const rig = await onNano(
      `#include <Wire.h>
      volatile int seen; void on() { seen++; }
      void put(byte r, byte v) { Wire.beginTransmission(0x68); Wire.write(r); Wire.write(v); Wire.endTransmission(); }
      int status() { Wire.beginTransmission(0x68); Wire.write(0x3A); Wire.endTransmission(false); Wire.requestFrom(0x68, 1); return Wire.read(); }
      void setup() { Serial.begin(115200); Wire.begin(); attachInterrupt(digitalPinToInterrupt(2), on, RISING);
        put(0x6B, 0); put(0x1A, 1); put(0x19, 4); put(0x38, 1); seen = 0; delay(50); Serial.print(seen); Serial.print(' ');
        put(0x37, 0x20); delay(20); seen = 0; for (int i = 0; i < 4; i++) { status(); delay(12); }
        Serial.print(seen); Serial.println(" end"); }
      void loop() {}`,
      [{ ...MPU, to: { ...MPU.to, INT: 'D2' } }],
    );
    await rig.until('end');
    // Two hundred a second, in pulses; then held, once for each time it's read.
    const [pulses, held] = numbers(rig.serial.replace(' end', ''));
    expect(pulses).toBeGreaterThanOrEqual(9);
    expect(pulses).toBeLessThanOrEqual(11);
    expect(held).toBe(4);
    expect(rig.now.volts(h('e34'))!).toBeCloseTo(3.3, 1);
    // The Nano's own pull-ups lift the bus a little over that.
    expect(rig.now.volts(h('e38'))!).toBeLessThan(3.6);
  }, 60_000);
});

it('is read by a Pico with mpu6050.py, and its 3.3 V is safe for it from 5 V', async () => {
  const rig = onPico(
    `from machine import Pin, I2C
from mpu6050 import MPU6050, accel
i2c = I2C(0, sda=Pin(4), scl=Pin(5), freq=400000)
mpu = MPU6050(i2c)
a, t = mpu.accel, mpu.read_angle()
print(round(a.x, 1), round(a.y, 1), round(a.z, 1), round(t['x']), round(mpu.temperature), round(mpu.read_accel_data()['z']))
print(accel(i2c).get_values()['AcY'] > 13000, 'done')
`,
    [
      {
        ...MPU,
        to: { ...MPU.to, SDA: 'GP4', SCL: 'GP5', VCC: 'VBUS' },
        around: { x: 60, y: 0 },
      },
    ],
  );
  await rig.until('done');
  expect(rig.serial).toMatch(/-?0\.0 0\.9 0\.5 60 25 5\r\nTrue done/);
  expect(rig.now.problems).toEqual([]);
}, 60_000);
