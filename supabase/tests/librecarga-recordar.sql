BEGIN;
DO $test$
DECLARE
  actor uuid:=gen_random_uuid(); org uuid:=gen_random_uuid(); co text:='recuerdo-'||org;
  bill text; pending uuid; proof jsonb; draft jsonb; rule jsonb; ref jsonb; ack jsonb;
  entry jsonb; header jsonb; xml0 text;
BEGIN
  INSERT INTO auth.users(id,email) VALUES(actor,actor||'@example.test');
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Reglas',actor);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,actor,co,'Prueba','XAXX010101001','601','64000');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  PERFORM public.lc_set_enabled(co,true);
  INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code)
    VALUES(co||'a',co,'501-01-002','Aéreo','COSTOS','DEUDORA',3,true,'501.01'),
      (co||'c',co,'501-01-001','Flete','COSTOS','DEUDORA',3,true,'501.01'),
      (co||'aux',co,'201-01-001','Proveedor','PASIVO','ACREEDORA',3,true,'201.01'),
      (co||'t',co,'118-01-001','IVA','ACTIVO','DEUDORA',3,true,'118.01');
  INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash)
    VALUES(co,org,'XAXX010101001','2026-01-01',md5(co)||md5(co));
  INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(co,'party:supplier:demo',co||'aux');
  FOR i IN 1..3 LOOP
    bill:=upper(gen_random_uuid()::text); pending:=gen_random_uuid();
    xml0:='<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4"><cfdi:Conceptos>'||
      '<cfdi:Concepto ClaveProdServ="78101800" Descripcion="Flete nacional'||
      CASE WHEN i=2 THEN ' especial' ELSE '' END ||'" Importe="100"/></cfdi:Conceptos></cfdi:Comprobante>';
    INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,emisor_rfc,emisor_nombre,
      receptor_rfc,receptor_nombre,concepto_principal,moneda,total,subtotal,metodo_pago,xml_raw,iva_trasladado)
      VALUES(bill,co,bill,'2026-01-08','I','RECIBIDO','CCC010101CC1','Proveedor','XAXX010101001',
        'Empresa','Flete nacional','MXN',116,100,'PPD',xml0,16);
    ack:=public.lc_receive(md5(co)||md5(co),jsonb_build_object('org',org,'kind','purchase','source',gen_random_uuid(),
      'id',pending,'version',1,'data',jsonb_build_object('date','2026-01-08','amount',116,'currency','MXN','rate',1,
      'uuid',bill,'rfc','CCC010101CC1','method','PPD','state','active','reference','Compra-'||i,'thirdParty','demo')));
    IF ack->>'status' IS DISTINCT FROM 'pending' THEN RAISE EXCEPTION 'Factura %',ack; END IF;
    BEGIN
      PERFORM public.lc_reclass_origin(co,pending);
      RAISE EXCEPTION 'Se ofreció guardar una propuesta aún pendiente';
    EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_RECLASS_ORIGIN' THEN RAISE; END IF; END;
    header:=jsonb_build_object('tipo','DIARIO','fecha','2026-01-08');
    entry:=jsonb_build_array(
      jsonb_build_object('accountId',co||'c','cargo',100,'abono',0),
      jsonb_build_object('accountId',co||'t','cargo',16,'abono',0),
      jsonb_build_object('accountId',co||'aux','abono',116,'cargo',0));
    IF i>1 THEN
      ref:=jsonb_build_object('id',rule->>'id','version',1,'targetId',co||'c');
      header:=header||jsonb_build_object('reclassRules',jsonb_build_array(ref));
      entry:=jsonb_set(entry,'{0,reclassRule}',ref);
    END IF;
    IF i=2 THEN
      BEGIN
        PERFORM public.lc_review(co,pending,'approve',NULL,header,entry);
        RAISE EXCEPTION 'Una coincidencia parcial activó la regla';
      EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_RECLASS_RULE' THEN RAISE; END IF; END;
      IF (SELECT status FROM public.lc_proposals WHERE id=pending)<>'pending' THEN RAISE EXCEPTION 'Faltó rollback'; END IF;
      CONTINUE;
    END IF;
    ack:=public.lc_review(co,pending,'approve',NULL,header,entry);
    IF ack->>'status' IS DISTINCT FROM 'approved' THEN RAISE EXCEPTION 'No se registró la decisión %',ack; END IF;
    IF i=1 THEN
      proof:=public.lc_reclass_origin(co,pending);
      draft:=(proof-ARRAY['supplier','date','targetCode','targetName'])||
        jsonb_build_object('category','flete','validFrom',proof->>'date','validTo',NULL,'active',true);
      BEGIN
        PERFORM public.lc_reclass_rule(co,draft||jsonb_build_object('targetId',co||'a'));
        RAISE EXCEPTION 'Aceptó cambiar la cuenta de origen';
      EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_RECLASS_ORIGIN' THEN RAISE; END IF; END;
      rule:=public.lc_reclass_rule(co,draft);
      IF rule->>'sourceEvent' IS DISTINCT FROM pending::text OR rule->>'satCode' IS DISTINCT FROM '78101800'
        THEN RAISE EXCEPTION 'Falta el origen verificable'; END IF;
      BEGIN
        PERFORM public.lc_reclass_rule(co,draft);
        RAISE EXCEPTION 'Se duplicó la regla';
      EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_RECLASS_OVERLAP' THEN RAISE; END IF; END;
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT FROM public.lc_approval_rules WHERE company_id=co AND event_id=pending
    AND rule_id=(rule->>'id')::uuid AND version=1) THEN RAISE EXCEPTION 'Falta el vínculo a la regla'; END IF;
  rule:=public.lc_reclass_rule(co,rule||'{"active":false}');
  IF rule->>'version'<>'2' OR rule->>'active'<>'false' THEN RAISE EXCEPTION 'No se desactivó la regla'; END IF;
END $test$;
SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;
