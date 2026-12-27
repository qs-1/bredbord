// A compiled program running on an ATmega328P (avr8js), with its pins in the circuit. The processor runs a
// few microseconds ahead of the circuit, stopping wherever it changes a pin, so every edge it makes lands at
// its own moment. What its serial, SPI and I2C ports do is played out on their pins bit by bit.

import {
  AVRClock,
  AVREEPROM,
  AVRIOPort,
  AVRSPI,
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
import { SERIAL_KEEP } from '../circuit';
import { Adc, Comparator } from './avr-analog';
import { AvrJit, tick } from './avr-jit';
import { I2cSlave, SpiSlave } from './avr-slave';
import { avrTimer, type AvrTimer } from './avr-timer';
import { LIGHT_TIME, type AvrRun, type BusLink, type ChipIO, type I2cBus } from './chips';
import type { I2cDevice } from './i2c';
import { openVolts } from './open-pin';
import { OpenReads } from './reads';

export const CPU_HZ = 16_000_000;
export const FLASH_BYTES = 32 * 1024;
export const EEPROM_BYTES = 1024;
const RAM_BYTES = 2048;
/** The furthest the processor runs ahead of the circuit: a millisecond. */
const AHEAD_CYCLES = 16_000;
/** How many times in that the circuit is shown a pin with nothing on it change: more than PWM or a tone needs. */
const BARE_SHOWN = 64;
/** Circuit time is in seconds, so a cycle's moment comes out a hair off. */
const ROUNDING = 0.02;
/** What a reset leaves: PINB to PIND, which writing to would flip, and UDR, which would send it; why it was reset; the watchdog; the stack pointer. */
const KEPT_ON_RESET = [
  portBConfig.PIN,
  portCConfig.PIN,
  portDConfig.PIN,
  usart0Config.UDR,
  0x54,
  watchdogConfig.WDTCSR,
  0x5d,
  0x5e,
];
/** Sleep modes in SMCR where the timers' clock goes on: idle, and the one for quiet ADC readings. */
const SMCR = 0x53;
const CLOCK_RUNS = [0, 1];
/** The analog comparator's register, which says which of two pins is higher, and timer 1's for when a pin changed. */
const ACSR = 0x50;
const ICR1 = [0x86, 0x87];
const TIFR1 = 0x36;
/** Registers: PINB, PINC and PIND, and after them ACSR, which goes by the pins too; which pins can interrupt. */
const PIN_REGISTERS = [portBConfig.PIN, portCConfig.PIN, portDConfig.PIN, ACSR];
const EIFR = 0x3c;
const EIMSK = 0x3d;
const EICRA = 0x69;
/** Bit 6 of TCCR1B: timer 1 catches D8 going high, not low. */
const ICES1 = 0x40;
const PCICR = 0x68;
/** Which of ports B, C and D's pins interrupt it on a change, a register for each. */
const PCMSK = [0x6b, 0x6c, 0x6d];
/** How often it's noted whether anything holds the pins it looks at, seconds. */
const NOTE_EVERY = 1e-3;
/**
 * How far it may run on past the circuit while its I2C or SPI port listens to another chip, cycles. The port itself
 * is never late, only the program in hearing of a byte, by less than an interrupt often is; and with nobody talking
 * yet, it's nine clocks at best before there's anything to hear.
 */
const LISTENING = { i2c: { quiet: 320, called: 64 }, spi: { quiet: 64, called: 16 } };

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

type PortName = 'b' | 'c' | 'd';
const DDR: Record<PortName, number> = { b: portBConfig.DDR, c: portCConfig.DDR, d: portDConfig.DDR };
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

const bitAt = (value: number, bit: number): 0 | 1 => ((value >> bit) & 1) as 0 | 1;

/** A pin whose changes something is told of as they come: `at` is its place among the pins. */
interface Wire {
  port: PortName;
  bit: number;
  pin: number;
  at: number;
  link: BusLink;
  level: 0 | 1;
}
const noWires = (): Record<PortName, (Wire | undefined)[]> => ({ b: [], c: [], d: [] });

/** What a pin like that comes to on a wire nothing else drives. */
const levelOf = (state: PinState): 0 | 1 => (state === PinState.High || state === PinState.InputPullUp ? 1 : 0);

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
  rxUntil = 0;
  readonly open = new OpenReads();
  /** Circuit time the pins that can interrupt it were last noted. */
  private noted = -Infinity;

  private readonly usart: AVRUSART;
  private readonly spi: AVRSPI;
  private readonly twi: AVRTWI;
  private readonly text = new TextDecoder();
  private readonly typed: number[] = [];
  private io!: ChipIO;
  private links: readonly BusLink[] | undefined;
  /** Pins on a wire that's handed over (see `BusLink`), and the level each was last said to be at. */
  private wires: Wire[] = [];
  /** Those by port and bit. */
  private wireOn = noWires();
  /** Changes on pins with nothing on them the circuit has been shown since cycle `since`; and whether one hasn't been. */
  private readonly bare = { since: 0, shown: 0, kept: false };
  /** Circuit time at the processor's cycle 0. */
  private start = NaN;
  /** The program waits for this cycle: the circuit is still to answer its last change. */
  private resume = 0;
  /** It has changed its pins, at this cycle, and the circuit hasn't been told. */
  private changed: number | null = 0;
  /** Something has happened that the circuit is to hear of before the program goes on. */
  private halt = false;
  private shown: Shown | null = null;
  private readonly levels: number[] = [];
  private readonly looks: Uint8Array;
  private readonly jit: AvrJit;
  private readonly timers: AvrTimer[];
  private readonly adc: Adc;
  private readonly comparator: Comparator;
  private readonly i2cSlave: I2cSlave;
  private readonly spiSlave: SpiSlave;
  /** The program has its I2C port run a transfer: what's on the wires is its own. */
  private mastering = false;
  /** The program reads somewhere when timer 1 caught a pin changing. */
  private readonly asksWhen: boolean;
  /** Or looks at timer 1's flags, one of which says whether it did. */
  private readonly asksWhether: boolean;
  /** Asleep: what starts its timers again, if they've stopped. */
  private asleep: (() => void)[] | null = null;
  /** For each instruction that reads pins, the cycle it was last noted what holds them. */
  private readonly lookedAt = new Map<number, number>();
  private waves: { at: number; steps: Wave }[] = [];
  /** What the ports' own hardware puts on its pins. */
  private line = { tx: 1 as 0 | 1, sck: 0 as 0 | 1, mosi: 0 as 0 | 1, sda: 1 as 0 | 1, scl: 1 as 0 | 1 };
  private receiving = false;
  private readonly pinOf: Record<
    'rx' | 'tx' | 'sck' | 'mosi' | 'miso' | 'ss' | 'sda' | 'scl' | 'icp' | 'int0' | 'int1' | 'ain0' | 'ain1',
    number
  >;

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
    this.jit = new AvrJit(cpu, this.looks, () => this.sleep());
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
      ss: at('b', 2),
      sda: at('c', 4),
      scl: at('c', 5),
      icp: at('b', 0),
      int0: at('d', 2),
      int1: at('d', 3),
      ain0: at('d', 6),
      ain1: at('d', 7),
    };
    const touch = (): void => {
      this.changed = Math.min(this.changed ?? Infinity, this.moment);
      this.halt = true;
    };
    for (const name of ['b', 'c', 'd'] as const)
      this.ports[name].addListener((now, was) => {
        if (!this.hand(name, now ^ was)) touch();
      });
    this.timers = [timer0Config, timer1Config, timer2Config].map((config) => avrTimer(cpu, config));
    new AVRWatchdog(cpu, watchdogConfig, new AVRClock(cpu, CPU_HZ, clockConfig));
    // A reset by the watchdog puts every peripheral back as it was at power-on, which avr8js leaves to us: only the
    // register that says why it was reset keeps what it holds, and memory.
    const reset = cpu.reset.bind(cpu);
    cpu.reset = () => {
      reset();
      this.awake();
      for (let register = 0x20; register < 0x100; register++)
        if (!KEPT_ON_RESET.includes(register)) cpu.writeData(register, 0);
      this.waves = [];
      this.i2cSlave.reset();
      this.handing = this.receiving = this.mastering = false;
      this.called = [];
      Object.assign(this.line, { tx: 1, sck: 0, mosi: 0, sda: 1, scl: 1 });
      touch();
    };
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

    this.adc = new Adc(cpu, {
      volts: (channel) => {
        const { io } = this;
        const pin = pins.adc[channel];
        const volts = io.volts(pin);
        // Reading a pin that has nothing on it is how a sketch gets a random number, so that's no mistake.
        if (io.connected?.(pin, 'parts')) this.open.note(pin, volts, io.now);
        return Number.isNaN(volts) ? openVolts(channel, io.now, io.vcc) : volts;
      },
      avcc: () => this.io.vcc,
      aref: () => (this.io.volts(pins.aref) > 0.5 ? this.io.volts(pins.aref) : this.io.vcc),
      // The voltage is taken once the circuit has got to where the program is.
      play: (steps, at) => this.play(steps, at),
    });
    const loads = (registers: readonly number[]): boolean =>
      words.some((code, i) => (code & 0xfe0f) === 0x9000 && registers.includes(words[i + 1]));
    this.asksWhen = loads(ICR1);
    // IN; SBIC and SBIS; LDS.
    this.asksWhether =
      loads([TIFR1]) ||
      words.some(
        (code) =>
          ((code & 0xf800) === 0xb000 && (((code >> 5) & 0x30) | (code & 15)) + 0x20 === TIFR1) ||
          ((code & 0xfd00) === 0x9900 && ((code >> 3) & 31) + 0x20 === TIFR1),
      );
    // An IN from ACSR, or an LDS.
    const looksAtAcsr = words.some((code) => (code & 0xfe0f) === 0xb600) || loads([ACSR]);
    this.comparator = new Comparator(cpu, looksAtAcsr, () =>
      this.timers[1].capture((this.io.now - this.start) * CPU_HZ),
    );

    this.usart = new AVRUSART(cpu, usart0Config, CPU_HZ);
    this.usart.onByteTransmit = (value) => {
      const text = this.serial + this.text.decode(Uint8Array.of(value), { stream: true });
      this.serial = text.length > SERIAL_KEEP ? text.slice(-SERIAL_KEEP) : text;
      this.txUntil = this.io.now + LIGHT_TIME;
      this.play(this.sendSerial(value));
    };
    // Of the port's register for how it's doing, most is only its own to write: avr8js forgets there that it's ready for
    // a byte, and a sketch that calls Serial.begin again waits for that for ever.
    const doing = cpu.writeHooks[usart0Config.UCSRA];
    cpu.writeHooks[usart0Config.UCSRA] = (value, was, ...rest) => {
      const done = doing(value, was, ...rest);
      cpu.data[usart0Config.UCSRA] |= was & 0xfc & ~(value & 0x40);
      return done;
    };
    this.spi = new AVRSPI(cpu, spiConfig, CPU_HZ);
    this.spiSlave = new SpiSlave(cpu, (byte) => this.spi.completeTransfer(byte));
    this.spi.onByte = (value) => {
      if (this.spi.isMaster) {
        if (!this.handSpi(value)) this.play(this.swapSpi(value));
        return;
      }
      // It goes out when whoever has the clock asks for it.
      if (!this.spiSlave.load(value)) cpu.data[spiConfig.SPSR] |= 0x40;
      (this.spi as unknown as { transmissionActive: boolean }).transmissionActive = false;
      touch();
    };
    const twi = (this.twi = new AVRTWI(cpu, twiConfig, CPU_HZ));
    this.i2cSlave = new I2cSlave(
      cpu,
      (status) => (twi as unknown as { updateStatus(status: number): void }).updateStatus(status),
      (act) => {
        function* soon(): Wave {
          yield 8;
          act();
        }
        this.play(soon());
      },
    );
    twi.eventHandler = {
      start: () => {
        if (!this.handStart()) this.play(this.startI2c());
      },
      stop: () => {
        if (!this.handing) return this.play(this.stopI2c());
        this.hangUp();
        this.handing = this.mastering = false;
        this.after(4 * this.quarter, () => twi.completeStop());
      },
      connectToSlave: (address, writing) => {
        const byte = (address << 1) | (writing ? 0 : 1);
        if (!this.handing) return this.play(this.sendI2c(byte, (ack) => twi.completeConnect(ack)));
        this.called =
          this.quietBus?.ports().flatMap(({ device }) => (device.hears(address, this.time) ? [device] : [])) ?? [];
        for (const device of this.called) device.begin?.(!writing, this.time);
        this.handed(byte, () => twi.completeConnect(this.called.length > 0));
      },
      writeByte: (value) => {
        if (!this.handing) return this.play(this.sendI2c(value, (ack) => twi.completeWrite(ack)));
        const acks = this.called.map((device) => device.write(value, this.time));
        this.handed(value, () => twi.completeWrite(acks.includes(true)));
      },
      readByte: (ack) => {
        if (!this.handing) return this.play(this.readI2c(ack));
        const value = this.called.reduce((all, device) => all & device.read(this.time), 0xff);
        this.handed(value, () => twi.completeRead(value));
      },
    };
    // Turning one of these ports on or off hands its pins over: SPE, MSTR and CPOL; TWEN; RXEN and TXEN.
    for (const [register, bits] of [
      [spiConfig.SPCR, 0x58],
      [twiConfig.TWCR, 0x04],
      [usart0Config.UCSRB, 0x18],
    ]) {
      const hook = cpu.writeHooks[register];
      cpu.writeHooks[register] = (value, was, ...rest) => {
        if ((value ^ was) & bits) touch();
        return hook?.(value, was, ...rest);
      };
    }
    const control = cpu.writeHooks[twiConfig.TWCR];
    cpu.writeHooks[twiConfig.TWCR] = (value, ...rest) => {
      const done = control(value, ...rest);
      if (value & 0x80 && this.i2cSlave.engaged) this.i2cSlave.go(value);
      return done;
    };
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
    if (io.links !== this.links) this.rewire();
    const now = (io.now - this.start) * CPU_HZ + ROUNDING;
    const before = this.lines;
    this.look(now);
    for (const wave of this.waves.filter((w) => w.at <= now)) {
      const next = wave.steps.next();
      if (next.done) this.waves.splice(this.waves.indexOf(wave), 1);
      else wave.at += Math.max(1, next.value);
    }
    const due = cpu.cycles <= now && this.resume <= now;
    const ports = this.changed !== null && this.changed <= now && this.resume <= now;
    if (ports) {
      this.changed = null;
      this.shown = this.portsNow();
    }
    if (ports || this.lines !== before) {
      this.show();
      // The rest of the circuit answers before the program looks at its pins again.
      if (ports || due) this.resume = now + 1;
    } else if (due) this.run();
    const next = Math.max(
      now - ROUNDING + 1,
      Math.min(Math.max(this.changed ?? cpu.cycles, this.resume), ...this.waves.map((w) => w.at)),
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
    if (this.typed.length && usart.rxEnable && !usart.rxBusy) {
      usart.writeByte(this.typed.shift()!);
      this.rxUntil = this.io.now + LIGHT_TIME;
    }
    const from = cpu.cycles;
    // Until the next thing due in the circuit its pins stay as they are, but for what it does to them itself, and
    // it stops at that.
    const next = this.io.horizon ? (this.io.horizon() - this.start) * CPU_HZ : from;
    // A pin can interrupt it or clock a timer at any moment, and the next byte mustn't come before the last is read.
    const watching =
      data[EIMSK] ||
      data[PCICR] ||
      (data[timer0Config.TCCRB] & 7) > 5 ||
      (data[timer1Config.TCCRB] & 7) > 5 ||
      this.catching ||
      this.comparator.watching ||
      this.adc.watchesD2;
    const { spiSlave, i2cSlave } = this;
    const listening = spiSlave.on
      ? LISTENING.spi[spiSlave.miso === null ? 'quiet' : 'called']
      : i2cSlave.listening
        ? LISTENING.i2c[i2cSlave.engaged ? 'called' : 'quiet']
        : 0;
    const hearing = usart.rxEnable && (this.typed.length > 0 || this.receiving || usart.rxBusy);
    // Another chip can start sending at any moment, and its first byte has to find the program there to take it.
    const called = usart.rxEnable && !hearing && this.io.connected?.(this.pinOf.rx, 'parts');
    const until = Math.min(
      from + AHEAD_CYCLES,
      hearing ? from + this.bitCycles * 5 : called ? Math.max(from, next) + this.bitCycles * 9 : Infinity,
      watching || listening ? Math.max(from + (watching ? 1 : listening), next) : Infinity,
      ...this.waves.map((w) => w.at),
    );
    const { looks, lookedAt } = this;
    this.halt = false;
    if (this.asleep) {
      if (watching && this.io.now - this.noted > NOTE_EVERY) this.noteInterrupts();
      return this.doze(until);
    }
    if (looks[cpu.pc] && this.readsPins()) {
      this.noteReads();
      lookedAt.set(cpu.pc, from);
    }
    if (watching && this.io.now - this.noted > NOTE_EVERY) this.noteInterrupts();
    // What it looks at first is as it is now.
    this.jit.run(until, () => {
      if (this.halt) return true;
      if (!looks[cpu.pc] || !this.readsPins()) return false;
      return cpu.cycles >= next || !(cpu.cycles - lookedAt.get(cpu.pc)! < NOTE_EVERY * CPU_HZ);
    });
    // The circuit has only to know where it left a wire it handed over.
    const { shown } = this;
    if (this.bare.kept || this.wires.some((w) => !w.link.bare)) {
      if (this.wires.some((w) => shown && !this.lineOn(w) && levelOf(shown.states[w.at]) !== w.level))
        this.changed ??= cpu.cycles;
      this.bare.kept = false;
    }
  }

  /** The cycle its pins are changing at: an instruction changes them as it ends, a timer in the middle of one. */
  private get moment(): number {
    return this.timers?.find((t) => t.moment !== null)?.moment ?? this.cpu.cycles;
  }

  /** Which of the part's pins a port's bit is on, by its place among them. */
  private at(port: PortName, bit: number): number {
    return this.pins.ports.findIndex((p) => p.port === port && p.bit === bit);
  }

  /** The circuit has been put together again, or somebody has started or stopped looking at a wire. */
  private rewire(): void {
    const { links = [] } = this.io;
    this.links = this.io.links;
    const had = this.wires;
    this.wires = links.flatMap((link) => {
      const on = link.mode === 'wire' && this.pins.ports.find((p) => p.pin === link.data);
      if (!on) return [];
      const { port, bit, pin } = on;
      return [{ port, bit, pin, at: this.at(port, bit), link, level: levelOf(this.ports[port].pinState(bit)) }];
    });
    this.wireOn = noWires();
    for (const wire of this.wires) this.wireOn[wire.port][wire.bit] = wire;
    // The circuit is still to be shown the change it has stopped at, and whoever reads the wire won't look there.
    for (const { port, bit, link, level } of this.wires)
      if (!had.some((w) => w.port === port && w.bit === bit))
        link.deliver(level, 0, 1, Math.max(this.io.now, this.start + (this.changed ?? 0) / CPU_HZ));
    // What went by on a wire it had handed over the circuit doesn't know of.
    if (had.length) this.changed ??= this.cpu.cycles;
  }

  /**
   * Pins `moved` of a port have changed: says so on those whose wire is handed over. True if that's all of them,
   * so there's nothing for the circuit to answer.
   */
  private hand(port: PortName, moved: number): boolean {
    let rest = moved;
    for (let left = moved; left; left &= left - 1) {
      const bit = 31 - Math.clz32(left & -left);
      const wire = this.wireOn[port][bit];
      if (!wire) continue;
      const line = this.lineOn(wire);
      if (!line) this.tell(wire, levelOf(this.ports[port].pinState(bit)), this.start + this.moment / CPU_HZ);
      if (!wire.link.bare || (!line && this.keeps(wire))) rest &= ~(1 << bit);
    }
    return moved !== 0 && !rest;
  }

  /**
   * Whether the circuit needn't be shown this change of a pin with nothing on it. It's shown them all till there are
   * more than anybody could follow, as when a sketch sends colours to a pin no strip is on.
   */
  private keeps({ port, bit, pin }: Wire): boolean {
    const { bare, cpu, pinOf } = this;
    const { data } = cpu;
    if (cpu.cycles - bare.since > AHEAD_CYCLES) Object.assign(bare, { since: cpu.cycles, shown: 0 });
    if (++bare.shown <= BARE_SHOWN || !(data[DDR[port]] & (1 << bit))) return false;
    // Some of what's in the chip goes by the voltage on its pins, even one it drives itself.
    if (
      this.spiSlave.on ||
      (data[EICRA] && (pin === pinOf.int0 || pin === pinOf.int1)) ||
      (pin === pinOf.icp && (this.catching || (this.asksWhether && this.timers[1].catches))) ||
      (this.comparator.on && (pin === pinOf.ain0 || pin === pinOf.ain1))
    )
      return false;
    return (bare.kept = true);
  }

  private tell(wire: Wire, level: 0 | 1, at: number): void {
    if (level === wire.level) return;
    wire.level = level;
    wire.link.deliver(level, 0, 1, at);
  }

  /** What a port's own hardware, and not the program, has a pin on: its serial or its SPI. */
  private lineOn({ pin }: Wire): 'tx' | 'mosi' | 'sck' | null {
    const { shown, pinOf } = this;
    if (shown?.tx && pin === pinOf.tx) return 'tx';
    if (shown?.mosi && pin === pinOf.mosi) return 'mosi';
    return shown?.sck && pin === pinOf.sck ? 'sck' : null;
  }

  /** Whether timer 1 is to note when D8 changes, and the program to know. */
  private get catching(): boolean {
    return (this.asksWhen || !!(this.cpu.data[timer1Config.TIMSK] & 0x20)) && this.timers[1].catches;
  }

  private sleep(): void {
    const mode = (this.cpu.data[SMCR] >> 1) & 7;
    this.asleep = CLOCK_RUNS.includes(mode) ? [] : this.timers.map((t) => t.stop());
    this.halt = true;
  }

  private awake(): void {
    for (const start of this.asleep ?? []) start();
    this.asleep = null;
  }

  /** Asleep nothing runs till an interrupt is let in: time goes straight on to whatever is due. */
  private doze(until: number): void {
    const { cpu } = this;
    const inside = cpu as unknown as { nextClockEvent: { cycles: number } | null; nextInterrupt: number };
    while (this.asleep && cpu.cycles < until && !this.halt) {
      if (cpu.interruptsEnabled && inside.nextInterrupt >= 0) return this.awake();
      const due = inside.nextClockEvent?.cycles ?? Infinity;
      cpu.cycles = Math.max(cpu.cycles, Math.min(due, until));
      if (due > until) return;
      const { pc } = cpu;
      tick(cpu);
      if (cpu.pc !== pc) this.awake();
    }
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
      const first = levels[i] === undefined;
      levels[i] = level;
      this.ports[port].setPin(bit, level === 1);
      if (!first) this.pinMoved(pin, level === 1, now);
      if (pin === this.pinOf.rx && !level && !this.receiving && this.usart.rxEnable) {
        this.receiving = true;
        this.waves.push({ at: now, steps: this.readSerial() });
      }
    });
    const { pinOf, i2cSlave, spiSlave, comparator } = this;
    i2cSlave.step(io.get(pinOf.sda), io.get(pinOf.scl), this.mastering);
    spiSlave.step(io.get(pinOf.ss), io.get(pinOf.sck), io.get(pinOf.mosi));
    if (comparator.on) comparator.see(...this.compared());
  }

  /** Pin `pin` has gone `high` or low: what else in the chip goes by it besides the ports and their interrupts. */
  private pinMoved(pin: number, high: boolean, now: number): void {
    const { cpu, pinOf } = this;
    const { data } = cpu;
    if (pin === pinOf.icp && high === !!(data[timer1Config.TCCRB] & ICES1)) this.timers[1].capture(now);
    // The flag goes up whether or not it may interrupt; avr8js does it only when it may.
    const line = pin === pinOf.int0 ? 0 : pin === pinOf.int1 ? 1 : -1;
    if (line < 0 || bitAt(data[EIMSK], line)) return;
    const sense = (data[EICRA] >> (2 * line)) & 3;
    if (sense === 1 || (sense && (sense === 3) === high))
      cpu.setInterruptFlag({
        address: 2 + 2 * line,
        flagRegister: EIFR,
        flagMask: 1 << line,
        enableRegister: EIMSK,
        enableMask: 1 << line,
      });
  }

  /** The two voltages the analog comparator sees; an open pin counts as nothing. */
  private compared(): [plus: number, minus: number] {
    const { io, pinOf, comparator, pins } = this;
    const { channel } = comparator;
    return [
      comparator.reference ?? (io.volts(pinOf.ain0) || 0),
      io.volts(channel === null ? pinOf.ain1 : pins.adc[channel]) || 0,
    ];
  }

  crossings(pin: number): readonly number[] {
    const { comparator, pinOf, pins } = this;
    if (!this.io || !comparator.on) return [];
    const [plus, minus] = this.compared();
    const { channel } = comparator;
    if (pin === (channel === null ? pinOf.ain1 : pins.adc[channel])) return [plus];
    return pin === pinOf.ain0 && comparator.reference === null ? [minus] : [];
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
      miso: spi || (this.spiSlave.on && !out(4)),
      mosi: spi && out(3),
      sck: spi && out(5),
      idle: bitAt(control, 3),
      i2c: !!(cpu.data[twiConfig.TWCR] & 0x04),
    };
  }

  /** Puts that, and what the ports' hardware is sending, on the circuit. */
  private show(): void {
    const { io, line, pinOf, shown, i2cSlave, spiSlave } = this;
    if (!shown) return;
    this.pins.ports.forEach(({ pin }, i) => {
      const state = shown.states[i];
      io.set(pin, state === PinState.Low ? 0 : state === PinState.High ? 1 : null);
      io.pull?.(pin, state === PinState.InputPullUp);
    });
    if (shown.tx) io.set(pinOf.tx, line.tx);
    if (shown.rx) io.set(pinOf.rx, null);
    if (shown.mosi) io.set(pinOf.mosi, line.mosi);
    if (shown.sck) io.set(pinOf.sck, this.spiActive ? line.sck : shown.idle);
    if (shown.miso) io.set(pinOf.miso, null);
    else if (spiSlave.on) io.set(pinOf.miso, spiSlave.miso);
    if (shown.i2c) {
      // Open drain: it only ever pulls low.
      io.set(pinOf.sda, line.sda && i2cSlave.sda ? null : 0);
      io.set(pinOf.scl, line.scl && i2cSlave.scl ? null : 0);
    }
    for (const wire of this.wires) {
      const on = this.lineOn(wire);
      if (on) this.tell(wire, on === 'sck' && !this.spiActive ? shown.idle : line[on], io.now);
    }
  }

  /** What the ports' hardware is sending, as one number, to tell when it changes. */
  private get lines(): number {
    const { tx, sck, mosi, sda, scl } = this.line;
    const { i2cSlave, spiSlave } = this;
    return (
      tx |
      (sck << 1) |
      (mosi << 2) |
      (sda << 3) |
      (scl << 4) |
      (this.spiActive ? 32 : 0) |
      (i2cSlave.sda << 6) |
      (i2cSlave.scl << 7) |
      ((spiSlave.miso ?? 2) << 8)
    );
  }

  private play(steps: Wave, at = this.cpu.cycles): void {
    // The program can be a few cycles behind the circuit, which takes this up at its next cycle: any earlier, and what's
    // played would all come at once.
    this.waves.push({ at: Math.max(at, (this.io.now - this.start) * CPU_HZ + 1), steps });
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

  // ---- buses handed over whole: nothing else is on their wires, so only the bytes and their times count ----

  /** Circuit time where the program is. */
  private get time(): number {
    return this.start + this.cpu.cycles / CPU_HZ;
  }

  private after(cycles: number, act: () => void): void {
    this.cpu.addClockEvent(act, Math.round(cycles));
  }

  /** Gives a byte on SPI straight to the part reading it, if there's one alone on its wires, and takes its answer. */
  private handSpi(value: number): boolean {
    const { spi, pinOf, io } = this;
    const link = io.links?.find((l) => l.mode === 'serial' && l.clock === pinOf.sck && l.data === pinOf.mosi);
    // Read on SCK's rising edge, most significant bit first, which is modes 0 and 3.
    if (!link || (spi.spiMode !== 0 && spi.spiMode !== 3) || spi.dataOrder !== 'msbFirst') return false;
    const said = link.deliver(value, 0, 8, this.time);
    const got = said ?? (io.get(pinOf.miso) ? 0xff : 0);
    this.after(spi.transferCycles, () => spi.completeTransfer(got));
    return true;
  }

  /** The I2C transfer under way goes straight to the parts, and the ones it has called. */
  private handing = false;
  private called: I2cDevice[] = [];

  private get quietBus(): I2cBus | undefined {
    const { pinOf, io } = this;
    return io.i2c?.find((b) => b.sda === pinOf.sda && b.scl === pinOf.scl);
  }

  private handStart(): boolean {
    const { io, pinOf, twi } = this;
    // A bus with no pull-ups never gets anywhere, here as there.
    if (!this.handing && !(this.quietBus && !this.waves.length && io.get(pinOf.sda) && io.get(pinOf.scl))) return false;
    this.hangUp();
    this.handing = true;
    this.after(4 * this.quarter, () => twi.completeStart());
    return true;
  }

  private hangUp(): void {
    for (const device of this.called) device.end?.(this.time);
    this.called = [];
  }

  /** A byte and its ACK take nine clocks; each clock is low for half of it. */
  private handed(byte: number, done: () => void): void {
    const clock = (4 * this.quarter) / CPU_HZ;
    const bits = Array.from({ length: 9 }, (_, i) => (i < 8 ? bitAt(byte, 7 - i) : 0));
    this.quietBus?.tally(
      { rises: bits.filter((b, i) => b && !bits[i - 1]).length, low: bits.filter((b) => !b).length * clock },
      { rises: 9, low: (9 * clock) / 2 },
    );
    this.after(9 * 4 * this.quarter, done);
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
    // Another chip has the bus: it waits its turn.
    while (!this.mastering && this.i2cSlave.busy) yield this.quarter;
    this.mastering = true;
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
    this.mastering = false;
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
