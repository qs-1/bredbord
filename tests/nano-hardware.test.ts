import { describe, expect, it } from 'vitest';
import { EXAMPLES } from '../src/code/arduino/examples';
import { createDoc, type PartDoc } from '../src/engine/circuit';
import { Connectivity } from '../src/engine/netlist';
import { Simulator } from '../src/engine/sim/simulator';
import { h } from './helpers/bench';
import { compileSketch, firmware } from './helpers/sketch';

// Nano header pins, by what's printed beside them.
const PIN: Record<string, number> = { D0: 2, D1: 1, RST: 3, '3V3': 17, AREF: 18, A0: 19, A4: 23, A5: 24, A7: 26 };
for (let d = 2; d <= 12; d++) PIN[`D${d}`] = d + 3;
PIN.D13 = 16;
PIN['5V'] = 27;

/** A Nano on its own, powered, with wires between its pins. */
async function nano(sketch: string, wires: [string, string][] = [], more: Partial<PartDoc> = {}) {
  const doc = createDoc();
  doc.parts.push({ id: 'pwr', def: 'power', pins: ['T+1', 'T-1', 'B+1', 'B-1'].map(h), state: 1 });
  const pins = Array.from({ length: 30 }, (_, i) => h(`a${i + 1}`));
  const part: PartDoc = { id: 'nano', def: 'nano', pins, firmware: await firmware(sketch), ...more };
  doc.parts.push(part);
  doc.wires.push(
    { id: 'p', a: h('b27'), b: h('T+2'), color: 'red' },
    { id: 'g', a: h('b29'), b: h('T-2'), color: 'black' },
  );
  const used = new Map<number, number>([[27, 1]]);
  const hole = (pin: string): string => {
    const n = used.get(PIN[pin]) ?? 0;
    used.set(PIN[pin], n + 1);
    return `${'bcde'[n]}${PIN[pin]}`;
  };
  wires.forEach(([a, b], i) => doc.wires.push({ id: `w${i}`, a: h(hole(a)), b: h(hole(b)), color: 'blue' }));
  const sim = new Simulator();
  sim.run(doc, new Connectivity(doc), new Set(), true);
  return {
    sim,
    part,
    run: (seconds: number): string => {
      sim.advance(seconds);
      return sim.snapshot().mcus.get('nano')!.serial;
    },
    rises: (pin: string): number => sim.edges(sim.netOf(h(`a${PIN[pin]}`))).rises,
  };
}

describe('a Nano running compiled sketches', () => {
  it('keeps time, and loses no pulse however short', async () => {
    const n = await nano(`void setup() { pinMode(13, OUTPUT); pinMode(2, OUTPUT); Serial.begin(9600); }
      void loop() { digitalWrite(13, HIGH); delay(50); digitalWrite(13, LOW); PORTD |= 4; PORTD &= ~4; delay(50); Serial.println(millis()); }`);
    const said = n.run(0.52).trim().split('\r\n').map(Number);
    expect(said).toHaveLength(5);
    said.forEach((ms, i) => expect(Math.abs(ms - (i + 1) * 100)).toBeLessThan(3));
    expect(n.rises('D2')).toBe(5);
  }, 60_000);

  it('reads voltages, and a pulse’s length from its own PWM', async () => {
    const n = await nano(
      `void setup() { Serial.begin(115200); analogWrite(3, 64); }
      void loop() { Serial.println(analogRead(A0)); Serial.println(analogRead(A7)); Serial.println(pulseIn(2, HIGH)); delay(1000); }`,
      [
        ['A0', '3V3'],
        ['A7', '5V'],
        ['D2', 'D3'],
      ],
    );
    const [half, full, pulse] = n.run(0.1).split('\r\n').map(Number);
    expect(Math.abs(half - 675)).toBeLessThan(3);
    expect(full).toBe(1023);
    // Timer 2's phase-correct PWM: 64 of 255 counts up and down, every 4 µs.
    expect(Math.abs(pulse - 64 * 2 * 4)).toBeLessThan(10);
  }, 60_000);

  it('talks SPI and I2C on its pins', async () => {
    const n = await nano(
      `#include <SPI.h>
#include <Wire.h>
      void setup() { Serial.begin(115200); SPI.begin(); Serial.println(SPI.transfer(0xA5), HEX);
        SPI.beginTransaction(SPISettings(1000000, LSBFIRST, SPI_MODE3)); Serial.println(SPI.transfer(0x1D), HEX); SPI.end();
        Wire.begin(); Wire.beginTransmission(0x27); Wire.write(1); Serial.println(Wire.endTransmission()); }
      void loop() {}`,
      [['D11', 'D12']],
    );
    // Nothing is at that address, so nobody answers: 2.
    expect(n.run(0.1)).toBe('A5\r\n1D\r\n2\r\n');
    expect(n.rises('D13')).toBeGreaterThanOrEqual(16);
    expect(n.rises('A5')).toBe(10);
  }, 60_000);

  it('gets what’s typed, and what comes in on its RX pin', async () => {
    const echo = await nano(
      `void setup() { Serial.begin(9600); } void loop() { if (Serial.available()) Serial.write(Serial.read() + 1); }`,
    );
    echo.run(0.05);
    echo.sim.type('nano', 'HAL');
    expect(echo.run(0.05)).toBe('IBM');
    const wired = await nano(
      `#include <SoftwareSerial.h>
      SoftwareSerial out(4, 5);
      void setup() { Serial.begin(9600); out.begin(9600); out.print("hello"); }
      void loop() { while (Serial.available()) Serial.write(toupper(Serial.read())); }`,
      [['D5', 'D0']],
    );
    expect(wired.run(0.1)).toBe('HELLO');
  }, 60_000);

  it('is interrupted by a pin, starts over on reset, and keeps its EEPROM without power', async () => {
    const sketch = `#include <EEPROM.h>
      volatile int n;
      void setup() { Serial.begin(115200); pinMode(3, OUTPUT); attachInterrupt(digitalPinToInterrupt(2), [] { n++; }, RISING);
        EEPROM.update(7, EEPROM.read(7) + 1); for (int i = 0; i < 5; i++) { digitalWrite(3, HIGH); digitalWrite(3, LOW); }
        Serial.print(EEPROM.read(7)); Serial.print(' '); Serial.println(n); delay(20); pinMode(4, OUTPUT); digitalWrite(4, LOW); }
      void loop() {}`;
    // Its EEPROM starts blank, 255, so the first start counts to 0. D4 holds RST low each time, so it starts over and over.
    const n = await nano(sketch, [
      ['D2', 'D3'],
      ['D4', 'RST'],
    ]);
    const said = n.run(0.2);
    // Each start counts once more; what it printed before is still there.
    expect(said.startsWith('0 5\r\n1 5\r\n2 5\r\n')).toBe(true);
    const starts = said.trim().split('\r\n').length;
    expect(n.sim.memoryOf(n.part)![7]).toBe(starts - 1);
  }, 60_000);

  // GRBL counts on both of these.
  it('takes no interrupt till one more instruction has run after they’re let in', async () => {
    const n = await nano(`
      volatile byte seen, early;
      ISR(TIMER1_COMPA_vect) { if (GPIOR0) early++; seen++; }
      void setup() {
        Serial.begin(115200);
        TCCR1A = 0; TCCR1B = _BV(WGM12) | _BV(CS10); OCR1A = 99;
        for (int i = 0; i < 200; i++) {
          cli();
          TIFR1 = _BV(OCF1A); TIMSK1 = _BV(OCIE1A); TCNT1 = 0;
          delayMicroseconds(10);
          byte was = SREG | 0x80;
          // As compiled code sets its stack pointer: half, SREG, the other half.
          asm volatile("out %0, %1\\n out %2, %3\\n out %0, __zero_reg__" ::"I"(_SFR_IO_ADDR(GPIOR0)), "r"(1), "I"(_SFR_IO_ADDR(SREG)), "r"(was));
          TIMSK1 = 0;
        }
        Serial.print(seen); Serial.print(' '); Serial.println(early);
      }
      void loop() {}`);
    expect(n.run(0.1)).toBe('200 0\r\n');
  }, 60_000);

  it('matches on every count of a timer whose top is 0, and still gets on with the program', async () => {
    const n = await nano(`
      volatile unsigned int matches;
      ISR(TIMER1_COMPA_vect) { matches++; }
      void setup() {
        Serial.begin(115200);
        TCCR1A = 0; TCCR1B = _BV(WGM12) | _BV(CS10); OCR1A = 0; TCNT1 = 0; TIMSK1 = _BV(OCIE1A);
        for (volatile int i = 0; i < 50; i++);
        TIMSK1 = 0;
        Serial.println(matches > 100);
        // Past its top it goes on to the end and round.
        TIMSK1 = 0; OCR1A = 1000; TCNT1 = 2000;
        Serial.println(TCNT1 > 1000);
      }
      void loop() {}`);
    expect(n.run(0.1)).toBe('1\r\n1\r\n');
  }, 60_000);

  it('compiles every example', async () => {
    for (const { title, source } of EXAMPLES) {
      const { image, diagnostics } = await compileSketch(source);
      expect(diagnostics, title).toEqual([]);
      expect(image!.length, title).toBeGreaterThan(400);
    }
  }, 120_000);

  it('says which line is wrong', async () => {
    const { image, diagnostics } = await compileSketch('void setup() {\n  pinMod(13, OUTPUT);\n}\nvoid loop() {}\n');
    expect(image).toBeNull();
    expect(diagnostics[0]).toMatchObject({ error: true, file: 'sketch.ino', line: 2 });
  }, 60_000);
});

describe('a Nano asleep, and reset by its watchdog', () => {
  it('sleeps till a timer wakes it, and in power-down till a pin or the watchdog does, with millis stopped', async () => {
    const idle = await nano(`#include <avr/sleep.h>
      int naps;
      void setup() { Serial.begin(115200); set_sleep_mode(SLEEP_MODE_IDLE); }
      void loop() { unsigned long end = millis() + 20; while (millis() < end) { sleep_mode(); naps++; }
        Serial.print(naps); Serial.print(' '); Serial.println(millis()); Serial.flush(); naps = 0; delay(1000); }`);
    const [naps, ms] = idle.run(0.1).trim().split(' ').map(Number);
    // Timer 0 wakes it about every 1.024 ms, for millis().
    expect(naps).toBeGreaterThan(17);
    expect(naps).toBeLessThan(23);
    expect(ms).toBeLessThan(24);

    const deep = await nano(
      `#include <avr/sleep.h>
#include <avr/wdt.h>
      ISR(WDT_vect) {}
      void setup() { Serial.begin(115200); pinMode(13, OUTPUT); set_sleep_mode(SLEEP_MODE_PWR_DOWN);
        for (int i = 0; i < 3; i++) { cli(); MCUSR = 0; WDTCSR = _BV(WDCE) | _BV(WDE); WDTCSR = _BV(WDIE) | _BV(WDP2); sei();
          digitalWrite(13, HIGH); digitalWrite(13, LOW); sleep_mode(); }
        wdt_disable(); Serial.println(millis()); }
      void loop() {}`,
    );
    // Three sleeps of a quarter of a second, which millis() knows nothing of.
    expect(deep.run(0.7)).toBe('');
    expect(Number(deep.run(0.2))).toBeLessThan(5);
    expect(deep.rises('D13')).toBe(3);
  }, 60_000);

  it('starts again after a watchdog reset with its pins let go and its interrupts off', async () => {
    const n = await nano(`#include <avr/wdt.h>
      void setup() { byte ddr = DDRD, mask = TIMSK2, why = MCUSR; MCUSR = 0; wdt_disable(); Serial.begin(115200);
        Serial.print(ddr); Serial.print(' '); Serial.print(mask); Serial.print(' '); Serial.println(!!(why & _BV(WDRF))); Serial.flush();
        pinMode(4, OUTPUT); digitalWrite(4, HIGH); TIMSK2 = 1; TCCR2B = 1; wdt_enable(WDTO_15MS); }
      ISR(TIMER2_OVF_vect) {}
      void loop() {}`);
    expect(n.run(0.1).split('\r\n').slice(0, 3)).toEqual(['0 0 0', '0 0 1', '0 0 1']);
  }, 60_000);
});
