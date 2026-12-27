// The 16 × 2 LCD with a PCF8574 behind it: what libraries write shows on it, through the board's eight pins.

import { describe, expect, it } from 'vitest';
import { lcdText } from '../src/engine/sim/lcd';
import { LCD1602_I2C_MODEL, type Lcd1602I2c } from '../src/engine/sim/modules/lcd1602-i2c';
import { h } from './helpers/bench';
import { onNano, onPico, type Rig } from './helpers/rig';

const LCD = { def: 'lcd-1602-i2c', to: { GND: 'GND', VCC: '5V', SDA: 'A4', SCL: 'A5' } };
const lcd = (rig: Rig): Lcd1602I2c => rig.module<Lcd1602I2c>('lcd-1602-i2c');
const text = (rig: Rig): string[] => lcdText(lcd(rig).reading());

describe('on a Nano', () => {
  it('shows what LiquidCrystal_I2C writes, whether or not its wires are followed', async () => {
    const sketch = `#include <LiquidCrystal_I2C.h>
      LiquidCrystal_I2C lcd(0x27, 16, 2);
      byte heart[8] = {0, 10, 31, 31, 14, 4, 0, 0};
      void setup() { Serial.begin(115200); lcd.init(); lcd.backlight(); lcd.createChar(1, heart);
        lcd.setCursor(2, 0); lcd.print("Hello"); lcd.setCursor(0, 1); lcd.print(21.5); lcd.print((char)223);
        lcd.print("C "); lcd.write(1); lcd.cursor(); Serial.println("done"); }
      void loop() {}`;
    const quick = await onNano(sketch, [LCD]);
    const slow = await onNano(sketch, [LCD]);
    slow.sim.lookAt([h('b34')]);
    slow.sim.lookAt([h('b36'), h('b37')]);
    for (const rig of [quick, slow]) {
      await rig.until('done');
      expect(text(rig)).toEqual(['  Hello         ', '21.50°C         ']);
    }
    expect(slow.sim.edges(slow.sim.netOf(h('b37'))).rises).toBeGreaterThan(1000);
    const { dots, key } = lcd(quick).reading();
    expect(key).toBe(lcd(slow).reading().key);
    // The heart, and the line of the cursor after it.
    const at = (col: number): number[] => Array.from({ length: 8 }, (_, r) => dots[(8 + r) * 16 + col]);
    expect(at(8)).toEqual([0, 10, 31, 31, 14, 4, 0, 0]);
    expect(at(9)).toEqual([0, 0, 0, 0, 0, 0, 0, 31]);
    expect(lcd(quick).glow).toBe(1);
  }, 60_000);

  it('works with the pins given one by one, and the backlight goes on and off', async () => {
    const rig = await onNano(
      `#include <Wire.h>
      #include <LiquidCrystal_I2C.h>
      LiquidCrystal_I2C lcd(0x27, 2, 1, 0, 4, 5, 6, 7, 3, POSITIVE);
      void setup() { Serial.begin(115200); lcd.begin(16, 2); lcd.print("Lit"); Serial.println("lit"); delay(20);
        lcd.setBacklight(LOW); Serial.println("dark"); delay(20); lcd.noDisplay(); Serial.println("off"); }
      void loop() {}`,
      [LCD],
    );
    // With power and no program yet, it's lit with a row of blocks, as a new one is.
    rig.run(0.001);
    expect(lcd(rig).glow).toBe(1);
    expect(lcd(rig).reading().dots.slice(0, 16)).toEqual(new Uint8Array(16).fill(31));
    expect(lcd(rig).says()).toBe('Waiting for a program to set it up');
    await rig.until('lit');
    expect(text(rig)[0]).toBe('Lit             ');
    expect(lcd(rig).glow).toBe(1);
    await rig.until('dark');
    expect(lcd(rig).glow).toBe(0);
    await rig.until('off');
    rig.run(0.002);
    expect(text(rig)[0].trim()).toBe('');
    expect(lcd(rig).says()).toBe('Switched off by the program');
  }, 60_000);

  it('can be read back through the board, and doesn’t answer elsewhere or without power', async () => {
    const sketch = `#include <Wire.h>
      #include <LiquidCrystal_I2C.h>
      LiquidCrystal_I2C lcd(0x27, 16, 2);
      byte pins(byte v) { Wire.beginTransmission(0x27); Wire.write(v); return Wire.endTransmission(); }
      byte half(byte v) { pins(v); pins(v | 4); Wire.requestFrom(0x27, 1); byte r = Wire.read() & 0xF0; pins(v); return r; }
      byte whole(byte rs) { byte a = half(0xF2 | rs | 8); return a | half(0xF2 | rs | 8) >> 4; }
      void setup() { Serial.begin(115200); lcd.init(); lcd.backlight(); lcd.print("Hi"); lcd.setCursor(0, 0);
        Serial.print(whole(1), HEX); Serial.print(' '); Serial.print(whole(1), HEX); Serial.print(' ');
        Serial.print(whole(0), HEX); lcd.command(1); Serial.print(' '); Serial.print(whole(0) >> 7);
        for (int a = 1; a < 127; a++) { Wire.beginTransmission(a); if (!Wire.endTransmission()) { Serial.print(" @"); Serial.print(a, HEX); } }
        Serial.println(" end"); }
      void loop() {}`;
    // Its two letters, the address after them, and then the busy flag while it clears itself.
    expect((await (await onNano(sketch, [LCD])).until('end')).serial).toBe('48 69 2 1 @27 end\r\n');
    const dead = await onNano(sketch, [{ ...LCD, to: { ...LCD.to, VCC: '' } }]);
    expect((await dead.until('end', 4)).serial).not.toContain('@');
  }, 60_000);

  it('is only readable with its contrast turned up', async () => {
    const rig = await onNano('void setup() {} void loop() {}', [{ ...LCD, around: { contrast: 40 } }]);
    expect(lcd(rig).reading().contrast).toBe(0);
    rig.doc.parts[1].around = { contrast: 84 };
    rig.changed();
    expect(lcd(rig).reading().contrast).toBe(1);
    expect(lcd(rig).reading().ghost).toBe(0);
  }, 60_000);
});

it('shows what a Pico writes with pico_i2c_lcd', async () => {
  const rig = onPico(
    `from machine import Pin, I2C
from pico_i2c_lcd import I2cLcd
i2c = I2C(0, sda=Pin(4), scl=Pin(5), freq=400000)
lcd = I2cLcd(i2c, 0x27, 2, 16)
lcd.custom_char(0, bytes((31, 17, 17, 17, 17, 17, 31, 0)))
lcd.putstr("Hello, Pico!\\n21" + chr(223) + chr(0))
print(i2c.scan(), 'done')
`,
    [{ ...LCD, to: { GND: 'GND', VCC: '3V3', SDA: 'GP4', SCL: 'GP5' }, around: { contrast: 100 } }],
  );
  await rig.until('done');
  expect(rig.serial).toContain('[39] done');
  expect(text(rig)).toEqual(['Hello, Pico!    ', '21°             ']);
  // Made for 5 V, it's there at 3.3 V but faint.
  const { contrast } = lcd(rig).reading();
  expect(contrast).toBeGreaterThan(0.3);
  expect(contrast).toBeLessThan(0.5);
}, 60_000);

it('always asks to be woken later than it is, so time goes on', () => {
  // Where a blink starts is worked out by dividing, and a hair short there it would ask for the very same moment again.
  const module = { at() {}, around: { of: () => ({ contrast: 50 }) }, port: { step: () => false } };
  const state = { module, wake: 0 };
  let now = 0;
  for (let blink = 0; blink < 1000; blink++) {
    LCD1602_I2C_MODEL.eval({ now, vcc: 5, get: () => 1, set() {} } as never, state as never);
    expect(state.wake).toBeGreaterThan(now);
    now = state.wake;
  }
});
