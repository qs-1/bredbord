// Runs an ATmega328P's program fast. avr8js decodes every instruction each time it comes round, which on an
// ordinary laptop is slower than the chip itself; here a stretch of code that's run a few times is translated
// into a JavaScript function, which the browser compiles, and is then called instead.
//
// A stretch (a trace) starts anywhere the program goes and follows it on through jumps and calls, leaving where a
// branch goes the other way. In it a register is a constant for each value it takes, and the flags are only
// worked out where something looks at them, which is what makes it quick: most are overwritten unseen.
//
// It does exactly what running the instructions one by one does, timers and interrupts included. A trace is only
// entered when nothing is due before its last instruction, and it ends where something outside the processor
// could change: at a write to a peripheral, or a read of one that has something to do for it. What it doesn't
// know, and the start of anything, goes through `instruction`. tests/avr-jit.test.ts holds the two against
// each other on programs made at random.

import { avrInstruction, type CPU } from 'avr8js';

const SREG = 0x5f;
const SPL = 0x5d;
const SPH = 0x5e;
/** Registers, then the peripherals; memory from here up. */
const RAM = 0x100;
const RETI = 0x9518;
const SLEEP = 0x9588;
/** Bit 0 of the sleep mode register lets it sleep. */
const SMCR = 0x53;
/** Instructions in one trace at most, and how often code has to come round to be worth translating. */
const LONGEST = 40;
const WARM = 16;
/** How far the stack can move in a trace: a call pushes two bytes. */
const STACK_ROOM = LONGEST * 2 + 2;

const twoWords = (op: number): boolean => (op & 0xfc0f) === 0x9000 || (op & 0xfe0c) === 0x940c;

/** One instruction, by avr8js, with what it has different from the chip put right (0.21.1). */
export function instruction(cpu: CPU): void {
  const { data, progMem, pc } = cpu;
  const op = progMem[pc];
  const top = op >> 10;
  // ADD, ADC, SUB, SBC, CP, CPC; SUBI, SBCI, CPI; NEG: the half carry is out of bit 3.
  if ((top >= 1 && top <= 7 && top !== 4) || (op >= 0x3000 && op < 0x6000)) {
    const immediate = op >= 0x3000;
    const d = immediate ? 16 + ((op >> 4) & 15) : (op >> 4) & 31;
    const a = data[d];
    const b = immediate ? ((op >> 4) & 0xf0) | (op & 15) : data[(op & 15) | ((op >> 5) & 16)];
    const add = top === 3 || top === 7;
    const carry = top === 1 || top === 2 || top === 7 || (op >= 0x4000 && op < 0x5000) ? data[SREG] & 1 : 0;
    avrInstruction(cpu);
    const r = add ? a + b + carry : a - b - carry;
    data[SREG] = (data[SREG] & ~0x20) | (((a ^ b ^ r) & 16) << 1);
  } else if ((op & 0xfe0f) === 0x9401) {
    const a = data[(op >> 4) & 31];
    avrInstruction(cpu);
    const over = a === 0x80 ? 8 : 0;
    const flags = (data[SREG] & ~0x38) | over | (((a ^ -a) & 16) << 1);
    data[SREG] = flags | ((((flags >> 2) ^ (flags >> 3)) & 1) << 4);
  } else if ((op & 0xff00) === 0x9700) {
    const half = data[SREG] & 0x20;
    avrInstruction(cpu);
    data[SREG] = (data[SREG] & ~0x20) | half;
  } else if ((op & 0xff88) === 0x0388) {
    avrInstruction(cpu);
    data[SREG] = (data[SREG] & ~2) | (data[0] | data[1] ? 0 : 2);
  } else {
    avrInstruction(cpu);
    // CBI takes as long as SBI.
    if ((op & 0xff00) === 0x9800) cpu.cycles++;
    // Back past the start of the flash is round to its end.
    if (cpu.pc < 0) cpu.pc += progMem.length;
    // A return with the stack off the end of memory, in a program that has crashed: nothing's there to read.
    if (Number.isNaN(cpu.pc)) cpu.pc = (((data[cpu.SP - 1] | 0) << 8) | (data[cpu.SP] | 0)) % progMem.length;
  }
}

/** The clock events and interrupts due after an instruction; the chip takes four cycles to answer one. */
export function tick(cpu: CPU): void {
  const enabled = cpu.data[SREG] & 0x80;
  cpu.tick();
  if (enabled && !(cpu.data[SREG] & 0x80)) cpu.cycles += 2;
}

interface Trace {
  run(cpu: CPU, data: Uint8Array, limit: number): void;
  /** Cycles before its last instruction, the longest way through it. */
  lead: number;
  /** An interrupt waits for one more instruction after it. */
  waits: boolean;
}

type Flag = 'C' | 'Z' | 'N' | 'V' | 'S' | 'H' | 'T' | 'I';
const FLAGS: readonly Flag[] = ['C', 'Z', 'N', 'V', 'S', 'H', 'T', 'I'];

class Translator {
  private readonly out: string[] = [];
  private names = 0;
  private readonly regs: (string | undefined)[] = [];
  private readonly dirty = new Set<number>();
  /** Flags changed so far, each as an expression that comes to 0 or 1. */
  private readonly flags: Partial<Record<Flag, string>> = {};
  private readonly pairs = new Map<number, { word: string; low?: string; high?: string }>();
  private status = '';
  private sp = '';
  private spMoved = false;
  private readonly returns: number[] = [];
  private cycles = 0;
  lead = 0;
  waits = false;

  constructor(
    private readonly cpu: CPU,
    private readonly start: number,
    /** Instructions that read a port's pins, which a trace may start with but not run on to. */
    private readonly looks: Uint8Array,
  ) {}

  private name(expression: string): string {
    const v = `v${this.names++}`;
    this.out.push(`const ${v}=${expression};`);
    return v;
  }

  private r(i: number): string {
    return (this.regs[i] ??= this.name(`d[${i}]`));
  }

  private set(i: number, expression: string): string {
    const v = /^v\d+$/.test(expression) ? expression : this.name(expression);
    this.regs[i] = v;
    this.dirty.add(i);
    return v;
  }

  /** The register pair from `i` up, as one number. */
  private word(i: number): string {
    const was = this.pairs.get(i);
    const [low, high] = [this.r(i), this.r(i + 1)];
    if (was && was.low === low && was.high === high) return was.word;
    const word = this.name(`${low}|${high}<<8`);
    this.pairs.set(i, { word, low, high });
    return word;
  }

  private setWord(i: number, expression: string): string {
    const word = this.name(`(${expression})&65535`);
    const low = this.set(i, `${word}&255`);
    const high = this.set(i + 1, `${word}>>8`);
    this.pairs.set(i, { word, low, high });
    return word;
  }

  private f(flag: Flag): string {
    const known = this.flags[flag];
    if (known !== undefined) return known;
    if (!this.status) this.status = this.name(`d[${SREG}]`);
    return `(${this.status}>>${FLAGS.indexOf(flag)}&1)`;
  }

  private setFlag(flag: Flag, expression: string): void {
    // One built on the last (the zero of a long comparison) is given a name before it gets out of hand.
    this.flags[flag] = expression.length > 90 ? this.name(expression) : expression;
  }

  /** Zero, negative and sign from a result, given overflow. */
  private results(r: string, overflow: string, zero = `(${r}===0?1:0)`): void {
    this.setFlag('Z', zero);
    this.setFlag('N', `(${r}>>7)`);
    this.setFlag('V', overflow);
    this.setFlag('S', overflow === '0' ? `(${r}>>7)` : `(${r}>>7^${overflow})`);
  }

  /** The status register as it stands. */
  private sreg(): string {
    const changed = FLAGS.filter((x) => this.flags[x] !== undefined);
    if (!changed.length) return this.status || (this.status = this.name(`d[${SREG}]`));
    const keep = 255 & ~changed.reduce((m, x) => m | (1 << FLAGS.indexOf(x)), 0);
    const bits = changed.flatMap((x) => (this.flags[x] === '0' ? [] : [`${this.flags[x]}<<${FLAGS.indexOf(x)}`]));
    return [`(${this.status || `d[${SREG}]`}&${keep})`, ...bits].join('|');
  }

  /** Puts everything back where it lives, as it is at this point, and says where the program is. */
  private leave(pc: number | string, cycles = this.cycles): string {
    let s = '';
    for (const i of this.dirty) s += `d[${i}]=${this.regs[i]};`;
    if (Object.keys(this.flags).length) s += `d[${SREG}]=${this.sreg()};`;
    if (this.spMoved) s += `d[${SPL}]=${this.sp}&255;d[${SPH}]=${this.sp}>>8;`;
    return `${s}c.pc=${typeof pc === 'number' ? pc % this.cpu.progMem.length : pc};c.cycles=y+${cycles};`;
  }

  /** The stack pointer, known to have room in memory for all a trace could push. */
  private stack(pc: number): string {
    if (!this.sp) {
      this.sp = this.name(`d[${SPL}]|d[${SPH}]<<8`);
      this.out.push(`if(${this.sp}<${RAM + STACK_ROOM}){${this.leave(pc)}return}`);
    }
    return this.sp;
  }

  private moveStack(expression: string): void {
    this.sp = this.name(expression);
    this.spMoved = true;
  }

  /** Goes to `target` if `condition`: round again if that's where this trace starts, or out of it. */
  private branch(condition: string, target: number, cycles: number): void {
    const again = this.again(target);
    this.out.push(`if(${condition}){${this.leave(target, cycles)}${again}return}`);
  }

  /** Round again without leaving, unless each time round has to ask whether the pins it reads are up to date. */
  private again(target: number): string {
    return target === this.start && !this.looks[target] ? 'if(c.cycles+LEAD<lim)continue;' : '';
  }

  private add(d: number, b: string, carry: string): void {
    const a = this.r(d);
    const sum = this.name(`${a}+${b}${carry}`);
    const r = this.set(d, `${sum}&255`);
    this.setFlag('C', `(${sum}>>8)`);
    this.setFlag('H', `((${a}^${b}^${r})>>4&1)`);
    this.results(r, `(((${a}^${r})&(${b}^${r}))>>7)`);
  }

  /** `keep`: the difference goes in the register; `carried`: it's the next byte of a longer number. */
  private subtract(d: number, b: string, keep: boolean, carried: boolean): void {
    const a = this.r(d);
    const zero = carried ? this.f('Z') : '';
    const less = this.name(`${a}-${b}${carried ? `-${this.f('C')}` : ''}`);
    const r = keep ? this.set(d, `${less}&255`) : this.name(`${less}&255`);
    this.setFlag('C', `(${less}>>8&1)`);
    this.setFlag('H', `((${a}^${b}^${r})>>4&1)`);
    this.results(r, `(((${a}^${b})&(${a}^${r}))>>7)`, carried ? `(${r}===0?${zero}:0)` : undefined);
  }

  private shift(d: number, into: string): void {
    const a = this.r(d);
    const r = this.set(d, `${a}>>1${into}`);
    const carry = `(${a}&1)`;
    this.setFlag('C', carry);
    this.results(r, `(${r}>>7^${carry})`);
    this.setFlag('S', carry);
  }

  private multiply(product: string, doubled = false): void {
    const p = this.name(product);
    const r = this.setWord(0, doubled ? `${p}<<1` : p);
    this.setFlag('Z', `(${r}===0?1:0)`);
    this.setFlag('C', `(${p}>>15&1)`);
  }

  /** An address a pointer gives, once it's known to be in memory. */
  private inRam(address: string, pc: number): void {
    this.out.push(`if(${address}<${RAM}){${this.leave(pc)}return}`);
  }

  /** Translates from the start on; null if there's nothing it can do there. */
  build(): string | null {
    const { cpu } = this;
    const { progMem, readHooks, writeHooks } = cpu as CPU & { readHooks: unknown[]; writeHooks: unknown[] };
    const seen = new Set<number>();
    let pc = this.start;
    let ended = false;
    for (let n = 0; n < LONGEST && !ended && !seen.has(pc); n++) {
      const op = progMem[pc];
      const first = n === 0;
      if (!first && this.looks[pc] === 1) break;
      const before = this.cycles;
      const next = this.one(op, pc, first, readHooks, writeHooks);
      if (next === null) {
        if (first) return null;
        break;
      }
      this.lead = Math.max(this.lead, before);
      seen.add(pc);
      if (next === 'end') ended = true;
      else pc = next;
    }
    if (!ended) {
      // It comes round to its start, or goes on to code of its own.
      this.out.push(`${this.leave(pc)}${this.again(pc)}return;`);
    }
    return `for(;;){const y=c.cycles;${this.out.join('')}}`.replaceAll('LEAD', String(this.lead));
  }

  /** One instruction: where the trace goes on, 'end' if it has left already, null for one that isn't known. */
  private one(
    op: number,
    pc: number,
    first: boolean,
    readHooks: readonly unknown[],
    writeHooks: readonly unknown[],
  ): number | 'end' | null {
    const { progMem } = this.cpu;
    const next = pc + 1;
    const d = (op >> 4) & 31;
    const s = (op & 15) | ((op >> 5) & 16);
    const high = 16 + ((op >> 4) & 15);
    const k = ((op >> 4) & 0xf0) | (op & 15);
    const takes = (cycles: number): number => (this.cycles += cycles);
    const skipTo = (): [number, number] => {
      const size = twoWords(progMem[next]) ? 2 : 1;
      return [next + size, this.cycles + 1 + size];
    };
    /** Reads a peripheral's register: with something to do for it, and then the trace is over. */
    const peripheral = (address: number, i: number, late: number, size: number): number | 'end' => {
      if (!readHooks[address]) {
        this.set(i, address === SREG ? this.sreg() : (this.special(address, pc) ?? `d[${address}]`));
        takes(1 + late);
        return pc + size;
      }
      this.out.push(`c.cycles=y+${this.cycles + late};`);
      this.set(i, `c.readData(${address})`);
      takes(1 + late);
      this.out.push(`${this.leave(pc + size)}return;`);
      return 'end';
    };
    const store = (address: number, value: string, late: number, size: number): number | 'end' | null => {
      if (address === SREG) {
        // It may let interrupts in, which come one instruction later: on its own, so that's told apart.
        if (!first) return null;
        takes(1 + late);
        this.out.push(`${this.leave(pc + size)}d[${SREG}]=${value};return;`);
        return 'end';
      }
      if (address === SPL || address === SPH) {
        const sp = this.sp || this.name(`d[${SPL}]|d[${SPH}]<<8`);
        // Where it points now isn't known to be memory: put away, and looked at again when it's used.
        this.out.push(
          address === SPL ? `d[${SPL}]=${value};d[${SPH}]=${sp}>>8;` : `d[${SPH}]=${value};d[${SPL}]=${sp}&255;`,
        );
        this.sp = '';
        this.spMoved = false;
        takes(1 + late);
        return pc + size;
      }
      if (!writeHooks[address]) {
        this.out.push(`d[${address}]=${value};`);
        takes(1 + late);
        return pc + size;
      }
      // As the instruction itself does it, with everything in its place for the peripheral to look at.
      this.out.push(`${this.leave(pc)}c.writeData(${address},${value});`);
      takes(1 + late);
      this.out.push(`c.pc=${pc + size};c.cycles=y+${this.cycles};return;`);
      return 'end';
    };

    switch (op >> 12) {
      case 0x0:
        if (op === 0) break;
        if ((op & 0xff00) === 0x0100) {
          const [to, from] = [2 * ((op >> 4) & 15), 2 * (op & 15)];
          this.set(to, this.r(from));
          this.set(to + 1, this.r(from + 1));
          break;
        }
        if ((op & 0xff00) === 0x0200) {
          this.multiply(`(${this.r(high)}<<24>>24)*(${this.r(16 + (op & 15))}<<24>>24)`);
          takes(1);
          break;
        }
        if ((op & 0xff00) === 0x0300) {
          const [a, b] = [this.r(16 + ((op >> 4) & 7)), this.r(16 + (op & 7))];
          const kind = ((op >> 6) & 2) | ((op >> 3) & 1);
          // MULSU, FMUL, FMULS, FMULSU.
          this.multiply(kind === 1 ? `${a}*${b}` : `(${a}<<24>>24)*${kind === 2 ? `(${b}<<24>>24)` : b}`, kind !== 0);
          takes(1);
          break;
        }
        if ((op & 0x0c00) === 0x0400) this.subtract(d, this.r(s), false, true);
        else if ((op & 0x0c00) === 0x0800) this.subtract(d, this.r(s), true, true);
        else if ((op & 0x0c00) === 0x0c00) this.add(d, this.r(s), '');
        else return null;
        break;
      case 0x1:
        if ((op & 0x0c00) === 0x0000) {
          const [target, cycles] = skipTo();
          this.branch(`${this.r(d)}===${this.r(s)}`, target, cycles);
        } else if ((op & 0x0c00) === 0x0400) this.subtract(d, this.r(s), false, false);
        else if ((op & 0x0c00) === 0x0800) this.subtract(d, this.r(s), true, false);
        else this.add(d, this.r(s), `+${this.f('C')}`);
        break;
      case 0x2: {
        const b = this.r(s);
        if ((op & 0x0c00) === 0x0c00) {
          this.set(d, b);
          break;
        }
        const sign = ['&', '^', '|'][(op >> 10) & 3];
        this.results(this.set(d, d === s && sign === '^' ? '0' : `${this.r(d)}${sign}${b}`), '0');
        break;
      }
      case 0x3:
        this.subtract(high, String(k), false, false);
        break;
      case 0x4:
        this.subtract(high, String(k), true, true);
        break;
      case 0x5:
        this.subtract(high, String(k), true, false);
        break;
      case 0x6:
        this.results(this.set(high, `${this.r(high)}|${k}`), '0');
        break;
      case 0x7:
        this.results(this.set(high, `${this.r(high)}&${k}`), '0');
        break;
      case 0x8:
      case 0xa: {
        const q = (op & 7) | ((op >> 7) & 0x18) | ((op >> 8) & 0x20);
        const base = this.word(op & 8 ? 28 : 30);
        const at = q ? this.name(`${base}+${q}`) : base;
        this.inRam(at, pc);
        if (op & 0x0200) this.out.push(`d[${at}]=${this.r(d)};`);
        else this.set(d, `d[${at}]|0`);
        takes(1);
        break;
      }
      case 0x9:
        return this.nine(op, pc, { d, takes, peripheral, store, first });
      case 0xb: {
        const address = 32 + ((op & 15) | ((op >> 5) & 0x30));
        return op & 0x0800 ? store(address, this.r(d), 0, 1) : peripheral(address, d, 0, 1);
      }
      case 0xc:
      case 0xd: {
        const target = next + ((op & 0x7ff) - (op & 0x800 ? 0x800 : 0));
        if (op & 0x1000) this.call(next, pc);
        takes(op & 0x1000 ? 3 : 2);
        return (target + progMem.length) % progMem.length;
      }
      case 0xe:
        this.set(high, String(k));
        break;
      default: {
        const bit = op & 7;
        if (op < 0xf800) {
          const target = next + ((op >> 3) & 0x7f) - (op & 0x200 ? 0x80 : 0);
          const flag = this.f(FLAGS[bit]);
          this.branch(op & 0x400 ? `!${flag}` : flag, (target + progMem.length) % progMem.length, this.cycles + 2);
        } else if ((op & 0xfe08) === 0xf800) this.set(d, `${this.r(d)}&${255 & ~(1 << bit)}|${this.f('T')}<<${bit}`);
        else if ((op & 0xfe08) === 0xfa00) this.setFlag('T', `(${this.r(d)}>>${bit}&1)`);
        else if ((op & 0xfc08) === 0xfc00) {
          const [target, cycles] = skipTo();
          this.branch(`${op & 0x200 ? '' : '!'}(${this.r(d)}&${1 << bit})`, target, cycles);
        } else return null;
      }
    }
    takes(1);
    return next;
  }

  /** The stack pointer's halves, which a trace keeps for itself. */
  private special(address: number, pc: number): string | null {
    if (address !== SPL && address !== SPH) return null;
    if (!this.spMoved) return null;
    return address === SPL ? `${this.stack(pc)}&255` : `${this.stack(pc)}>>8`;
  }

  private call(back: number, pc: number): void {
    const sp = this.stack(pc);
    this.out.push(`d[${sp}]=${back & 255};d[${sp}-1]=${back >> 8};`);
    this.moveStack(`${sp}-2`);
    this.returns.push(back);
  }

  /** The instructions that start with 9: loads, stores, the stack, and most of those that are one of a kind. */
  private nine(
    op: number,
    pc: number,
    use: {
      d: number;
      first: boolean;
      takes(cycles: number): number;
      peripheral(address: number, i: number, late: number, size: number): number | 'end';
      store(address: number, value: string, late: number, size: number): number | 'end' | null;
    },
  ): number | 'end' | null {
    const { d, takes, first } = use;
    const { progMem } = this.cpu;
    const next = pc + 1;
    const kind = op & 0xfe00;
    if (kind === 0x9000 || kind === 0x9200) {
      const write = kind === 0x9200;
      const how = op & 15;
      if (how === 0) {
        const address = progMem[next];
        if (address < RAM) {
          if (address < 32) return null;
          return write ? (use.store(address, this.r(d), 0, 2) ?? null) : use.peripheral(address, d, 1, 2);
        }
        if (write) this.out.push(`d[${address}]=${this.r(d)};`);
        else this.set(d, `d[${address}]|0`);
        takes(2);
        return next + 1;
      }
      if (how === 15) {
        const sp = this.stack(pc);
        if (write) {
          this.out.push(`d[${sp}]=${this.r(d)};`);
          this.moveStack(`${sp}-1`);
        } else {
          this.moveStack(`${sp}+1`);
          this.set(d, `d[${this.sp}]|0`);
        }
        this.returns.length = 0;
        takes(2);
        return next;
      }
      if (!write && (how === 4 || how === 5)) {
        const z = this.word(30);
        this.set(d, `p[${z}]|0`);
        if (how === 5) this.setWord(30, `${z}+1`);
        takes(3);
        return next;
      }
      const pointer = how >= 12 ? 26 : how >= 8 ? 28 : 30;
      const step = how & 3;
      if (step === 3 || (step === 0 && how !== 12)) return null;
      const was = this.word(pointer);
      const at = step === 2 ? this.name(`${was}-1&65535`) : was;
      this.inRam(at, pc);
      const value = write ? this.r(d) : '';
      if (write) this.out.push(`d[${at}]=${value};`);
      if (step === 2) this.setWord(pointer, at);
      if (!write) this.set(d, `d[${at}]|0`);
      if (step === 1) this.setWord(pointer, `${was}+1`);
      takes(2);
      return next;
    }
    if (kind === 0x9400) {
      switch (op & 15) {
        case 0: {
          const r = this.set(d, `255-${this.r(d)}`);
          this.results(r, '0');
          this.setFlag('C', '1');
          takes(1);
          return next;
        }
        case 1: {
          const a = this.r(d);
          const r = this.set(d, `-${a}&255`);
          this.setFlag('C', `(${r}===0?0:1)`);
          this.setFlag('H', `((${a}^${r})>>4&1)`);
          this.results(r, `(${r}===128?1:0)`);
          takes(1);
          return next;
        }
        case 2:
          this.set(d, `${this.r(d)}>>4|${this.r(d)}<<4&240`);
          takes(1);
          return next;
        case 3:
        case 10: {
          const up = (op & 15) === 3;
          const r = this.set(d, `${this.r(d)}${up ? '+' : '-'}1&255`);
          this.results(r, `(${r}===${up ? 128 : 127}?1:0)`);
          takes(1);
          return next;
        }
        case 5:
          this.shift(d, `|${this.r(d)}&128`);
          takes(1);
          return next;
        case 6:
          this.shift(d, '');
          takes(1);
          return next;
        case 7:
          this.shift(d, `|${this.f('C')}<<7`);
          takes(1);
          return next;
        case 12:
        case 13:
        case 14:
        case 15: {
          const target = progMem[next] % progMem.length;
          if (op & 0x01f1) return null;
          if (op & 2) this.call(next + 1, pc);
          takes(op & 2 ? 4 : 3);
          return target;
        }
        case 8:
          if (op < 0x9500) {
            const flag = FLAGS[(op >> 4) & 7];
            const on = !(op & 0x80);
            if (flag === 'I' && on) {
              if (!first) return null;
              this.setFlag('I', '1');
              takes(1);
              this.out.push(`${this.leave(next)}return;`);
              return 'end';
            }
            this.setFlag(flag, on ? '1' : '0');
            takes(1);
            return next;
          }
          if (op === 0x9508 || op === RETI) {
            if (op === RETI && !first) return null;
            const sp = this.stack(pc);
            const to = this.name(`(d[${sp}+1]<<8|d[${sp}+2])%${progMem.length}`);
            this.moveStack(`${sp}+2`);
            takes(4);
            const expected = this.returns.pop();
            if (op === RETI) {
              this.setFlag('I', '1');
              this.waits = true;
            } else if (expected !== undefined) {
              // Back to the call it came from, unless the program has been at its stack.
              this.out.push(`if(${to}!==${expected}){${this.leave(to)}return}`);
              return expected;
            }
            this.out.push(`${this.leave(to)}return;`);
            return 'end';
          }
          return null;
        case 9:
          if (op === 0x9409 || op === 0x9509) {
            const z = this.name(`${this.word(30)}%${progMem.length}`);
            if (op === 0x9509) this.call(next, pc);
            takes(op === 0x9509 ? 3 : 2);
            this.out.push(`${this.leave(z)}return;`);
            return 'end';
          }
          return null;
        default:
          return null;
      }
    }
    if (kind === 0x9600) {
      const i = 24 + 2 * ((op >> 4) & 3);
      const k = (op & 15) | ((op >> 2) & 0x30);
      const add = !(op & 0x100);
      const a = this.word(i);
      const r = this.setWord(i, `${a}${add ? '+' : '-'}${k}`);
      const [over, carry] = add ? [`(~${a}&${r})`, `(~${r}&${a})`] : [`(${a}&~${r})`, `(${r}&~${a})`];
      this.setFlag('Z', `(${r}===0?1:0)`);
      this.setFlag('N', `(${r}>>15)`);
      this.setFlag('V', `(${over}>>15&1)`);
      this.setFlag('S', `(${r}>>15^${over}>>15&1)`);
      this.setFlag('C', `(${carry}>>15&1)`);
      takes(2);
      return next;
    }
    if (kind === 0x9800 || kind === 0x9a00) {
      const address = 32 + ((op >> 3) & 31);
      const mask = 1 << (op & 7);
      const set = kind === 0x9a00;
      if (op & 0x100) {
        // SBIC and SBIS.
        const { readHooks } = this.cpu as CPU & { readHooks: unknown[] };
        if (readHooks[address]) return null;
        const size = twoWords(progMem[next]) ? 2 : 1;
        this.branch(`${set ? '' : '!'}(d[${address}]&${mask})`, next + size, this.cycles + 1 + size);
        takes(1);
        return next;
      }
      const change = set ? `|${mask}` : `&${255 & ~mask}`;
      this.out.push(`${this.leave(pc)}c.writeData(${address},c.readData(${address})${change},${mask});`);
      takes(2);
      this.out.push(`c.pc=${next};c.cycles=y+${this.cycles};return;`);
      return 'end';
    }
    // MUL.
    this.multiply(`${this.r(d)}*${this.r((op & 15) | ((op >> 5) & 16))}`);
    takes(2);
    return next;
  }
}

/** What a program has been translated to so far. */
export class AvrJit {
  /** By where it starts: what runs it, null if there's nothing to, undefined till it's known. Dense, to be quick. */
  private readonly runs: (Trace['run'] | null | undefined)[];
  private readonly leads: Int32Array;
  private readonly waits: Uint8Array;
  private readonly heat: Uint8Array;

  constructor(
    private readonly cpu: CPU,
    private readonly looks: Uint8Array,
    /** It has gone to sleep, at the instruction after its SLEEP. */
    private readonly slept: () => void = () => {},
  ) {
    const size = cpu.progMem.length;
    this.runs = new Array<undefined>(size).fill(undefined);
    this.leads = new Int32Array(size);
    this.waits = new Uint8Array(size);
    this.heat = new Uint8Array(size);
  }

  /** Translates from `pc` on. */
  private make(pc: number): Trace['run'] | null {
    const { cpu } = this;
    const translator = new Translator(cpu, pc, this.looks);
    const code = translator.build();
    this.leads[pc] = translator.lead;
    this.waits[pc] = translator.waits ? 1 : 0;
    if (!code) return null;
    const { progBytes } = cpu as CPU & { progBytes: Uint8Array };
    return (new Function('p', `return function(c,d,lim){${code}}`) as (p: Uint8Array) => Trace['run'])(progBytes);
  }

  /**
   * Runs on from where the processor is until `until` (a cycle), or `stop` says to before an instruction. At
   * least one instruction is run. `stop` is asked before each trace, and each instruction outside one.
   */
  run(until: number, stop: () => boolean): void {
    const { cpu, runs, leads, heat } = this;
    const { data, progMem } = cpu;
    const inside = cpu as unknown as { nextClockEvent: { cycles: number } | null; nextInterrupt: number };
    do {
      const { pc, cycles } = cpu;
      const enabled = data[SREG] & 0x80;
      const event = inside.nextClockEvent;
      // An interrupt that had to wait an instruction comes after this one.
      const waiting = enabled && inside.nextInterrupt >= 0;
      const limit = waiting ? 0 : event !== null && event.cycles < until ? event.cycles : until;
      let trace = runs[pc];
      // Just short of something due it goes an instruction at a time, from places no trace would otherwise start.
      if (trace === undefined && cycles + LONGEST < limit && ++heat[pc] >= WARM) trace = runs[pc] = this.make(pc);
      let waits = false;
      if (trace && cycles + leads[pc] < limit) {
        trace(cpu, data, limit);
        waits = this.waits[pc] !== 0;
        // Left before its first instruction: that one goes the long way round.
        if (cpu.cycles === cycles) instruction(cpu);
      } else {
        waits = progMem[pc] === RETI;
        instruction(cpu);
        if (progMem[pc] === SLEEP && data[SMCR] & 1) this.slept();
      }
      // Once they're let in, and after a RETI, an interrupt waits for one more instruction. Compiled code counts on
      // it to set the two halves of its stack pointer, and it's how a program gets on however many there are.
      const now = data[SREG] & 0x80;
      if (now && (!enabled || waits)) continue;
      const due = inside.nextClockEvent;
      if ((due !== null && due.cycles <= cpu.cycles) || (now && inside.nextInterrupt >= 0)) tick(cpu);
    } while (cpu.cycles < until && !stop());
  }
}
