-- Directions per meeting (owner, 7 Dec 2026): how to get inside once there, and a navigation link that overrides the
-- one built from the address. Additive only; safe to run more than once.
--
--   events.arrival_notes  free text up to 600, shown on the public registration page, the meeting details and the
--                         personal link, under the Waze and Google Maps buttons
--   events.maps_url       an https link (Waze or Google Maps) to the exact point; the buttons use it instead of the address
--
-- private.event_public() is the definition from 20261106003000_companion_and_service.sql plus the two fields.

alter table public.events add column if not exists arrival_notes text;
alter table public.events add column if not exists maps_url text;
do $$ begin
  alter table public.events add constraint events_arrival_notes_check check (char_length(arrival_notes) <= 600);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.events add constraint events_maps_url_check check (
    maps_url is null or (char_length(maps_url) <= 500
      and maps_url ~* '^https://[a-z0-9.-]+\.[a-z]{2,}(:[0-9]{1,5})?([/?#][^[:space:]<>"'']*)?$'));
exception when duplicate_object then null; end $$;

create or replace function private.event_public(p_event_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'code', e.public_code,
    'title', e.title,
    'type', e.type,
    'starts_at', e.starts_at,
    'ends_at', e.ends_at,
    'location', coalesce(e.location, si.address, si.name),
    'site_name', si.name,
    'description', e.description,
    'activity_name', e.activity_name,
    'instructor_name', case when i.status = 'approved' then i.full_name end,
    'speaker_name', case when s.status = 'approved' then s.full_name end,
    'speaker_bio', case when s.status = 'approved' then s.bio_line end,
    'lecture_topic', coalesce(e.lecture_topic, case when s.status = 'approved' then s.topic end),
    'lecture_description', e.lecture_description,
    'people', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'role', p.role,
               'name', p.full_name,
               'label', p.role_label,
               'line', p.bio_line,
               'about', p.about,
               'photo_path', p.photo_path) order by p.ord), '[]'::jsonb)
      from (
        select 1 as ord, 'instructor' as role, i.full_name, i.role_label, i.bio_line, i.about, i.photo_path
        where i.status = 'approved'
        union all
        select 2, 'speaker', s.full_name, s.role_label, s.bio_line, s.about, s.photo_path
        where s.status = 'approved'
      ) p),
    'status', e.status,
    'registration_open', e.status = 'open' and now() < coalesce(e.registration_closes_at, e.starts_at),
    'is_full', e.capacity is not null and (c.registered >= e.capacity or c.waiting > 0),
    'spots_left', case when e.capacity is not null and c.waiting > 0 then 0
                       when e.capacity is not null and e.capacity - c.registered <= 10 then greatest(e.capacity - c.registered, 0) end,
    'waitlist_enabled', e.waitlist_enabled,
    'price', case when e.price > 0 then e.price end,
    'payment_url', case when e.price > 0 then e.payment_url end,
    'pair_payment_url', case when e.price > 0 and e.payment_url is not null then e.pair_payment_url end,
    'payment_note', case when e.price > 0 then e.payment_note end,
    'arrival_notes', e.arrival_notes,
    'maps_url', e.maps_url
  )
  from public.events e
  join public.sites si on si.id = e.site_id
  left join public.speakers s on s.id = e.speaker_id
  left join public.speakers i on i.id = e.instructor_id
  cross join lateral (
    select count(*) filter (where r.status = 'registered')::int as registered,
           count(*) filter (where r.status = 'waitlisted')::int as waiting
    from public.registrations r where r.event_id = e.id
  ) c
  where e.id = p_event_id
$$;

revoke execute on function private.event_public(uuid) from public, anon, authenticated;
