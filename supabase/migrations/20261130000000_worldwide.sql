-- AYLIX worldwide launch (decisions B2, H7, H8, H9).
-- $7 per Request in US cents, no platform-wide opening hours (each guide sets their own hours and time zone),
-- free-text cities, any language, Stripe as the main payment with crypto (USDC) as fallback, opt-in in-person for verified guides.

-- ───────────── Money: MNT → USD cents ─────────────
alter table app_settings rename column price_mnt to price_usd_cents;
alter table app_settings alter column price_usd_cents set default 700;
update app_settings set price_usd_cents = 700;

alter table requests rename column price_mnt to price_usd_cents;
alter table payments rename column amount_mnt to amount_usd_cents;
alter table payments rename column refunded_mnt to refunded_usd_cents;
alter table payout_items rename column amount_mnt to amount_usd_cents;

-- ───────────── No platform-wide hours ─────────────
drop function if exists is_open(timestamptz);
alter table app_settings drop column if exists open_hour;
alter table app_settings drop column if exists close_hour;
alter table app_settings drop column if exists timezone;

-- ───────────── Cities and languages ─────────────
alter table operators alter column city drop default;
alter table operators alter column languages set default '{en}';
alter table requests alter column city drop default;
alter table requests drop constraint if exists requests_language_check;
alter table requests add constraint requests_language_check check (language ~ '^[a-z]{2,3}$');

-- ───────────── Guide hours, time zone, in-person (H7, H9) ─────────────
alter table operators
  add column timezone text not null default 'UTC',
  add column hours_start time not null default '09:00',
  add column hours_end time not null default '21:00',
  add column meet_in_person boolean not null default false,
  add column meet_extra_usd_cents int not null default 800 check (meet_extra_usd_cents >= 0),
  add column verified boolean not null default false;

-- In-person only for verified guides who switch it on.
alter table operators add constraint operators_meet_verified check (not meet_in_person or verified);

-- Inside the guide's own hours, in their own time zone. Handles hours that cross midnight (e.g. 20:00–02:00).
create or replace function in_own_hours(o operators, at timestamptz default now()) returns boolean
language sql stable set search_path = public as $$
  select case
    when o.hours_start <= o.hours_end then (at at time zone o.timezone)::time >= o.hours_start and (at at time zone o.timezone)::time < o.hours_end
    else (at at time zone o.timezone)::time >= o.hours_start or (at at time zone o.timezone)::time < o.hours_end
  end
$$;

-- Is anyone able to take this Request right now? Checked before the traveler pays.
create or replace function help_available(p_city text, p_language text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from operators o
    where o.status = 'approved' and o.online
      and lower(trim(o.city)) = lower(trim(p_city))
      and p_language = any (o.languages)
      and in_own_hours(o)
  )
$$;
grant execute on function help_available(text, text) to anon, authenticated;

-- ───────────── Payments: Stripe main, crypto fallback (H8) ─────────────
-- NOT VALID keeps old pilot rows readable; every new row must be stripe or crypto.
alter table payments drop constraint if exists payments_provider_check;
alter table payments add constraint payments_provider_check check (provider in ('stripe', 'crypto')) not valid;
alter table payments alter column provider set default 'stripe';

-- ───────────── Functions that used hours, city or money ─────────────
create or replace function route_request(rid uuid) returns uuid language plpgsql security definer set search_path = public as $$
declare r requests; op uuid;
begin
  select * into r from requests where id = rid for update;
  if r.status <> 'searching' then return null; end if;
  if exists (select 1 from request_offers where request_id = rid and result = 'pending') then return null; end if;

  select o.id into op from operators o
  where o.status = 'approved' and o.online
    and lower(trim(o.city)) = lower(trim(r.city))
    and r.language = any (o.languages)
    and in_own_hours(o)
    and not exists (select 1 from request_offers x where x.request_id = rid and x.operator_id = o.id)
    and not exists (select 1 from requests busy where busy.operator_id = o.id and busy.status = 'matched')
  order by o.last_offered_at nulls first
  limit 1;

  if op is not null then
    insert into request_offers (request_id, operator_id) values (rid, op);
    update operators set last_offered_at = now() where id = op;
  end if;
  return op;
end $$;

create or replace function create_request(p_help_type help_type, p_description text, p_language text, p_city text, p_district text)
returns requests language plpgsql security definer set search_path = public as $$
declare r requests;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if coalesce(trim(p_city), '') = '' then raise exception 'city required'; end if;
  -- Nothing is charged when nobody is online for this city and language.
  if not help_available(p_city, p_language) then raise exception 'no_one_online'; end if;
  insert into requests (traveler_id, help_type, description, language, city, district, price_usd_cents)
  values (auth.uid(), p_help_type, p_description, p_language, trim(p_city), p_district, (select price_usd_cents from app_settings))
  returning * into r;
  insert into payments (request_id, provider, amount_usd_cents) values (r.id, 'stripe', r.price_usd_cents);
  return r;
end $$;

create or replace function submit_payment(rid uuid, p_provider text, p_ref text) returns void language plpgsql security definer set search_path = public as $$
begin
  if p_provider not in ('stripe', 'crypto') then raise exception 'unknown payment method'; end if;
  update payments p set provider = p_provider, provider_ref = p_ref
  from requests r where p.request_id = r.id and r.id = rid and r.traveler_id = auth.uid() and r.status = 'awaiting_payment';
  if not found then raise exception 'not your request or already paid'; end if;
end $$;

create or replace function close_request(rid uuid, p_outcome text, p_reason text default null) returns void language plpgsql security definer set search_path = public as $$
declare r requests;
begin
  select * into r from requests where id = rid and traveler_id = auth.uid() for update;
  if r.status <> 'matched' then raise exception 'not in chat'; end if;
  if p_outcome = 'solved' then
    update requests set status = 'closed_solved', traveler_outcome = 'solved', closed_at = now() where id = rid;
    insert into payout_items (request_id, operator_id, amount_usd_cents, release_at)
    values (rid, r.operator_id, round(r.price_usd_cents * (select operator_share from app_settings)), now() + (select review_window from app_settings));
    perform sys_msg(rid, 'Closed as solved.');
  else
    update requests set status = 'under_review', traveler_outcome = 'not_solved', not_solved_reason = p_reason, closed_at = now() where id = rid;
    perform sys_msg(rid, 'Marked not solved. An AYLIX reviewer will decide within 3 business days.');
  end if;
end $$;

create or replace function refund_full(rid uuid, why text) returns void language plpgsql security definer set search_path = public as $$
begin
  update requests set status = 'refunded', refund_pct = 100, closed_at = now(), decision_note = why where id = rid;
  update payments set status = 'refunded', refunded_usd_cents = amount_usd_cents where request_id = rid;
  update request_offers set result = 'expired' where request_id = rid and result = 'pending';
  perform sys_msg(rid, why);
end $$;

create or replace function admin_decide(rid uuid, p_refund_pct int, p_note text) returns void language plpgsql security definer set search_path = public as $$
declare r requests; kept int;
begin
  if not is_admin() then raise exception 'admin only'; end if;
  select * into r from requests where id = rid and status = 'under_review' for update;
  if not found then raise exception 'not under review'; end if;
  kept := r.price_usd_cents * (100 - p_refund_pct) / 100;
  update requests set status = 'closed', refund_pct = p_refund_pct, decided_by = auth.uid(), decision_note = p_note where id = rid;
  update payments set refunded_usd_cents = r.price_usd_cents - kept,
    status = case p_refund_pct when 100 then 'refunded' when 0 then 'confirmed' else 'partially_refunded' end::payment_status
  where request_id = rid;
  if kept > 0 then
    insert into payout_items (request_id, operator_id, amount_usd_cents, release_at)
    values (rid, r.operator_id, round(kept * (select operator_share from app_settings)), now());
  end if;
  perform sys_msg(rid, format('Review decided: %s%% refund.', p_refund_pct));
end $$;
