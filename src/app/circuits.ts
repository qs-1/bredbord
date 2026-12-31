// The circuits kept in this browser (My circuits). Each belongs to an account (kept there too, by
// community/sync.ts) or, when made while signed out, to this browser only. My circuits shows the
// signed-in account's, or the browser's own when signed out; the others stay here, out of sight,
// until their account signs in again. The same rules as the phone's mobile/src/circuits.ts.
//
// The desk works on one of them at a time (`current`); the store's autosave keeps working as before,
// and this list follows it. The list is one small entry; each document is an entry of its own.
//
// Several tabs can be open at once, all on this one store: the list is read afresh whenever another
// tab has changed it, so no tab writes back an old copy over another's changes, and each tab's desk
// has its own current circuit, so one tab never saves into the circuit another tab has open.
//
// Nobody loses a circuit: what's written over is always something the writer had seen (`over` in
// saveCircuit), another version found there is kept as a copy first (keepTheirs), and a circuit with
// parts only a newer version of the app knows is stored as it came and never saved over from what this
// version could read of it (isWhole).

import { emptyDoc, type CircuitDoc } from '../engine/circuit';
import { readDoc } from '../engine/document';
import { dropCopied } from './copied';
import { PICTURE } from '../view/picture';
import { dropPicture, keepPicture, readPicture } from './pictures';

/** Who can open a circuit: its owner only, anyone with its link, or everyone (in Community). */
export type Visibility = 'me' | 'link' | 'public';

export interface CircuitInfo {
  id: string;
  name: string;
  description: string;
  /** Tags set on the phone, or null to use the ones worked out from the parts. */
  tags: string[] | null;
  visibility: Visibility;
  /** Its copy in the account: the circuit's id there, its link's code, and whose it is. */
  remote: { id: string; code: string; owner: string } | null;
  /** Its picture in the account, if it has one (taken by the phone app). */
  picturePath: string | null;
  /** The picture was framed by hand (in the app), so the automatic one from above mustn't replace it. */
  pictureCustom?: boolean;
  /** When this browser's picture of it was taken (pictures.ts), or none kept here yet. */
  picture?: number;
  /** The `picture` last sent up to the account. */
  pictureUp?: number;
  /** How wide this browser's picture is, in pixels. Not there for one from when they were 480. */
  pictureWidth?: number;
  /** Remixed from someone's shared circuit: its id in the account, so the maker is credited. */
  remixOf?: string | null;
  /** It's a remix, also when what it was made from is gone. */
  remixed?: boolean;
  parts: Record<string, number>;
  created: number;
  changed: number;
  /** The account (its user id) that keeps it, or null: made while signed out, in this browser only. */
  owner: string | null;
  /** Changed since it was last saved to the account. */
  dirty: boolean;
  /** Counts its changes, so a save that raced a change leaves it marked changed. */
  rev: number;
  /** The account's copy's updated_at when the two last matched. */
  synced: string | null;
  /**
   * docHash of the circuit as it was when this browser and the account last matched. updated_at moves
   * for likes and remixes too, so this is what tells a real change made on another device.
   */
  base?: string;
  /**
   * What's been sent to the account since the two last matched: docHash of a change, `rowHash` of a new circuit. An answer
   * can be lost on the way back: what's found there then is this circuit, not another one or another device's.
   */
  sent?: string[];
  /** Fills the space the account's answer will need, so a circuit that went up can always be marked so. */
  room?: string;
}

const LIST = 'breadboard-sim/circuits';
const CURRENT = 'breadboard-sim/current';
const GONE = 'breadboard-sim/circuits-gone';
const KEPT = 'breadboard-sim/kept';
const BIN = 'breadboard-sim/bin';
const docKey = (id: string): string => `breadboard-sim/circuit/${id}`;
const binDocKey = (id: string): string => `breadboard-sim/bin/${id}`;

const get = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const set = (key: string, value: string): boolean => {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    // What's been copied makes way for a circuit.
    return dropCopied() && set(key, value);
  }
};
const remove = (key: string): void => {
  try {
    localStorage.removeItem(key);
  } catch {
    // Nothing to do.
  }
};

export const newId = (): string =>
  typeof crypto?.randomUUID === 'function'
    ? crypto.randomUUID()
    : `c${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;

/** How many of each part, by its id. Of any document, one this version can't open too. */
export function partsOf(doc: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  const parts = (doc as { parts?: { def?: unknown }[] } | null)?.parts;
  if (Array.isArray(parts)) for (const p of parts) if (typeof p?.def === 'string') out[p.def] = (out[p.def] ?? 0) + 1;
  return out;
}

const RULES: [RegExp, string][] = [
  [/555/, 'Timers'],
  [/^74/, 'Logic'],
  [/^CD40/, 'Logic'],
  [/^(W65C|65C|6502|6522)/, 'CPU'],
  [/^(AT28|28C|62256)/, 'Memory'],
  [/^(nano|uno)$/, 'Arduino'],
  [/^pico$/, 'Raspberry Pi'],
  [/^esp32$/, 'ESP32'],
  [/^(lcd|7seg|tft|oled|matrix|tm1637)/, 'Displays'],
  [/^(buzzer|speaker|i2s-amp|amp-max98357)/, 'Sound'],
  [/^sensor/, 'Sensors'],
  [/^(servo|motor|stepper)/, 'Motors'],
];

/** Tags worked out from the parts, as the phone does. */
export function autoTags(parts: Record<string, number>): string[] {
  const tags = new Set<string>();
  for (const id of Object.keys(parts)) for (const [test, tag] of RULES) if (test.test(id)) tags.add(tag);
  return [...tags];
}

export const isEmpty = (doc: CircuitDoc): boolean =>
  !doc.boards.length &&
  !doc.parts.length &&
  !doc.wires.length &&
  !doc.supplies?.length &&
  !doc.meters?.length &&
  !doc.scopes?.length &&
  !doc.generators?.length;

/**
 * A short fingerprint of a circuit's document, the same however its keys are ordered (the database
 * hands JSON back with its keys reordered).
 */
export function docHash(doc: unknown): string {
  const canon = (v: unknown): string =>
    Array.isArray(v)
      ? `[${v.map(canon).join(',')}]`
      : v && typeof v === 'object'
        ? `{${Object.keys(v)
            .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
            .sort()
            .map((k) => `${JSON.stringify(k)}:${canon((v as Record<string, unknown>)[k])}`)
            .join(',')}}`
        : (JSON.stringify(v) ?? 'null');
  const text = canon(doc);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return `${(h >>> 0).toString(36)}.${text.length}`;
}

/** What a stored text says, or null: nothing there, or it's damaged. */
function parse(text: string | null): unknown {
  try {
    return text === null ? null : (JSON.parse(text) as unknown);
  } catch {
    return null;
  }
}

/** What changes in a part as the circuit runs: its switches, and what it writes in its memories. */
const RUNNING = { state: undefined, data: undefined, eeprom: undefined };

/**
 * The same circuit in two stored texts, whatever it's called in each: a new name isn't another version.
 * With `running`, what changes in it while it runs doesn't count either.
 */
export function sameCircuit(a: string, b: string, running = false): boolean {
  if (a === b) return true;
  const [x, y] = [a, b].map((text) => {
    const doc = parse(text) as { parts?: object[] } | null;
    if (!doc || typeof doc !== 'object') return null;
    const parts = running && Array.isArray(doc.parts) ? doc.parts.map((p) => ({ ...p, ...RUNNING })) : doc.parts;
    return docHash({ ...doc, parts, name: undefined });
  });
  return x !== null && x === y;
}

const listeners = new Set<() => void>();
export function onCircuitsChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

/** The list as last read, and the stored text it was read from: read again once that text changes. */
let cache: CircuitInfo[] | null = null;
let cacheRaw: string | null = null;
function all(): CircuitInfo[] {
  const raw = get(LIST);
  if (!cache || raw !== cacheRaw) {
    cacheRaw = raw;
    try {
      const list = JSON.parse(raw ?? '[]') as CircuitInfo[];
      cache = Array.isArray(list) ? list.filter((c) => c && typeof c.id === 'string') : [];
    } catch {
      cache = [];
    }
  }
  return cache;
}
/** False when the browser wouldn't keep it: the list is then what it was before. */
function writeList(list: CircuitInfo[], quietly = false): boolean {
  const raw = JSON.stringify(list);
  const done = set(LIST, raw);
  cache = done ? list : null;
  cacheRaw = done ? raw : null;
  if (!quietly) listeners.forEach((fn) => fn());
  return done;
}

/** Called with its id when another tab keeps a circuit's document (the desk's, say). */
const docListeners = new Set<(id: string) => void>();
export function onCircuitDocChange(fn: (id: string) => void): () => void {
  docListeners.add(fn);
  return () => void docListeners.delete(fn);
}
// Another tab changed the list or a circuit: this tab's pages and desk follow.
if (typeof window !== 'undefined')
  window.addEventListener('storage', (e) => {
    if (e.key === LIST || e.key === null) listeners.forEach((fn) => fn());
    else if (e.key.startsWith(docKey(''))) docListeners.forEach((fn) => fn(e.key!.slice(docKey('').length)));
  });

// Whose circuits show: the signed-in account's, or this browser's own (null).
let owner: string | null = null;
export const currentOwner = (): string | null => owner;
export function setOwner(next: string | null): void {
  owner = next;
  listeners.forEach((fn) => fn());
}

/** The circuits that show, newest change first. */
export const listCircuits = (): CircuitInfo[] =>
  all()
    .filter((c) => c.owner === owner)
    .sort((a, b) => b.changed - a.changed);

export const allCircuits = (): CircuitInfo[] => all();
export const getCircuit = (id: string): CircuitInfo | null => all().find((c) => c.id === id) ?? null;

/** The last stored text found to be whole, so the desk's circuit isn't read again at every save of it. */
let known: string | null = null;

export function readCircuit(id: string): CircuitDoc | null {
  const got = openCircuit(id);
  return got && !('error' in got) ? got.doc : null;
}

/**
 * A circuit as this version can show it, whether that's all of it, and the text it's stored as; or why
 * it can't be shown. Null when it isn't here.
 */
export type Opened = { doc: CircuitDoc; whole: boolean; text: string } | { error: string; text: string };
export function openCircuit(id: string): Opened | null {
  const text = get(docKey(id));
  if (!text) return null;
  const raw = parse(text);
  const read = raw === null ? { error: 'It’s damaged' } : readDoc(raw);
  if (!('error' in read) && read.whole) known = text;
  return { ...read, text };
}

/** The text it's stored as ('' when it isn't here), and what that says, with anything in it this version doesn't know. */
export const circuitText = (id: string): string => get(docKey(id)) ?? '';
export const rawCircuit = (id: string): unknown => parse(get(docKey(id)));

/** This version can read everything in the circuit, so saving over it loses nothing. */
export function isWhole(id: string): boolean {
  const text = get(docKey(id));
  if (!text || text === known) return true;
  const got = openCircuit(id);
  return !!got && 'doc' in got && got.whole;
}

/**
 * The circuit on this tab's desk. Each tab has its own (kept for a reload of that tab); the one last
 * put on any desk is what a newly opened tab starts with.
 */
const TAB_CURRENT = 'breadboard-sim/tab-current';
let tabCurrent: string | null | undefined;
export const currentId = (): string | null => {
  if (tabCurrent === undefined) {
    try {
      tabCurrent = sessionStorage.getItem(TAB_CURRENT);
      if (tabCurrent === null) {
        tabCurrent = get(CURRENT);
        if (tabCurrent !== null) sessionStorage.setItem(TAB_CURRENT, tabCurrent);
      }
    } catch {
      tabCurrent = get(CURRENT);
    }
  }
  return tabCurrent;
};
export function setCurrent(id: string): void {
  tabCurrent = id;
  set(CURRENT, id);
  try {
    sessionStorage.setItem(TAB_CURRENT, id);
  } catch {
    // This tab just won't remember it over a reload.
  }
}

/** The desk's own autosave of what's on it (app/store.ts). */
const DESK = 'breadboard-sim/doc';

/**
 * After the desk's circuit was deleted away from the desk (on the My circuits page), the desk moves to
 * the newest one left, or to an empty desk, so its autosave doesn't bring the deleted one back.
 */
export function moveDeskOff(id: string): void {
  if (currentId() !== id && get(CURRENT) !== id) return;
  const next = listCircuits().find((c) => isWhole(c.id));
  const doc = next ? get(docKey(next.id)) : null;
  if (next && doc) {
    setCurrent(next.id);
    set(DESK, doc);
  } else {
    tabCurrent = null;
    remove(CURRENT);
    remove(DESK);
    try {
      sessionStorage.removeItem(TAB_CURRENT);
    } catch {
      // Nothing to do.
    }
  }
}

/** A new name, given away from the desk (on the My circuits page); the desk's autosave follows. */
export function renameCircuit(id: string, name: string): boolean {
  if (!nameDoc(id, name)) return false;
  changeCircuit(id, { name: name.trim() || 'Untitled circuit', changed: Date.now() });
  const text = get(docKey(id));
  if (currentId() === id && text && isWhole(id)) set(DESK, text);
  return true;
}

/** Puts a name in a stored document and leaves the rest of it as it is, known to this version or not. */
function nameDoc(id: string, name: string): boolean {
  const raw = rawCircuit(id);
  if (!raw || typeof raw !== 'object') return false;
  const whole = isWhole(id);
  const text = JSON.stringify({ ...raw, name });
  if (!set(docKey(id), text)) return false;
  if (whole) known = text;
  return true;
}

// ---------- The desk's autosave, against the list ----------

/**
 * Which circuit the autosave is, and the list's copy it was built on. Every tab's desk autosaves to the
 * one place, so without this nobody could say whose it is, or whether the list has caught up with it.
 */
const DESK_OF = 'breadboard-sim/doc-of';

/** A short fingerprint of a stored text. */
function textHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return `${(h >>> 0).toString(36)}.${text.length}`;
}

/** The desk just autosaved `text`: it's `id`, changed from the list's copy as it was in `over`. */
export function noteAutosave(text: string, id: string, over: string): void {
  set(DESK_OF, JSON.stringify({ id, text: textHash(text), over: textHash(over) }));
}

/**
 * The autosave has changes to `id` that never reached the list (storage was full, or the page went
 * before they did), and the list's copy hasn't changed since they were made.
 */
export function autosaveIsNewer(id: string): boolean {
  const of = parse(get(DESK_OF)) as { id?: unknown; text?: unknown; over?: unknown } | null;
  const desk = get(DESK);
  const there = get(docKey(id));
  if (!of || of.id !== id || !desk || !there || desk === there) return false;
  return of.text === textHash(desk) && of.over === textHash(there);
}

/** A new circuit in the list (the signed-in account's, if any). Null if the browser wouldn't keep it. */
export function addCircuit(doc: CircuitDoc, extra: Partial<CircuitInfo> = {}): CircuitInfo | null {
  return addRaw(doc, { name: doc.name?.trim() || 'Untitled circuit', ...extra });
}

/** The same for a document this version may not be able to read all of: it's kept as it is. */
function addRaw(doc: unknown, extra: Partial<CircuitInfo> & { name: string }): CircuitInfo | null {
  const now = Date.now();
  const info: CircuitInfo = {
    id: newId(),
    description: '',
    tags: null,
    visibility: 'me',
    remote: null,
    picturePath: null,
    parts: partsOf(doc),
    created: now,
    changed: now,
    owner,
    dirty: true,
    rev: 1,
    synced: null,
    ...extra,
  };
  if (!set(docKey(info.id), JSON.stringify(doc))) return null;
  if (writeList([...all(), info])) return info;
  // The circuit fitted and its line in the list didn't: nothing would ever show it.
  remove(docKey(info.id));
  return null;
}

/** Called with the copy's name when another version of a circuit was kept as a copy. */
let onKeptTheirs: (name: string) => void = () => undefined;
export const whenKeptAsCopy = (fn: (name: string) => void): void => void (onKeptTheirs = fn);

/**
 * Another device's version of a circuit, kept beside it as a private copy before it's written over:
 * just as it is, even if this version of the app can't open it. False if the browser wouldn't keep it,
 * and then it mustn't be written over.
 */
export function keepTheirs(title: string, raw: unknown, whose: string | null = owner): boolean {
  if (raw === null || raw === undefined) return true;
  // A circuit running on two devices writes its memories on both, over and over. The copy already made
  // of it takes the newest, rather than another being made each time.
  const text = JSON.stringify(raw);
  const before = all().find((c) => {
    if (c.owner !== whose || !c.name.startsWith(`${title} (other device`)) return false;
    const there = get(docKey(c.id));
    return there !== null && sameCircuit(there, text, true);
  });
  if (before) {
    if (!set(docKey(before.id), JSON.stringify({ ...raw, name: before.name }))) return false;
    changeCircuit(before.id, { changed: Date.now() });
    return true;
  }
  const taken = new Set(all().map((c) => c.name));
  let name = `${title} (other device)`;
  for (let n = 2; taken.has(name); n++) name = `${title} (other device ${n})`;
  const doc = typeof raw === 'object' && !Array.isArray(raw) ? { ...raw, name } : raw;
  if (!addRaw(doc, { name, owner: whose })) return false;
  onKeptTheirs(name);
  return true;
}

/** A name that isn't in the list yet: `base`, then `base 2`, `base 3`… As the phone does. */
export function freeName(base: string): string {
  const taken = new Set(listCircuits().map((c) => c.name));
  let name = base;
  for (let n = 2; taken.has(name); n++) name = `${base} ${n}`;
  return name;
}

/**
 * A copy of one of My circuits beside it, named "Name copy", as the phone makes. The description, tags
 * and remix credit go with it, and so does the picture kept in this browser. The copy is a new private
 * circuit: it has no link, likes or account copy, so the next sync puts it in the account as a new one.
 * A picture that is only in the account isn't shared with the copy (deleting the original would take
 * it away); the desk takes a new one when the copy is opened. Null if the browser wouldn't keep it.
 */
export async function duplicateCircuit(id: string): Promise<CircuitInfo | null> {
  const from = getCircuit(id);
  const doc = from ? rawCircuit(id) : null;
  if (!from || !doc) return null;
  const name = freeName(`${from.name.trim() || 'Untitled circuit'} copy`);
  const copy = addRaw(
    { ...doc, name },
    {
      name,
      description: from.description,
      tags: from.tags ? [...from.tags] : null,
      remixOf: from.remixOf ?? null,
      remixed: from.remixed,
    },
  );
  if (!copy) return null;
  const jpeg = from.picture ? await readPicture(id) : null;
  // A picture older than the circuit's last change stays older on the copy, so it's taken again.
  if (jpeg && (await keepPicture(copy.id, jpeg)) && getCircuit(copy.id))
    changeCircuit(
      copy.id,
      {
        picture: from.picture! >= from.changed ? Date.now() : copy.changed - 1,
        pictureWidth: from.pictureWidth,
        ...(from.pictureCustom ? { pictureCustom: true } : {}),
      },
      false,
    );
  return getCircuit(copy.id) ?? copy;
}

/**
 * The desk's circuit changed: keep it, and mark it to go up. `over` is the stored text the desk's
 * changes were made to: if something else is there by now (another device's version that came down,
 * another tab's), that's kept as a copy first. False when it wasn't saved: no room, or what's there has
 * something in it this version can't read.
 */
export function saveCircuit(id: string, doc: CircuitDoc, over?: string): boolean {
  const info = getCircuit(id);
  if (!info || !isWhole(id)) return false;
  const text = JSON.stringify(doc);
  const there = get(docKey(id));
  const theirs = over !== undefined && there && !sameCircuit(there, over) && !sameCircuit(there, text);
  if (theirs && !keepTheirs(info.name, parse(there), info.owner)) return false;
  if (!set(docKey(id), text)) return false;
  known = text;
  return writeList(
    all().map((c) =>
      c.id === id
        ? {
            ...c,
            name: doc.name?.trim() || 'Untitled circuit',
            parts: partsOf(doc),
            changed: Date.now(),
            dirty: true,
            rev: c.rev + 1,
          }
        : c,
    ),
  );
}

export function changeCircuit(id: string, change: Partial<CircuitInfo>, markDirty = true): void {
  writeList(
    all().map((c) => (c.id === id ? { ...c, ...change, ...(markDirty ? { dirty: true, rev: c.rev + 1 } : {}) } : c)),
  );
}

/**
 * Saved to the account: clean, unless it changed again meanwhile. `was` is its id there when it was sent: deleted and
 * brought back since, it's a new circuit, and the answer is about the old one.
 */
export function markSynced(id: string, rev: number, fields: Partial<CircuitInfo>, was: string | undefined): void {
  const synced = { ...fields, sent: undefined, room: undefined };
  writeList(all().map((c) => (c.id === id && c.remote?.id === was ? { ...c, ...synced, dirty: c.rev !== rev } : c)));
}

/** `sent` for a new circuit: its document, and what tells it from another one made from the same example. */
export const rowHash = (row: { title: string; description: string; tags: string[]; visibility: string }, doc: string) =>
  docHash([row.title, row.description, row.tags, row.visibility, doc]);
/** More than an account's answer adds to a circuit's line in the list. */
const ROOM = ' '.repeat(300);

/** About to be sent to the account as `hash`: see `sent`. Nobody has to hear of it. False if there's no room to note it. */
export function markSent(id: string, hash: string, isNew = false): boolean {
  if (getCircuit(id)?.sent?.includes(hash)) return true;
  const room = isNew ? { room: ROOM } : {};
  return writeList(
    all().map((c) => (c.id === id ? { ...c, ...room, sent: [...(c.sent ?? []), hash].slice(-5) } : c)),
    true,
  );
}

/**
 * Deletes it: out of the list and into Deleted (the bin, kept in this browser for 30 days). One kept
 * in an account is deleted there now (or when back online), so its link stops working at once; brought
 * back, it goes up again as a new private circuit.
 */
export function deleteCircuit(id: string): void {
  const info = getCircuit(id);
  if (!info) return;
  if (info.remote && info.owner) set(GONE, JSON.stringify([...readGone(), { id: info.remote.id, owner: info.owner }]));
  const doc = get(docKey(id));
  // Kept in the bin if there's room; if the browser is full it's just deleted, as before the bin.
  if (doc && set(binDocKey(id), doc))
    writeBin([...readBin().filter((b) => b.info.id !== id), { info, deleted: Date.now() }]);
  else dropPicture(id);
  remove(docKey(id));
  writeList(all().filter((c) => c.id !== id));
}

// ---------- Deleted (the bin) ----------

/** How long a deleted circuit is kept before it's gone for good. */
export const BIN_DAYS = 30;
const BIN_MS = BIN_DAYS * 86_400_000;

export interface Binned {
  /** The circuit as it was when deleted. */
  info: CircuitInfo;
  /** When it was deleted. */
  deleted: number;
}

function readBin(): Binned[] {
  try {
    const list = JSON.parse(get(BIN) ?? '[]') as Binned[];
    return Array.isArray(list) ? list.filter((b) => b?.info && typeof b.info.id === 'string') : [];
  } catch {
    return [];
  }
}
function writeBin(list: Binned[]): void {
  set(BIN, JSON.stringify(list));
  listeners.forEach((fn) => fn());
}

/** Takes out what's been in the bin for longer than 30 days. */
function emptyOld(): Binned[] {
  const list = readBin();
  const keep = list.filter((b) => Date.now() - b.deleted < BIN_MS);
  if (keep.length === list.length) return list;
  for (const b of list) if (!keep.includes(b)) forget(b.info.id);
  set(BIN, JSON.stringify(keep));
  return keep;
}
function forget(id: string): void {
  remove(binDocKey(id));
  dropPicture(id);
}

/** What's in Deleted for whoever's circuits show, last deleted first. */
export const listBin = (): Binned[] =>
  emptyOld()
    .filter((b) => b.info.owner === owner)
    .sort((a, b) => b.deleted - a.deleted);

/**
 * Back into the list, as it was, but as a private circuit not yet in the account: its account copy (and
 * link) went when it was deleted, so it goes up again as a new one. False if it couldn't be kept.
 */
export function restoreCircuit(id: string): boolean {
  const b = readBin().find((x) => x.info.id === id);
  const doc = get(binDocKey(id));
  if (!b || !doc || !set(docKey(id), doc)) return false;
  remove(binDocKey(id));
  const info: CircuitInfo = {
    ...b.info,
    visibility: 'me',
    remote: null,
    picturePath: null,
    pictureUp: undefined,
    base: undefined,
    synced: null,
    dirty: true,
    rev: b.info.rev + 1,
  };
  set(BIN, JSON.stringify(readBin().filter((x) => x.info.id !== id)));
  writeList([...all().filter((c) => c.id !== id), info]);
  return true;
}

/** Out of the bin for good. */
export function deleteForever(id: string): void {
  forget(id);
  writeBin(readBin().filter((b) => b.info.id !== id));
}

/**
 * Its picture, kept in this browser: taken from above by the desk, or framed by hand (`custom`, kept
 * until it's framed again or reset). `sent`: the account has it already.
 */
export async function setLocalPicture(id: string, picture: string, custom = false, sent = false): Promise<void> {
  if (!(await keepPicture(id, picture)) || !getCircuit(id)) return;
  const at = Date.now();
  changeCircuit(
    id,
    {
      picture: at,
      pictureWidth: PICTURE.width,
      ...(custom ? { pictureCustom: true } : {}),
      ...(sent ? { pictureUp: at } : {}),
    },
    false,
  );
}

export function readGone(): { id: string; owner: string }[] {
  try {
    const list = JSON.parse(get(GONE) ?? '[]') as { id: string; owner: string }[];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}
export const setGone = (list: { id: string; owner: string }[]): void => void set(GONE, JSON.stringify(list));

/** Deleted in the account from elsewhere: gone here too, without being queued for deletion. */
export function dropDeletedElsewhere(id: string): void {
  remove(docKey(id));
  dropPicture(id);
  writeList(all().filter((c) => c.id !== id));
}

/**
 * The account's copy, new or newer: into the list, just as the account has it (`raw`), so what this
 * version doesn't know in it stays. Returns the local id, or null if the browser wouldn't keep it: the
 * circuit here is then as it was, and still known to be older.
 */
export function fromAccount(
  id: string | null,
  info: Omit<CircuitInfo, 'id' | 'dirty' | 'rev'>,
  raw: unknown,
): string | null {
  const local = id ?? newId();
  if (!set(docKey(local), JSON.stringify(raw))) return null;
  // Newer than this browser's picture of it: the account's shows until the desk takes another.
  if (id) dropPicture(id);
  const entry: CircuitInfo = { ...info, id: local, dirty: false, rev: 0 };
  if (writeList(id ? all().map((c) => (c.id === id ? { ...entry, rev: c.rev } : c)) : [...all(), entry])) return local;
  if (!id) remove(docKey(local));
  return null;
}

/**
 * The account's row moved on and the circuit in it didn't (someone liked it, or it got a new title or
 * tags on another device): only what's round the circuit is taken, and the document stays as it is,
 * but for its name. True when the name is new, so the desk can show it.
 */
export function detailsFromAccount(id: string, details: Partial<CircuitInfo> & { name: string }): boolean {
  const was = getCircuit(id);
  if (!was) return false;
  // The account cuts a long title, and that isn't a new name.
  const renamed = details.name !== (was.name.slice(0, 60) || 'Untitled circuit') && nameDoc(id, details.name);
  // A picture framed by hand is always in the account, so this browser's may be an older one.
  const picture = details.pictureCustom || was.pictureCustom ? { picture: undefined, pictureUp: undefined } : {};
  if ('picture' in picture) dropPicture(id);
  changeCircuit(id, { ...details, ...picture, name: renamed ? details.name : was.name }, false);
  return renamed;
}

/** Circuits made while signed out join the account that signs in. */
export function adopt(uid: string): void {
  const bin = readBin();
  if (bin.some((b) => b.info.owner === null))
    set(BIN, JSON.stringify(bin.map((b) => (b.info.owner === null ? { ...b, info: { ...b.info, owner: uid } } : b))));
  if (!all().some((c) => c.owner === null)) return;
  writeList(all().map((c) => (c.owner === null ? { ...c, owner: uid, dirty: true, rev: c.rev + 1 } : c)));
}

/**
 * Once, when the site first has this list: the circuit on the desk and any kept aside (from opening a
 * shared link) become circuits in it. Returns the id of the desk's circuit; when the desk was empty
 * and an older circuit is picked instead, the caller puts that one on the desk.
 */
export function startCircuits(desk: CircuitDoc): string {
  const list = all();
  const cur = currentId();
  if (cur && list.some((c) => c.id === cur)) return cur;
  // This tab's circuit was deleted meanwhile: the one last on any desk.
  const last = get(CURRENT);
  if (last && list.some((c) => c.id === last)) {
    setCurrent(last);
    return last;
  }
  try {
    const kept = JSON.parse(get(KEPT) ?? '[]') as { doc?: unknown }[];
    for (const k of Array.isArray(kept) ? kept : []) {
      const r = readDoc(k.doc);
      if (!('error' in r)) addCircuit(r.doc);
    }
    remove(KEPT);
  } catch {
    // Nothing kept.
  }
  // An autosave with things in it this version can't read goes in as it is.
  const raw = parse(get(DESK));
  const read = raw === null ? null : readDoc(raw);
  if (raw && typeof raw === 'object' && read && ('error' in read ? 'version' in raw : !read.whole)) {
    const name = 'name' in raw && typeof raw.name === 'string' ? raw.name.trim() : '';
    const kept = addRaw(raw, { name: name || 'Untitled circuit' });
    if (kept) {
      setCurrent(kept.id);
      return kept.id;
    }
  }
  const mine = listCircuits()[0];
  const info = isEmpty(desk) && mine ? mine : addCircuit(isEmpty(desk) ? emptyDoc() : desk);
  if (!info) return '';
  setCurrent(info.id);
  return info.id;
}
