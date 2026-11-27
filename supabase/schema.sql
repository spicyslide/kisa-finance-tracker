-- Finance Tracker: database schema
-- Run once in Supabase → SQL Editor → New query → Run.
-- Every table is private: each row belongs to one user and only that user can see or change it.

-- ---------- Accounts ----------
create table if not exists public.accounts (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name          text not null,
  currency      text not null default 'GEL',            -- currency of the account itself
  kind          text not null default 'free' check (kind in ('free', 'reserve')),
  balance_base  numeric(14,2) not null default 0,       -- balance = base − sum of its app expenses
  icon          text,
  sort_order    int  not null default 0,
  archived      boolean not null default false,
  created_at    timestamptz not null default now(),
  unique (user_id, name)
);

-- ---------- Categories ----------
create table if not exists public.categories (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name        text not null,
  icon        text,
  tile_bg     text,
  tile_fg     text,
  sort_order  int  not null default 0,
  archived    boolean not null default false,
  created_at  timestamptz not null default now(),
  unique (user_id, name)
);

-- ---------- Operations (expenses only) ----------
create table if not exists public.operations (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null default auth.uid() references auth.users(id) on delete cascade,
  date            date not null,
  category_id     uuid not null references public.categories(id),
  account_id      uuid not null references public.accounts(id),
  amount          numeric(14,2) not null check (amount > 0),   -- in the operation's currency
  currency        text not null default 'GEL',
  amount_account  numeric(14,2) not null check (amount_account > 0), -- in the account's currency
  amount_gel      numeric(14,2) not null check (amount_gel > 0),     -- for limit and statistics
  note            text not null default '',
  is_imported     boolean not null default false,  -- history: statistics only, never touches balances
  source          text not null default 'app',
  seq             int,                              -- original entry order for imported rows
  created_at      timestamptz not null default now()
);
create index if not exists operations_user_date on public.operations (user_id, date desc, created_at desc);

-- ---------- Savings goals ----------
create table if not exists public.goals (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name        text not null,
  currency    text not null default 'GEL',
  saved       numeric(14,2) not null default 0,
  target      numeric(14,2) not null default 0,
  sort_order  int  not null default 0,
  created_at  timestamptz not null default now()
);

-- ---------- Exchange rates (National Bank of Georgia, GEL per 1 unit) ----------
create table if not exists public.fx_rates (
  date      date not null,
  currency  text not null,
  rate      numeric(18,8) not null check (rate > 0),
  primary key (date, currency)
);

-- ---------- Row Level Security ----------
alter table public.accounts   enable row level security;
alter table public.categories enable row level security;
alter table public.operations enable row level security;
alter table public.goals      enable row level security;
alter table public.fx_rates   enable row level security;

do $$
declare t text;
begin
  foreach t in array array['accounts', 'categories', 'operations', 'goals'] loop
    execute format('drop policy if exists own_rows on public.%I', t);
    execute format(
      'create policy own_rows on public.%I for all to authenticated
         using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
  end loop;
end $$;

-- Operations may only point at the user's own account and category.
create or replace function public.check_operation_owner() returns trigger
language plpgsql security invoker as $$
begin
  if not exists (select 1 from public.accounts where id = new.account_id and user_id = new.user_id)
     or not exists (select 1 from public.categories where id = new.category_id and user_id = new.user_id) then
    raise exception 'account or category does not belong to this user';
  end if;
  return new;
end $$;
drop trigger if exists operations_owner on public.operations;
create trigger operations_owner before insert or update on public.operations
  for each row execute function public.check_operation_owner();

-- Rates are shared reference data: signed-in users can read and add them, not change or delete.
drop policy if exists rates_read on public.fx_rates;
create policy rates_read on public.fx_rates for select to authenticated using (true);
drop policy if exists rates_add on public.fx_rates;
create policy rates_add on public.fx_rates for insert to authenticated with check (true);

-- ---------- API access (only for signed-in users; nothing for anonymous visitors) ----------
revoke all on public.accounts, public.categories, public.operations, public.goals, public.fx_rates from anon;
grant select, insert, update, delete on public.accounts, public.categories, public.operations, public.goals to authenticated;
grant select, insert on public.fx_rates to authenticated;
