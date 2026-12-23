// Assembles Microsoft's 6502 BASIC from its own source, which was written in 1976-78 for MACRO-10, the assembler of a
// PDP-10. This knows just as much of MACRO-10 as that one file uses.
//
// Conditionals and macros hold their bodies in <angle brackets>, which are also what an expression is grouped with. The
// 6502's ways of addressing are part of an instruction's name: LDAI is LDA #, LDADY is LDA (zp),Y and JMPD is JMP ().

const IMPLIED = {
  BRK: 0x00, PHP: 0x08, CLC: 0x18, PLP: 0x28, SEC: 0x38, RTI: 0x40, PHA: 0x48, CLI: 0x58, RTS: 0x60, PLA: 0x68,
  SEI: 0x78, DEY: 0x88, TXA: 0x8a, TYA: 0x98, TXS: 0x9a, TAY: 0xa8, TAX: 0xaa, CLV: 0xb8, TSX: 0xba, INY: 0xc8,
  DEX: 0xca, CLD: 0xd8, INX: 0xe8, NOP: 0xea, SED: 0xf8,
}; // prettier-ignore
const BRANCH = { BPL: 0x10, BMI: 0x30, BVC: 0x50, BVS: 0x70, BCC: 0x90, BCS: 0xb0, BNE: 0xd0, BEQ: 0xf0 };
/** Opcodes by way of addressing: immediate, zero page, zero page X (or Y), absolute, absolute X, absolute Y, (zp),Y, A. */
const OPS = {
  ORA: { i: 0x09, z: 0x05, zx: 0x15, a: 0x0d, ax: 0x1d, ay: 0x19, dy: 0x11 },
  AND: { i: 0x29, z: 0x25, zx: 0x35, a: 0x2d, ax: 0x3d, ay: 0x39, dy: 0x31 },
  EOR: { i: 0x49, z: 0x45, zx: 0x55, a: 0x4d, ax: 0x5d, ay: 0x59, dy: 0x51 },
  ADC: { i: 0x69, z: 0x65, zx: 0x75, a: 0x6d, ax: 0x7d, ay: 0x79, dy: 0x71 },
  STA: { z: 0x85, zx: 0x95, a: 0x8d, ax: 0x9d, ay: 0x99, dy: 0x91 },
  LDA: { i: 0xa9, z: 0xa5, zx: 0xb5, a: 0xad, ax: 0xbd, ay: 0xb9, dy: 0xb1 },
  CMP: { i: 0xc9, z: 0xc5, zx: 0xd5, a: 0xcd, ax: 0xdd, ay: 0xd9, dy: 0xd1 },
  SBC: { i: 0xe9, z: 0xe5, zx: 0xf5, a: 0xed, ax: 0xfd, ay: 0xf9, dy: 0xf1 },
  ASL: { acc: 0x0a, z: 0x06, zx: 0x16, a: 0x0e, ax: 0x1e },
  ROL: { acc: 0x2a, z: 0x26, zx: 0x36, a: 0x2e, ax: 0x3e },
  LSR: { acc: 0x4a, z: 0x46, zx: 0x56, a: 0x4e, ax: 0x5e },
  ROR: { acc: 0x6a, z: 0x66, zx: 0x76, a: 0x6e, ax: 0x7e },
  STX: { z: 0x86, zy: 0x96, a: 0x8e },
  LDX: { i: 0xa2, z: 0xa6, zy: 0xb6, a: 0xae, ay: 0xbe },
  STY: { z: 0x84, zx: 0x94, a: 0x8c },
  LDY: { i: 0xa0, z: 0xa4, zx: 0xb4, a: 0xac, ax: 0xbc },
  DEC: { z: 0xc6, zx: 0xd6, a: 0xce, ax: 0xde },
  INC: { z: 0xe6, zx: 0xf6, a: 0xee, ax: 0xfe },
  CPX: { i: 0xe0, z: 0xe4, a: 0xec },
  CPY: { i: 0xc0, z: 0xc4, a: 0xcc },
  BIT: { z: 0x24, a: 0x2c },
  JMP: { a: 0x4c },
  JSR: { a: 0x20 },
}; // prettier-ignore
/** Lines that are only for the printed listing, or for the PDP-10. */
const IGNORED = /^(TITLE|SUBTTL|SEARCH|SALL|PAGE|XLIST|LIST|PRINTX|PURGE|\.XCREF|\.CREF|IF1|IF2)$/;
/** Names of the source's macros that are easier done here than spelled out: they go through a text a letter at a time. */
const TEXTS = /^(DT|DC|DCI|DCE)$/;

/**
 * Assembles `source`, and gives what's in memory (undefined where nothing was put) and what every name stands for.
 */
export function assemble(source) {
  const text = source.replace(/\r/g, '').replace(/\f/g, '');
  let symbols = new Map();
  let memory = [];
  for (const pass of [1, 2]) {
    // The second pass knows every name from the start, so it can use one further on.
    const run = new Pass(pass, symbols);
    run.block(text);
    symbols = run.symbols;
    memory = run.memory;
  }
  return { memory, symbols: new Map([...symbols].map(([name, { value }]) => [name, value])) };
}

class Pass {
  memory = [];
  at = 0;
  radix = 10;
  macros = new Map();
  /** For labels a macro makes up afresh each time it's used, %Q in the source. */
  made = 0;

  constructor(pass, symbols) {
    this.pass = pass;
    this.symbols = symbols;
  }

  fail(why, near) {
    throw new Error(`${why}: ${String(near).trim().split('\n')[0]}`);
  }

  byte(v) {
    this.memory[this.at++] = v & 0xff;
  }

  word(v) {
    this.byte(v);
    this.byte(v >> 8);
  }

  /** Works through a piece of source, statement by statement. */
  block(src) {
    let i = 0;
    const space = () => {
      for (;;) {
        while (i < src.length && /\s/.test(src[i])) i++;
        if (src[i] !== ';') return;
        while (i < src.length && src[i] !== '\n') i++;
      }
    };
    for (;;) {
      space();
      if (i >= src.length) return;
      const rest = src.slice(i);
      const label = /^([A-Z$%.][A-Z0-9$%.]*)::?!?/i.exec(rest);
      if (label && /:/.test(label[0])) {
        this.define(label[1].toUpperCase(), this.at, true);
        i += label[0].length;
        continue;
      }
      const set = /^([A-Z$%.][A-Z0-9$%.]*)[ \t]*==?/i.exec(rest);
      if (set) {
        const end = lineEnd(src, i + set[0].length);
        this.define(set[1].toUpperCase(), this.value(src.slice(i + set[0].length, end)), false);
        i = end;
        continue;
      }
      const word = /^\.?[A-Z$%][A-Z0-9$%]*/i.exec(rest)?.[0].toUpperCase() ?? '';
      const after = i + word.length;
      if (word === 'END' && /^\s+\$Z/.test(src.slice(after))) return;
      if (word === 'COMMENT') {
        const mark = /\S/.exec(src.slice(after));
        i = src.indexOf(mark[0], after + mark.index + 1) + 1;
        continue;
      }
      if (word === 'IFE' || word === 'IFN' || word === 'IFNDEF') {
        const open = bracket(src, after);
        const about = src.slice(after, src.lastIndexOf(',', open.from));
        const yes = word === 'IFNDEF' ? !this.known(about.trim()) : (this.value(about) === 0) === (word === 'IFE');
        if (yes) this.block(src.slice(open.from + 1, open.to));
        i = open.to + 1;
        continue;
      }
      if (word === 'IF1' || word === 'IF2') {
        i = bracket(src, after).to + 1;
        continue;
      }
      if (word === 'DEFINE') {
        const open = bracket(src, after);
        const [, name, param] = /^\s*([A-Z0-9]+)\s*(?:\(([^)]*)\))?/i.exec(src.slice(after, open.from));
        this.macros.set(name.toUpperCase(), { param, body: src.slice(open.from + 1, open.to) });
        i = open.to + 1;
        continue;
      }
      if (word === 'REPEAT') {
        const open = bracket(src, after);
        const times = this.value(src.slice(after, src.lastIndexOf(',', open.from)));
        for (let n = 0; n < times; n++) this.block(src.slice(open.from + 1, open.to));
        i = open.to + 1;
        continue;
      }
      const end = lineEnd(src, after);
      const arg = src.slice(after, end).trim();
      i = end;
      if (IGNORED.test(word)) i = src.indexOf('\n', after) < 0 ? src.length : src.indexOf('\n', after);
      else this.statement(word, arg, src.slice(i - (end - after) - word.length, end));
    }
  }

  statement(op, arg, line) {
    if (op === 'ORG') this.at = this.value(arg);
    else if (op === 'BLOCK') this.at += this.value(arg);
    else if (op === 'RADIX') this.radix = parseInt(arg, 10);
    else if (op === 'ADR') this.word(this.value(arg));
    // A PDP-10 word in two halves: only the right one is the byte.
    else if (op === 'XWD') this.byte(this.value(arg.slice(arg.indexOf(',') + 1)));
    else if (TEXTS.test(op)) {
      const text = /^\(?"(.*)"\)?$/.exec(arg)?.[1] ?? this.fail('Not a text', line);
      const by = op === 'DCI' ? 1 : op === 'DCE' ? 2 : 0;
      if (by) this.define('Q', this.symbols.get('Q').value + by, false);
      // Words in a list have the top bit of their last letter set, to tell where each ends.
      [...text].forEach((c, k) => this.byte(c.charCodeAt(0) | (op !== 'DT' && k === text.length - 1 ? 0x80 : 0)));
    } else if (this.macros.has(op)) {
      const { param, body } = this.macros.get(op);
      const inner = /^\((.*)\)$/s.exec(arg)?.[1] ?? arg;
      const own = `%${++this.made}`;
      this.block(
        (param ? body.replace(new RegExp(`(?<![A-Z0-9%])${param}(?![A-Z0-9])`, 'g'), () => inner) : body).replace(
          /%Q/g,
          own,
        ),
      );
    } else if (op in IMPLIED) this.byte(IMPLIED[op]);
    else if (op in BRANCH) {
      const by = this.value(arg) - (this.at + 2);
      if (this.pass === 2 && (by < -128 || by > 127)) this.fail(`Too far to branch (${by})`, line);
      this.byte(BRANCH[op]);
      this.byte(by);
    } else if (op === 'JMPD') {
      this.byte(0x6c);
      this.word(this.value(arg));
    } else if (op in OPS) this.instruction(op, arg, line);
    else if (OPS[op.slice(0, -1)]?.i !== undefined && op.endsWith('I')) {
      this.byte(OPS[op.slice(0, -1)].i);
      this.byte(this.value(arg));
    } else if (OPS[op.slice(0, -2)]?.dy !== undefined && op.endsWith('DY')) {
      this.byte(OPS[op.slice(0, -2)].dy);
      this.byte(this.value(arg));
    } else {
      // Bytes, as they are or after EXP.
      for (const one of (op === 'EXP' && arg ? arg : line).replace(/;.*/, '').split(',')) this.byte(this.value(one));
    }
  }

  instruction(op, arg, line) {
    const ways = OPS[op];
    const [, what, , by] = /^(.*?)(,([XY]?),?)?$/s.exec(arg.replace(/\s+/g, ' ').trim());
    if (what.trim() === 'A' && ways.acc) return this.byte(ways.acc);
    const at = this.value(what);
    // Something not known yet in the first pass is further on, so not in page 0.
    const zero = at >= 0 && at < 256 && !this.unknown;
    const index = (by ?? '').toLowerCase();
    if (zero && ways[`z${index}`] !== undefined) {
      this.byte(ways[`z${index}`]);
      this.byte(at);
    } else {
      this.byte(ways[`a${index}`] ?? this.fail('No such way to address', line));
      this.word(at);
    }
  }

  /** Only the first six letters of a name count. */
  known(name) {
    return this.symbols.get(name.slice(0, 6));
  }

  define(full, value, label) {
    const name = full.startsWith('%') ? full : full.slice(0, 6);
    const was = this.symbols.get(name);
    if (label && this.pass === 2 && was?.value !== value) this.fail(`${name} moved between passes`, value);
    this.symbols.set(name, { value, label });
  }

  /** What an expression comes to. `&` and `!` (or) bind closest, then `*` and `/`, then `+` and `-`. */
  value(source) {
    const s = source.replace(/;.*/g, '').trim();
    let i = 0;
    this.unknown = false;
    const skip = () => {
      while (/\s/.test(s[i] ?? '')) i++;
    };
    const one = () => {
      skip();
      if (s[i] === '-') return (i++, -one());
      if (s[i] === '<' || s[i] === '(') {
        i++;
        const v = sum();
        skip();
        if (s[i] !== '>' && s[i] !== ')') this.fail('Not closed', s);
        i++;
        return v;
      }
      if (s[i] === '"') {
        const v = s.charCodeAt(i + 1);
        i += 3;
        return v;
      }
      const radix = /^\^([ODB])([0-9]+)/.exec(s.slice(i));
      if (radix) {
        i += radix[0].length;
        return parseInt(radix[2], { O: 8, D: 10, B: 2 }[radix[1]]);
      }
      const number = /^[0-9]+/.exec(s.slice(i));
      if (number) {
        i += number[0].length;
        return parseInt(number[0], number[0].length === 1 ? 10 : this.radix);
      }
      const name = /^[A-Z$%.][A-Z0-9$%.]*/i.exec(s.slice(i))?.[0].toUpperCase();
      if (!name) this.fail('Not understood', s);
      i += name.length;
      if (name === '.') return this.at;
      const symbol = name.startsWith('%') ? this.symbols.get(name) : this.known(name);
      if (symbol) return symbol.value;
      if (this.pass === 2) this.fail(`${name} isn't anything`, s);
      this.unknown = true;
      return 0x7fff;
    };
    const chain = (next, does) => () => {
      let v = next();
      for (;;) {
        skip();
        const f = does[s[i]];
        if (!f) return v;
        i++;
        v = f(v, next());
      }
    };
    const logic = chain(one, { '&': (a, b) => a & b, '!': (a, b) => a | b });
    const product = chain(logic, { '*': (a, b) => a * b, '/': (a, b) => Math.trunc(a / b) });
    const sum = chain(product, { '+': (a, b) => a + b, '-': (a, b) => a - b });
    const v = sum();
    skip();
    if (i < s.length) this.fail('Left over', s.slice(i));
    return v;
  }
}

/** Where the statement at `from` ends: the end of its line, or a comment. Quoted characters are passed over. */
function lineEnd(src, from) {
  let i = from;
  while (i < src.length && src[i] !== '\n' && src[i] !== ';') i = src[i] === '"' ? quoteEnd(src, i) : i + 1;
  return i;
}

/** Past the quoted text at `i`; or past the quote alone, if it isn't closed on its line. */
function quoteEnd(src, i) {
  const close = src.indexOf('"', i + 1);
  const line = src.indexOf('\n', i);
  return close < 0 || (line >= 0 && close > line) ? i + 1 : close + 1;
}

/** The body in angle brackets after the next `,<` or `<` that follows a name's arguments. */
function bracket(src, from) {
  const from2 = /,\s*</.exec(src.slice(from));
  const start = from + from2.index + from2[0].length - 1;
  let deep = 0;
  for (let i = start; i < src.length;) {
    if (src[i] === ';') {
      while (i < src.length && src[i] !== '\n') i++;
    } else if (src[i] === '"') i = quoteEnd(src, i);
    else {
      if (src[i] === '<') deep++;
      if (src[i] === '>' && --deep === 0) return { from: start, to: i };
      i++;
    }
  }
  throw new Error(`Never closed: ${src.slice(from, from + 60)}`);
}
