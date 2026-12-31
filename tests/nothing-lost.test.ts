// Nobody ever loses a circuit: the ways one used to be written over without a word, on the website. The
// real sync, list, autosave and desk-keeping code runs here against an account in memory. The app's own
// tests of the same rules are in its repository (mobile/tests).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAccount, FakeStorage, type Row } from './helpers/account';

const { online } = vi.hoisted(() => ({ online: { account: null as unknown } }));
vi.mock('../src/community/account', () => ({
  getAccount: () => ({ ready: true, session: { user: { id: 'me' } }, profile: { id: 'me' } }),
  need: async () => online.account,
  onAccountChange: () => () => undefined,
}));
vi.mock('../src/app/pictures', () => ({
  readPicture: async () => null,
  keepPicture: async () => false,
  dropPicture: () => undefined,
}));

import * as circuits from '../src/app/circuits';
import { DeskKeeper } from '../src/app/desk-keeper';
import { Store } from '../src/app/store';
import * as sync from '../src/community/sync';
import { emptyDoc, type CircuitDoc, type WireDoc } from '../src/engine/circuit';
import { DOC_VERSION } from '../src/engine/document';

let account: FakeAccount;
let storage: FakeStorage;
let kept: string[];
let problems: string[];

beforeEach(() => {
  account = new FakeAccount();
  online.account = account;
  storage = new FakeStorage();
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('sessionStorage', new FakeStorage());
  circuits.setOwner('me');
  sync.followDesk(() => null);
  sync.whenDeskUpdated(() => undefined);
  kept = [];
  problems = [];
  sync.whenKeptAsCopy((name) => kept.push(name));
  sync.whenSyncFails((text) => problems.push(text));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const wire = (id: string, row: number): WireDoc => ({
  id,
  a: { board: 'b1', hole: `a${row}` },
  b: { board: 'b1', hole: `j${row}` },
  color: 'red',
});
/** A board with these wires on it. */
const board = (...ids: string[]): CircuitDoc => ({
  ...emptyDoc(),
  name: 'Mine',
  boards: [{ id: 'b1', type: 'bb830', x: 0, z: 0 }],
  wires: ids.map((id, i) => wire(id, i + 1)),
  nextId: 100,
});
const wires = (doc: unknown): string[] => (doc as CircuitDoc).wires.map((w) => w.id);
const names = (): string[] =>
  circuits
    .listCircuits()
    .map((c) => c.name)
    .sort();
const named = (name: string) => circuits.allCircuits().find((c) => c.name === name)!;
const here = (id: string): string[] => wires(circuits.rawCircuit(id));

/** What a version of the app after this one might save: a part, a field and a circuit setting this one doesn't know. */
const newer = (doc: CircuitDoc) => ({
  ...doc,
  parts: [{ id: 'p1', def: 'dht22', pins: [{ board: 'b1', hole: 'c10' }] }],
  climate: { celsius: 21 },
});

/** The desk as the page has it: a store that autosaves, and what keeps it in the list. */
function desk(id: string) {
  const store = new Store();
  const told = { kept: vi.fn(), failed: vi.fn(), copied: vi.fn() };
  const keeper = new DeskKeeper(store, told, () => false);
  const got = circuits.openCircuit(id);
  circuits.setCurrent(id);
  if (got && 'doc' in got) {
    store.replace(got.doc);
    keeper.took(id, got.doc);
  }
  return {
    store,
    keeper,
    told,
    draw: (w: string, row: number) => store.update((d) => void d.wires.push(wire(w, row))),
  };
}

describe('a newer version from another device', () => {
  it('that came down while the desk had a change of its own is kept as a copy', async () => {
    const mine = circuits.addCircuit(board('w1'))!;
    await sync.syncNow();
    const { store, keeper, draw } = desk(mine.id);
    draw('here', 8);
    account.change(account.rows[0], board('w1', 'laptop1', 'laptop2'));
    sync.followDesk(() => mine.id);
    sync.whenDeskUpdated((id) => expect(keeper.changedUnder(id)).toBeNull());
    await sync.syncNow();

    expect(wires(store.doc)).toEqual(['w1', 'here']);
    expect(wires(account.rows[0].doc)).toEqual(['w1', 'here']);
    expect(kept).toEqual(['Mine (other device)']);
    expect(here(named('Mine (other device)').id)).toEqual(['w1', 'laptop1', 'laptop2']);
  });

  it('goes on a desk with nothing unsaved, without a copy', async () => {
    const mine = circuits.addCircuit(board('w1'))!;
    await sync.syncNow();
    const { keeper } = desk(mine.id);
    account.change(account.rows[0], board('w1', 'laptop1'));
    const turns: unknown[] = [];
    sync.followDesk(() => mine.id);
    sync.whenDeskUpdated((id) => turns.push(keeper.changedUnder(id)));
    await sync.syncNow();
    expect(turns).toMatchObject([{ doc: { wires: [{ id: 'w1' }, { id: 'laptop1' }] } }]);
    expect(kept).toEqual([]);
  });

  it('isn’t written over by a desk that never heard of it', async () => {
    // Another tab brings it down, and this one keeps its desk before the browser has said so.
    const mine = circuits.addCircuit(board('w1'))!;
    await sync.syncNow();
    const { keeper, draw } = desk(mine.id);
    account.change(account.rows[0], board('w1', 'laptop1'));
    await sync.syncNow();
    draw('here', 8);
    expect(keeper.keep()).toBe(true);
    expect(here(mine.id)).toEqual(['w1', 'here']);
    expect(here(named('Mine (other device)').id)).toEqual(['w1', 'laptop1']);
  });

  it('only renamed: the desk takes the name and keeps its undo', async () => {
    const mine = circuits.addCircuit(board('w1'))!;
    await sync.syncNow();
    const { store, keeper, draw } = desk(mine.id);
    draw('w2', 2);
    keeper.keep();
    await sync.push(mine.id);
    account.change(account.rows[0], account.rows[0].doc, { title: 'Better name' });
    sync.followDesk(() => mine.id);
    sync.whenDeskUpdated((id) => expect(keeper.changedUnder(id)).toBeNull());
    await sync.syncNow();
    expect(store.doc.name).toBe('Better name');
    expect(store.canUndo).toBe(true);
    expect(keeper.unsaved).toBe(false);
    expect(names()).toEqual(['Better name']);
  });

  it('is kept once, however often two devices running it write its memories', () => {
    const ram = (data: string) => ({ ...board('w1'), parts: [{ id: 'p1', def: 'AT28C256', pins: [], data }] });
    expect(circuits.keepTheirs('Mine', ram('AA=='))).toBe(true);
    expect(circuits.keepTheirs('Mine', ram('AQ=='))).toBe(true);
    expect(names()).toEqual(['Mine (other device)']);
    expect(circuits.rawCircuit(named('Mine (other device)').id)).toMatchObject({ parts: [{ data: 'AQ==' }] });
    circuits.keepTheirs('Mine', board('w1', 'w2'));
    expect(names()).toEqual(['Mine (other device 2)', 'Mine (other device)']);
  });
});

describe('a like', () => {
  let mine: circuits.CircuitInfo;
  let row: Row;
  beforeEach(async () => {
    mine = circuits.addCircuit(board('w1'))!;
    await sync.syncNow();
    row = account.rows[0];
    account.like(row);
  });

  it('doesn’t touch the desk or the circuit', async () => {
    const updated = vi.fn();
    sync.followDesk(() => mine.id);
    sync.whenDeskUpdated(updated);
    const text = circuits.circuitText(mine.id);
    const { changed } = circuits.getCircuit(mine.id)!;
    await sync.syncNow();
    expect(updated).not.toHaveBeenCalled();
    expect(circuits.circuitText(mine.id)).toBe(text);
    expect(circuits.getCircuit(mine.id)).toMatchObject({ changed, dirty: false, synced: row.updated_at });
  });

  it('doesn’t take an edit made while the circuits were coming down', async () => {
    account.whileFetching = () => void circuits.saveCircuit(mine.id, board('w1', 'w2'));
    await sync.syncNow();
    expect(here(mine.id)).toEqual(['w1', 'w2']);
    expect(wires(row.doc)).toEqual(['w1', 'w2']);
    expect(kept).toEqual([]);
  });

  it('nor does a real change on another device: both are kept', async () => {
    account.change(row, board('w1', 'laptop1'));
    account.whileFetching = () => void circuits.saveCircuit(mine.id, board('w1', 'w2'));
    await sync.syncNow();
    expect(here(mine.id)).toEqual(['w1', 'w2']);
    expect(here(named('Mine (other device)').id)).toEqual(['w1', 'laptop1']);
  });

  it('nor bring back a circuit deleted while they were coming down', async () => {
    account.whileFetching = () => circuits.deleteCircuit(mine.id);
    await sync.syncNow();
    expect(circuits.listCircuits()).toEqual([]);
  });
});

describe('a circuit from a newer version of the app', () => {
  it('comes down, is renamed here and goes up with everything in it', async () => {
    const theirs = newer(board('w1'));
    account.add(theirs);
    await sync.syncNow();
    const [mine] = circuits.listCircuits();
    circuits.renameCircuit(mine.id, 'Weather');
    circuits.changeCircuit(mine.id, { visibility: 'link' });
    await sync.syncNow();
    expect(account.rows[0]).toMatchObject({ title: 'Weather', visibility: 'link' });
    expect(account.rows[0].doc).toEqual({ ...theirs, name: 'Weather' });
  });

  it('changed on the desk becomes a copy, and the original stays as it was', async () => {
    const theirs = newer(board('w1'));
    account.add(theirs);
    await sync.syncNow();
    const [mine] = circuits.listCircuits();
    const { store, keeper, told, draw } = desk(mine.id);
    expect(keeper.keep()).toBe(true);
    expect(circuits.listCircuits()).toHaveLength(1);
    draw('w2', 2);
    expect(keeper.keep()).toBe(true);
    expect(told.copied).toHaveBeenCalledWith('Mine copy');
    expect(store.doc.name).toBe('Mine copy');
    draw('w3', 3);
    keeper.keep();
    await sync.syncNow();

    expect(account.rows).toHaveLength(2);
    expect(account.rows[0].doc).toEqual(theirs);
    expect(account.rows[1].title).toBe('Mine copy');
    expect(wires(account.rows[1].doc)).toEqual(['w1', 'w2', 'w3']);
  });

  it('is never saved over, whoever asks', async () => {
    account.add(newer(board('w1')));
    await sync.syncNow();
    const [mine] = circuits.listCircuits();
    expect(circuits.saveCircuit(mine.id, board())).toBe(false);
    expect(circuits.rawCircuit(mine.id)).toMatchObject({ climate: { celsius: 21 }, parts: [{ def: 'dht22' }] });
  });

  it('that this one can’t open at all is still kept when both changed it', async () => {
    const mine = circuits.addCircuit(board('w1'))!;
    await sync.syncNow();
    const theirs = { ...board('w9'), version: DOC_VERSION + 1 };
    account.change(account.rows[0], theirs);
    circuits.saveCircuit(mine.id, board('w1', 'w2'));
    await sync.syncNow();
    expect(kept).toEqual(['Mine (other device)']);
    await sync.syncNow();
    expect(wires(account.rows[0].doc)).toEqual(['w1', 'w2']);
    expect(account.rows[1].doc).toEqual({ ...theirs, name: 'Mine (other device)' });
  });

  it('that comes down over the one on the desk leaves the desk as it is, and its next change is a copy', async () => {
    const mine = circuits.addCircuit(board('w1'))!;
    await sync.syncNow();
    const { store, keeper, draw } = desk(mine.id);
    const theirs = { ...board('w9'), version: DOC_VERSION + 1 };
    account.change(account.rows[0], theirs);
    await sync.syncNow();
    expect(keeper.changedUnder(mine.id)).toHaveProperty('error');
    expect(wires(store.doc)).toEqual(['w1']);
    draw('w2', 2);
    keeper.keep();
    await sync.syncNow();
    expect(account.rows[0].doc).toEqual(theirs);
    expect(here(named('Mine copy').id)).toEqual(['w1', 'w2']);
  });
});

describe('a circuit too big for the account', () => {
  it('doesn’t keep the others out of it, and is said once', async () => {
    account.refuses = (row) => row.title === 'Huge';
    const huge = circuits.addCircuit({ ...board('w1'), name: 'Huge' })!;
    circuits.addCircuit({ ...board('w1'), name: 'After' });
    await sync.syncNow();
    await sync.syncNow();
    expect(account.rows.map((r) => r.title)).toEqual(['After']);
    expect(problems).toEqual(['“Huge” is too big for your account. It’s still in this browser']);
    expect(sync.isRefused(huge.id)).toBe(true);
    // Made smaller, it goes.
    account.refuses = null;
    circuits.saveCircuit(huge.id, { ...board('w2'), name: 'Huge' });
    await sync.syncNow();
    expect(account.rows).toHaveLength(2);
    expect(sync.isRefused(huge.id)).toBe(false);
  });
});

describe('a connection that’s lost before the account’s answer', () => {
  it('doesn’t double a new circuit that arrived', async () => {
    const { id } = circuits.addCircuit(board('w1'))!;
    account.unheard = 1;
    await sync.syncNow();
    expect(account.rows).toHaveLength(1);
    // Changed before it's tried again, and tried without a look at the account first.
    circuits.saveCircuit(id, board('w1', 'w2'));
    await sync.push(id);
    await sync.syncNow();
    expect(account.rows.map((r) => wires(r.doc))).toEqual([['w1', 'w2']]);
    expect(names()).toEqual(['Mine']);
  });

  it('nor bring it down beside itself', async () => {
    circuits.addCircuit(board('w1'));
    account.unheard = 1;
    await sync.syncNow();
    await sync.syncNow();
    expect(account.rows).toHaveLength(1);
    expect(names()).toEqual(['Mine']);
    expect(circuits.allCircuits()[0].dirty).toBe(false);
  });

  it('nor makes this browser’s own changes look like another device’s', async () => {
    const { id } = circuits.addCircuit(board('w1'))!;
    await sync.syncNow();
    for (const more of [['w2'], ['w2', 'w3']]) {
      circuits.saveCircuit(id, board('w1', ...more));
      account.unheard = 1;
      await sync.syncNow();
    }
    circuits.saveCircuit(id, board('w1', 'w2', 'w3', 'w4'));
    await sync.syncNow();
    expect(kept).toEqual([]);
    expect(account.rows.map((r) => wires(r.doc))).toEqual([['w1', 'w2', 'w3', 'w4']]);
  });

  it('nor doubles it when it can’t be read to see what it is', async () => {
    const { id } = circuits.addCircuit(board('w1'))!;
    account.unheard = 1;
    await sync.syncNow();
    account.unread = 1;
    await sync.push(id).catch(() => undefined);
    await sync.syncNow();
    expect(account.rows).toHaveLength(1);
    expect(names()).toEqual(['Mine']);
  });

  it('isn’t taken for having arrived because one like it was made on another device', async () => {
    const { id } = circuits.addCircuit(board('w1'))!;
    account.offline = true;
    await sync.push(id).catch(() => undefined);
    account.offline = false;
    account.add(board('w1'), { title: 'For class', description: 'my notes', visibility: 'public' });
    circuits.saveCircuit(id, board('w1', 'w2'));
    await sync.syncNow();
    expect(account.rows.map((r) => [r.title, r.description, r.visibility, wires(r.doc)])).toEqual([
      ['For class', 'my notes', 'public', ['w1']],
      ['Mine', '', 'private', ['w1', 'w2']],
    ]);
    expect(names()).toEqual(['For class', 'Mine']);
  });

  it('with nothing in the answer, isn’t an account with nothing in it', async () => {
    circuits.addCircuit(board('w1'));
    await sync.syncNow();
    account.empty = true;
    await sync.syncNow();
    expect(names()).toEqual(['Mine']);
  });
});

describe('a circuit deleted while it’s on its way to the account', () => {
  it('doesn’t come back, new', async () => {
    const { id } = circuits.addCircuit(board('w1'))!;
    account.onceSent = () => circuits.deleteCircuit(id);
    await sync.syncNow();
    await sync.syncNow();
    expect(account.rows).toEqual([]);
    expect(names()).toEqual([]);
    expect(circuits.listBin()).toHaveLength(1);
  });

  it('isn’t sent at all when that was before it went', async () => {
    const { id } = circuits.addCircuit(board('w1'))!;
    account.offline = true;
    await sync.push(id).catch(() => undefined);
    account.offline = false;
    account.onceListing = () => circuits.deleteCircuit(id);
    await sync.push(id);
    expect(account.rows).toEqual([]);
  });

  it('and brought back, stays, whatever becomes of the old one', async () => {
    const { id } = circuits.addCircuit(board('w1'))!;
    await sync.syncNow();
    circuits.saveCircuit(id, board('w1', 'w2'));
    account.onceSent = () => {
      circuits.deleteCircuit(id);
      circuits.restoreCircuit(id);
    };
    account.undeleted = 1;
    for (let i = 0; i < 3; i++) await sync.syncNow();
    expect(names()).toEqual(['Mine']);
    expect(account.rows.map((r) => wires(r.doc))).toEqual([['w1', 'w2']]);
  });
});

describe('when the account can’t be written over', () => {
  it('and there’s no room for the other device’s version, nothing goes up and it says why', async () => {
    const mine = circuits.addCircuit(board('w1'))!;
    await sync.syncNow();
    account.change(account.rows[0], board('w1', 'laptop1', 'laptop2', 'laptop3'));
    circuits.saveCircuit(mine.id, board('w1', 'w2'));
    storage.quota = storage.used + 50;
    await sync.syncNow();
    expect(wires(account.rows[0].doc)).toEqual(['w1', 'laptop1', 'laptop2', 'laptop3']);
    expect(problems.join()).toMatch(/no room/);
    expect(circuits.getCircuit(mine.id)!.dirty).toBe(true);
  });

  it('keeps the version it finds even when it doesn’t know what the two last had in common', async () => {
    const mine = circuits.addCircuit(board('w1'))!;
    await sync.syncNow();
    // As circuits kept by the first versions are.
    circuits.changeCircuit(mine.id, { base: undefined, synced: null });
    account.change(account.rows[0], board('w1', 'laptop1'));
    circuits.saveCircuit(mine.id, board('w1', 'w2'));
    await sync.syncNow();
    expect(wires(account.rows[0].doc)).toEqual(['w1', 'w2']);
    expect(here(named('Mine (other device)').id)).toEqual(['w1', 'laptop1']);
  });

  it('and there’s no room for what comes down, the circuit here stays, and is known to be older', async () => {
    const mine = circuits.addCircuit(board('w1'))!;
    await sync.syncNow();
    const { synced } = circuits.getCircuit(mine.id)!;
    account.change(account.rows[0], board(...Array.from({ length: 30 }, (_, i) => `w${i}`)));
    storage.quota = storage.used + 50;
    await sync.syncNow();
    expect(here(mine.id)).toEqual(['w1']);
    expect(circuits.getCircuit(mine.id)!.synced).toBe(synced);
    expect(problems.join()).toMatch(/full/);
  });
});

describe('with this browser’s storage nearly full', () => {
  /** Edits a big circuit until the list has no room for it, though the autosave still does. */
  function fullDesk() {
    vi.useFakeTimers();
    vi.stubGlobal('window', globalThis);
    storage.quota = 200_000;
    const mine = circuits.addCircuit(board('w1'))!;
    const d = desk(mine.id);
    vi.advanceTimersByTime(1000);
    storage.fill(900);
    // One change that fits once and not twice.
    d.store.update((doc) => void doc.wires.push(...Array.from({ length: 8 }, (_, i) => wire(`n${i}`, i + 2))));
    vi.advanceTimersByTime(1000);
    return { ...d, id: mine.id };
  }

  it('a save the list didn’t get is a failed save, said once', () => {
    const { keeper, told, draw } = fullDesk();
    expect(wires(JSON.parse(storage.getItem('breadboard-sim/doc')!))).toHaveLength(9);
    expect(keeper.keep()).toBe(false);
    expect(keeper.failing).toBe(true);
    draw('late', 20);
    keeper.keep();
    expect(told.failed).toHaveBeenCalledTimes(1);
    expect(told.kept).not.toHaveBeenCalled();
  });

  it('a reload goes on from the autosave, not from the list’s older copy', () => {
    const { id } = fullDesk();
    expect(here(id)).toEqual(['w1']);
    const store = new Store();
    const keeper = new DeskKeeper(store, { kept: vi.fn(), failed: vi.fn(), copied: vi.fn() }, () => false);
    expect(circuits.startCircuits(store.doc)).toBe(id);
    expect(keeper.start(id)).toBeNull();
    expect(wires(store.doc)).toHaveLength(9);
    expect(keeper.failing).toBe(true);
    // Something is deleted: the next try gets through.
    storage.removeItem('fill');
    expect(keeper.keep()).toBe(true);
    expect(here(id)).toHaveLength(9);
  });

  it('a reload takes the list’s copy once it’s the newer one', () => {
    const { id } = fullDesk();
    storage.removeItem('fill');
    // Another tab, or another device through the account.
    circuits.saveCircuit(id, board('w1', 'elsewhere'));
    const store = new Store();
    const keeper = new DeskKeeper(store, { kept: vi.fn(), failed: vi.fn(), copied: vi.fn() }, () => false);
    expect(keeper.start(id)).toMatchObject({ doc: { wires: [{ id: 'w1' }, { id: 'elsewhere' }] } });
  });

  it('never takes another tab’s autosave for this circuit', () => {
    const { id } = fullDesk();
    storage.removeItem('fill');
    const other = circuits.addCircuit({ ...board('other'), name: 'Other' })!;
    circuits.setCurrent(other.id);
    const store = new Store();
    const keeper = new DeskKeeper(store, { kept: vi.fn(), failed: vi.fn(), copied: vi.fn() }, () => false);
    expect(keeper.start(other.id)).toMatchObject({ doc: { name: 'Other' } });
    expect(here(id)).toEqual(['w1']);
  });

  it('a new circuit whose line in the list doesn’t fit isn’t said to be kept', () => {
    circuits.addCircuit(board('w1'));
    const next = { ...board('w1'), name: 'New' };
    storage.quota = storage.used + JSON.stringify(next).length + 100;
    expect(circuits.addCircuit(next)).toBeNull();
    expect(names()).toEqual(['Mine']);
    expect([...storage.items.keys()].filter((k) => k.startsWith('breadboard-sim/circuit/'))).toHaveLength(1);
  });
});

describe('a circuit that goes on changing as it runs', () => {
  it('is still saved every few seconds', () => {
    vi.useFakeTimers();
    vi.stubGlobal('window', globalThis);
    const store = new Store();
    // An EEPROM being written over and over: a change every 300 ms, and the autosave waits for 400 of quiet.
    for (let i = 0; i < 20; i++) {
      store.update((d) => void (d.name = `write ${i}`), { history: false });
      vi.advanceTimersByTime(300);
    }
    expect(storage.getItem('breadboard-sim/doc')).toMatch(/write 1\d/);
  });

  it('is autosaved before an example is looked at, not the example in its place', () => {
    vi.useFakeTimers();
    vi.stubGlobal('window', globalThis);
    const store = new Store();
    store.update((d) => void (d.name = 'mine'));
    store.hold(true);
    store.replace({ ...board(), name: 'example' });
    vi.advanceTimersByTime(1000);
    expect(JSON.parse(storage.getItem('breadboard-sim/doc')!).name).toBe('mine');
  });
});

describe('a picture framed by hand', () => {
  const JPEG = 'data:image/jpeg;base64,AAAA';

  it('doesn’t hide a newer version from another device', async () => {
    const mine = circuits.addCircuit(board('w1'))!;
    await sync.syncNow();
    const row = account.rows[0];
    account.change(row, board('w1', 'phone1'));
    await sync.setPicture(mine.id, JPEG);
    expect(row.picture_custom).toBe(true);
    expect(here(mine.id)).toEqual(['w1', 'phone1']);
    circuits.saveCircuit(mine.id, board('w1', 'phone1', 'laptop1'));
    await sync.syncNow();
    expect(wires(row.doc)).toEqual(['w1', 'phone1', 'laptop1']);
    expect(kept).toEqual([]);
  });

  it('goes up after a like, which changes the row and not the circuit', async () => {
    const mine = circuits.addCircuit(board('w1'))!;
    await sync.syncNow();
    account.like(account.rows[0]);
    await sync.setPicture(mine.id, JPEG);
    expect(account.rows[0].picture_custom).toBe(true);
    expect(circuits.getCircuit(mine.id)).toMatchObject({ dirty: false, synced: account.rows[0].updated_at });
  });
});

it('a circuit has one picture in the account, a WebP or a JPEG, and none once it’s deleted', async () => {
  const mine = circuits.addCircuit(board('w1'))!;
  await sync.syncNow();
  for (const type of ['image/jpeg', 'image/webp']) {
    await sync.setPicture(mine.id, `data:${type};base64,AAAA`);
    expect([...account.pictures]).toEqual([[`me/${account.rows[0].id}.jpg`, type]]);
  }
  circuits.deleteCircuit(mine.id);
  await sync.syncNow();
  expect(account.pictures.size).toBe(0);
});

describe('a sign-in that has run out', () => {
  it('takes nothing for deleted', async () => {
    const mine = circuits.addCircuit(board('w1'))!;
    await sync.syncNow();
    account.signedIn = false;
    await sync.syncNow();
    expect(here(mine.id)).toEqual(['w1']);
    expect(circuits.getCircuit(mine.id)).toBeTruthy();
  });
});

it('a new circuit isn’t sent while this browser has no room to note that it arrived, and the others still are', async () => {
  const other = circuits.addCircuit({ ...board('w1'), name: 'Other' })!;
  await sync.syncNow();
  circuits.addCircuit(board('w1'));
  circuits.saveCircuit(other.id, { ...board('w1', 'w2'), name: 'Other' });
  storage.quota = storage.used + 150;
  for (let i = 0; i < 3; i++) await sync.syncNow();
  expect(account.rows.map((r) => [r.title, wires(r.doc)])).toEqual([['Other', ['w1', 'w2']]]);
  expect(problems).toEqual(['This browser’s storage is full, so “Mine” can’t be saved to your account']);
  expect(sync.syncTrouble()).toBe('refused');
  storage.quota = Infinity;
  await sync.syncNow();
  await sync.syncNow();
  expect(account.rows.map((r) => r.title)).toEqual(['Other', 'Mine']);
  expect(sync.syncTrouble()).toBeNull();
});
