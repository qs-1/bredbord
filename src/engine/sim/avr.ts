// A compiled program running on an ATmega328P (avr8js), with its pins in the circuit. The processor runs a
// few microseconds ahead of the circuit, stopping wherever it changes a pin, so every edge it makes lands at
// its own moment. What its serial, SPI and I2C ports do is played out on their pins bit by bit.

import {
  adcConfig,
  ADCMuxInputType,
  AVRADC,
  AVRClock,
  AVREEPROM,
  avrInstruction,
  AVRIOPort,
  AVRSPI,
  AVRTimer,
  AVRTWI,
  AVRUSART,
  AVRWatchdog,
  clockConfig,
  CPU,
  eepromConfig,
  PinState,
  portBConfig,
  portCConfig,
  portDConfig,
  spiConfig,
  timer0Config,
  timer1Config,
  timer2Config,
  twiConfig,
  usart0Config,
  watchdogConfig,
} from 'avr8js';
import type { AvrRun, ChipIO } from './chips';
import { OpenReads } from './reads';

export const CPU_HZ = 16_000_000;
export const FLASH_BYTES = 32 * 1024;
export const EEPROM_BYTES = 1024;
const RAM_BYTES = 2048;
/** Serial monitor text kept. */
export const SERIAL_KEEP = 12_000;
/** The furthest the processor runs ahead of the circuit, and while a pin could interrupt it. */
const AHEAD_CYCLES = 4000;
const WATCHING_CYCLES = 32;
/** Circuit time is in seconds, so a cycle's moment comes out a hair off. */
const ROUNDING = 0.02;
/** Registers: PINB, PINC and PIND; which pins can interrupt. */
const PIN_REGISTERS = [portBConfig.PIN, portCConfig.PIN, portDConfig.PIN];
const EIMSK = 0x3d;
const PCICR = 0x68;
/** Which of ports B, C and D's pins interrupt it on a change, a register for each. */
const PCMSK = [0x6b, 0x6c, 0x6d];
/** While pins can interrupt it, how often it's noted whether anything holds them, seconds. */
const NOTE_EVERY = 1e-3;
const RETI = 0x9518;

/** For each word of a program, as an instruction: 1 if it reads a port's pins, 2 if it may, through a pointer. */
function findLooks(words: Uint16Array): Uint8Array {
  return Uint8Array.from(words, (code, i) => {
    const io = (address: number): number => (PIN_REGISTERS.includes(address + 0x20) ? 1 : 0);
    // IN; SBIC and SBIS; LDS; LD and LDD.
    if ((code & 0xf800) === 0xb000) return io(((code >> 5) & 0x30) | (code & 15));
    if ((code & 0xfd00) === 0x9900) return io((code >> 3) & 31);
    if ((code & 0xfe0f) === 0x9000) return PIN_REGISTERS.includes(words[i + 1]) ? 1 : 0;
    if ((code & 0xd200) === 0x8000) return 2;
    if ((code & 0xfe00) === 0x9000) return [1, 2, 9, 10, 12, 13, 14].includes(code & 15) ? 2 : 0;
    return 0;
  });
}

/** What's reached of avr8js's timer below. */
interface TimerInside {
  count: (reschedule?: boolean, external?: boolean) => void;
  readonly TOP: number;
  readonly MAX: number;
  topValue: number;
  tcnt: number;
  tcntUpdated: boolean;
  divider: number;
  lastCycle: number;
  timerMode: number;
  timerUpdated(value: number, before: number): void;
}

/** avr8js's numbers for the modes that count up and down. */
const UP_AND_DOWN = [1, 4];

/**
 * A timer, with two things avr8js (0.21.1) leaves out of the modes that count up: one whose top is 0 matches on
 * every count, which is how GRBL starts its steps; and one past its top goes on to the end of its range.
 */
function timer(cpu: CPU, config: ConstructorParameters<typeof AVRTimer>[1]): void {
  const inside = new AVRTimer(cpu, config) as unknown as TimerInside;
  const count = inside.count;
  inside.count = (reschedule, external) => {
    const { TOP, tcnt, topValue, divider, timerMode } = inside;
    if ((TOP && tcnt <= TOP) || inside.tcntUpdated || UP_AND_DOWN.includes(timerMode))
      return count(reschedule, external);
    const counted = external || (divider > 0 && cpu.cycles - inside.lastCycle >= divider);
    if (tcnt > TOP) inside.topValue = inside.MAX;
    count(reschedule, external);
    inside.topValue = topValue;
    if (counted && !TOP && !tcnt) inside.timerUpdated(0, inside.MAX);
  };
}

type PortName = 'b' | 'c' | 'd';
/** Which of the part's pins each port bit is on; `adc` by channel. */
export interface AvrPins {
  ports: readonly { port: PortName; bit: number; pin: number }[];
  adc: readonly number[];
  aref: number;
}

interface Shown {
  states: PinState[];
  /** Which pins its serial, SPI and I2C ports have taken over; `idle` is SPI's resting clock. */
  tx: boolean;
  rx: boolean;
  miso: boolean;
  mosi: boolean;
  sck: boolean;
  idle: 0 | 1;
  i2c: boolean;
}

/** Waits this many cycles, then goes on. */
type Wave = Generator<number, void, void>;

function* once(act: () => void): Wave {
  act();
}

const bitAt = (value: number, bit: number): 0 | 1 => ((value >> bit) & 1) as 0 | 1;

/** The bits of register `from` that instruction `code` picks out, or 0 if it does something else. */
function picks(code: number, from: number, registers: Uint8Array): number {
  const d = (code >> 4) & 31;
  // ANDI; AND with a mask either way round; SBRC, SBRS and BST.
  if ((code & 0xf000) === 0x7000) return 16 + (d & 15) === from ? ((code >> 4) & 0xf0) | (code & 15) : 0;
  if ((code & 0xfc00) === 0x2000) {
    const r = ((code >> 5) & 16) | (code & 15);
    return d === r ? 0 : d === from ? registers[r] : r === from ? registers[d] : 0;
  }
  if ((code & 0xfc08) === 0xfc00 || (code & 0xfe08) === 0xfa00) return d === from ? 1 << (code & 7) : 0;
  return 0;
}

export class AvrFirmwareRun implements AvrRun {
  readonly cpu: CPU;
  readonly ports: Record<PortName, AVRIOPort>;
  serial = '';
  txUntil = 0;
  readonly open = new OpenReads();
  /** Circuit time the pins that can interrupt it were last noted. */
  private noted = -Infinity;

  private readonly usart: AVRUSART;
  private readonly spi: AVRSPI;
  private readonly twi: AVRTWI;
  private readonly text = new TextDecoder();
  private readonly typed: number[] = [];
  private io!: ChipIO;
  /** Circuit time at the processor's cycle 0. */
  private start = NaN;
  /** The program waits for this cycle: the circuit is still to answer its last change. */
  private resume = 0;
  /** It has changed its pins, at the cycle it has run to, and the circuit hasn't been told. */
  private changed = true;
  /** Something has happened that the circuit is to hear of before the program goes on. */
  private halt = false;
  private shown: Shown | null = null;
  private readonly levels: number[] = [];
  private readonly looks: Uint8Array;
  private waves: { at: number; steps: Wave }[] = [];
  /** What the ports' own hardware puts on its pins. */
  private line = { tx: 1 as 0 | 1, sck: 0 as 0 | 1, mosi: 0 as 0 | 1, sda: 1 as 0 | 1, scl: 1 as 0 | 1 };
  private receiving = false;
  private readonly pinOf: Record<'rx' | 'tx' | 'sck' | 'mosi' | 'miso' | 'sda' | 'scl', number>;

  constructor(
    readonly key: string,
    flash: Uint8Array,
    private readonly pins: AvrPins,
    eeprom: { readonly bytes: Uint8Array; wrote(): void } = { bytes: new Uint8Array(EEPROM_BYTES), wrote: () => {} },
  ) {
    const words = new Uint16Array(FLASH_BYTES / 2);
    new Uint8Array(words.buffer).fill(0xff).set(flash.subarray(0, FLASH_BYTES));
    this.looks = findLooks(words);
    const cpu = (this.cpu = new CPU(words, RAM_BYTES));
    this.ports = {
      b: new AVRIOPort(cpu, portBConfig),
      c: new AVRIOPort(cpu, portCConfig),
      d: new AVRIOPort(cpu, portDConfig),
    };
    const at = (port: PortName, bit: number): number => pins.ports.find((p) => p.port === port && p.bit === bit)!.pin;
    this.pinOf = {
      rx: at('d', 0),
      tx: at('d', 1),
      mosi: at('b', 3),
      miso: at('b', 4),
      sck: at('b', 5),
      sda: at('c', 4),
      scl: at('c', 5),
    };
    const touch = (): void => void (this.changed = this.halt = true);
    for (const port of Object.values(this.ports)) port.addListener(touch);
    for (const config of [timer0Config, timer1Config, timer2Config]) timer(cpu, config);
    new AVRWatchdog(cpu, watchdogConfig, new AVRClock(cpu, CPU_HZ, clockConfig));
    const write = (address: number, value: number): void => {
      eeprom.bytes[address % EEPROM_BYTES] = value;
      eeprom.wrote();
    };
    new AVREEPROM(
      cpu,
      {
        readMemory: (address) => eeprom.bytes[address % EEPROM_BYTES],
        // Writing can only clear bits; erasing sets them all.
        writeMemory: (address, value) => write(address, eeprom.bytes[address % EEPROM_BYTES] & value),
        eraseMemory: (address) => write(address, 0xff),
      },
      eepromConfig,
    );

    const adc = new AVRADC(cpu, adcConfig);
    const convert = adc.onADCRead;
    const sample = (input: Parameters<typeof convert>[0]): void => {
      const volts = (pin: number): number => this.io.volts(pin);
      // Reading a pin that has nothing on it is how a sketch gets a random number, so that's no mistake.
      const pin = input.type === ADCMuxInputType.SingleEnded ? pins.adc[input.channel] : undefined;
      if (pin !== undefined && this.io.connected?.(pin)) this.open.note(pin, volts(pin), this.io.now);
      pins.adc.forEach((pin, channel) => (adc.channelValues[channel] = volts(pin) || 0));
      adc.avcc = this.io.vcc;
      adc.aref = volts(pins.aref) > 0.5 ? volts(pins.aref) : adc.avcc;
      convert(input);
    };
    // The voltage is taken once the circuit has got to where the program is.
    adc.onADCRead = (input) => this.play(once(() => sample(input)));

    this.usart = new AVRUSART(cpu, usart0Config, CPU_HZ);
    this.usart.onByteTransmit = (value) => {
      const text = this.serial + this.text.decode(Uint8Array.of(value), { stream: true });
      this.serial = text.length > SERIAL_KEEP ? text.slice(-SERIAL_KEEP) : text;
      this.txUntil = this.io.now + 0.04;
      this.play(this.sendSerial(value));
    };
    this.spi = new AVRSPI(cpu, spiConfig, CPU_HZ);
    this.spi.onByte = (value) => {
      // As a slave it waits for a master, which nothing here is.
      if (this.spi.isMaster) this.play(this.swapSpi(value));
    };
    const twi = (this.twi = new AVRTWI(cpu, twiConfig, CPU_HZ));
    twi.eventHandler = {
      start: () => this.play(this.startI2c()),
      stop: () => this.play(this.stopI2c()),
      connectToSlave: (address, writing) =>
        this.play(this.sendI2c((address << 1) | (writing ? 0 : 1), (ack) => twi.completeConnect(ack))),
      writeByte: (value) => this.play(this.sendI2c(value, (ack) => twi.completeWrite(ack))),
      readByte: (ack) => this.play(this.readI2c(ack)),
    };
    // Turning one of these ports on or off hands its pins over.
    for (const register of [spiConfig.SPCR, twiConfig.TWCR, usart0Config.UCSRB]) {
      const hook = cpu.writeHooks[register];
      cpu.writeHooks[register] = (...args) => {
        touch();
        return hook?.(...args);
      };
    }
  }

  /** Text typed into the serial monitor. */
  type(text: string): void {
    this.typed.push(...new TextEncoder().encode(text));
  }

  /** Brings it up to `io.now`, and returns how long until it next does something, in seconds. */
  step(io: ChipIO): number {
    this.io = io;
    const { cpu } = this;
    if (Number.isNaN(this.start)) this.start = io.now;
    const now = (io.now - this.start) * CPU_HZ + ROUNDING;
    this.look(now);
    const before = this.lines;
    for (const wave of this.waves.filter((w) => w.at <= now)) {
      const next = wave.steps.next();
      if (next.done) this.waves.splice(this.waves.indexOf(wave), 1);
      else wave.at += Math.max(1, next.value);
    }
    const due = cpu.cycles <= now && this.resume <= now;
    const ports = due && this.changed;
    if (ports) {
      this.changed = false;
      this.shown = this.portsNow();
    }
    if (ports || this.lines !== before) {
      this.show();
      // The rest of the circuit answers before the program looks at its pins again.
      if (due) this.resume = now + 1;
    } else if (due) this.run();
    const next = Math.max(
      now - ROUNDING + 1,
      Math.min(Math.max(cpu.cycles, this.resume), ...this.waves.map((w) => w.at)),
    );
    return this.start + next / CPU_HZ - io.now;
  }

  /**
   * Runs the program on from now, ahead of the circuit, as far as that can't matter: up to where it changes
   * a pin, looks at one, or one of its ports has something to do.
   */
  private run(): void {
    const { cpu, usart } = this;
    const { data } = cpu;
    if (this.typed.length && usart.rxEnable && !usart.rxBusy) usart.writeByte(this.typed.shift()!);
    const from = cpu.cycles;
    // A pin can interrupt it or clock a timer at any moment, and the next byte mustn't come before the last is read.
    const watching =
      data[EIMSK] || data[PCICR] || (data[timer0Config.TCCRB] & 7) > 5 || (data[timer1Config.TCCRB] & 7) > 5;
    const most = watching
      ? WATCHING_CYCLES
      : usart.rxEnable
        ? Math.min(AHEAD_CYCLES, this.bitCycles * 5)
        : AHEAD_CYCLES;
    const until = Math.min(from + most, ...this.waves.map((w) => w.at));
    const { looks } = this;
    this.halt = false;
    if (looks[cpu.pc] && this.readsPins()) this.noteReads();
    if (watching && this.io.now - this.noted > NOTE_EVERY) this.noteInterrupts();
    // What it looks at first is as it is now.
    do {
      // Once they're let in, and after a RETI, an interrupt waits for one more instruction. Compiled code counts on
      // it to set the two halves of its stack pointer, and it's how a program gets on however many there are.
      const waits = !cpu.interruptsEnabled || cpu.progMem[cpu.pc] === RETI;
      avrInstruction(cpu);
      if (!waits || !cpu.interruptsEnabled) cpu.tick();
    } while (!this.halt && cpu.cycles < until && !(looks[cpu.pc] && this.readsPins()));
  }

  /** Whether the next instruction reads a port's pins. */
  private readsPins(): boolean {
    return this.looks[this.cpu.pc] === 1 || PIN_REGISTERS.includes(this.pointedAt(this.cpu.progMem[this.cpu.pc]));
  }

  /** The address `code`, a load through a pointer, reads. */
  private pointedAt(code: number): number {
    const { data } = this.cpu;
    const pointer = (register: number): number => data[register] | (data[register + 1] << 8);
    // LD through X, or through Y or Z with an offset; the ones that count down first.
    return (code & 0xfe0c) === 0x900c
      ? pointer(26) - ((code & 3) === 2 ? 1 : 0)
      : (code & 0xfe00) === 0x9000
        ? pointer(code & 8 ? 28 : 30) - ((code & 3) === 2 ? 1 : 0)
        : pointer(code & 8 ? 28 : 30) + ((code & 7) | ((code >> 7) & 0x18) | ((code >> 8) & 0x20));
  }

  /**
   * Notes whether anything holds the pins the next instruction reads. It takes a port whole, so which pins the
   * program is after shows in what it picks out of it next, as digitalRead does; if that isn't plain, none are.
   */
  private noteReads(): void {
    const { pc, progMem, data } = this.cpu;
    const code = progMem[pc];
    let address: number;
    let mask: number;
    if ((code & 0xfd00) === 0x9900) {
      address = ((code >> 3) & 31) + 0x20;
      mask = 1 << (code & 7);
    } else {
      const whole = (code & 0xfe0f) === 0x9000;
      address = whole
        ? progMem[pc + 1]
        : (code & 0xf800) === 0xb000
          ? (((code >> 5) & 0x30) | (code & 15)) + 0x20
          : this.pointedAt(code);
      mask = picks(progMem[pc + (whole ? 2 : 1)], (code >> 4) & 31, data);
    }
    this.note(PIN_REGISTERS.indexOf(address), mask);
  }

  /** The same for the pins that can interrupt it, which it's always looking at. */
  private noteInterrupts(): void {
    const { data } = this.cpu;
    this.noted = this.io.now;
    this.note(2, (data[EIMSK] & 3) << 2);
    PCMSK.forEach((mask, port) => bitAt(data[PCICR], port) && this.note(port, data[mask]));
  }

  /** `port` is 0 for B, 1 for C and 2 for D. */
  private note(port: number, mask: number): void {
    const { io, open } = this;
    for (const p of this.pins.ports)
      if (p.port === 'bcd'[port] && bitAt(mask, p.bit)) open.note(p.pin, io.volts(p.pin), io.now);
  }

  /** Reads the circuit into the ports. */
  private look(now: number): void {
    const { io, levels } = this;
    this.pins.ports.forEach(({ port, bit, pin }, i) => {
      const level = io.get(pin);
      if (levels[i] === level) return;
      levels[i] = level;
      this.ports[port].setPin(bit, level === 1);
      if (pin === this.pinOf.rx && !level && !this.receiving && this.usart.rxEnable) {
        this.receiving = true;
        this.waves.push({ at: now, steps: this.readSerial() });
      }
    });
  }

  /** What the program has its pins doing. */
  private portsNow(): Shown {
    const { cpu, usart } = this;
    const out = (bit: number): boolean => !!(cpu.data[portBConfig.DDR] & (1 << bit));
    const control = cpu.data[spiConfig.SPCR];
    const spi = !!(control & 0x40) && this.spi.isMaster;
    return {
      states: this.pins.ports.map(({ port, bit }) => this.ports[port].pinState(bit)),
      tx: usart.txEnable,
      rx: usart.rxEnable,
      miso: spi,
      mosi: spi && out(3),
      sck: spi && out(5),
      idle: bitAt(control, 3),
      i2c: !!(cpu.data[twiConfig.TWCR] & 0x04),
    };
  }

  /** Puts that, and what the ports' hardware is sending, on the circuit. */
  private show(): void {
    const { io, line, pinOf, shown } = this;
    if (!shown) return;
    this.pins.ports.forEach(({ pin }, i) => {
      const state = shown.states[i];
      io.set(pin, state === PinState.Low ? 0 : state === PinState.High ? 1 : null);
      // The Nano's USB chip holds RX high when it has nothing to say.
      io.pull?.(pin, state === PinState.InputPullUp || pin === pinOf.rx);
    });
    if (shown.tx) io.set(pinOf.tx, line.tx);
    if (shown.rx) io.set(pinOf.rx, null);
    if (shown.mosi) io.set(pinOf.mosi, line.mosi);
    if (shown.sck) io.set(pinOf.sck, this.spiActive ? line.sck : shown.idle);
    if (shown.miso) io.set(pinOf.miso, null);
    if (shown.i2c) {
      // Open drain: it only ever pulls low.
      io.set(pinOf.sda, line.sda ? null : 0);
      io.set(pinOf.scl, line.scl ? null : 0);
    }
  }

  /** What the ports' hardware is sending, as one number, to tell when it changes. */
  private get lines(): number {
    const { tx, sck, mosi, sda, scl } = this.line;
    return tx | (sck << 1) | (mosi << 2) | (sda << 3) | (scl << 4) | (this.spiActive ? 32 : 0);
  }

  private play(steps: Wave): void {
    this.waves.push({ at: this.cpu.cycles, steps });
    this.halt = true;
  }

  private get bitCycles(): number {
    const { UBRRH, UBRRL, UCSRA } = usart0Config;
    const { data } = this.cpu;
    // Bit 1 of UCSRA is double speed.
    return (data[UCSRA] & 2 ? 8 : 16) * (((data[UBRRH] << 8) | data[UBRRL]) + 1);
  }

  private *sendSerial(value: number): Wave {
    const { line, usart, bitCycles } = this;
    const bits = Math.min(8, usart.bitsPerChar);
    line.tx = 0;
    yield bitCycles;
    let parity: 0 | 1 = usart.parityOdd ? 1 : 0;
    for (let i = 0; i < bits; i++) {
      line.tx = bitAt(value, i);
      parity = (parity ^ line.tx) as 0 | 1;
      yield bitCycles;
    }
    if (usart.parityEnabled) {
      line.tx = parity;
      yield bitCycles;
    }
    line.tx = 1;
  }

  private *readSerial(): Wave {
    const { usart, bitCycles } = this;
    yield bitCycles * 1.5;
    let value = 0;
    for (let i = 0; i < Math.min(8, usart.bitsPerChar); i++) {
      value |= this.io.get(this.pinOf.rx) << i;
      yield bitCycles;
    }
    if (usart.parityEnabled) yield bitCycles;
    this.receiving = false;
    usart.writeByte(value, true);
  }

  private spiActive = false;

  private *swapSpi(value: number): Wave {
    const { line, spi, cpu } = this;
    const control = cpu.data[spiConfig.SPCR];
    const idle = bitAt(control, 3);
    const late = bitAt(control, 2);
    const busy = (idle ^ 1) as 0 | 1;
    const half = spi.clockDivider / 2;
    const lsbFirst = spi.dataOrder === 'lsbFirst';
    let got = 0;
    this.spiActive = true;
    line.sck = idle;
    for (let i = 0; i < 8; i++) {
      const bit = lsbFirst ? i : 7 - i;
      if (late) line.sck = busy;
      line.mosi = bitAt(value, bit);
      yield half;
      got |= this.io.get(this.pinOf.miso) << bit;
      line.sck = late ? idle : busy;
      yield half;
      if (!late) line.sck = idle;
    }
    this.spiActive = false;
    spi.completeTransfer(got);
  }

  /** A quarter of an I2C clock. */
  private get quarter(): number {
    return CPU_HZ / this.twi.sclFrequency / 4;
  }

  /** Lets the clock go high, which whoever it's talking to can hold back. */
  private *clockHigh(): Wave {
    this.line.scl = 1;
    yield this.quarter;
    while (!this.io.get(this.pinOf.scl)) yield this.quarter;
  }

  private *startI2c(): Wave {
    const { line } = this;
    line.sda = 1;
    yield this.quarter;
    yield* this.clockHigh();
    line.sda = 0;
    yield this.quarter;
    line.scl = 0;
    yield this.quarter;
    this.twi.completeStart();
  }

  private *stopI2c(): Wave {
    this.line.sda = 0;
    yield this.quarter;
    yield* this.clockHigh();
    this.line.sda = 1;
    yield this.quarter;
    this.twi.completeStop();
  }

  /** One bit out, and the bit that was on the wire while the clock was high. */
  private *swapI2c(bit: 0 | 1): Generator<number, 0 | 1, void> {
    this.line.sda = bit;
    yield this.quarter;
    yield* this.clockHigh();
    const seen = this.io.get(this.pinOf.sda);
    yield this.quarter;
    this.line.scl = 0;
    yield this.quarter;
    return seen;
  }

  private *sendI2c(value: number, done: (ack: boolean) => void): Wave {
    for (let i = 7; i >= 0; i--) yield* this.swapI2c(bitAt(value, i));
    done(!(yield* this.swapI2c(1)));
  }

  private *readI2c(ack: boolean): Wave {
    let value = 0;
    for (let i = 7; i >= 0; i--) value |= (yield* this.swapI2c(1)) << i;
    yield* this.swapI2c(ack ? 0 : 1);
    this.twi.completeRead(value);
  }
}
