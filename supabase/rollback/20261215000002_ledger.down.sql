drop view if exists public.v_ledger_lines, public.v_account_balances;
drop trigger if exists trg_accounts_opening on public.accounts;
drop trigger if exists trg_accounts_type_guard on public.accounts;
drop table if exists public.journal_lines, public.journal_entries, public.transaction_splits, public.transactions cascade;
drop sequence if exists public.transaction_number_seq;
drop function if exists public.post_transaction(jsonb), public.void_transaction(uuid,text), public.update_transaction_details(uuid,jsonb),
  public.post_opening_balance(), public.forbid_account_type_change(), public.check_journal_balanced(), public.forbid_ledger_mutation(),
  public._jl(uuid,uuid,uuid,uuid,numeric,numeric,char), public._require_owned_account(uuid,uuid),
  public._require_owned_category(uuid,uuid,text[]), public._next_tx_number(date) cascade;
