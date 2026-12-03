-- Idea Board: database setup
-- Paste this into Supabase → SQL Editor → New query, then click Run.
-- It's safe to run more than once.

-- One row per person: their whole board (sheets and ideas) as JSON.
create table if not exists public.boards (
  user_id    uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  data       jsonb not null,
  version    bigint not null default 1, -- goes up by one on every save, so two devices can't overwrite each other
  updated_at timestamptz not null default now()
);

-- Only signed-in people can reach the table at all...
alter table public.boards enable row level security;
revoke all on public.boards from anon;
grant select, insert, update on public.boards to authenticated;

-- ...and each person can only see and change their own row.
drop policy if exists "Read own board" on public.boards;
create policy "Read own board" on public.boards
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Create own board" on public.boards;
create policy "Create own board" on public.boards
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Update own board" on public.boards;
create policy "Update own board" on public.boards
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- Keep updated_at current on every save.
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists boards_touch_updated_at on public.boards;
create trigger boards_touch_updated_at
  before update on public.boards
  for each row execute function public.touch_updated_at();
