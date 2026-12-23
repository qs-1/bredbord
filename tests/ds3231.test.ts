// The DS3231: time that goes by with the circuit's, its alarms and its pins, and the libraries people read it with.

import { afterEach, describe, expect, it } from 'vitest';
import { Ds3231, setWallClock } from '../src/engine/sim/modules/ds3231';
import { h } from './helpers/bench';
import { Master } from './helpers/i2c';
import { onNano, onPico } from './helpers/rig';

const ROOM = { cell: 1, temperature: 22 };
afterEach(() => setWallClock(null));

/** One with power since 0. */
const made = (around = ROOM): { clock: Ds3231; bus: Master } => {
  const clock = new Ds3231();
  clock.surround(0, around);
  return { clock, bus: new Master(clock, 0x68) };
};
const hex = (bytes: number[]): string => bytes.map((b) => b.toString(16).padStart(2, '0')).join(' ');

describe('its registers', () => {
  it('start at the first second of 2000 with the stop flag up, and count', () => {
    const { bus, clock } = made();
    expect(hex(bus.read(0, 7))).toBe('00 00 00 01 01 01 00');
    expect(hex(bus.read(0x0e, 2))).toBe('1c 88');
    expect(clock.says()).toBe('00:00:00, 1 January 2000, never set');
    bus.now = 3661.5;
    expect(hex(bus.read(0, 7))).toBe('01 01 01 01 01 01 00');
  });

  it('start at the computer’s time with a coin cell in, and not without', () => {
    setWallClock(() => new Date(2031, 10, 30, 23, 59, 58, 250));
    const { bus, clock } = made();
    expect(hex(bus.read(0, 7))).toBe('58 59 23 07 30 11 31');
    expect(bus.read(0x0f)[0] & 0x80).toBe(0);
    bus.now = 1.7;
    expect(bus.read(0)).toEqual([0x59]);
    bus.now = 1.8;
    expect(hex(bus.read(0, 7))).toBe('00 00 00 01 01 12 31');
    expect(clock.says()).toBe('00:00:00, 1 December 2031');
    expect(hex(made({ ...ROOM, cell: 0 }).bus.read(0, 7))).toBe('00 00 00 01 01 01 00');
  });

  it('go over the ends of months and years, leap ones too', () => {
    const after = (...set: number[]): string => {
      const { bus } = made();
      bus.write(0, ...set);
      bus.now = 1;
      return hex(bus.read(0, 7));
    };
    expect(after(0x59, 0x59, 0x23, 7, 0x28, 0x02, 0x28)).toBe('00 00 00 01 29 02 28');
    expect(after(0x59, 0x59, 0x23, 3, 0x28, 0x02, 0x30)).toBe('00 00 00 04 01 03 30');
    expect(after(0x59, 0x59, 0x23, 5, 0x31, 0x12, 0x99)).toBe('00 00 00 06 01 81 00');
    // In 12 hours: 11:59:59 PM, then 12:00:00 AM.
    expect(after(0x59, 0x59, 0x71, 5, 0x01, 0x06, 0x30)).toBe('00 00 52 06 02 06 30');
  });

  it('hold the time still while it’s read, and go round from the last to the first', () => {
    const { bus, clock } = made();
    bus.write(0, 0x59, 0x59, 0x23);
    clock.hears(0x68, 0.9);
    clock.begin(false, 0.9);
    clock.write(0, 0.9);
    clock.begin(true, 0.9);
    // The second turns after the first byte has gone.
    expect([clock.read(0.9), clock.read(1.1), clock.read(1.1)]).toEqual([0x59, 0x59, 0x23]);
    bus.now = 2;
    expect(bus.read(0x12, 3).slice(1)).toEqual([0x01, 0x00]);
  });

  it('let their flags be cleared but not set, and measure the temperature when asked', () => {
    const { bus, clock } = made();
    bus.write(0x0f, 0x03);
    expect(bus.read(0x0f)[0] & 0x83).toBe(0);
    bus.write(0x0f, 0x88);
    expect(bus.read(0x0f)[0]).toBe(0x08);
    expect(bus.read(0x11, 2)).toEqual([22, 0]);
    expect(made({ ...ROOM, cell: 0 }).bus.read(0x0f, 4)).toEqual([0x8c, 0, 0, 0]);
    // It looks again every 64 seconds, or for CONV, which clears itself.
    clock.surround(1, { ...ROOM, temperature: -10.25 });
    bus.now = 2;
    expect(bus.read(0x11, 2)).toEqual([22, 0]);
    bus.write(0x0e, 0x3c);
    expect([bus.read(0x0e)[0], bus.read(0x0f)[0]]).toEqual([0x3c, 0x0c]);
    bus.now = 2.3;
    expect([bus.read(0x0e)[0], bus.read(0x0f)[0]]).toEqual([0x1c, 0x08]);
    // −10.25 is −11 and three quarters.
    expect(bus.read(0x11, 2)).toEqual([0x100 - 11, 0xc0]);
  });

  it('raise an alarm when what it looks at matches, and pull SQW for the ones that are on', () => {
    const { bus, clock } = made();
    bus.write(0x07, 0x05, 0x80, 0x80, 0x80);
    bus.write(0x0b, 0x01, 0x80, 0x80);
    bus.write(0x0e, 0x05);
    bus.now = 4.9;
    expect(bus.read(0x0f)[0] & 3).toBe(0);
    expect(clock.sqw().low).toBe(false);
    bus.now = 5.1;
    expect(bus.read(0x0f)[0] & 3).toBe(1);
    expect(clock.sqw().low).toBe(true);
    bus.write(0x0f, 0);
    expect(clock.sqw().low).toBe(false);
    // Alarm 2, at one minute past any hour: the flag goes up, but it isn't on.
    bus.now = 60.5;
    expect(bus.read(0x0f)[0] & 3).toBe(2);
    expect(clock.sqw().low).toBe(false);
  });

  it('are beside a memory of 4096 bytes that takes a while over each write', () => {
    const { bus, clock } = made();
    const memory = new Master(clock, 0x57);
    let kept = 0;
    clock.memory.wrote = () => kept++;
    // Two bytes past the end of a page go to its start.
    memory.write(0x01, 0x3e, 1, 2, 3, 4);
    expect(memory.write(0)).toBe(-1);
    expect(bus.read(0x0e)).toEqual([0x1c]);
    memory.now = 0.011;
    memory.write(0x01, 0x3e);
    expect(memory.read(null, 3)).toEqual([1, 2, 0xff]);
    memory.write(0x01, 0x20);
    expect(memory.read(null, 3)).toEqual([3, 4, 0xff]);
    expect(kept).toBe(1);
  });
});

const RTC = { def: 'sensor-ds3231', to: { '32K': '', SQW: '', SCL: 'A5', SDA: 'A4', VCC: '5V', GND: 'GND' } };

describe('on a Nano', () => {
  it('is set and read by RTClib, with its dates and lengths of time', async () => {
    const rig = await onNano(
      `#include <RTClib.h>
      RTC_DS3231 rtc;
      void setup() { Serial.begin(115200); Serial.print(rtc.begin()); Serial.println(rtc.lostPower());
        rtc.adjust(DateTime(2028, 2, 28, 23, 59, 59)); Serial.println(rtc.lostPower());
        DateTime was = rtc.now(); delay(1500); DateTime now = rtc.now();
        Serial.println(now.timestamp()); Serial.println((now - was).totalseconds());
        char text[] = "DDD, DD MMM YYYY hh:mm AP"; Serial.println((now + TimeSpan(1, 13, 5, 0)).toString(text));
        Serial.println(now.unixtime()); Serial.println(DateTime("Dec 25 2026", "08:09:10").timestamp(DateTime::TIMESTAMP_DATE));
        Serial.println(DateTime(F(__DATE__), F(__TIME__)).isValid());
        Serial.println(rtc.getTemperature()); Serial.println("end"); }
      void loop() {}`,
      [{ ...RTC, around: { temperature: 19.5 } }],
    );
    await rig.until('end', 4);
    expect(rig.serial.trim().split('\r\n')).toEqual([
      '11',
      '0',
      '2028-02-29T00:00:00',
      '1',
      'Wed, 01 Mar 2028 01:05 PM',
      String(Date.UTC(2028, 1, 29) / 1000),
      '2026-12-25',
      '1',
      '19.50',
      'end',
    ]);
  }, 60_000);

  it('wakes a sketch with an alarm, beats a square wave, and keeps bytes in its memory', async () => {
    const rig = await onNano(
      `#include <RTClib.h>
      RTC_DS3231 rtc; volatile unsigned long rang, beats;
      void ring() { rang = millis(); } void beat() { beats++; }
      void setup() { Serial.begin(115200); rtc.begin(); rtc.adjust(DateTime(2030, 1, 1)); unsigned long from = millis();
        rtc.writeSqwPinMode(DS3231_OFF); rtc.clearAlarm(1); pinMode(2, INPUT); attachInterrupt(digitalPinToInterrupt(2), ring, FALLING);
        Serial.print(rtc.setAlarm1(rtc.now() + TimeSpan(2), DS3231_A1_Second)); while (!rang) {}
        Serial.print(' '); Serial.print(rang - from); Serial.print(' '); Serial.print(rtc.alarmFired(1)); rtc.clearAlarm(1);
        Serial.print(digitalRead(2)); detachInterrupt(digitalPinToInterrupt(2));
        attachInterrupt(digitalPinToInterrupt(2), beat, FALLING); rtc.writeSqwPinMode(DS3231_SquareWave1kHz);
        beats = 0; delay(100); Serial.print(' '); Serial.print(beats);
        Wire.beginTransmission(0x57); Wire.write(0); Wire.write(5); Wire.write(42); Wire.endTransmission();
        while (Wire.beginTransmission(0x57), Wire.endTransmission()) {}
        Wire.beginTransmission(0x57); Wire.write(0); Wire.write(5); Wire.endTransmission(false);
        Wire.requestFrom(0x57, 1); Serial.print(' '); Serial.print(Wire.read()); Serial.println(" end"); }
      void loop() {}`,
      [{ ...RTC, to: { ...RTC.to, SQW: 'D2' } }],
    );
    await rig.until('end', 5);
    const [set, after, fired, beats, byte] = rig.serial.split(' ');
    expect([set, fired, byte]).toEqual(['1', '11', '42']);
    expect(Math.abs(Number(after) - 2000)).toBeLessThan(10);
    expect(Math.abs(Number(beats) - 102)).toBeLessThan(3);
    // Its memory is saved with the circuit.
    expect(atob(rig.sim.takeWrites().get('sensor-ds3231')!).charCodeAt(5)).toBe(42);
  }, 60_000);

  it('gives 32,768 beats a second on 32K, which only pulls low', async () => {
    const rig = await onNano('void setup() {} void loop() {}', [
      { ...RTC, to: { ...RTC.to, SDA: '', SCL: '', '32K': 'D3' } },
    ]);
    const { sim } = rig;
    rig.run(0.01);
    const net = sim.netOf(h('b34'));
    const from = sim.edges(net).rises;
    rig.run(0.05);
    expect(Math.abs(sim.edges(net).rises - from - 1638)).toBeLessThan(3);
  }, 60_000);
});

it('is set and read by a Pico with ds3231.py', async () => {
  const rig = onPico(
    `from machine import Pin, I2C
import ds3231, time
i2c = I2C(0, sda=Pin(4), scl=Pin(5), freq=400000)
rtc = ds3231.DS3231(i2c)
print(rtc.OSF())
rtc.datetime((2029, 12, 31, 1, 23, 59, 58, 0))
rtc.alarm1((0, 0, 0), ds3231.AL1_MATCH_HMS)
time.sleep(0.5)
print(rtc.OSF(), rtc.datetime(), rtc.check_alarm(1))
time.sleep(1.6)
print(rtc.datetime(), rtc.check_alarm(1), rtc.check_alarm(1), rtc.temperature())
print([hex(a) for a in i2c.scan()], 'done')
`,
    [{ ...RTC, to: { ...RTC.to, SDA: 'GP4', SCL: 'GP5', VCC: '3V3' } }],
  );
  await rig.until('done', 5);
  const [stopped, before, after, found] = rig.serial.slice(rig.serial.indexOf('True')).split('\r\n');
  expect(stopped).toBe('True');
  expect(before).toBe('False (2029, 12, 31, 1, 23, 59, 58, 0) False');
  expect(after).toBe('(2030, 1, 1, 2, 0, 0, 0, 0) True False 22.0');
  expect(found).toBe("['0x57', '0x68'] done");
}, 60_000);
