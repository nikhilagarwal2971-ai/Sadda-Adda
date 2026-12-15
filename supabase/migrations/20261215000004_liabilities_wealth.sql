-- Nexus Finance · 0004 · credit cards, loans, investments, assets, liabilities, net-worth snapshots
create table public.credit_cards (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  account_id uuid not null unique,
  card_name text not null,
  issuer text not null,
  network text check (network is null or network in ('visa','mastercard','rupay','amex','diners','other')),
  last_four char(4) check (last_four is null or last_four ~ '^[0-9]{4}$'),
  credit_limit numeric(20,4) not null check (credit_limit > 0),
  statement_day integer not null check (statement_day between 1 and 28),
  due_day integer not null check (due_day between 1 and 28),
  annual_fee numeric(20,4) not null default 0 check (annual_fee >= 0),
  rewards_program text,
  created_at timestamptz not null default now(),
  unique (id, user_id),
  foreign key (account_id, user_id) references public.accounts(id, user_id) on delete cascade
);
create or replace function public.ensure_credit_card_account() returns trigger language plpgsql as $$
begin
  if not exists (select 1 from accounts where id = new.account_id and account_type = 'credit_card') then
    raise exception 'Credit card must link to an account of type credit_card' using errcode = '22023';
  end if;
  return new;
end $$;
create trigger trg_cc_account before insert or update of account_id on public.credit_cards
  for each row execute function public.ensure_credit_card_account();

create table public.credit_card_statements (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  credit_card_id uuid not null,
  statement_start date not null,
  statement_end date not null,
  statement_date date not null,
  due_date date not null,
  statement_amount numeric(20,4) not null default 0,
  issuer_statement_amount numeric(20,4),
  minimum_due numeric(20,4),
  payment_amount numeric(20,4) not null default 0,
  outstanding_amount numeric(20,4) not null default 0,
  status text not null default 'open' check (status in ('open','paid','partially_paid','overdue','reconciled','mismatch')),
  created_at timestamptz not null default now(),
  unique (credit_card_id, statement_end),
  check (statement_end >= statement_start and due_date >= statement_date),
  foreign key (credit_card_id, user_id) references public.credit_cards(id, user_id) on delete cascade
);

create table public.loans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  account_id uuid not null unique,
  lender text not null,
  loan_name text not null,
  loan_type text not null check (loan_type in ('home','vehicle','personal','education','gold','credit_line','other')),
  principal_amount numeric(20,4) not null check (principal_amount > 0),
  outstanding_principal numeric(20,4) not null check (outstanding_principal >= 0),
  interest_rate numeric(8,4) not null check (interest_rate >= 0 and interest_rate < 100),
  tenure_months integer not null check (tenure_months between 1 and 600),
  emi_amount numeric(20,4) not null check (emi_amount > 0),
  emi_day integer not null default 5 check (emi_day between 1 and 28),
  start_date date not null,
  maturity_date date not null,
  status text not null default 'active' check (status in ('active','closed','foreclosed')),
  created_at timestamptz not null default now(),
  unique (id, user_id),
  check (maturity_date > start_date),
  foreign key (account_id, user_id) references public.accounts(id, user_id) on delete cascade
);
create or replace function public.ensure_loan_account() returns trigger language plpgsql as $$
begin
  if not exists (select 1 from accounts where id = new.account_id and account_type = 'loan') then
    raise exception 'Loan must link to an account of type loan' using errcode = '22023';
  end if;
  return new;
end $$;
create trigger trg_loan_account before insert or update of account_id on public.loans
  for each row execute function public.ensure_loan_account();

create table public.loan_repayments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  loan_id uuid not null,
  payment_date date not null,
  principal_component numeric(20,4) not null check (principal_component >= 0),
  interest_component numeric(20,4) not null check (interest_component >= 0),
  other_charges numeric(20,4) not null default 0 check (other_charges >= 0),
  total_payment numeric(20,4) not null check (total_payment > 0),
  transaction_id uuid not null unique,
  created_at timestamptz not null default now(),
  check (total_payment = principal_component + interest_component + other_charges),
  foreign key (loan_id, user_id) references public.loans(id, user_id) on delete cascade,
  foreign key (transaction_id, user_id) references public.transactions(id, user_id)
);
create index idx_loan_repay on public.loan_repayments(loan_id, payment_date);

-- Loan repayment: Dr loan (principal) + Dr interest + Dr charges / Cr paying account
create or replace function public.post_loan_repayment(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_user uuid := auth.uid(); l loans; v_from accounts; v_tx uuid; v_je uuid; v_key text := nullif(p->>'idempotency_key','');
  v_date date := coalesce((p->>'payment_date')::date, current_date);
  v_principal numeric(20,4) := round(coalesce((p->>'principal')::numeric,0),4);
  v_interest numeric(20,4) := round(coalesce((p->>'interest')::numeric,0),4);
  v_charges numeric(20,4) := round(coalesce((p->>'charges')::numeric,0),4);
  v_total numeric(20,4); v_outstanding numeric(20,4);
begin
  if v_user is null then raise exception 'Not authenticated' using errcode = '42501'; end if;
  if v_key is not null then
    select id into v_tx from transactions where user_id = v_user and idempotency_key = v_key;
    if found then return v_tx; end if;
  end if;
  select * into l from loans where id = (p->>'loan_id')::uuid and user_id = v_user for update;
  if not found then raise exception 'Loan not found' using errcode = '42501'; end if;
  v_from := _require_owned_account(v_user, (p->>'from_account_id')::uuid);
  if account_is_liability(v_from.account_type) and v_from.account_type <> 'credit_card' then
    raise exception 'Cannot repay a loan from another loan account' using errcode = '22023'; end if;
  if v_principal < 0 or v_interest < 0 or v_charges < 0 then raise exception 'Components cannot be negative' using errcode = '22023'; end if;
  v_total := v_principal + v_interest + v_charges;
  if v_total <= 0 then raise exception 'Repayment must be greater than zero' using errcode = '22023'; end if;
  select balance into v_outstanding from v_account_balances where account_id = l.account_id;
  if v_principal > v_outstanding then
    raise exception 'Principal component (%) exceeds outstanding principal (%)', v_principal, v_outstanding using errcode = '22023'; end if;

  insert into transactions(user_id, transaction_number, transaction_type, transaction_date, description, account_id,
    counter_account_id, category_id, payment_method, amount, currency, base_amount, source, idempotency_key)
  values (v_user, _next_tx_number(v_date), 'loan_repayment', v_date, coalesce(nullif(p->>'description',''), 'EMI — ' || l.loan_name),
    v_from.id, l.account_id, system_category(v_user,'loan_interest'), coalesce(nullif(p->>'payment_method',''),'auto_debit'),
    v_total, v_from.currency, v_total, 'loan', v_key)
  returning id into v_tx;
  insert into journal_entries(user_id, transaction_id, entry_date, description)
  values (v_user, v_tx, v_date, 'Loan repayment — ' || l.loan_name) returning id into v_je;
  perform _jl(v_user, v_je, l.account_id, null, v_principal, 0, v_from.currency);
  perform _jl(v_user, v_je, null, system_category(v_user,'loan_interest'), v_interest, 0, v_from.currency);
  perform _jl(v_user, v_je, null, system_category(v_user,'bank_charges'), v_charges, 0, v_from.currency);
  perform _jl(v_user, v_je, v_from.id, null, 0, v_total, v_from.currency);

  insert into loan_repayments(user_id, loan_id, payment_date, principal_component, interest_component, other_charges, total_payment, transaction_id)
  values (v_user, l.id, v_date, v_principal, v_interest, v_charges, v_total, v_tx);
  update loans set outstanding_principal = v_outstanding - v_principal,
    status = case when v_outstanding - v_principal = 0 then 'closed' else status end
  where id = l.id;
  return v_tx;
end $$;

-- ---------------------------------------------------------------- investments
create table public.investment_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  account_id uuid not null unique,
  account_name text not null,
  institution text,
  account_type text not null check (account_type in ('demat','mutual_fund','ppf','epf','nps','fixed_income','gold','real_estate','other')),
  created_at timestamptz not null default now(),
  unique (id, user_id),
  foreign key (account_id, user_id) references public.accounts(id, user_id) on delete cascade
);
create or replace function public.ensure_investment_account() returns trigger language plpgsql as $$
begin
  if not exists (select 1 from accounts where id = new.account_id and account_type in ('investment','fixed_deposit')) then
    raise exception 'Investment account must link to an account of type investment or fixed_deposit' using errcode = '22023';
  end if;
  return new;
end $$;
create trigger trg_inv_account before insert or update of account_id on public.investment_accounts
  for each row execute function public.ensure_investment_account();

create table public.investment_holdings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  investment_account_id uuid not null,
  asset_name text not null,
  asset_class text not null check (asset_class in
    ('mutual_fund','equity','etf','fixed_deposit','bond','ppf','epf','nps','gold','real_estate','other')),
  isin_or_symbol text,
  quantity numeric(24,8) not null default 0 check (quantity >= 0),
  average_cost numeric(20,8) not null default 0 check (average_cost >= 0),
  valuation_price numeric(20,8),
  valuation_date date,
  currency char(3) not null default 'INR',
  created_at timestamptz not null default now(),
  unique (id, user_id),
  unique (investment_account_id, asset_name),
  foreign key (investment_account_id, user_id) references public.investment_accounts(id, user_id) on delete cascade
);

create table public.investment_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  investment_account_id uuid not null,
  holding_id uuid not null,
  transaction_type text not null check (transaction_type in ('buy','sell')),
  transaction_date date not null,
  quantity numeric(24,8) not null check (quantity > 0),
  price numeric(20,8) not null check (price >= 0),
  fees numeric(20,4) not null default 0 check (fees >= 0),
  amount numeric(20,4) not null,
  cost_basis numeric(20,4),
  realised_gain numeric(20,4),
  ledger_transaction_id uuid,
  idempotency_key text,
  created_at timestamptz not null default now(),
  unique (user_id, idempotency_key),
  foreign key (investment_account_id, user_id) references public.investment_accounts(id, user_id) on delete cascade,
  foreign key (holding_id, user_id) references public.investment_holdings(id, user_id) on delete cascade,
  foreign key (ledger_transaction_id, user_id) references public.transactions(id, user_id)
);
create index idx_inv_tx_holding on public.investment_transactions(holding_id, transaction_date);

create table public.investment_valuations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  holding_id uuid not null,
  valuation_date date not null,
  price numeric(20,8) not null check (price >= 0),
  market_value numeric(20,4) not null check (market_value >= 0),
  source text not null default 'manual' check (source in ('manual','market_data','import')),
  unique (holding_id, valuation_date),
  foreign key (holding_id, user_id) references public.investment_holdings(id, user_id) on delete cascade
);

-- record a trade: updates the holding sub-ledger and posts the cash leg to the general ledger.
-- buy : Dr investment account / Cr funding account (transfer — not consumption)
-- sell: Dr proceeds account (net) / Cr investment account (cost basis) / Cr|Dr investment gains
create or replace function public.record_investment_trade(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_user uuid := auth.uid(); h investment_holdings; ia investment_accounts; inv_acc accounts; cash_acc accounts;
  v_type text := p->>'transaction_type'; v_date date := coalesce((p->>'transaction_date')::date, current_date);
  v_qty numeric(24,8) := (p->>'quantity')::numeric; v_price numeric(20,8) := (p->>'price')::numeric;
  v_fees numeric(20,4) := round(coalesce((p->>'fees')::numeric,0),4); v_key text := nullif(p->>'idempotency_key','');
  v_gross numeric(20,4); v_amount numeric(20,4); v_cost numeric(20,4); v_gain numeric(20,4);
  v_tx uuid; v_je uuid; v_inv_tx uuid; v_gain_cat uuid;
begin
  if v_user is null then raise exception 'Not authenticated' using errcode = '42501'; end if;
  if v_key is not null then
    select id into v_inv_tx from investment_transactions where user_id = v_user and idempotency_key = v_key;
    if found then return v_inv_tx; end if;
  end if;
  if v_type not in ('buy','sell') then raise exception 'Trade type must be buy or sell' using errcode = '22023'; end if;
  if v_qty is null or v_qty <= 0 or v_price is null or v_price < 0 then raise exception 'Quantity and price are required' using errcode = '22023'; end if;
  select * into h from investment_holdings where id = (p->>'holding_id')::uuid and user_id = v_user for update;
  if not found then raise exception 'Holding not found' using errcode = '42501'; end if;
  select * into ia from investment_accounts where id = h.investment_account_id;
  select * into inv_acc from accounts where id = ia.account_id;
  if nullif(p->>'cash_account_id','') is not null then
    cash_acc := _require_owned_account(v_user, (p->>'cash_account_id')::uuid);
    if cash_acc.id = inv_acc.id then cash_acc := null; end if;
  end if;
  v_gross := round(v_qty * v_price, 4);

  if v_type = 'buy' then
    v_amount := v_gross + v_fees;
    update investment_holdings set
      average_cost = case when quantity + v_qty = 0 then 0 else ((quantity * average_cost) + v_amount) / (quantity + v_qty) end,
      quantity = quantity + v_qty,
      valuation_price = coalesce(valuation_price, v_price), valuation_date = coalesce(valuation_date, v_date)
    where id = h.id;
    v_cost := v_amount; v_gain := null;
    if cash_acc.id is not null then
      v_tx := post_transaction(jsonb_build_object('transaction_type','transfer','transaction_date',v_date,'amount',v_amount,
        'account_id',cash_acc.id,'counter_account_id',inv_acc.id,'description','Buy ' || h.asset_name,
        'idempotency_key', case when v_key is null then null else v_key || ':cash' end));
      update transactions set transaction_type = 'investment_buy', source = 'investment' where id = v_tx;
    end if;
  else
    if v_qty > h.quantity then raise exception 'Cannot sell % units; only % held', v_qty, h.quantity using errcode = '22023'; end if;
    v_amount := v_gross - v_fees;
    v_cost := round(v_qty * h.average_cost, 4);
    v_gain := v_amount - v_cost;
    update investment_holdings set quantity = quantity - v_qty,
      average_cost = case when quantity - v_qty = 0 then 0 else average_cost end where id = h.id;
    v_gain_cat := system_category(v_user, 'investment_gains');
    insert into transactions(user_id, transaction_number, transaction_type, transaction_date, description, account_id,
      counter_account_id, category_id, amount, currency, base_amount, source, idempotency_key)
    values (v_user, _next_tx_number(v_date), 'investment_sell', v_date, 'Sell ' || h.asset_name, coalesce(cash_acc.id, inv_acc.id),
      case when cash_acc.id is not null then inv_acc.id end, v_gain_cat, greatest(v_amount, 0.0001), inv_acc.currency, greatest(v_amount,0.0001),
      'investment', case when v_key is null then null else v_key || ':cash' end)
    returning id into v_tx;
    insert into journal_entries(user_id, transaction_id, entry_date, description)
    values (v_user, v_tx, v_date, 'Sell ' || h.asset_name) returning id into v_je;
    perform _jl(v_user, v_je, coalesce(cash_acc.id, inv_acc.id), null, v_amount, 0, inv_acc.currency);
    perform _jl(v_user, v_je, inv_acc.id, null, 0, v_cost, inv_acc.currency);
    if v_gain > 0 then perform _jl(v_user, v_je, null, v_gain_cat, 0, v_gain, inv_acc.currency);
    elsif v_gain < 0 then perform _jl(v_user, v_je, null, v_gain_cat, -v_gain, 0, inv_acc.currency); end if;
  end if;

  insert into investment_transactions(user_id, investment_account_id, holding_id, transaction_type, transaction_date,
    quantity, price, fees, amount, cost_basis, realised_gain, ledger_transaction_id, idempotency_key)
  values (v_user, ia.id, h.id, v_type, v_date, v_qty, v_price, v_fees, v_amount, v_cost, v_gain, v_tx, v_key)
  returning id into v_inv_tx;
  return v_inv_tx;
end $$;

create or replace function public.record_holding_valuation(p_holding uuid, p_date date, p_price numeric, p_source text default 'manual')
returns void language plpgsql security definer set search_path = public as $$
declare v_user uuid := auth.uid(); h investment_holdings;
begin
  select * into h from investment_holdings where id = p_holding and user_id = v_user for update;
  if not found then raise exception 'Holding not found' using errcode = '42501'; end if;
  if p_price < 0 then raise exception 'Price cannot be negative' using errcode = '22023'; end if;
  insert into investment_valuations(user_id, holding_id, valuation_date, price, market_value, source)
  values (v_user, h.id, p_date, p_price, round(h.quantity * p_price, 4), p_source)
  on conflict (holding_id, valuation_date) do update set price = excluded.price, market_value = excluded.market_value, source = excluded.source;
  if h.valuation_date is null or p_date >= h.valuation_date then
    update investment_holdings set valuation_price = p_price, valuation_date = p_date where id = h.id;
  end if;
end $$;

-- ---------------------------------------------------------------- manual assets & liabilities
create table public.assets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  asset_name text not null,
  asset_type text not null check (asset_type in ('real_estate','vehicle','gold','jewellery','collectible','business','receivable','other')),
  purchase_date date,
  purchase_cost numeric(20,4) check (purchase_cost is null or purchase_cost >= 0),
  current_value numeric(20,4) not null check (current_value >= 0),
  valuation_date date not null default current_date,
  linked_account_id uuid,
  notes text,
  created_at timestamptz not null default now(),
  unique (id, user_id),
  foreign key (linked_account_id, user_id) references public.accounts(id, user_id) on delete set null (linked_account_id)
);
create table public.asset_valuations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  asset_id uuid not null,
  valuation_date date not null,
  value numeric(20,4) not null check (value >= 0),
  unique (asset_id, valuation_date),
  foreign key (asset_id, user_id) references public.assets(id, user_id) on delete cascade
);
create or replace function public.track_asset_valuation() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into asset_valuations(user_id, asset_id, valuation_date, value)
  values (new.user_id, new.id, new.valuation_date, new.current_value)
  on conflict (asset_id, valuation_date) do update set value = excluded.value;
  return new;
end $$;
create trigger trg_asset_valuation after insert or update of current_value, valuation_date on public.assets
  for each row execute function public.track_asset_valuation();

create table public.liabilities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  liability_name text not null,
  liability_type text not null check (liability_type in ('informal_loan','tax_payable','payable','other')),
  outstanding_amount numeric(20,4) not null check (outstanding_amount >= 0),
  valuation_date date not null default current_date,
  linked_loan_id uuid,
  notes text,
  created_at timestamptz not null default now(),
  unique (id, user_id),
  foreign key (linked_loan_id, user_id) references public.loans(id, user_id) on delete set null (linked_loan_id)
);

create table public.net_worth_snapshots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  snapshot_date date not null,
  total_assets numeric(20,4) not null,
  total_liabilities numeric(20,4) not null,
  net_worth numeric(20,4) not null,
  breakdown jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (user_id, snapshot_date),
  check (net_worth = total_assets - total_liabilities)
);
