-- Caso sintético. El depósito antecede un día a la refacturación y al REP.
BEGIN;
DO $suite$
DECLARE
  actor uuid:=gen_random_uuid(); org uuid:=gen_random_uuid(); co text:='qa_'||org;
  invoice text:=upper(gen_random_uuid()::text); rep text:=upper(gen_random_uuid()::text);
  sale text:='sale_'||org; income text:='collection_'||org;
  h text:=repeat('c',64); item jsonb; event jsonb; ack jsonb; journals jsonb; duplicate jsonb;
BEGIN
  INSERT INTO auth.users(id,email) VALUES(actor,actor||'@example.test');
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Prueba de ratificación',actor);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,actor,co,'Empresa de prueba','XEXX010101001','601','64000');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,initial_balance)
    SELECT co||n,co,n,n,'ACTIVO','DEUDORA',1,true,'102.01',0
    FROM unnest(array['102-01-005','105-01-001','401-01-001','209-01-001','208-01-001']) n;
  INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto,cfdi_uuid,origin,review_status)
    VALUES(sale,co,'DIARIO',20,'2026-08-13',2026,8,'Venta de prueba',invoice,'ADD_AUTO','APROBADA'),
      (income,co,'INGRESO',11,'2026-08-12',2026,8,'Cobro de prueba',rep,'ADD_AUTO','APROBADA');
  INSERT INTO public.poliza_movements(id,poliza_id,account_id,account_code,account_name,cargo,abono,line_position,cfdi_uuid)
    SELECT journal||seq,journal,co||acc,acc,acc,dr,cr,seq,CASE WHEN journal=sale THEN invoice ELSE rep END
    FROM (VALUES(sale,1,'105-01-001',95120,0),(sale,2,'401-01-001',0,82000),(sale,3,'209-01-001',0,13120),
      (income,1,'102-01-005',95120,0),(income,2,'105-01-001',0,95120),
      (income,3,'209-01-001',13120,0),(income,4,'208-01-001',0,13120)) AS lines(journal,seq,acc,dr,cr);
  INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,emisor_rfc,emisor_nombre,
    receptor_rfc,receptor_nombre,concepto_principal,moneda,tipo_cambio,total,xml_raw,serie,folio,status_sat,metodo_pago,poliza_id,uuid_relacionado)
    VALUES(invoice,co,invoice,'2026-08-13','I','EMITIDO','XEXX010101001','Empresa','CCC010101CC1','Cliente',
        'Servicio','MXN',1,95120,'<venta/>','F','1035','VIGENTE','PPD',sale,NULL),
      (rep,co,rep,'2026-08-13','P','EMITIDO','XEXX010101001','Empresa','CCC010101CC1','Cliente',
        'Complemento','MXN',1,95120,'<pago/>','P','15','VIGENTE','PUE',income,invoice);
  INSERT INTO public.bank_statement_lines(id,company_id,account_id,fecha,ejercicio,periodo,referencia,descripcion,abono_banco,matched_movement_id)
    VALUES(co||'_line',co,co||'102-01-005','2026-08-12',2026,8,'QA','Depósito de prueba',95120,income||'1');
  PERFORM public.lc_set_enabled(co,true);
  INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash) VALUES(co,org,'XEXX010101001','2026-01-01',h);
  INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(co,'role:receivable',co||'105-01-001'),(co,'bank:test',co||'102-01-005');
  SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) INTO journals FROM public.poliza_movements m WHERE poliza_id IN (income,sale);
  item:=jsonb_build_object('date','2026-08-13','amount',95120,'currency','MXN','rate',1,'state','active','rfc','CCC010101CC1');
  FOR event IN SELECT jsonb_build_object('id',gen_random_uuid(),'org',org,'source',src,'kind',kind,'version',1,'data',item||payload)
    FROM (VALUES('sale','venta',jsonb_build_object('reference','F1035','uuid',invoice,'method','PPD')),
      ('receipt','cobro',jsonb_build_object('reference','F1035','date','2026-08-12','bankId','test','relatedUuid',invoice)),
      ('rep','complemento',jsonb_build_object('reference','P15','uuid',rep,'relatedUuid',invoice))) x(kind,src,payload)
  LOOP
    ack:=public.lc_receive(h,event);
    IF event->>'kind'='receipt' THEN
      duplicate:=event;
      IF ack->>'status' IS DISTINCT FROM 'blocked' OR ack->>'poliza_id' IS NOT NULL
        OR coalesce(ack->>'reason','') NOT LIKE 'Posible movimiento bancario%'
        THEN RAISE EXCEPTION 'El cobro existente requiere revisión %',ack; END IF;
    ELSIF ack->>'status' IS DISTINCT FROM 'linked' OR ack->>'poliza_id' IS DISTINCT FROM
      (CASE WHEN event->>'kind'='sale' THEN sale ELSE income END)
      THEN RAISE EXCEPTION 'Vínculo con asiento incorrecto %',ack;
    END IF;
    IF ack IS DISTINCT FROM public.lc_receive(h,event) THEN RAISE EXCEPTION 'Reintento distinto'; END IF;
  END LOOP;
  -- Decisión de Contabilidad en el ensayo. Se descarta solo la propuesta,
  -- nunca el pago registrado ni la conciliación de la línea del banco.
  ack:=public.lc_review(co,(duplicate->>'id')::uuid,'reject',
    'Cobro ya contabilizado y conciliado en Ingreso 11. Ver REP P15.',NULL,NULL);
  IF ack->>'status' IS DISTINCT FROM 'rejected' OR public.lc_receive(h,duplicate)->>'status' IS DISTINCT FROM 'rejected'
    THEN RAISE EXCEPTION 'El reintento reabrió el cobro %',ack; END IF;
  IF (SELECT count(*) FROM public.bank_statement_lines WHERE company_id=co AND matched_movement_id=income||'1'
       AND abono_banco=95120)<>1 OR (SELECT count(*) FROM public.lc_proposals WHERE company_id=co)<>3
    THEN RAISE EXCEPTION 'Se alteró la conciliación o se duplicó un evento'; END IF;
  IF (SELECT count(*) FROM public.polizas WHERE company_id=co)<>2 OR journals IS DISTINCT FROM
    (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.poliza_movements m WHERE poliza_id IN (income,sale))
    THEN RAISE EXCEPTION 'Se modificaron las partidas originales'; END IF;
END $suite$;
ROLLBACK;
