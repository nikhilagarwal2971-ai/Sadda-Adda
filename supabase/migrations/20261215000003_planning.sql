-- Nexus Finance · 0003 · planning: budgets, recurring rules, goals
create table public.budgets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  budget_name text not null check (length(trim(budget_name)) between 1 and 100),
  period_type text not null check (period_type in ('monthly','annual','custom')),
  start_date date not null,
  end_date date not null,
  total_budget numeric(20,4) not null check (total_budget >= 0),
  rollover_enabled boolean not null default false,
  status text not null default 'active' check (status in ('active','closed','archived')),
  revision integer not null default 1,
  previous_budget_id uuid,
  created_at timestamptz not null default now(),
  unique (id, user_id),
  check (end_date >= start_date),
  foreign key (previous_budget_id, user_id) references public.budgets(id, user_id) on delete set null (previous_budget_id)
);
create index idx_budgets_user_period on public.budgets(user_id, start_date, end_date);
create unique index uq_budget_active_period on public.budgets(user_id, period_type, start_date) where status = 'active';

create table public.budget_categories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  budget_id uuid not null,
  category_id uuid not null,
  allocated_amount numeric(20,4) not null check (allocated_amount >= 0),
  alert_threshold numeric(5,2) not null default 80 check (alert_threshold between 1 and 200),
  unique (budget_id, category_id),
  foreign key (budget_id, user_id) references public.budgets(id, user_id) on delete cascade,
  foreign key (category_id, user_id) references public.categories(id, user_id)
);

-- budget revision history (who changed what, when)
create table public.budget_revisions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  budget_id uuid not null,
  revision integer not null,
  total_budget numeric(20,4) not null,
  allocations jsonb not null,
  note text,
  created_at timestamptz not null default now(),
  foreign key (budget_id, user_id) references public.budgets(id, user_id) on delete cascade
);

create table public.recurring_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  rule_name text not null check (length(trim(rule_name)) between 1 and 100),
  transaction_type text not null check (transaction_type in ('income','expense','transfer')),
  payment_kind text not null default 'other' check (payment_kind in
    ('credit_card_bill','emi','insurance','rent','utility','subscription','sip','salary','other')),
  amount numeric(20,4) not null check (amount > 0),
  category_id uuid,
  account_id uuid not null,
  counter_account_id uuid,
  merchant_name text,
  frequency text not null check (frequency in ('daily','weekly','monthly','quarterly','yearly')),
  interval_value integer not null default 1 check (interval_value between 1 and 52),
  start_date date not null,
  end_date date,
  next_run_date date not null,
  auto_post boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (id, user_id),
  unique (user_id, rule_name),
  check (end_date is null or end_date >= start_date),
  check (transaction_type <> 'transfer' or counter_account_id is not null),
  check (transaction_type = 'transfer' or category_id is not null),
  foreign key (account_id, user_id) references public.accounts(id, user_id),
  foreign key (counter_account_id, user_id) references public.accounts(id, user_id),
  foreign key (category_id, user_id) references public.categories(id, user_id)
);
create index idx_recurring_next on public.recurring_rules(next_run_date) where is_active;

create table public.scheduled_occurrences (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  recurring_rule_id uuid not null,
  scheduled_date date not null,
  status text not null default 'pending' check (status in ('pending','posted','skipped','failed')),
  generated_transaction_id uuid,
  idempotency_key text not null,
  error text,
  created_at timestamptz not null default now(),
  unique (recurring_rule_id, scheduled_date),
  unique (idempotency_key),
  foreign key (recurring_rule_id, user_id) references public.recurring_rules(id, user_id) on delete cascade,
  foreign key (generated_transaction_id, user_id) references public.transactions(id, user_id)
);
create index idx_occ_status on public.scheduled_occurrences(user_id, status, scheduled_date);

create table public.financial_goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  goal_name text not null check (length(trim(goal_name)) between 1 and 100),
  goal_type text not null default 'custom' check (goal_type in
    ('emergency_fund','home','car','vacation','retirement','wealth','education','custom')),
  target_amount numeric(20,4) not null check (target_amount > 0),
  current_amount numeric(20,4) not null default 0 check (current_amount >= 0),
  target_date date not null,
  expected_return numeric(8,4) not null default 0 check (expected_return between -50 and 100),
  priority text not null default 'medium' check (priority in ('high','medium','low')),
  status text not null default 'active' check (status in ('active','achieved','paused','abandoned')),
  linked_account_id uuid,
  created_at timestamptz not null default now(),
  unique (id, user_id),
  foreign key (linked_account_id, user_id) references public.accounts(id, user_id) on delete set null (linked_account_id)
);

create table public.goal_contributions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  goal_id uuid not null,
  contribution_date date not null default current_date,
  amount numeric(20,4) not null check (amount <> 0),
  linked_transaction_id uuid,
  note text,
  created_at timestamptz not null default now(),
  foreign key (goal_id, user_id) references public.financial_goals(id, user_id) on delete cascade,
  foreign key (linked_transaction_id, user_id) references public.transactions(id, user_id) on delete set null (linked_transaction_id)
);
create index idx_goal_contrib on public.goal_contributions(goal_id, contribution_date);

-- keep goal.current_amount equal to the sum of its contributions
create or replace function public.sync_goal_amount() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_goal uuid := coalesce(new.goal_id, old.goal_id); v_total numeric;
begin
  select coalesce(sum(amount),0) into v_total from goal_contributions where goal_id = v_goal;
  if v_total < 0 then raise exception 'Goal balance cannot become negative' using errcode = '22023'; end if;
  update financial_goals set current_amount = v_total,
    status = case when v_total >= target_amount and status = 'active' then 'achieved'
                  when v_total < target_amount and status = 'achieved' then 'active' else status end
  where id = v_goal;
  return null;
end $$;
create trigger trg_goal_contrib after insert or update or delete on public.goal_contributions
  for each row execute function public.sync_goal_amount();
