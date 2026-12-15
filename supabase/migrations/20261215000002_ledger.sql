-- Nexus Finance · 0002 · ledger: transactions, splits, journal, posting engine
create sequence public.transaction_number_seq;

create table public.transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  transaction_number text not null unique,
  transaction_type text not null check (transaction_type in
    ('income','expense','transfer','refund','opening_balance','loan_repayment','investment_buy','investment_sell','adjustment')),
  transaction_date date not null,
  posting_date date not null default current_date,
  description text not null default '' check (length(description) <= 300),
  merchant_id uuid,
  category_id uuid,
  account_id uuid not null,
  counter_account_id uuid,
  payment_method text check (payment_method is null or payment_method in
    ('upi','debit_card','credit_card','net_banking','cash','cheque','auto_debit','wallet','other')),
  amount numeric(20,4) not null check (amount > 0),
  currency char(3) not null default 'INR' check (currency ~ '^[A-Z]{3}$'),
  exchange_rate numeric(20,8) not null default 1 check (exchange_rate > 0),
  base_amount numeric(20,4) not null,
  status text not null default 'posted' check (status in ('posted','cleared','reconciled','void')),
  beneficiary text,
  notes text check (notes is null or length(notes) <= 2000),
  source text not null default 'manual' check (source in ('manual','recurring','import','system','investment','loan')),
  idempotency_key text,
  reversal_of uuid references public.transactions(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id),
  unique (user_id, idempotency_key),
  foreign key (account_id, user_id) references public.accounts(id, user_id),
  foreign key (counter_account_id, user_id) references public.accounts(id, user_id),
  foreign key (category_id, user_id) references public.categories(id, user_id),
  foreign key (merchant_id, user_id) references public.merchants(id, user_id) on delete set null (merchant_id),
  check (transaction_type <> 'transfer' or (counter_account_id is not null and counter_account_id <> account_id))
);
create index idx_tx_user_date on public.transactions(user_id, transaction_date desc);
create index idx_tx_account on public.transactions(account_id, transaction_date);
create index idx_tx_counter on public.transactions(counter_account_id) where counter_account_id is not null;
create index idx_tx_category on public.transactions(category_id);
create index idx_tx_merchant on public.transactions(merchant_id);
create index idx_tx_search on public.transactions using gin (to_tsvector('simple', description || ' ' || coalesce(notes,'')));
create trigger trg_tx_updated before update on public.transactions for each row execute function public.set_updated_at();

create table public.transaction_splits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  transaction_id uuid not null,
  category_id uuid not null,
  description text,
  amount numeric(20,4) not null check (amount > 0),
  foreign key (transaction_id, user_id) references public.transactions(id, user_id) on delete cascade,
  foreign key (category_id, user_id) references public.categories(id, user_id)
);
create index idx_splits_tx on public.transaction_splits(transaction_id);

create table public.journal_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  transaction_id uuid,
  entry_date date not null,
  description text not null default '',
  status text not null default 'posted' check (status in ('posted','reversed','reversal')),
  created_at timestamptz not null default now(),
  unique (id, user_id),
  foreign key (transaction_id, user_id) references public.transactions(id, user_id)
);
create index idx_je_user_date on public.journal_entries(user_id, entry_date);
create index idx_je_tx on public.journal_entries(transaction_id);

create table public.journal_lines (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  journal_entry_id uuid not null,
  account_id uuid,
  category_id uuid,
  debit numeric(20,4) not null default 0 check (debit >= 0),
  credit numeric(20,4) not null default 0 check (credit >= 0),
  currency char(3) not null default 'INR',
  created_at timestamptz not null default now(),
  foreign key (journal_entry_id, user_id) references public.journal_entries(id, user_id) on delete cascade,
  foreign key (account_id, user_id) references public.accounts(id, user_id),
  foreign key (category_id, user_id) references public.categories(id, user_id),
  check ((account_id is null) <> (category_id is null)),
  check ((debit > 0 and credit = 0) or (credit > 0 and debit = 0))
);
create index idx_jl_entry on public.journal_lines(journal_entry_id);
create index idx_jl_account on public.journal_lines(account_id) where account_id is not null;
create index idx_jl_category on public.journal_lines(category_id) where category_id is not null;

-- Every journal entry must balance (per currency) and have >= 2 lines, checked at COMMIT.
create or replace function public.check_journal_balanced() returns trigger language plpgsql as $$
declare v_entry uuid := coalesce(new.journal_entry_id, old.journal_entry_id); v_bad int; v_cnt int;
begin
  if not exists (select 1 from journal_entries where id = v_entry) then return null; end if;
  select count(*) into v_cnt from journal_lines where journal_entry_id = v_entry;
  select count(*) into v_bad from (
    select currency from journal_lines where journal_entry_id = v_entry
    group by currency having sum(debit) <> sum(credit)) x;
  if v_cnt < 2 or v_bad > 0 then
    raise exception 'Journal entry % is not balanced (lines=%, unbalanced currencies=%)', v_entry, v_cnt, v_bad
      using errcode = '23514';
  end if;
  return null;
end $$;
create constraint trigger trg_journal_balanced after insert or update or delete on public.journal_lines
  deferrable initially deferred for each row execute function public.check_journal_balanced();

-- Posted ledger is immutable (corrections go through reversing entries).
create or replace function public.forbid_ledger_mutation() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' and current_setting('nexus.allow_ledger_delete', true) = 'on' then return old; end if;
  raise exception 'Ledger rows are immutable; post a reversal instead' using errcode = '42501';
end $$;
create trigger trg_jl_immutable before update or delete on public.journal_lines
  for each row execute function public.forbid_ledger_mutation();

-- ---------------------------------------------------------------- internal helpers
create or replace function public._jl(p_user uuid, p_entry uuid, p_account uuid, p_category uuid,
  p_debit numeric, p_credit numeric, p_currency char(3)) returns void
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(p_debit,0) = 0 and coalesce(p_credit,0) = 0 then return; end if;
  if p_debit < 0 or p_credit < 0 then raise exception 'Negative journal amount'; end if;
  insert into journal_lines(user_id, journal_entry_id, account_id, category_id, debit, credit, currency)
  values (p_user, p_entry, p_account, p_category, coalesce(p_debit,0), coalesce(p_credit,0), p_currency);
end $$;

create or replace function public._require_owned_account(p_user uuid, p_account uuid) returns accounts
language plpgsql stable security definer set search_path = public as $$
declare a accounts;
begin
  select * into a from accounts where id = p_account and user_id = p_user;
  if not found then raise exception 'Account not found' using errcode = '42501'; end if;
  return a;
end $$;

create or replace function public._require_owned_category(p_user uuid, p_category uuid, p_types text[]) returns categories
language plpgsql stable security definer set search_path = public as $$
declare c categories;
begin
  select * into c from categories where id = p_category and user_id = p_user;
  if not found then raise exception 'Category not found' using errcode = '42501'; end if;
  if not (c.category_type = any(p_types)) then
    raise exception 'Category "%" (%) is not valid here', c.name, c.category_type using errcode = '22023';
  end if;
  return c;
end $$;

create or replace function public._next_tx_number(p_date date) returns text language sql as $$
  select 'NX' || to_char(p_date, 'YYMM') || '-' || lpad(nextval('public.transaction_number_seq')::text, 6, '0') $$;

-- ---------------------------------------------------------------- post_transaction
-- p: {transaction_type, transaction_date, amount, description, account_id, counter_account_id,
--     category_id, merchant_id | merchant_name, payment_method, notes, status, beneficiary,
--     exchange_rate, splits:[{category_id, amount, description}], idempotency_key, source}
create or replace function public.post_transaction(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_type text := p->>'transaction_type';
  v_date date := coalesce((p->>'transaction_date')::date, current_date);
  v_amount numeric(20,4) := round((p->>'amount')::numeric, 4);
  v_key text := nullif(p->>'idempotency_key', '');
  v_acc accounts; v_cacc accounts; v_cat categories;
  v_tx uuid; v_je uuid; v_merchant uuid; v_split jsonb; v_split_total numeric := 0; v_has_splits boolean;
  v_rate numeric := coalesce((p->>'exchange_rate')::numeric, 1);
  v_cat_types text[];
begin
  if v_user is null then raise exception 'Not authenticated' using errcode = '42501'; end if;
  if v_type not in ('income','expense','transfer','refund') then
    raise exception 'Unsupported transaction type %', v_type using errcode = '22023'; end if;
  if v_amount is null or v_amount <= 0 then raise exception 'Amount must be greater than zero' using errcode = '22023'; end if;
  if v_date > current_date + 366 then raise exception 'Transaction date too far in the future' using errcode = '22023'; end if;

  if v_key is not null then
    select id into v_tx from transactions where user_id = v_user and idempotency_key = v_key;
    if found then return v_tx; end if;
  end if;

  v_acc := _require_owned_account(v_user, (p->>'account_id')::uuid);
  if not v_acc.is_active then raise exception 'Account is inactive' using errcode = '22023'; end if;
  if v_date < v_acc.opening_date then raise exception 'Transaction date precedes account opening date' using errcode = '22023'; end if;

  if v_type = 'transfer' then
    v_cacc := _require_owned_account(v_user, (p->>'counter_account_id')::uuid);
    if v_cacc.id = v_acc.id then raise exception 'Transfer accounts must differ' using errcode = '22023'; end if;
    if v_cacc.currency <> v_acc.currency then raise exception 'Cross-currency transfers are not supported' using errcode = '22023'; end if;
    select * into v_cat from categories where user_id = v_user and system_key = 'transfer';
  end if;

  v_cat_types := case v_type when 'income' then array['income'] else array['expense'] end;
  v_has_splits := jsonb_typeof(p->'splits') = 'array' and jsonb_array_length(p->'splits') > 0;
  if v_type <> 'transfer' then
    if v_has_splits then
      for v_split in select * from jsonb_array_elements(p->'splits') loop
        perform _require_owned_category(v_user, (v_split->>'category_id')::uuid, v_cat_types);
        if (v_split->>'amount')::numeric <= 0 then raise exception 'Split amounts must be positive' using errcode = '22023'; end if;
        v_split_total := v_split_total + round((v_split->>'amount')::numeric, 4);
      end loop;
      if v_split_total <> v_amount then
        raise exception 'Splits (%) must add up to the transaction amount (%)', v_split_total, v_amount using errcode = '22023';
      end if;
      v_cat := _require_owned_category(v_user, coalesce((p->>'category_id')::uuid, (p->'splits'->0->>'category_id')::uuid), v_cat_types);
    else
      v_cat := _require_owned_category(v_user, (p->>'category_id')::uuid, v_cat_types);
    end if;
  end if;

  if nullif(p->>'merchant_id','') is not null then
    select id into v_merchant from merchants where id = (p->>'merchant_id')::uuid and user_id = v_user;
    if not found then raise exception 'Merchant not found' using errcode = '42501'; end if;
  elsif nullif(trim(p->>'merchant_name'),'') is not null then
    insert into merchants(user_id, merchant_name, default_category_id)
    values (v_user, trim(p->>'merchant_name'), case when v_type in ('expense','income') then v_cat.id end)
    on conflict (user_id, lower(merchant_name)) do update set merchant_name = merchants.merchant_name
    returning id into v_merchant;
  end if;

  insert into transactions(user_id, transaction_number, transaction_type, transaction_date, description, merchant_id,
    category_id, account_id, counter_account_id, payment_method, amount, currency, exchange_rate, base_amount,
    status, beneficiary, notes, source, idempotency_key)
  values (v_user, _next_tx_number(v_date), v_type, v_date, coalesce(p->>'description',''), v_merchant,
    v_cat.id, v_acc.id, v_cacc.id, nullif(p->>'payment_method',''), v_amount, v_acc.currency, v_rate,
    round(v_amount * v_rate, 4), coalesce(nullif(p->>'status',''), 'posted'), nullif(p->>'beneficiary',''),
    nullif(p->>'notes',''), coalesce(nullif(p->>'source',''),'manual'), v_key)
  returning id into v_tx;

  insert into journal_entries(user_id, transaction_id, entry_date, description)
  values (v_user, v_tx, v_date, coalesce(p->>'description','')) returning id into v_je;

  if v_type = 'transfer' then
    perform _jl(v_user, v_je, v_cacc.id, null, v_amount, 0, v_acc.currency);
    perform _jl(v_user, v_je, v_acc.id, null, 0, v_amount, v_acc.currency);
  else
    -- money side
    if v_type in ('income','refund') then
      perform _jl(v_user, v_je, v_acc.id, null, v_amount, 0, v_acc.currency);
    else
      perform _jl(v_user, v_je, v_acc.id, null, 0, v_amount, v_acc.currency);
    end if;
    -- category side (one line per split)
    if v_has_splits then
      for v_split in select * from jsonb_array_elements(p->'splits') loop
        insert into transaction_splits(user_id, transaction_id, category_id, description, amount)
        values (v_user, v_tx, (v_split->>'category_id')::uuid, nullif(v_split->>'description',''), round((v_split->>'amount')::numeric,4));
        if v_type = 'expense' then
          perform _jl(v_user, v_je, null, (v_split->>'category_id')::uuid, round((v_split->>'amount')::numeric,4), 0, v_acc.currency);
        else
          perform _jl(v_user, v_je, null, (v_split->>'category_id')::uuid, 0, round((v_split->>'amount')::numeric,4), v_acc.currency);
        end if;
      end loop;
    elsif v_type = 'expense' then
      perform _jl(v_user, v_je, null, v_cat.id, v_amount, 0, v_acc.currency);
    else
      perform _jl(v_user, v_je, null, v_cat.id, 0, v_amount, v_acc.currency);
    end if;
  end if;
  return v_tx;
end $$;

-- ---------------------------------------------------------------- void_transaction (reversal)
create or replace function public.void_transaction(p_tx uuid, p_reason text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_user uuid := auth.uid(); t transactions; v_je uuid; l record;
begin
  select * into t from transactions where id = p_tx and user_id = v_user for update;
  if not found then raise exception 'Transaction not found' using errcode = '42501'; end if;
  if t.status = 'void' then return t.id; end if;
  insert into journal_entries(user_id, transaction_id, entry_date, description, status)
  values (v_user, t.id, t.transaction_date, 'Reversal: ' || t.description || coalesce(' — ' || p_reason, ''), 'reversal')
  returning id into v_je;
  for l in select jl.* from journal_lines jl join journal_entries je on je.id = jl.journal_entry_id
           where je.transaction_id = t.id and je.status = 'posted' loop
    perform _jl(v_user, v_je, l.account_id, l.category_id, l.credit, l.debit, l.currency);
  end loop;
  update journal_entries set status = 'reversed' where transaction_id = t.id and status = 'posted';
  update transactions set status = 'void', notes = concat_ws(E'\n', notes, 'Voided: ' || coalesce(p_reason, 'by user')) where id = t.id;
  return t.id;
end $$;

-- update non-financial fields only
create or replace function public.update_transaction_details(p_tx uuid, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare v_user uuid := auth.uid();
begin
  update transactions set
    description = coalesce(p->>'description', description),
    notes = case when p ? 'notes' then nullif(p->>'notes','') else notes end,
    beneficiary = case when p ? 'beneficiary' then nullif(p->>'beneficiary','') else beneficiary end,
    status = case when p->>'status' in ('posted','cleared','reconciled') and status <> 'void' then p->>'status' else status end
  where id = p_tx and user_id = v_user;
  if not found then raise exception 'Transaction not found' using errcode = '42501'; end if;
end $$;

-- ---------------------------------------------------------------- opening balances (ledger-posted)
create or replace function public.post_opening_balance() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_delta numeric(20,4); v_tx uuid; v_je uuid; v_eq uuid; v_liab boolean;
begin
  v_delta := case when tg_op = 'INSERT' then new.opening_balance else new.opening_balance - old.opening_balance end;
  if v_delta = 0 then return new; end if;
  v_eq := system_category(new.user_id, 'opening_balance');
  v_liab := account_is_liability(new.account_type);
  insert into transactions(user_id, transaction_number, transaction_type, transaction_date, description, account_id,
    category_id, amount, currency, base_amount, source, idempotency_key)
  values (new.user_id, _next_tx_number(new.opening_date), 'opening_balance', new.opening_date,
    case when tg_op = 'INSERT' then 'Opening balance' else 'Opening balance adjustment' end,
    new.id, v_eq, abs(v_delta), new.currency, abs(v_delta), 'system',
    'ob:' || new.id || ':' || extract(epoch from clock_timestamp())::text)
  returning id into v_tx;
  insert into journal_entries(user_id, transaction_id, entry_date, description)
  values (new.user_id, v_tx, new.opening_date, 'Opening balance — ' || new.account_name) returning id into v_je;
  -- asset: Dr account / Cr equity ; liability: Cr account / Dr equity (signs flip for negative deltas)
  if (v_delta > 0) <> v_liab then
    perform _jl(new.user_id, v_je, new.id, null, abs(v_delta), 0, new.currency);
    perform _jl(new.user_id, v_je, null, v_eq, 0, abs(v_delta), new.currency);
  else
    perform _jl(new.user_id, v_je, new.id, null, 0, abs(v_delta), new.currency);
    perform _jl(new.user_id, v_je, null, v_eq, abs(v_delta), 0, new.currency);
  end if;
  return new;
end $$;
create trigger trg_accounts_opening after insert or update of opening_balance on public.accounts
  for each row execute function public.post_opening_balance();

create or replace function public.forbid_account_type_change() returns trigger language plpgsql as $$
begin
  if new.account_type <> old.account_type and exists (select 1 from journal_lines where account_id = old.id)
     and account_is_liability(new.account_type) <> account_is_liability(old.account_type) then
    raise exception 'Cannot switch an account between asset and liability once it has ledger entries' using errcode = '22023';
  end if;
  if new.currency <> old.currency and exists (select 1 from journal_lines where account_id = old.id) then
    raise exception 'Cannot change currency of an account with ledger entries' using errcode = '22023';
  end if;
  return new;
end $$;
create trigger trg_accounts_type_guard before update on public.accounts for each row execute function public.forbid_account_type_change();

-- ---------------------------------------------------------------- ledger views (security invoker → RLS applies)
create view public.v_account_balances with (security_invoker = true) as
select a.id as account_id, a.user_id, a.account_name, a.account_type, a.institution_name, a.currency, a.is_active,
  account_is_liability(a.account_type) as is_liability,
  coalesce(sum(case when account_is_liability(a.account_type) then jl.credit - jl.debit else jl.debit - jl.credit end), 0)::numeric(20,4) as balance
from public.accounts a left join public.journal_lines jl on jl.account_id = a.id
group by a.id;

create view public.v_ledger_lines with (security_invoker = true) as
select jl.id, jl.user_id, jl.journal_entry_id, je.transaction_id, je.entry_date, jl.account_id, jl.category_id,
  jl.debit, jl.credit, jl.currency, c.category_type, c.parent_id as category_parent_id,
  coalesce(c.parent_id, c.id) as root_category_id, a.account_type
from public.journal_lines jl
join public.journal_entries je on je.id = jl.journal_entry_id
left join public.categories c on c.id = jl.category_id
left join public.accounts a on a.id = jl.account_id;
