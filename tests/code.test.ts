import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Store } from '../src/app/store';
import type { Simulation } from '../src/app/simulation';
import { ASM6502 } from '../src/code/asm6502';
import type { CodeState } from '../src/code/protocol';
import { CodeSession } from '../src/code/session';
import { THEMES, themeOf } from '../src/code/themes';
import { AsmError, assemble } from '../src/engine/asm65c02';
import { SOURCE_MAX } from '../src/engine/circuit';
import { readDoc } from '../src/engine/document';
import { ENCODE } from '../src/engine/opcodes65c02';
import { COUNTER_SOURCE } from '../src/engine/roms6502';
import { Bench } from './helpers/bench';

const errorsIn = (source: string): [number, string][] => {
  try {
    assemble(source.split('\n'));
    return [];
  } catch (err) {
    return (err as AsmError).all.map((e) => [e.line, e.reason]);
  }
};

describe('assembler errors', () => {
  it('finds every bad line, each once, in order', () => {
    expect(errorsIn('JMP nowhere\nNOP\nXYZ\nLDA #$1\nSTX #1').map(([line]) => line)).toEqual([1, 3, 5]);
  });
  it('leaves a ; inside text alone', () => {
    expect([...assemble(['.ascii "a;b" ; said "so"'])]).toEqual([0x61, 0x3b, 0x62]);
  });
});

describe('6502 in the editor', () => {
  const messy = [
    '; top',
    'LED=$6000',
    'start:LDA   #$01 ; on',
    'STA LED; show',
    'a_rather_long_label: NOP',
    '  ; inside',
    'text: .ascii "a;  b"',
    'loop:',
    '',
    'JMP loop',
  ].join('\n');

  it('tidies up without changing a byte, and only once', () => {
    const tidy = ASM6502.format!(messy);
    expect([...assemble(tidy.split('\n'))]).toEqual([...assemble(messy.split('\n'))]);
    expect(ASM6502.format!(tidy)).toBe(tidy);
    expect(tidy.split('\n')[0]).toBe('; top');
    const column = tidy.split('\n')[2].indexOf('LDA');
    expect(tidy.split('\n')[3].indexOf('STA')).toBe(column);
  });

  const labels = (before: string, source = ''): string[] =>
    ASM6502.suggest(before, () => source)?.options.map((o) => o.label) ?? [];
  it('suggests instructions first, then names', () => {
    expect(labels('  LD')).toContain('LDA');
    expect(labels('loop: ld')).toContain('lda');
    expect(labels('  .b')).toContain('.byte');
    expect(labels('  JMP lo', 'loop: NOP\nLED = $6000')).toEqual(['loop', 'LED']);
  });
  it('suggests nothing in numbers, text and comments', () => {
    for (const before of ['  LDA #$A', '  .ascii "lo', '  NOP ; lo', '  LDA '])
      expect(labels(before, 'A: NOP')).toEqual([]);
  });
  it('says what every instruction does', () => {
    const said = ASM6502.suggest('x', () => '')!.options;
    expect(said).toHaveLength(ENCODE.size);
    expect(said.filter((s) => !s.detail)).toEqual([]);
  });
});

describe('themes', () => {
  it('start with Solarized Light, also for one that isn’t known', () => {
    expect(THEMES[0].id).toBe('solarized-light');
    expect(themeOf(null).id).toBe('solarized-light');
    expect(themeOf('gone').id).toBe('solarized-light');
  });
});

describe('code in a circuit', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('window', { setTimeout, clearTimeout, addEventListener: () => {} });
    vi.stubGlobal('document', { hidden: false, addEventListener: () => {} });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const pins = Array.from({ length: 28 }, (_, i) => (i < 14 ? `f${i + 1}` : `e${28 - i}`));
  const circuit = () => new Bench(false).part('rom', 'AT28C256', pins).doc;
  function open() {
    const store = new Store(circuit());
    const states: CodeState[] = [];
    const session = new CodeSession(store, {} as Simulation, (s) => states.push(s));
    session.open('rom');
    let seq = 0;
    const type = (source: string, at = states.at(-1)!.circuit): void =>
      session.handle({ do: 'source', circuit: at, part: 'rom', seq: ++seq, source });
    return {
      store,
      session,
      type,
      rom: () => store.doc.parts.find((p) => p.id === 'rom')!,
      editor: () => states.at(-1)!.editor!,
    };
  }

  it('opens with the starter, and writes it only when asked', () => {
    const { session, rom, editor } = open();
    expect(editor().source).toBe(COUNTER_SOURCE.join('\n'));
    expect(editor().written).toBe(false);
    expect(rom().source).toBeUndefined();
    session.handle({ do: 'write' });
    expect(editor().written).toBe(true);
    expect(rom().data).toBeTruthy();
  });

  it('keeps what’s typed in the circuit, broken or not, and leaves the chip as it was', () => {
    const { session, store, type, rom, editor } = open();
    session.handle({ do: 'write' });
    const held = rom().data;
    store.markSaved();
    type('  LDQ');
    vi.runAllTimers();
    expect(rom().source).toBe('  LDQ');
    expect(store.changed).toBe(true);
    expect(editor().problems).toEqual([{ line: 1, text: 'Unknown instruction "LDQ"' }]);
    session.handle({ do: 'write' });
    expect(rom().data).toBe(held);
    type('  NOP');
    session.handle({ do: 'write' });
    expect(editor().written).toBe(true);
    expect(rom().data).not.toBe(held);
  });

  it('keeps the last word when it’s closed straight after', () => {
    const { session, type, rom } = open();
    type('  INX');
    session.close();
    expect(rom().source).toBe('  INX');
  });

  it('survives undoing a change to the circuit', () => {
    const { store, type, rom } = open();
    store.update((doc) => void (doc.name = 'Renamed'));
    type('  INX');
    vi.runAllTimers();
    store.undo();
    expect(rom().source).toBe('  INX');
  });

  it('doesn’t carry code over into the next circuit', () => {
    const { store, type, rom } = open();
    const first = store.opened;
    type('  INX');
    store.replace(circuit());
    vi.runAllTimers();
    type('  INY', first);
    vi.runAllTimers();
    expect(rom().source).toBeUndefined();
  });

  it('is never cut without saying so', () => {
    const doc = circuit();
    doc.parts[1].source = ';'.repeat(SOURCE_MAX);
    const fits = readDoc(JSON.parse(JSON.stringify(doc)));
    expect('doc' in fits && [fits.doc.parts[1].source?.length, fits.notes]).toEqual([SOURCE_MAX, []]);
    doc.parts[1].source += ';';
    const over = readDoc(JSON.parse(JSON.stringify(doc)));
    expect('doc' in over && over.notes).toHaveLength(1);
  });
});
