// The ATmega328P's timers: avr8js's, woken only when a count matters. By itself it asks to be woken at every
// count, 250,000 times a second for the one behind millis(), and the processor can't run on past any of them.
// Between a match, the top and the bottom nothing happens but counting, which it can catch up on whenever its
// count is read.
//
// It also gets things avr8js (0.21.1) leaves out. Of the modes that count up: a timer whose top is 0 matches on
// every count, which is how GRBL starts its steps; and one past its top goes on to the end of its range. And timer 1
// notes when a pin changes (`capture`).

import { AVRTimer, type CPU } from 'avr8js';

type Config = ConstructorParameters<typeof AVRTimer>[1];

/** What's reached of avr8js's timer here. */
interface Inside {
  /** With no arguments, when the clock event it asked for has come. */
  count: (reschedule?: boolean, external?: boolean) => void;
  readonly TOP: number;
  readonly MAX: number;
  topValue: number;
  tcnt: number;
  tcntUpdated: boolean;
  updateDivider: boolean;
  countingUp: boolean;
  ocrA: number;
  ocrB: number;
  divider: number;
  lastCycle: number;
  timerMode: number;
  timerUpdated(value: number, before: number): void;
}

/** avr8js's numbers for the modes that count up and down. */
const UP_AND_DOWN = [1, 4];

/** How many counts on the next thing that matters is. */
function ahead(t: Inside): number {
  const { TOP, MAX, tcnt, ocrA, ocrB } = t;
  let far: number;
  if (UP_AND_DOWN.includes(t.timerMode)) {
    if (tcnt > TOP || !TOP) return 1;
    const way = t.countingUp ? 1 : -1;
    far = t.countingUp ? TOP - tcnt : tcnt;
    for (const match of [ocrA, ocrB]) if ((match - tcnt) * way > 0) far = Math.min(far, (match - tcnt) * way);
  } else {
    if (!TOP) return 1;
    // All the way round in one go would look like standing still.
    far = (tcnt > TOP ? MAX : TOP) + (tcnt ? 1 : 0) - tcnt;
    for (const match of [ocrA, ocrB]) if (match > tcnt) far = Math.min(far, match - tcnt);
  }
  return Math.max(1, far);
}

/** Timer 1's flag for a change caught, and the interrupt for it, which are one bit in TIFR1 and TIMSK1. */
const CAUGHT = 0x20;
/** The modes in which ICR1 is where it counts to, so it can't catch anything. */
const TO_ICR = [8, 10, 12, 14];

export interface AvrTimer {
  /** Stops its clock, as deep sleep does; what it gives back starts it again from where it was. */
  stop(): () => void;
  /** The cycle of the count it's in the middle of dealing with: when its pins change. Null outside that. */
  readonly moment: number | null;
  /** Whether it's counting, and free to catch changes. */
  readonly catches: boolean;
  /** Puts the count as it was at cycle `at`, a moment ago at most, in ICR1. */
  capture(at: number): void;
}

export function avrTimer(cpu: CPU, config: Config): AvrTimer {
  const t = new AVRTimer(cpu, config) as unknown as Inside;
  const step = t.count;
  let dealing = false;
  const plain: Inside['count'] = (...args) => {
    dealing = true;
    step(...args);
    dealing = false;
  };

  const count = (external: boolean): void => {
    const { TOP, tcnt, topValue, divider, timerMode } = t;
    if ((TOP && tcnt <= TOP) || t.tcntUpdated || UP_AND_DOWN.includes(timerMode)) return plain(false, external);
    const counted = external || (divider > 0 && cpu.cycles - t.lastCycle >= divider);
    if (tcnt > TOP) t.topValue = t.MAX;
    plain(false, external);
    t.topValue = topValue;
    if (counted && !TOP && !tcnt) t.timerUpdated(0, t.MAX);
  };
  const wake = (): void => {
    if (t.divider) cpu.addClockEvent(t.count, t.lastCycle + ahead(t) * t.divider - cpu.cycles);
  };
  t.count = (reschedule = true, external = false) => {
    // Starting or changing speed, it asks for its next count itself.
    const starting = t.updateDivider;
    count(external);
    if (reschedule && !starting) wake();
  };

  // What sets where it's going: it catches up first, by the old settings, and is woken by the new ones.
  const registers = [config.OCRA, config.OCRB, config.TCCRA, config.TCCRB, config.TCNT];
  if (config.ICR) registers.push(config.ICR);
  for (const register of registers) {
    const hook = cpu.writeHooks[register];
    cpu.writeHooks[register] = (...args) => {
      if (!t.updateDivider) count(false);
      const done = hook(...args);
      if (!t.updateDivider && !t.tcntUpdated && cpu.clearClockEvent(t.count)) wake();
      return done;
    };
  }
  const { data } = cpu;
  const caught = {
    address: config.captureInterrupt,
    flagRegister: config.TIFR,
    flagMask: CAUGHT,
    enableRegister: config.TIMSK,
    enableMask: CAUGHT,
  };
  // Writing a 1 to a flag clears that one and leaves the rest, which avr8js forgets in what's read back.
  const flags = cpu.writeHooks[config.TIFR];
  cpu.writeHooks[config.TIFR] = (value, was, at, mask) => {
    const cleared = value & (mask ?? 0xff);
    flags(cleared, was, at, mask);
    data[config.TIFR] = was & ~cleared;
    if (config.ICR && cleared & CAUGHT) cpu.clearInterrupt(caught);
    return true;
  };
  if (config.ICR) {
    const enable = cpu.writeHooks[config.TIMSK];
    cpu.writeHooks[config.TIMSK] = (value, ...rest) => {
      cpu.updateInterruptEnable(caught, value);
      return enable(value, ...rest);
    };
  }

  return {
    get moment() {
      return dealing ? t.lastCycle : null;
    },
    get catches() {
      const mode = ((data[config.TCCRB] & 0x18) >> 1) | (data[config.TCCRA] & 3);
      return !!config.ICR && !!(data[config.TCCRB] & 7) && !TO_ICR.includes(mode);
    },
    capture(at) {
      if (!this.catches) return;
      count(false);
      const since = t.divider ? Math.max(0, Math.ceil((t.lastCycle - at) / t.divider)) : 0;
      const value = t.tcnt - since + (t.tcnt < since ? t.TOP + 1 : 0);
      data[config.ICR] = value & 0xff;
      data[config.ICR + 1] = value >> 8;
      cpu.setInterruptFlag(caught);
    },
    stop() {
      if (!t.divider || t.updateDivider) return () => {};
      count(false);
      cpu.clearClockEvent(t.count);
      const from = cpu.cycles;
      return () => {
        t.lastCycle += cpu.cycles - from;
        wake();
      };
    },
  };
}
