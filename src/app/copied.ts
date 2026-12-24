// What was copied last, kept in this browser: it's still there after a reload, on another circuit and in another tab.
//
// It's kept as a small circuit of its own and read back as any saved one is (readDoc), so what an older or a newer
// version copied, or a damaged entry, comes back as far as it makes sense. With storage blocked, or no room for it, it
// lasts as long as the page. The circuits come first: what's copied makes way when there's no room for one.

import { emptyDoc, type CircuitDoc } from '../engine/circuit';
import { DOC_VERSION, readDoc } from '../engine/document';

export interface Copied {
  /** Whole boards with everything on them; or parts and wires, with the boards only there to say where they were. */
  what: 'boards' | 'parts';
  doc: CircuitDoc;
  /** What had to be left out as it was read. */
  notes: string[];
}

const KEY = 'bredbord/copied';
/** The most of the browser's storage it may take, in characters: about a fifth of what a site gets. */
const MOST = 1_000_000;

/** As it was copied in this page, or last read, and what the browser held then. */
let here: { copied: Copied; text: string | null } | null = null;

function stored(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

/** Remembers it as what was copied last. False if the browser wouldn't keep it, and it goes when the page does. */
export function keepCopied(what: Copied['what'], doc: CircuitDoc): boolean {
  const text = JSON.stringify({ what, doc });
  let kept = false;
  try {
    if (text.length <= MOST) {
      localStorage.setItem(KEY, text);
      kept = true;
    }
  } catch {
    // Blocked or full.
  }
  // What was copied before mustn't come back in its place.
  if (!kept) remove();
  here = { copied: { what, doc, notes: [] }, text: stored() };
  return kept;
}

/** What was copied last, here or in another tab. */
export function readCopied(): Copied | null {
  const text = stored();
  if (here && here.text === text) return here.copied;
  if (text === null) return here?.copied ?? null;
  const copied = parse(text);
  here = copied && { copied, text };
  return copied;
}

function parse(text: string): Copied | null {
  try {
    const raw = JSON.parse(text) as { what?: unknown; doc?: { version?: unknown } } | null;
    const read = readDoc(raw?.doc);
    if ('error' in read) {
      if (!(Number(raw?.doc?.version) > DOC_VERSION)) return null;
      return { what: 'parts', doc: emptyDoc(), notes: ['It was copied in a newer version. Reload the page to update'] };
    }
    return { what: raw?.what === 'boards' ? 'boards' : 'parts', doc: read.doc, notes: read.notes };
  } catch {
    return null;
  }
}

function remove(): boolean {
  try {
    if (localStorage.getItem(KEY) === null) return false;
    localStorage.removeItem(KEY);
    return true;
  } catch {
    return false;
  }
}

/** Called when what was copied has made way for a circuit, and goes when the page does. */
let onDropped: () => void = () => undefined;
export const whenCopiedDropped = (fn: () => void): void => void (onDropped = fn);

/** Takes it out of the browser's storage, to make room for a circuit. Whether there was anything. */
export function dropCopied(): boolean {
  // This page goes on having it, though it may have been left by another and never looked at here.
  const had = readCopied();
  if (!remove()) return false;
  here = had && { copied: had, text: null };
  if (had) onDropped();
  return true;
}

/** Whether another tab, or this one before it was reloaded, has left anything; null till it's first asked. */
let left: boolean | null = null;

/** Whether there's anything to paste, without reading all of it every time it's asked. */
export function hasCopied(): boolean {
  if (here) return true;
  if (left === null) {
    left = stored() !== null;
    window.addEventListener('storage', (e) => {
      if (e.key === KEY) left = e.newValue !== null;
    });
  }
  return left;
}
