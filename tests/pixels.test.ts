// WS2812 LEDs sent colours by what people write for them: sketches with the libraries Bredbord has, raw port code, and
// MicroPython's own neopixel.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Pixels } from '../src/engine/sim/modules/pixels';
import { h } from './helpers/bench';
import { onNano, onPico, type OnBoard, type Rig } from './helpers/rig';

const STICK: OnBoard = { def: 'pixels-ws2812-8', to: { GND: 'GND', DIN: 'D6', VCC: '5V', DOUT: '' } };
const stick = (rig: Rig, id = 'pixels-ws2812-8'): Pixels => rig.module<Pixels>(id);
/** What each LED shows, as RRGGBB. */
const shown = (p: Pixels): string[] =>
  Array.from({ length: p.count }, (_, i) => Buffer.from(p.colors.slice(i * 3, i * 3 + 3)).toString('hex'));
const DARK = '000000';
const said = (rig: Rig): string[] => rig.now.problems.map((p) => p.message);

/** Sends pulses to an LED or two by themselves: [high, low] in microseconds. */
function sent(count: number, ...pulses: [number, number][]): Pixels {
  const p = new Pixels(count);
  let t = 1;
  for (const [high, low] of pulses) {
    p.edge(1, t);
    t += high * 1e-6;
    p.edge(0, t);
    t += low * 1e-6;
    p.run(t);
  }
  return p;
}
const bits = (hex: string, zero = 0.4, one = 0.8, gap = 0.45): [number, number][] =>
  [...parseInt(hex, 16).toString(2).padStart(24, '0')].map((b) => [b === '1' ? one : zero, gap]);

describe('a WS2812', () => {
  it('takes green first, and shows it only once the line has been low for 50 µs', () => {
    const p = sent(1, ...bits('10ff80'));
    expect(shown(p)).toEqual([DARK]);
    const { due } = p;
    p.run(due - 1e-6);
    expect(shown(p)).toEqual([DARK]);
    p.run(due);
    expect(shown(p)).toEqual(['ff1080']);
    expect(p.due).toBe(Infinity);
  });

  it('tells a 0 from a 1 as far off as its datasheet lets them be', () => {
    for (const [zero, one] of [
      [0.22, 0.58],
      [0.5, 0.65],
      [0.35, 0.95],
    ]) {
      const p = sent(1, ...bits('a55a0f', zero, one));
      p.run(p.due);
      expect(shown(p)).toEqual(['5aa50f']);
    }
  });

  it('waits out a pause that’s too short, and keeps its colour if it doesn’t get all 24 bits', () => {
    const pause: [number, number][] = bits('00ff00').map(([a, b], i) => [a, i === 11 ? 30 : b]);
    const p = sent(2, ...pause, ...bits('0000ff'));
    p.run(p.due);
    expect(shown(p)).toEqual(['ff0000', '0000ff']);
    const next = sent(2, ...bits('00ff00'), ...bits('0000ff').slice(0, 20));
    next.run(next.due);
    expect(shown(next)).toEqual(['ff0000', DARK]);
  });

  it('sends on what isn’t its own, as pulses the next one can read', () => {
    const [a, b] = [new Pixels(8), new Pixels(1)];
    a.heard = true;
    a.next = (level, at) => b.edge(level, at);
    let t = 1;
    for (const [high, low] of [...Array(8).fill(bits('000000')), bits('c0ffee')].flat() as [number, number][]) {
      a.edge(1, t);
      a.edge(0, t + high * 1e-6);
      t += (high + low) * 1e-6;
    }
    b.run(b.due);
    expect(shown(b)).toEqual(['ffc0ee']);
  });
});

describe('a stick of 8 LEDs on a Nano', () => {
  it('shows what Adafruit_NeoPixel sends, dimmed as it’s told, and draws for it', async () => {
    const rig = await onNano(
      `#include <Adafruit_NeoPixel.h>
      Adafruit_NeoPixel strip(8, 6, NEO_GRB + NEO_KHZ800);
      void setup() {
        Serial.begin(115200);
        strip.begin(); strip.show(); Serial.println("a"); delay(5);
        strip.setPixelColor(0, strip.Color(255, 0, 0)); strip.setPixelColor(1, 1, 2, 3);
        strip.setPixelColor(7, 0xFFFFFF); strip.show(); Serial.println("b"); delay(5);
        strip.setBrightness(128); strip.fill(strip.ColorHSV(21845), 2, 3); strip.show(); Serial.println("c"); delay(5);
        Serial.println(strip.getPixelColor(3), HEX); Serial.println(strip.numPixels());
        strip.rainbow(0); strip.show(); Serial.println("d"); delay(5);
        strip.clear(); strip.show(); Serial.println("e");
      }
      void loop() {}`,
      [STICK],
    );
    await rig.until('a\r\n');
    rig.run(0.002);
    expect(shown(stick(rig))).toEqual(Array(8).fill(DARK));
    expect(stick(rig).says()).toBe('All dark');
    await rig.until('b\r\n');
    rig.run(0.002);
    expect(shown(stick(rig))).toEqual(['ff0000', '010203', DARK, DARK, DARK, DARK, DARK, 'ffffff']);
    // Four colours full on at 17 mA, and a little for the chips.
    expect(stick(rig).amps).toBeCloseTo(4 * 0.017 + 8 * 0.0007, 3);
    expect(stick(rig).says()).toBe('3 of 8 lit, taking 74 mA');
    await rig.until('c\r\n');
    rig.run(0.002);
    expect(shown(stick(rig)).slice(0, 5)).toEqual(['800000', '000101', '008000', '008000', '008000']);
    await rig.until('8\r\n');
    // It's kept dimmed, so what comes back isn't quite what went in.
    expect(rig.serial).toMatch(/FE00\r\n8\r\n/);
    await rig.until('d\r\n');
    rig.run(0.002);
    expect(new Set(shown(stick(rig))).size).toBe(8);
    await rig.until('e\r\n');
    rig.run(0.002);
    expect(shown(stick(rig))).toEqual(Array(8).fill(DARK));
    expect(said(rig)).toEqual([]);
  }, 60_000);

  it('shows what FastLED sends, in the order of colours it’s given', async () => {
    const rig = await onNano(
      `#include <FastLED.h>
      CRGB leds[8];
      void setup() {
        Serial.begin(115200);
        FastLED.addLeds<WS2812B, 6, GRB>(leds, 8);
        leds[0] = CRGB::Red; leds[1] = CRGB(1, 2, 3); leds[2] = CHSV(96, 255, 255); leds[3] = 0x0000FF;
        FastLED.show(); Serial.println("a"); FastLED.delay(5);
        fill_solid(leds, 8, CRGB::White); FastLED.setBrightness(64); FastLED.show(); Serial.println("b"); delay(5);
        fadeToBlackBy(leds, 8, 128); FastLED.setBrightness(255); FastLED.show(); Serial.println("c"); delay(5);
        fill_rainbow(leds, 8, 0, 32); FastLED.show(); Serial.println("d"); delay(5);
        leds[0] += CRGB(0, 10, 0); leds[1] = blend(CRGB::Black, CRGB::White, 128); leds[2] = HeatColor(255);
        leds[3] = ColorFromPalette(RainbowColors_p, 0); leds[4].setHSV(0, 0, 255); EVERY_N_MILLISECONDS(1) FastLED.show();
        Serial.println("e"); FastLED.clear(true);
      }
      void loop() {}`,
      [STICK],
    );
    await rig.until('a\r\n');
    rig.run(0.002);
    expect(shown(stick(rig))).toEqual(['ff0000', '010203', '00ff00', '0000ff', DARK, DARK, DARK, DARK]);
    await rig.until('b\r\n');
    rig.run(0.002);
    expect(shown(stick(rig))).toEqual(Array(8).fill('404040'));
    await rig.until('c\r\n');
    rig.run(0.002);
    expect(shown(stick(rig))).toEqual(Array(8).fill('7f7f7f'));
    await rig.until('d\r\n');
    rig.run(0.002);
    // Red, orange, yellow, green, aqua, blue, purple and pink, a little washed out.
    const hues = ['ff0101', 'ab5501', 'abaa01', '01ff01', '01ab55', '0101ff', '5501ab', 'aa0155'];
    expect(shown(stick(rig))).toEqual(hues);
    await rig.until('e\r\n');
    rig.run(0.003);
    expect(shown(stick(rig))).toEqual(Array(8).fill(DARK));
    expect(said(rig)).toEqual([]);
  }, 60_000);

  it('runs what else FastLED’s sketches are made of: palettes, beats and things every so often', async () => {
    const rig = await onNano(
      `#include <FastLED.h>
      #define LED_PIN 6
      #define NUM_LEDS 8
      #define LED_TYPE WS2812B
      #define COLOR_ORDER GRB
      CRGB leds[NUM_LEDS];
      byte heat[NUM_LEDS];
      uint8_t hue = 0, pattern = 0;
      CRGBPalette16 now, goal = PartyColors_p;
      TBlendType blending = LINEARBLEND;
      extern const TProgmemPalette16 flag_p PROGMEM;
      const TProgmemPalette16 flag_p PROGMEM = {CRGB::Red, CRGB::Gray, CRGB::Blue, CRGB::Black};
      DEFINE_GRADIENT_PALETTE(sunset_gp) {0, 120, 0, 0, 128, 255, 104, 0, 255, 0, 0, 160};
      void juggle() {
        fadeToBlackBy(leds, NUM_LEDS, 20);
        for (int i = 0; i < 8; i++) leds[beatsin16(i + 7, 0, NUM_LEDS - 1)] |= CHSV(i * 32, 200, 255);
      }
      void bpm() {
        uint8_t beat = beatsin8(62, 64, 255);
        for (int i = 0; i < NUM_LEDS; i++) leds[i] = ColorFromPalette(now, hue + i * 2, beat - hue + i * 10);
      }
      void fire() {
        for (int i = 0; i < NUM_LEDS; i++) heat[i] = qsub8(heat[i], random8(0, 55 * 10 / NUM_LEDS + 2));
        for (int k = NUM_LEDS - 1; k >= 2; k--) heat[k] = (heat[k - 1] + heat[k - 2] + heat[k - 2]) / 3;
        if (random8() < 120) { int y = random8(7); heat[y] = qadd8(heat[y], random8(160, 255)); }
        for (int j = 0; j < NUM_LEDS; j++) leds[j] = HeatColor(heat[j]);
      }
      typedef void (*SimplePatternList[])();
      SimplePatternList patterns = {juggle, bpm, fire};
      void setup() {
        Serial.begin(115200);
        FastLED.addLeds<LED_TYPE, LED_PIN, COLOR_ORDER>(leds, NUM_LEDS).setCorrection(TypicalLEDStrip);
        FastLED.setMaxPowerInVoltsAndMilliamps(5, 500);
        now = CRGBPalette16(CRGB::Black, CRGB::Red, CRGB::Yellow, CRGB::White);
        fill_solid(now, 16, CRGB::Black); now[0] = CHSV(HUE_PURPLE, 255, 255);
      }
      void loop() {
        patterns[pattern]();
        FastLED.show();
        FastLED.delay(1000 / 120);
        EVERY_N_MILLISECONDS(20) { hue++; nblendPaletteTowardPalette(now, goal, 48); }
        EVERY_N_MILLISECONDS(40) { pattern = (pattern + 1) % 3; if (!pattern) Serial.println("round"); }
        if (random8() < 80) leds[random16(NUM_LEDS)] += CRGB::White;
        static bool once = false;
        if (!once && millis() > 200) {
          once = true;
          fill_gradient(leds, NUM_LEDS, CHSV(250, 255, 255), CHSV(10, 255, 255));
          FastLED.setCorrection(UncorrectedColor); FastLED.show(); delay(5); Serial.println("gradient"); delay(5);
          now = sunset_gp;
          for (int i = 0; i < NUM_LEDS; i++) leds[i] = ColorFromPalette(now, i * 32, 255, NOBLEND);
          leds[7] = ColorFromPalette(flag_p, 16);
          FastLED.show(); Serial.println("palette"); while (1) {}
        }
      }`,
      [STICK],
    );
    await rig.until('round');
    await rig.until('gradient');
    // By way of red, and not the long way round.
    expect(stick(rig).colors.filter((v, i) => i % 3 === 0 && v < 200)).toHaveLength(0);
    await rig.until('palette\r\n');
    rig.run(0.002);
    const sunset = ['780000', '9b1b00', 'bf3700', 'e35200', 'ef620a', 'ab4635', '672a5f'];
    expect(shown(stick(rig))).toEqual([...sunset, '808080']);
    expect(said(rig)).toEqual([]);
  }, 60_000);
});

describe('FastLED’s own examples', () => {
  const RING: OnBoard = { def: 'pixels-ws2812-16', to: { GND: 'GND', DIN: 'D6', VCC: '5V', DOUT: '' } };
  const ring = (rig: Rig): Pixels => stick(rig, 'pixels-ws2812-16');

  it('go through their patterns, one after another', async () => {
    const rig = await onNano(
      `#include <FastLED.h>
      FASTLED_USING_NAMESPACE
      #define NUM_LEDS 16
      CRGB leds[NUM_LEDS];
      void setup() {
        Serial.begin(115200);
        LEDS.addLeds<WS2811, 6, GRB>(leds, NUM_LEDS).setCorrection(TypicalLEDStrip).setDither(DISABLE_DITHER);
        LEDS.setBrightness(96);
      }
      typedef void (*SimplePatternList[])();
      SimplePatternList gPatterns = { rainbow, rainbowWithGlitter, confetti, sinelon, juggle, bpm };
      uint8_t gCurrentPatternNumber = 0;
      uint8_t gHue = 0;
      void loop() {
        gPatterns[gCurrentPatternNumber]();
        FastLED.show();
        FastLED.delay(1000 / 120);
        EVERY_N_MILLISECONDS( 20 ) { gHue++; }
        EVERY_N_MILLISECONDS( 60 ) { nextPattern(); }
      }
      #define ARRAY_SIZE(A) (sizeof(A) / sizeof((A)[0]))
      void nextPattern() {
        gCurrentPatternNumber = (gCurrentPatternNumber + 1) % ARRAY_SIZE(gPatterns);
        Serial.println(gCurrentPatternNumber);
      }
      void rainbow() { fill_rainbow(leds, NUM_LEDS, gHue, 7); }
      void rainbowWithGlitter() { rainbow(); addGlitter(80); }
      void addGlitter(fract8 chanceOfGlitter) { if (random8() < chanceOfGlitter) leds[random16(NUM_LEDS)] += CRGB::White; }
      void confetti() { fadeToBlackBy(leds, NUM_LEDS, 10); int pos = random16(NUM_LEDS); leds[pos] += CHSV(gHue + random8(64), 200, 255); }
      void sinelon() { fadeToBlackBy(leds, NUM_LEDS, 20); int pos = beatsin16(13, 0, NUM_LEDS - 1); leds[pos] += CHSV(gHue, 255, 192); }
      void bpm() {
        CRGBPalette16 palette = PartyColors_p;
        uint8_t beat = beatsin8(62, 64, 255);
        for (int i = 0; i < NUM_LEDS; i++) leds[i] = ColorFromPalette(palette, gHue + (i * 2), beat - gHue + (i * 10));
      }
      void juggle() {
        fadeToBlackBy(leds, NUM_LEDS, 20);
        uint8_t dothue = 0;
        for (int i = 0; i < 8; i++) { leds[beatsin16(i + 7, 0, NUM_LEDS - 1)] |= CHSV(dothue, 200, 255); dothue += 32; }
      }`,
      [RING],
    );
    rig.run(0.03);
    expect(new Set(shown(ring(rig))).size).toBe(16);
    await rig.until('0\r\n', 1);
    expect(rig.serial.replace(/\s+/g, '')).toBe('123450');
    expect(said(rig)).toEqual([]);
  }, 60_000);

  it('have palettes, gradients, sets of LEDs, a matrix and noise', async () => {
    const rig = await onNano(
      `#include <FastLED.h>
      CRGBArray<16> leds;
      uint16_t XY(uint8_t x, uint8_t y) { return y & 1 ? y * 4 + 3 - x : y * 4 + x; }
      CRGBPalette16 currentPalette; TBlendType currentBlending = NOBLEND;
      const TProgmemRGBPalette16 Snow_p FL_PROGMEM = {0x304048, 0x304048, 0x304048, 0x304048, 0x304048, 0x304048, 0x304048,
        0x304048, 0x304048, 0x304048, 0x304048, 0x304048, 0x304048, 0x304048, 0x304048, 0xE0F0FF};
      const TProgmemRGBPalette16 *ActivePaletteList[] = {&RainbowStripeColors_p, &CloudColors_p, &Snow_p};
      void next(const char *name) { FastLED.show(); Serial.println(name); delay(3); }
      void half(CRGBSet &some) { for (CRGB &pixel : some) pixel.nscale8(127); }
      void setup() {
        Serial.begin(115200);
        FastLED.addLeds<NEOPIXEL, 6>(leds, 16);
        for (auto p : ActivePaletteList) {
          currentPalette = *p;
          for (int i = 0; i < 16; i++) leds[i] = ColorFromPalette(currentPalette, i * 16, 255, currentBlending);
          next("palette");
        }
        fill_gradient(leds, 0, CHSV(0, 255, 255), 15, CHSV(160, 255, 255), FORWARD_HUES); next("forward");
        fill_gradient(leds, 16, CHSV(0, 255, 255), CHSV(160, 255, 255)); next("shortest");
        leds = CRGB::Red; leds(8, 15) = CRGB::Blue; leds(3, 0).fill_rainbow(0, 96); leds(4, 5).fadeToBlackBy(128); half(leds); next("sets");
        fill_solid(leds, 16, CRGB::Black); leds[XY(1, 1)] = CRGB::White; blur2d(leds, 4, 4, 128); next("matrix");
        uint8_t least = 255, most = 0, step = 0, was = inoise8(0, 0, 0);
        for (int i = 0; i < 600; i++) {
          uint8_t n = inoise8(i * 16, i * 9, i * 5);
          step = max(step, (uint8_t)abs(n - was)); least = min(least, n); most = max(most, n); was = n;
        }
        Serial.print(least); Serial.print(' '); Serial.print(most); Serial.print(' '); Serial.println(step);
        Serial.println(inoise16(70000UL, 30000UL, 90000UL) == inoise16(70000UL, 30000UL, 90000UL) ? "same" : "not");
      }
      void loop() {}`,
      [RING],
    );
    const after = async (text: string, times = 1): Promise<string[]> => {
      await rig.until(() => rig.serial.split(`${text}\r\n`).length > times, 3);
      rig.run(0.0025);
      return shown(ring(rig));
    };
    const stripes = await after('palette');
    expect(stripes.filter((_, i) => i % 2)).toEqual(Array(8).fill(DARK));
    expect(stripes.filter((_, i) => !(i % 2))).toEqual([
      'ff0000',
      'ab5500',
      'abab00',
      '00ff00',
      '00ab55',
      '0000ff',
      '5500ab',
      'ab0055',
    ]);
    expect((await after('palette', 2)).slice(12)).toEqual(['add8e6', 'ffffff', 'add8e6', '87ceeb']);
    expect((await after('palette', 3))[15]).toBe('e0f0ff');
    // By way of green, and the other way round the hues.
    const greens = (all: string[]): number => all.filter((c) => c.startsWith('00') && c.slice(2, 4) > '80').length;
    const forward = await after('forward');
    expect(greens(forward)).toBeGreaterThan(3);
    const shortest = await after('shortest');
    expect(greens(shortest)).toBe(0);
    for (const all of [forward, shortest]) expect([all[0], all[15]]).toEqual(['ff0000', '0000ff']);
    const half = await after('sets');
    // From 3 down to 0: red, green, blue and red again.
    expect(half[3]).toBe('7f0000');
    expect(half[2].slice(2, 4)).toBe('7f');
    expect(half.slice(4)).toEqual([...Array(2).fill('3f0000'), ...Array(2).fill('7f0000'), ...Array(8).fill('00007f')]);
    // Row 1 runs the other way. The light has gone to its neighbours, less to the corners.
    const [y0, y1] = [(await after('matrix')).slice(0, 4), shown(ring(rig)).slice(4, 8).reverse()];
    expect([y0[0], y0[1], y0[2], y0[3]]).toEqual(['101010', '202020', '101010', DARK]);
    expect([y1[0], y1[1], y1[2], y1[3]]).toEqual(['202020', '3f3f3f', '202020', DARK]);
    await rig.until('same', 3);
    const [least, most, step] = /(\d+) (\d+) (\d+)\r\nsame/.exec(rig.serial)!.slice(1).map(Number);
    expect(least).toBeLessThan(70);
    expect(most).toBeGreaterThan(185);
    expect(step).toBeLessThan(30);
  }, 60_000);
});

/** A sketch with no library: each bit a pin set, a wait counted in instructions, and the pin cleared. */
const RAW = `
  void sendBit(bool one) {
    if (one) asm volatile("sbi %0, 6 \\n .rept 11 \\n nop \\n .endr \\n cbi %0, 6 \\n" :: "I"(_SFR_IO_ADDR(PORTD)));
    else asm volatile("sbi %0, 6 \\n .rept 3 \\n nop \\n .endr \\n cbi %0, 6 \\n .rept 6 \\n nop \\n .endr \\n" :: "I"(_SFR_IO_ADDR(PORTD)));
  }
  void send(byte v) { for (byte i = 0; i < 8; i++, v <<= 1) sendBit(v & 0x80); }
  void setup() {
    Serial.begin(115200);
    DDRD |= 1 << 6;
    for (byte turn = 0; turn < 3; turn++) {
      cli();
      for (byte n = 0; n < 10; n++) { send(n + turn); send(0x80 >> turn); send(0x55); }
      sei();
      delay(2);
    }
    Serial.println("sent");
  }
  void loop() {}`;
const RAW_SHOWN = Array.from({ length: 10 }, (_, n) => `20${(n + 2).toString(16).padStart(2, '0')}55`);

describe('two sticks, one on the other’s DOUT', () => {
  const chained: OnBoard[] = [
    { ...STICK, id: 'one', to: { ...STICK.to, DOUT: 'c43' } },
    { ...STICK, id: 'two', holes: ['a42', 'a43', 'a44', 'a45'] },
  ];
  chained[1].to = { ...STICK.to, DIN: '' };

  it('show raw code’s colours the same however their wires are followed, and far quicker by themselves', async () => {
    const events: number[] = [];
    for (const at of [[], ['c43'], ['b35'], ['b35', 'c43']]) {
      const rig = await onNano(RAW, chained);
      rig.sim.lookAt(at.map(h));
      let n = 0;
      rig.sim.watcher = () => void n++;
      await rig.until('sent');
      expect(shown(stick(rig, 'one'))).toEqual(RAW_SHOWN.slice(0, 8));
      expect(shown(stick(rig, 'two'))).toEqual([...RAW_SHOWN.slice(8), ...Array(6).fill(DARK)]);
      expect(said(rig)).toEqual([]);
      events.push(n);
    }
    // Three times 10 colours of 24 bits, up and down, on one wire; and two of those on the other.
    expect(events[0]).toBeLessThan(100);
    expect(events[1]).toBeGreaterThan(3 * 2 * 48);
    expect(events[2]).toBeGreaterThan(3 * 10 * 48);
  }, 60_000);

  it('take them just as quickly through a resistor', async () => {
    const through = await onNano(RAW, [
      { ...STICK, to: { ...STICK.to, DIN: 'c50' } },
      { def: 'resistor', holes: ['b50', 'b55'], value: 330, to: { a: '', b: 'D6' } },
    ]);
    let n = 0;
    through.sim.watcher = () => void n++;
    await through.until('sent');
    expect(shown(stick(through))).toEqual(RAW_SHOWN.slice(0, 8));
    expect(n).toBeLessThan(100);
  }, 60_000);
});

describe('a ring', () => {
  it('lights all 16, and carries on from the DOUT of a stick', async () => {
    const rig = await onNano(
      `#include <Adafruit_NeoPixel.h>
Adafruit_NeoPixel strip(24, 6, NEO_GRB + NEO_KHZ800);
void setup() {
  strip.begin();
  for (int i = 0; i < 24; i++) strip.setPixelColor(i, i + 1, 0, 100);
  strip.show();
}
void loop() {}`,
      [
        { ...STICK, to: { ...STICK.to, DOUT: 'f60' } },
        { def: 'pixels-ws2812-16', to: { GND: 'GND', DIN: 'g60', VCC: '5V', DOUT: '' } },
      ],
    );
    rig.run(0.01);
    const hex = (n: number): string => `${(n + 1).toString(16).padStart(2, '0')}0064`;
    expect(shown(stick(rig))).toEqual(Array.from({ length: 8 }, (_, i) => hex(i)));
    expect(shown(stick(rig, 'pixels-ws2812-16'))).toEqual(Array.from({ length: 16 }, (_, i) => hex(i + 8)));
    expect(said(rig)).toEqual([]);
  }, 60_000);
});

describe('a stick on a Pico', () => {
  it('shows what MicroPython’s neopixel sends', async () => {
    const rig = onPico(
      `import machine, neopixel, time
np = neopixel.NeoPixel(machine.Pin(5), 8)
np.fill((0, 0, 0)); np.write()
for i in range(8): np[i] = (i * 30, 255 - i, 3)
np.write()
time.sleep_ms(2)
print('sent')
`,
      [{ ...STICK, to: { GND: 'GND', DIN: 'GP5', VCC: 'VBUS', DOUT: '' } }],
    );
    await rig.until('sent', 5);
    expect(stick(rig).colors.slice(0, 6)).toEqual(Uint8Array.of(0, 255, 3, 30, 254, 3));
    expect(stick(rig).colors.slice(21)).toEqual(Uint8Array.of(210, 248, 3));
    expect(said(rig)).toEqual([]);
  }, 60_000);

  it('is dimmer on 3.3 V, and says why', async () => {
    const rig = onPico('', [{ ...STICK, to: { GND: 'GND', DIN: 'GP5', VCC: '3V3', DOUT: '' } }]);
    expect(said(rig)).toEqual(['Supply low: 3.3 V, made for 5 V. Under 3.5 V its greens and blues are dim.']);
    const [red, others] = stick(rig).dim;
    expect(red).toBe(1);
    expect(others).toBeCloseTo(0.78, 2);
  });
});

describe('the examples', () => {
  const lit = (p: Pixels): number => shown(p).filter((c) => c !== DARK).length;

  it('go round the rainbow, by a sketch', async () => {
    const rig = await onNano(readFileSync('src/code/arduino/sketches/LED stick.ino', 'utf8'), [STICK]);
    rig.run(0.2);
    expect(lit(stick(rig))).toBeGreaterThan(1);
    expect(lit(stick(rig))).toBeLessThan(6);
    rig.run(0.5);
    expect(new Set(shown(stick(rig))).size).toBe(8);
    expect(lit(stick(rig))).toBe(8);
    // Bright enough to see, and nothing like the 0.4 A of full white.
    expect(stick(rig).amps).toBeLessThan(0.1);
    expect(said(rig)).toEqual([]);
  }, 60_000);

  it('chase round a ring, by a sketch and a program', async () => {
    const ring = { def: 'pixels-ws2812-16' };
    const [sketch, program] = ['arduino/sketches/LED ring.ino', 'pico/programs/LED ring.py'].map((f) =>
      readFileSync(`src/code/${f}`, 'utf8'),
    );
    for (const rig of [
      await onNano(sketch, [{ ...ring, to: { GND: 'GND', DIN: 'D6', VCC: '5V', DOUT: '' } }]),
      onPico(program, [{ ...ring, to: { GND: 'GND', DIN: 'GP15', VCC: 'VBUS', DOUT: '' } }]),
    ]) {
      const p = stick(rig, 'pixels-ws2812-16');
      await rig.until(() => lit(p) > 5, 5);
      // The brightest is the one it's at, and it moves on.
      const at = (): number => {
        const sums = Array.from({ length: 16 }, (_, i) => p.colors[i * 3] + p.colors[i * 3 + 1] + p.colors[i * 3 + 2]);
        return sums.indexOf(Math.max(...sums));
      };
      const before = at();
      rig.run(0.0925);
      expect([1, 2, 3]).toContain((at() - before + 16) % 16);
      expect(said(rig)).toEqual([]);
    }
  }, 60_000);

  it('go round the rainbow, by a program', async () => {
    const rig = onPico(readFileSync('src/code/pico/programs/LED stick.py', 'utf8'), [
      { ...STICK, to: { GND: 'GND', DIN: 'GP15', VCC: 'VBUS', DOUT: '' } },
    ]);
    await rig.until(() => lit(stick(rig)) === 8, 5);
    expect(new Set(shown(stick(rig))).size).toBe(8);
    const before = shown(stick(rig));
    rig.run(0.05);
    expect(shown(stick(rig))).not.toEqual(before);
    expect(said(rig)).toEqual([]);
  }, 60_000);
});

describe('a panel and a strip', () => {
  const wired = (def: string, pin: string, vcc: string): OnBoard => ({
    def,
    to: { GND: 'GND', DIN: pin, VCC: vcc, DOUT: '' },
  });

  it('a panel shows the rings of its example, the same from every side', async () => {
    const rig = await onNano(readFileSync('src/code/arduino/sketches/LED panel.ino', 'utf8'), [
      wired('pixels-ws2812-64', 'D6', '5V'),
    ]);
    rig.run(0.2);
    const colors = shown(stick(rig, 'pixels-ws2812-64'));
    expect(colors).toHaveLength(64);
    const at = (x: number, y: number): string => colors[y * 8 + x];
    for (const [x, y] of [
      [0, 0],
      [1, 3],
      [2, 6],
    ]) {
      expect(at(x, y)).not.toBe(DARK);
      expect([at(7 - x, y), at(x, 7 - y), at(y, x)]).toEqual([at(x, y), at(x, y), at(x, y)]);
    }
    expect(at(0, 0)).not.toBe(at(3, 3));
    expect(said(rig)).toEqual([]);
  }, 60_000);

  it('a strip has a light run along it and back', async () => {
    const rig = await onNano(readFileSync('src/code/arduino/sketches/LED strip.ino', 'utf8'), [
      wired('pixels-ws2812-30', 'D6', '5V'),
    ]);
    const strip = (): string[] => shown(stick(rig, 'pixels-ws2812-30'));
    const lit = (): number[] => strip().flatMap((c, i) => (c === DARK ? [] : [i]));
    rig.run(0.4);
    const [early] = [lit()];
    rig.run(0.25);
    expect(strip()).toHaveLength(30);
    expect(Math.max(...lit())).toBeGreaterThan(Math.max(...early) + 3);
    rig.run(0.6);
    expect(Math.min(...lit())).toBeLessThan(29);
    expect(said(rig)).toEqual([]);
  }, 60_000);

  it('a Pico draws a heart on the one and runs a light along the other', async () => {
    const pico = async (name: string, def: string): Promise<string[]> => {
      const rig = onPico(readFileSync(`src/code/pico/programs/${name}.py`, 'utf8'), [wired(def, 'GP15', 'VBUS')]);
      await rig.until(() => shown(stick(rig, def)).filter((c) => c !== DARK).length > 2, 5);
      expect(said(rig)).toEqual([]);
      return shown(stick(rig, def));
    };
    const rows = (await pico('LED panel', 'pixels-ws2812-64')).map((c) => (c === DARK ? '.' : 'o'));
    expect([0, 1, 5, 7].map((y) => rows.slice(y * 8, y * 8 + 8).join(''))).toEqual([
      '.oo..oo.',
      'oooooooo',
      '..oooo..',
      '........',
    ]);
    expect(await pico('LED strip', 'pixels-ws2812-30')).toHaveLength(30);
  }, 60_000);
});
