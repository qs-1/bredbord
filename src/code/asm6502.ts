// 6502 assembly, as the assembler in src/engine/asm65c02.ts takes it: colours, suggestions and layout.

import type { StreamParser } from '@codemirror/language';
import { commentAt } from '../engine/asm65c02';
import { ENCODE } from '../engine/opcodes65c02';
import type { Language, Suggestion } from './language';

const DIRECTIVES: Readonly<Record<string, string>> = {
  '.org': 'Carry on at an address',
  '.byte': 'Bytes',
  '.word': '16-bit words',
  '.ascii': 'Text',
  '.include': '"basic": Microsoft BASIC',
};

/** What each instruction does; the numbered ones (BBR0–7…) go by their letters. */
const MEANINGS: Readonly<Record<string, string>> = {
  ADC: 'Add to A with carry',
  AND: 'A and memory',
  ASL: 'Shift left',
  BBR: 'Branch if bit is 0',
  BBS: 'Branch if bit is 1',
  BCC: 'Branch if carry clear',
  BCS: 'Branch if carry set',
  BEQ: 'Branch if equal',
  BIT: 'Test bits',
  BMI: 'Branch if minus',
  BNE: 'Branch if not equal',
  BPL: 'Branch if plus',
  BRA: 'Branch always',
  BRK: 'Software interrupt',
  BVC: 'Branch if overflow clear',
  BVS: 'Branch if overflow set',
  CLC: 'Clear carry',
  CLD: 'Clear decimal mode',
  CLI: 'Let interrupts in',
  CLV: 'Clear overflow',
  CMP: 'Compare with A',
  CPX: 'Compare with X',
  CPY: 'Compare with Y',
  DEC: 'Take 1 away',
  DEX: 'Take 1 from X',
  DEY: 'Take 1 from Y',
  EOR: 'A exclusive-or memory',
  INC: 'Add 1',
  INX: 'Add 1 to X',
  INY: 'Add 1 to Y',
  JMP: 'Jump',
  JSR: 'Call a subroutine',
  LDA: 'Load A',
  LDX: 'Load X',
  LDY: 'Load Y',
  LSR: 'Shift right',
  NOP: 'Do nothing',
  ORA: 'A or memory',
  PHA: 'Push A',
  PHP: 'Push flags',
  PHX: 'Push X',
  PHY: 'Push Y',
  PLA: 'Pull A',
  PLP: 'Pull flags',
  PLX: 'Pull X',
  PLY: 'Pull Y',
  RMB: 'Clear a bit',
  ROL: 'Rotate left',
  ROR: 'Rotate right',
  RTI: 'Return from interrupt',
  RTS: 'Return from subroutine',
  SBC: 'Subtract from A with borrow',
  SEC: 'Set carry',
  SED: 'Set decimal mode',
  SEI: 'Keep interrupts out',
  SMB: 'Set a bit',
  STA: 'Store A',
  STP: 'Stop the clock',
  STX: 'Store X',
  STY: 'Store Y',
  STZ: 'Store 0',
  TAX: 'Copy A to X',
  TAY: 'Copy A to Y',
  TRB: 'Test and clear bits',
  TSB: 'Test and set bits',
  TSX: 'Copy stack pointer to X',
  TXA: 'Copy X to A',
  TXS: 'Copy X to stack pointer',
  TYA: 'Copy Y to A',
  WAI: 'Wait for an interrupt',
};

const INSTRUCTIONS: readonly Suggestion[] = [...ENCODE.keys()]
  .sort()
  .map((label) => ({ label, detail: MEANINGS[label.replace(/\d$/, '')] }));
const DIRECTIVE_LIST: readonly Suggestion[] = Object.entries(DIRECTIVES).map(([label, detail]) => ({ label, detail }));

const LABEL = /^([A-Za-z_]\w*):/;
const EQUATE = /^([A-Za-z_]\w*)\s*=/;

interface State {
  /** The instruction on this line has gone by: what follows is what it works on. */
  operand: boolean;
  /** Where the last instruction stood, so the next line starts there. */
  column: number;
}

const grammar: StreamParser<State> = {
  name: 'asm6502',
  startState: () => ({ operand: false, column: 0 }),
  copyState: (s) => ({ ...s }),
  token(stream, state) {
    if (stream.sol()) state.operand = false;
    if (stream.eatSpace()) return null;
    if (stream.peek() === ';') {
      stream.skipToEnd();
      return 'comment';
    }
    if (stream.match(/^"[^"]*"?/)) return 'string';
    if (stream.match(/^(\$[0-9A-Fa-f]+|%[01]+|\d+)/)) return 'number';
    if (!state.operand) {
      if (stream.match(/^[A-Za-z_]\w*(?=:)/)) {
        stream.eat(':');
        return 'labelName';
      }
      if (stream.match(/^[A-Za-z_]\w*(?=\s*=)/)) {
        state.operand = true;
        state.column = 0;
        return 'labelName';
      }
      const column = stream.column();
      const word = stream.match(/^\.?[A-Za-z_]\w*/) as RegExpMatchArray | null;
      if (word) {
        state.operand = true;
        state.column = column;
        if (word[0].startsWith('.')) return word[0].toLowerCase() in DIRECTIVES ? 'meta' : 'invalid';
        return ENCODE.has(word[0].toUpperCase()) ? 'keyword' : 'invalid';
      }
    }
    if (stream.match(/^[XYA]\b/i)) return 'keyword';
    if (stream.match(/^[A-Za-z_]\w*/)) return 'labelName';
    stream.next();
    return 'operator';
  },
  indent: (state) => state.column,
  languageData: {
    commentTokens: { line: ';' },
    closeBrackets: { brackets: ['(', '"'] },
  },
};

/** Every label and name the code makes, with what it is. */
function names(source: string): Suggestion[] {
  const out = new Map<string, Suggestion>();
  for (const raw of source.split('\n')) {
    const line = raw.trimStart();
    const label = LABEL.exec(line)?.[1];
    const equate = label ? undefined : EQUATE.exec(line)?.[1];
    if (label) out.set(label, { label });
    else if (equate)
      out.set(equate, { label: equate, detail: line.slice(line.indexOf('=') + 1, commentAt(line)).trim() });
  }
  return [...out.values()];
}

function suggest(before: string, source: () => string): { word: string; options: Suggestion[] } | null {
  if (commentAt(before) < before.length || (before.match(/"/g)?.length ?? 0) % 2) return null;
  const rest = before.trimStart().replace(LABEL, '').trimStart();
  const first = /^\.?\w*$/.exec(rest)?.[0];
  if (first) {
    // As it's being typed: lda gets lda, not LDA.
    const lower = first === first.toLowerCase();
    const options = first.startsWith('.')
      ? DIRECTIVE_LIST
      : INSTRUCTIONS.map((s) => (lower ? { ...s, label: s.label.toLowerCase() } : s));
    return { word: first, options: [...options] };
  }
  // A number's digits aren't a name, nor is the A in $A.
  const word = /(?:^|[^$%\w])([A-Za-z_]\w*)$/.exec(rest)?.[1];
  return word && word !== rest ? { word, options: names(source()) } : null;
}

/** The furthest right a long label or line pushes the columns after it. */
const WIDEST_LABEL = 16;
const WIDEST_CODE = 40;

/** Labels at the left, instructions in one column, comments after code in another. Nothing else changes. */
function format(source: string): string {
  const lines = source.split('\n').map((raw) => {
    const at = commentAt(raw);
    const comment = raw.slice(at).trimEnd();
    let code = raw.slice(0, at).trim();
    const label = LABEL.exec(code)?.[0] ?? '';
    code = code.slice(label.length).trim();
    const equate = !label && EQUATE.test(code);
    if (!equate) code = code.replace(/^(\S+)\s+/, '$1 ');
    return { label, code, comment, equate, flush: /^;/.test(raw) };
  });
  const column = Math.max(
    8,
    ...lines.map((l) => (l.label && l.code && l.label.length < WIDEST_LABEL ? l.label.length + 1 : 0)),
  );
  const laid = lines.map((l) => {
    if (l.equate) return l.code;
    if (!l.code) return l.label;
    return `${l.label && l.label.length >= column ? `${l.label} ` : l.label.padEnd(column)}${l.code}`;
  });
  const aside = Math.max(
    0,
    ...laid.map((text, i) => (text && lines[i].comment && text.length < WIDEST_CODE ? text.length + 2 : 0)),
  );
  return laid
    .map((text, i) => {
      const { comment, flush } = lines[i];
      if (!comment) return text;
      if (!text) return flush ? comment : ' '.repeat(column) + comment;
      return `${text.length >= aside ? `${text}  ` : text.padEnd(aside)}${comment}`;
    })
    .join('\n');
}

export const ASM6502: Language = {
  id: 'asm6502',
  name: '6502 assembly',
  indent: 8,
  symbols: [
    ['#', '$', '%', ',', '(', ')', ':', ';', '.', '<', '>'],
    ['=', '+', '-', '"'],
  ],
  grammar: grammar as StreamParser<unknown>,
  suggest,
  format,
};
