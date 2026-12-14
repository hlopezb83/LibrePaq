-- P1-02. Respetar fecha original, corrección, fecha de baja y cierre real del período.
BEGIN;
DO $test$
DECLARE
  owner_id uuid:=gen_random_uuid();
  org uuid:=gen_random_uuid();
  co text:='qa_date_'||org;
  token text:=encode(sha256(convert_to(co,'UTF8')),'hex');
  original uuid:=gen_random_uuid();
  changed uuid:=gen_random_uuid();
  undo uuid:=gen_random_uuid();
  base jsonb:=jsonb_build_object('org',org,'kind','receipt','source',gen_random_uuid());
  payload jsonb:='{"date":"2026-11-10","currency":"MXN","amount":116,"rate":1,"reference":"QA","state":"active"}';
  hdr jsonb:='{"tipo":"INGRESO","fecha":"2026-11-10"}';
  rows_json jsonb:=jsonb_build_array(
    jsonb_build_object('accountId',co||'bank','cargo',116,'abono',0),
    jsonb_build_object('accountId',co||'customer','cargo',0,'abono',116));
  ack jsonb;
  candidate text;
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

  PERFORM public.lc_receive(token,base||jsonb_build_object('id',original,'version',1,'data',payload));
  PERFORM public.lc_review(co,original,'approve',NULL,hdr,rows_json);
  payload:=payload||'{"reference":"QA-2","date":"2026-11-11"}';
  PERFORM public.lc_receive(token,base||jsonb_build_object('id',changed,'version',2,'data',payload));
  BEGIN
    PERFORM public.lc_review(co,changed,'approve',NULL,hdr,rows_json);
    RAISE EXCEPTION 'Aceptó el ajuste antes de la fecha corregida';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'LC_REVERSAL_DATE' THEN RAISE; END IF; END;
  PERFORM public.lc_review(co,changed,'approve',NULL,hdr||'{"fecha":"2026-11-15"}',rows_json);
  -- El ajuste se registró el 15. Sin fecha de baja, tampoco se admite retroceder al 14.
  PERFORM public.lc_receive(token,base||jsonb_build_object('id',undo,'version',3,'data',payload||'{"state":"cancelled"}'));
  BEGIN
    PERFORM public.lc_review(co,undo,'approve',NULL,hdr||'{"fecha":"2026-11-14"}','[]');
    RAISE EXCEPTION 'Aceptó la reversión antes de la póliza original';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'LC_REVERSAL_DATE' THEN RAISE; END IF; END;
  undo:=gen_random_uuid();
  PERFORM public.lc_receive(token,base||jsonb_build_object('id',undo,'version',4,
    'data',payload||'{"state":"cancelled","cancelledOn":"2026-11-29"}'));
  FOREACH candidate IN ARRAY ARRAY['2026-11-02','2026-11-28'] LOOP
    BEGIN
      PERFORM public.lc_review(co,undo,'approve',NULL,hdr||jsonb_build_object('fecha',candidate),'[]');
      RAISE EXCEPTION 'Aceptó la baja con fecha %',candidate;
    EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'LC_REVERSAL_DATE' THEN RAISE; END IF; END;
  END LOOP;
  IF (SELECT status FROM public.lc_proposals WHERE id=undo) IS DISTINCT FROM 'pending' OR
     (SELECT count(*) FROM public.polizas WHERE company_id=co)<>3 OR
     (public.lc_balances(co,'2026-11-02')->>'banks')::numeric<>0 THEN
    RAISE EXCEPTION 'Se alteró el historial al rechazar la fecha';
  END IF;
  INSERT INTO public.period_locks(company_id,ejercicio,periodo,is_locked) VALUES(co,2026,11,true);
  BEGIN
    PERFORM public.lc_review(co,undo,'approve',NULL,hdr||'{"fecha":"2026-11-29"}','[]');
    RAISE EXCEPTION 'Aceptó el período cerrado';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'LC_PERIOD_LOCKED' THEN RAISE; END IF; END;
  ack:=public.lc_review(co,undo,'approve',NULL,hdr||'{"fecha":"2026-12-01"}','[]');
  IF ack->>'status' IS DISTINCT FROM 'approved' OR
     (public.lc_balances(co,'2026-11-30')->>'banks')::numeric IS DISTINCT FROM 116 OR
     (public.lc_balances(co,'2026-12-01')->>'banks')::numeric IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'Saldo inesperado al usar el siguiente período abierto';
  END IF;
END $test$;
ROLLBACK;
