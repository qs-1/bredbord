// The rules the database keeps (supabase/migrations/), tried in a database of the test's own: who may do what, and how
// much of it. Nothing here reaches the real one.

import { readdirSync, readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MOST_BYTES } from '../src/view/picture';

vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

const DIR = new URL('../supabase/migrations/', import.meta.url);
/** What Supabase has before any of ours: its roles, who's asking, and where files go. */
const SUPABASE = `
  create role anon; create role authenticated;
  create schema auth; create schema storage;
  create table auth.users (id uuid primary key, email text);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
  create table storage.buckets
    (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key default gen_random_uuid(),
    bucket_id text references storage.buckets, name text, metadata jsonb, unique (bucket_id, name));
  create function storage.foldername(name text) returns text[] language sql immutable as
    $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
  alter table storage.objects enable row level security;
  grant usage on schema auth, storage, public to anon, authenticated;
  grant all on storage.objects to anon, authenticated;
  alter default privileges in schema public grant all on tables to anon, authenticated;
  alter default privileges in schema public grant execute on functions to anon, authenticated;
`;
const ID = (n: number): string => `00000000-0000-0000-0000-00000000000${n}`;
const [ANN, BOB, BOSS, NEW] = [1, 2, 3, 4].map(ID);

let empty: Blob | undefined;
let db: PGlite;
beforeEach(async () => {
  if (!empty) {
    db = new PGlite();
    await db.exec(SUPABASE);
    for (const file of readdirSync(DIR).sort()) await db.exec(readFileSync(new URL(file, DIR), 'utf8'));
    empty = (await db.dumpDataDir('none')) as Blob;
  } else db = new PGlite({ loadDataDir: empty });
  await db.exec(`insert into auth.users values ('${ANN}', 'ann@x.y'), ('${BOB}', 'Bob@x.y'), ('${BOSS}', 'boss@x.y')`);
  for (const [id, name] of [
    [ANN, 'ann'],
    [BOB, 'bob'],
    [BOSS, 'boss'],
  ])
    await db.query(`insert into public.profiles (id, username, picture) values ($1, $2, 'NE555')`, [id, name]);
  await db.exec(`update public.profiles set is_admin = true where id = '${BOSS}'`);
});

type Row = Record<string, unknown>;
/** What `who` (signed out: null) gets for it, or why it's refused. */
async function as(who: string | null, sql: string, params: unknown[] = []): Promise<Row[] | string> {
  await db.exec(`select set_config('test.uid', '${who ?? ''}', false); set role ${who ? 'authenticated' : 'anon'}`);
  try {
    return (await db.query<Row>(sql, params)).rows;
  } catch (e) {
    return (e as Error).message;
  } finally {
    await db.exec('reset role');
  }
}
const share = (who: string, visibility: string): Promise<Row[] | string> =>
  as(who, `insert into public.circuits (title, doc, visibility) values ('x', '{}', $1) returning id`, [visibility]);
const idOf = (rows: Row[] | string): string => (rows as Row[])[0].id as string;
const rename = (who: string, name: string): Promise<Row[] | string> =>
  as(who, 'update public.profiles set username = $1 where id = $2', [name, who]);
const DONE: Row[] = [];
const NOT_YOURS = /row-level security/;

describe('the database', () => {
  it('shows a circuit to those it’s for', async () => {
    const all = 'select id from public.circuits';
    for (const v of ['private', 'link', 'public']) await share(ANN, v);
    expect(await as(null, all)).toHaveLength(1);
    expect(await as(BOB, all)).toHaveLength(1);
    expect(await as(ANN, all)).toHaveLength(3);
    // To moderate: what's shared, not what's private.
    expect(await as(BOSS, all)).toHaveLength(2);
    expect(await as(BOB, `update public.circuits set title = 'mine now' returning id`)).toEqual([]);
    expect(await as(BOB, 'delete from public.circuits returning id')).toEqual([]);
    expect(await as(ANN, 'update public.circuits set like_count = 99')).toMatch(/permission denied/);
    expect(await as(ANN, 'update public.profiles set is_admin = true')).toMatch(/permission denied/);
  });

  it('keeps names that pass for Bredbord itself', async () => {
    for (const name of [
      'admin',
      'adm1n',
      'supp0rt 24',
      'bredbord',
      'the bredbord team',
      'br3db0rd',
      'ad_min',
      'official jo',
    ])
      expect([name, await rename(ANN, name)]).toEqual([name, 'That name is taken']);
    for (const name of ['badminton', 'ann 2', 'supporter', 'led 555', 'staffan', '123'])
      expect([name, await rename(ANN, name)]).toEqual([name, DONE]);
    await db.exec(`insert into auth.users values ('${NEW}', 'new@x.y')`);
    const join = `insert into public.profiles (id, username, picture) values ($1, 'bredbord', 'NE555')`;
    expect(await as(NEW, join, [NEW])).toBe('That name is taken');
    expect(await rename(BOSS, 'bredbord')).toEqual(DONE);
  });

  it('has so much room for each account’s circuits', async () => {
    // Kept as they are, so that a circuit takes the room it seems to.
    await db.exec('alter table public.circuits alter column doc set storage external');
    const big = (n: number): string =>
      `insert into public.circuits (title, doc, visibility)
        select 'x', jsonb_build_object('a', repeat('a', 900000)), 'private' from generate_series(1, ${n})`;
    expect(await as(ANN, big(28))).toEqual(DONE);
    expect(await as(ANN, big(2))).toBe('Too many circuits for one account. Delete some to save more');
    expect(await as(BOB, big(1))).toEqual(DONE);
    // Full, a circuit's name can still change, and with one gone there's room for one.
    expect(await as(ANN, big(1))).toEqual(DONE);
    expect(await as(ANN, big(1))).toMatch(/Too many circuits/);
    expect(await as(ANN, `update public.circuits set title = 'y'`)).toEqual(DONE);
    await as(
      ANN,
      'delete from public.circuits where id = (select id from public.circuits where owner = auth.uid() limit 1)',
    );
    expect(await as(ANN, big(1))).toEqual(DONE);
    const tags = `insert into public.circuits (title, doc, visibility, tags) values ('x', '{}', 'private', array[repeat('a', 5000)])`;
    expect(await as(BOB, tags)).toMatch(/circuits_tags_size/);
  });

  it('takes a circuit’s picture as WebP, and as JPEG from older apps and Safari', async () => {
    const { rows } = await db.query('select id, public, file_size_limit, allowed_mime_types from storage.buckets');
    expect(rows).toEqual([
      { id: 'pictures', public: true, file_size_limit: MOST_BYTES, allowed_mime_types: ['image/webp', 'image/jpeg'] },
    ]);
  });

  it('has so much room for each account’s pictures', async () => {
    const put = (who: string | null, name: string, size: number): Promise<Row[] | string> =>
      as(
        who,
        `insert into storage.objects (bucket_id, name, metadata) values ('pictures', $1, $2)
          on conflict (bucket_id, name) do update set metadata = excluded.metadata`,
        [name, JSON.stringify({ size })],
      );
    expect(await put(BOB, `${BOB}/a.jpg`, 50_000)).toEqual(DONE);
    expect(await put(BOB, `${BOB}/a.jpg`, 60_000)).toEqual(DONE);
    expect(await put(BOB, `${ANN}/a.jpg`, 5)).toMatch(NOT_YOURS);
    expect(await put(null, `${ANN}/a.jpg`, 5)).toMatch(/row-level|permission denied/);
    await db.exec(`insert into storage.objects (bucket_id, name, metadata)
      select 'pictures', '${ANN}/' || n || '.jpg', '{"size": 262144}' from generate_series(1, 400) n`);
    expect(await put(ANN, `${ANN}/new.jpg`, 5)).toMatch(NOT_YOURS);
    // One over an old one is no more than there was, and a smaller one there makes room.
    expect(await put(ANN, `${ANN}/7.jpg`, 9)).toEqual(DONE);
    expect(await put(ANN, `${ANN}/new.jpg`, 262_144)).toEqual(DONE);
    expect(await put(ANN, `${ANN}/newer.jpg`, 5)).toMatch(NOT_YOURS);
  });

  it('lets the admin block an account, and a new one of the same person stays blocked', async () => {
    const shared = idOf(await share(BOB, 'public'));
    const own = idOf(await share(BOB, 'private'));
    const anns = idOf(await share(ANN, 'public'));
    const block = 'select public.set_blocked($1, true)';
    await as(ANN, `insert into public.reports (circuit_id, reason) values ($1, 'bad')`, [shared]);
    expect(await as(BOB, block, [ANN])).toBe('Only the admin can do that');
    expect(await as(null, block, [ANN])).toMatch(/permission denied/);
    expect(await as(BOSS, block, [BOSS])).toMatch(/can't be blocked/);
    expect(await as(BOSS, block, [BOB])).toHaveLength(1);

    expect(await as(null, 'select id from public.circuits')).toEqual([{ id: anns }]);
    expect(await as(BOSS, 'select id from public.reports where not handled')).toEqual([]);
    expect(await as(BOB, 'select hidden from public.circuits where id = $1', [own])).toEqual([{ hidden: false }]);
    // Not again, whichever way.
    const no = "This account can't share circuits";
    expect(await share(BOB, 'public')).toBe(no);
    expect(await share(BOB, 'link')).toBe(no);
    const show = `update public.circuits set visibility = 'link' where id = $1`;
    expect(await as(BOB, show, [own])).toBe(no);
    await as(BOB, `update public.circuits set visibility = 'private' where id = $1`, [shared]);
    expect(await as(BOB, show, [shared])).toBe(no);
    expect(await as(BOB, 'insert into public.likes (circuit_id) values ($1)', [anns])).toMatch(NOT_YOURS);
    expect(await as(BOB, 'insert into public.reports (circuit_id) values ($1)', [anns])).toMatch(NOT_YOURS);
    const picture = `insert into storage.objects (bucket_id, name) values ('pictures', $1)`;
    expect(await as(BOB, picture, [`${BOB}/b.jpg`])).toMatch(NOT_YOURS);
    // What's theirs is still kept, and nobody else is any the worse.
    expect(await share(BOB, 'private')).toHaveLength(1);
    expect(await as(ANN, 'insert into public.likes (circuit_id) values ($1)', [anns])).toEqual(DONE);
    // Who's blocked is for the admin to see.
    expect(await as(BOB, 'select * from public.blocked')).toMatch(/permission denied/);
    expect(await as(BOB, 'select * from public.blocked_accounts()')).toBe('Only the admin can do that');
    expect(await as(BOB, 'select public.email_hash($1)', [ANN])).toMatch(/permission denied/);
    const names = 'select username from public.blocked_accounts()';
    expect(await as(BOSS, names)).toEqual([{ username: 'bob' }]);

    await db.exec(`delete from auth.users where id = '${BOB}'; insert into auth.users values ('${NEW}', 'bob@X.y')`);
    await as(NEW, `insert into public.profiles (id, username, picture) values ($1, 'bobby', 'NE555')`, [NEW]);
    expect(await share(NEW, 'public')).toBe(no);
    expect(await as(BOSS, names)).toEqual([{ username: null }]);
    await as(BOSS, 'select public.set_blocked(id, false) from public.blocked_accounts()');
    expect(await share(NEW, 'public')).toHaveLength(1);
  });
});
