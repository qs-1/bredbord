// The Arduino boards with an ATmega328P, the Nano and the Uno: which header pin is which Arduino pin, the sketches they
// come with, and their chip's model, which is the same but for where its pins are. A sketch is a generator that drives
// and reads pins and yields how long (seconds) until its next step, the way a real one spends a few microseconds on
// every digitalWrite.

import { SERIAL_KEEP, type PartDoc } from '../circuit';
import { benDisplayRom, benMicrocodeRom, decodeBytes, hexDigitRom } from '../roms';
import { AvrFirmwareRun, EEPROM_BYTES, FLASH_BYTES, type AvrPins } from './avr';
import { UNO_AREF, UNO_HEADER, UNO_POWER, UNO_RESET } from '../uno';
import { LIGHT_TIME, type Bit, type ChipIO, type ChipModel, type SketchRun, type Together } from './chips';
import { OpenReads } from './reads';

/** What's different from one ATmega board to another: which of its pins are what. */
interface Atmega {
  /** Its pins of Arduino pins D0–D13, then A0 up to A5, or to A7 where it has those. */
  header: readonly number[];
  aref: number;
  v5: number;
  gnd: number;
  /** Any of these held low keeps the processor in reset. */
  resets: readonly number[];
  /** The resistor on the board that holds them high, ohms, beside the chip's own weak one. */
  resetOhms: number;
}

/** What's between RX and the board's USB chip, ohms, which holds it high whenever it has nothing to say. */
const RX_OHMS = 1000;

/** Header pins of the 5V output, the two grounds, the 3.3 V output, and VIN, which is where to power it without USB. */
export const NANO_POWER = { v5: 27, gnd: [4, 29], v3: 17, vin: 30 } as const;
/** Arduino pin that lights the on-board L LED, and the one its serial port listens on. */
const LED_PIN = 13;
const RX_PIN = 0;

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
  constructor(
    private readonly run: SketchRun,
    private readonly header: readonly number[],
  ) {}

  private get io(): ChipIO {
    return this.run.board.io;
  }

  write(pin: number, value: Bit): void {
    this.io.set(this.header[pin], value);
  }

  /** pinMode(pin, INPUT): lets go of it. */
  input(pin: number): void {
    this.io.set(this.header[pin], null);
  }

  read(pin: number): Bit {
    const at = this.header[pin];
    this.run.open.note(at, this.io.volts(at), this.io.now);
    return this.io.get(at);
  }

  print(text: string): void {
    const s = this.run.serial + text;
    this.run.serial = s.length > SERIAL_KEEP ? s.slice(s.length - SERIAL_KEEP) : s;
    this.run.txUntil = this.io.now + LIGHT_TIME;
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

/** What an ATmega board can run, by its `state`. */
export const SKETCHES: readonly Sketch[] = [
  { title: 'EEPROM programmer', usesImage: true, start: programmer },
  { title: 'EEPROM reader', usesImage: false, start: (p) => reader(p) },
  { title: 'Blink', usesImage: false, start: (p) => blink(p) },
];

/** The sketch a new one comes with. */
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

/** The ATmega328P's ports on a board's pins: Arduino pins 0–7 are port D, 8–13 port B and A0–A5 port C. */
const portsOf = ({ header, aref }: Atmega): AvrPins => ({
  ports: header.slice(0, 20).map((pin, n) => ({
    port: n < 8 ? 'd' : n < 14 ? 'b' : 'c',
    bit: n < 8 ? n : n < 14 ? n - 8 : n - 14,
    pin,
  })),
  adc: header.slice(14),
  aref,
});

/**
 * What an ATmega328P's pins may give and take together, amps, by its datasheet: each side of the chip has its own way in
 * and out for the current, and past 200 mA in all the chip itself is harmed.
 */
function togetherOf(header: readonly number[]): readonly Together[] {
  const pins = (from: number, to: number): readonly number[] => header.slice(from, to + 1);
  const all = pins(0, 19);
  return [
    { pins: [...pins(0, 4), ...pins(14, 19)], level: 1, amps: 0.15, called: 'D0 to D4 and A0 to A5' },
    { pins: pins(5, 13), level: 1, amps: 0.15, called: 'D5 to D13' },
    { pins: pins(0, 4), level: 0, amps: 0.1, called: 'D0 to D4' },
    { pins: pins(5, 13), level: 0, amps: 0.1, called: 'D5 to D13' },
    { pins: pins(14, 19), level: 0, amps: 0.1, called: 'A0 to A5' },
    ...([1, 0] as const).map((level) => ({ pins: all, level, amps: 0.2, called: 'all its pins' })),
  ];
}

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

/** The chip of an ATmega board: all that's true of any of them, on that board's pins. */
const atmegaModel = (board: Atmega): ChipModel => {
  const { header, resets, resetOhms } = board;
  const pins = portsOf(board);
  const up = (pin: number, ohms: number): NonNullable<ChipModel['bias']>[number] => ({
    pin,
    volts: (vcc) => vcc,
    g: 1 / ohms,
  });
  return {
    family: 'AVR',
    vcc: board.v5,
    gnd: board.gnd,
    inputs: [...header, ...resets],
    outputs: header,
    bias: [up(header[RX_PIN], RX_OHMS), ...resets.map((pin) => up(pin, resetOhms))],
    together: togetherOf(header),
    lamp: header[LED_PIN],
    clocked: true,
    taps: true,
    waits: true,
    bares: header.slice(0, 14),
    ahead: true,
    eeprom: EEPROM_BYTES,
    crossings: (pin, s) => s.avr?.crossings(pin) ?? [],
    eval(io, s) {
      for (const pin of resets) io.pull?.(pin, true);
      if (resets.some((pin) => !io.get(pin))) {
        s.said = (s.avr ?? s.run)?.serial ?? s.said;
        s.run = s.avr = undefined;
        for (const pin of header) {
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
          s.avr = flash ? new AvrFirmwareRun(key, flash, pins, { bytes: s.mem!, wrote: () => io.wrote() }) : undefined;
          if (s.avr) s.avr.serial = s.said ?? '';
        }
        s.wake = s.avr ? io.now + s.avr.step(io) : Infinity;
        return;
      }
      s.avr = undefined;
      const key = sketchKey(io.part);
      if (!s.run || s.run.key !== key) {
        // Reset: every pin an input until the sketch says otherwise.
        for (const pin of header) io.set(pin, null);
        for (const pin of header) io.pull?.(pin, false);
        const run: SketchRun = {
          key,
          steps: undefined!,
          board: { io },
          serial: s.said ?? '',
          txUntil: 0,
          open: new OpenReads(),
        };
        run.steps = sketchOf(io.part).start(new Pins(run, header), sketchImage(io.part));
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
};

const NANO: Atmega = {
  header: [2, 1, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 19, 20, 21, 22, 23, 24, 25, 26],
  aref: 18,
  v5: NANO_POWER.v5,
  gnd: NANO_POWER.gnd[1],
  resets: [3, 28],
  resetOhms: 1000,
};
export const NANO_PINS = portsOf(NANO);
export const NANO_MODEL = atmegaModel(NANO);

export const UNO_MODEL = atmegaModel({
  header: UNO_HEADER,
  aref: UNO_AREF,
  v5: UNO_POWER.v5,
  gnd: UNO_POWER.gnd[0],
  resets: [UNO_RESET],
  resetOhms: 10_000,
});
