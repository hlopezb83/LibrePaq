-- FIN-03, FIN-04 y FIN-06. El cliente puede invocar lc_review sin pasar por la pantalla.
BEGIN;
DO $test$
DECLARE
  owner_id uuid:=gen_random_uuid();
  org uuid:=gen_random_uuid();
  co text:='qa_date_'||org;
  token text:=encode(sha256(convert_to(co,'UTF8')),'hex');
  original uuid:=gen_random_uuid();
  undo uuid:=gen_random_uuid();
  base jsonb:=jsonb_build_object('org',org,'kind','receipt','source',gen_random_uuid());
  payload jsonb:='{"date":"2026-11-10","currency":"MXN","amount":116,"rate":1,"reference":"QA","state":"active"}';
  hdr jsonb:='{"tipo":"INGRESO","fecha":"2026-11-10"}';
  rows_json jsonb:=jsonb_build_array(
    jsonb_build_object('accountId',co||'bank','cargo',116,'abono',0),
    jsonb_build_object('accountId',co||'customer','cargo',0,'abono',116));
  ack jsonb;
  candidate text;
  ev jsonb;
  posted date;
  detail jsonb;
BEGIN
  INSERT INTO auth.users(id,email) VALUES(owner_id,owner_id||'@example.test');
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Prueba de fechas',owner_id);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,owner_id,co,'Prueba de reversión','XEXX010101003','601','64000');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated')::text,true);
  PERFORM public.lc_set_enabled(co,true);
  INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash) VALUES(co,org,'XEXX010101003','2026-11-01',token);
  INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code)
    VALUES(co||'bank',co,'102.01','Banco','ACTIVO','DEUDORA',1,true,'102.01'),
          (co||'customer',co,'105.01','Clientes','ACTIVO','DEUDORA',1,true,'105.01');


  FOR ev IN SELECT v FROM jsonb_array_elements('[
    {"kind":"rep","source":"cobro","data":{"date":"2026-11-13","paymentOn":"2026-11-11"}},
    {"kind":"rep","source":"historico","data":{"date":"2026-11-13"}},
    {"kind":"rep","source":"supplier:pago","data":{"date":"2026-11-11"}},
    {"kind":"accrual_cost","source":"costo","data":{"date":"2026-11-24"}},
    {"kind":"accrual_income","source":"ingreso","data":{"date":"2026-11-24"}}
  ]'::jsonb) v LOOP
    original:=gen_random_uuid();
    ack:=public.lc_receive(token,ev||jsonb_build_object('id',original,'version',1,'org',org,'data',payload||(ev->'data')));
    IF ack->>'status' IS DISTINCT FROM 'pending' THEN RAISE EXCEPTION 'No se recibió %',ev; END IF;
    BEGIN
      PERFORM public.lc_review(co,original,'approve',NULL,hdr||'{"fecha":"2026-11-02"}',rows_json);
      RAISE EXCEPTION 'El registro precede al devengo o pago %',ev;
    EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'LC_DATE_MISMATCH' THEN RAISE; END IF; END;
    IF EXISTS(SELECT 1 FROM public.polizas WHERE company_id=co)
       OR (SELECT status FROM public.lc_proposals WHERE id=original) IS DISTINCT FROM 'pending'
      THEN RAISE EXCEPTION 'Se alteró el diario o el acuse'; END IF;
  END LOOP;

  -- Una entrada del día 11 se desacopla del cobro el 16 y sigue en bancos sin duplicidad.
  original:=gen_random_uuid();
  payload:=payload||'{"date":"2026-11-11"}';
  PERFORM public.lc_receive(token,base||jsonb_build_object('id',original,'version',1,'data',payload));
  PERFORM public.lc_review(co,original,'approve',NULL,hdr||'{"fecha":"2026-11-11"}',rows_json);
  PERFORM public.lc_receive(token,base||jsonb_build_object('id',undo,'version',2,
    'data',payload||'{"state":"cancelled","cancelledOn":"2026-11-16"}'));
  PERFORM public.lc_review(co,undo,'approve',NULL,hdr||'{"fecha":"2026-11-16"}','[]');
  original:=gen_random_uuid();
  detail:=payload||'{"support":"mov","category":"banco_sin_aplicacion","reclassifiedOn":"2026-11-16"}';
  PERFORM public.lc_receive(token,base||jsonb_build_object('id',original,'version',1,'source','bank:mov','data',detail));
  FOREACH candidate IN ARRAY ARRAY['2026-11-11','2026-11-15'] LOOP
    BEGIN
      PERFORM public.lc_review(co,original,'approve',NULL,hdr||jsonb_build_object('fecha',candidate),rows_json);
      RAISE EXCEPTION 'La cartola duplicó el depósito';
    EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'LC_DATE_MISMATCH' THEN RAISE; END IF; END;
  END LOOP;
  PERFORM public.lc_review(co,original,'approve',NULL,hdr||'{"fecha":"2026-11-16"}',rows_json);
  FOR posted IN SELECT generate_series('2026-11-11'::date,'2026-11-30'::date,'1 day')::date LOOP
    IF (public.lc_balances(co,posted)->>'banks')::numeric IS DISTINCT FROM 116
      THEN RAISE EXCEPTION 'Saldo de bancos incorrecto al %',posted; END IF;
  END LOOP;

  original:=gen_random_uuid();
  undo:=gen_random_uuid();
  base:=base||jsonb_build_object('source',gen_random_uuid(),'kind','payment');
  -- Un pago abona al banco. No reutilizar el asiento del cobro.
  hdr:=hdr||'{"tipo":"EGRESO"}';
  rows_json:=jsonb_build_array(
    jsonb_build_object('accountId',co||'bank','cargo',0,'abono',116),
    jsonb_build_object('accountId',co||'customer','cargo',116,'abono',0));
  PERFORM public.lc_receive(token,base||jsonb_build_object('id',original,'version',1,'data',payload));
  PERFORM public.lc_review(co,original,'approve',NULL,hdr||'{"fecha":"2026-11-11"}',rows_json);
  PERFORM public.lc_receive(token,base||jsonb_build_object('id',undo,'version',2,'data',payload||'{"state":"cancelled"}'));
  BEGIN
    PERFORM public.lc_review(co,undo,'approve',NULL,hdr||'{"fecha":"2026-11-11"}','[]');
    RAISE EXCEPTION 'Se aceptó un pago sin fecha de baja';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'LC_REVERSAL_DATE_MISSING' THEN RAISE; END IF; END;
  undo:=gen_random_uuid();
  PERFORM public.lc_receive(token,base||jsonb_build_object('id',undo,'version',3,
    'data',payload||'{"state":"cancelled","cancelledOn":"2026-12-13"}'));
  BEGIN
    PERFORM public.lc_review(co,undo,'approve',NULL,hdr||'{"fecha":"2026-11-30"}','[]');
    RAISE EXCEPTION 'Se adelantó la baja a noviembre';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'LC_REVERSAL_DATE' THEN RAISE; END IF; END;
  PERFORM public.lc_review(co,undo,'approve',NULL,hdr||'{"fecha":"2026-12-13"}','[]');
END $test$;
ROLLBACK;
