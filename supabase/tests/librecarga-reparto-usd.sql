BEGIN;
CREATE FUNCTION pg_temp.expect_usd_failure(sql text, reason text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE sql;
  RAISE EXCEPTION 'Se esperaba %',reason;
EXCEPTION WHEN OTHERS THEN
  IF SQLERRM<>reason THEN RAISE; END IF;
END $$;

DO $tests$
DECLARE
  who uuid:=gen_random_uuid(); org uuid:=gen_random_uuid(); bank uuid:=gen_random_uuid();
  co text:='usd-distribution-'||who; acct text:=co||'-bank'; h text:=repeat('e',64);
  sid uuid:=gen_random_uuid(); pdf text:='sha256:'||repeat('b',64);
  raw jsonb:=jsonb_build_object('org',org,'bankId',bank,'id',sid,'version',1,'status','received',
    'currency','USD','from','2026-10-01','to','2026-10-31','support',pdf);
  sources jsonb:=jsonb_build_array(
    jsonb_build_object('id',gen_random_uuid(),'date','2026-10-01','reference','CARGO-A',
      'description','Dos egresos documentados','amount',-191.80,'page',1),
    jsonb_build_object('id',gen_random_uuid(),'date','2026-10-04','reference','ABONO-B',
      'description','Abono con saldo pendiente','amount',93546.80,'page',1),
    jsonb_build_object('id',gen_random_uuid(),'date','2026-10-04','reference','ABONO-C',
      'description','Abono individual','amount',12,'page',1));
  verified jsonb:=raw||jsonb_build_object('version',2,'status','verified','opening',200,'closing',93567,'lines',sources);
  storage_path text; grouped text; partial_ text; legacy text; j text; m text; x record;
  req_group uuid:=gen_random_uuid(); req_part uuid:=gen_random_uuid();
  plan jsonb; receipt jsonb; view_ jsonb; before_ jsonb; after_ jsonb;
BEGIN
  INSERT INTO auth.users(id,email) VALUES(who,who||'@example.test');
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Despacho de prueba',who::text);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,who::text,co,'Cliente de prueba','AAA010101AAA','601','64000');
  INSERT INTO public.user_profiles(id,email,platform_role,status)
    VALUES(who::text,who||'@example.test','NONE','ACTIVO')
    ON CONFLICT(id) DO UPDATE SET platform_role='NONE',status='ACTIVO';
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',who,'role','authenticated')::text,true);
  PERFORM public.lc_set_enabled(co,true);
  INSERT INTO public.fiscal_firms(workspace_id,owner_user_id,verification_ref) VALUES(co,who,'documental');
  INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash,source_paused)
    VALUES(co,org,'AAA010101AAA','2026-01-01',h,true);
  INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,currency)
    VALUES(acct,co,'102.42','Banco en dólares','ACTIVO','DEUDORA',1,true,'102.01','USD'),
      (co||'-ar',co,'105.42','Cartera','ACTIVO','DEUDORA',1,true,'105.01','USD');
  INSERT INTO public.erp27_pilot VALUES(co);
  PERFORM public.erp27_publish_banks(h,org,jsonb_build_array(jsonb_build_object(
    'bankId',bank,'currency','USD','bank','BASE','last4','0042')));
  INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(co,'bank:'||bank,acct);
  storage_path:=public.erp27_receive_document(h,raw,true)->>'objectName';
  INSERT INTO storage.objects(bucket_id,name,metadata) VALUES('librecarga-bank',storage_path,
    '{"mimetype":"application/pdf","size":512}');
  PERFORM public.erp27_receive_document(h,raw,false);
  PERFORM public.erp27_receive_document(h,verified,false);
  PERFORM public.erp27_import_statement(co,sid,2,pdf,acct);

  SELECT line_id INTO STRICT grouped FROM public.erp27_bank_origin WHERE company_id=co
    AND statement_id=sid AND source_id=(sources->0->>'id')::uuid;
  SELECT line_id INTO STRICT partial_ FROM public.erp27_bank_origin WHERE company_id=co
    AND statement_id=sid AND source_id=(sources->1->>'id')::uuid;
  SELECT line_id INTO STRICT legacy FROM public.erp27_bank_origin WHERE company_id=co
    AND statement_id=sid AND source_id=(sources->2->>'id')::uuid;

  FOR x IN SELECT * FROM (VALUES
      ('withdraw-a','EGRESO',1,'2026-10-01 12:00Z'::timestamptz,179.80::numeric,18.071::numeric,'CARGO-A'),
      ('withdraw-b','EGRESO',2,'2026-10-01 12:00Z'::timestamptz,12,18.071,'CARGO-A'),
      ('deposit-a','INGRESO',1,'2026-10-04 12:00Z'::timestamptz,8259.55,16.8947,'ABONO-B'),
      ('deposit-b','INGRESO',2,'2026-10-04 12:00Z'::timestamptz,12,20,'ABONO-C'),
      ('deposit-bad','INGRESO',3,'2026-10-04 12:00Z'::timestamptz,15,20,'ABONO-B')
  ) v(name,kind,folio,day,amount,rate,ref)
  LOOP
    j:=co||'-'||x.name;
    m:=j||'-bank';
    INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto,review_status)
      VALUES(j,co,x.kind,x.folio,x.day,2026,10,'Movimiento ya registrado','APROBADA');
    INSERT INTO public.poliza_movements(id,poliza_id,account_id,account_code,account_name,referencia,cargo,abono,
      cargo_me,abono_me,tipo_cambio,line_position) VALUES
      (m,j,acct,'102.42','Banco en dólares',x.ref,
        CASE WHEN x.kind='INGRESO' THEN round(x.amount*x.rate,2) ELSE 0 END,
        CASE WHEN x.kind='EGRESO' THEN round(x.amount*x.rate,2) ELSE 0 END,
        CASE WHEN x.kind='INGRESO' THEN x.amount ELSE 0 END,
        CASE WHEN x.kind='EGRESO' THEN x.amount ELSE 0 END,x.rate,1),
      (j||'-offset',j,co||'-ar','105.42','Cartera',x.ref,
        CASE WHEN x.kind='EGRESO' THEN round(x.amount*x.rate,2) ELSE 0 END,
        CASE WHEN x.kind='INGRESO' THEN round(x.amount*x.rate,2) ELSE 0 END,
        CASE WHEN x.kind='EGRESO' THEN x.amount ELSE 0 END,
        CASE WHEN x.kind='INGRESO' THEN x.amount ELSE 0 END,x.rate,2);
  END LOOP;

  SELECT jsonb_agg(to_jsonb(p) ORDER BY id) INTO before_ FROM public.polizas p WHERE company_id=co;
  view_:=public.erp27_usd_distribution_candidates(co,grouped);
  IF view_->>'direction'<>'withdrawal' OR jsonb_array_length(view_->'candidates')<>2 THEN
    RAISE EXCEPTION 'No se mostraron las dos partidas en USD con el mismo sentido'; END IF;
  plan:=public.erp27_usd_distribution_preview(co,grouped,ARRAY[co||'-withdraw-b-bank',co||'-withdraw-a-bank']);
  IF (plan->>'afterRemaining')::numeric<>0 OR (plan#>>'{selected,0,mxn}')::numeric<>3249.17 THEN
    RAISE EXCEPTION 'El reparto de 191.80 debe conservar sus dos valuaciones'; END IF;
  UPDATE public.poliza_movements SET referencia='Referencias revisadas' WHERE id=co||'-withdraw-b-bank';
  PERFORM pg_temp.expect_usd_failure(format('SELECT public.erp27_usd_distribution_apply(%L,%L,%L,%L,%L,%L)',
    co,grouped,ARRAY[co||'-withdraw-a-bank',co||'-withdraw-b-bank'],plan->>'revision',req_group,'Cotejo del cargo'),'BANK_USD_VERSION');
  plan:=public.erp27_usd_distribution_preview(co,grouped,ARRAY[co||'-withdraw-a-bank',co||'-withdraw-b-bank']);
  receipt:=public.erp27_usd_distribution_apply(co,grouped,ARRAY[co||'-withdraw-b-bank',co||'-withdraw-a-bank'],
    plan->>'revision',req_group,'Cotejo del cargo');
  IF receipt->>'status' IS DISTINCT FROM 'approved'
    OR public.erp27_usd_distribution_apply(co,grouped,ARRAY[co||'-withdraw-a-bank',co||'-withdraw-b-bank'],
      plan->>'revision',req_group,'Cotejo del cargo') IS DISTINCT FROM receipt
    OR (SELECT count(*) FROM public.bank_statement_matches WHERE usd_distribution_id=req_group)<>2
    OR (SELECT sum(matched_amount) FROM public.bank_statement_matches WHERE usd_distribution_id=req_group)<>191.80
    OR EXISTS(SELECT FROM public.bank_statement_lines WHERE id=grouped AND matched_movement_id IS NOT NULL)
    THEN RAISE EXCEPTION 'Acuse USD no idempotente, duplicado o incompatible'; END IF;

  UPDATE public.poliza_movements SET tipo_cambio=19 WHERE id=co||'-deposit-bad-bank';
  PERFORM pg_temp.expect_usd_failure(format('SELECT public.erp27_usd_distribution_preview(%L,%L,%L)',
    co,partial_,ARRAY[co||'-deposit-bad-bank']),'BANK_USD_MOVEMENT');
  PERFORM pg_temp.expect_usd_failure(format('SELECT public.erp27_usd_distribution_preview(%L,%L,%L)',
    co,partial_,ARRAY[co||'-withdraw-a-bank']),'BANK_USD_MOVEMENT');

  plan:=public.erp27_usd_distribution_preview(co,partial_,ARRAY[co||'-deposit-a-bank']);
  IF (plan->>'amount')::numeric<>93546.80 OR (plan->>'afterRemaining')::numeric<>85287.25
    OR (plan#>>'{selected,0,mxn}')::numeric<>139542.62 THEN
    RAISE EXCEPTION 'No conservó nominal, equivalente y remanente del depósito'; END IF;
  PERFORM public.erp27_usd_distribution_apply(co,partial_,ARRAY[co||'-deposit-a-bank'],plan->>'revision',req_part,'Cotejo del abono');
  IF (SELECT nominal FROM public.erp27_mcp_legacy_applied(co,partial_,acct,'USD',93546.80))<>8259.55
    OR (public.erp27_usd_distribution_candidates(co,partial_)->>'remaining')::numeric<>85287.25
    OR (public.erp27_usd_distribution_list(co,partial_)->0->>'requestId')::uuid IS DISTINCT FROM req_part
    THEN RAISE EXCEPTION 'El lector tradicional omitió la distribución parcial'; END IF;

  PERFORM public.erp27_bank(co,acct,2026,10,public.erp27_bank(co,acct,2026,10));
  IF (SELECT matched_movement_id FROM public.bank_statement_lines WHERE id=legacy) IS DISTINCT FROM co||'-deposit-b-bank'
    THEN RAISE EXCEPTION 'Se afectó el cruce individual existente'; END IF;
  IF (SELECT pending_bank_lines_count FROM public.get_despacho_monitor_summary(2026,10) WHERE company_id=co)
    IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'El monitor debe contar sólo el reparto con saldo'; END IF;
  PERFORM pg_temp.expect_usd_failure(format('DELETE FROM public.bank_statement_matches WHERE bank_line_id=%L',partial_),
    'BANK_USD_USE_REVERSAL');
  PERFORM pg_temp.expect_usd_failure(format('UPDATE public.poliza_movements SET tipo_cambio=20 WHERE id=%L',co||'-deposit-a-bank'),
    'BANK_USD_USE_REVERSAL');
  INSERT INTO public.period_locks(company_id,ejercicio,periodo,is_locked) VALUES(co,2026,10,true);
  PERFORM pg_temp.expect_usd_failure(format('SELECT public.erp27_usd_distribution_reverse(%L,%L,%L)',co,req_part,'Retirar la aplicación'),
    'BANK_USD_PERIOD');
  DELETE FROM public.period_locks WHERE company_id=co AND ejercicio=2026 AND periodo=10;

  PERFORM public.erp27_receive_document(h,verified||'{"version":3}',false);
  PERFORM pg_temp.expect_usd_failure(format('SELECT public.erp27_usd_distribution_candidates(%L,%L)',co,partial_),'BANK_USD_EVIDENCE');
  receipt:=public.erp27_usd_distribution_reverse(co,req_part,'Retirar la aplicación');
  IF receipt->>'status' IS DISTINCT FROM 'reversed'
    OR public.erp27_usd_distribution_reverse(co,req_part,'Retirar la aplicación') IS DISTINCT FROM receipt
    OR EXISTS(SELECT FROM public.bank_statement_matches WHERE usd_distribution_id=req_part)
    OR (SELECT count(*) FROM public.bank_statement_matches WHERE usd_distribution_id=req_group)<>2
  THEN RAISE EXCEPTION 'La reversión selectiva afectó otro acuse o se repitió'; END IF;
  PERFORM public.erp27_import_statement(co,sid,3,pdf,acct);
  IF (public.erp27_usd_distribution_candidates(co,partial_)->>'remaining')::numeric<>93546.80
    OR (public.erp27_usd_distribution_list(co,partial_)->0->>'status') IS DISTINCT FROM 'reversed'
    THEN RAISE EXCEPTION 'Se perdió el remanente o el historial al incorporar otra versión'; END IF;

  SELECT jsonb_agg(to_jsonb(p) ORDER BY id) INTO after_ FROM public.polizas p WHERE company_id=co;
  IF before_ IS DISTINCT FROM after_ OR NOT (SELECT source_paused FROM public.lc_links WHERE company_id=co)
    OR EXISTS(SELECT FROM public.lc_proposals WHERE company_id=co)
  THEN RAISE EXCEPTION 'Se cambió el libro o la pausa'; END IF;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',gen_random_uuid(),'role','authenticated')::text,true);
  PERFORM pg_temp.expect_usd_failure(format('SELECT public.erp27_usd_distribution_list(%L,%L)',co,partial_),'BANK_USD_ACCESS');
END $tests$;
ROLLBACK;
