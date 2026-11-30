-- Safety location checks (H11), SOS with trusted contacts (H12), referral milestone (H13).

-- ───────────── Location checks: private to the person and admins ─────────────
-- Recorded when a Request starts, when a guide goes online, during in-person bookings and on SOS.
-- Never shown to the other side except on SOS or in person. Kept 90 days unless tied to an SOS.
create table location_checks (
  id bigint generated always as identity primary key,
  user_id uuid not null references profiles on delete cascade,
  request_id uuid references requests on delete set null,
  kind text not null check (kind in ('request_start', 'online', 'in_person', 'sos')),
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  accuracy_m real,
  device_city text,          -- what the phone says the city is (reverse geocode on the device)
  city_match boolean,        -- guides: device city matches the city they serve
  created_at timestamptz not null default now()
);
create index on location_checks (user_id, created_at desc);
alter table location_checks enable row level security;
create policy "own or admin location checks" on location_checks for select to authenticated using (user_id = auth.uid() or is_admin());

create or replace function record_location(p_kind text, p_request uuid, p_lat double precision, p_lng double precision, p_accuracy real, p_device_city text)
returns void language plpgsql security definer set search_path = public as $$
declare op_city text;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if p_kind not in ('request_start', 'online', 'in_person') then raise exception 'bad kind'; end if;
  if p_request is not null and not exists (
    select 1 from requests where id = p_request and (traveler_id = auth.uid() or operator_id = auth.uid())) then
    raise exception 'not your request';
  end if;
  select city into op_city from operators where id = auth.uid();
  insert into location_checks (user_id, request_id, kind, lat, lng, accuracy_m, device_city, city_match)
  values (auth.uid(), p_request, p_kind, p_lat, p_lng, p_accuracy, p_device_city,
    case when p_kind = 'online' and op_city is not null and p_device_city is not null
      then lower(trim(op_city)) = lower(trim(p_device_city)) end);
end $$;
grant execute on function record_location(text, uuid, double precision, double precision, real, text) to authenticated;

-- ───────────── Trusted contacts (up to 5, must accept in the app) ─────────────
create table trusted_contacts (
  id bigint generated always as identity primary key,
  owner_id uuid not null references profiles on delete cascade,
  name text not null check (length(name) between 1 and 80),
  phone text not null check (phone ~ '^\+\d{6,16}$'),
  contact_user_id uuid references profiles on delete set null,
  status text not null default 'invited' check (status in ('invited', 'accepted', 'declined')),
  created_at timestamptz not null default now(),
  unique (owner_id, phone)
);
alter table trusted_contacts enable row level security;
create policy "see own contacts and invites" on trusted_contacts for select to authenticated
  using (owner_id = auth.uid() or contact_user_id = auth.uid() or is_admin());

create or replace function add_trusted_contact(p_name text, p_phone text) returns void
language plpgsql security definer set search_path = public as $$
declare n int; target uuid;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  select count(*) into n from trusted_contacts where owner_id = auth.uid();
  if n >= 5 then raise exception 'max_contacts'; end if;
  select id into target from profiles where phone = p_phone or '+' || phone = p_phone limit 1;
  if target = auth.uid() then raise exception 'not yourself'; end if;
  insert into trusted_contacts (owner_id, name, phone, contact_user_id) values (auth.uid(), trim(p_name), p_phone, target);
end $$;

create or replace function remove_trusted_contact(p_id bigint) returns void
language sql security definer set search_path = public as $$
  delete from trusted_contacts where id = p_id and owner_id = auth.uid();
$$;

-- People who sign up later with an invited phone number get linked to their invites.
create or replace function link_contact_invites() returns void
language sql security definer set search_path = public as $$
  update trusted_contacts t set contact_user_id = auth.uid()
  from profiles p where p.id = auth.uid() and t.contact_user_id is null
    and (t.phone = p.phone or t.phone = '+' || p.phone) and t.owner_id <> auth.uid();
$$;

create or replace function respond_contact_invite(p_id bigint, p_accept boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  update trusted_contacts set status = case when p_accept then 'accepted' else 'declined' end
  where id = p_id and contact_user_id = auth.uid();
  if not found then raise exception 'no such invite'; end if;
end $$;
grant execute on function add_trusted_contact(text, text), remove_trusted_contact(bigint), link_contact_invites(),
  respond_contact_invite(bigint, boolean) to authenticated;

-- ───────────── SOS: snapshot everything on our side, alert contacts, admins and the guide ─────────────
create table sos_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles on delete cascade,
  request_id uuid references requests on delete set null,
  lat double precision,
  lng double precision,
  accuracy_m real,
  user_snapshot jsonb not null,      -- name, phone, language at the moment of SOS
  contacts_snapshot jsonb not null,  -- the trusted contacts list at that moment
  request_snapshot jsonb,            -- the active Request and the other person in it
  status text not null default 'open' check (status in ('open', 'resolved')),
  resolved_by uuid references profiles,
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);
alter table sos_events enable row level security;
create policy "own or admin sos" on sos_events for select to authenticated using (user_id = auth.uid() or is_admin());

create or replace function trigger_sos(p_lat double precision, p_lng double precision, p_accuracy real, p_request uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare sid uuid; u profiles; q requests; who text; contacts jsonb; partner uuid; x record;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  select * into u from profiles where id = auth.uid();
  who := coalesce(nullif(split_part(u.full_name, ' ', 1), ''), u.phone, 'AYLIX user');

  -- The Request in progress, if any: the one given, else the latest matched one.
  select * into q from requests
  where (id = p_request or p_request is null) and status = 'matched' and (traveler_id = auth.uid() or operator_id = auth.uid())
  order by matched_at desc nulls last limit 1;
  partner := case when q.id is null then null when q.traveler_id = auth.uid() then q.operator_id else q.traveler_id end;

  select coalesce(jsonb_agg(jsonb_build_object('name', name, 'phone', phone, 'status', status, 'user_id', contact_user_id)), '[]')
  into contacts from trusted_contacts where owner_id = auth.uid();

  insert into sos_events (user_id, request_id, lat, lng, accuracy_m, user_snapshot, contacts_snapshot, request_snapshot)
  values (auth.uid(), q.id, p_lat, p_lng, p_accuracy,
    jsonb_build_object('name', u.full_name, 'phone', u.phone, 'lang', u.ui_lang, 'role', u.role),
    contacts,
    case when q.id is null then null else jsonb_build_object(
      'code', q.code, 'city', q.city, 'district', q.district, 'status', q.status, 'partner_id', partner,
      'partner_name', (select full_name from profiles where id = partner),
      'partner_phone', (select phone from profiles where id = partner)) end)
  returning id into sid;

  if p_lat is not null then
    insert into location_checks (user_id, request_id, kind, lat, lng, accuracy_m) values (auth.uid(), q.id, 'sos', p_lat, p_lng, p_accuracy);
  end if;

  for x in
    select contact_user_id as uid from trusted_contacts where owner_id = auth.uid() and status = 'accepted' and contact_user_id is not null
    union select id from profiles where role = 'admin'
    union select partner where partner is not null
  loop
    perform send_sos_push(x.uid, who, sid);
  end loop;
  return sid;
end $$;
grant execute on function trigger_sos(double precision, double precision, real, uuid) to authenticated;

create or replace function send_sos_push(p_user uuid, p_who text, p_sos uuid) returns void
language plpgsql security definer set search_path = public as $$
declare lang text; msgs jsonb;
begin
  select ui_lang into lang from profiles where id = p_user;
  select jsonb_agg(jsonb_build_object(
    'to', t.token, 'sound', 'default', 'channelId', 'requests', 'priority', 'high',
    'title', 'SOS: ' || p_who,
    'body', case lang when 'mn' then 'Тусламж хэрэгтэй байна. Байршлыг харах бол дарна уу.'
                      when 'ko' then '도움이 필요합니다. 위치를 보려면 누르세요.'
                      else 'Needs help now. Tap to see where.' end,
    'data', jsonb_build_object('sosId', p_sos)))
  into msgs from push_tokens t where t.user_id = p_user;
  if msgs is null then return; end if;
  perform net.http_post(url := 'https://exp.host/--/api/v2/push/send', body := msgs,
    headers := '{"Content-Type": "application/json", "Accept": "application/json"}'::jsonb);
exception when others then
  raise warning 'sos push failed: %', sqlerrm;
end $$;
revoke execute on function send_sos_push(uuid, text, uuid) from public, anon, authenticated;

-- What an alerted person may see: who, where, when. Only accepted contacts, the guide in the Request, and admins.
create or replace function sos_view(p_id uuid) returns table (name text, lat double precision, lng double precision, accuracy_m real, created_at timestamptz, status text)
language sql stable security definer set search_path = public as $$
  select coalesce(e.user_snapshot->>'name', 'AYLIX user'), e.lat, e.lng, e.accuracy_m, e.created_at, e.status
  from sos_events e
  where e.id = p_id and (
    e.user_id = auth.uid() or is_admin()
    or (e.request_snapshot->>'partner_id')::uuid = auth.uid()
    or exists (select 1 from trusted_contacts t where t.owner_id = e.user_id and t.contact_user_id = auth.uid() and t.status = 'accepted'))
$$;

create or replace function resolve_sos(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update sos_events set status = 'resolved', resolved_by = auth.uid(), resolved_at = now()
  where id = p_id and status = 'open' and (user_id = auth.uid() or is_admin());
end $$;
grant execute on function sos_view(uuid), resolve_sos(uuid) to authenticated;

-- ───────────── Referral milestone: every N friends who finish a first Request = 1 free Request ─────────────
alter table app_settings add column referral_goal int not null default 3 check (referral_goal >= 1);
alter table profiles
  add column referral_code text unique,
  add column referred_by uuid references profiles,
  add column referral_qualified_at timestamptz,
  add column free_requests int not null default 0 check (free_requests >= 0);

create or replace function new_referral_code() returns text language sql volatile as $$
  select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + floor(random() * 32)::int, 1), '') from generate_series(1, 6)
$$;
update profiles set referral_code = new_referral_code() where referral_code is null;
alter table profiles alter column referral_code set default new_referral_code();

-- New accounts only (no Requests yet, created within 7 days), never yourself, only once.
create or replace function claim_referral(p_code text) returns boolean
language plpgsql security definer set search_path = public as $$
declare ref uuid;
begin
  select id into ref from profiles where referral_code = upper(trim(p_code));
  if ref is null or ref = auth.uid() then return false; end if;
  update profiles p set referred_by = ref
  where p.id = auth.uid() and p.referred_by is null
    and not exists (select 1 from requests where traveler_id = auth.uid())
    and exists (select 1 from auth.users a where a.id = auth.uid() and a.created_at > now() - interval '7 days');
  return found;
end $$;

-- Pay for a Request with a free one: the guide is still paid $5.60 because the Request keeps its price.
create or replace function use_free_request(rid uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update profiles set free_requests = free_requests - 1 where id = auth.uid() and free_requests > 0;
  if not found then raise exception 'no free requests'; end if;
  update payments p set provider = 'credit', amount_usd_cents = 0, status = 'confirmed', confirmed_at = now()
  from requests r where p.request_id = r.id and r.id = rid and r.traveler_id = auth.uid() and r.status = 'awaiting_payment';
  if not found then raise exception 'not your request or already paid'; end if;
  update requests set status = 'searching', searching_since = now() where id = rid;
  perform sys_msg(rid, 'Paid with a free Request. Finding your operator…');
  perform route_request(rid);
end $$;
grant execute on function claim_referral(text), use_free_request(uuid) to authenticated;

alter table payments drop constraint if exists payments_provider_check;
alter table payments add constraint payments_provider_check check (provider in ('stripe', 'crypto', 'credit')) not valid;

-- When a referred traveler's first Request is solved, count it; every referral_goal-th one earns the referrer a free Request.
-- A refunded Request paid with a credit gives the credit back.
create or replace function referral_on_status() returns trigger language plpgsql security definer set search_path = public as $$
declare ref uuid; n int; goal int;
begin
  if new.status = 'closed_solved' and old.status <> 'closed_solved' then
    update profiles set referral_qualified_at = now()
    where id = new.traveler_id and referred_by is not null and referral_qualified_at is null
    returning referred_by into ref;
    if ref is not null then
      select referral_goal into goal from app_settings;
      select count(*) into n from profiles where referred_by = ref and referral_qualified_at is not null;
      if n % goal = 0 then
        update profiles set free_requests = free_requests + 1 where id = ref;
        perform send_push(ref, 'ref_t', null, null, 'ref_b');
      end if;
    end if;
  elsif new.status = 'refunded' and old.status <> 'refunded'
    and exists (select 1 from payments where request_id = new.id and provider = 'credit') then
    update profiles set free_requests = free_requests + 1 where id = new.traveler_id;
  end if;
  return new;
end $$;
create trigger referral_on_status after update of status on requests for each row execute function referral_on_status();

create or replace function my_referrals() returns table (code text, joined int, qualified int, goal int, free_requests int)
language sql stable security definer set search_path = public as $$
  select p.referral_code,
    (select count(*)::int from profiles x where x.referred_by = p.id),
    (select count(*)::int from profiles x where x.referred_by = p.id and x.referral_qualified_at is not null),
    (select referral_goal from app_settings), p.free_requests
  from profiles p where p.id = auth.uid()
$$;
grant execute on function my_referrals() to authenticated;

-- Push text for the referral reward
create or replace function push_text(lang text, k text) returns text language sql immutable as $$
  select case lang
    when 'mn' then case k
      when 'offer_t' then 'Шинэ хүсэлт' when 'offer_b' then '5 минутын дотор хүлээж аваарай.'
      when 'match_t' then 'Туслагч олдлоо' when 'match_b' then 'Чат нээгдлээ.'
      when 'refund_t' then 'Төлбөр буцаагдлаа' when 'refund_b' then 'Хэн ч хүлээж аваагүй тул бүрэн буцаалаа.'
      when 'ref_t' then 'Үнэгүй хүсэлт авлаа' when 'ref_b' then 'Найзууд чинь AYLIX ашиглалаа. Дараагийн хүсэлт үнэгүй.'
      when 'photo' then 'Зураг' when 'location' then 'Байршил' end
    when 'ko' then case k
      when 'offer_t' then '새 요청' when 'offer_b' then '5분 안에 수락하세요.'
      when 'match_t' then '현지인을 찾았어요' when 'match_b' then '채팅이 열렸습니다.'
      when 'refund_t' then '환불되었습니다' when 'refund_b' then '수락한 사람이 없어 전액 환불했습니다.'
      when 'ref_t' then '무료 요청을 받았어요' when 'ref_b' then '친구들이 AYLIX를 이용했어요. 다음 요청은 무료입니다.'
      when 'photo' then '사진' when 'location' then '위치' end
    else case k
      when 'offer_t' then 'New Request' when 'offer_b' then 'Accept within 5 minutes.'
      when 'match_t' then 'Your local is here' when 'match_b' then 'The chat is open.'
      when 'refund_t' then 'Refunded' when 'refund_b' then 'No one accepted in time, so you got a full refund.'
      when 'ref_t' then 'You earned a free Request' when 'ref_b' then 'Your friends used AYLIX. Your next Request is on us.'
      when 'photo' then 'Photo' when 'location' then 'Location' end
  end
$$;

-- ───────────── Keep location data only 90 days unless tied to an SOS ─────────────
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('purge-location-checks', '17 3 * * *',
      $q$delete from location_checks where kind <> 'sos' and created_at < now() - interval '90 days'$q$);
  end if;
end $$;

-- Invites waiting for this person, with the name of who asked.
create or replace function my_contact_invites() returns table (id bigint, owner_name text, status text)
language sql stable security definer set search_path = public as $$
  select t.id, coalesce(nullif(p.full_name, ''), p.phone, 'AYLIX user'), t.status
  from trusted_contacts t join profiles p on p.id = t.owner_id
  where t.contact_user_id = auth.uid() and t.status <> 'declined'
$$;
grant execute on function my_contact_invites() to authenticated;
