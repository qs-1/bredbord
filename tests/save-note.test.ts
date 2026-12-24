import { expect, it, vi } from 'vitest';
import { FakeAccount, FakeStorage } from './helpers/account';

const online = vi.hoisted(() => ({ account: null as unknown }));
vi.mock('../src/community/supabase', () => ({ missingPictureCustomColumn: () => false }));
vi.mock('../src/community/account', () => ({
  getAccount: () => ({ ready: true, session: { user: { id: 'me' } }, profile: { id: 'me' } }),
  need: async () => online.account,
  onAccountChange: () => () => undefined,
}));
vi.mock('../src/app/pictures', () => ({ readPicture: async () => null }));
vi.mock('../src/ui/px', () => ({ icon: () => '' }));

import * as circuits from '../src/app/circuits';
import * as sync from '../src/community/sync';
import { emptyDoc, type CircuitDoc } from '../src/engine/circuit';
import { SaveNote } from '../src/ui/save-note';

it('goes by the circuit on the desk, not by another the account won’t take', async () => {
  const account = new FakeAccount();
  online.account = account;
  vi.useFakeTimers();
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('localStorage', new FakeStorage());
  circuits.setOwner('me');
  const board = (name: string, x = 0): CircuitDoc => ({
    ...emptyDoc(),
    name,
    boards: [{ id: 'b1', type: 'bb830', x, z: 0 }],
  });
  const dataset: { tip?: string } = {};
  const classes = new Set<string>();
  const el = {
    dataset,
    classList: { add: (c: string) => classes.add(c), remove: (c: string) => classes.delete(c) },
    ...{ append: () => undefined, replaceChildren: () => undefined, hidden: false },
  };
  new SaveNote(el as unknown as HTMLElement, () => true);

  account.refuses = (row) => row.title === 'Huge';
  const huge = circuits.addCircuit(board('Huge'))!;
  const mine = circuits.addCircuit(board('Mine'))!;
  circuits.setCurrent(huge.id);
  await sync.syncNow();
  expect(dataset.tip).toBe('Saved in this browser');
  vi.advanceTimersByTime(5000);
  expect(classes.has('gone')).toBe(false);

  circuits.setCurrent(mine.id);
  circuits.saveCircuit(mine.id, board('Mine', 10));
  expect(dataset.tip).toBe('');
  await sync.syncNow();
  expect(dataset.tip).toBe('Saved to your account');
  vi.advanceTimersByTime(5000);
  expect(classes.has('gone')).toBe(true);
});
