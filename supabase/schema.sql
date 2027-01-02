-- ============================================================================
-- Clinic Ledger database.  Run this ONCE in Supabase -> SQL Editor -> New query.
--
-- It only creates and locks down its own objects (patients, treatments, payments,
-- two views, three functions, one sequence) and never touches anything else.
--
-- If the project already has tables with these names from an earlier attempt,
-- run  supabase/retire_old_test_tables.sql  FIRST (it renames them, nothing is deleted).
-- ============================================================================

create sequence if not exists receipt_seq start 1001;

create table if not exists patients (
  id              uuid primary key default gen_random_uuid(),
  name            text not null check (char_length(btrim(name)) between 2 and 100 and name !~ '[[:cntrl:]]'),
  phone           text not null check (phone ~ '^\+?[0-9]{7,15}$'),
  age             smallint check (age between 0 and 120),
  gender          text check (gender in ('Male', 'Female', 'Other')),
  address         text check (char_length(address) <= 300),
  medical_history text check (char_length(medical_history) <= 1000),
  consent_at      timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists patients_phone_idx on patients (phone);
create index if not exists patients_name_idx  on patients (lower(name));

create table if not exists treatments (
  id          uuid primary key default gen_random_uuid(),
  patient_id  uuid not null references patients (id) on delete restrict,
  title       text not null check (char_length(btrim(title)) between 2 and 150 and title !~ '[[:cntrl:]]'),
  tooth       text check (tooth ~ '^[0-9A-Za-z ,/-]{1,20}$'),
  details     text check (char_length(details) <= 1000),
  estimate    numeric(12,2) not null check (estimate > 0 and estimate <= 10000000),
  status      text not null default 'open' check (status in ('open', 'closed')),
  request_key uuid unique,                 -- lets a repeated submit be recognised
  created_at  timestamptz not null default now(),
  closed_at   timestamptz,
  check ((status = 'closed') = (closed_at is not null))
);
create index if not exists treatments_patient_idx on treatments (patient_id, created_at);

create table if not exists payments (
  id           uuid primary key default gen_random_uuid(),
  receipt_no   bigint not null,
  patient_id   uuid not null references patients (id)   on delete restrict,
  treatment_id uuid not null references treatments (id) on delete restrict,
  amount       numeric(12,2) not null check (amount > 0 and amount <= 10000000),
  mode         text not null check (mode in ('Cash', 'UPI', 'Card', 'Bank transfer', 'Cheque')),
  note         text check (char_length(note) <= 200),
  request_key  uuid,                       -- lets a repeated submit be recognised
  paid_at      timestamptz not null default now(),
  voided_at    timestamptz,
  void_reason  text,
  check ((voided_at is null) = (void_reason is null))
);
create index if not exists payments_patient_idx   on payments (patient_id, paid_at desc);
create index if not exists payments_treatment_idx on payments (treatment_id);
create index if not exists payments_paid_at_idx   on payments (paid_at);
create unique index if not exists payments_request_key_idx
  on payments (request_key, treatment_id) where request_key is not null;

-- ---------------------------------------------------------------------------
-- Balance views (cancelled payments are ignored)
-- ---------------------------------------------------------------------------
create or replace view treatment_balances with (security_invoker = true) as
select t.*,
       coalesce(x.paid, 0)                as paid,
       t.estimate - coalesce(x.paid, 0)   as balance
  from treatments t
  left join lateral (
        select sum(p.amount) as paid
          from payments p
         where p.treatment_id = t.id and p.voided_at is null
       ) x on true;

create or replace view patient_balances with (security_invoker = true) as
select p.id, p.name, p.phone, p.created_at,
       coalesce(t.total_estimate, 0)                              as total_estimate,
       coalesce(t.total_paid, 0)                                  as total_paid,
       coalesce(t.total_estimate, 0) - coalesce(t.total_paid, 0)  as pending,
       coalesce(t.open_count, 0)                                  as open_count,
       t.oldest_open,
       lp.last_payment_at
  from patients p
  left join lateral (
        select sum(tb.estimate) as total_estimate,
               sum(tb.paid)     as total_paid,
               count(*) filter (where tb.status = 'open') as open_count,
               min(tb.created_at) filter (where tb.balance > 0) as oldest_open
          from treatment_balances tb
         where tb.patient_id = p.id
       ) t on true
  left join lateral (
        select max(py.paid_at) as last_payment_at
          from payments py
         where py.patient_id = p.id and py.voided_at is null
       ) lp on true;

-- ---------------------------------------------------------------------------
-- Record a payment.  Without p_treatment the money goes to the oldest open
-- treatment first and spills into the next one.  A treatment is closed as soon
-- as its balance reaches zero.  Everything happens in one transaction.
-- If the same p_key is sent again (double click, retry after a bad connection)
-- the original rows are returned and nothing is recorded twice.
-- ---------------------------------------------------------------------------
drop function if exists record_payment(uuid, numeric, text, text, uuid);

create or replace function record_payment(
  p_patient   uuid,
  p_amount    numeric,
  p_mode      text,
  p_note      text default null,
  p_treatment uuid default null,
  p_key       uuid default null
) returns setof payments
language plpgsql
set search_path = public
as $$
declare
  remaining numeric(12,2);
  r         record;
  applied   numeric(12,2);
  rno       bigint;
  rec       payments%rowtype;
  matched   boolean := false;
begin
  if p_amount is null or p_amount <= 0 then
    raise exception 'Amount must be greater than zero';
  end if;
  if p_amount > 10000000 then
    raise exception 'Amount is too large';
  end if;
  if p_amount <> round(p_amount, 2) then
    raise exception 'Amount can have at most 2 decimal places';
  end if;
  if p_mode is null or p_mode not in ('Cash', 'UPI', 'Card', 'Bank transfer', 'Cheque') then
    raise exception 'Choose a valid payment mode';
  end if;
  remaining := round(p_amount, 2);

  perform 1 from patients where id = p_patient for update;
  if not found then
    raise exception 'Patient not found';
  end if;

  if p_key is not null then
    if exists (select 1 from payments where request_key = p_key and patient_id = p_patient) then
      return query select * from payments
                    where request_key = p_key and patient_id = p_patient
                    order by paid_at, id;
      return;
    end if;
  end if;

  rno := nextval('receipt_seq');

  for r in
    select t.id,
           t.estimate - coalesce((select sum(x.amount) from payments x
                                   where x.treatment_id = t.id and x.voided_at is null), 0) as bal
      from treatments t
     where t.patient_id = p_patient
       and t.status = 'open'
       and (p_treatment is null or t.id = p_treatment)
     order by t.created_at, t.id
       for update of t
  loop
    matched := true;
    exit when remaining <= 0;
    continue when r.bal <= 0;

    applied := least(r.bal, remaining);
    insert into payments (receipt_no, patient_id, treatment_id, amount, mode, note, request_key)
    values (rno, p_patient, r.id, applied, p_mode, nullif(btrim(p_note), ''), p_key)
    returning * into rec;
    return next rec;

    remaining := remaining - applied;
    if r.bal - applied <= 0 then
      update treatments set status = 'closed', closed_at = now() where id = r.id;
    end if;
  end loop;

  if not matched then
    raise exception 'There is no pending amount to pay for this patient';
  end if;
  if remaining > 0 then
    raise exception 'Amount is more than the pending balance (by % rupees)', remaining;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Cancel a payment entered by mistake (kept in history, struck through).
-- Re-opens the treatment if it had been closed.
-- ---------------------------------------------------------------------------
create or replace function void_payment(p_id uuid, p_reason text)
returns void
language plpgsql
set search_path = public
as $$
declare
  tid uuid;
  pid uuid;
begin
  if p_reason is null or char_length(btrim(p_reason)) < 3 then
    raise exception 'Please give a reason for cancelling the payment';
  end if;

  select treatment_id, patient_id into tid, pid
    from payments where id = p_id and voided_at is null;
  if not found then
    raise exception 'Payment not found or already cancelled';
  end if;

  perform 1 from patients where id = pid for update;

  update payments
     set voided_at = now(), void_reason = btrim(p_reason)
   where id = p_id and voided_at is null;
  if not found then
    raise exception 'Payment not found or already cancelled';
  end if;

  update treatments t
     set status = 'open', closed_at = null
   where t.id = tid
     and t.status = 'closed'
     and t.estimate > coalesce((select sum(x.amount) from payments x
                                 where x.treatment_id = t.id and x.voided_at is null), 0);
end $$;

-- ---------------------------------------------------------------------------
-- Edit a treatment.  The estimate can never drop below what was already paid.
-- Status is kept in step with the new estimate.
-- ---------------------------------------------------------------------------
create or replace function update_treatment(
  p_id       uuid,
  p_title    text,
  p_tooth    text,
  p_details  text,
  p_estimate numeric
) returns treatments
language plpgsql
set search_path = public
as $$
declare
  pid      uuid;
  paid_sum numeric(12,2);
  new_est  numeric(12,2);
  result   treatments%rowtype;
begin
  if p_estimate is null or p_estimate <= 0 then
    raise exception 'Estimate must be greater than zero';
  end if;
  if p_estimate > 10000000 then
    raise exception 'Estimate is too large';
  end if;
  if p_estimate <> round(p_estimate, 2) then
    raise exception 'Estimate can have at most 2 decimal places';
  end if;
  new_est := round(p_estimate, 2);

  select patient_id into pid from treatments where id = p_id;
  if not found then
    raise exception 'Treatment not found';
  end if;

  perform 1 from patients where id = pid for update;

  select coalesce(sum(amount), 0) into paid_sum
    from payments where treatment_id = p_id and voided_at is null;

  if new_est < paid_sum then
    raise exception 'Estimate cannot be less than the % rupees already paid', paid_sum;
  end if;

  update treatments
     set title     = btrim(p_title),
         tooth     = nullif(btrim(p_tooth), ''),
         details   = nullif(btrim(p_details), ''),
         estimate  = new_est,
         status    = case when new_est - paid_sum <= 0 then 'closed' else 'open' end,
         closed_at = case when new_est - paid_sum <= 0 then coalesce(closed_at, now()) else null end
   where id = p_id
   returning * into result;

  return result;
end $$;

-- ---------------------------------------------------------------------------
-- Lock the database down.  The website's server talks to it with the
-- service_role key; nobody using the public (anon) key can read or write.
-- Only this app's own objects are touched.
-- ---------------------------------------------------------------------------
alter table patients   enable row level security;
alter table treatments enable row level security;
alter table payments   enable row level security;

revoke all on table patients, treatments, payments, treatment_balances, patient_balances
  from public, anon, authenticated;
revoke all on sequence receipt_seq from public, anon, authenticated;
revoke all on function
  record_payment(uuid, numeric, text, text, uuid, uuid),
  void_payment(uuid, text),
  update_treatment(uuid, text, text, text, numeric)
  from public, anon, authenticated;

grant all on table patients, treatments, payments, treatment_balances, patient_balances to service_role;
grant usage, select, update on sequence receipt_seq to service_role;
grant execute on function
  record_payment(uuid, numeric, text, text, uuid, uuid),
  void_payment(uuid, text),
  update_treatment(uuid, text, text, text, numeric)
  to service_role;
