-- Six String Notebook: the Community database.
-- Run it once in a new Supabase project (SQL Editor). Every rule about who may do what
-- is enforced here, because anyone can call the database directly with the public key.
-- Supabase provides the auth schema and the anon and authenticated roles.

begin;

create schema private; -- not reachable from the app

-- ---------- players ----------
create table public.profiles (
  id uuid primary key default auth.uid() references auth.users on delete cascade,
  name text not null check (name = btrim(name) and char_length(name) between 2 and 30 and name !~ '[[:cntrl:]]'),
  blocked boolean not null default false, -- set by the owner: can no longer publish, vote or report
  created timestamptz not null default now()
);
create unique index profiles_name on public.profiles (lower(name));

create function private.is_blocked() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select blocked from public.profiles where id = auth.uid()), false);
$$;

-- ---------- versions of songs ----------
-- Spelling, spaces, capitals and a leading "The" don't split one song into two.
create function private.song_key(title text, artist text) returns text
language sql immutable set search_path = '' as $$
  select regexp_replace(lower(title), '[[:space:][:punct:]]+', '', 'g') || '|' ||
         regexp_replace(regexp_replace(lower(btrim(artist)), '^the[[:space:]]+', ''), '[[:space:][:punct:]]+', '', 'g');
$$;

-- Chords only: no lyrics, tabs, files or links, and nothing oversized.
create function private.is_chords(d jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare x jsonb; filled boolean := false;
begin
  if jsonb_typeof(d) is distinct from 'object' or octet_length(d::text) > 40000 then return false; end if;
  if exists (select 1 from jsonb_object_keys(d) k where k not in
    ('genre', 'key', 'capo', 'bpm', 'timeSig', 'tuning', 'instrument', 'chords', 'patterns', 'sections')) then return false; end if;
  if jsonb_typeof(d->'sections') is distinct from 'array' or jsonb_array_length(d->'sections') > 60 then return false; end if;
  for x in select * from jsonb_array_elements(d->'sections') loop
    if jsonb_typeof(x) <> 'object' then return false; end if;
    if exists (select 1 from jsonb_object_keys(x) k where k not in ('id', 'name', 'progression', 'patternId', 'repeat')) then return false; end if;
    if char_length(coalesce(x->>'progression', '')) > 3000 or char_length(coalesce(x->>'name', '')) > 60 then return false; end if;
    filled := filled or btrim(coalesce(x->>'progression', '')) <> '';
  end loop;
  return filled;
end $$;

create table public.versions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles on delete cascade,
  title text not null check (btrim(title) <> '' and char_length(title) <= 120),
  artist text not null default '' check (char_length(artist) <= 120),
  own boolean not null default false, -- the player wrote this song
  tip text not null default '' check (char_length(tip) <= 200),
  data jsonb not null check (private.is_chords(data)),
  song_key text not null generated always as (private.song_key(title, artist)) stored,
  up integer not null default 0,
  down integer not null default 0,
  rank double precision not null default 0,
  hidden boolean not null default false,   -- only its author still sees it
  reviewed boolean not null default false, -- the owner looked: reports no longer hide it
  created timestamptz not null default now(),
  updated timestamptz not null default now(),
  check (own or btrim(artist) <> ''),
  unique (user_id, song_key) -- publishing a song again replaces your version of it
);
create index versions_song on public.versions (song_key, rank desc);
create index versions_rank on public.versions (rank desc, created desc);

create function private.before_version() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if (select count(*) from public.versions where user_id = new.user_id and created > now() - interval '1 day') >= 30 then
      raise exception 'You can publish 30 songs a day.' using errcode = 'P0001';
    end if;
  elsif (new.title, new.artist, new.tip, new.data) is distinct from (old.title, old.artist, old.tip, old.data) then
    new.updated := now();
    new.reviewed := false; -- a changed version can be reported again
  end if;
  return new;
end $$;
create trigger before_version before insert or update on public.versions
  for each row execute function private.before_version();

-- ---------- votes ----------
create table public.votes (
  version_id uuid not null references public.versions on delete cascade,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  value smallint not null check (value in (-1, 1)),
  primary key (version_id, user_id)
);
create index votes_user on public.votes (user_id);

/* Best first: the lower end of the likely share of upvotes (Wilson score), so 9 of 10
   beats 1 of 1. Versions without votes sit at 0. */
create function private.count_votes() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v uuid := coalesce(new.version_id, old.version_id); u integer; d integer; n double precision; p double precision;
begin
  perform 1 from public.versions where id = v for update; -- two votes at once are both counted
  select count(*) filter (where value = 1), count(*) filter (where value = -1) into u, d from public.votes where version_id = v;
  n := u + d;
  p := case when n > 0 then u / n else 0 end;
  update public.versions set up = u, down = d,
    rank = case when n > 0 then (p + 1.9208 / n - 1.96 * sqrt(p * (1 - p) / n + 0.9604 / (n * n))) / (1 + 3.8416 / n) else 0 end
  where id = v;
  return null;
end $$;
create trigger count_votes after insert or update or delete on public.votes
  for each row execute function private.count_votes();

-- True for a version this player may vote on or report: showing, and not their own.
create function private.is_others(v uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.versions where id = v and not hidden and user_id <> auth.uid());
$$;

-- ---------- reports ----------
create table public.reports (
  id bigint generated always as identity primary key,
  version_id uuid not null references public.versions on delete cascade,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  reason text not null check (reason in ('rights', 'lyrics', 'rude', 'spam')),
  details text not null default '' check (char_length(details) <= 500),
  created timestamptz not null default now(),
  unique (version_id, user_id)
);
create index reports_user on public.reports (user_id);

create function private.before_report() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.reports where user_id = new.user_id and created > now() - interval '1 day') >= 20 then
    raise exception 'You can send 20 reports a day.' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger before_report before insert on public.reports
  for each row execute function private.before_report();

-- Three players reporting a version hides it until the owner decides.
create function private.after_report() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.versions set hidden = true
  where id = new.version_id and not reviewed
    and (select count(*) from public.reports where version_id = new.version_id) >= 3;
  return null;
end $$;
create trigger after_report after insert on public.reports
  for each row execute function private.after_report();

-- For the owner, in the Supabase dashboard: what was reported, most reports first.
create view private.report_queue as
  select v.id as version_id, v.title, v.artist, p.name as player, v.hidden, v.reviewed, count(*) as reports,
         string_agg(r.reason || coalesce(': ' || nullif(r.details, ''), ''), E'\n' order by r.created) as reasons, max(r.created) as latest
  from public.reports r join public.versions v on v.id = r.version_id join public.profiles p on p.id = v.user_id
  group by v.id, p.name order by count(*) desc, max(r.created) desc;

-- ---------- reading ----------
-- Both follow the row rules below, because they run as the caller.
create function public.song_versions(song_title text, song_artist text) returns setof public.versions
language sql stable set search_path = '' as $$
  select * from public.versions
  where song_key = private.song_key(song_title, song_artist)
  order by rank desc, created desc limit 50;
$$;

create function public.search_versions(words text default '', page integer default 0) returns setof public.versions
language sql stable set search_path = '' as $$
  select * from public.versions v
  where not exists (
    select 1 from regexp_split_to_table(btrim(left(words, 100)), '[[:space:]]+') w
    where strpos(lower(v.title || ' ' || v.artist), lower(w)) = 0)
  order by rank desc, created desc limit 20 offset greatest(0, least(page, 500)) * 20;
$$;

/** Deletes the caller's account with everything they published, voted and reported. */
create function public.delete_my_account() returns void
language sql security definer set search_path = '' as $$
  delete from auth.users where id = auth.uid();
$$;

-- ---------- who may do what ----------
alter table public.profiles enable row level security;
alter table public.versions enable row level security;
alter table public.votes enable row level security;
alter table public.reports enable row level security;

-- Start from nothing, whatever the project's defaults are, then allow single columns.
revoke all on public.profiles, public.versions, public.votes, public.reports from public, anon, authenticated;
revoke all on all functions in schema private from public, anon, authenticated;
revoke all on function public.song_versions(text, text), public.search_versions(text, integer), public.delete_my_account() from public, anon, authenticated;

grant usage on schema public, private to anon, authenticated;
grant execute on function private.song_key(text, text) to anon, authenticated;
grant execute on function private.is_blocked(), private.is_others(uuid), private.is_chords(jsonb) to authenticated;
grant execute on function public.song_versions(text, text), public.search_versions(text, integer) to anon, authenticated;
grant execute on function public.delete_my_account() to authenticated;

grant select (id, name) on public.profiles to anon, authenticated;
grant insert (name), update (name) on public.profiles to authenticated;
grant select on public.versions to anon, authenticated;
grant insert (title, artist, own, tip, data), update (title, artist, own, tip, data), delete on public.versions to authenticated;
grant select, insert (version_id, value), update (version_id, value), delete on public.votes to authenticated;
grant insert (version_id, reason, details) on public.reports to authenticated;

create policy "names are public" on public.profiles for select using (true);
create policy "make your own" on public.profiles for insert to authenticated with check (id = (select auth.uid()));
create policy "rename yourself" on public.profiles for update to authenticated
  using (id = (select auth.uid()) and not (select private.is_blocked())) with check (id = (select auth.uid()));

create policy "see showing versions and your own" on public.versions for select using (not hidden or user_id = (select auth.uid()));
create policy "publish as yourself" on public.versions for insert to authenticated
  with check (user_id = (select auth.uid()) and not (select private.is_blocked()));
create policy "change your own" on public.versions for update to authenticated
  using (user_id = (select auth.uid()) and not (select private.is_blocked())) with check (user_id = (select auth.uid()));
-- Not while hidden: removing and publishing again would undo the reports.
create policy "remove your own" on public.versions for delete to authenticated using (user_id = (select auth.uid()) and not hidden);

create policy "see your own votes" on public.votes for select to authenticated using (user_id = (select auth.uid()));
create policy "vote on others" on public.votes for insert to authenticated
  with check (user_id = (select auth.uid()) and private.is_others(version_id) and not (select private.is_blocked()));
create policy "change your vote" on public.votes for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()) and private.is_others(version_id) and not (select private.is_blocked()));
create policy "take back your vote" on public.votes for delete to authenticated using (user_id = (select auth.uid()));

create policy "report others" on public.reports for insert to authenticated
  with check (user_id = (select auth.uid()) and private.is_others(version_id) and not (select private.is_blocked()));

commit;
