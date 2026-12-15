-- Nexus Finance · 0001 · core: helpers, profiles, preferences, accounts, categories, merchants
create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- helpers
create or replace function public.set_updated_at() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;

-- ---------------------------------------------------------------- profiles
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  email text,
  phone text,
  base_currency char(3) not null default 'INR' check (base_currency ~ '^[A-Z]{3}$'),
  locale text not null default 'en-IN',
  timezone text not null default 'Asia/Kolkata',
  financial_year_start_month integer not null default 4 check (financial_year_start_month between 1 and 12),
  date_format text not null default 'dd MMM yyyy',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger trg_profiles_updated before update on public.profiles for each row execute function public.set_updated_at();

create table public.user_preferences (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references public.profiles(id) on delete cascade default auth.uid(),
  theme text not null default 'light' check (theme in ('light','dark','system')),
  dashboard_layout jsonb not null default '{}'::jsonb,
  notification_preferences jsonb not null default '{"in_app":true,"email":false,"push":false,"reminder_days":3}'::jsonb,
  default_account_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger trg_prefs_updated before update on public.user_preferences for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------- accounts
create table public.accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  account_name text not null check (length(trim(account_name)) between 1 and 120),
  institution_name text,
  account_type text not null check (account_type in
    ('savings','current','cash','wallet','fixed_deposit','investment','credit_card','loan')),
  currency char(3) not null default 'INR' check (currency ~ '^[A-Z]{3}$'),
  opening_balance numeric(20,4) not null default 0,
  opening_date date not null default current_date,
  account_number_masked text check (account_number_masked is null or account_number_masked ~ '^[X*•x0-9 -]{0,24}$'),
  is_active boolean not null default true,
  last_reconciled_at date,
  reconciled_balance numeric(20,4),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id),
  unique (user_id, account_name)
);
create index idx_accounts_user on public.accounts(user_id) where is_active;
create trigger trg_accounts_updated before update on public.accounts for each row execute function public.set_updated_at();

create or replace function public.account_is_liability(t text) returns boolean language sql immutable as $$
  select t in ('credit_card','loan') $$;

alter table public.user_preferences
  add constraint fk_prefs_default_account foreign key (default_account_id, user_id)
  references public.accounts(id, user_id) on delete set null (default_account_id);

-- snapshot cache only — the ledger is authoritative
create table public.account_balances (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  account_id uuid not null,
  balance_date date not null,
  calculated_balance numeric(20,4) not null,
  source text not null default 'ledger_snapshot',
  created_at timestamptz not null default now(),
  unique (account_id, balance_date),
  foreign key (account_id, user_id) references public.accounts(id, user_id) on delete cascade
);

-- ---------------------------------------------------------------- categories
create table public.categories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  parent_id uuid,
  name text not null check (length(trim(name)) between 1 and 80),
  category_type text not null check (category_type in ('income','expense','transfer','asset','liability','equity')),
  system_key text,
  icon text,
  colour text check (colour is null or colour ~ '^#[0-9A-Fa-f]{6}$'),
  is_system boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (id, user_id),
  unique (user_id, system_key),
  foreign key (parent_id, user_id) references public.categories(id, user_id) on delete restrict,
  check (parent_id is null or parent_id <> id)
);
create unique index uq_categories_name on public.categories(user_id, coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));
create index idx_categories_parent on public.categories(parent_id);

-- ---------------------------------------------------------------- merchants
create table public.merchants (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  merchant_name text not null check (length(trim(merchant_name)) between 1 and 120),
  merchant_category text,
  default_category_id uuid,
  notes text,
  created_at timestamptz not null default now(),
  unique (id, user_id),
  foreign key (default_category_id, user_id) references public.categories(id, user_id) on delete set null (default_category_id)
);
create unique index uq_merchants_name on public.merchants(user_id, lower(merchant_name));

-- ---------------------------------------------------------------- default category seed
create or replace function public.seed_default_categories(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_parent uuid;
begin
  insert into categories(user_id, name, category_type, system_key, icon, colour, is_system) values
    (p_user,'Salary','income','salary','briefcase','#159B73',true),
    (p_user,'Business income','income','business','store','#1FA383',true),
    (p_user,'Interest','income','interest','percent','#2BB38F',true),
    (p_user,'Dividends','income','dividends','trending-up','#37C29B',true),
    (p_user,'Investment gains','income','investment_gains','line-chart','#45CFA7',true),
    (p_user,'Other income','income','other_income','plus-circle','#6BD9B9',true),
    (p_user,'Opening balance equity','equity','opening_balance','scale',null,true),
    (p_user,'Transfers','transfer','transfer','arrow-left-right',null,true),
    (p_user,'Housing','expense','housing','home','#5267E8',true),
    (p_user,'Groceries','expense','groceries','shopping-basket','#7C5CE0',true),
    (p_user,'Utilities','expense','utilities','zap','#3FA7D6',true),
    (p_user,'Transportation','expense','transportation','car','#F2A541',true),
    (p_user,'Healthcare','expense','healthcare','heart-pulse','#E0607E',true),
    (p_user,'Lifestyle','expense','lifestyle','sparkles','#9B6BDF',true),
    (p_user,'Shopping','expense','shopping','shopping-bag','#D9825B',true),
    (p_user,'Financial expenses','expense','financial','landmark','#6B7A99',true),
    (p_user,'Other','expense','other','circle','#A3ACBD',true)
  on conflict do nothing;

  select id into v_parent from categories where user_id = p_user and system_key = 'financial';
  insert into categories(user_id, parent_id, name, category_type, system_key, is_system) values
    (p_user, v_parent, 'Loan interest', 'expense', 'loan_interest', true),
    (p_user, v_parent, 'Bank & loan charges', 'expense', 'bank_charges', true),
    (p_user, v_parent, 'Insurance premiums', 'expense', 'insurance', true)
  on conflict do nothing;
  select id into v_parent from categories where user_id = p_user and system_key = 'groceries';
  insert into categories(user_id, parent_id, name, category_type, system_key, is_system) values
    (p_user, v_parent, 'Household supplies', 'expense', 'household_supplies', true) on conflict do nothing;
  select id into v_parent from categories where user_id = p_user and system_key = 'lifestyle';
  insert into categories(user_id, parent_id, name, category_type, system_key, is_system) values
    (p_user, v_parent, 'Personal care', 'expense', 'personal_care', true),
    (p_user, v_parent, 'Dining out', 'expense', 'dining', true),
    (p_user, v_parent, 'Subscriptions', 'expense', 'subscriptions', true) on conflict do nothing;
end $$;

create or replace function public.on_profile_created() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform seed_default_categories(new.id);
  insert into user_preferences(user_id) values (new.id) on conflict do nothing;
  return new;
end $$;
create trigger trg_profile_created after insert on public.profiles for each row execute function public.on_profile_created();

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles(id, email, full_name)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'full_name', split_part(coalesce(new.email,''),'@',1)))
  on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created_nexus on auth.users;
create trigger on_auth_user_created_nexus after insert on auth.users for each row execute function public.handle_new_user();

-- resolve a user's system category id
create or replace function public.system_category(p_user uuid, p_key text) returns uuid
language sql stable security definer set search_path = public as $$
  select id from categories where user_id = p_user and system_key = p_key
    and (auth.uid() is null or p_user = auth.uid()) $$;
