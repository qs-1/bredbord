// What was copied last, kept in this browser: it's still there after a reload, on another circuit and in another tab.
//
// It's kept as a small circuit of its own and read back as any saved one is (readDoc), so what an older or a newer
// version copied, or a damaged entry, comes back as far as it makes sense. With storage blocked, or no room for it, it
// lasts as long as the page. The circuits come first: what's copied makes way when there's no room for one.
//
// Where it isn't kept, a mark is left in its place, which says which copy that was: what another tab copied before it
// mustn't be pasted there as if it were the last.
//
// The phone app keeps it as well (copiedOutside): each circuit there has a page of its own, with no storage.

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

/** As it was copied in this page, or last read: which copy it is, and what the browser held then. */
let here: { copied: Copied; id: string | null; text: string | null } | null = null;

/** What's round the page and keeps it too, and what it had when the page was opened. */
let outside: { text: string | null; keep: (text: string) => void } | null = null;

/** Hands over what the app round the page has kept, or null for nothing; `keep` gets each new copy from now on. */
export function copiedOutside(text: string | null, keep: (text: string) => void): void {
  outside = { text, keep };
}

function stored(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

function put(text: string): boolean {
  try {
    localStorage.setItem(KEY, text);
    return true;
  } catch {
    // Blocked or full.
    return false;
  }
}

/** What's left in storage for a copy that isn't kept there. */
const markOf = (id: string): string => JSON.stringify({ id });
const leaveMark = (id: string): boolean => put(markOf(id)) || remove();

const newId = (): string => Math.random().toString(36).slice(2);

/** Which copy a text is, or is the mark of; null for one from before they were told apart. */
function idOf(text: string): string | null {
  try {
    const { id } = JSON.parse(text) as { id?: unknown };
    return typeof id === 'string' ? id : null;
  } catch {
    return null;
  }
}

/** Remembers it as what was copied last. False if nothing would keep it, and it goes when the page does. */
export function keepCopied(what: Copied['what'], doc: CircuitDoc): boolean {
  const id = newId();
  const text = JSON.stringify({ id, what, doc });
  const kept = text.length <= MOST && put(text);
  // What was copied before mustn't come back in its place, here or in another tab.
  if (!kept) leaveMark(id);
  here = { copied: { what, doc, notes: [] }, id, text: stored() };
  outside?.keep(text);
  return kept || !!outside;
}

/** What was copied last, here or in another tab. */
export function readCopied(): Copied | null {
  const text = stored();
  if (here && (here.text === text || text === null)) return here.copied;
  const id = text === null ? null : idOf(text);
  // The mark of the one this page has.
  if (here && id !== null && here.id === id) return here.copied;
  const copied = find(text, id);
  here = copied && { copied, id, text };
  return copied;
}

/** What `text`, as it's in storage, stands for: a copy, or the mark of one the app may have. */
function find(text: string | null, id: string | null): Copied | null {
  const kept = outside?.text ?? null;
  if (text === null) return kept === null ? null : parse(kept);
  if (id === null || text !== markOf(id)) return parse(text);
  if (kept !== null && idOf(kept) === id) return parse(kept);
  // Right after a reload too, which looks like another tab from here.
  const where = 'What was copied last is only in the tab it was copied in, till that’s reloaded or closed';
  return { what: 'parts', doc: emptyDoc(), notes: [where] };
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
  const text = stored();
  if (text === null) return false;
  const known = idOf(text);
  // Even the mark goes, if that's what it takes.
  if (known !== null && text === markOf(known)) return remove();
  // This page goes on having it, though it may have been left by another and never looked at here.
  const had = readCopied();
  const id = known ?? newId();
  if (!leaveMark(id)) return false;
  here = had && { copied: had, id, text: stored() };
  if (had) onDropped();
  return true;
}

/** Whether another tab, or this one before it was reloaded, has left anything; null till it's first asked. */
let left: boolean | null = null;

/** Whether there's anything to paste, without reading all of it every time it's asked. */
export function hasCopied(): boolean {
  if (here || outside?.text) return true;
  if (left === null) {
    left = stored() !== null;
    window.addEventListener('storage', (e) => {
      if (e.key === KEY) left = e.newValue !== null;
    });
  }
  return left;
}
