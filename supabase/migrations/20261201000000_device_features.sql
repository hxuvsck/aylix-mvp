-- Push notifications, photos in chat and opt-in location sharing.

-- ───────────── Chat messages: text, photo or location ─────────────
alter table messages
  add column kind text not null default 'text' check (kind in ('text', 'image', 'location')),
  add column image_path text,
  add column lat double precision,
  add column lng double precision;
alter table messages drop constraint if exists messages_body_check;
alter table messages add constraint messages_body_check check (length(body) <= 4000 and (kind <> 'text' or length(body) >= 1));
alter table messages add constraint messages_kind_fields check (
  (kind = 'text') or (kind = 'image' and image_path is not null) or (kind = 'location' and lat is not null and lng is not null and lat between -90 and 90 and lng between -180 and 180)
);

-- Exact location is the traveler's to share (Terms §10); operators send text and photos only.
drop policy if exists "write chat" on messages;
create policy "write chat" on messages for insert to authenticated with check (
  sender_id = auth.uid() and exists (
    select 1 from requests q where q.id = request_id and q.status = 'matched'
      and (q.traveler_id = auth.uid() or (q.operator_id = auth.uid() and kind <> 'location')))
);

-- ───────────── Photo storage: private, only the two people in the Request (and admins) ─────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('chat-photos', 'chat-photos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp', 'image/heic'])
on conflict (id) do nothing;

-- Path: <request id>/<file>
create or replace function chat_photo_request(path text) returns uuid language sql immutable as $$
  select case when split_part(path, '/', 1) ~ '^[0-9a-f-]{36}$' then split_part(path, '/', 1)::uuid end
$$;

create policy "chat photos read" on storage.objects for select to authenticated using (
  bucket_id = 'chat-photos' and exists (
    select 1 from requests q where q.id = chat_photo_request(name) and (q.traveler_id = auth.uid() or q.operator_id = auth.uid() or is_admin()))
);
create policy "chat photos upload" on storage.objects for insert to authenticated with check (
  bucket_id = 'chat-photos' and exists (
    select 1 from requests q where q.id = chat_photo_request(name) and q.status = 'matched' and (q.traveler_id = auth.uid() or q.operator_id = auth.uid()))
);

-- ───────────── Push tokens (Expo) ─────────────
create table push_tokens (
  token text primary key,
  user_id uuid not null references profiles on delete cascade,
  platform text,
  updated_at timestamptz not null default now()
);
create index on push_tokens (user_id);
alter table push_tokens enable row level security;
create policy "own push tokens" on push_tokens for select to authenticated using (user_id = auth.uid());

-- A device belongs to whoever signed in on it last.
create or replace function save_push_token(p_token text, p_platform text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  insert into push_tokens (token, user_id, platform) values (p_token, auth.uid(), p_platform)
  on conflict (token) do update set user_id = excluded.user_id, platform = excluded.platform, updated_at = now();
end $$;

create or replace function remove_push_token(p_token text) returns void
language sql security definer set search_path = public as $$
  delete from push_tokens where token = p_token and user_id = auth.uid();
$$;
grant execute on function save_push_token(text, text), remove_push_token(text) to authenticated;

-- ───────────── Sending: Expo push API through pg_net ─────────────
create extension if not exists pg_net;

create or replace function push_text(lang text, k text) returns text language sql immutable as $$
  select case lang
    when 'mn' then case k
      when 'offer_t' then 'Шинэ хүсэлт' when 'offer_b' then '5 минутын дотор хүлээж аваарай.'
      when 'match_t' then 'Туслагч олдлоо' when 'match_b' then 'Чат нээгдлээ.'
      when 'refund_t' then 'Төлбөр буцаагдлаа' when 'refund_b' then 'Хэн ч хүлээж аваагүй тул бүрэн буцаалаа.'
      when 'photo' then 'Зураг' when 'location' then 'Байршил' end
    when 'ko' then case k
      when 'offer_t' then '새 요청' when 'offer_b' then '5분 안에 수락하세요.'
      when 'match_t' then '현지인을 찾았어요' when 'match_b' then '채팅이 열렸습니다.'
      when 'refund_t' then '환불되었습니다' when 'refund_b' then '수락한 사람이 없어 전액 환불했습니다.'
      when 'photo' then '사진' when 'location' then '위치' end
    else case k
      when 'offer_t' then 'New Request' when 'offer_b' then 'Accept within 5 minutes.'
      when 'match_t' then 'Your local is here' when 'match_b' then 'The chat is open.'
      when 'refund_t' then 'Refunded' when 'refund_b' then 'No one accepted in time, so you got a full refund.'
      when 'photo' then 'Photo' when 'location' then 'Location' end
  end
$$;

-- Best effort: a failed push never blocks the action that caused it.
create or replace function send_push(p_user uuid, p_title_key text, p_body text, p_request uuid, p_body_key text default null)
returns void language plpgsql security definer set search_path = public as $$
declare lang text; msgs jsonb;
begin
  select ui_lang into lang from profiles where id = p_user;
  select jsonb_agg(jsonb_build_object(
    'to', t.token, 'sound', 'default', 'channelId', 'requests', 'priority', 'high',
    'title', coalesce(push_text(lang, p_title_key), p_title_key),
    'body', coalesce(push_text(lang, p_body_key), left(p_body, 120)),
    'data', jsonb_build_object('requestId', p_request)))
  into msgs from push_tokens t where t.user_id = p_user;
  if msgs is null then return; end if;
  perform net.http_post(
    url := 'https://exp.host/--/api/v2/push/send',
    body := msgs,
    headers := '{"Content-Type": "application/json", "Accept": "application/json"}'::jsonb);
exception when others then
  raise warning 'push failed: %', sqlerrm;
end $$;
revoke execute on function send_push(uuid, text, text, uuid, text) from public, anon, authenticated;

create or replace function push_on_offer() returns trigger language plpgsql security definer set search_path = public as $$
declare city text;
begin
  select r.city into city from requests r where r.id = new.request_id;
  perform send_push(new.operator_id, 'offer_t', city, new.request_id, 'offer_b');
  return new;
end $$;
create trigger push_on_offer after insert on request_offers for each row execute function push_on_offer();

create or replace function push_on_status() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'matched' and old.status = 'searching' then
    perform send_push(new.traveler_id, 'match_t', null, new.id, 'match_b');
  elsif new.status = 'refunded' and old.status <> 'refunded' then
    perform send_push(new.traveler_id, 'refund_t', null, new.id, 'refund_b');
  end if;
  return new;
end $$;
create trigger push_on_status after update of status on requests for each row execute function push_on_status();

create or replace function push_on_message() returns trigger language plpgsql security definer set search_path = public as $$
declare q requests; who text; target uuid;
begin
  if new.sender_id is null then return new; end if;
  select * into q from requests where id = new.request_id;
  target := case when new.sender_id = q.traveler_id then q.operator_id else q.traveler_id end;
  if target is null then return new; end if;
  select coalesce(split_part(full_name, ' ', 1), 'AYLIX') into who from profiles where id = new.sender_id;
  perform send_push(target, coalesce(nullif(who, ''), 'AYLIX'), new.body, new.request_id,
    case new.kind when 'image' then 'photo' when 'location' then 'location' end);
  return new;
end $$;
create trigger push_on_message after insert on messages for each row execute function push_on_message();
