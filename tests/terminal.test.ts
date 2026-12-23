import { describe, expect, it } from 'vitest';
import { asKeys, typed } from '../src/code/terminal';
import { Terminal } from '../src/engine/terminal';

const bytes = (text: string): number[] => [...text].map((c) => c.charCodeAt(0));
const shown = (...texts: string[]): Terminal => {
  const terminal = new Terminal();
  for (const text of texts) terminal.write(bytes(text));
  return terminal;
};

describe('a terminal', () => {
  it('goes back to the left at CR, down at LF, and back one at BS', () => {
    expect(shown('one\r\ntwo').text).toBe('one\ntwo');
    expect(shown('one\ntwo').text).toBe('one\n   two');
    expect(shown('abc\rX').text).toBe('Xbc');
    expect(shown('abc\b\bX').text).toBe('aXc');
    expect(shown('\b\bX').text).toBe('X');
    expect(shown('a\tb').text).toBe('a       b');
  });

  it('goes on at the next line past its last column', () => {
    const { text } = shown('x'.repeat(81));
    expect(text).toBe(`${'x'.repeat(80)}\nx`);
  });

  it('shows where the cursor is, on a space where there is nothing', () => {
    expect(shown('ab\r\nc').screen).toEqual({ text: 'ab\nc ', cursor: 4 });
    expect(shown('abc\r').screen).toEqual({ text: 'abc', cursor: 0 });
    expect(shown().screen).toEqual({ text: ' ', cursor: 0 });
  });

  it('clears and moves about as a VT100 does', () => {
    expect(shown('ab\r\ncd', '\x1b[2J', '\x1b[H', 'new').text.endsWith('new')).toBe(true);
    expect(shown('\x1b[2;3Hx').text).toBe('\n  x');
    expect(shown('abcdef\x1b[3D\x1b[K').text).toBe('abc');
    expect(shown('abc\x1b[1mdef\x1b[0m').text).toBe('abcdef');
    // A code cut in two by the end of a piece is still one.
    expect(shown('abc\x1b[', '2DX').text).toBe('aXc');
  });

  it('keeps the lines that have gone off the top, but not for ever', () => {
    const terminal = new Terminal();
    for (let i = 0; i < 2000; i++) terminal.write(bytes(`line ${i}\r\n`));
    expect(terminal.lines.length).toBeLessThanOrEqual(500);
    expect(terminal.text).toContain('line 1999');
    expect(terminal.text).toContain('line 1600\n');
    expect(terminal.text).not.toContain('line 1000\n');
  });
});

describe('typing into it', () => {
  it('works out what was typed from what a phone keyboard leaves behind', () => {
    expect(typed('  ', '  a')).toBe('a');
    expect(typed('  prin', '  print ')).toBe('t ');
    // It rubbed the word out and put another there.
    expect(typed('  prnit', '  print')).toBe('\b\b\bint');
    expect(typed('  ', ' ')).toBe('\b');
  });

  it('sends only what a keyboard has keys for', () => {
    expect(asKeys('10 PRINT \u201cHI\u201d\r\n20 GOTO 10\n')).toBe('10 PRINT "HI"\r20 GOTO 10\r');
    expect(asKeys('caf\u00e9 \u2019')).toBe("caf '");
  });
});
