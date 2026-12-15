drop trigger if exists on_auth_user_created_nexus on auth.users;
drop table if exists public.merchants, public.categories, public.account_balances, public.user_preferences, public.accounts, public.profiles cascade;
drop function if exists public.handle_new_user(), public.on_profile_created(), public.seed_default_categories(uuid),
  public.system_category(uuid,text), public.account_is_liability(text), public.set_updated_at() cascade;
