-- Self-check of 20261106003000_companion_and_service.sql, run INSIDE a transaction that is rolled back (it changes a
-- real meeting and creates test people): begin; \i the migration; \i this file; select * from zz_check; rollback;
create temp table zz_check (step int, what text, ok boolean, detail text) on commit drop;
do $$
declare
  v_ev public.events;
  v_res jsonb;
  v_tok text;
  v_reg public.registrations;
  v_comp public.registrations;
  v_pay jsonb;
  v_n int;
  v_ok6 boolean := false;
  v_d6 text;
begin
  -- a meeting to try it on: the latest priced one, opened again for the test (rolled back)
  select * into v_ev from public.events where price > 0 and payment_url is not null order by starts_at desc limit 1;
  update public.events set status = 'open', starts_at = now() + interval '3 days', ends_at = now() + interval '3 days 2 hours',
         registration_closes_at = null, capacity = 500, pair_payment_url = 'https://yeshlee.co.il/payment/test-pair'
  where id = v_ev.id;

  -- 1. pair registration
  v_res := public.public_register(jsonb_build_object('event', v_ev.public_code, 'full_name', 'בדיקה רושם', 'phone', '0521110001',
           'city', 'מודיעין', 'age', '30', 'source', (select key from public.acquisition_sources where is_active limit 1),
           'service_unit', 'גולני', 'website', '',
           'companion', jsonb_build_object('relation', 'partner', 'full_name', 'בדיקה מלווה', 'phone', '0521110002')));
  insert into zz_check values (1, 'pair registers pending, party 2', v_res->>'status' = 'pending_payment' and (v_res->>'party_size')::int = 2, v_res::text);
  v_tok := v_res->>'token';
  select r.* into v_reg from public.registrations r join public.participants p on p.id = r.participant_id where p.phone = '+972521110001' and r.event_id = v_ev.id;
  select r.* into v_comp from public.registrations r join public.participants p on p.id = r.participant_id where p.phone = '+972521110002' and r.event_id = v_ev.id;
  insert into zz_check values (2, 'companion row linked, pending, owes', v_comp.companion_of = v_reg.id and v_comp.status = 'pending_payment' and v_comp.payment_status = 'pending' and v_comp.companion_relation = 'partner', row_to_json(v_comp)::text);
  insert into zz_check values (3, 'service_unit saved', (select service_unit from public.participants where id = v_reg.participant_id) = 'גולני', null);
  insert into zz_check values (4, 'personal link says party 2', (public.public_registration(v_tok)->>'party_size')::int = 2, null);
  insert into zz_check values (5, 'event json has pair link', (private.event_public(v_ev.id)->>'pair_payment_url') is not null, null);

  -- 2. a single payment (price) settles only the registrant
  begin
    v_pay := private.yesh_payment(jsonb_build_object('doc_number', 'zz-single-1', 'doc_type', 'req', 'amount', v_ev.price, 'phone', '0521110001'));
    select * into v_reg from public.registrations where id = v_reg.id;
    select * into v_comp from public.registrations where id = v_comp.id;
    v_ok6 := v_reg.payment_status = 'paid' and v_comp.status = 'pending_payment';
    v_d6 := v_pay::text;
    raise exception 'zz_rollback_inner';
  exception when others then
    if sqlerrm <> 'zz_rollback_inner' then v_d6 := sqlerrm; end if;
  end;
  insert into zz_check values (6, 'single payment: registrant paid, companion still owes', v_ok6, v_d6);
  select * into v_reg from public.registrations where id = v_reg.id;
  select * into v_comp from public.registrations where id = v_comp.id;

  -- 3. the pair payment (price × 2) settles both
  v_pay := private.yesh_payment(jsonb_build_object('doc_number', 'zz-pair-1', 'doc_type', 'req', 'amount', v_ev.price * 2, 'phone', '0521110001'));
  select * into v_reg from public.registrations where id = v_reg.id;
  select * into v_comp from public.registrations where id = v_comp.id;
  insert into zz_check values (7, 'pair payment: both registered and paid, amounts split',
    v_reg.status = 'registered' and v_comp.status = 'registered' and v_reg.payment_status = 'paid' and v_comp.payment_status = 'paid'
    and v_reg.paid_amount + v_comp.paid_amount = v_ev.price * 2, v_pay::text || ' ' || v_reg.paid_amount || '+' || v_comp.paid_amount);

  -- 4. cancelling the registrant cancels the companion
  perform public.public_cancel(v_tok, null);
  select * into v_comp from public.registrations where id = v_comp.id;
  insert into zz_check values (8, 'cancel cascades to companion', v_comp.status = 'cancelled', v_comp.cancel_reason);

  -- 5. same phone for both is refused; no pair link refuses a companion
  begin
    perform public.public_register(jsonb_build_object('event', v_ev.public_code, 'full_name', 'בדיקה שלישי', 'phone', '0521110003',
           'city', 'מודיעין', 'age', '30', 'source', (select key from public.acquisition_sources where is_active limit 1), 'website', '',
           'companion', jsonb_build_object('relation', 'friend', 'full_name', 'בדיקה שלישי', 'phone', '0521110003')));
    insert into zz_check values (9, 'same phone refused', false, 'accepted');
  exception when others then insert into zz_check values (9, 'same phone refused', sqlerrm = 'companion_same_phone', sqlerrm); end;
  update public.events set pair_payment_url = null where id = v_ev.id;
  begin
    perform public.public_register(jsonb_build_object('event', v_ev.public_code, 'full_name', 'בדיקה רביעי', 'phone', '0521110004',
           'city', 'מודיעין', 'age', '30', 'source', (select key from public.acquisition_sources where is_active limit 1), 'website', '',
           'companion', jsonb_build_object('relation', 'friend', 'full_name', 'בדיקה חמישי', 'phone', '0521110005')));
    insert into zz_check values (10, 'no pair link refuses companion', false, 'accepted');
  exception when others then insert into zz_check values (10, 'no pair link refuses companion', sqlerrm = 'companion_unavailable', sqlerrm); end;

  -- 6. a single registration still works as before
  v_res := public.public_register(jsonb_build_object('event', v_ev.public_code, 'full_name', 'בדיקה יחיד', 'phone', '0521110006',
           'city', 'מודיעין', 'age', '30', 'source', (select key from public.acquisition_sources where is_active limit 1), 'website', ''));
  insert into zz_check values (11, 'single still pending, party 1', v_res->>'status' = 'pending_payment' and (v_res->>'party_size')::int = 1, v_res::text);
  -- the pay guarantee: a companion cannot be confirmed without payment
  begin
    update public.registrations r set status = 'registered' from public.participants p
    where p.id = r.participant_id and p.phone = '+972521110006' and r.event_id = v_ev.id;
    insert into zz_check values (12, 'guard blocks unpaid confirm', false, 'no error');
  exception when others then insert into zz_check values (12, 'guard blocks unpaid confirm', sqlerrm = 'payment_required', sqlerrm); end;
  select count(*) into v_n from public.registrations where companion_of is not null and created_at < now() - interval '1 minute';
  insert into zz_check values (13, 'no pre-existing companion rows touched', v_n = 0, v_n::text);
  -- 7. erasure clears where they served
  update public.participants set full_name = null, phone = null, anonymized_at = now() where phone = '+972521110001';
  insert into zz_check values (14, 'anonymize clears service_unit',
    (select service_unit from public.participants where id = v_reg.participant_id) is null, null);
end $$;
