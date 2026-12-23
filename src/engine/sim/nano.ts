// The Arduino Nano: which header pin is which Arduino pin, the sketches it comes with, and its chip
// model. A sketch is a generator that drives and reads pins and yields how long (seconds) until its
// next step, the way a real one spends a few microseconds on every digitalWrite.

import { SERIAL_KEEP, type PartDoc } from '../circuit';
import { benDisplayRom, benMicrocodeRom, decodeBytes, hexDigitRom } from '../roms';
import { AvrFirmwareRun, EEPROM_BYTES, FLASH_BYTES, type AvrPins } from './avr';
import type { Bit, ChipIO, ChipModel, SketchRun } from './chips';
import { OpenReads } from './reads';

/** Header pin (1–30) of Arduino pins D0–D13, then A0–A7. */
const HEADER = [2, 1, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 19, 20, 21, 22, 23, 24, 25, 26];
/** Header pins of the 5V output, the two grounds, the 3.3 V output, and VIN, which is where to power it without USB. */
export const NANO_POWER = { v5: 27, gnd: [4, 29], v3: 17, vin: 30 } as const;
/** Arduino pin that lights the on-board L LED. */
const LED_PIN = 13;

/** A digitalWrite on a 16 MHz ATmega328P. */
const WRITE_TIME = 4e-6;
/** The bootloader's wait after a reset before the sketch starts. */
const BOOT_TIME = 0.5;

// Ben's EEPROM programmer wiring: two chained 74HC595s for the address (and OE), the data bus on D5–D12.
const SHIFT_DATA = 2;
const SHIFT_CLK = 3;
const SHIFT_LATCH = 4;
const EEPROM_D0 = 5;
const EEPROM_D7 = 12;
const WRITE_EN = 13;
/** Ben waits 10 ms after each byte for the EEPROM to finish writing. */
const WRITE_WAIT = 0.01;

/** What a sketch works with: Arduino pin numbers and a serial port. */
class Pins {
  constructor(private readonly run: SketchRun) {}

  private get io(): ChipIO {
    return this.run.board.io;
  }

  write(pin: number, value: Bit): void {
    this.io.set(HEADER[pin], value);
  }

  /** pinMode(pin, INPUT): lets go of it. */
  input(pin: number): void {
    this.io.set(HEADER[pin], null);
  }

  read(pin: number): Bit {
    this.run.open.note(HEADER[pin], this.io.volts(HEADER[pin]), this.io.now);
    return this.io.get(HEADER[pin]);
  }

  print(text: string): void {
    const s = this.run.serial + text;
    this.run.serial = s.length > SERIAL_KEEP ? s.slice(s.length - SERIAL_KEEP) : s;
    this.run.txUntil = this.io.now + 0.04;
  }

  set progress(v: number) {
    this.run.progress = v;
  }
}

type Steps<T = void> = Generator<number, T, void>;

function* digitalWrite(p: Pins, pin: number, value: Bit): Steps {
  p.write(pin, value);
  yield WRITE_TIME;
}

function* shiftOut(p: Pins, byte: number): Steps {
  for (let bit = 7; bit >= 0; bit--) {
    yield* digitalWrite(p, SHIFT_DATA, ((byte >> bit) & 1) as Bit);
    yield* digitalWrite(p, SHIFT_CLK, 1);
    yield* digitalWrite(p, SHIFT_CLK, 0);
  }
}

/** Shifts out the address, with the top bit low to turn the EEPROM's outputs on. */
function* setAddress(p: Pins, address: number, outputEnable: boolean): Steps {
  yield* shiftOut(p, (address >> 8) | (outputEnable ? 0x00 : 0x80));
  yield* shiftOut(p, address & 0xff);
  yield* digitalWrite(p, SHIFT_LATCH, 0);
  yield* digitalWrite(p, SHIFT_LATCH, 1);
  yield* digitalWrite(p, SHIFT_LATCH, 0);
}

function* readEEPROM(p: Pins, address: number): Steps<number> {
  for (let pin = EEPROM_D0; pin <= EEPROM_D7; pin++) p.input(pin);
  yield* setAddress(p, address, true);
  let data = 0;
  for (let pin = EEPROM_D7; pin >= EEPROM_D0; pin--) data = (data << 1) | p.read(pin);
  yield WRITE_TIME;
  return data;
}

function* writeEEPROM(p: Pins, address: number, data: number): Steps {
  yield* setAddress(p, address, false);
  for (let pin = EEPROM_D0; pin <= EEPROM_D7; pin++)
    yield* digitalWrite(p, pin, ((data >> (pin - EEPROM_D0)) & 1) as Bit);
  yield* digitalWrite(p, WRITE_EN, 0);
  yield* digitalWrite(p, WRITE_EN, 1);
  yield WRITE_WAIT;
}

const hex = (n: number, digits: number): string => n.toString(16).padStart(digits, '0');

/** The first 256 bytes, sixteen to a line, the way Ben prints them. */
function* printContents(p: Pins): Steps {
  for (let base = 0; base < 256; base += 16) {
    const data: string[] = [];
    for (let offset = 0; offset < 16; offset++) data.push(hex(yield* readEEPROM(p, base + offset), 2));
    p.print(`${hex(base, 3)}:  ${data.slice(0, 8).join(' ')}   ${data.slice(8).join(' ')}\n`);
  }
}

function* programmerSetup(p: Pins): Steps {
  yield* digitalWrite(p, SHIFT_DATA, 0);
  yield* digitalWrite(p, SHIFT_CLK, 0);
  yield* digitalWrite(p, SHIFT_LATCH, 0);
  yield* digitalWrite(p, WRITE_EN, 1);
}

function* programmer(p: Pins, image: Uint8Array): Steps {
  yield* programmerSetup(p);
  p.print('Programming EEPROM');
  for (let address = 0; address < image.length; address++) {
    yield* writeEEPROM(p, address, image[address]);
    if (address % 64 === 0) p.print('.');
    p.progress = (address + 1) / image.length / 1.1;
  }
  p.print(' done\n');
  // Not in Ben's sketch, but it says straight away whether the wiring is right.
  let wrong = 0;
  let first = '';
  for (let address = 0; address < image.length; address++) {
    const read = yield* readEEPROM(p, address);
    if (read !== image[address] && !wrong++)
      first = ` (first at ${hex(address, 3)}: wrote ${hex(image[address], 2)}, read ${hex(read, 2)})`;
    p.progress = (1 + (address + 1) / image.length / 10) / 1.1;
  }
  p.print(wrong ? `Verify failed: ${wrong} bytes differ${first}\n` : 'Verified\n');
  p.print('Reading EEPROM\n');
  yield* printContents(p);
  p.progress = 1;
}

function* reader(p: Pins): Steps {
  yield* programmerSetup(p);
  p.print('Reading EEPROM\n');
  yield* printContents(p);
  p.progress = 1;
}

function* blink(p: Pins): Steps {
  for (;;) {
    p.write(LED_PIN, 1);
    yield 1;
    p.write(LED_PIN, 0);
    yield 1;
  }
}

export interface Sketch {
  title: string;
  /** Writes an EEPROM image (the part's `value`, or `data` for a loaded file). */
  usesImage: boolean;
  start(p: Pins, image: Uint8Array): Steps;
}

/** What a Nano can run, by its `state`. */
export const SKETCHES: readonly Sketch[] = [
  { title: 'EEPROM programmer', usesImage: true, start: programmer },
  { title: 'EEPROM reader', usesImage: false, start: (p) => reader(p) },
  { title: 'Blink', usesImage: false, start: (p) => blink(p) },
];

/** The sketch a new Nano comes with. */
export const BLINK = SKETCHES.findIndex((s) => s.title === 'Blink');

/** Images the programmer can write, by the part's `value`. */
export const IMAGES: readonly { title: string; bytes: () => Uint8Array }[] = [
  { title: 'Ben’s decimal display', bytes: benDisplayRom },
  { title: 'Ben’s microcode', bytes: benMicrocodeRom },
  { title: 'Hex digit', bytes: hexDigitRom },
  { title: 'Erase (all FF)', bytes: () => new Uint8Array(2048).fill(0xff) },
];
/** `value` for an image loaded from a file into the part's `data`. */
export const CUSTOM_IMAGE = IMAGES.length;

/** Strict Intel HEX parser for ATmega program memory. */
export function parseFirmwareHex(text: string): Uint8Array {
  const out = new Uint8Array(FLASH_BYTES).fill(0xff);
  let base = 0;
  let ended = false;
  let records = 0;
  for (const [lineNumber, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line) continue;
    if (ended) throw new Error(`Intel HEX data after EOF at line ${lineNumber + 1}`);
    if (!/^:[0-9a-fA-F]+$/.test(line) || line.length < 11 || (line.length - 1) % 2) {
      throw new Error(`Invalid Intel HEX record at line ${lineNumber + 1}`);
    }
    const bytes = Uint8Array.from(
      line
        .slice(1)
        .match(/../g)!
        .map((pair) => parseInt(pair, 16)),
    );
    const count = bytes[0];
    if (bytes.length !== count + 5) throw new Error(`Intel HEX byte count mismatch at line ${lineNumber + 1}`);
    if (bytes.reduce((sum, byte) => (sum + byte) & 0xff, 0) !== 0)
      throw new Error(`Intel HEX checksum error at line ${lineNumber + 1}`);
    const address = (bytes[1] << 8) | bytes[2];
    const type = bytes[3];
    const data = bytes.subarray(4, 4 + count);
    if (type === 0) {
      const at = base + address;
      if (at + data.length > out.length) throw new Error(`Firmware exceeds ATmega328P flash at line ${lineNumber + 1}`);
      out.set(data, at);
      records++;
    } else if (type === 1) {
      if (count !== 0 || address !== 0) throw new Error(`Invalid Intel HEX EOF record at line ${lineNumber + 1}`);
      ended = true;
    } else if (type === 2) {
      if (count !== 2) throw new Error(`Invalid Intel HEX segment record at line ${lineNumber + 1}`);
      base = ((data[0] << 8) | data[1]) << 4;
    } else if (type === 4) {
      if (count !== 2) throw new Error(`Invalid Intel HEX linear address record at line ${lineNumber + 1}`);
      base = ((data[0] << 8) | data[1]) << 16;
    } else if (type !== 3 && type !== 5) {
      throw new Error(`Unsupported Intel HEX record type ${type} at line ${lineNumber + 1}`);
    }
  }
  if (!ended) throw new Error('Intel HEX file has no EOF record');
  if (!records) throw new Error('Intel HEX file contains no program data');
  return out;
}

export function firmwareBytes(part: PartDoc): Uint8Array | null {
  if (!part.firmware) return null;
  try {
    return decodeBytes(part.firmware, FLASH_BYTES);
  } catch {
    return null;
  }
}

/** The ATmega328P's ports on the header: Arduino pins 0–7 are port D, 8–13 port B and A0–A5 port C. */
export const NANO_PINS: AvrPins = {
  ports: HEADER.slice(0, 20).map((pin, n) => ({
    port: n < 8 ? 'd' : n < 14 ? 'b' : 'c',
    bit: n < 8 ? n : n < 14 ? n - 8 : n - 14,
    pin,
  })),
  adc: HEADER.slice(14),
  aref: 18,
};
/** Either of these held low keeps the processor in reset. */
const RESET = [3, 28] as const;

export const sketchOf = (part: PartDoc): Sketch => SKETCHES[part.state ?? 0] ?? SKETCHES[0];

export function sketchImage(part: PartDoc): Uint8Array {
  const value = part.value ?? 0;
  return value === CUSTOM_IMAGE ? decodeBytes(part.data, 2048) : (IMAGES[value] ?? IMAGES[0]).bytes();
}

/** What a running sketch was started from: changing any of it starts it again. Parts are replaced on edits, so this is cached per object. */
const keys = new WeakMap<PartDoc, string>();
function sketchKey(part: PartDoc): string {
  let key = keys.get(part);
  if (key === undefined) {
    const sketch = sketchOf(part);
    key = `${part.state ?? 0}|${sketch.usesImage ? `${part.value ?? 0}|${part.value === CUSTOM_IMAGE ? (part.data ?? '') : ''}` : ''}`;
    keys.set(part, key);
  }
  return key;
}

export const NANO_MODEL: ChipModel = {
  family: 'AVR',
  vcc: NANO_POWER.v5,
  gnd: NANO_POWER.gnd[1],
  inputs: [...HEADER, ...RESET],
  outputs: HEADER,
  clocked: true,
  taps: true,
  bares: HEADER.slice(0, 14),
  ahead: true,
  eeprom: EEPROM_BYTES,
  crossings: (pin, s) => s.avr?.crossings(pin) ?? [],
  eval(io, s) {
    for (const pin of RESET) io.pull?.(pin, true);
    if (RESET.some((pin) => !io.get(pin))) {
      s.said = (s.avr ?? s.run)?.serial ?? s.said;
      s.run = s.avr = undefined;
      for (const pin of HEADER) {
        io.set(pin, null);
        io.pull?.(pin, false);
      }
      s.wake = Infinity;
      return;
    }
    if (io.part.firmware) {
      s.run = undefined;
      const key = io.part.firmware;
      if (s.avr?.key !== key) {
        const flash = firmwareBytes(io.part);
        s.avr = flash
          ? new AvrFirmwareRun(key, flash, NANO_PINS, { bytes: s.mem!, wrote: () => io.wrote() })
          : undefined;
        if (s.avr) s.avr.serial = s.said ?? '';
      }
      s.wake = s.avr ? io.now + s.avr.step(io) : Infinity;
      return;
    }
    s.avr = undefined;
    const key = sketchKey(io.part);
    if (!s.run || s.run.key !== key) {
      // Reset: every pin an input until the sketch says otherwise.
      for (const pin of HEADER) io.set(pin, null);
      for (const pin of HEADER) io.pull?.(pin, false);
      const run: SketchRun = {
        key,
        steps: undefined!,
        board: { io },
        serial: s.said ?? '',
        txUntil: 0,
        open: new OpenReads(),
      };
      run.steps = sketchOf(io.part).start(new Pins(run), sketchImage(io.part));
      s.run = run;
      s.wake = io.now + BOOT_TIME;
    }
    s.run.board.io = io;
    while ((s.wake ?? Infinity) <= io.now) {
      const step = s.run.steps.next();
      s.wake = step.done ? Infinity : io.now + Math.max(step.value, 1e-7);
    }
  },
};

/** Arduino pin 13's header pin, which the L LED follows. */
export const NANO_LED_HEADER = HEADER[LED_PIN];
