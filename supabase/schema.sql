-- =====================================================================
-- New Bharat Roadways — database schema (Supabase / PostgreSQL)
-- Run this whole file ONCE in Supabase → SQL Editor → New query → Run.
-- Safe to re-run: it uses "if not exists" / "or replace" everywhere.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------
-- 1. Users: allowlist + profiles (2 roles: admin, staff)
-- ---------------------------------------------------------------------
-- Only emails in this list get a profile when they sign up, so a stranger
-- who signs up with the public key gets NO access.
create table if not exists public.staff_allowlist (
  email      text primary key,
  full_name  text not null,
  phone      text,
  role       text not null default 'staff' check (role in ('admin','staff')),
  created_at timestamptz not null default now()
);

create table if not exists public.profiles (
  id         uuid primary key references auth.users(id) on delete cascade,
  email      text unique,
  full_name  text not null,
  phone      text,
  role       text not null default 'staff' check (role in ('admin','staff')),
  branch     text,
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

create or replace function public.my_role() returns text
language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid() and active
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() = 'admin', false)
$$;

create or replace function public.is_staff() returns boolean   -- admin OR staff
language sql stable security definer set search_path = public as $$
  select public.my_role() is not null
$$;

-- New auth user → profile, only if allowlisted
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, full_name, phone, role)
  select new.id, lower(new.email), a.full_name, a.phone, a.role
  from public.staff_allowlist a
  where lower(a.email) = lower(new.email)
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Admin: set any staff password (no service key needed in the browser)
create or replace function public.admin_set_password(p_user uuid, p_password text)
returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  if not public.is_admin() then raise exception 'Only admin can do this'; end if;
  if length(coalesce(p_password,'')) < 6 then raise exception 'Password must be at least 6 characters'; end if;
  update auth.users
     set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')),
         updated_at = now()
   where id = p_user;
end $$;

-- Admin: re-attach a login that already exists (e.g. staff deleted earlier, now re-added)
create or replace function public.admin_attach_user(p_email text, p_name text, p_phone text, p_role text, p_password text)
returns uuid language plpgsql security definer set search_path = public, extensions as $$
declare uid uuid;
begin
  if not public.is_admin() then raise exception 'Only admin can do this'; end if;
  select id into uid from auth.users where lower(email) = lower(p_email);
  if uid is null then raise exception 'No login found for %', p_email; end if;
  insert into public.profiles (id, email, full_name, phone, role, active)
  values (uid, lower(p_email), p_name, p_phone, p_role, true)
  on conflict (id) do update set full_name = excluded.full_name, phone = excluded.phone,
                                 role = excluded.role, active = true;
  if coalesce(p_password,'') <> '' then
    perform public.admin_set_password(uid, p_password);
  end if;
  return uid;
end $$;

-- ---------------------------------------------------------------------
-- 2. Business data
-- ---------------------------------------------------------------------
create table if not exists public.settings (
  key   text primary key,
  value text
);

create table if not exists public.routes (
  id          bigint generated always as identity primary key,
  name        text not null,
  origin      text not null,
  destination text not null,
  stops       text,               -- comma separated, in order
  departure   text,               -- e.g. "Daily 8:00 PM"
  active      boolean not null default true,
  sort        int not null default 0,
  created_at  timestamptz not null default now()
);

create table if not exists public.rates (
  id         bigint generated always as identity primary key,
  route_id   bigint references public.routes(id) on delete cascade,
  item       text not null,        -- e.g. "Carton (up to 20 kg)"
  unit       text not null default 'per piece',
  price      numeric(10,2) not null check (price >= 0),
  active     boolean not null default true,
  updated_at timestamptz not null default now()
);

create or replace function public.new_tracking_id() returns text
language sql volatile as $$
  select 'NBR' || to_char(now() at time zone 'Asia/Kolkata', 'YYMMDD')
         || substr(translate(upper(encode(extensions.gen_random_bytes(9), 'base64')), '+/=0O1I', ''), 1, 4)
$$;

create table if not exists public.shipments (
  id             bigint generated always as identity primary key,
  tracking_id    text not null unique default public.new_tracking_id(),
  challan_no     text,
  route_id       bigint references public.routes(id) on delete set null,
  from_branch    text not null default 'Kolkata',
  to_branch      text not null,
  sender_name    text,
  sender_phone   text,
  receiver_name  text,
  receiver_phone text,
  packages       int not null default 1 check (packages > 0),
  weight_kg      numeric(10,2),
  description    text,
  amount         numeric(10,2),
  payment        text not null default 'to_pay' check (payment in ('paid','to_pay')),
  vehicle_no     text,
  status         text not null default 'booked'
                 check (status in ('booked','loaded','in_transit','reached','delivered','cancelled')),
  created_by     uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists shipments_vehicle_idx on public.shipments (upper(vehicle_no));
create index if not exists shipments_challan_idx on public.shipments (upper(challan_no));
create index if not exists shipments_status_idx  on public.shipments (status);

create table if not exists public.location_updates (
  id          bigint generated always as identity primary key,
  shipment_id bigint not null references public.shipments(id) on delete cascade,
  vehicle_no  text,
  location    text not null,
  status      text check (status in ('booked','loaded','in_transit','reached','delivered','cancelled')),
  note        text,
  created_by  uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now()
);
create index if not exists updates_shipment_idx on public.location_updates (shipment_id, created_at desc);

-- A new location update moves the shipment's status / vehicle forward
create or replace function public.apply_location_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.shipments
     set status     = coalesce(new.status, status),
         vehicle_no = coalesce(nullif(new.vehicle_no,''), vehicle_no),
         updated_at = now()
   where id = new.shipment_id;
  return new;
end $$;

drop trigger if exists on_location_update on public.location_updates;
create trigger on_location_update
  after insert on public.location_updates
  for each row execute function public.apply_location_update();

create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$ begin new.updated_at = now(); return new; end $$;

drop trigger if exists shipments_touch on public.shipments;
create trigger shipments_touch before update on public.shipments
  for each row execute function public.touch_updated_at();
drop trigger if exists rates_touch on public.rates;
create trigger rates_touch before update on public.rates
  for each row execute function public.touch_updated_at();

create table if not exists public.notifications (
  id         bigint generated always as identity primary key,
  title      text not null,
  body       text,
  audience   text not null default 'all' check (audience in ('public','staff','all')),
  active     boolean not null default true,
  expires_at timestamptz,
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

-- Table access for the website roles (RLS below decides which ROWS each one sees)
grant usage on schema public to anon, authenticated;
grant select on public.settings, public.routes, public.rates, public.notifications to anon;
grant select, insert, update, delete on
  public.staff_allowlist, public.profiles, public.settings, public.routes, public.rates,
  public.shipments, public.location_updates, public.notifications to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on function public.is_admin(), public.is_staff(), public.my_role() to anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. Row Level Security (who can read / write what)
-- ---------------------------------------------------------------------
alter table public.staff_allowlist  enable row level security;
alter table public.profiles         enable row level security;
alter table public.settings         enable row level security;
alter table public.routes           enable row level security;
alter table public.rates            enable row level security;
alter table public.shipments        enable row level security;
alter table public.location_updates enable row level security;
alter table public.notifications    enable row level security;

do $$ declare r record; begin
  for r in select policyname, tablename from pg_policies where schemaname = 'public'
           and tablename in ('staff_allowlist','profiles','settings','routes','rates',
                             'shipments','location_updates','notifications')
  loop execute format('drop policy %I on public.%I', r.policyname, r.tablename); end loop;
end $$;

-- allowlist: admin only
create policy allowlist_admin on public.staff_allowlist for all
  using (public.is_admin()) with check (public.is_admin());

-- profiles: everyone logged-in sees own row; staff see names (for "updated by"); admin manages
create policy profiles_read   on public.profiles for select using (id = auth.uid() or public.is_staff());
create policy profiles_insert on public.profiles for insert with check (public.is_admin());
create policy profiles_update on public.profiles for update using (public.is_admin()) with check (public.is_admin());
create policy profiles_delete on public.profiles for delete using (public.is_admin() and id <> auth.uid());

-- settings, routes, rates: public can read, admin writes
create policy settings_read  on public.settings for select using (true);
create policy settings_write on public.settings for all using (public.is_admin()) with check (public.is_admin());
create policy routes_read    on public.routes   for select using (active or public.is_staff());
create policy routes_write   on public.routes   for all using (public.is_admin()) with check (public.is_admin());
create policy rates_read     on public.rates    for select using (active or public.is_staff());
create policy rates_write    on public.rates    for all using (public.is_admin()) with check (public.is_admin());

-- shipments: staff + admin read/add/edit; only admin deletes. Public uses track_shipment() below.
create policy shipments_read   on public.shipments for select using (public.is_staff());
create policy shipments_insert on public.shipments for insert with check (public.is_staff());
create policy shipments_update on public.shipments for update using (public.is_staff()) with check (public.is_staff());
create policy shipments_delete on public.shipments for delete using (public.is_admin());

-- location updates: staff add; staff edit/delete their own; admin everything
create policy updates_read   on public.location_updates for select using (public.is_staff());
create policy updates_insert on public.location_updates for insert with check (public.is_staff());
create policy updates_update on public.location_updates for update
  using (public.is_admin() or (public.is_staff() and created_by = auth.uid()))
  with check (public.is_admin() or (public.is_staff() and created_by = auth.uid()));
create policy updates_delete on public.location_updates for delete
  using (public.is_admin() or (public.is_staff() and created_by = auth.uid()));

-- notifications: public sees active public/all ones; staff see all; admin writes
create policy notif_read on public.notifications for select using (
  public.is_staff()
  or (active and audience in ('public','all') and (expires_at is null or expires_at > now()))
);
create policy notif_write on public.notifications for all using (public.is_admin()) with check (public.is_admin());

-- ---------------------------------------------------------------------
-- 4. Public tracking (customers): only safe fields, one shipment at a time
-- ---------------------------------------------------------------------
create or replace function public.track_shipment(q text) returns json
language plpgsql stable security definer set search_path = public as $$
declare s public.shipments; result json;
begin
  if q is null or length(trim(q)) < 3 then return null; end if;
  select * into s from public.shipments
   where upper(tracking_id) = upper(trim(q)) or upper(challan_no) = upper(trim(q))
   order by created_at desc limit 1;
  if not found then return null; end if;
  select json_build_object(
    'tracking_id', s.tracking_id,
    'challan_no',  s.challan_no,
    'from_branch', s.from_branch,
    'to_branch',   s.to_branch,
    'packages',    s.packages,
    'vehicle_no',  s.vehicle_no,
    'status',      s.status,
    'booked_at',   s.created_at,
    'updated_at',  s.updated_at,
    'receiver',    case when s.receiver_name is null then null
                        else split_part(s.receiver_name, ' ', 1) end,
    'updates', coalesce((
       select json_agg(json_build_object('location', u.location, 'status', u.status,
                                         'note', u.note, 'at', u.created_at)
                       order by u.created_at desc)
       from public.location_updates u where u.shipment_id = s.id), '[]'::json)
  ) into result;
  return result;
end $$;

revoke all on function public.track_shipment(text)            from public;
revoke all on function public.admin_set_password(uuid, text)  from public, anon;
revoke all on function public.admin_attach_user(text,text,text,text,text) from public, anon;
grant execute on function public.track_shipment(text)            to anon, authenticated;
grant execute on function public.admin_set_password(uuid, text)  to authenticated;
grant execute on function public.admin_attach_user(text,text,text,text,text) to authenticated;

-- ---------------------------------------------------------------------
-- 5. Starting data (edit later from the admin panel)
-- ---------------------------------------------------------------------
insert into public.settings (key, value) values
  ('phone_kolkata',    '9331058985'),
  ('phone_balarampur', '9907944937'),
  ('address',          '87, Maharshi Devendra Road, Kolkata (Near Manglik Sadi Bari, Bol Bam Dhaba)'),
  ('branches',         'Purulia, Manbazar, Barabazar, Balarampur, Baghmundi, Jhalda, Roghnathpur')
on conflict (key) do nothing;

insert into public.routes (name, origin, destination, stops, departure, sort)
select 'Kolkata – Baghmundi', 'Kolkata', 'Baghmundi',
       'Purulia, Manbazar, Barabazar, Balarampur, Baghmundi, Jhalda, Roghnathpur', 'Daily', 1
where not exists (select 1 from public.routes);
