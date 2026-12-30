-- Datos sintéticos. El pago queda conciliado antes de iniciar la reclasificación.
BEGIN;
SET LOCAL ROLE postgres;
DO $fixture$
DECLARE
  actor uuid := '11111111-1111-4111-8111-111111111111';
  co text := 'test-pair';
  inv text := 'AAA11111-1111-4111-8111-111111111111';
  rep text := 'BBB22222-2222-4222-8222-222222222222';
  fp text := encode(sha256(convert_to(co,'UTF8')),'hex');
BEGIN
  INSERT INTO auth.users(id,email) VALUES(actor,actor||'@example.test');
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Prueba de reclasificación',actor::text);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,actor::text,co,'Empresa sintética','AAA010101AAA','601','64000');
  INSERT INTO public.user_profiles(id,email,platform_role,status)
    VALUES(actor::text,actor||'@example.test','NONE','ACTIVO')
    ON CONFLICT(id) DO UPDATE SET platform_role='NONE',status='ACTIVO';
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  PERFORM public.lc_set_enabled(co,true);
  INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash,source_paused)
    VALUES(co,gen_random_uuid(),'AAA010101AAA','2026-01-01',fp,true);
  INSERT INTO public.fiscal_firms(workspace_id,owner_user_id,verification_ref) VALUES(co,actor,'test-pair');
  INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,currency,initial_balance)
    SELECT co||'_'||code,co,code,label,acct_type,nature,1,true,sat,'MXN',opening
    FROM (VALUES
      ('999-99-999','Pendientes','ORDEN','DEUDORA','',0),
      ('501-08-001','Fletes y entregas','COSTOS','DEUDORA','501.08',0),
      ('119-01-001','IVA pendiente de pago','ACTIVO','DEUDORA','119.01',0),
      ('216-10-001','IVA retenido por enterar','PASIVO','ACREEDORA','216.10',0),
      ('201-01-001','Proveedores nacionales MXN','PASIVO','ACREEDORA','201.01',0),
      ('118-01-001','IVA acreditable pagado','ACTIVO','DEUDORA','118.01',0),
      ('119-01-002','IVA retenido pendiente de cumplir requisitos','ACTIVO','DEUDORA','119.01',0),
      ('102-01-006','Banco de prueba','ACTIVO','DEUDORA','102.01',90000)
    ) a(code,label,acct_type,nature,sat,opening);

  INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto,cfdi_uuid,origin,review_status)
    VALUES('test-d1',co,'DIARIO',1,'2026-07-31',2026,7,'Flete de prueba A-1001',inv,'ADD_AUTO','APROBADA'),
          ('test-e4',co,'EGRESO',4,'2026-07-31',2026,7,'Pago de prueba P-2001',rep,'ADD_AUTO','APROBADA');
  INSERT INTO public.poliza_movements(id,poliza_id,account_id,account_code,account_name,cargo,abono,
    line_position,cfdi_uuid,referencia,concepto)
    SELECT journal||'-'||seq,journal,a.id,a.code,a.name,dr,cr,seq,CASE WHEN journal='test-d1' THEN inv ELSE rep END,
      CASE WHEN journal='test-d1' THEN 'A-1001' ELSE 'P-2001' END,memo
    FROM (VALUES
      ('test-d1',1,60500,0,'Flete terrestre'),
      ('test-d1',2,9680,0,'IVA acreditable 16%'),
      ('test-d1',3,0,2420,'Retención IVA'),
      ('test-d1',4,0,67760,'Provisión de flete'),
      ('test-e4',1,67760,0,'Liquidación a proveedor'),
      ('test-e4',2,0,67760,'Pago bancario'),
      ('test-e4',3,7260,0,'IVA efectivamente pagado'),
      ('test-e4',4,2420,0,'IVA retenido pendiente de entero'),
      ('test-e4',5,0,9680,'Reclasificación IVA pendiente')
    ) m(journal,seq,dr,cr,memo)
    JOIN public.accounts a ON a.company_id=co AND a.code=CASE WHEN journal='test-e4' AND seq=2 THEN '102-01-006' ELSE '999-99-999' END;

  INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,emisor_rfc,emisor_nombre,
    receptor_rfc,receptor_nombre,concepto_principal,moneda,tipo_cambio,subtotal,iva_trasladado,iva_retenido,total,
    xml_raw,serie,folio,status_sat,metodo_pago,poliza_id,uuid_relacionado)
    VALUES(inv,co,inv,'2026-07-31','I','RECIBIDO','CCC010101CC1','Proveedor','AAA010101AAA','Empresa sintética',
      'Flete terrestre','MXN',1,60500,9680,2420,67760,
      '<Comprobante Moneda="MXN" SubTotal="60500" Total="67760" MetodoPago="PPD"/>','A','1001','VIGENTE','PPD','test-d1',NULL),
      (rep,co,rep,'2026-08-03','P','RECIBIDO','CCC010101CC1','Proveedor','AAA010101AAA','Empresa sintética',
      'Complemento','MXN',1,0,0,0,67760,
      '<Comprobante><Complemento><Pagos><Pago FechaPago="2026-07-31T10:00:00" FormaDePagoP="03" MonedaP="MXN" Monto="67760.00">'||
      '<DoctoRelacionado IdDocumento="'||inv||'" ImpSaldoAnt="67760.00" ImpPagado="67760.00" ImpSaldoInsoluto="0.00" NumParcialidad="1" MonedaDR="MXN"/>'||
      '</Pago></Pagos></Complemento></Comprobante>','P','2001','VIGENTE','PUE','test-e4',inv);
  INSERT INTO public.poliza_cfdis(id,company_id,poliza_id,cfdi_uuid)
    VALUES('test-relation-d1',co,'test-d1',inv),('test-relation-e4',co,'test-e4',rep);
  INSERT INTO public.lc_proposals(id,company_id,kind,source,version,digest,status,data,poliza_id)
    VALUES('ccc33333-3333-4333-8333-333333333333',co,'purchase','test-purchase',1,fp,'linked',
      jsonb_build_object('reference','A-1001','uuid',inv,'rfc','CCC010101CC1','currency','MXN',
        'rate',1,'amount',67760,'state','active','date','2026-07-31','method','PPD'),'test-d1');
  INSERT INTO public.bank_statement_lines(id,company_id,account_id,fecha,ejercicio,periodo,referencia,descripcion,
    cargo_banco,abono_banco,matched_movement_id)
    VALUES('test-line',co,co||'_102-01-006','2026-07-31',2026,7,'TEST-001','Transferencia de prueba',67760,0,'test-e4-2');
END $fixture$;
UPDATE public.sat_throttle SET rollout_all=false WHERE id;
CREATE FUNCTION pg_temp.pair_revision(journal text) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT public.erp27_mcp_proof(p,d)->>'currentRevision'
  FROM public.polizas p JOIN public.cfdi_documents d ON d.poliza_id=p.id WHERE p.id=journal
$$;
CREATE TEMP TABLE checked_pair AS SELECT pg_temp.pair_revision('test-d1') dr,pg_temp.pair_revision('test-e4') er;
CREATE FUNCTION pg_temp.apply_pair() RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.lp_classify_matched_freight('test-pair','11111111-3333-4444-8555-000000000001',
    'test-d1','test-e4',dr,er,'ccc33333-3333-4333-8333-333333333333','test-line',
    'eee44444-4444-4444-8444-444444444444','ddd44444-4444-4444-8444-444444444444',
    'Clasificar flete liquidado con un solo cruce conservando la apertura') FROM checked_pair
$$;
CREATE FUNCTION pg_temp.unchanged() RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_array(
  (SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM public.polizas p WHERE company_id='test-pair'),
  (SELECT jsonb_agg(to_jsonb(b) ORDER BY id) FROM public.bank_statement_lines b WHERE company_id='test-pair'),
  (SELECT jsonb_agg(to_jsonb(a) ORDER BY id) FROM public.accounts a WHERE company_id='test-pair'),
  (SELECT jsonb_agg(to_jsonb(q) ORDER BY id) FROM public.lc_proposals q WHERE company_id='test-pair'),
  (SELECT jsonb_agg(to_jsonb(d) ORDER BY id) FROM public.cfdi_documents d WHERE company_id='test-pair'),
  (SELECT jsonb_agg(to_jsonb(m)-ARRAY['account_id','account_code','account_name'] ORDER BY id)
     FROM public.poliza_movements m WHERE poliza_id IN ('test-e4','test-d1')),
  (SELECT to_jsonb(m) FROM public.poliza_movements m WHERE id='test-e4-2'))
$$;
DO $test$
DECLARE
  before_ jsonb:=pg_temp.unchanged(); ack jsonb; plan text[]; role_ text;
  func regprocedure:='public.lp_classify_matched_freight(text,uuid,text,text,text,text,uuid,text,uuid,uuid,text)'::regprocedure;
  event_ uuid:='eee44444-4444-4444-8444-444444444444';
  src text:='ddd44444-4444-4444-8444-444444444444';
BEGIN
  FOREACH role_ IN ARRAY ARRAY['anon','authenticated','service_role','authenticator'] LOOP
    IF has_function_privilege(role_,func,'EXECUTE') OR
       has_table_privilege(role_,'public.lp_freight_classifications','SELECT,INSERT,UPDATE,DELETE')
      THEN RAISE EXCEPTION 'Permiso inesperado %',role_; END IF;
  END LOOP;
  BEGIN
    UPDATE public.poliza_movements SET account_name='Cambio directo' WHERE id='test-d1-1';
    RAISE EXCEPTION 'La protección de la compra no se activó';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_JOURNAL_LINKED' THEN RAISE; END IF; END;
  BEGIN
    INSERT INTO public.period_locks(company_id,ejercicio,periodo,is_locked) VALUES('test-pair',2026,7,true);
    PERFORM pg_temp.apply_pair();
    RAISE EXCEPTION 'Se aceptó un periodo cerrado';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LP_FREIGHT_PERIOD' THEN RAISE; END IF; END;
  BEGIN
    UPDATE checked_pair SET er=repeat('a',64);
    PERFORM pg_temp.apply_pair();
    RAISE EXCEPTION 'Se aceptó una versión obsoleta';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LP_FREIGHT_REVISION' THEN RAISE; END IF; END;
  BEGIN
    UPDATE public.bank_statement_lines SET cargo_banco=67761 WHERE id='test-line';
    UPDATE checked_pair SET er=pg_temp.pair_revision('test-e4');
    PERFORM pg_temp.apply_pair();
    RAISE EXCEPTION 'Se aceptó importe bancario diferente';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LP_FREIGHT_MATCH' THEN RAISE; END IF; END;
  BEGIN
    UPDATE public.cfdi_documents SET xml_raw=replace(xml_raw,'67760.00','67759.00') WHERE poliza_id='test-e4';
    UPDATE checked_pair SET er=pg_temp.pair_revision('test-e4');
    PERFORM pg_temp.apply_pair();
    RAISE EXCEPTION 'Se aceptó un REP incongruente';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LP_FREIGHT_REP' THEN RAISE; END IF; END;
  BEGIN
    UPDATE public.accounts SET is_affectable=false WHERE company_id='test-pair' AND code='119-01-002';
    PERFORM pg_temp.apply_pair();
    RAISE EXCEPTION 'Faltó un destino y se aceptó';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LP_FREIGHT_PLAN' THEN RAISE; END IF; END;
  BEGIN
    PERFORM pg_temp.apply_pair();
    RAISE EXCEPTION 'ENSAYO_ROLLBACK';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'ENSAYO_ROLLBACK' THEN RAISE; END IF; END;
  IF EXISTS(SELECT FROM public.lp_freight_classifications) OR
    (SELECT count(*) FROM public.poliza_movements WHERE poliza_id IN ('test-d1','test-e4') AND account_code='999-99-999')<>8
    THEN RAISE EXCEPTION 'Reversión parcial'; END IF;
  ack:=pg_temp.apply_pair();
  IF (ack->>'lines')::int IS DISTINCT FROM 8 OR (pg_temp.apply_pair()->>'applied') IS DISTINCT FROM 'false'
     OR pg_temp.unchanged() IS DISTINCT FROM before_ THEN RAISE EXCEPTION 'Cambio colateral o repetición'; END IF;
  SELECT array_agg(account_code ORDER BY id) INTO plan FROM public.poliza_movements WHERE poliza_id IN ('test-d1','test-e4');
  IF plan IS DISTINCT FROM ARRAY['501-08-001','119-01-001','216-10-001','201-01-001','201-01-001',
      '102-01-006','118-01-001','119-01-002','119-01-001']
     OR (SELECT count(*) FROM public.company_audit_logs WHERE company_id='test-pair' AND action='RECLASSIFY_MATCHED_FREIGHT')<>2
     OR (SELECT category FROM public.lc_line_roles WHERE movement_id='test-d1-1') IS DISTINCT FROM 'costs'
     OR (SELECT category FROM public.lc_line_roles WHERE movement_id='test-d1-4') IS DISTINCT FROM 'cxp'
    THEN RAISE EXCEPTION 'Fallo en clasificación o bitácora'; END IF;
  BEGIN
    UPDATE public.poliza_movements SET cargo=cargo+1 WHERE id='test-d1-1';
    RAISE EXCEPTION 'La compra quedó desprotegida';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_JOURNAL_LINKED' THEN RAISE; END IF; END;
  INSERT INTO public.lc_proposals(id,company_id,kind,source,version,digest,status,data)
    VALUES(event_,'test-pair','adjustment',src,2,repeat('a',64),'pending',
      '{"state":"active","amount":67760,"currency":"MXN","date":"2026-12-30"}'),
      (gen_random_uuid(),'test-pair','adjustment',gen_random_uuid()::text,3,repeat('b',64),'pending',
      '{"state":"active","amount":67760,"currency":"MXN","date":"2026-12-30"}');
  IF (SELECT status FROM public.lc_proposals WHERE id=event_) IS DISTINCT FROM 'blocked'
    OR (SELECT status FROM public.lc_proposals WHERE company_id='test-pair' AND version=3) IS DISTINCT FROM 'pending'
    THEN RAISE EXCEPTION 'Protección de duplicado fuera de alcance'; END IF;
  BEGIN
    UPDATE public.lc_proposals SET status='approved' WHERE id=event_;
    RAISE EXCEPTION 'Ajuste duplicado aceptado';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LP_FREIGHT_ALREADY_PAID' THEN RAISE; END IF; END;
  INSERT INTO public.lc_proposals(id,company_id,kind,source,version,digest,status,data)
    VALUES(gen_random_uuid(),'test-pair','adjustment',src,4,repeat('c',64),'linked','{"state":"cancelled"}');
  UPDATE public.lc_proposals SET status='rejected',reason='Cierre previamente conciliado' WHERE id=event_;
END $test$;
SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;
