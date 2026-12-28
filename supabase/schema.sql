-- Run once in a new Supabase project for the Wash Now slot scheduler.
create table if not exists public.washnow_bookings (
  id uuid primary key default gen_random_uuid(),
  booking_date date not null,
  vehicle_id text not null default 'washnow-vehicle-1',
  start_time time not null,
  end_time time not null,
  customer_name text not null,
  wash_type text not null,
  status text not null default 'booked' check (status in ('booked','cancelled')),
  created_at timestamptz not null default now(),
  check (start_time >= time '08:00' and end_time <= time '20:00' and end_time > start_time),
  check (extract(epoch from (end_time - start_time)) in (3600, 7200))
);
create index if not exists washnow_bookings_day_vehicle_time_idx on public.washnow_bookings (booking_date, vehicle_id, start_time) where status = 'booked';

alter table public.washnow_bookings enable row level security;
drop policy if exists "signed-in staff can read bookings" on public.washnow_bookings;
create policy "signed-in staff can read bookings" on public.washnow_bookings for select to authenticated using (true);
grant select on public.washnow_bookings to authenticated;

-- Serialize requests and reject overlapping bookings for the same vehicle.
-- vehicle_id is already part of the model so vehicle selection can be added later.
create or replace function public.create_washnow_booking(booking jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  new_id uuid;
  d date := (booking->>'booking_date')::date;
  v text := coalesce(nullif(booking->>'vehicle_id',''), 'washnow-vehicle-1');
  t time := (booking->>'start_time')::time;
  e time := (booking->>'end_time')::time;
  overlap_count integer;
begin
  if auth.uid() is null then raise exception 'Staff sign-in is required.'; end if;
  if t < time '08:00' or e > time '20:00' or e <= t then raise exception 'Choose a time between 8:00 AM and 8:00 PM.'; end if;
  if extract(epoch from (e - t)) not in (3600, 7200) then raise exception 'Bookings must be one or two hours.'; end if;
  if nullif(trim(booking->>'customer_name'),'') is null then raise exception 'Customer name is required.'; end if;
  if nullif(trim(booking->>'wash_type'),'') is null then raise exception 'Wash type is required.'; end if;
  perform pg_advisory_xact_lock(hashtext(d::text || ':' || v));
  select count(*) into overlap_count from washnow_bookings b
   where b.booking_date = d and b.vehicle_id = v and b.status = 'booked'
     and b.start_time < e and b.end_time > t;
  if overlap_count > 0 then raise exception 'That slot is already booked. Choose another available slot.'; end if;
  insert into washnow_bookings (booking_date,vehicle_id,start_time,end_time,customer_name,wash_type)
  values (d,v,t,e,trim(booking->>'customer_name'),trim(booking->>'wash_type')) returning id into new_id;
  return new_id;
end;
$$;
revoke all on function public.create_washnow_booking(jsonb) from public;
grant execute on function public.create_washnow_booking(jsonb) to authenticated;

create or replace function public.cancel_washnow_booking(booking_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'Staff sign-in is required.'; end if;
  update washnow_bookings set status = 'cancelled' where id = booking_id and status = 'booked';
  if not found then raise exception 'Booking not found or already cancelled.'; end if;
end;
$$;
revoke all on function public.cancel_washnow_booking(uuid) from public;
grant execute on function public.cancel_washnow_booking(uuid) to authenticated;
