drop table if exists public.net_worth_snapshots, public.liabilities, public.asset_valuations, public.assets,
  public.investment_valuations, public.investment_transactions, public.investment_holdings, public.investment_accounts,
  public.loan_repayments, public.loans, public.credit_card_statements, public.credit_cards cascade;
drop function if exists public.record_investment_trade(jsonb), public.record_holding_valuation(uuid,date,numeric,text),
  public.post_loan_repayment(jsonb), public.track_asset_valuation(), public.ensure_investment_account(),
  public.ensure_loan_account(), public.ensure_credit_card_account() cascade;
