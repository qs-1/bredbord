// The Nano's processor, translated (avr-jit.ts) against one instruction at a time, and its timers, woken when it
// matters (avr-timer.ts) against avr8js's own, woken at every count.

import {
  AVRIOPort,
  AVRTimer,
  CPU,
  portBConfig,
  portCConfig,
  portDConfig,
  timer0Config,
  timer1Config,
  timer2Config,
} from 'avr8js';
import { describe, expect, it } from 'vitest';
import { AvrJit, instruction, tick } from '../src/engine/sim/avr-jit';
import { avrTimer } from '../src/engine/sim/avr-timer';

const WORDS = 16384;
const SREG = 95;

/** The same numbers every time, from a seed. */
function dice(seed: number): (below: number) => number {
  let x = (seed * 2654435761) >>> 0 || 1;
  return (below) => {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    return x % below;
  };
}

/** What the rest of avr.ts does by running one instruction after another. */
function plainly(cpu: CPU, until: number): void {
  do {
    const waits = !(cpu.data[SREG] & 0x80) || cpu.progMem[cpu.pc] === 0x9518;
    instruction(cpu);
    if (!waits || !(cpu.data[SREG] & 0x80)) tick(cpu);
  } while (cpu.cycles < until);
}

const TIMERS = { 0: timer0Config, 1: timer1Config, 2: timer2Config };

function chip(words: Uint16Array, timers: (cpu: CPU) => void): { cpu: CPU; pins: string[] } {
  const cpu = new CPU(words, 2048);
  const pins: string[] = [];
  for (const config of [portBConfig, portCConfig, portDConfig])
    new AVRIOPort(cpu, config).addListener((now) => pins.push(`${cpu.cycles}:${config.PORT}=${now}`));
  timers(cpu);
  return { cpu, pins };
}

/** A flash full of anything: every kind of instruction there is, some much likelier than others. */
function anything(roll: (below: number) => number): Uint16Array {
  const r = (n: number): number => roll(n);
  const two = (base: number): number => base | r(0x400);
  const kinds: [number, () => number[]][] = [
    [30, () => [two([0x0400, 0x0800, 0x0c00, 0x1400, 0x1800, 0x1c00, 0x2000, 0x2400, 0x2800, 0x2c00][r(10)])]],
    [20, () => [([3, 4, 5, 6, 7, 14][r(6)] << 12) | r(0x1000)]],
    [14, () => [0x9400 | (r(32) << 4) | [0, 1, 2, 3, 5, 6, 7, 10][r(8)]]],
    [8, () => [0x0100 | r(0x100)]],
    [5, () => [[0x9c00 | r(0x400), 0x0200 | r(0x100), 0x0300 | r(0x100)][r(3)]]],
    [8, () => [0x9600 | r(0x200)]],
    // Loads and stores through pointers, with and without an offset, and by address.
    [14, () => [0x9000 | (r(2) << 9) | (r(32) << 4) | [1, 2, 9, 10, 12, 13, 14, 15][r(8)]]],
    [10, () => [(r(2) ? 0x8000 : 0xa000) | r(0x1000)]],
    [6, () => [0x9000 | (r(2) << 9) | (r(32) << 4), 0x100 + r(0x800)]],
    [2, () => [0x9000 | (r(32) << 4) | 4 | r(2)]],
    // Branches and skips; jumps, calls and returns.
    [14, () => [0xf000 | r(0x800)]],
    [6, () => [[0x1000 | r(0x400), 0xfc00 | (r(2) << 9) | (r(32) << 4) | r(8)][r(2)]]],
    [4, () => [0xf800 | (r(2) << 9) | (r(32) << 4) | r(8)]],
    [5, () => [0xc000 | (r(2) << 12) | ((r(200) - 100) & 0xfff)]],
    [3, () => [0x940c | (r(2) << 1), r(WORDS)]],
    [4, () => [0x9508]],
    [1, () => [[0x9409, 0x9509, 0x9518][r(3)]]],
    // Flags, the stack pointer, ports and timers.
    [5, () => [0x9408 | (r(16) << 4)]],
    [4, () => [0xb000 | (r(32) << 4) | [0x060d, 0x060e, 0x060f, 0x0606, 0x0405, 0x0203, 0x020b][r(7)]]],
    [2, () => [0xb800 | (r(32) << 4) | [0x060f, 0x0005, 0x0004, 0x020b, 0x0208][r(5)]]],
    [3, () => [0x9800 | (r(4) << 8) | ([0x04, 0x05, 0x0a, 0x0b, 0x15, 0x03][r(6)] << 3) | r(8)]],
  ];
  const total = kinds.reduce((n, [weight]) => n + weight, 0);
  const words = new Uint16Array(WORDS);
  for (let i = 0; i < WORDS;) {
    let pick = r(total);
    const make = kinds.find(([weight]) => (pick -= weight) < 0)![1];
    for (const word of make()) if (i < WORDS) words[i++] = word;
  }
  return words;
}

/** Registers, memory and timers set to anything, with the pointers and the stack mostly in memory. */
function scatter(cpus: readonly CPU[], roll: (below: number) => number): void {
  const put = (address: number, value: number): void => cpus.forEach((cpu) => cpu.writeData(address, value));
  for (let i = 0; i < 32; i++) put(i, roll(256));
  for (let i = 0x100; i < 0x900; i++) put(i, roll(256));
  for (const high of [27, 29, 31]) put(high, 1 + roll(7));
  put(93, roll(256));
  put(94, 4 + roll(4));
  put(SREG, roll(256));
}

/** Everything about a processor that a program could tell. */
const all = (cpu: CPU): string =>
  `pc ${cpu.pc.toString(16)} at ${cpu.cycles}\n${Buffer.from(cpu.data).toString('hex').replace(/.{64}/g, '$&\n')}`;

describe('the Nano’s processor, translated', () => {
  it('does exactly what one instruction at a time does, whatever the program', () => {
    let steps = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const roll = dice(seed);
      const words = anything(roll);
      const timers = (cpu: CPU): void => Object.values(TIMERS).forEach((config) => void avrTimer(cpu, config));
      const a = chip(words, timers);
      const b = chip(words, timers);
      scatter([a.cpu, b.cpu], roll);
      // Timers going at different speeds, some of them letting themselves in.
      for (const cpu of [a.cpu, b.cpu]) cpu.pc = 0x100;
      for (const { TCCRA, TCCRB, OCRA, OCRB, TIMSK } of Object.values(TIMERS)) {
        const values = [roll(256), 1 + roll(5), roll(256), roll(256), roll(8)];
        [TCCRA, TCCRB, OCRA, OCRB, TIMSK].forEach((address, i) =>
          [a.cpu, b.cpu].forEach((cpu) => cpu.writeData(address, values[i])),
        );
      }
      const jit = new AvrJit(a.cpu, new Uint8Array(WORDS));
      for (let i = 0; i < 40; i++) {
        const until = a.cpu.cycles + 1 + roll(3000);
        jit.run(until, () => false);
        plainly(b.cpu, until);
        steps++;
        if (all(a.cpu) !== all(b.cpu)) expect(all(a.cpu), `seed ${seed}, step ${i}`).toBe(all(b.cpu));
      }
      expect(a.pins, `seed ${seed}`).toEqual(b.pins);
    }
    expect(steps).toBe(2400);
  }, 60_000);

  it('sets the flags the datasheet does', () => {
    const run = (code: number[], registers: Record<number, number>, flags = 0): CPU => {
      const cpu = new CPU(new Uint16Array(WORDS), 2048);
      cpu.progMem.set(code);
      for (const [i, v] of Object.entries(registers)) cpu.data[Number(i)] = v;
      cpu.data[SREG] = flags;
      for (let i = 0; i < code.length; i++) instruction(cpu);
      return cpu;
    };
    const H = 0x20;
    // ADD r16, r17: a carry out of bit 3 and none out of bit 0's.
    expect(run([0x0f01], { 16: 0x08, 17: 0x08 }).data[SREG] & H).toBe(H);
    expect(run([0x0f01], { 16: 0x01, 17: 0x01 }).data[SREG] & H).toBe(0);
    // CP r16, r17: a borrow into bit 3.
    expect(run([0x1701], { 16: 0x10, 17: 0x01 }).data[SREG] & H).toBe(H);
    // NEG of -128 overflows: V, N, C and no S.
    expect(run([0x9501], { 16: 0x80 }).data[SREG]).toBe(0x0d);
    // SBIW leaves the half carry as it was.
    expect(run([0x9701], { 24: 0, 25: 1 }, H).data[SREG] & H).toBe(H);
    // CBI and SBI both take two cycles.
    expect(run([0x9a28], {}).cycles).toBe(2);
    expect(run([0x9828], {}).cycles).toBe(2);
  });
});

describe('the Nano’s timers, woken when it matters', () => {
  /** The timer as it was: avr8js's, woken at each count, with the same two things put right. */
  const everyCount = (cpu: CPU, config: ConstructorParameters<typeof AVRTimer>[1]): void => {
    const t = new AVRTimer(cpu, config) as unknown as Record<string, number> & {
      count: (reschedule?: boolean, external?: boolean) => void;
      timerUpdated(value: number, before: number): void;
    };
    const plain = t.count;
    t.count = (reschedule, external) => {
      const { TOP, tcnt, topValue, divider, timerMode } = t;
      if ((TOP && tcnt <= TOP) || t.tcntUpdated || timerMode === 1 || timerMode === 4)
        return plain(reschedule, external);
      const counted = external || (divider > 0 && cpu.cycles - t.lastCycle >= divider);
      if (tcnt > TOP) t.topValue = t.MAX;
      plain(reschedule, external);
      t.topValue = topValue;
      if (counted && !TOP && !tcnt) t.timerUpdated(0, t.MAX);
    };
  };

  it('counts, matches and drives its pins at the same moments as one woken at every count', () => {
    for (const config of Object.values(TIMERS))
      for (let seed = 1; seed <= 40; seed++) {
        const roll = dice(seed * 77 + config.TCNT);
        const idle = new Uint16Array(WORDS);
        const a = chip(idle, (cpu) => void avrTimer(cpu, config));
        const b = chip(idle, (cpu) => everyCount(cpu, config));
        const both = [a.cpu, b.cpu];
        const write = (address: number, value: number): void => both.forEach((cpu) => cpu.writeData(address, value));
        write(portBConfig.DDR, 0xff);
        write(portDConfig.DDR, 0xff);
        const seen: string[][] = [[], []];
        for (let i = 0; i < 60; i++) {
          const what = roll(8);
          if (what === 0) write(config.TCCRA, roll(256));
          else if (what === 1) write(config.TCCRB, (roll(4) << 3) | (1 + roll(3)));
          else if (what === 2 || what === 3) {
            const register = what === 2 ? config.OCRA : config.OCRB;
            if (config.bits === 16) write(register + 1, roll(3) ? 0 : roll(4));
            write(register, roll(4) ? roll(256) : roll(3));
          } else if (what === 4) {
            if (config.bits === 16) write(config.TCNT + 1, 0);
            write(config.TCNT, roll(256));
          } else if (what === 5) write(config.TIFR, 7);
          for (const cpu of both) plainly(cpu, cpu.cycles + 1 + (roll(1) + ((seed * 31 + i * 97) % 2500)));
          both.forEach((cpu, k) =>
            seen[k].push(`${i}: ${cpu.cycles} count ${cpu.readData(config.TCNT)} flags ${cpu.data[config.TIFR]}`),
          );
        }
        expect(seen[0], `seed ${seed}`).toEqual(seen[1]);
        expect(a.pins, `seed ${seed}`).toEqual(b.pins);
      }
  }, 60_000);
});
