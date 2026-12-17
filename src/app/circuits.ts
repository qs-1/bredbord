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

import { emptyDoc, type CircuitDoc } from '../engine/circuit';
import { readDoc } from '../engine/document';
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
  /** Remixed from someone's shared circuit: its id in the account, so the maker is credited. */
  remixOf?: string | null;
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
    return false;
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

/** How many of each part, by its id. */
export function partsOf(doc: CircuitDoc): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of doc.parts) out[p.def] = (out[p.def] ?? 0) + 1;
  return out;
}

const RULES: [RegExp, string][] = [
  [/555/, 'Timers'],
  [/^74/, 'Logic'],
  [/^CD40/, 'Logic'],
  [/^(W65C|65C|6502|6522)/, 'CPU'],
  [/^(AT28|28C|62256)/, 'Memory'],
  [/^nano$/, 'Arduino'],
  [/^(lcd|7seg)/, 'Displays'],
  [/^(buzzer|speaker)/, 'Sound'],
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
  !doc.scopes?.length;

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
function writeList(list: CircuitInfo[]): void {
  const raw = JSON.stringify(list);
  cache = list;
  cacheRaw = set(LIST, raw) ? raw : null;
  listeners.forEach((fn) => fn());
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

export function readCircuit(id: string): CircuitDoc | null {
  const raw = get(docKey(id));
  if (!raw) return null;
  try {
    const r = readDoc(JSON.parse(raw));
    return 'error' in r ? null : r.doc;
  } catch {
    return null;
  }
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
  const next = listCircuits()[0];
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
export function renameCircuit(id: string, name: string): void {
  const doc = readCircuit(id);
  if (!doc) return;
  doc.name = name;
  saveCircuit(id, doc);
  if (currentId() === id) set(DESK, JSON.stringify(doc));
}

/** A new circuit in the list (the signed-in account's, if any). False if the browser wouldn't keep it. */
export function addCircuit(doc: CircuitDoc, extra: Partial<CircuitInfo> = {}): CircuitInfo | null {
  const now = Date.now();
  const info: CircuitInfo = {
    id: newId(),
    name: doc.name?.trim() || 'Untitled circuit',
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
  writeList([...all(), info]);
  return info;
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
  const doc = from ? readCircuit(id) : null;
  if (!from || !doc) return null;
  const name = freeName(`${from.name.trim() || 'Untitled circuit'} copy`);
  const copy = addCircuit(
    { ...doc, name },
    { description: from.description, tags: from.tags ? [...from.tags] : null, remixOf: from.remixOf ?? null },
  );
  if (!copy) return null;
  const jpeg = from.picture ? await readPicture(id) : null;
  // A picture older than the circuit's last change stays older on the copy, so it's taken again.
  if (jpeg && (await keepPicture(copy.id, jpeg)) && getCircuit(copy.id))
    changeCircuit(
      copy.id,
      {
        picture: from.picture! >= from.changed ? Date.now() : copy.changed - 1,
        ...(from.pictureCustom ? { pictureCustom: true } : {}),
      },
      false,
    );
  return getCircuit(copy.id) ?? copy;
}

/** The desk's circuit changed: keep it, and mark it to go up. */
export function saveCircuit(id: string, doc: CircuitDoc): boolean {
  const info = getCircuit(id);
  if (!info) return false;
  if (!set(docKey(id), JSON.stringify(doc))) return false;
  writeList(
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
  return true;
}

export function changeCircuit(id: string, change: Partial<CircuitInfo>, markDirty = true): void {
  writeList(
    all().map((c) => (c.id === id ? { ...c, ...change, ...(markDirty ? { dirty: true, rev: c.rev + 1 } : {}) } : c)),
  );
}

/** Saved to the account: clean, unless it changed again meanwhile. */
export function markSynced(id: string, rev: number, fields: Partial<CircuitInfo>): void {
  writeList(all().map((c) => (c.id === id ? { ...c, ...fields, dirty: c.rev !== rev } : c)));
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
export async function setLocalPicture(id: string, jpeg: string, custom = false, sent = false): Promise<void> {
  if (!(await keepPicture(id, jpeg)) || !getCircuit(id)) return;
  const at = Date.now();
  changeCircuit(
    id,
    { picture: at, ...(custom ? { pictureCustom: true } : {}), ...(sent ? { pictureUp: at } : {}) },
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

/** The account's copy, new or newer: into the list. Returns the local id. */
export function fromAccount(
  id: string | null,
  info: Omit<CircuitInfo, 'id' | 'dirty' | 'rev'>,
  doc: CircuitDoc,
): string {
  const local = id ?? newId();
  set(docKey(local), JSON.stringify(doc));
  // Newer than this browser's picture of it: the account's shows until the desk takes another.
  if (id) dropPicture(id);
  const entry: CircuitInfo = { ...info, id: local, dirty: false, rev: 0 };
  writeList(id ? all().map((c) => (c.id === id ? { ...entry, rev: c.rev } : c)) : [...all(), entry]);
  return local;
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
  const mine = listCircuits()[0];
  const info = isEmpty(desk) && mine ? mine : addCircuit(isEmpty(desk) ? emptyDoc() : desk);
  if (!info) return '';
  setCurrent(info.id);
  return info.id;
}
