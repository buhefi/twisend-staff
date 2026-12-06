-- TWISEND Staff: background Web Push subscriptions
-- Run once in Supabase > SQL Editor. Safe to run again.
-- It follows the same pattern as the rest of your backend: staff-only, checked with the
-- public.staff table, and writes go through SECURITY DEFINER functions.

create table if not exists public.staff_push_subscriptions (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.staff(user_id) on delete cascade,
  staff_name  text not null,
  endpoint    text not null unique,
  p256dh      text not null,
  auth        text not null,
  updated_at  timestamptz not null default now()
);
create index if not exists staff_push_subscriptions_user_idx on public.staff_push_subscriptions (user_id);

alter table public.staff_push_subscriptions enable row level security;

-- Browsers and apps can only READ or DELETE their own rows. They can never insert or update
-- directly (that happens only through staff_push_save below), and anon has no access at all.
revoke all on public.staff_push_subscriptions from anon, authenticated;
grant select, delete on public.staff_push_subscriptions to authenticated;

drop policy if exists "own subscriptions: read"   on public.staff_push_subscriptions;
drop policy if exists "own subscriptions: delete" on public.staff_push_subscriptions;
create policy "own subscriptions: read"   on public.staff_push_subscriptions
  for select to authenticated using (user_id = auth.uid());
create policy "own subscriptions: delete" on public.staff_push_subscriptions
  for delete to authenticated using (user_id = auth.uid());

-- Save (or move to the signed-in user) this device's push subscription
create or replace function public.staff_push_save(p_endpoint text, p_p256dh text, p_auth text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare s record;
begin
  select st.user_id, st.full_name, st.role into s
    from public.staff st where st.user_id = auth.uid() and st.active;
  if not found then raise exception 'not_staff' using errcode = '42501'; end if;

  -- Only real browser push services are accepted (the server will POST to this address)
  if p_endpoint is null or char_length(p_endpoint) > 2000
     or p_endpoint !~ '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9.-]+\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)/'
     or coalesce(p_p256dh, '') = '' or char_length(p_p256dh) > 200
     or coalesce(p_auth, '') = ''   or char_length(p_auth) > 100 then
    raise exception 'invalid_subscription' using errcode = '22023';
  end if;

  insert into public.staff_push_subscriptions (user_id, staff_name, endpoint, p256dh, auth, updated_at)
  values (s.user_id, s.full_name, p_endpoint, p_p256dh, p_auth, now())
  on conflict (endpoint) do update
    set user_id = excluded.user_id, staff_name = excluded.staff_name,
        p256dh = excluded.p256dh, auth = excluded.auth, updated_at = now();

  return jsonb_build_object('ok', true, 'role', s.role);
end $$;

-- Remove this device (used on Sign Out)
create or replace function public.staff_push_remove(p_endpoint text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare n int;
begin
  if auth.uid() is null then raise exception 'not_staff' using errcode = '42501'; end if;
  delete from public.staff_push_subscriptions where endpoint = p_endpoint and user_id = auth.uid();
  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'removed', n);
end $$;

revoke all on function public.staff_push_save(text, text, text) from public, anon;
revoke all on function public.staff_push_remove(text)           from public, anon;
grant execute on function public.staff_push_save(text, text, text) to authenticated;
grant execute on function public.staff_push_remove(text)           to authenticated;

-- ------------------------------------------------------------------------------------
-- OPTIONAL: the same trigger as the dashboard "Database Webhook", written as SQL.
-- Use EITHER this OR the webhook from PUSH_SETUP.md, never both (you would get 2 alerts).
-- 1) Store the secret once:  select vault.create_secret('YOUR_WEBHOOK_SECRET', 'push_webhook_secret');
-- 2) Uncomment and run:
--
-- create extension if not exists pg_net with schema extensions;
-- create or replace function public.tw_push_new_order() returns trigger
-- language plpgsql security definer set search_path = '' as $f$
-- begin
--   begin
--     perform net.http_post(
--       url := 'https://gxcqhcykdrrasxhfzmaa.supabase.co/functions/v1/notify-new-order',
--       headers := jsonb_build_object('Content-Type', 'application/json',
--         'x-webhook-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'push_webhook_secret')),
--       body := jsonb_build_object('type', 'INSERT', 'table', 'delivery_orders', 'record', to_jsonb(new)),
--       timeout_milliseconds := 5000);
--   exception when others then null;   -- an alert problem must never block a booking
--   end;
--   return new;
-- end $f$;
-- drop trigger if exists tw_push_new_order on public.delivery_orders;
-- create trigger tw_push_new_order after insert on public.delivery_orders
--   for each row execute function public.tw_push_new_order();
