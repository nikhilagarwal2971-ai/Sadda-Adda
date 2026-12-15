drop table if exists public.goal_contributions, public.financial_goals, public.scheduled_occurrences,
  public.recurring_rules, public.budget_revisions, public.budget_categories, public.budgets cascade;
drop function if exists public.sync_goal_amount() cascade;
