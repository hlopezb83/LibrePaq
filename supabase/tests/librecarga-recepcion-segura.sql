-- Aislar por empresa sin depender de ninguna demo ni de datos existentes.
BEGIN;
CREATE FUNCTION pg_temp.verify_lc(ok boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'Recepción fiscal: %',label; END IF; END $$;

DO $suite$
DECLARE
  usr uuid:=gen_random_uuid(); org uuid:=gen_random_uuid(); co text:='prueba_'||org;
  h text:=encode(sha256(convert_to(co,'UTF8')),'hex'); fiscal text:=upper(gen_random_uuid()::text);
  ar text:=co||'_cxc'; sales text:=co||'_ventas'; cust text:='BBB010101BBB'; rfc text:='AAA010101AAA';
  msg jsonb:=jsonb_build_object('kind','sale','source',gen_random_uuid(),'org',org);
  base jsonb:=jsonb_build_object('state','active','uuid',fiscal,'date','2026-11-10','amount',116,
    'currency','MXN','rate',1,'rfc',cust,'thirdParty',gen_random_uuid(),'reference','F-724','method','PPD');
  cancelled jsonb:=base||'{"state":"cancelled","cancelledOn":"2026-12-02","fiscalCancellationConfirmed":true}';
  hdr jsonb:='{"fecha":"2026-12-02","tipo":"DIARIO","concepto":"Reversión verificable"}';
  original text; event uuid; ack jsonb; datum jsonb; delta jsonb; prev jsonb; v int:=0; failed boolean;
BEGIN
  INSERT INTO auth.users(id,email) VALUES(usr,usr||'@example.test');
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Pruebas de recepción',usr);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,usr,co,'Contabilidad de prueba',rfc,'601','64000');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',usr,'role','authenticated')::text,true);
  PERFORM public.lc_set_enabled(co,true);
  INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash) VALUES(co,org,rfc,'2026-11-01',h);
  INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code)
    VALUES(ar,co,'105.01','Clientes','ACTIVO','DEUDORA',1,true,'105.01'),
          (sales,co,'401.01','Venta','INGRESOS','ACREEDORA',1,true,'401.01');
  INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,emisor_rfc,emisor_nombre,
    receptor_rfc,receptor_nombre,concepto_principal,moneda,tipo_cambio,total,subtotal,metodo_pago,xml_raw)
    VALUES(fiscal,co,fiscal,'2026-11-10T00:00:00Z','I','EMITIDO',rfc,'Prueba',cust,'Cliente',
      'Transporte','MXN',1,116,100,'PPD','<prueba/>');
  event:=gen_random_uuid(); v:=v+1;
  PERFORM public.lc_receive(h,msg||jsonb_build_object('id',event,'data',base,'version',v));
  ack:=public.lc_review(co,event,'approve',null,hdr||'{"fecha":"2026-11-10"}',
    jsonb_build_array(jsonb_build_object('accountId',ar,'cargo',116,'abono',0),
                      jsonb_build_object('accountId',sales,'cargo',0,'abono',116)));
  original:=ack->>'poliza_id';
  PERFORM pg_temp.verify_lc(original IS NOT NULL AND public.lc_posted(co,original,fiscal),'Póliza de control');
  prev:=public.lc_balances(co,'2026-12-31');

  -- Edición contable de una póliza integrada. Un reintento no agrega otra bitácora.
  PERFORM public.lc_change_concept(co,original,hdr->>'concepto','  Ajuste de descripción  ');
  PERFORM public.lc_change_concept(co,original,hdr->>'concepto','Ajuste de descripción');
  PERFORM pg_temp.verify_lc(
    (SELECT count(*)=1 AND bool_and(actor=usr AND new_concept='Ajuste de descripción'
      AND previous_concept=hdr->>'concepto') FROM public.lc_concept_log WHERE company_id=co AND poliza_id=original)
    AND public.lc_balances(co,'2026-12-31')=prev,'Edición auditada, idempotente y sin efecto en saldos');
  BEGIN
    PERFORM public.lc_change_concept(co,original,hdr->>'concepto','Edición obsoleta');
    RAISE EXCEPTION 'Se sobrescribió un cambio concurrente';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM<>'LC_CONCEPT_CHANGED' THEN RAISE; END IF;
  END;
  BEGIN
    DELETE FROM public.polizas WHERE company_id=co AND id=original;
    RAISE EXCEPTION 'Se borró una póliza integrada';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM<>'LC_JOURNAL_LINKED' THEN RAISE; END IF;
  END;

  -- P1-04. Sólo el cruce íntegro puede reutilizar la póliza.
  ack:=public.lc_receive(h,msg||jsonb_build_object('id',gen_random_uuid(),'data',base,'version',1,'source',gen_random_uuid()));
  PERFORM pg_temp.verify_lc(ack->>'status'='linked' AND ack->>'poliza_id'=original,'Cruce íntegro');
  FOR delta IN SELECT value FROM jsonb_array_elements('[
    {"rfc":"CCC010101CCC"},{"date":"2026-11-18"},{"amount":150},{"method":"PUE"},
    {"xml":"<otro/>"},{"currency":"USD"},{"state":"pending"},{"issue":"Distribución incompleta"},
    {"issue":"El RFC no coincide","rfc":"CCC010101CCC"},{"state":"excluded"}]') LOOP
    ack:=public.lc_receive(h,msg||jsonb_build_object('id',gen_random_uuid(),'data',base||delta,'version',1,'source',gen_random_uuid()));
    PERFORM pg_temp.verify_lc(ack->>'status'=CASE WHEN delta->>'state'='excluded' THEN 'superseded' ELSE 'blocked' END
      AND ack->>'poliza_id' IS NULL AND (delta->>'issue' IS NULL OR ack->>'reason'=delta->>'issue'),
      'No ocultar discrepancia '||delta::text);
  END LOOP;

  -- P1-01. Un vínculo de otra fuente y las bajas sin evidencia no permiten reversión.
  ack:=public.lc_receive(h,msg||jsonb_build_object('id',gen_random_uuid(),'data',cancelled,'version',1,'source',gen_random_uuid()));
  PERFORM pg_temp.verify_lc(ack->>'status'='blocked','UUID de origen sin historial');
  FOR delta IN SELECT value FROM jsonb_array_elements('[
    {"rfc":"CCC010101CCC","amount":150,"reference":"F-DISTINTA"},{"rfc":"CCC010101CCC"},{"amount":150},
    {"reference":"F-DISTINTA"},{"date":"2026-11-12"},{"method":"PUE"},{"thirdParty":"otro"},
    {"uuid":null},{"fiscalCancellationConfirmed":false},{"cancelledOn":null},{"issue":"Sin evidencia"}]') LOOP
    event:=gen_random_uuid(); v:=v+1;
    ack:=public.lc_receive(h,msg||jsonb_build_object('id',event,'data',cancelled||delta,'version',v));
    PERFORM pg_temp.verify_lc(ack->>'status'='blocked' AND
      (SELECT previous_poliza_id IS NULL FROM public.lc_proposals WHERE id=event),'Baja discrepante '||delta::text);
    failed:=false;
    BEGIN PERFORM public.lc_review(co,event,'approve',null,hdr,'[]');
    EXCEPTION WHEN raise_exception THEN failed:=SQLERRM='LC_REVIEW_BLOCKED'; END;
    PERFORM pg_temp.verify_lc(failed AND public.lc_balances(co,'2026-12-31')=prev,'Rechazo sin impacto contable');
  END LOOP;

  -- Si cambió la Bóveda después de recibir la propuesta, deshacer la reversión completa.
  event:=gen_random_uuid(); v:=v+1;
  datum:=msg||jsonb_build_object('id',event,'data',cancelled,'version',v);
  ack:=public.lc_receive(h,datum);
  PERFORM pg_temp.verify_lc(ack->>'status'='pending' AND public.lc_receive(h,datum)=ack,'Baja verificada e idempotente');
  UPDATE public.cfdi_documents SET receptor_rfc='CCC010101CCC' WHERE id=fiscal;
  failed:=false;
  BEGIN PERFORM public.lc_review(co,event,'approve',null,hdr,'[]');
  EXCEPTION WHEN raise_exception THEN failed:=SQLERRM='LC_DOCUMENT_MISMATCH'; END;
  PERFORM pg_temp.verify_lc(failed AND public.lc_balances(co,'2026-12-31')=prev,'Revalidación antes de afectar saldos');
  UPDATE public.cfdi_documents SET receptor_rfc=cust WHERE id=fiscal;
  -- Este escenario parte de un período ya verificado para aislar la prueba de recepción.
  INSERT INTO public.sat_watch(doc,company_id,uuid,checked_at,verified)
    SELECT id,co,upper(uuid),now(),status_sat FROM public.cfdi_documents WHERE company_id=co;
  INSERT INTO public.period_locks(company_id,ejercicio,periodo,is_locked) VALUES(co,2026,11,true);
  BEGIN
    PERFORM public.lc_change_concept(co,original,'Ajuste de descripción','Periodo cerrado');
    RAISE EXCEPTION 'Se editó una póliza de un mes cerrado';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM<>'LC_PERIOD_LOCKED' THEN RAISE; END IF;
  END;
  ack:=public.lc_review(co,event,'approve',null,hdr,'[]');
  PERFORM pg_temp.verify_lc(ack->>'status'='approved' AND NOT public.lc_posted(co,original,fiscal)
    AND (SELECT status_sat='CANCELADO' AND poliza_id IS NULL FROM public.cfdi_documents WHERE id=fiscal)
    AND (public.lc_balances(co,'2026-11-30')->>'cxc')::numeric=116
    AND (public.lc_balances(co,'2026-12-31')->>'cxc')::numeric=0,'Baja confirmada en mes abierto sin reescribir noviembre');

  -- P1-03. La inversión nunca se reutiliza aunque llegue otra versión activa.
  v:=v+1;
  ack:=public.lc_receive(h,msg||jsonb_build_object('id',gen_random_uuid(),'version',v,'data',cancelled||'{"cancelledOn":"2026-12-03"}'));
  PERFORM pg_temp.verify_lc(ack->>'status'='linked' AND ack->>'poliza_id' IS NULL,'Baja repetida sin segunda reversión');
  -- El CFDI ya está cancelado y desvinculado. La siguiente versión debe
  -- mantener la identidad de la operación, aunque ya no pueda revertir nada.
  FOR delta IN SELECT value FROM jsonb_array_elements('[
    {"amount":150},{"rfc":"CCC010101CCC"},{"date":"2026-11-11"},{"method":"PUE"},
    {"thirdParty":"otro"},{"reference":"F-DISTINTA"}]') LOOP
    v:=v+1;
    datum:=msg||jsonb_build_object('id',gen_random_uuid(),'version',v,'data',cancelled||delta);
    ack:=public.lc_receive(h,datum);
    PERFORM pg_temp.verify_lc(ack->>'status'='blocked' AND ack->>'poliza_id' IS NULL AND public.lc_receive(h,datum)=ack
      AND (SELECT count(*)=2 FROM public.polizas WHERE company_id=co),'Baja repetida discrepante '||delta::text);
  END LOOP;
  ack:=public.lc_receive(h,msg||jsonb_build_object('id',gen_random_uuid(),'source',gen_random_uuid(),'version',1,'data',cancelled));
  PERFORM pg_temp.verify_lc(ack->>'status'='blocked','Baja ya contabilizada desde otro origen');
  v:=v+1;
  ack:=public.lc_receive(h,msg||jsonb_build_object('id',gen_random_uuid(),'version',v,'data',base));
  PERFORM pg_temp.verify_lc(ack->>'status'='blocked' AND ack->>'poliza_id' IS NULL
    AND (SELECT count(*)=2 FROM public.polizas WHERE company_id=co),'Reactivación requiere cotejo');
  PERFORM pg_temp.verify_lc(NOT has_function_privilege('authenticated','public.lc_posted(text,text,text)','EXECUTE')
    AND NOT has_function_privilege('anon','public.lc_receive(text,jsonb)','EXECUTE'),'Helpers internos sin acceso directo');
END $suite$;
ROLLBACK;
