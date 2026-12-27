// What the Code view (view.ts) and the circuit's side of it (session.ts) say to each other. On the desktop
// both are on one page; in the phone app the view is a page of its own and these travel as JSON.

import type { Id } from '../engine/circuit';

export interface Problem {
  /** Counted from 1; 0 when it isn't about one line. */
  line: number;
  text: string;
}

export interface Choice {
  id: string;
  title: string;
  note: string;
  on: boolean;
  /** Choosing it asks for a file. */
  file?: boolean;
}

/** A list of things and what they are: pins, keys. */
export interface Fact {
  title: string;
  rows: [name: string, value: string][];
}

/** A terminal on a serial line. */
export interface TerminalState {
  /** How fast it's set to go, in baud, and what it can be set to: nothing, where that isn't to be changed. */
  baud: number;
  bauds: readonly number[];
  /** What it shows, or null with the power off: every line there is, and which letter of it the cursor is on. */
  screen: { text: string; cursor: number } | null;
  /** What's wrong with what it hears, if anything is. */
  trouble: string;
}

export interface CodeState {
  /** To read and to type into, with nothing that changes the program: the circuit is only being played. */
  readOnly?: true;
  /** Why there's no code to read, where there's none. */
  missing?: string;
  /** Which circuit this is about, so code typed for one can't land in the next. */
  circuit: number;
  /** Every part that can be programmed; `part` is the one shown, null when there are none. */
  parts: { id: Id; label: string }[];
  part: Id | null;
  editor: {
    language: string;
    source: string;
    action: string;
    /** The last `source` request this answers, and the last one `status` and `problems` are about. */
    seq: number;
    checked: number;
    problems: Problem[];
    /** Where the code in the part stopped with an error when it ran: shown, but it doesn't stop writing. */
    stopped?: Problem | null;
    /** Whether the part holds this code: "On the chip: 12 bytes at $8000–$800B"; or how compiling goes. */
    status: string;
    written: boolean;
  } | null;
  choices: { label: string; list: Choice[] } | null;
  file: { label: string; accept: string } | null;
  facts: Fact[];
  /** Something to tell the person once, such as what's wrong with a file; `n` counts up. */
  note: { n: number; text: string };
  /** What it has printed; null with the power off; absent if it can't print. */
  serial?: string | null;
  terminal?: TerminalState;
}

export type CodeRequest =
  | { do: 'open'; part: Id }
  /** The code as it is now. Sent on every change; `seq` counts up. */
  | { do: 'source'; circuit: number; part: Id; seq: number; source: string }
  /** Puts the code into the part. */
  | { do: 'write' }
  | { do: 'pick'; id: string }
  /** Typed into the serial monitor. */
  | { do: 'serial'; text: string }
  /** Typed into the terminal, its speed, and wiping it clean. */
  | { do: 'keys'; text: string }
  | { do: 'baud'; baud: number }
  | { do: 'clear' }
  /** A file's bytes, base64. */
  | { do: 'file'; name: string; data: string };
