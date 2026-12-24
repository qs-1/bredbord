import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDoc } from '../src/engine/circuit';
import { codeFromPath, codeFromSearch, linkFor } from '../src/community/links';
import { partName, partPictureBody, partsInOrder } from '../src/ui/part-picture';

describe('link addresses', () => {
  const code = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';

  it('reads the code from /c/<code>, with or without a slash', () => {
    expect(codeFromPath(`/c/${code}`)).toBe(code);
    expect(codeFromPath(`/c/${code}/`)).toBe(code);
    expect(new URL(linkFor(code)).pathname).toBe(`/c/${code}`);
  });

  it('turns down anything that isn’t a link code', () => {
    for (const path of ['/c/', '/c', '/c/a/b', '/c/ab', '/c/<script>', `/x/${code}`])
      expect(codeFromPath(path)).toBeNull();
  });

  it('reads the desk’s ?c=', () => {
    expect(codeFromSearch(`?c=${code}`)).toBe(code);
    expect(codeFromSearch('?c=no%20way')).toBeNull();
    expect(codeFromSearch('')).toBeNull();
  });
});

describe('parts list', () => {
  it('puts chips first, then the most used, and leaves out unknown parts', () => {
    const list = partsInOrder({ resistor: 4, NE555: 1, 'led-red': 2, 'no-such-part': 3, '74HC595': 2 });
    expect(list.map((p) => p.id)).toEqual(['74HC595', 'NE555', 'resistor', 'led-red']);
  });

  it('names and draws parts as the parts panel does', () => {
    expect(partName('NE555')).toBe('NE555');
    expect(partName('led-green')).toBe('Green LED');
    expect(partPictureBody('NE555')).toContain('555');
    expect(partPictureBody('led-green')).toContain('#2fa84f');
    expect(partPictureBody('no-such-part')).toBe('');
  });
});

describe('my circuits in this browser', () => {
  const items = new Map<string, string>();
  beforeEach(() => {
    items.clear();
    vi.resetModules();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => items.get(k) ?? null,
      setItem: (k: string, v: string) => void items.set(k, v),
      removeItem: (k: string) => void items.delete(k),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  const named = (name: string) => ({ ...createDoc(), name });

  it('starts with the desk’s circuit and the ones kept aside before', async () => {
    items.set('breadboard-sim/kept', JSON.stringify([{ name: 'Old', at: 1, doc: named('Old') }]));
    const c = await import('../src/app/circuits');
    const id = c.startCircuits(named('Desk'));
    expect(c.currentId()).toBe(id);
    expect(
      c
        .listCircuits()
        .map((x) => x.name)
        .sort(),
    ).toEqual(['Desk', 'Old']);
    expect(items.has('breadboard-sim/kept')).toBe(false);
  });

  it('marks changes to go up, and only clean once the same version went up', async () => {
    const c = await import('../src/app/circuits');
    const info = c.addCircuit(named('A'))!;
    c.markSynced(info.id, info.rev, { synced: 't1' }, undefined);
    expect(c.getCircuit(info.id)!.dirty).toBe(false);
    c.saveCircuit(info.id, named('B'));
    const rev = c.getCircuit(info.id)!.rev;
    c.saveCircuit(info.id, named('C'));
    c.markSynced(info.id, rev, { synced: 't2' }, undefined);
    expect(c.getCircuit(info.id)!.dirty).toBe(true);
    expect(c.getCircuit(info.id)!.name).toBe('C');
  });

  it('shows only the signed-in account’s; signed-out circuits join the account', async () => {
    const c = await import('../src/app/circuits');
    c.addCircuit(named('Mine here'));
    c.setOwner('someone');
    expect(c.listCircuits()).toHaveLength(0);
    c.adopt('someone');
    expect(c.listCircuits().map((x) => x.name)).toEqual(['Mine here']);
    c.setOwner(null);
    expect(c.listCircuits()).toHaveLength(0);
  });

  it('remembers account circuits deleted here, to delete them there', async () => {
    const c = await import('../src/app/circuits');
    c.setOwner('u');
    const info = c.addCircuit(named('Shared'), { remote: { id: 'r1', code: 'x', owner: 'u' } })!;
    c.deleteCircuit(info.id);
    expect(c.readGone()).toEqual([{ id: 'r1', owner: 'u' }]);
    expect(c.readCircuit(info.id)).toBeNull();
  });

  describe('duplicate', () => {
    // The pictures are kept in IndexedDB, which these tests don't have: a map stands in.
    const pictures = new Map<string, string>();
    beforeEach(() => {
      pictures.clear();
      vi.doMock('../src/app/pictures', () => ({
        readPicture: async (id: string) => pictures.get(id) ?? null,
        keepPicture: async (id: string, jpeg: string) => (pictures.set(id, jpeg), true),
        dropPicture: (id: string) => void pictures.delete(id),
      }));
    });
    afterEach(() => vi.doUnmock('../src/app/pictures'));

    it('names the copy "Name copy", then "Name copy 2"', async () => {
      const c = await import('../src/app/circuits');
      const info = c.addCircuit(named('Clock'))!;
      const first = (await c.duplicateCircuit(info.id))!;
      const second = (await c.duplicateCircuit(info.id))!;
      expect(first.name).toBe('Clock copy');
      expect(second.name).toBe('Clock copy 2');
      expect(c.readCircuit(first.id)!.name).toBe('Clock copy');
      expect(c.freeName('Clock')).toBe('Clock 2');
      expect(c.freeName('Counter')).toBe('Counter');
    });

    it('keeps the circuit, description, tags and remix credit, as a new private circuit', async () => {
      const c = await import('../src/app/circuits');
      c.setOwner('u');
      const doc = named('Blinky');
      const info = c.addCircuit(doc, {
        description: 'Two LEDs',
        tags: ['Timers'],
        remixOf: 'original',
        visibility: 'public',
        remote: { id: 'r1', code: 'x', owner: 'u' },
        picturePath: 'u/r1.jpg',
        synced: 't1',
        base: 'hash',
      })!;
      c.markSynced(info.id, info.rev, {}, 'r1');
      const copy = (await c.duplicateCircuit(info.id))!;
      expect(copy.id).not.toBe(info.id);
      expect(copy).toMatchObject({
        description: 'Two LEDs',
        tags: ['Timers'],
        remixOf: 'original',
        visibility: 'me',
        remote: null,
        picturePath: null,
        synced: null,
        owner: 'u',
        dirty: true,
      });
      expect(copy.base).toBeUndefined();
      expect(c.readCircuit(copy.id)).toEqual({ ...c.readCircuit(info.id), name: 'Blinky copy' });
      // The original is left as it was.
      expect(c.getCircuit(info.id)).toMatchObject({ name: 'Blinky', dirty: false, remote: { id: 'r1' } });
      expect(c.listCircuits()).toHaveLength(2);
    });

    it('copies the picture kept in this browser, framed by hand or not', async () => {
      const c = await import('../src/app/circuits');
      const info = c.addCircuit(named('Framed'))!;
      await c.setLocalPicture(info.id, 'data:framed', true);
      const copy = (await c.duplicateCircuit(info.id))!;
      expect(pictures.get(copy.id)).toBe('data:framed');
      expect(copy.pictureCustom).toBe(true);
      expect(copy.picture! >= copy.changed).toBe(true);

      const plain = c.addCircuit(named('Plain'))!;
      expect((await c.duplicateCircuit(plain.id))!.picture).toBeUndefined();
    });

    it('keeps an old picture old, so the copy gets a new one', async () => {
      const c = await import('../src/app/circuits');
      const info = c.addCircuit(named('Old picture'))!;
      await c.setLocalPicture(info.id, 'data:old');
      c.changeCircuit(info.id, { changed: c.getCircuit(info.id)!.picture! + 1 });
      const copy = (await c.duplicateCircuit(info.id))!;
      expect(pictures.get(copy.id)).toBe('data:old');
      expect(copy.picture! < copy.changed).toBe(true);
      expect(copy.pictureCustom).toBeUndefined();
    });

    it('gives null for a circuit that isn’t there', async () => {
      const c = await import('../src/app/circuits');
      expect(await c.duplicateCircuit('nothing')).toBeNull();
    });
  });
});

describe('account names', async () => {
  const { cleanName, nameProblem, PICTURES } = await import('../src/community/account');

  it('tidies a name the way the database wants it', () => {
    expect(cleanName('  Test   Maker ')).toBe('test maker');
    expect(nameProblem('test maker')).toBeNull();
    expect(nameProblem('test_maker')).toBeNull();
    for (const bad of ['ab', 'a'.repeat(21), 'no-dash', 'Caps', ' lead', 'two  spaces'])
      expect(nameProblem(bad)).not.toBeNull();
  });

  it('only offers pictures the database allows, each with a drawing', () => {
    const sql = readFileSync('supabase/migrations/20261117000000_community.sql', 'utf8');
    const allowed = /picture in \(([^)]*)\)/.exec(sql)![1].match(/[\w-]+(?=')/g);
    expect([...PICTURES].sort()).toEqual(allowed!.sort());
    for (const id of PICTURES) expect(partPictureBody(id)).not.toBe('');
  });
});
