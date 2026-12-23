// What sketches do straight with the ATmega328P's registers, and two of them talking to each other: parts of the
// chip that avr8js leaves out or gets wrong, which Bredbord does itself (avr-analog.ts, avr-timer.ts, avr-slave.ts).

import { describe, expect, it } from 'vitest';
import { createDoc, type CircuitDoc } from '../src/engine/circuit';
import { Connectivity } from '../src/engine/netlist';
import { NANO_PIN_NAMES } from '../src/engine/parts';
import { Simulator } from '../src/engine/sim/simulator';
import { h } from './helpers/bench';
import { firmware } from './helpers/sketch';

/** Nanos end to end on one board, with their grounds joined, and wires between pins: 'a:D2' is D2 of the first. */
async function nanos(sketches: string[], wires: [string, string][], add?: (doc: CircuitDoc) => void) {
  const doc = createDoc();
  const used = new Map<string, number>();
  const hole = (at: string): string => {
    if (!at.includes(':')) return at;
    const [which, name] = at.split(':');
    const col = NANO_PIN_NAMES.indexOf(name as never) + 1 + 31 * 'ab'.indexOf(which);
    const n = used.get(`${col}`) ?? 0;
    used.set(`${col}`, n + 1);
    return `${'bcde'[n]}${col}`;
  };
  for (const [i, sketch] of sketches.entries()) {
    const pins = NANO_PIN_NAMES.map((_, k) => h(`a${k + 1 + 31 * i}`));
    doc.parts.push({ id: 'ab'[i], def: 'nano', pins, firmware: await firmware(sketch) });
  }
  if (sketches.length > 1) wires = [['a:GND', 'b:GND'], ...wires];
  add?.(doc);
  wires.forEach(([a, b], i) => doc.wires.push({ id: `w${i}`, a: h(hole(a)), b: h(hole(b)), color: 'blue' }));
  const sim = new Simulator();
  sim.run(doc, new Connectivity(doc), new Set(), true);
  const said = (id = 'a'): string => sim.snapshot().mcus.get(id)!.serial;
  return {
    sim,
    said,
    run(seconds: number): string {
      sim.advance(seconds);
      return said();
    },
  };
}

const START = 'Serial.begin(115200);';

describe('the analog converter, by its registers', () => {
  it('has a flag that writing 1 clears and 0 leaves, and says it’s busy till it’s done', async () => {
    const n = await nanos(
      [
        `void setup() { ${START}
          ADMUX = _BV(REFS0); ADCSRA = _BV(ADEN) | 7;
          ADCSRA |= _BV(ADSC);
          ADCSRA &= ~_BV(ADSC);                       // Can't be called off.
          Serial.print(!!(ADCSRA & _BV(ADSC)));
          while (!(ADCSRA & _BV(ADIF)));
          Serial.print(!!(ADCSRA & _BV(ADSC)));
          ADCSRA = _BV(ADEN) | 7;                     // A 0 leaves the flag.
          Serial.print(!!(ADCSRA & _BV(ADIF)));
          ADCSRA |= _BV(ADIF);
          Serial.print(!!(ADCSRA & _BV(ADIF)));
          for (byte i = 0; i < 3; i++) { ADCSRA |= _BV(ADSC); while (!(ADCSRA & _BV(ADIF))); ADCSRA |= _BV(ADIF); Serial.print(' '); Serial.print(ADC); }
          Serial.println(); }
        void loop() {}`,
      ],
      [['a:A0', 'a:3V3']],
    );
    expect(n.run(0.02)).toBe('1010 675 675 675\r\n');
  }, 60_000);

  it('goes on by itself: free running, and started by a timer', async () => {
    const free = await nanos(
      [
        `volatile unsigned int got; volatile int last;
        ISR(ADC_vect) { got++; last = ADC; }
        void setup() { ${START}
          ADMUX = _BV(REFS0); ADCSRB = 0; ADCSRA = _BV(ADEN) | _BV(ADSC) | _BV(ADATE) | _BV(ADIE) | 5;
          delay(10); cli(); unsigned int n = got; sei(); Serial.print(n); Serial.print(' '); Serial.println(last); }
        void loop() {}`,
      ],
      [['a:A0', 'a:3V3']],
    );
    const [count, value] = free.run(0.02).trim().split(' ').map(Number);
    // 16 MHz ÷ 32 ÷ 13 clocks: 38,461 a second.
    expect(Math.abs(count - 384)).toBeLessThan(4);
    expect(value).toBe(675);

    const timed = await nanos(
      [
        `volatile unsigned int got;
        ISR(ADC_vect) { got++; }
        ISR(TIMER1_COMPB_vect) {}
        void setup() { ${START}
          TCCR1A = 0; TCCR1B = _BV(WGM12) | _BV(CS11); OCR1A = 1999; OCR1B = 1999; TIMSK1 = _BV(OCIE1B);  // 1 kHz
          ADMUX = _BV(REFS0); ADCSRB = 5; ADCSRA = _BV(ADEN) | _BV(ADATE) | _BV(ADIE) | 7;
          delay(50); cli(); unsigned int n = got; sei(); Serial.println(n); }
        void loop() {}`,
      ],
      [],
    );
    expect(Math.abs(Number(timed.run(0.07)) - 50)).toBeLessThan(2);
  }, 60_000);

  it('reads a pin with nothing on it as something that wanders, and one that’s held as it is', async () => {
    const sketch = `void setup() { ${START} for (byte i = 0; i < 12; i++) { Serial.print(analogRead(A2)); Serial.print(' '); delay(3); } Serial.println(analogRead(A0)); }
      void loop() {}`;
    const read = async (): Promise<number[]> =>
      (await nanos([sketch], [['a:A0', 'a:GND']])).run(0.06).trim().split(' ').map(Number);
    const values = await read();
    expect(values.pop()).toBe(0);
    expect(new Set(values).size).toBeGreaterThan(6);
    expect(Math.min(...values)).toBeGreaterThan(20);
    expect(Math.max(...values)).toBeLessThan(1000);
    // The same circuit comes to the same twice.
    expect((await read()).slice(0, 12)).toEqual(values);
  }, 60_000);
});

describe('timer 1 catching when a pin changes', () => {
  it('measures a signal on D8 to the cycle, by interrupt and by asking', async () => {
    const n = await nanos(
      [
        `volatile unsigned int at[4]; volatile byte n;
        ISR(TIMER1_CAPT_vect) { if (n < 4) at[n++] = ICR1; }
        void setup() { ${START}
          pinMode(3, OUTPUT); TCCR2A = _BV(COM2B1) | _BV(WGM21) | _BV(WGM20); TCCR2B = _BV(WGM22) | _BV(CS21); OCR2A = 249; OCR2B = 99; // 8 kHz, 40 %
          TCCR1A = 0; TCNT1 = 65000; TCCR1B = _BV(ICES1) | _BV(CS10); TIFR1 = _BV(ICF1); TIMSK1 = _BV(ICIE1);
          while (n < 4); TIMSK1 = 0;
          for (byte i = 1; i < 4; i++) { Serial.print(at[i] - at[i - 1]); Serial.print(' '); }
          TCCR1B = _BV(ICES1) | _BV(CS10); TIFR1 = _BV(ICF1); while (!(TIFR1 & _BV(ICF1))); unsigned int up = ICR1;
          TCCR1B = _BV(CS10); TIFR1 = _BV(ICF1); while (!(TIFR1 & _BV(ICF1))); Serial.println(ICR1 - up); }
        void loop() {}`,
      ],
      [['a:D8', 'a:D3']],
    );
    const spans = n.run(0.02).trim().split(' ').map(Number);
    for (const span of spans.slice(0, 3)) expect(Math.abs(span - 2000)).toBeLessThan(2);
    // The pulse itself ends within a count of timer 2, which is 8 cycles.
    expect(Math.abs(spans[3] - 800)).toBeLessThan(10);
  }, 60_000);

  it('keeps each of its flags till that one is cleared', async () => {
    const n = await nanos(
      [
        `void setup() { ${START}
          TCCR1A = 0; OCR1A = 100; OCR1B = 200; TCNT1 = 0; TCCR1B = _BV(CS10); delayMicroseconds(50);
          TCCR1B = 0; Serial.print(TIFR1 & 6); TIFR1 = 0; Serial.print(TIFR1 & 6); TIFR1 = _BV(OCF1A); Serial.println(TIFR1 & 6); }
        void loop() {}`,
      ],
      [],
    );
    expect(n.run(0.01)).toBe('664\r\n');
  }, 60_000);
});

describe('two Nanos on one bus', () => {
  it('one writes to and asks the other over I2C, as in the Wire library’s own examples', async () => {
    const n = await nanos(
      [
        `#include <Wire.h>
        void setup() { ${START} Wire.begin(); delay(5);
          Wire.beginTransmission(8); Wire.write("x is "); Wire.write(42); Serial.println(Wire.endTransmission());
          Wire.requestFrom(8, 6); while (Wire.available()) Serial.write(Wire.read()); Serial.println();
          Wire.beginTransmission(8); Wire.write(3); Serial.print(Wire.endTransmission(false));
          Wire.requestFrom(8, 2); Serial.print(Wire.read()); Serial.print(' '); Serial.println(Wire.read());
          Wire.beginTransmission(9); Serial.println(Wire.endTransmission()); }
        void loop() {}`,
        `#include <Wire.h>
        volatile byte last;
        void got(int count) { Serial.print(count); Serial.print(':'); while (Wire.available() > 1) Serial.write(Wire.read()); last = Wire.read(); Serial.println(last); }
        void asked() { if (last == 3) { byte two[] = { 30, 31 }; Wire.write(two, 2); } else Wire.write("hello "); }
        void setup() { ${START} Wire.begin(8); Wire.onReceive(got); Wire.onRequest(asked); }
        void loop() { delay(1); }`,
      ],
      [
        ['a:A4', 'b:A4'],
        ['a:A5', 'b:A5'],
      ],
    );
    expect(n.run(0.03)).toBe('0\r\nhello \r\n030 31\r\n2\r\n');
    expect(n.said('b')).toBe('6:x is 42\r\n1:3\r\n');
  }, 60_000);

  it('one is the other’s SPI peripheral, by interrupt and by asking', async () => {
    const n = await nanos(
      [
        `#include <SPI.h>
        void setup() { ${START} digitalWrite(10, HIGH); SPI.begin(); SPI.setClockDivider(SPI_CLOCK_DIV8); delay(3);
          digitalWrite(10, LOW); byte first = SPI.transfer('H'); delayMicroseconds(20); byte echo = SPI.transfer('i'); delayMicroseconds(20); byte then = SPI.transfer('!');
          digitalWrite(10, HIGH); Serial.print(echo); Serial.print(' '); Serial.println(then); }
        void loop() {}`,
        `char text[8]; volatile byte n;
        ISR(SPI_STC_vect) { byte c = SPDR; text[n++] = c; SPDR = c + 1; }
        void setup() { ${START} pinMode(12, OUTPUT); SPCR = _BV(SPE) | _BV(SPIE); while (n < 3); SPCR = 0;
          Serial.println(text); }
        void loop() {}`,
      ],
      [
        ['a:D10', 'b:D10'],
        ['a:D11', 'b:D11'],
        ['a:D12', 'b:D12'],
        ['a:D13', 'b:D13'],
      ],
    );
    expect(n.run(0.02)).toBe(`${'H'.charCodeAt(0) + 1} ${'i'.charCodeAt(0) + 1}\r\n`);
    expect(n.said('b')).toBe('Hi!\r\n');
  }, 60_000);
});

describe('the analog comparator', () => {
  it('says which of D6 and D7 is higher, and interrupts when that changes', async () => {
    const n = await nanos(
      [
        `volatile byte flips;
        ISR(ANALOG_COMP_vect) { flips++; }
        void setup() { ${START}
          Serial.print(!!(ACSR & _BV(ACO)));
          ACSR = _BV(ACI) | _BV(ACIE);
          pinMode(4, OUTPUT); for (byte i = 0; i < 3; i++) { digitalWrite(4, HIGH); delay(1); digitalWrite(4, LOW); delay(1); }
          digitalWrite(4, HIGH); delay(1); Serial.print(!!(ACSR & _BV(ACO))); Serial.println(flips); }
        void loop() {}`,
      ],
      [
        ['a:D6', 'a:D4'],
        ['a:D7', 'a:3V3'],
      ],
    );
    expect(n.run(0.02)).toBe('017\r\n');
  }, 60_000);
});
