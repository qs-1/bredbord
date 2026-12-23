// The LED matrix: its MAX7219 told things over SPI, by a sketch's own pins, by the Nano's and the Pico's SPI, and
// through another one.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Max7219 } from '../src/engine/sim/modules/max7219';
import { onNano, onPico, type OnBoard, type Rig } from './helpers/rig';

const ID = 'matrix-max7219';
const NANO: OnBoard = { def: ID, to: { DOUT: '', VCC: '5V', GND: 'GND', DIN: 'D11', CS: 'D10', CLK: 'D13' } };
const PICO: OnBoard = { def: ID, to: { DOUT: '', VCC: 'VBUS', GND: 'GND', DIN: 'GP19', CS: 'GP17', CLK: 'GP18' } };
const matrix = (rig: Rig, id = ID): Max7219 => rig.module<Max7219>(id);
/** What it shows, a row a line. */
const picture = (m: Max7219): string[] =>
  [...m.rows].map((row) => row.toString(2).padStart(8, '0').replace(/0/g, '.').replace(/1/g, '#'));
const said = (rig: Rig): string[] => rig.now.problems.map((p) => p.message);

const SMILE = ['..####..', '.#....#.', '#.#..#.#', '#......#', '#.#..#.#', '#..##..#', '.#....#.', '..####..'];

/** Sends words to one by its pins, and takes them with CS; what came out of DOUT, a word for each. */
function send(m: Max7219, ...words: number[]): number[] {
  const out: number[] = [];
  m.pins(0, 0, 0);
  for (const word of words) {
    let seen = 0;
    for (let i = 15; i >= 0; i--) {
      seen = (seen << 1) | m.out;
      m.pins((word >> i) & 1, 0, 1);
      m.pins((word >> i) & 1, 0, 0);
    }
    out.push(seen);
  }
  m.pins(0, 1, 0);
  return out;
}

describe('a MAX7219', () => {
  it('starts shut down with one row to show, and takes a word as CS goes high', () => {
    const m = new Max7219();
    send(m, 0x01ff);
    send(m, 0x0281);
    expect([...m.rows]).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    expect(m.says()).toMatch(/^Shut down/);
    send(m, 0x0c01);
    expect([...m.rows]).toEqual([255, 0, 0, 0, 0, 0, 0, 0]);
    send(m, 0x0b07);
    expect([...m.rows]).toEqual([255, 0x81, 0, 0, 0, 0, 0, 0]);
    // Nothing's taken while CS is low, and only the last word sent before it goes high is.
    send(m, 0x03aa, 0x0455);
    expect([...m.rows]).toEqual([255, 0x81, 0, 0x55, 0, 0, 0, 0]);
  });

  it('gives what it was sent before out of DOUT, 16 ticks on', () => {
    const m = new Max7219();
    const [, second, third] = send(m, 0x0a05, 0x1234, 0xffff);
    expect(second).toBe(0x0a05);
    expect(third).toBe(0x1234);
  });

  it('gets brighter in 16 steps, and takes what 64 LEDs do', () => {
    const m = new Max7219();
    for (const word of [0x0c01, 0x0b07]) send(m, word);
    for (let row = 1; row <= 8; row++) send(m, (row << 8) | 0xff);
    let was = 0;
    for (let i = 0; i < 16; i++) {
      send(m, 0x0a00 | i);
      expect(m.level).toBeGreaterThan(was);
      was = m.level;
    }
    // The datasheet has 0.33 A at most, all of them on.
    expect(m.amps).toBeGreaterThan(0.28);
    expect(m.amps).toBeLessThan(0.33);
    send(m, 0x0c00);
    expect(m.amps).toBeLessThan(0.001);
  });

  it('decodes figures where it’s asked to, and its test shows over everything', () => {
    const m = new Max7219();
    for (const word of [0x0c01, 0x0b07, 0x0901, 0x0182, 0x0202]) send(m, word);
    expect([...m.rows.slice(0, 2)]).toEqual([0x80 | 0x6d, 2]);
    send(m, 0x0f01);
    expect([...m.rows]).toEqual(Array(8).fill(255));
    send(m, 0x0f00);
    expect([...m.rows.slice(0, 2)]).toEqual([0x80 | 0x6d, 2]);
  });
});

describe('on a Nano', () => {
  it('shows what LedControl sends, on its own and through another', async () => {
    const rig = await onNano(
      `#include <LedControl.h>
LedControl lc = LedControl(7, 6, 5, 2);
void setup() {
  for (int i = 0; i < lc.getDeviceCount(); i++) { lc.shutdown(i, false); lc.setIntensity(i, 4 + i); }
  lc.setRow(0, 0, B11010000);
  lc.setLed(0, 3, 7, true);
  lc.setColumn(1, 1, B10000001);
  lc.setDigit(1, 4, 5, true);
}
void loop() {}`,
      [
        { def: ID, to: { DOUT: 'f60', VCC: '5V', GND: 'GND', DIN: 'D7', CS: 'D5', CLK: 'D6' } },
        { def: ID, id: 'two', to: { DOUT: '', VCC: '5V', GND: 'GND', DIN: 'g60', CS: 'D5', CLK: 'D6' } },
      ],
    );
    rig.run(0.1);
    const none = '........';
    expect(picture(matrix(rig))).toEqual(['##.#....', none, none, '.......#', none, none, none, none]);
    expect(picture(matrix(rig, 'two'))).toEqual(['.#......', none, none, none, '##.##.##', none, none, '.#......']);
    expect(matrix(rig).says()).toBe('Brightness 4 of 15');
    expect(matrix(rig, 'two').says()).toBe('Brightness 5 of 15');
    expect(said(rig)).toEqual([]);
  }, 60_000);

  /** Two in a row, the second to the left of the first. */
  const TWO: OnBoard[] = [
    { def: ID, to: { DOUT: 'f60', VCC: '5V', GND: 'GND', DIN: 'D11', CS: 'D10', CLK: 'D13' } },
    { def: ID, id: 'two', to: { DOUT: '', VCC: '5V', GND: 'GND', DIN: 'g60', CS: 'D10', CLK: 'D13' } },
  ];
  /** What two of them show side by side. */
  const wide = (rig: Rig): string[] => {
    const right = picture(matrix(rig));
    return picture(matrix(rig, 'two')).map((row, i) => row + right[i]);
  };

  it('shows letters and points sent through MD_MAX72XX, and turned if it’s told of another kind of board', async () => {
    const sketch = (kind: string): string => `#include <MD_MAX72xx.h>
MD_MAX72XX mx(MD_MAX72XX::${kind}, 10, 2);
void setup() {
  mx.begin();
  mx.setChar(15, 'F');
  mx.setPoint(7, 0, true);
  mx.setRow(0, 0, 0x81);
  Serial.begin(115200);
  Serial.print(mx.getColumnCount()); Serial.print(mx.getPoint(7, 0)); Serial.print(mx.getColumn(15), HEX);
}
void loop() {}`;
    const rig = (await onNano(sketch('FC16_HW'), TWO)).run(0.05);
    expect(rig.serial).toBe('1617F');
    expect(wide(rig)).toEqual([
      '#####...#......#',
      '#...............',
      '#...............',
      '####............',
      '#...............',
      '#...............',
      '#...............',
      '...............#',
    ]);
    const turned = (await onNano(sketch('PAROLA_HW'), TWO)).run(0.05);
    expect(picture(matrix(turned, 'two'))[0]).toBe('...#####');
    const onSide = (await onNano(sketch('GENERIC_HW'), TWO)).run(0.05);
    expect(picture(matrix(onSide, 'two'))[0]).toBe('.#######');
  }, 60_000);

  it('moves, turns and flips a picture with MD_MAX72XX', async () => {
    const rig = await onNano(
      `#include <MD_MAX72xx.h>
MD_MAX72XX mx(MD_MAX72XX::FC16_HW, 11, 13, 10, 1);
void print(MD_MAX72XX::transformType_t type) {
  mx.transform(type);
  for (int r = 0; r < 8; r++) { Serial.print(mx.getRow(0, r), HEX); Serial.print(' '); }
  Serial.println();
}
void setup() {
  Serial.begin(115200);
  mx.begin(); mx.control(MD_MAX72XX::INTENSITY, 3);
  mx.setRow(0, 0, 0xC0); mx.setRow(0, 1, 0x80);
  print(MD_MAX72XX::TSR); print(MD_MAX72XX::TSL); print(MD_MAX72XX::TSD); print(MD_MAX72XX::TSU);
  print(MD_MAX72XX::TFLR); print(MD_MAX72XX::TFUD); print(MD_MAX72XX::TFUD); print(MD_MAX72XX::TFLR);
  print(MD_MAX72XX::TRC); print(MD_MAX72XX::TINV);
}
void loop() {}`,
      [NANO],
    );
    rig.run(0.1);
    expect(rig.serial.trim().split(/ \r?\n/)).toEqual([
      '60 40 0 0 0 0 0 0',
      'C0 80 0 0 0 0 0 0',
      '0 C0 80 0 0 0 0 0',
      'C0 80 0 0 0 0 0 0',
      '3 1 0 0 0 0 0 0',
      '0 0 0 0 0 0 1 3',
      '3 1 0 0 0 0 0 0',
      'C0 80 0 0 0 0 0 0',
      '3 1 0 0 0 0 0 0',
      'FC FE FF FF FF FF FF FF',
    ]);
    expect(matrix(rig).says()).toBe('Brightness 3 of 15');
  }, 60_000);

  it('scrolls text with MD_Parola, in and out, and comes to rest where it’s told', async () => {
    const example = readFileSync('src/code/arduino/sketches/LED matrix text.ino', 'utf8');
    const rig = await onNano(example.replace('HOW_MANY = 1', 'HOW_MANY = 2'), TWO);
    // Every column of the text goes by the same way: what the left one shows, the right one showed 8 steps before.
    const right: string[] = [];
    const left: string[] = [];
    for (let i = 0; i < 60; i++) {
      const row = wide(rig.run(0.09)).map((r) => [r.slice(0, 1), r.slice(8, 9)]);
      left.push(row.map((r) => r[0]).join(''));
      right.push(row.map((r) => r[1]).join(''));
    }
    const letters = (all: string[]): string => all.join(' ').replace(/^[. ]+|[. ]+$/g, '');
    expect(letters(right).slice(0, 300)).toBe(letters(left).slice(0, 300));
    // The H to begin with: a side, its bar, and the other side.
    expect(letters(right)).toMatch(/^#######\. \.\.\.#\.\.\.\. \.\.\.#\.\.\.\. \.\.\.#\.\.\.\. #######\./);
    const still = await onNano(
      `#include <MD_Parola.h>
MD_Parola p = MD_Parola(MD_MAX72XX::FC16_HW, 11, 13, 10, 2);
void setup() { Serial.begin(115200); p.begin(); p.displayText("Hi", PA_CENTER, 5, 200, PA_OPENING, PA_WIPE); }
void loop() { static bool said; if (p.displayAnimate() && !said) { said = true; Serial.print(millis()); p.setInvert(true); p.setTextAlignment(PA_RIGHT); p.print(7); } }`,
      TWO,
    );
    still.run(0.15);
    expect(wide(still)).toEqual([
      '...#...#..#.....',
      '...#...#........',
      '...#...#.##.....',
      '...#####..#.....',
      '...#...#..#.....',
      '...#...#..#.....',
      '...#...#.###....',
      '................',
    ]);
    still.run(0.4);
    // 8 steps in, 200 ms of rest and 16 steps out.
    expect(Math.abs(Number(still.serial) - 330)).toBeLessThan(40);
    expect(wide(still)[0]).toBe('###########.....');
    expect(wide(still)[7]).toBe('################');
    expect(said(still)).toEqual([]);
  }, 60_000);

  it('takes a column at a time from a sketch, as MD_MAX72XX’s own message example does', async () => {
    const rig = await onNano(
      `#include <MD_MAX72xx.h>
MD_MAX72XX mx(MD_MAX72XX::FC16_HW, 11, 13, 10, 1);
uint8_t next = 1, gone;
uint8_t in(uint8_t, MD_MAX72XX::transformType_t) { return next++; }
void out(uint8_t, MD_MAX72XX::transformType_t, uint8_t column) { gone = column; }
void setup() {
  Serial.begin(115200);
  mx.begin(); mx.setShiftDataInCallback(in); mx.setShiftDataOutCallback(out);
  for (int i = 0; i < 9; i++) mx.transform(MD_MAX72XX::TSL);
  Serial.print(mx.getColumn(0)); Serial.print(' '); Serial.print(mx.getColumn(7)); Serial.print(' '); Serial.println(gone);
  mx.clear(0); Serial.println(mx.getColumn(0));
}
void loop() {}`,
      [NANO],
    );
    rig.run(0.05);
    expect(rig.serial.trim().split(/\r?\n/)).toEqual(['9 2 1', '0']);
  }, 60_000);

  it('shows a letter of the sketch’s own through MD_Parola, by a list of texts', async () => {
    const rig = await onNano(
      `#include <MD_Parola.h>
MD_Parola p(MD_MAX72XX::FC16_HW, 11, 13, 10, 1);
const uint8_t box[] = {4, 0xFF, 0x81, 0x81, 0xFF};
const char *const texts[] = {"$"};
void setup() {
  p.begin(); p.addChar('$', box);
  for (uint8_t i = 0; i < ARRAY_SIZE(texts); i++) p.displayText(texts[i], PA_LEFT, 0, 0, PA_PRINT, PA_NO_EFFECT);
}
void loop() { p.displayAnimate(); }`,
      [NANO],
    );
    rig.run(0.05);
    const side = '#..#....';
    expect(picture(matrix(rig))).toEqual(['####....', side, side, side, side, side, side, '####....']);
  }, 60_000);

  it('hears the same from its SPI whether somebody’s watching the wire or not', async () => {
    const sketch = `#include <SPI.h>
void put(byte a, byte v) { digitalWrite(10, LOW); SPI.transfer(a); SPI.transfer(v); digitalWrite(10, HIGH); }
void setup() {
  pinMode(10, OUTPUT); digitalWrite(10, HIGH);
  SPI.begin();
  put(12, 1); put(11, 7); put(10, 3);
  for (byte i = 0; i < 8; i++) put(i + 1, 1 << i);
}
void loop() {}`;
    for (const watched of [false, true]) {
      const rig = await onNano(sketch, [NANO]);
      if (watched) rig.sim.lookAt([{ board: 'b1', hole: 'a16' }, ...rig.doc.parts[1].pins]);
      rig.run(0.02);
      expect([...matrix(rig).rows]).toEqual([1, 2, 4, 8, 16, 32, 64, 128]);
      expect(matrix(rig).says()).toBe('Brightness 3 of 15');
    }
  }, 60_000);

  it('smiles, by the example sketch', async () => {
    const rig = await onNano(readFileSync('src/code/arduino/sketches/LED matrix.ino', 'utf8'), [NANO]);
    rig.run(0.5);
    expect(picture(matrix(rig))).toEqual(SMILE);
    rig.run(0.8);
    expect(picture(matrix(rig))[2]).toBe('########');
    expect(said(rig)).toEqual([]);
  }, 60_000);
});

describe('on a Pico', () => {
  it('shows what the driver draws, over two of them', async () => {
    const rig = onPico(
      `from machine import Pin, SPI
import max7219
spi = SPI(0, baudrate=10_000_000, sck=Pin(18), mosi=Pin(19))
display = max7219.Matrix8x8(spi, Pin(17, Pin.OUT), 2)
display.brightness(5)
display.fill(0)
display.pixel(0, 0, 1)
display.hline(6, 3, 4, 1)
display.show()
print('sent')`,
      [
        { ...PICO, to: { ...PICO.to, DOUT: 'f60' } },
        { ...PICO, id: 'two', to: { ...PICO.to, DIN: 'g60' } },
      ],
    );
    await rig.until('sent', 5);
    const none = '........';
    const rows = (...lit: [number, string][]): string[] =>
      Array.from({ length: 8 }, (_, i) => lit.find(([row]) => row === i)?.[1] ?? none);
    // The left half is on the last one in the row.
    expect(picture(matrix(rig, 'two'))).toEqual(rows([0, '#.......'], [3, '......##']));
    expect(picture(matrix(rig))).toEqual(rows([3, '##......']));
    expect(matrix(rig).says()).toBe('Brightness 5 of 15');
  }, 60_000);

  it('shows it whichever way round the program has its SPI’s clock, if DIN is good till CLK goes up', async () => {
    // Most programs for it have the clock high between bytes, and DIN changing just as CLK goes up.
    const rig = onPico(
      `from machine import Pin, SPI
import max7219
spi = SPI(0, baudrate=10000000, sck=Pin(18), mosi=Pin(19))
display = max7219.Matrix8x8(spi, Pin(17, Pin.OUT), 1)
for polarity, phase, letter in ((0, 0, 'F'), (1, 0, 'L'), (1, 1, 'P')):
    spi.init(baudrate=10000000, polarity=polarity, phase=phase)
    display.fill(0)
    display.text(letter, 0, 0, 1)
    display.show()
    print('sent', letter)
    input()`,
      [PICO],
    );
    const pictures: string[] = [];
    for (const letter of 'FLP') {
      await rig.until(`sent ${letter}`, 5);
      pictures.push(picture(matrix(rig)).join('/'));
      rig.sim.type('mcu', '\r');
    }
    const [f, l, p] = pictures;
    expect(f).toMatch(/^\.######\./);
    expect(l).toMatch(/######/);
    expect(p).toMatch(/^\.#####\.\./);
    expect(new Set(pictures).size).toBe(3);
  }, 60_000);

  it('has text go past, by the example program', async () => {
    const rig = onPico(readFileSync('src/code/pico/programs/LED matrix.py', 'utf8'), [PICO]);
    await rig.until(() => matrix(rig)?.rows.some((row) => row > 0), 5);
    const seen = new Set<string>();
    for (let i = 0; i < 8; i++) {
      seen.add(picture(matrix(rig)).join());
      rig.run(0.07);
    }
    expect(seen.size).toBeGreaterThan(5);
    expect(said(rig)).toEqual([]);
  }, 60_000);
});
