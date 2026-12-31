// Keeps the signed-in account's circuits and this browser's in step, by the same rules as the phone's
// mobile/src/sync.ts: every circuit of the account is kept there (private ones as 'private', seen by
// nobody else); changes go up a few seconds after they're made; the account's copies come down on
// sign-in, when the page comes back to the front and when the browser is back online. A circuit
// changed here and not yet saved keeps this browser's version; if the account's copy was changed on
// another device meanwhile, that version is kept as a private copy first, so neither is lost.
// Deleting in one place deletes everywhere.
//
// Circuits go up and come down as they're stored, never as this version of the app reads them: one made
// with a newer version may have things in it that this one would leave out.
//
// Signing in: circuits made while signed out join the account. Signing out: they stay in this
// browser, out of sight, until that account signs in again.
//
// Pictures: a shared circuit open on the desk gets the desk's view as its picture when it's saved
// (once per change); one the phone took is kept until then.

import {
  adopt,
  allCircuits,
  docHash,
  autoTags,
  changeCircuit,
  detailsFromAccount,
  dropDeletedElsewhere,
  fromAccount,
  getCircuit,
  keepTheirs,
  markSent,
  markSynced,
  onCircuitsChange,
  rawCircuit,
  readGone,
  rowHash,
  setGone,
  setLocalPicture,
  setOwner,
  type CircuitInfo,
  type Visibility,
} from '../app/circuits';
import { dropPicture, readPicture } from '../app/pictures';
import { getAccount, need, onAccountChange, type Account } from './account';

export { whenKeptAsCopy } from '../app/circuits';

type Online = 'private' | 'link' | 'public';
const sameTags = (a: string[], b: string[]): boolean => a.length === b.length && a.every((t, i) => t === b[i]);
const missingPictureCustomColumn = (error: { code?: string; message?: string } | null): boolean =>
  !!error && ['42703', 'PGRST204'].includes(error.code ?? '') && /picture_custom/i.test(error.message ?? '');
export const toOnline = (v: Visibility): Online => (v === 'me' ? 'private' : v);
const fromOnline = (v: string): Visibility => (v === 'link' || v === 'public' ? v : 'me');

/** Who's signed in with a name: the only time anything is saved to an account. */
function signedIn(): { uid: string } | null {
  const { session, profile } = getAccount();
  return session && profile ? { uid: session.user.id } : null;
}

/** This browser has no room left for something that has to be kept before the sync can go on. */
class NoRoom extends Error {}

/** This browser has a picture of it the account hasn't got yet (one framed by hand goes up as it's set). */
const pictureToSend = (c: CircuitInfo): boolean => !c.pictureCustom && !!c.picture && c.picture !== c.pictureUp;

/** A picture's bytes and what kind they are, a WebP or a JPEG: the account keeps it as that. */
async function fileOf(dataUrl: string): Promise<{ file: Blob; contentType: string }> {
  const file = await (await fetch(dataUrl)).blob();
  return { file, contentType: file.type };
}

/**
 * Where a circuit's picture is in the account. The name ends in .jpg for a WebP too: phones with an older app put a JPEG
 * there and delete that name, so there's always one picture of a circuit and never one left behind.
 */
const picturePath = (owner: string, remoteId: string): string => `${owner}/${remoteId}.jpg`;

/**
 * Saves one circuit to the account, and its picture if this browser has a newer one. Throws with the
 * database's reason (a limit, say) when it can't.
 */
export const push = (id: string): Promise<void> => oneTabAtATime(() => pushOne(id));

async function pushOne(id: string): Promise<void> {
  const me = signedIn();
  if (!me) throw new Error('Sign in first');
  const sb = await need();
  const info = getCircuit(id);
  if (!info || info.owner !== me.uid) return;
  const doc = rawCircuit(id);
  if (!doc) return;
  const rev = info.rev;
  const fields = {
    title: info.name.slice(0, 60) || 'Untitled circuit',
    description: info.description.slice(0, 500),
    tags: (info.tags ?? autoTags(info.parts)).slice(0, 8),
    parts: info.parts,
    doc,
    visibility: toOnline(info.visibility),
  };

  let remote = info.remote?.owner === me.uid ? info.remote : null;
  let stamp = info.synced ?? '';
  let isNew = false;
  // Only the picture is new: the circuit itself isn't sent, so a newer one from another device is
  // never written over (it comes down instead).
  if (remote && !info.dirty) {
    if (pictureToSend(info)) await sendPicture(id, info, remote.id, me.uid, stamp);
    return;
  }
  // Only over the copy this browser last saw (its updated_at, `seen`). Anything else changed it since
  // (another device, or just a like): look before writing over it.
  // The same if something was sent and no answer came.
  let seen = info.sent?.length ? null : info.synced;
  let base = info.base;
  const ours = docHash(doc);
  for (let tries = 0; remote; tries++) {
    if (seen) {
      markSent(id, ours);
      const { data, error } = await sb
        .from('circuits')
        .update(fields)
        .eq('id', remote.id)
        .eq('updated_at', seen)
        .select('updated_at');
      if (error) throw new Error(error.message);
      if (data?.length) {
        stamp = data[0].updated_at as string;
        break;
      }
      // Someone else is saving it over and over: the next sync has another go.
      if (tries > 4) throw new Error('Couldn’t save to your account');
    }
    const { data: found, error } = await sb.from('circuits').select('title, doc, updated_at').eq('id', remote.id);
    if (error) throw new Error(error.message);
    if (!found) throw new Error('No answer');
    const there = found[0];
    // Deleted from the account elsewhere while it was changed here: it goes back up as new.
    if (!there) remote = null;
    else {
      // Changed on another device too: that version is kept as a copy, then this one goes up.
      const theirs = docHash(there.doc);
      const known = theirs === base || theirs === ours || info.sent?.includes(theirs);
      if (!known && !keepTheirs(there.title as string, there.doc, me.uid))
        throw new NoRoom('Also changed on another device, but there’s no room in this browser to keep both versions');
      base = theirs;
      seen = there.updated_at as string;
    }
  }
  if (!remote) {
    // Sent before, with no answer: it may have arrived all the same.
    if (info.sent?.length) {
      const readAll = await pull(me.uid);
      const now = getCircuit(id);
      if (!now) return;
      if (now.remote && now.remote.id !== info.remote?.id) return pushOne(id);
      if (!readAll) throw new Error('No answer');
    }
    // With no room to say afterwards that it's there, it would be sent as a new one again and again.
    if (!markSent(id, rowHash(fields, ours), true))
      throw new NoRoom(`This browser’s storage is full, so “${info.name}” can’t be saved to your account`);
    const { data, error } = await sb
      .from('circuits')
      .insert({ ...fields, remix_of: info.remixOf ?? null, is_remix: !!(info.remixed || info.remixOf) })
      .select('id, link_code, updated_at')
      .single();
    if (error) throw new Error(error.message);
    remote = { id: data.id as string, code: data.link_code as string, owner: me.uid };
    stamp = data.updated_at as string;
    isNew = true;
  }
  markSynced(id, rev, { remote, synced: stamp, base: ours }, info.remote?.id);
  if (getCircuit(id)?.remote?.id !== remote.id) {
    // Deleted here while it was on its way, so what arrived as new is deleted there.
    if (!isNew) return;
    setGone([...readGone(), { id: remote.id, owner: me.uid }]);
    return flushGone(me.uid);
  }
  if (pictureToSend(info)) await sendPicture(id, info, remote.id, me.uid, stamp);
}

/**
 * This browser's picture of a circuit up to the account, private ones too (as the phone does), over the
 * row as it was at `synced`: if that changed meanwhile, the newer circuit comes down first and its
 * picture with it.
 */
async function sendPicture(
  id: string,
  info: CircuitInfo,
  remoteId: string,
  uid: string,
  synced: string,
): Promise<void> {
  const picture = await readPicture(id);
  if (!picture || !info.picture) return;
  const sb = await need();
  const path = picturePath(uid, remoteId);
  const { file, contentType } = await fileOf(picture);
  const up = await sb.storage.from('pictures').upload(path, file, { contentType, upsert: true });
  if (up.error) return;
  const write = (fields: Record<string, unknown>) => {
    const q = sb.from('circuits').update(fields).eq('id', remoteId);
    return (synced ? q.eq('updated_at', synced) : q).select('updated_at');
  };
  let { data, error } = await write({ picture_path: path, picture_custom: false });
  if (missingPictureCustomColumn(error)) ({ data, error } = await write({ picture_path: path }));
  if (error) throw new Error(error.message);
  if (!data?.length || getCircuit(id)?.remote?.id !== remoteId) return;
  changeCircuit(id, { picturePath: path, pictureUp: info.picture, synced: data[0].updated_at as string }, false);
}

/**
 * A circuit's picture, framed by hand on the desk (`picture`), kept in the account until it's set again;
 * or, with null, back to the automatic one from above, taken the next time it's saved.
 */
export const setPicture = (id: string, picture: string | null): Promise<void> =>
  oneTabAtATime(() => setPictureNow(id, picture));

async function setPictureNow(id: string, picture: string | null): Promise<void> {
  const me = signedIn();
  if (!me) throw new Error('Sign in first');
  if (!picture) {
    // Back to the automatic picture: the desk takes it the next time the circuit is open there.
    dropPicture(id);
    changeCircuit(id, { pictureCustom: false, picture: undefined, pictureUp: undefined });
    return pushOne(id);
  }
  const sb = await need();
  const { file, contentType } = await fileOf(picture);
  // Over the row as this browser last saw it. If another device has changed the circuit since, that comes
  // down first: its version mustn't be taken for seen just because the picture went over it.
  for (let tries = 0; ; tries++) {
    const info = getCircuit(id);
    if (!info || tries > 4) throw new Error('That didn’t work. Try again');
    const remote = info.remote?.owner === me.uid ? info.remote : null;
    if (!remote || !info.synced) {
      if (info.dirty || !remote) await pushOne(id);
      else await pull(me.uid);
      continue;
    }
    const path = picturePath(me.uid, remote.id);
    const up = await sb.storage.from('pictures').upload(path, file, { contentType, upsert: true });
    if (up.error) throw new Error(up.error.message);
    const { data, error } = await sb
      .from('circuits')
      .update({ picture_path: path, picture_custom: true })
      .eq('id', remote.id)
      .eq('updated_at', info.synced)
      .select('updated_at');
    if (error) throw new Error(error.message);
    if (data?.length) {
      changeCircuit(id, { picturePath: path, pictureCustom: true, synced: data[0].updated_at as string }, false);
      break;
    }
    if (info.dirty) await pushOne(id);
    else await pull(me.uid);
  }
  await setLocalPicture(id, picture, true, true);
}

async function flushGone(uid: string): Promise<void> {
  const sb = await need();
  const gone = readGone();
  const left = [];
  for (const g of gone) {
    if (g.owner !== uid) {
      left.push(g);
      continue;
    }
    const { error } = await sb.from('circuits').delete().eq('id', g.id);
    if (error) left.push(g);
    else await sb.storage.from('pictures').remove([picturePath(g.owner, g.id)]);
  }
  if (left.length !== gone.length) setGone(left);
}

/** Called when the account's copy of the circuit on the desk is newer: the desk takes it. */
let onDeskUpdated: (id: string) => void = () => undefined;
export const whenDeskUpdated = (fn: (id: string) => void): void => void (onDeskUpdated = fn);
let deskId: () => string | null = () => null;
export const followDesk = (fn: () => string | null): void => void (deskId = fn);

/** Said once, not at every sync, until there's room again. */
let saidNoRoom = false;

/**
 * Stops unless it's still `uid` who's signed in. With the sign-in run out, the account answers as it does
 * a stranger, with the public circuits only, and the rest would look deleted.
 */
async function stillIn(uid: string): Promise<void> {
  const { data } = await (await need()).auth.getSession();
  if (data.session?.user.id !== uid) throw new Error('Not signed in any more');
}

/** The account's circuits down. False if one that isn't here couldn't be read. */
async function pull(uid: string): Promise<boolean> {
  const sb = await need();
  await stillIn(uid);
  const columns =
    'id, link_code, title, description, tags, parts, picture_path, visibility, remix_of, is_remix, created_at, updated_at';
  const withCustom = await sb.from('circuits').select(`${columns}, picture_custom`).eq('owner', uid);
  // A database without the column yet: every picture counts as the automatic one.
  const { data, error } = missingPictureCustomColumn(withCustom.error)
    ? await sb.from('circuits').select(columns).eq('owner', uid)
    : withCustom;
  if (error) throw new Error(error.message);
  await stillIn(uid);
  // An answer cut off before it began isn't an account with nothing in it.
  if (!data) throw new Error('No answer');
  const rows = data as Array<Record<string, unknown>>;
  const mine = allCircuits().filter((c) => c.owner === uid);
  const gone = new Set(readGone().map((g) => g.id));
  const online = new Set(rows.map((r) => r.id as string));
  // Saved before, unchanged since, and no longer in the account: deleted on another device.
  for (const c of mine)
    if (c.remote && c.synced && !c.dirty && !online.has(c.remote.id) && c.id !== deskId()) dropDeletedElsewhere(c.id);

  let noRoom = false;
  let readAll = true;
  for (const r of rows) {
    if (gone.has(r.id as string)) continue;
    const here = mine.find((c) => c.remote?.id === r.id);
    if (here && (here.dirty || here.synced === r.updated_at)) continue;
    const { data: full } = await sb.from('circuits').select('doc').eq('id', r.id).single();
    if (!full?.doc) {
      if (!here) readAll = false;
      continue;
    }
    const base = docHash(full.doc);
    // Sent from here, and the answer never came: it's that one, which goes up again as it is by now.
    const hash = rowHash(r as Parameters<typeof rowHash>[0], base);
    const sent = here
      ? undefined
      : allCircuits().find((c) => c.owner === uid && c.sent?.includes(hash) && !(c.remote && online.has(c.remote.id)));
    if (sent) {
      const remote = { id: r.id as string, code: r.link_code as string, owner: uid };
      markSynced(sent.id, -1, { remote, synced: r.updated_at as string, base }, sent.remote?.id);
      continue;
    }
    // What was done here while that was on its way counts: changed or deleted, it's left to the push;
    // opened from its own page, it's here already.
    const now = here ? getCircuit(here.id) : null;
    if (here ? !now || now.dirty || now.rev !== here.rev : allCircuits().some((c) => c.remote?.id === r.id)) continue;
    const details = {
      name: r.title as string,
      description: r.description as string,
      tags: sameTags(r.tags as string[], autoTags((r.parts as Record<string, number>) ?? {}))
        ? null
        : (r.tags as string[]),
      visibility: fromOnline(r.visibility as string),
      remote: { id: r.id as string, code: r.link_code as string, owner: uid },
      picturePath: (r.picture_path as string | null) ?? null,
      pictureCustom: r.picture_custom === true,
      remixOf: (r.remix_of as string | null) ?? null,
      remixed: r.is_remix === true,
      synced: r.updated_at as string,
      base,
    };
    // Only liked, or renamed: the circuit is the one that's here, so nothing is put in its place.
    if (now && now.base === details.base) {
      if (detailsFromAccount(now.id, details) && now.id === deskId()) onDeskUpdated(now.id);
      continue;
    }
    const local = fromAccount(
      now?.id ?? null,
      {
        ...details,
        parts: (r.parts as Record<string, number>) ?? {},
        owner: uid,
        created: new Date(r.created_at as string).getTime(),
        changed: new Date(r.updated_at as string).getTime(),
      },
      { ...(full.doc as object), name: r.title as string },
    );
    if (!local) noRoom = true;
    else if (local === deskId()) onDeskUpdated(local);
  }
  if (noRoom && !saidNoRoom) onProblem('This browser’s storage is full, so some circuits in your account aren’t here');
  saidNoRoom = noRoom;
  return readAll;
}

/** What went wrong saving, said once (a limit or a rule); being offline just waits for next time. */
let onProblem: (text: string) => void = () => undefined;
export const whenSyncFails = (fn: (text: string) => void): void => void (onProblem = fn);

/**
 * Why changes aren't reaching the account, or null: 'offline' (it couldn't be reached; it tries again
 * when the browser is back online, and every half minute), or 'refused' (a limit said no).
 */
export type SyncTrouble = 'offline' | 'refused' | null;
let trouble: SyncTrouble = null;
const troubleListeners = new Set<() => void>();
export const syncTrouble = (): SyncTrouble => trouble;
export function whenSyncTroubleChanges(fn: () => void): void {
  troubleListeners.add(fn);
}
function setTrouble(next: SyncTrouble): void {
  if (next === trouble) return;
  trouble = next;
  troubleListeners.forEach((fn) => fn());
}

/** What the account wouldn't take, and how it was then: it isn't sent again until it has changed. */
const refused = new Map<string, number>();
export const isRefused = (id: string): boolean => refused.has(id) && refused.get(id) === getCircuit(id)?.rev;

async function pushChanged(uid: string): Promise<void> {
  let full = false;
  for (const c of allCircuits()) {
    if (c.owner !== uid || !(c.dirty || pictureToSend(c)) || isRefused(c.id)) continue;
    // A circuit with nothing on it yet waits until it has something.
    const doc = rawCircuit(c.id) as Partial<Record<'boards' | 'parts' | 'wires', unknown[]>> | null;
    if (!doc || (!doc.boards?.length && !doc.parts?.length && !doc.wires?.length)) continue;
    try {
      await pushOne(c.id);
    } catch (e) {
      const text = e instanceof Error ? e.message : '';
      // The database's own check on a circuit, which is how big it is: the others can still go.
      if (/violates check constraint/.test(text)) {
        refused.set(c.id, c.rev);
        onProblem(`“${c.name}” is too big for your account. It’s still in this browser`);
        troubleListeners.forEach((fn) => fn());
        continue;
      }
      const noRoom = e instanceof NoRoom;
      if (noRoom || /Too many|most circuits|limit/i.test(text)) {
        if (trouble !== 'refused') onProblem(text);
        setTrouble('refused');
        // This browser is full, not the account: what's in the account already can still go.
        if (noRoom) {
          full = true;
          continue;
        }
      } else {
        setTrouble('offline');
        pushSoon(30000);
      }
      return;
    }
  }
  if (!full) setTrouble(null);
}

let running: Promise<void> | null = null;
let again = false;

/**
 * Runs `work` while no other tab of this site is syncing: two tabs saving the same new circuit at once
 * would each make it in the account, and it would come back down twice. The list is read afresh by
 * circuits.ts, so the second tab sees what the first saved.
 */
function oneTabAtATime(work: () => Promise<void>): Promise<void> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  return locks ? locks.request('bredbord-sync', work) : work();
}

/** Everything in step now: deletions, then the account's copies down, then this browser's changes up. */
export function syncNow(): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    do {
      again = false;
      const me = signedIn();
      if (!me) break;
      try {
        await oneTabAtATime(async () => {
          await flushGone(me.uid);
          await pull(me.uid);
          await pushChanged(me.uid);
        });
      } catch {
        // Offline: it catches up when it's back, or at the next try.
        setTrouble('offline');
        pushSoon(30000);
      }
    } while (again);
  })().finally(() => {
    running = null;
  });
  return running;
}

let timer: ReturnType<typeof setTimeout> | undefined;
function pushSoon(wait = 6000): void {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const me = signedIn();
    if (me && !running) void oneTabAtATime(() => pushChanged(me.uid)).catch(() => undefined);
  }, wait);
}

let shownFor: string | null | undefined;
let onOwnerChange: (uid: string | null) => void = () => undefined;
/** Called when whose circuits show changes (signing in or out), so the desk can follow. */
export const whenOwnerChanges = (fn: (uid: string | null) => void): void => void (onOwnerChange = fn);

function follow(a: Account): void {
  if (!a.ready) return;
  const uid = a.session?.user.id ?? null;
  // Until a name is picked nothing is the account's yet.
  const who = uid && a.profile ? uid : null;
  if (who !== shownFor) {
    shownFor = who;
    if (who) adopt(who);
    setOwner(who);
    // Every time, the first too: signed out on another page (or the sign-in ran out) while this
    // browser's last circuit was the account's, the desk must move to this browser's own.
    onOwnerChange(who);
  }
  if (who) void syncNow();
}

/** Starts following the account. Call once, after the desk's circuit is known. */
export function startSync(): void {
  onAccountChange(follow);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void syncNow();
  });
  window.addEventListener('online', () => void syncNow());
  onCircuitsChange(() => {
    if (signedIn()) pushSoon();
  });
}
