// The four-digit clock display on a TM1637, by its libraries and by hand.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Tm1637 } from '../src/engine/sim/modules/tm1637';
import { onNano, onPico, type OnBoard, type Rig } from './helpers/rig';

const example = (path: string): string => readFileSync(`src/code/${path}`, 'utf8');
const wired = (clk: string, dio: string, vcc = '5V'): OnBoard[] => [
  { def: 'tm1637', to: { CLK: clk, DIO: dio, VCC: vcc, GND: 'GND' } },
];
const says = (rig: Rig): string => rig.module<Tm1637>('tm1637').says();

/** Shows each of `calls` for a moment, and gives back what was on the display after each. */
async function shows(header: string, setup: string, calls: readonly string[]): Promise<string[]> {
  const sketch = `#include <${header}.h>
${setup}
${calls.map((call, i) => `void show${i}() { ${call} }`).join('\n')}
void setup() { Serial.begin(115200); begin(); ${calls.map((_, i) => `show${i}(); delay(1); Serial.println(${i}); delay(3);`).join(' ')} }
void loop() {}`;
  const rig = await onNano(sketch, wired('D2', 'D3'));
  const got: string[] = [];
  for (let i = 0; i < calls.length; i++) {
    await rig.until(() => rig.serial.split('\n').includes(`${i}\r`), 1);
    got.push(says(rig));
  }
  expect(rig.now.problems).toEqual([]);
  return got;
}

describe('a TM1637 clock display', () => {
  it('shows what TM1637Display is told to', async () => {
    const got = await shows('TM1637Display', 'TM1637Display d(2, 3);\nvoid begin() { d.setBrightness(7); }', [
      'd.showNumberDec(42);',
      'd.showNumberDec(42, true);',
      'd.showNumberDec(-5);',
      'd.showNumberDec(-12, false, 3, 1);',
      'd.showNumberDecEx(1234, 0b01000000);',
      'd.showNumberHexEx(0xCAFE);',
      'd.showNumberDec(7, false, 1, 0);',
      'd.clear(); d.showNumberDec(0);',
      'const uint8_t bars[] = {SEG_G, SEG_A | SEG_B | SEG_F | SEG_G}; d.setSegments(bars, 2, 1);',
      'd.setBrightness(2, false); d.showNumberDec(1);',
      'd.setBrightness(2); d.clear();',
    ]);
    expect(got).toEqual([
      'Showing   42',
      'Showing 0042',
      'Showing   −5',
      'Showing  −12',
      'Showing 12:34',
      'Showing CAFE',
      'Showing 7AFE',
      'Showing    0',
      'Showing  −°0',
      'Off till a program turns it on',
      'Brightness 2 of 7',
    ]);
  }, 60_000);

  it('and what the other library is told to', async () => {
    const got = await shows('TM1637', 'TM1637 d(2, 3);\nvoid begin() { d.set(BRIGHT_TYPICAL); d.init(); }', [
      'd.display(0, 1); d.display(3, 9);',
      'int8_t all[] = {1, 2, 0, 5}; d.point(POINT_ON); d.display(all);',
      'd.point(POINT_OFF); d.displayNum(-73);',
      'd.clearDisplay();',
    ]);
    expect(got).toEqual(['Showing 1  9', 'Showing 12:05', 'Showing  −73', 'Brightness 2 of 7']);
  }, 60_000);

  it('answers each byte, keeps to one digit at a fixed address, and takes more the brighter it is', async () => {
    const rig = await onNano(
      `const int CLK = 2, DIO = 3;
void high(int p) { pinMode(p, INPUT); delayMicroseconds(4); }
void low(int p) { pinMode(p, OUTPUT); delayMicroseconds(4); }
bool send(byte v) {
  for (int i = 0; i < 8; i++) { low(CLK); if (v >> i & 1) high(DIO); else low(DIO); high(CLK); }
  low(CLK); high(DIO); high(CLK);
  bool got = !digitalRead(DIO);
  low(CLK);
  // It lets go again once the ninth tick is over.
  high(DIO);
  Serial.print(got ? 'y' : 'n'); Serial.print(digitalRead(DIO) ? 'y' : 'n');
  low(DIO);
  return got;
}
void start() { high(CLK); high(DIO); low(DIO); }
void stop() { low(DIO); high(CLK); high(DIO); }
void setup() {
  Serial.begin(115200);
  start(); send(0x44); stop();
  start(); send(0xC2); send(0x06); send(0x5B); stop();
  start(); send(0x88); stop();
  Serial.println(" dim"); delay(5);
  start(); send(0x8F); stop();
  Serial.println(" bright");
}
void loop() {}`,
      wired('D2', 'D3'),
    );
    await rig.until(' dim');
    rig.run(0.002);
    const m = rig.module<Tm1637>('tm1637');
    expect(m.says()).toBe('Showing   2 ');
    const dim = m.amps;
    await rig.until(' bright');
    expect(m.amps).toBeGreaterThan(dim + 0.01);
    expect(m.amps).toBeLessThan(0.05);
    expect(rig.serial.trim()).toBe('yyyyyyyyyy dim\r\nyy bright');
  }, 60_000);

  it('counts the time by the example sketch', async () => {
    const rig = await onNano(example('arduino/sketches/Clock display.ino'), wired('D2', 'D3'));
    rig.run(0.2);
    expect(says(rig)).toBe('Showing 00:00');
    rig.run(0.4);
    expect(says(rig)).toBe('Showing 0000');
    rig.run(0.6);
    expect(says(rig)).toBe('Showing 00:01');
  }, 60_000);

  it('and by the program for a Pico', async () => {
    const rig = onPico(example('pico/programs/Clock display.py'), wired('GP2', 'GP3', '3V3'));
    await rig.until(() => says(rig).startsWith('Showing 00:00'), 4);
    await rig.until(() => says(rig) === 'Showing 00:01', 1.5);
    expect(rig.now.problems).toEqual([]);
  }, 60_000);
});
