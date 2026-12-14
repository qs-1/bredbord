// A compiled program running on an ATmega328P (avr8js), with its pins in the circuit. The processor runs a
// few microseconds ahead of the circuit, stopping wherever it changes a pin, so every edge it makes lands at
// its own moment. What its serial, SPI and I2C ports do is played out on their pins bit by bit.

import {
  adcConfig,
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

export const CPU_HZ = 16_000_000;
export const FLASH_BYTES = 32 * 1024;
export const EEPROM_BYTES = 1024;
const RAM_BYTES = 2048;
/** Serial monitor text kept. */
export const SERIAL_KEEP = 12_000;
/** The furthest the processor runs ahead of the circuit: how late it can be to see a pin change. */
const AHEAD_CYCLES = 64;

type PortName = 'b' | 'c' | 'd';
/** Which of the part's pins each port bit is on; `adc` by channel. */
export interface AvrPins {
  ports: readonly { port: PortName; bit: number; pin: number }[];
  adc: readonly number[];
  aref: number;
}

/** Waits this many cycles, then goes on. */
type Wave = Generator<number, void, void>;

const bitAt = (value: number, bit: number): 0 | 1 => ((value >> bit) & 1) as 0 | 1;

export class AvrFirmwareRun implements AvrRun {
  readonly cpu: CPU;
  readonly ports: Record<PortName, AVRIOPort>;
  serial = '';
  txUntil = 0;

  private readonly usart: AVRUSART;
  private readonly spi: AVRSPI;
  private readonly twi: AVRTWI;
  private readonly text = new TextDecoder();
  private readonly typed: number[] = [];
  private io!: ChipIO;
  /** Circuit time at the processor's cycle 0. */
  private start = NaN;
  private wake = -Infinity;
  /** Its pins have changed and the circuit hasn't been told. */
  private changed = true;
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
    const touch = (): void => void (this.changed = true);
    for (const port of Object.values(this.ports)) port.addListener(touch);
    for (const config of [timer0Config, timer1Config, timer2Config]) new AVRTimer(cpu, config);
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
    adc.onADCRead = (input) => {
      const volts = (pin: number): number => this.io.volts(pin);
      pins.adc.forEach((pin, channel) => (adc.channelValues[channel] = volts(pin) || 0));
      adc.avcc = this.io.vcc;
      adc.aref = volts(pins.aref) > 0.5 ? volts(pins.aref) : adc.avcc;
      convert(input);
    };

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
        this.changed = true;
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
    if (Number.isNaN(this.start)) this.start = this.wake = io.now;
    // Already ahead of the circuit: something changed on a pin meanwhile.
    if (io.now < this.wake - 1e-9) {
      this.look();
      return this.wake - io.now;
    }
    for (const wave of this.waves.filter((w) => w.at <= this.cpu.cycles)) {
      const next = wave.steps.next();
      this.changed = true;
      if (next.done) this.waves.splice(this.waves.indexOf(wave), 1);
      else wave.at += Math.max(1, next.value);
    }
    if (this.changed) {
      // The rest of the circuit sees the pins before the program sees what it did about them.
      this.show();
      this.changed = false;
      this.wake = io.now + 1 / CPU_HZ;
      return this.wake - io.now;
    }
    this.look();
    if (this.typed.length && this.usart.rxEnable && !this.usart.rxBusy) this.usart.writeByte(this.typed.shift()!);
    const { cpu } = this;
    const until = cpu.cycles + AHEAD_CYCLES;
    while (!this.changed && cpu.cycles < until && !this.waves.some((w) => w.at <= cpu.cycles)) {
      avrInstruction(cpu);
      cpu.tick();
    }
    this.wake = Math.max(this.start + cpu.cycles / CPU_HZ, io.now + 1 / CPU_HZ);
    return this.wake - io.now;
  }

  /** Reads the circuit into the ports. */
  private look(): void {
    const { io } = this;
    for (const { port, bit, pin } of this.pins.ports) this.ports[port].setPin(bit, io.get(pin) === 1);
    if (!this.receiving && this.usart.rxEnable && io.fell(this.pinOf.rx)) {
      this.receiving = true;
      this.play(this.readSerial());
    }
  }

  /** Puts the ports on the circuit. */
  private show(): void {
    const { io, line, pinOf } = this;
    const on = this.cpu.data;
    for (const { port, bit, pin } of this.pins.ports) {
      const state = this.ports[port].pinState(bit);
      io.set(pin, state === PinState.Low ? 0 : state === PinState.High ? 1 : null);
      // The Nano's USB chip holds RX high when it has nothing to say.
      io.pull?.(pin, state === PinState.InputPullUp || pin === pinOf.rx);
    }
    if (this.usart.txEnable) io.set(pinOf.tx, line.tx);
    if (this.usart.rxEnable) io.set(pinOf.rx, null);
    if (on[spiConfig.SPCR] & 0x40 && this.spi.isMaster) {
      const out = (bit: number): boolean => !!(on[portBConfig.DDR] & (1 << bit));
      if (out(3)) io.set(pinOf.mosi, line.mosi);
      if (out(5)) io.set(pinOf.sck, this.spiActive ? line.sck : bitAt(on[spiConfig.SPCR], 3));
      io.set(pinOf.miso, null);
    }
    if (on[twiConfig.TWCR] & 0x04) {
      // Open drain: it only ever pulls low.
      io.set(pinOf.sda, line.sda ? null : 0);
      io.set(pinOf.scl, line.scl ? null : 0);
    }
  }

  private play(steps: Wave): void {
    this.waves.push({ at: this.cpu.cycles, steps });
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
