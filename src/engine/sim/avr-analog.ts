// The ATmega328P's analog side: the converter behind analogRead and the comparator on D6 and D7. avr8js has a
// converter, but one that only does single reads and forgets its flags when its register is written.

import type { CPU } from 'avr8js';

const ACSR = 0x50;
const [ADCL, ADCH, ADCSRA, ADCSRB, ADMUX] = [0x78, 0x79, 0x7a, 0x7b, 0x7c];

/** ADCSRA: on, start, start by itself, done, interrupt; the clock it runs on is in the lowest three. */
const [ADEN, ADSC, ADATE, ADIF, ADIE] = [0x80, 0x40, 0x20, 0x10, 0x08];
/** Conversions in its own clocks: the first since it was turned on, one asked for, and one something started. */
const CLOCKS = { first: 25, asked: 13, started: 13.5 };
/** Clocks from the start of one until it has taken the voltage. */
const HOLD = { first: 13.5, asked: 1.5, started: 2 };
const BANDGAP = 1.1;
/** What its thermometer gives at 25 °C, as the usual sketches for it have it. */
const TEMPERATURE = 0.378;

/** What can start a conversion, by ADTS in ADCSRB: the flag of each, by its register and bit. 0 is going on for ever. */
const STARTERS: readonly (readonly [register: number, mask: number] | null)[] = [
  null,
  [ACSR, 0x10],
  [0x3c, 0x01],
  [0x35, 0x02],
  [0x35, 0x01],
  [0x36, 0x04],
  [0x36, 0x01],
  [0x36, 0x20],
];

export interface AnalogPins {
  /** Volts on channel 0–7, once the circuit has got to where the program is. */
  volts(channel: number): number;
  avcc(): number;
  aref(): number;
  /** Carries out `steps`, which wait by yielding cycles, from cycle `at` on, in step with the circuit. */
  play(steps: Generator<number, void, void>, at: number): void;
}

export class Adc {
  private readonly interrupt = {
    address: 0x2a,
    flagRegister: ADCSRA,
    flagMask: ADIF,
    enableRegister: ADCSRA,
    enableMask: ADIE,
  };
  /** The conversion under way; another number for each. */
  private under = 0;
  private count = 0;
  /** It has done one since it was turned on. */
  private warm = false;
  /** ADCL has been read and ADCH hasn't: what's in them stays till it has. */
  private locked = false;

  constructor(
    private readonly cpu: CPU,
    private readonly pins: AnalogPins,
  ) {
    const { data } = cpu;
    cpu.writeHooks[ADCSRA] = (value, was) => {
      if (!(value & ADEN)) {
        this.under = 0;
        this.warm = false;
      }
      // Writing a 1 to the flag clears it, and a 0 leaves it; it's busy for as long as it's busy.
      data[ADCSRA] = (value & ~(ADIF | ADSC)) | (this.under ? ADSC : 0) | (value & ADIF ? 0 : was & ADIF);
      if (value & ADIF) cpu.clearInterrupt(this.interrupt);
      cpu.updateInterruptEnable(this.interrupt, value);
      if (value & ADSC && value & ADEN && !this.under) this.start(cpu.cycles, 'asked');
      return true;
    };
    cpu.readHooks[ADCL] = () => {
      this.locked = true;
      return data[ADCL];
    };
    cpu.readHooks[ADCH] = () => {
      this.locked = false;
      return data[ADCH];
    };
    const flag = cpu.setInterruptFlag.bind(cpu);
    cpu.setInterruptFlag = (interrupt) => {
      const { flagRegister, flagMask } = interrupt;
      const was = data[flagRegister] & flagMask;
      flag(interrupt);
      if (was || !this.waits) return;
      const starter = STARTERS[data[ADCSRB] & 7];
      if (starter && starter[0] === flagRegister && starter[1] === flagMask) this.start(cpu.cycles, 'started');
    };
  }

  /** Whether something other than the program can start it. */
  private get waits(): boolean {
    return (this.cpu.data[ADCSRA] & (ADEN | ADATE)) === (ADEN | ADATE) && !this.under;
  }

  private get clock(): number {
    return 1 << Math.max(1, this.cpu.data[ADCSRA] & 7);
  }

  private start(at: number, how: 'asked' | 'started'): void {
    const { cpu, clock } = this;
    const kind = this.warm ? how : 'first';
    this.warm = true;
    const mine = (this.under = ++this.count);
    cpu.data[ADCSRA] |= ADSC;
    // Which pin, and against what, is settled as it starts.
    const mux = cpu.data[ADMUX];
    const done = at + CLOCKS[kind] * clock;
    const self = this;
    function* steps(): Generator<number, void, void> {
      yield HOLD[kind] * clock;
      if (self.under !== mine) return;
      const value = self.sample(mux);
      cpu.addClockEvent(() => {
        if (self.under === mine) self.finish(value, done);
      }, done - cpu.cycles);
    }
    this.pins.play(steps(), at);
  }

  private sample(mux: number): number {
    const channel = mux & 15;
    const volts = channel < 8 ? this.pins.volts(channel) : channel === 8 ? TEMPERATURE : channel === 14 ? BANDGAP : 0;
    const against = [this.pins.aref(), this.pins.avcc(), this.pins.avcc(), BANDGAP][mux >> 6];
    return Math.max(0, Math.min(1023, Math.floor((volts / against) * 1024)));
  }

  private finish(value: number, at: number): void {
    const { cpu } = this;
    const { data } = cpu;
    this.under = 0;
    data[ADCSRA] &= ~ADSC;
    if (!this.locked) {
      const out = data[ADMUX] & 0x20 ? value << 6 : value;
      data[ADCL] = out & 0xff;
      data[ADCH] = out >> 8;
    }
    // Left to go on by itself, the next one starts as this one ends.
    const again = data[ADCSRA] & ADATE && !(data[ADCSRB] & 7);
    cpu.setInterruptFlag(this.interrupt);
    if (again) this.start(at, 'asked');
  }

  /** Whether a change on D2 may start it, so the program can't run on ahead of the circuit. */
  get watchesD2(): boolean {
    return this.waits && (this.cpu.data[ADCSRB] & 7) === 2;
  }
}

/** ACSR: off, against 1.1 V instead of D6, what it says, changed, interrupt, timer 1 too; and at which changes. */
const [ACD, ACBG, ACO, ACI, ACIE, ACIC, ACIS] = [0x80, 0x40, 0x20, 0x10, 0x08, 0x04, 0x03];
const ACME = 0x40;

/** Says which of two voltages is higher: D6 (or 1.1 V) against D7 (or an analog pin). */
export class Comparator {
  private readonly interrupt = {
    address: 0x2e,
    flagRegister: ACSR,
    flagMask: ACI,
    enableRegister: ACSR,
    enableMask: ACIE,
  };
  /** The program has something to do with it; till then nobody works it out. */
  used: boolean;

  /** `asks`: the program reads its register somewhere. `captured`: it changed, and timer 1 is to note when. */
  constructor(
    private readonly cpu: CPU,
    asks: boolean,
    private readonly captured: () => void,
  ) {
    this.used = asks;
    const { data } = cpu;
    cpu.writeHooks[ACSR] = (value, was) => {
      this.used = true;
      data[ACSR] = (value & ~(ACO | ACI)) | (was & ACO) | (value & ACI ? 0 : was & ACI);
      if (value & ACI) cpu.clearInterrupt(this.interrupt);
      cpu.updateInterruptEnable(this.interrupt, value);
      return true;
    };
  }

  /** Its − side is this analog channel, or null for D7. */
  get channel(): number | null {
    const { data } = this.cpu;
    return data[ADCSRB] & ACME && !(data[ADCSRA] & ADEN) ? data[ADMUX] & 7 : null;
  }

  /** The 1.1 V it has inside, if that's its + side. */
  get reference(): number | null {
    return this.cpu.data[ACSR] & ACBG ? BANDGAP : null;
  }

  get on(): boolean {
    return this.used && !(this.cpu.data[ACSR] & ACD);
  }

  /** Whether the program is to hear of a change as it happens. */
  get watching(): boolean {
    return this.on && !!(this.cpu.data[ACSR] & (ACIE | ACIC));
  }

  /** The voltages on its two sides are now these. */
  see(plus: number, minus: number): void {
    const { cpu, interrupt } = this;
    const { data } = cpu;
    const higher = plus > minus;
    if (higher === !!(data[ACSR] & ACO)) return;
    data[ACSR] ^= ACO;
    const at = data[ACSR] & ACIS;
    // 0 is any change, 2 falling and 3 rising.
    if (at !== 0 && (at === 3) !== higher) return;
    cpu.setInterruptFlag(interrupt);
    if (data[ACSR] & ACIC) this.captured();
  }
}
