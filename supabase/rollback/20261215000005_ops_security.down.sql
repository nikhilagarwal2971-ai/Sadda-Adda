drop table if exists public.job_runs, public.audit_logs, public.notifications, public.documents cascade;
drop function if exists public.audit_row() cascade;
drop function if exists public.forbid_audit_mutation() cascade;
drop function if exists public.protect_system_category() cascade;
