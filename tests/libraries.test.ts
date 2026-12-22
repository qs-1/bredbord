// The libraries and drivers Bredbord has for the parts on the desk: what's written with them shows up on the part.

import { describe, expect, it } from 'vitest';
import { driversFor } from '../src/code/pico/drivers';
import type { Ssd1306 } from '../src/engine/sim/modules/ssd1306';
import { onNano, onPico, type Rig } from './helpers/rig';

/** Part of the screen as text, a # to each lit dot. */
const picture = (rig: Rig, x0: number, y0: number, w: number, high: number): string => {
  const oled = rig.module<Ssd1306>('oled-ssd1306');
  return Array.from({ length: high }, (_, y) =>
    Array.from({ length: w }, (_, x) => (oled.lit(x0 + x, y0 + y) ? '#' : '.')).join(''),
  ).join('\n');
};

describe('drivers for the Pico', () => {
  it('are the ones the program imports, and no others', () => {
    expect([...driversFor('from ssd1306 import SSD1306_I2C\nimport time').keys()]).toEqual(['ssd1306.py']);
    expect([...driversFor('import time, ssd1306 as oled # the screen').keys()]).toEqual(['ssd1306.py']);
    expect([...driversFor('# import ssd1306\nprint("import ssd1306")').keys()]).toEqual([]);
  });
});

describe('an OLED screen', () => {
  const LETTER = `.###.
#...#
#...#
#...#
#####
#...#
#...#`;

  it('draws with the Arduino library', async () => {
    const rig = await onNano(
      `#include <Adafruit_SSD1306.h>
      Adafruit_SSD1306 screen(128, 64, &Wire, -1);
      void setup() { Serial.begin(115200); Serial.print(screen.begin(SSD1306_SWITCHCAPVCC, 0x3C));
        screen.setTextColor(WHITE); screen.setCursor(0, 0); screen.print(F("A")); screen.setTextSize(2); screen.print('A');
        screen.fillRect(40, 0, 5, 3, WHITE); screen.fillCircle(100, 40, 3, WHITE); screen.drawLine(0, 20, 6, 23, WHITE);
        screen.display(); Serial.println("done"); }
      void loop() {}`,
      [{ def: 'oled-ssd1306', to: { GND: 'GND', VCC: '5V', SCL: 'A5', SDA: 'A4' } }],
    );
    await rig.until('\n');
    expect(rig.serial).toBe('1done\r\n');
    expect(picture(rig, 0, 0, 5, 7)).toBe(LETTER);
    expect(picture(rig, 6, 0, 4, 4)).toBe('..##\n..##\n##..\n##..');
    expect(picture(rig, 39, 0, 7, 4)).toBe('.#####.\n.#####.\n.#####.\n.......');
    expect(picture(rig, 97, 37, 7, 7)).toBe('..###..\n.#####.\n#######\n#######\n#######\n.#####.\n..###..');
    expect(picture(rig, 0, 20, 7, 4)).toBe('##.....\n..##...\n....##.\n......#');
  }, 60_000);

  it('draws with the MicroPython driver', async () => {
    const rig = onPico(
      `from machine import Pin, I2C
from ssd1306 import SSD1306_I2C
screen = SSD1306_I2C(128, 64, I2C(0, sda=Pin(4), scl=Pin(5), freq=400000))
screen.fill_rect(10, 20, 4, 2, 1)
screen.show()
print('done')
`,
      [{ def: 'oled-ssd1306', to: { GND: 'GND', VCC: '3V3', SCL: 'GP5', SDA: 'GP4' } }],
    );
    await rig.until('done');
    expect(picture(rig, 9, 19, 6, 4)).toBe('......\n.####.\n.####.\n......');
  }, 60_000);
});
