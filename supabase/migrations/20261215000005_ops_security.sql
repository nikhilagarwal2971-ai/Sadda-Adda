-- Nexus Finance · 0005 · documents, notifications, audit, job runs, RLS & grants
create table public.documents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  document_name text not null check (length(trim(document_name)) between 1 and 200),
  document_type text not null check (document_type in ('receipt','invoice','statement','insurance','tax','identity','property','warranty','loan','investment','other')),
  storage_path text not null unique,
  mime_type text,
  size_bytes bigint check (size_bytes is null or size_bytes between 0 and 26214400),
  linked_transaction_id uuid,
  issue_date date,
  expiry_date date,
  uploaded_at timestamptz not null default now(),
  check (expiry_date is null or issue_date is null or expiry_date >= issue_date),
  foreign key (linked_transaction_id, user_id) references public.transactions(id, user_id) on delete set null (linked_transaction_id)
);
create index idx_documents_user on public.documents(user_id, uploaded_at desc);
create index idx_documents_expiry on public.documents(expiry_date) where expiry_date is not null;

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  title text not null,
  message text not null,
  notification_type text not null check (notification_type in
    ('payment_due','credit_card_due','emi_due','insurance_renewal','budget_alert','monthly_summary','document_expiry','recurring_posted','system')),
  link text,
  dedupe_key text,
  channel text not null default 'in_app' check (channel in ('in_app','email','push')),
  scheduled_at timestamptz not null default now(),
  sent_at timestamptz,
  read_at timestamptz,
  status text not null default 'pending' check (status in ('pending','sent','read','failed','dismissed')),
  created_at timestamptz not null default now(),
  unique (user_id, dedupe_key)
);
create index idx_notifications_user on public.notifications(user_id, created_at desc);

create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid,
  entity_type text not null,
  entity_id uuid,
  action text not null check (action in ('INSERT','UPDATE','DELETE')),
  old_values jsonb,
  new_values jsonb,
  created_at timestamptz not null default now()
);
create index idx_audit_user on public.audit_logs(user_id, created_at desc);

create table public.job_runs (
  id uuid primary key default gen_random_uuid(),
  job_name text not null,
  run_key text not null unique,
  user_id uuid references public.profiles(id) on delete cascade,
  status text not null default 'running' check (status in ('running','succeeded','failed')),
  attempts integer not null default 1,
  result jsonb,
  error text,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
create index idx_job_runs_user on public.job_runs(user_id, started_at desc);

-- ---------------------------------------------------------------- audit trail (append-only)
create or replace function public.audit_row() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_old jsonb; v_new jsonb; v_user uuid;
begin
  if tg_op <> 'INSERT' then v_old := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then v_new := to_jsonb(new); end if;
  v_user := coalesce(auth.uid(), (coalesce(v_new, v_old)->>'user_id')::uuid);
  insert into audit_logs(user_id, entity_type, entity_id, action, old_values, new_values)
  values (v_user, tg_table_name, (coalesce(v_new, v_old)->>'id')::uuid, tg_op, v_old, v_new);
  return null;
end $$;

do $$ declare t text;
begin
  foreach t in array array['accounts','categories','transactions','budgets','budget_categories','recurring_rules',
    'credit_cards','credit_card_statements','loans','investment_holdings','investment_transactions','assets','liabilities',
    'financial_goals','goal_contributions','documents','profiles'] loop
    execute format('create trigger trg_audit_%1$s after insert or update or delete on public.%1$I for each row execute function public.audit_row()', t);
  end loop;
end $$;

create or replace function public.forbid_audit_mutation() returns trigger language plpgsql as $$
begin raise exception 'audit_logs is append-only' using errcode = '42501'; end $$;
create trigger trg_audit_append_only before update or delete on public.audit_logs
  for each row execute function public.forbid_audit_mutation();

-- ---------------------------------------------------------------- RLS
do $$ declare t text;
begin
  foreach t in array array['profiles','user_preferences','accounts','account_balances','categories','merchants','transactions',
    'transaction_splits','journal_entries','journal_lines','budgets','budget_categories','budget_revisions','recurring_rules',
    'scheduled_occurrences','financial_goals','goal_contributions','credit_cards','credit_card_statements','loans',
    'loan_repayments','investment_accounts','investment_holdings','investment_transactions','investment_valuations',
    'assets','asset_valuations','liabilities','net_worth_snapshots','documents','notifications','audit_logs','job_runs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
  end loop;
end $$;

create policy profiles_owner on public.profiles for all to authenticated using (id = auth.uid()) with check (id = auth.uid());

do $$ declare t text;
begin
  foreach t in array array['user_preferences','accounts','account_balances','categories','merchants','transactions',
    'transaction_splits','journal_entries','journal_lines','budgets','budget_categories','budget_revisions','recurring_rules',
    'scheduled_occurrences','financial_goals','goal_contributions','credit_cards','credit_card_statements','loans',
    'loan_repayments','investment_accounts','investment_holdings','investment_transactions','investment_valuations',
    'assets','asset_valuations','liabilities','net_worth_snapshots','documents','notifications','audit_logs','job_runs'] loop
    execute format('create policy %1$s_owner on public.%1$I for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid())', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- grants (least privilege)
revoke all on all tables in schema public from anon, authenticated;
revoke all on all functions in schema public from public, anon;
grant usage on schema public to authenticated;

-- read-only to clients: ledger, snapshots, audit, sub-ledgers written by posting functions
grant select on public.transactions, public.transaction_splits, public.journal_entries, public.journal_lines,
  public.account_balances, public.audit_logs, public.job_runs, public.loan_repayments, public.investment_transactions,
  public.investment_valuations, public.net_worth_snapshots, public.asset_valuations, public.budget_revisions,
  public.v_account_balances, public.v_ledger_lines
  to authenticated;

-- full CRUD on user-maintained master data
grant select, insert, update, delete on public.accounts, public.categories, public.merchants, public.budgets,
  public.budget_categories, public.recurring_rules, public.scheduled_occurrences, public.financial_goals,
  public.goal_contributions, public.credit_cards, public.credit_card_statements, public.loans, public.investment_accounts,
  public.assets, public.liabilities, public.documents, public.notifications
  to authenticated;
grant insert on public.budget_revisions to authenticated;
grant select, update on public.profiles, public.user_preferences to authenticated;
-- holdings: quantities/cost move only via record_investment_trade
grant select, insert, delete on public.investment_holdings to authenticated;
grant update (asset_name, asset_class, isin_or_symbol) on public.investment_holdings to authenticated;
-- system categories are not deletable / re-typable
create or replace function public.protect_system_category() returns trigger language plpgsql as $$
begin
  if old.is_system and (tg_op = 'DELETE' or new.category_type <> old.category_type or new.system_key is distinct from old.system_key) then
    raise exception 'System categories cannot be deleted or re-typed' using errcode = '42501';
  end if;
  return coalesce(new, old);
end $$;
create trigger trg_protect_system_category before update or delete on public.categories
  for each row execute function public.protect_system_category();

grant execute on function public.post_transaction(jsonb), public.void_transaction(uuid, text),
  public.update_transaction_details(uuid, jsonb), public.post_loan_repayment(jsonb),
  public.record_investment_trade(jsonb), public.record_holding_valuation(uuid, date, numeric, text),
  public.account_is_liability(text), public.set_updated_at(), public.system_category(uuid, text)
  to authenticated;
grant usage on sequence public.transaction_number_seq to authenticated;

-- ---------------------------------------------------------------- Supabase storage bucket (only on Supabase)
do $$ begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    execute $q$insert into storage.buckets (id, name, public) values ('documents','documents', false) on conflict (id) do nothing$q$;
    execute $q$create policy "nexus documents owner" on storage.objects for all to authenticated
      using (bucket_id = 'documents' and (storage.foldername(name))[1] = auth.uid()::text)
      with check (bucket_id = 'documents' and (storage.foldername(name))[1] = auth.uid()::text)$q$;
  end if;
end $$;
