-- Nexus Finance · 0006 · reconciliation helper (transactions are not directly writable by clients)
create or replace function public.mark_transactions_reconciled(p_account uuid, p_through date) returns integer
language plpgsql security definer set search_path = public as $$
declare v_user uuid := auth.uid(); n integer;
begin
  perform _require_owned_account(v_user, p_account);
  update transactions set status = 'reconciled'
   where user_id = v_user and status in ('posted','cleared') and transaction_date <= p_through
     and (account_id = p_account or counter_account_id = p_account);
  get diagnostics n = row_count;
  update accounts set last_reconciled_at = p_through where id = p_account;
  return n;
end $$;
revoke all on function public.mark_transactions_reconciled(uuid, date) from public, anon;
grant execute on function public.mark_transactions_reconciled(uuid, date) to authenticated;
