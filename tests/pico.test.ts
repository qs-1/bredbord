import { describe, expect, it } from 'vitest';
import { PARTS, PICO_PIN_NAMES, TFT_PIN_NAMES } from '../src/engine/parts';
import { Bench } from './helpers/bench';

/** A Pico in rows h and c from column 1 (pin 1 at h1, pin 40 at c1) and a TFT's header in j40–j47. */
function bench(wired: boolean): Bench {
  const b = new Bench(false)
    .part('pico', 'pico', [
      ...Array.from({ length: 20 }, (_, i) => `h${i + 1}`),
      ...Array.from({ length: 20 }, (_, i) => `c${20 - i}`),
    ])
    .part(
      'tft',
      'tft-st7735',
      Array.from({ length: 8 }, (_, i) => `j${40 + i}`),
    );
  // The Pico's pin by name, as the hole one row out from it on its strip.
  const at = (name: string): string => {
    const pin = PICO_PIN_NAMES.indexOf(name) + 1;
    return pin <= 20 ? `i${pin}` : `d${41 - pin}`;
  };
  const tft = (name: string): string => `i${40 + TFT_PIN_NAMES.indexOf(name)}`;
  b.wire(tft('GND'), at('GND')).wire(tft('VCC'), at('3V3')).wire(tft('BL'), at('3V3').replace('d', 'a'));
  if (wired)
    b.wire(tft('SCL'), at('GP18'))
      .wire(tft('SDA'), at('GP19'))
      .wire(tft('DC'), at('GP16'))
      .wire(tft('CS'), at('GP17'))
      .wire(tft('RES'), at('GP20'));
  return b;
}

describe('Pico and TFT', () => {
  it('names the TFT pins as the module is marked', () => {
    expect(PARTS['tft-st7735'].pinNames).toEqual(['GND', 'VCC', 'SCL', 'SDA', 'RES', 'DC', 'CS', 'BL']);
  });

  it('powers the screen from the Pico and finds the Pico driving it', () => {
    const reading = bench(true).run().tfts.get('tft');
    expect(reading).toEqual({ powered: true, pico: 'pico' });
  });

  it('shows nothing of a Pico its SPI pins are not wired to', () => {
    const reading = bench(false).run().tfts.get('tft');
    expect(reading?.powered).toBe(true);
    expect(reading?.pico).toBeNull();
  });
});
