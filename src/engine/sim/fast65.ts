// The W65C02S an instruction at a time, for when nobody can see its bus. It does what cpu65.ts does clock by clock, and
// takes as many clocks over it: tests/fast65.test.ts holds one against the other.

import { FLAG, OPCODES, type Cpu65 } from './cpu65';

const { C, Z, I, D, B, U, V, N } = FLAG;

/** How an instruction finds the address it works on. */
const enum Way {
  None,
  Number,
  Zp,
  ZpX,
  ZpY,
  Abs,
  AbsX,
  AbsY,
  IzX,
  IzY,
  Izp,
}

const WAYS: Readonly<Record<string, Way>> = {
  imm: Way.Number,
  zp: Way.Zp,
  zpx: Way.ZpX,
  zpy: Way.ZpY,
  abs: Way.Abs,
  abx: Way.AbsX,
  aby: Way.AbsY,
  izx: Way.IzX,
  izy: Way.IzY,
  izp: Way.Izp,
  zpr: Way.Zp,
};

// prettier-ignore
const enum Does {
  LDA, LDX, LDY, STA, STX, STY, STZ, ORA, AND, EOR, ADC, SBC, CMP, CPX, CPY, BIT, ASL, LSR, ROL, ROR, INC, DEC, TSB, TRB,
  RMB, SMB, BBR, BBS, BRA, BPL, BMI, BVC, BVS, BCC, BCS, BNE, BEQ, JMP, JMI, JMX, JSR, RTS, RTI, BRK, NOP1, NOP8, NOPR,
  NOP, ASLA, LSRA, ROLA, RORA, INCA, DECA, INX, INY, DEX, DEY, TAX, TXA, TAY, TYA, TSX, TXS, PHA, PHX, PHY, PHP, PLA, PLX,
  PLY, PLP, CLC, SEC, CLI, SEI, CLV, CLD, SED, WAI, STP,
}
const NAMES =
  'LDA LDX LDY STA STX STY STZ ORA AND EOR ADC SBC CMP CPX CPY BIT ASL LSR ROL ROR INC DEC TSB TRB RMB SMB BBR BBS BRA ' +
  'BPL BMI BVC BVS BCC BCS BNE BEQ JMP JMI JMX JSR RTS RTI BRK NOP1 NOP8 NOPR NOP ASLA LSRA ROLA RORA INCA DECA INX INY ' +
  'DEX DEY TAX TXA TAY TYA TSX TXS PHA PHX PHY PHP PLA PLX PLY PLP CLC SEC CLI SEI CLV CLD SED WAI STP';

/** For each opcode, what it does. The names are the datasheet's, told apart where they work in more ways than one. */
const DOES = Uint8Array.from(OPCODES, ({ name, mode }) => {
  const own: Record<string, string> = { ind: 'JMI', iax: 'JMX', acc: `${name}A`, nop1: 'NOP1', nop8: 'NOP8' };
  return NAMES.split(' ').indexOf(own[mode] ?? (name === 'NOP' && mode !== 'imp' ? 'NOPR' : name));
});
const WAY = Uint8Array.from(OPCODES, ({ name, mode }) =>
  /^(JMP|JSR)$/.test(name) ? Way.None : (WAYS[mode] ?? Way.None),
);
/** Ones that always take the extra clock an index may need. */
const STORES = OPCODES.map(({ name }) => /^(ST.|INC|DEC)$/.test(name));

/** Ones that read a place, take a clock over it and write it back: how many more clocks come after the read. */
const REWRITES = Uint8Array.from(OPCODES, ({ name, mode }) =>
  /^(ASL|LSR|ROL|ROR|INC|DEC|TSB|TRB|RMB|SMB)$/.test(name) && mode !== 'acc' ? 2 : 0,
);

/** In a run's log each clock is the address, the byte in bits 16 to 23, and these. */
export const WRITE = 1 << 24;
export const SYNC = 1 << 25;

/** What the CPU's addresses lead to. */
export interface Bus65 {
  /**
   * For each address, what a read and a write there reach: a place in one of `memories` (its number × 65536 + the
   * offset), or something below 0, which is `readOther`'s or `writeOther`'s to deal with.
   */
  readonly reads: Int32Array;
  readonly writes: Int32Array;
  readonly memories: readonly Uint8Array[];
  /** `clock` is how many clocks since the run began the access starts. They can set the CPU's `halt`. */
  readOther(address: number, clock: number): number;
  writeOther(address: number, value: number, clock: number): void;
}

/** Why a run came to an end: it got as far as it may; or `readOther` or `writeOther` asked for it. */
export const enum Halt {
  No,
  /** After the instruction. */
  After,
  /** As if the instruction had never begun. */
  Undo,
}

/** What the look for an interrupt at the end of an instruction found. */
export const enum Look {
  NotYet,
  Nothing,
  Nmi,
  Irq,
}

export class Fast65 {
  halt = Halt.No;
  /** Clocks gone by in this run. */
  clock = 0;
  /** What was on the bus in each clock of the run, for whoever wants to see (see `WRITE`). */
  log: number[] | null = null;
  look = Look.NotYet;
  /** The instruction under way. */
  private opcode = 0;

  private a = 0;
  private x = 0;
  private y = 0;
  private sp = 0;
  private pc = 0;
  /** The flags but N and Z, which are read off the last result: `n` in bit 7, `z` when 0. */
  private p = 0;
  private n = 0;
  private z = 0;

  constructor(
    private readonly cpu: Cpu65,
    private readonly bus: Bus65,
  ) {}

  /**
   * Runs instructions until one begins later than `until` clocks from now, or it's halted. The CPU has to be between
   * instructions, and stays so.
   */
  run(until: number): void {
    const { cpu } = this;
    this.clock = 0;
    this.halt = Halt.No;
    if (this.log) this.log.length = 0;
    this.a = cpu.a;
    this.x = cpu.x;
    this.y = cpu.y;
    this.sp = cpu.sp;
    this.pc = cpu.pc;
    this.setFlags(cpu.p);
    this.go(until);
    cpu.a = this.a;
    cpu.x = this.x;
    cpu.y = this.y;
    cpu.sp = this.sp;
    cpu.pc = this.pc;
    cpu.p = this.flags();
    cpu.cycles += this.clock;
  }

  private go(until: number): void {
    const { cpu } = this;
    for (;;) {
      if (this.look === Look.NotYet) {
        // Between instructions: is an interrupt next? What it sees is known only as far as `until`.
        if (this.clock > until && this.clock > 0) return;
        if (cpu.stopped) {
          this.idle(until);
          return;
        }
        if (cpu.waiting) {
          if (!cpu.nmiPending && !cpu.irqLow) {
            this.idle(until);
            return;
          }
          cpu.waiting = false;
        }
        this.look = cpu.nmiPending ? Look.Nmi : cpu.irqLow && !(this.p & I) ? Look.Irq : Look.Nothing;
      }
      if (this.halt === Halt.After) return;
      if (this.look !== Look.Nothing) {
        if (this.look === Look.Nmi) cpu.nmiPending = false;
        cpu.opcodeAt = this.pc;
        cpu.opcode = 0;
        this.skip(this.pc, SYNC);
        this.skip(this.pc);
        this.interrupt(this.look === Look.Nmi ? 0xfffa : 0xfffe, (this.flags() | U) & ~B);
        this.look = Look.NotYet;
        continue;
      }
      if (cpu.waiting || cpu.stopped) {
        this.look = Look.NotYet;
        this.skip(this.pc);
        continue;
      }
      const { a, x, y, sp, pc, p, n, z, clock } = this;
      const opcode = (this.opcode = this.next());
      if (this.log) this.log[this.log.length - 1] |= SYNC;
      this.execute(opcode);
      if (this.halt === Halt.Undo) {
        this.a = a;
        this.x = x;
        this.y = y;
        this.sp = sp;
        this.pc = pc;
        this.p = p;
        this.n = n;
        this.z = z;
        this.clock = clock;
        if (this.log) this.log.length = clock;
        return;
      }
      cpu.opcodeAt = pc;
      cpu.opcode = opcode;
      this.look = Look.NotYet;
    }
  }

  /** How many more clocks the instruction takes after the first time it touches its operand. */
  get after(): number {
    return REWRITES[this.opcode];
  }

  /** Nothing to do as far as can be seen. */
  private idle(until: number): void {
    const to = Math.max(this.clock + 1, Math.floor(until) + 1);
    if (this.log) while (this.clock < to) this.skip(this.pc);
    this.clock = to;
  }

  private flags(): number {
    return (this.p & ~(N | Z)) | (this.n & N) | (this.z === 0 ? Z : 0) | U;
  }

  private setFlags(p: number): void {
    this.p = p;
    this.n = p & N;
    this.z = p & Z ? 0 : 1;
  }

  private read(at: number): number {
    const clock = this.clock++;
    const e = this.bus.reads[at];
    const v = e >= 0 ? this.bus.memories[e >>> 16][e & 0xffff] : this.bus.readOther(at, clock);
    if (this.log) this.log.push(at | (v << 16));
    return v;
  }

  /** A read whose byte goes nowhere: nothing in memory minds it. */
  private skip(at: number, sync = 0): void {
    this.clock++;
    if (!this.log) return;
    const e = this.bus.reads[at & 0xffff];
    this.log.push((at & 0xffff) | ((e >= 0 ? this.bus.memories[e >>> 16][e & 0xffff] : 0) << 16) | sync);
  }

  private write(at: number, v: number): void {
    const clock = this.clock++;
    const e = this.bus.writes[at];
    if (e >= 0) this.bus.memories[e >>> 16][e & 0xffff] = v;
    else if (this.halt !== Halt.Undo) this.bus.writeOther(at, v, clock);
    if (this.log) this.log.push(at | (v << 16) | WRITE);
  }

  /** The byte at PC. */
  private next(): number {
    const v = this.read(this.pc);
    this.pc = (this.pc + 1) & 0xffff;
    return v;
  }

  private word(): number {
    const lo = this.next();
    return lo | (this.next() << 8);
  }

  private push(v: number): void {
    this.write(0x100 | this.sp, v);
    this.sp = (this.sp - 1) & 0xff;
  }

  private pull(): number {
    this.sp = (this.sp + 1) & 0xff;
    return this.read(0x100 | this.sp);
  }

  private interrupt(vector: number, p: number): void {
    this.push(this.pc >> 8);
    this.push(this.pc & 0xff);
    this.push(p);
    this.p = (this.p | I) & ~D;
    const lo = this.read(vector);
    this.pc = lo | (this.read(vector + 1) << 8);
  }

  // ---- addressing: all of it but the clock that touches the operand ----

  /** `store` accesses always take the extra clock; reads only when the index carries into the next page. */
  private indexed(by: number, store: boolean): number {
    const base = this.word();
    const at = (base + by) & 0xffff;
    if (store || (base ^ at) & 0xff00) this.skip(this.pc - 1);
    return at;
  }

  private pointer(z: number): number {
    const lo = this.read(z);
    return lo | (this.read((z + 1) & 0xff) << 8);
  }

  private izy(store: boolean): number {
    const base = this.pointer(this.next());
    const at = (base + this.y) & 0xffff;
    if (store || (base ^ at) & 0xff00) this.skip(this.pc - 1);
    return at;
  }

  // ---- what's done with it ----

  private compare(r: number, v: number): void {
    this.p = r >= v ? this.p | C : this.p & ~C;
    this.n = this.z = (r - v) & 0xff;
  }

  /** `at` is where the operand was, or PC: decimal mode costs another read of it. */
  private adc(m: number, at: number): void {
    const { a } = this;
    const c = this.p & C;
    if (!(this.p & D)) {
      const sum = a + m + c;
      this.p = (this.p & ~(C | V)) | (sum > 0xff ? C : 0) | (~(a ^ m) & (a ^ sum) & 0x80 ? V : 0);
      this.a = this.n = this.z = sum & 0xff;
      return;
    }
    let lo = (a & 0x0f) + (m & 0x0f) + c;
    if (lo >= 0x0a) lo = ((lo + 0x06) & 0x0f) + 0x10;
    let sum = (a & 0xf0) + (m & 0xf0) + lo;
    const signed = (((a & 0xf0) << 24) >> 24) + (((m & 0xf0) << 24) >> 24) + lo;
    if (sum >= 0xa0) sum += 0x60;
    this.p = (this.p & ~(C | V)) | (sum >= 0x100 ? C : 0) | (signed < -128 || signed > 127 ? V : 0);
    this.a = this.n = this.z = sum & 0xff;
    this.read(at);
  }

  private sbc(m: number, at: number): void {
    const { a } = this;
    const c = this.p & C;
    const diff = a - m - 1 + c;
    this.p = (this.p & ~(C | V)) | (diff >= 0 ? C : 0) | ((a ^ m) & (a ^ diff) & 0x80 ? V : 0);
    if (!(this.p & D)) {
      this.a = this.n = this.z = diff & 0xff;
      return;
    }
    let result = diff;
    if (result < 0) result -= 0x60;
    if ((a & 0x0f) - (m & 0x0f) + c - 1 < 0) result -= 0x06;
    this.a = this.n = this.z = result & 0xff;
    this.read(at);
  }

  private asl(v: number): number {
    this.p = (this.p & ~C) | (v >> 7);
    return (this.n = this.z = (v << 1) & 0xff);
  }

  private lsr(v: number): number {
    this.p = (this.p & ~C) | (v & 1);
    return (this.n = this.z = v >> 1);
  }

  private rol(v: number): number {
    const c = this.p & C;
    this.p = (this.p & ~C) | (v >> 7);
    return (this.n = this.z = ((v << 1) | c) & 0xff);
  }

  private ror(v: number): number {
    const c = this.p & C;
    this.p = (this.p & ~C) | (v & 1);
    return (this.n = this.z = (v >> 1) | (c << 7));
  }

  private inc(v: number): number {
    return (this.n = this.z = (v + 1) & 0xff);
  }

  private dec(v: number): number {
    return (this.n = this.z = (v - 1) & 0xff);
  }

  /** The first read of a read-modify-write, which reads twice. */
  private twice(at: number): number {
    const v = this.read(at);
    this.read(at);
    return v;
  }

  private branch(taken: boolean): void {
    const offset = this.next();
    if (!taken) return;
    this.skip(this.pc);
    const target = (this.pc + ((offset << 24) >> 24)) & 0xffff;
    if ((target ^ this.pc) & 0xff00) this.skip((this.pc & 0xff00) | (target & 0xff));
    this.pc = target;
  }

  private execute(opcode: number): void {
    const does = DOES[opcode];
    let at = 0;
    switch (WAY[opcode]) {
      case Way.None:
        break;
      case Way.Number:
        at = this.pc;
        this.pc = (at + 1) & 0xffff;
        break;
      case Way.Zp:
        at = this.next();
        break;
      case Way.ZpX:
        at = this.next();
        this.skip(at);
        at = (at + this.x) & 0xff;
        break;
      case Way.ZpY:
        at = this.next();
        this.skip(at);
        at = (at + this.y) & 0xff;
        break;
      case Way.Abs:
        at = this.word();
        break;
      case Way.AbsX:
        at = this.indexed(this.x, STORES[opcode]);
        break;
      case Way.AbsY:
        at = this.indexed(this.y, STORES[opcode]);
        break;
      case Way.IzX:
        at = this.next();
        this.skip(at);
        at = this.pointer((at + this.x) & 0xff);
        break;
      case Way.IzY:
        at = this.izy(STORES[opcode]);
        break;
      case Way.Izp:
        at = this.pointer(this.next());
        break;
    }
    const { cpu } = this;
    switch (does) {
      case Does.LDA:
        this.a = this.n = this.z = this.read(at);
        return;
      case Does.LDX:
        this.x = this.n = this.z = this.read(at);
        return;
      case Does.LDY:
        this.y = this.n = this.z = this.read(at);
        return;
      case Does.STA:
        return this.write(at, this.a);
      case Does.STX:
        return this.write(at, this.x);
      case Does.STY:
        return this.write(at, this.y);
      case Does.STZ:
        return this.write(at, 0);
      case Does.ORA:
        this.a = this.n = this.z = this.a | this.read(at);
        return;
      case Does.AND:
        this.a = this.n = this.z = this.a & this.read(at);
        return;
      case Does.EOR:
        this.a = this.n = this.z = this.a ^ this.read(at);
        return;
      case Does.ADC:
        return this.adc(this.read(at), WAY[opcode] === Way.Number ? this.pc : at);
      case Does.SBC:
        return this.sbc(this.read(at), WAY[opcode] === Way.Number ? this.pc : at);
      case Does.CMP:
        return this.compare(this.a, this.read(at));
      case Does.CPX:
        return this.compare(this.x, this.read(at));
      case Does.CPY:
        return this.compare(this.y, this.read(at));
      case Does.BIT: {
        const m = this.read(at);
        // On a number it only says whether any bits are the same. N keeps what it had.
        const n = this.n;
        this.z = this.a & m;
        if (WAY[opcode] === Way.Number) this.n = n;
        else {
          this.n = m;
          this.p = (this.p & ~V) | (m & V);
        }
        return;
      }
      case Does.ASL:
        return this.write(at, this.asl(this.twice(at)));
      case Does.LSR:
        return this.write(at, this.lsr(this.twice(at)));
      case Does.ROL:
        return this.write(at, this.rol(this.twice(at)));
      case Does.ROR:
        return this.write(at, this.ror(this.twice(at)));
      case Does.INC:
        return this.write(at, this.inc(this.twice(at)));
      case Does.DEC:
        return this.write(at, this.dec(this.twice(at)));
      case Does.TSB:
      case Does.TRB: {
        const v = this.twice(at);
        this.z = v & this.a;
        return this.write(at, does === Does.TSB ? v | this.a : v & ~this.a & 0xff);
      }
      case Does.RMB:
        return this.write(at, this.twice(at) & ~(1 << ((opcode >> 4) & 7)));
      case Does.SMB:
        return this.write(at, this.twice(at) | (1 << ((opcode >> 4) & 7)));
      case Does.BBR:
      case Does.BBS: {
        const bit = (this.twice(at) >> ((opcode >> 4) & 7)) & 1;
        return this.branch(bit === (does === Does.BBS ? 1 : 0));
      }

      case Does.BRA:
        return this.branch(true);
      case Does.BPL:
        return this.branch(!(this.n & N));
      case Does.BMI:
        return this.branch(!!(this.n & N));
      case Does.BVC:
        return this.branch(!(this.p & V));
      case Does.BVS:
        return this.branch(!!(this.p & V));
      case Does.BCC:
        return this.branch(!(this.p & C));
      case Does.BCS:
        return this.branch(!!(this.p & C));
      case Does.BNE:
        return this.branch(this.z !== 0);
      case Does.BEQ:
        return this.branch(this.z === 0);

      case Does.JMP:
        this.pc = this.word();
        return;
      case Does.JMI:
      case Does.JMX: {
        const from = this.word() + (does === Does.JMX ? this.x : 0);
        this.skip(this.pc - 1);
        const lo = this.read(from & 0xffff);
        this.pc = lo | (this.read((from + 1) & 0xffff) << 8);
        return;
      }
      case Does.JSR: {
        const lo = this.next();
        this.skip(0x100 | this.sp);
        this.push(this.pc >> 8);
        this.push(this.pc & 0xff);
        this.pc = lo | (this.read(this.pc) << 8);
        return;
      }
      case Does.RTS: {
        this.skip(this.pc);
        this.skip(0x100 | this.sp);
        const lo = this.pull();
        this.pc = lo | (this.pull() << 8);
        this.skip(this.pc);
        this.pc = (this.pc + 1) & 0xffff;
        return;
      }
      case Does.RTI: {
        this.skip(this.pc);
        this.skip(0x100 | this.sp);
        this.setFlags((this.pull() | U) & ~B);
        const lo = this.pull();
        this.pc = lo | (this.pull() << 8);
        return;
      }
      case Does.BRK:
        this.next();
        return this.interrupt(0xfffe, this.flags() | B | U);

      case Does.NOP1:
        return;
      case Does.NOP8:
        at = this.word();
        for (let i = 0; i < 4; i++) this.read(at);
        this.read(0xffff);
        return;
      case Does.NOPR:
        this.read(at);
        return;
    }
    // What's left is one byte long, and reads the next for nothing.
    this.skip(this.pc);
    switch (does) {
      case Does.NOP:
        return;
      case Does.ASLA:
        this.a = this.asl(this.a);
        return;
      case Does.LSRA:
        this.a = this.lsr(this.a);
        return;
      case Does.ROLA:
        this.a = this.rol(this.a);
        return;
      case Does.RORA:
        this.a = this.ror(this.a);
        return;
      case Does.INCA:
        this.a = this.inc(this.a);
        return;
      case Does.DECA:
        this.a = this.dec(this.a);
        return;
      case Does.INX:
        this.x = this.inc(this.x);
        return;
      case Does.INY:
        this.y = this.inc(this.y);
        return;
      case Does.DEX:
        this.x = this.dec(this.x);
        return;
      case Does.DEY:
        this.y = this.dec(this.y);
        return;
      case Does.TAX:
        this.x = this.n = this.z = this.a;
        return;
      case Does.TXA:
        this.a = this.n = this.z = this.x;
        return;
      case Does.TAY:
        this.y = this.n = this.z = this.a;
        return;
      case Does.TYA:
        this.a = this.n = this.z = this.y;
        return;
      case Does.TSX:
        this.x = this.n = this.z = this.sp;
        return;
      case Does.TXS:
        this.sp = this.x;
        return;
      case Does.PHA:
        return this.push(this.a);
      case Does.PHX:
        return this.push(this.x);
      case Does.PHY:
        return this.push(this.y);
      case Does.PHP:
        return this.push(this.flags() | B | U);
      case Does.PLA:
        this.skip(0x100 | this.sp);
        this.a = this.n = this.z = this.pull();
        return;
      case Does.PLX:
        this.skip(0x100 | this.sp);
        this.x = this.n = this.z = this.pull();
        return;
      case Does.PLY:
        this.skip(0x100 | this.sp);
        this.y = this.n = this.z = this.pull();
        return;
      case Does.PLP:
        this.skip(0x100 | this.sp);
        this.setFlags((this.pull() | U) & ~B);
        return;
      case Does.CLC:
        this.p &= ~C;
        return;
      case Does.SEC:
        this.p |= C;
        return;
      case Does.CLI:
        this.p &= ~I;
        return;
      case Does.SEI:
        this.p |= I;
        return;
      case Does.CLV:
        this.p &= ~V;
        return;
      case Does.CLD:
        this.p &= ~D;
        return;
      case Does.SED:
        this.p |= D;
        return;
      case Does.WAI:
        this.skip(this.pc);
        cpu.waiting = true;
        return;
      case Does.STP:
        this.skip(this.pc);
        cpu.stopped = true;
        return;
    }
  }
}
