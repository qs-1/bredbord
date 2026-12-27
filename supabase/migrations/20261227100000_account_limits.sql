-- Room for each account, blocked accounts, and names nobody can take.
--
-- Apply it once, after the files before it, in the dashboard's SQL editor. See supabase/README.md.

-- ---------- Room for each account ----------

-- A circuit could have 8 tags of any length. The ones on it already are left as they are.
alter table public.circuits add constraint circuits_tags_size check (pg_column_size(tags) <= 1000) not valid;

-- 25 MB of circuits, as they're stored, for each account: some hundreds of the largest, thousands of others.
create function public.limit_room() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- One at a time for each account, so that many sent at once are all counted.
  perform pg_advisory_xact_lock(hashtextextended(new.owner::text, 0));
  if (select coalesce(sum(pg_column_size(doc) + pg_column_size(parts)), 0) from public.circuits
      where owner = new.owner and id <> new.id) + pg_column_size(new.doc) > 25 * 1024 * 1024 then
    -- The apps show a refusal that says "Too many".
    raise exception 'Too many circuits for one account. Delete some to save more';
  end if;
  return new;
end;
$$;
create trigger circuits_room before insert or update of doc on public.circuits
  for each row execute function public.limit_room();

-- ---------- Blocked accounts ----------

-- A blocked account keeps its own circuits, but can't share, like, report or put up pictures. The address it signs in
-- with is kept scrambled, so that deleting the account and making a new one doesn't lift the block. Nobody reads
-- this table: the functions below do.
create table public.blocked (
  id uuid primary key,
  email_hash text,
  blocked_at timestamptz not null default now()
);
alter table public.blocked enable row level security;
revoke all on public.blocked from anon, authenticated;

create function public.email_hash(person uuid) returns text
language sql stable security definer set search_path = '' as $$
  select encode(sha256(convert_to(lower(email), 'UTF8')), 'hex') from auth.users where id = person and email <> '';
$$;
revoke all on function public.email_hash(uuid) from public, anon, authenticated;

-- Whether whoever asks is blocked. It says nothing about anybody else.
create function public.is_blocked() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.blocked where id = auth.uid() or email_hash = public.email_hash(auth.uid())
  );
$$;

-- Blocks an account, and hides everything it has shared; or lifts the block, and leaves what's hidden to be shown again
-- one by one.
create function public.set_blocked(person uuid, block boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Only the admin can do that';
  end if;
  if not block then
    delete from public.blocked where id = person or email_hash = public.email_hash(person);
    return;
  end if;
  if exists (select 1 from public.profiles where id = person and is_admin) then
    raise exception 'The admin can''t be blocked';
  end if;
  insert into public.blocked (id, email_hash) values (person, public.email_hash(person)) on conflict (id) do nothing;
  update public.circuits set hidden = true where owner = person and visibility::text <> 'private' and not hidden;
  update public.reports set handled = true
    where not handled and circuit_id in (select id from public.circuits where owner = person);
end;
$$;
revoke all on function public.set_blocked(uuid, boolean) from public, anon;
grant execute on function public.set_blocked(uuid, boolean) to authenticated;

-- The blocked accounts, for the admin: the last blocked first, with no name if the account is gone.
create function public.blocked_accounts() returns table (id uuid, username text, blocked_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Only the admin can do that';
  end if;
  return query
    select b.id, p.username, b.blocked_at
    from public.blocked b left join public.profiles p on p.id = b.id
    order by b.blocked_at desc;
end;
$$;
revoke all on function public.blocked_accounts() from public, anon;
grant execute on function public.blocked_accounts() to authenticated;

drop policy "like public circuits" on public.likes;
create policy "like public circuits" on public.likes for insert to authenticated with check (
  user_id = auth.uid()
  and not public.is_blocked()
  and exists (select 1 from public.circuits c where c.id = circuit_id and c.visibility = 'public' and not c.hidden)
);
drop policy "report as yourself" on public.reports;
create policy "report as yourself" on public.reports for insert to authenticated
  with check (reporter = auth.uid() and not public.is_blocked());

-- As before (20261118100000_private_circuits.sql), and not for a blocked account.
create or replace function public.limit_shares() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(new.owner::text, 0));
  if tg_op = 'INSERT' then
    if (select count(*) from public.circuits where owner = new.owner and created_at > now() - interval '1 day') >= 200 then
      raise exception 'Too many new circuits today. Try again tomorrow';
    end if;
    if (select count(*) from public.circuits where owner = new.owner) >= 2000 then
      raise exception 'That''s the most circuits one account can keep';
    end if;
  end if;
  if new.visibility::text <> 'private' and (tg_op = 'INSERT' or old.visibility::text = 'private') then
    if public.is_blocked() then
      raise exception 'This account can''t share circuits';
    end if;
    if (select count(*) from public.circuits
        where owner = new.owner and id <> new.id and shared_at > now() - interval '1 day') >= 30 then
      raise exception 'Too many circuits shared today. Try again tomorrow';
    end if;
    if (select count(*) from public.circuits
        where owner = new.owner and id <> new.id and visibility::text <> 'private') >= 500 then
      raise exception 'That''s the most circuits one person can share';
    end if;
    new.shared_at := now();
  end if;
  return new;
end;
$$;

-- ---------- Names nobody can take ----------

-- Names that would pass for Bredbord itself, also with digits for letters (adm1n) or a number after them (support2).
-- A name somebody has already stays theirs, and the admin can take any.
create function public.check_name() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  word text;
  spelt text;
begin
  if new.is_admin or (tg_op = 'UPDATE' and new.username = old.username) then
    return new;
  end if;
  foreach word in array regexp_split_to_array(new.username, '[ _]+') || regexp_replace(new.username, '[ _]', '', 'g') loop
    foreach spelt in array array[
      translate(regexp_replace(word, '[0-9]+$', ''), '0134578', 'oieastb'),
      translate(regexp_replace(word, '[0-9]+$', ''), '0134578', 'oleastb'),
      translate(word, '0134578', 'oieastb'),
      translate(word, '0134578', 'oleastb')
    ] loop
      if spelt like '%bredbord%'
        or spelt in ('admin', 'admins', 'administrator', 'moderator', 'moderators', 'support', 'staff', 'official') then
        raise exception 'That name is taken';
      end if;
    end loop;
  end loop;
  return new;
end;
$$;
create trigger profiles_name before insert or update of username on public.profiles
  for each row execute function public.check_name();

-- ---------- Pictures ----------

-- 100 MB of pictures for each account, not counting the one a new one goes over. One whose size isn't known yet counts
-- as the largest there can be.
create function public.picture_fits(file text) returns boolean
language sql stable security definer set search_path = '' as $$
  select not public.is_blocked() and count(*) < 2000
    and coalesce(sum(coalesce((metadata ->> 'size')::bigint, 262144)), 0) < 100 * 1024 * 1024
  from storage.objects
  where bucket_id = 'pictures' and name like auth.uid()::text || '/%' and name <> file;
$$;
revoke all on function public.picture_fits(text) from public, anon;
grant execute on function public.picture_fits(text) to authenticated;

drop policy "put pictures in your folder" on storage.objects;
create policy "put pictures in your folder" on storage.objects for insert to authenticated with check (
  bucket_id = 'pictures' and (storage.foldername(name))[1] = auth.uid()::text and public.picture_fits(name)
);
drop policy "replace pictures in your folder" on storage.objects;
create policy "replace pictures in your folder" on storage.objects for update to authenticated
  using (bucket_id = 'pictures' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (
    bucket_id = 'pictures' and (storage.foldername(name))[1] = auth.uid()::text and public.picture_fits(name)
  );

revoke all on function public.limit_room(), public.limit_shares(), public.check_name() from public, anon, authenticated;
