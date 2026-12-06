-- Registration form, Itai's requests (6 Dec 2026), approved by the owner. Additive only: new columns, new trigger, and
-- new versions of existing functions with the same signatures (the earlier behaviour is kept for every existing call).
--
--   participants.service_unit   "איפה שירתת?": optional free text (up to 80), from the public form
--   events.pair_payment_url     the provider's payment link for two people (the price × 2). The form offers "מגיע עם
--                               בן או בת זוג / עם חבר או חברה" only when the meeting has one.
--   registrations.companion_of  the companion's registration points at the registration that brought them (the
--   registrations.companion_relation  'partner' | 'friend'). It is an ordinary registration of its own participant:
--                               it takes a place, appears at the door and in the lists, and can be paid on its own.
--
-- The pay guarantee holds (20261106002800_pay_guarantee.sql): the companion's row is created with the registrant's status
-- (pending_payment at a paid meeting) and becomes 'registered' only through a recorded payment. One payment of at least
-- price × (1 + companions) on the registrant's phone settles both (private.mark_paid_by_provider). Cancelling the
-- registrant cancels the companion (trigger registrations_companion_cancel).
--
-- Safe to run more than once.

-- ───────────── columns ─────────────

alter table public.participants add column if not exists service_unit text;
do $$ begin
  alter table public.participants add constraint participants_service_unit_check check (char_length(service_unit) <= 80);
exception when duplicate_object then null; end $$;

alter table public.events add column if not exists pair_payment_url text;
do $$ begin
  alter table public.events add constraint events_pair_payment_url_check check (
    pair_payment_url is null or (char_length(pair_payment_url) <= 500
      and pair_payment_url ~* '^https://[a-z0-9.-]+\.[a-z]{2,}(:[0-9]{1,5})?([/?#][^[:space:]<>"'']*)?$'));
exception when duplicate_object then null; end $$;

alter table public.registrations add column if not exists companion_of uuid references public.registrations(id) on delete set null;
alter table public.registrations add column if not exists companion_relation text;
do $$ begin
  alter table public.registrations add constraint registrations_companion_relation_check check (
    companion_relation is null or companion_relation in ('partner', 'friend'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.registrations add constraint registrations_companion_not_self check (companion_of is distinct from id);
exception when duplicate_object then null; end $$;
create index if not exists registrations_companion_idx on public.registrations (companion_of) where companion_of is not null;

-- ───────────── the public meeting: the pair link ─────────────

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
    'payment_note', case when e.price > 0 then e.payment_note end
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

-- ───────────── registration ─────────────

-- The registrant's live companions (not cancelled), oldest first.
create or replace function private.active_companions(p_reg_id uuid)
returns setof public.registrations language sql stable security definer set search_path = '' as $$
  select * from public.registrations where companion_of = p_reg_id and status <> 'cancelled' order by registered_at, id
$$;

-- The companion of a public registration, created or brought up to date with the registrant's status. Raises
-- invalid_companion_name / invalid_companion_phone / companion_same_phone / companion_already_registered.
create or replace function private.register_companion(p_reg public.registrations, p_c jsonb, p_registrant public.participants)
returns uuid language plpgsql volatile security definer set search_path = '' as $$
declare
  r private.person_input;
  v_relation text := case p_c ->> 'relation' when 'partner' then 'partner' when 'friend' then 'friend' end;
  v_pid uuid;
  v_new boolean;
  v_existing public.registrations;
  v_id uuid;
begin
  if v_relation is null then
    raise exception 'invalid_companion' using errcode = 'P0001';
  end if;
  r.full_name := private.clean_text(p_c ->> 'full_name', 80);
  if r.full_name is null or char_length(r.full_name) < 2 or r.full_name ~ '[0-9<>@/\\{}=;]' or r.full_name ~* 'https?:|www\.' then
    raise exception 'invalid_companion_name' using errcode = 'P0001';
  end if;
  r.phone := private.normalize_phone(p_c ->> 'phone');
  if r.phone is null then
    raise exception 'invalid_companion_phone' using errcode = 'P0001';
  end if;
  if r.phone = p_registrant.phone then
    raise exception 'companion_same_phone' using errcode = 'P0001';
  end if;
  perform private.rate_limit('reg-phone:' || private.sha(r.phone), 8, 3600);
  r.source_id := p_reg.how_heard_source_id;
  r.consent := false;
  r.photo_opt_out := false;
  select x.participant_id, x.is_new into v_pid, v_new
  from private.upsert_participant(r, 'registration', p_registrant.id, null) x;

  select * into v_existing from public.registrations where event_id = p_reg.event_id and participant_id = v_pid for update;
  if found then
    -- already coming on their own (or with someone else): their registration is theirs, never taken over
    if v_existing.status <> 'cancelled' and v_existing.companion_of is distinct from p_reg.id then
      raise exception 'companion_already_registered' using errcode = 'P0001';
    end if;
    perform set_config('app.trusted', 'on', true);
    update public.registrations set
      status = p_reg.status, registered_at = now(), attendance = 'unknown',
      cancelled_at = null, cancelled_by = null, cancel_reason = null,
      companion_of = p_reg.id, companion_relation = v_relation,
      submitted_name = case when v_new or private.same_name((select full_name from public.participants where id = v_pid), r.full_name) then null else r.full_name end,
      how_heard_source_id = p_reg.how_heard_source_id,
      referrer_participant_id = p_registrant.id
    where id = v_existing.id;
    perform set_config('app.trusted', '', true);
    v_id := v_existing.id;
  else
    insert into public.registrations (event_id, participant_id, status, how_heard_source_id, referrer_participant_id,
                                      submitted_name, created_via, companion_of, companion_relation)
    values (p_reg.event_id, v_pid, p_reg.status, p_reg.how_heard_source_id, p_registrant.id,
            case when v_new or private.same_name((select full_name from public.participants where id = v_pid), r.full_name) then null else r.full_name end,
            'public_form', p_reg.id, v_relation)
    returning id into v_id;
  end if;
  return v_id;
end $$;

create or replace function public.public_register(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare
  v_event public.events;
  v_settings public.settings;
  r private.person_input;
  v_part public.participants;
  v_pid uuid;
  v_is_new boolean;
  v_existing public.registrations;
  v_has_existing boolean;
  v_reg_id uuid;
  v_reg public.registrations;
  v_link_id uuid;
  v_ref_id uuid;
  v_ref_name text;
  v_token text;
  v_keep_token boolean := false;
  v_registered int;
  v_status text;
  v_proven boolean;
  v_pay_first boolean;
  v_service text := private.clean_text(p ->> 'service_unit', 80);
  v_companion jsonb := case when jsonb_typeof(p -> 'companion') = 'object' then p -> 'companion' end;
  v_party int;
  v_companion_id uuid;
begin
  if coalesce(p ->> 'website', '') <> '' then
    -- honeypot field filled: answer like a success, store nothing
    return jsonb_build_object('status', 'registered', 'first_name', private.first_name(p ->> 'full_name'));
  end if;
  perform private.rate_limit('reg-ip:' || private.client_key(), 20, 3600);

  select * into v_event from public.events where public_code = lower(btrim(coalesce(p ->> 'event', ''))) for update;
  if not found or v_event.status = 'draft' then
    raise exception 'event_not_found' using errcode = 'P0001';
  end if;
  if v_event.status = 'cancelled' then
    raise exception 'event_cancelled' using errcode = 'P0001';
  end if;
  if v_event.status in ('closed', 'completed') or now() >= coalesce(v_event.registration_closes_at, v_event.starts_at) then
    raise exception 'registration_closed' using errcode = 'P0001';
  end if;
  -- a fee with a payment link: the registration is complete only once it is paid
  v_pay_first := coalesce(v_event.price, 0) > 0;
  -- a companion only where the meeting offers it (a payment link for two)
  if v_companion is not null and (not v_pay_first or v_event.payment_url is null or v_event.pair_payment_url is null) then
    raise exception 'companion_unavailable' using errcode = 'P0001';
  end if;
  v_party := case when v_companion is null then 1 else 2 end;

  r := private.parse_person(p, true);
  perform private.rate_limit('reg-phone:' || private.sha(r.phone), 8, 3600);
  -- ceiling per event against scripted floods from many addresses (honeypot + per-IP limit catch the rest)
  perform private.rate_limit('reg-event:' || v_event.id, 150, 3600);
  if v_service is not null and v_service ~ '[<>{}=;]' then
    raise exception 'invalid_service_unit' using errcode = 'P0001';
  end if;

  select s.* into v_settings from public.settings s;
  perform set_config('app.consent_source', 'registration_form', true);
  perform set_config('app.consent_version', v_settings.consent_text_version, true);

  select x.link_id, x.referrer_id, x.referrer_name into v_link_id, v_ref_id, v_ref_name
  from private.resolve_referrer(p ->> 'ref', case when r.source_is_friend then r.referrer_text end, r.phone) x;

  select x.participant_id, x.is_new into v_pid, v_is_new
  from private.upsert_participant(r, 'registration', v_ref_id, v_ref_name) x;
  select * into v_part from public.participants where id = v_pid;
  -- a new person, or the name on the card: only then does the answer carry anything of the card (invite code, device)
  v_proven := v_is_new or private.same_name(v_part.full_name, r.full_name);
  -- where they served: the card's own answer is replaced only by the same person; anyone else only fills a blank
  if v_service is not null and (v_proven or v_part.service_unit is null) then
    update public.participants set service_unit = v_service where id = v_part.id;
  end if;

  select * into v_existing from public.registrations where event_id = v_event.id and participant_id = v_part.id for update;
  v_has_existing := found;
  -- answers echo only what the visitor typed: knowing a phone number must not reveal the stored name
  if v_has_existing and v_existing.status in ('registered', 'waitlisted', 'pending_payment')
     and private.first_name(lower(r.full_name)) <> private.first_name(lower(v_part.full_name)) then
    return jsonb_build_object('status', 'phone_in_use', 'first_name', private.first_name(r.full_name), 'event', private.event_public(v_event.id));
  end if;
  if v_has_existing and v_existing.status = 'registered' then
    return jsonb_build_object('status', 'already_registered', 'first_name', private.first_name(r.full_name),
                              'event', private.event_public(v_event.id));
  end if;
  if v_has_existing and v_existing.status = 'waitlisted' then
    return jsonb_build_object('status', 'already_waitlisted', 'first_name', private.first_name(r.full_name),
                              'waitlist_position', private.waitlist_position(v_existing.id),
                              'event', private.event_public(v_event.id));
  end if;
  -- Still waiting for the payment, and the page did not send this registration's own personal link: answer "pay" without
  -- touching the row or issuing a new link. Knowing someone's phone and name must never take over their registration
  -- (a new link would cut off theirs and let the caller cancel it). The real person can still pay: the payment is matched
  -- by phone and confirms the registration; the personal link they already have keeps working.
  if v_has_existing and v_existing.status = 'pending_payment'
     and (char_length(coalesce(p ->> 'token', '')) not between 20 and 100
          or v_existing.manage_token_hash is distinct from private.token_hash(p ->> 'token')) then
    return jsonb_build_object('status', 'pending_payment', 'first_name', private.first_name(r.full_name),
                              'token', null, 'party_size', 1 + (select count(*) from private.active_companions(v_existing.id)),
                              'event', private.event_public(v_event.id));
  end if;

  -- a pending registration holds no place, so it is not counted here; a pair needs two places
  select count(*) into v_registered from public.registrations where event_id = v_event.id and status = 'registered';
  if v_event.capacity is not null and (v_registered + v_party > v_event.capacity
       or exists (select 1 from public.registrations w where w.event_id = v_event.id and w.status = 'waitlisted')) then
    if not v_event.waitlist_enabled then
      raise exception 'event_full' using errcode = 'P0001';
    end if;
    v_status := 'waitlisted';
  else
    v_status := case when v_pay_first and not (v_has_existing and private.payment_settled(v_existing.payment_status))
                     then 'pending_payment' else 'registered' end;
  end if;
  -- a pair is settled together: a registrant whose earlier payment covers only one waits for the pair's payment
  if v_companion is not null and v_status = 'registered' then
    v_status := 'pending_payment';
  end if;

  -- the same person again while it is still unpaid, from the same page: the same personal link
  if v_has_existing and v_existing.status = 'pending_payment' and char_length(coalesce(p ->> 'token', '')) between 20 and 100
     and v_existing.manage_token_hash = private.token_hash(p ->> 'token') then
    v_token := p ->> 'token';
    v_keep_token := true;
  else
    v_token := private.new_token();
  end if;
  if v_has_existing then
    -- previously cancelled, or still waiting for the payment: register again (trusted: a new place in the queue)
    perform set_config('app.trusted', 'on', true);
    update public.registrations set
      status = v_status, registered_at = now(), attendance = 'unknown',
      cancelled_at = null, cancelled_by = null, cancel_reason = null,
      submitted_name = case when v_proven then null else r.full_name end,
      how_heard_source_id = r.source_id, how_heard_detail = r.source_detail,
      referrer_participant_id = coalesce(v_ref_id, referrer_participant_id),
      referrer_name = coalesce(v_ref_name, referrer_name),
      referral_link_id = coalesce(v_link_id, referral_link_id)
    where id = v_existing.id;
    perform set_config('app.trusted', '', true);
    if not v_keep_token then
      perform private.set_registration_token(v_existing.id, v_token);
    end if;
    v_reg_id := v_existing.id;
  else
    insert into public.registrations (
      event_id, participant_id, status, how_heard_source_id, how_heard_detail,
      referrer_participant_id, referrer_name, referral_link_id,
      utm_source, utm_medium, utm_campaign, submitted_name, manage_token_hash, created_via)
    values (
      v_event.id, v_part.id, v_status, r.source_id, r.source_detail,
      v_ref_id, v_ref_name, v_link_id,
      private.clean_text(p -> 'utm' ->> 'source', 100), private.clean_text(p -> 'utm' ->> 'medium', 100),
      private.clean_text(p -> 'utm' ->> 'campaign', 100),
      case when not v_proven then r.full_name end,
      private.token_hash(v_token), 'public_form')
    returning id into v_reg_id;
  end if;

  -- the companion: created or renewed with the same status; a companion dropped from a renewed form is cancelled
  select * into v_reg from public.registrations where id = v_reg_id;
  if v_companion is not null then
    v_companion_id := private.register_companion(v_reg, v_companion, v_part);
  end if;
  update public.registrations set status = 'cancelled', cancelled_at = now(), cancelled_by = 'participant',
         cancel_reason = 'ההרשמה עודכנה בלי מלווה'
  where companion_of = v_reg_id and status <> 'cancelled' and attendance <> 'attended' and id is distinct from v_companion_id;

  return jsonb_build_object(
    'status', v_status,
    'first_name', private.first_name(r.full_name),
    'token', v_token,
    'invite_code', case when v_proven then v_part.referral_code end,
    'waitlist_position', case when v_status = 'waitlisted' then private.waitlist_position(v_reg_id) end,
    'party_size', v_party,
    'companion_first_name', case when v_companion is not null then private.first_name(v_companion ->> 'full_name') end,
    'event', private.event_public(v_event.id));
end $function$;

-- ───────────── the personal link: how many the payment covers ─────────────

create or replace function public.public_registration(p_token text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_reg public.registrations;
  v_event public.events;
  v_part public.participants;
  v_fb public.feedback;
  v_days int;
  v_pending boolean;
  v_companions int;
begin
  v_reg := private.registration_by_token(p_token);
  if v_reg.id is null then
    raise exception 'token_invalid' using errcode = 'P0001';
  end if;
  select * into v_event from public.events where id = v_reg.event_id;
  select * into v_part from public.participants where id = v_reg.participant_id;
  select * into v_fb from public.feedback where registration_id = v_reg.id;
  select feedback_days into v_days from public.settings;
  select count(*) into v_companions from private.active_companions(v_reg.id);
  v_pending := v_reg.status = 'pending_payment' and v_part.anonymized_at is null;
  return jsonb_build_object(
    'status', v_reg.status,
    'attendance', v_reg.attendance,
    'first_name', private.registrant_first_name(v_reg),
    'invite_code', case when v_reg.submitted_name is null then v_part.referral_code end,
    'waitlist_position', case when v_reg.status = 'waitlisted' then private.waitlist_position(v_reg.id) end,
    'can_cancel', v_reg.status <> 'cancelled' and v_reg.attendance <> 'attended' and now() < v_event.starts_at
                  and v_event.status not in ('cancelled', 'completed'),
    'feedback_open', now() >= v_event.starts_at and now() <= v_event.ends_at + make_interval(days => v_days) and v_event.status <> 'cancelled',
    'feedback_given', v_fb.id is not null,
    'payment_status', v_reg.payment_status,
    'party_size', 1 + v_companions,
    'full_name', case when v_pending then coalesce(v_reg.submitted_name, v_part.full_name) end,
    'phone', case when v_pending then v_part.phone end,
    'event', private.event_public(v_event.id));
end $$;

-- ───────────── the payment settles the pair ─────────────

-- One payment of at least price × (1 + live companions) marks the registrant and each companion still owing paid (the
-- amount split: the price for each companion, the rest on the registrant), and places them. A smaller payment settles
-- the registrant only; the companion keeps owing (the team sees it in the lists).
create or replace function private.mark_paid_by_provider(p_registration_id uuid, p_amount numeric, p_ref text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_reg public.registrations;
  v_ref text := private.clean_text(p_ref, 100);
  v_out jsonb;
  v_price numeric;
  v_owing int;
  v_c public.registrations;
  v_amount numeric := round(p_amount, 2);
begin
  if p_amount is null or p_amount <= 0 or p_amount > 100000 then
    raise exception 'invalid_amount' using errcode = 'P0001';
  end if;
  if v_ref is null then
    raise exception 'invalid_ref' using errcode = 'P0001';
  end if;
  v_reg := private.lock_registration(p_registration_id);
  if v_reg.id is null then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if v_reg.payment_status = 'paid' then
    return jsonb_build_object('registration_id', v_reg.id, 'payment_status', 'paid', 'already', true,
                              'same_ref', v_reg.payment_ref is not distinct from v_ref, 'status', v_reg.status);
  end if;
  select price into v_price from public.events where id = v_reg.event_id;
  select count(*) into v_owing from private.active_companions(v_reg.id) c where not private.payment_settled(c.payment_status);
  if coalesce(v_price, 0) > 0 and v_owing > 0 and v_amount >= v_price * (1 + v_owing) then
    v_out := private.write_payment(v_reg.id, 'paid', v_amount - v_price * v_owing, now(), 'card', v_ref);
    v_out := v_out || jsonb_build_object('status', private.place_paid_registration(v_reg.id));
    for v_c in select * from private.active_companions(v_reg.id) loop
      if not private.payment_settled(v_c.payment_status) then
        perform private.write_payment(v_c.id, 'paid', v_price, now(), 'card', v_ref);
        perform private.place_paid_registration(v_c.id);
      end if;
    end loop;
    return v_out || jsonb_build_object('companions_paid', v_owing);
  end if;
  v_out := private.write_payment(v_reg.id, 'paid', v_amount, now(), 'card', v_ref);
  return v_out || jsonb_build_object('status', private.place_paid_registration(v_reg.id));
end $$;

-- ───────────── cancelling the registrant cancels the companion ─────────────

create or replace function private.cancel_companions()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.registrations
  set status = 'cancelled', cancelled_at = coalesce(new.cancelled_at, now()), cancelled_by = new.cancelled_by,
      cancel_reason = 'בוטל יחד עם ההרשמה שהביאה אותו'
  where companion_of = new.id and status <> 'cancelled' and attendance <> 'attended';
  return null;
end $$;

drop trigger if exists registrations_companion_cancel on public.registrations;
create trigger registrations_companion_cancel
  after update of status on public.registrations
  for each row when (new.status = 'cancelled' and old.status is distinct from 'cancelled')
  execute function private.cancel_companions();

-- ───────────── erasure clears the new detail too ─────────────

-- admin_anonymize_participant() blanks every personal column it knows; service_unit is newer, so it is cleared here
-- whenever a card is anonymized (whatever function does it).
create or replace function private.participants_clear_service()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.service_unit := null;
  return new;
end $$;

drop trigger if exists participants_clear_service on public.participants;
create trigger participants_clear_service
  before update on public.participants
  for each row when (new.anonymized_at is not null and old.anonymized_at is null)
  execute function private.participants_clear_service();

-- ───────────── grants ─────────────

revoke execute on function private.active_companions(uuid) from public, anon, authenticated;
revoke execute on function private.register_companion(public.registrations, jsonb, public.participants) from public, anon, authenticated;
revoke execute on function private.cancel_companions() from public, anon, authenticated;
revoke execute on function private.participants_clear_service() from public, anon, authenticated;
revoke execute on function private.mark_paid_by_provider(uuid, numeric, text) from public, anon, authenticated;
grant execute on function private.mark_paid_by_provider(uuid, numeric, text) to service_role;
revoke execute on function private.event_public(uuid) from public, anon, authenticated;
revoke execute on function public.public_register(jsonb) from public;
grant execute on function public.public_register(jsonb) to anon, authenticated;
revoke execute on function public.public_registration(text) from public;
grant execute on function public.public_registration(text) to anon, authenticated;
