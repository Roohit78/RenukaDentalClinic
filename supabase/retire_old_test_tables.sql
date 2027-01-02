-- ============================================================================
-- Run this BEFORE schema.sql if the project already has tables called
-- patients / treatments / payments from an earlier attempt.
--
-- Nothing is deleted.  The old tables are renamed (…_old_unused), switched to
-- Row Level Security with no access for the public (anon) key, and the old
-- helper view/function are locked the same way.  Drop them yourself later when
-- you are sure you no longer need them.
--
-- It refuses to run if any of the old tables contains data.
-- ============================================================================
do $$
declare
  n bigint;
begin
  if to_regclass('public.patients_old_unused') is not null then
    raise exception 'Already retired: public.patients_old_unused exists';
  end if;
  if to_regclass('public.patients') is null then
    return;   -- nothing to retire
  end if;

  select (select count(*) from public.patients)
       + coalesce((select count(*) from public.treatments), 0)
       + coalesce((select count(*) from public.payments), 0) into n;
  if n > 0 then
    raise exception 'The old tables contain % rows. Not touching them; export or migrate that data first.', n;
  end if;

  alter table public.payments   rename to payments_old_unused;
  alter table public.treatments rename to treatments_old_unused;
  alter table public.patients   rename to patients_old_unused;

  alter index if exists public.payments_pkey   rename to payments_old_unused_pkey;
  alter index if exists public.treatments_pkey rename to treatments_old_unused_pkey;
  alter index if exists public.patients_pkey   rename to patients_old_unused_pkey;

  alter table public.patients_old_unused   enable row level security;
  alter table public.treatments_old_unused enable row level security;
  alter table public.payments_old_unused   enable row level security;

  revoke all on table public.patients_old_unused, public.treatments_old_unused, public.payments_old_unused
    from public, anon, authenticated;

  if to_regclass('public.treatment_summary') is not null then
    revoke all on table public.treatment_summary from public, anon, authenticated;
  end if;
end $$;

do $$
declare
  r record;
begin
  for r in select p.oid::regprocedure as sig
             from pg_proc p
            where p.pronamespace = 'public'::regnamespace and p.proname = 'search_patients'
  loop
    execute format('revoke all on function %s from public, anon, authenticated', r.sig);
  end loop;
end $$;
