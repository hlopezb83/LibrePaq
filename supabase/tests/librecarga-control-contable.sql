-- Retención, cambio de auxiliar, importe firmado y vínculo de la reversión.
BEGIN;
CREATE FUNCTION pg_temp.check_lp(result boolean, why text) RETURNS void
LANGUAGE plpgsql AS $$ BEGIN IF result IS DISTINCT FROM true THEN RAISE EXCEPTION 'Prueba: %',why; END IF; END $$;
DO $suite$
DECLARE owner_id uuid:=gen_random_uuid(); cont_id uuid:=owner_id; org uuid:=gen_random_uuid();
  co text:='control_'||org; h text:=encode(sha256(convert_to(co,'UTF8')),'hex');
  controlled uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid(); item jsonb; ack jsonb; entries jsonb;
  value numeric; cancel_id uuid:=gen_random_uuid();
BEGIN
  INSERT INTO auth.users(id,email) VALUES(owner_id,owner_id||'@example.test');
  INSERT INTO organizations(id,name,owner_user_id) VALUES(co,'Prueba',owner_id);
  INSERT INTO companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,owner_id,co,'Prueba','XEXX010101003','601','64000');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated','session_id',sid)::text,true);
  PERFORM lc_set_enabled(co,true);
  PERFORM lc_connect(lc_issue_code(co),org,'XEXX010101003','2026-11-01',h);
  INSERT INTO accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code)
    VALUES(co||'bank',co,'102.01','Banco','ACTIVO','DEUDORA',1,true,'102.01');
  DECLARE
    fiscal text:=upper(gen_random_uuid()::text);
    act uuid:=gen_random_uuid();
    src uuid:=gen_random_uuid();
    aux text:=co||'aux';
    ref text:='party:supplier:demo';
    details jsonb;
  BEGIN
  INSERT INTO accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code) VALUES
   (aux,co,'206.08','Auxiliar','PASIVO','ACREEDORA',1,true,'206.01'),
   (co||'ret',co,'216.01','Retenciones','PASIVO','ACREEDORA',1,true,'216.01'),
   (co||'iva',co,'119.01','IVA pendiente','ACTIVO','DEUDORA',1,true,'119.01'),
   (co||'res',co,'501.01','Servicios','COSTOS','DEUDORA',1,true,'501.01'),
   (co||'new',co,'201.09','Proveedor actualizado','PASIVO','ACREEDORA',1,true,'201.01');
  INSERT INTO lc_mappings(company_id,key,account_id) VALUES(co,ref,aux),(co,'bank:bbva',co||'bank');
  INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,emisor_rfc,emisor_nombre,
    receptor_rfc,receptor_nombre,concepto_principal,moneda,tipo_cambio,total,subtotal,metodo_pago,xml_raw,iva_trasladado,isr_retenido)
    VALUES(fiscal,co,fiscal,'2026-11-10T00:00:00Z','I','RECIBIDO','CCC010101CCC','Prueba',
    'XEXX010101003','Cliente','Transporte','MXN',1,106,100,'PPD','<prueba/>',16,10);
  item:=jsonb_build_object('org',org,'kind','purchase','source',src,'id',act,'version',1,'data',jsonb_build_object('date','2026-11-10',
    'amount',106,'currency','MXN','rate',1,'uuid',fiscal,'method','PPD','state','active','reference','FC1','thirdParty','demo'));
  ack:=lc_receive(h,item);
  PERFORM pg_temp.check_lp(ack->>'status'='pending','factura '||ack::text);
  entries:=jsonb_build_array(
    jsonb_build_object('accountId',co||'res','cargo',100,'abono',0),
    jsonb_build_object('accountId',co||'iva','cargo',16,'abono',0),
    jsonb_build_object('accountId',aux,'abono',106,'cargo',0));
  entries:=entries||jsonb_build_array(jsonb_build_object('accountId',co||'ret','abono',10,'cargo',0));
  ack:=lc_review(co,act,'approve',NULL,'{"tipo":"DIARIO","fecha":"2026-11-10"}',entries);
  PERFORM pg_temp.check_lp(ack->>'status'='approved','aprobación '||ack::text);
  item:=jsonb_build_object('org',org,'kind','payment','source',gen_random_uuid(),'id',controlled,'version',2,
    'data',jsonb_build_object('date','2026-11-15','amount',106,'currency','MXN','rate',1,'state','active','reference','TR1','bankId','bbva','thirdParty','demo',
      'applications',jsonb_build_array(jsonb_build_object('id',src,'uuid',fiscal,'currency','MXN','rate',1,'amount',106,'applied',106))));
  ack:=lc_receive(h,item);
  PERFORM pg_temp.check_lp(ack->>'status'='pending','pago '||ack::text);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',cont_id,'role','authenticated','session_id',sid)::text,true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  UPDATE lc_mappings SET account_id=co||'new' WHERE company_id=co AND key=ref;
  details:=lc_review_context(co,controlled);
  PERFORM pg_temp.check_lp(details->'applicationAccounts'->>0=aux,'auxiliar distinto de la retención');
  RAISE NOTICE 'PUENTE_OK H02';
  FOREACH value IN ARRAY ARRAY[100,-106,106] LOOP
    entries:=jsonb_build_array(
      jsonb_build_object('accountId',co||'bank','abono',greatest(value,0),'cargo',greatest(-value,0)),
      jsonb_build_object('accountId',aux,'cargo',greatest(value,0),'abono',greatest(-value,0)));
    BEGIN
      ack:=lc_review(co,controlled,'approve',NULL,'{"tipo":"EGRESO","fecha":"2026-11-15"}',entries);
      PERFORM pg_temp.check_lp(value=106 AND ack->>'status'='approved','importe inválido aprobado');
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM<>'LC_SETTLEMENT_MISMATCH' OR value=106 THEN RAISE; END IF;
      PERFORM pg_temp.check_lp((SELECT status='pending' FROM lc_proposals WHERE id=controlled),'permanece pendiente');
    END;
  END LOOP;
  RAISE NOTICE 'PUENTE_OK H01';
  EXECUTE 'RESET ROLE';
  PERFORM pg_temp.check_lp((lc_balances(co,'2026-11-14')->>'cxp')::numeric=106,'el histórico conserva la cuenta');
  PERFORM pg_temp.check_lp((lc_balances(co,'2026-11-15')->>'cxp')::numeric=0,'pago en el auxiliar original');
  item:=item||jsonb_build_object('id',cancel_id,'version',3,'data',(item->'data')||'{"state":"cancelled","cancelledOn":"2026-11-16"}');
  PERFORM lc_receive(h,item);
  ack:=lc_review(co,cancel_id,'approve',NULL,'{"tipo":"DIARIO","fecha":"2026-11-16"}','[]');
  PERFORM pg_temp.check_lp((SELECT event_id=cancel_id FROM lc_ledger(co,'2026-11-30')
    WHERE poliza_id=ack->>'poliza_id' AND category='banks'),'la inversa abre su propia baja');
  RAISE NOTICE 'PUENTE_OK H05';
  PERFORM pg_temp.check_lp((lc_balances(co,'2026-11-30')->>'cxp')::numeric=106,'la reversión restaura el auxiliar');
  RAISE NOTICE 'PUENTE_OK H03';
  -- Las claves se deduplican por empresa, sin depender de la página o el estado en pantalla.
  PERFORM lc_receive(h,jsonb_build_object('id',gen_random_uuid(),'kind','rep','org',org,
    'source','receipt-qa','version',4,'data',jsonb_build_object('date','2026-11-25','state','pending',
    'amount',106,'currency','MXN','reference','REP de prueba','rate',1,'thirdParty','client-qa',
    'allocations',jsonb_build_array(jsonb_build_object('shipmentId','exp-qa','mode','Aéreo')))));
  PERFORM lc_receive(h,jsonb_build_object('id',gen_random_uuid(),'kind','rep','org',org,
    'source','supplier:payment-qa','version',5,'data',jsonb_build_object('date','2026-11-25','state','pending',
    'amount',106,'currency','MXN','reference','REP recibido','rate',1,'thirdParty','supplier-qa')));
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM pg_temp.check_lp(EXISTS (SELECT FROM lc_mapping_options WHERE company_id=co
    AND key='party:supplier:supplier-qa') AND NOT EXISTS (SELECT FROM lc_mapping_options
    WHERE company_id=co AND key='party:customer:supplier-qa'),'REP recibido del proveedor');
  PERFORM pg_temp.check_lp((SELECT count(*)=2 FROM lc_mapping_options WHERE company_id=co
    AND key IN ('party:customer:client-qa','mode:Aéreo')) AND NOT EXISTS
      (SELECT FROM lc_mapping_options WHERE company_id=co AND key='party:supplier:client-qa'),
    'REP emitido y modalidad de embarque');
  RAISE NOTICE 'PUENTE_OK H09';
  EXECUTE 'RESET ROLE';
  END;
END $suite$;
ROLLBACK;
