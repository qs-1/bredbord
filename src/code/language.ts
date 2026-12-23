// What the Code editor needs to know about a language. Each language is one file here (asm6502.ts), with
// no editor code in it, so the desk, the phone app's desk and the tests can use it without the editor.

import type { StreamParser } from '@codemirror/language';

export interface Suggestion {
  label: string;
  /** A few words about it, shown beside it. */
  detail?: string;
}

/** Code to start from. */
export interface Example {
  title: string;
  source: string;
}

/** Examples kept as files of their own, each called what its file is. */
export const byName = (files: Readonly<Record<string, string>>): Example[] =>
  Object.entries(files)
    .map(([path, source]) => ({ title: /([^/]+)\.\w+$/.exec(path)![1], source: source.replace(/\r\n/g, '\n') }))
    .sort((a, b) => a.title.localeCompare(b.title));

export interface Language {
  id: string;
  /** As people call it: "6502 assembly". */
  name: string;
  /** How far Tab goes, in spaces. */
  indent: number;
  /**
   * What phone keyboards hide and this language uses, a row of keys each, for the bar over the keyboard.
   * Moving keys (Tab, left, right) join the last row.
   */
  symbols: readonly (readonly string[])[];
  /** Splits a line into coloured pieces; the names it gives them are in themes.ts. */
  grammar: StreamParser<unknown>;
  /** What could be meant by the word being typed at the end of `before`, the line up to the cursor; null for nothing. */
  suggest(before: string, source: () => string): { word: string; options: readonly Suggestion[] } | null;
  /** Lays the code out neatly without changing what it does. */
  format?(source: string): string;
  examples?: readonly Example[];
}
