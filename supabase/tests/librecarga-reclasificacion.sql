BEGIN;
DO $test$
DECLARE
  actor uuid:=gen_random_uuid(); stranger uuid:=gen_random_uuid(); org uuid:=gen_random_uuid();
  co text:='qa-'||org; journal text:='p-'||org; fiscal text:=upper(gen_random_uuid()::text);
  reason text:='Soporte de transporte validado';
  xml0 text:='<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4"><cfdi:Conceptos><cfdi:Concepto ClaveProdServ="78101800" Descripcion="Flete nacional" Importe="101" Descuento="1"/></cfdi:Conceptos></cfdi:Comprobante>';
  row0 jsonb; decision jsonb; rule jsonb; earlier jsonb; ack jsonb; reverted jsonb; event_id uuid:=gen_random_uuid();
  snap jsonb; rev text; posted text; report jsonb; rule_ref jsonb;
BEGIN
  INSERT INTO auth.users(id,email) VALUES(actor,actor||'@example.test'),(stranger,stranger||'@example.test');
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Histórico',actor);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,actor,co,'Prueba','XAXX010101001','601','64000');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  BEGIN
    PERFORM public.lc_reclass_report(co,2026);
    RAISE EXCEPTION 'Acceso sin habilitación';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_FORBIDDEN' THEN RAISE; END IF; END;
  PERFORM public.lc_set_enabled(co,true);
  INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,initial_balance)
    VALUES(co||'g',co,'601-01-003','Gasto','GASTOS','DEUDORA',3,true,'601.01',0),
      (co||'c',co,'501-01-001','Flete','COSTOS','DEUDORA',3,true,'501.01',0),
      (co||'b',co,'102-01-001','Banco','ACTIVO','DEUDORA',3,true,'102.01',0),
      (co||'t',co,'118-01-001','IVA','ACTIVO','DEUDORA',3,true,'118.01',0);
  INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto,cfdi_uuid,origin,review_status)
    VALUES(journal,co,'DIARIO',1,'2026-01-09',2026,1,'Original',fiscal,'ADD_AUTO','APROBADA');
  INSERT INTO public.poliza_movements(id,poliza_id,account_id,account_code,account_name,cargo,abono,cfdi_uuid,cargo_me,abono_me,tipo_cambio)
    VALUES(co||'m',journal,co||'g','601-01-003','Gasto',2000,0,fiscal,100,0,20),
      (co||'v',journal,co||'t','118-01-001','IVA',320,0,fiscal,16,0,20),
      (co||'p',journal,co||'b','102-01-001','Banco',0,2320,fiscal,0,116,20);
  INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,emisor_rfc,emisor_nombre,
    receptor_rfc,receptor_nombre,concepto_principal,moneda,tipo_cambio,total,xml_raw,serie,folio,status_sat,metodo_pago,poliza_id)
    VALUES(fiscal,co,fiscal,'2026-01-08','I','RECIBIDO','CCC010101CC1','Proveedor','XAXX010101001','Empresa',
      'Flete nacional','USD',20,116,xml0,'ABC','001','VIGENTE','PUE',journal);
  IF public.lc_reclass_report(co,2026)#>>'{rows,0,issue}' IS DISTINCT FROM 'cutoff'
    THEN RAISE EXCEPTION 'Sin conexión no es elegible'; END IF;
  INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash)
    VALUES(co,org,'XAXX010101001','2026-01-01',md5(co)||md5(co));
  rule:=public.lc_reclass_rule(co,jsonb_build_object('kind','purchase','concept','FLETE','rfc','CCC010101CC1',
    'category','flete','validFrom','2026-01-08','validTo','2026-01-08','targetId',co||'c'));
  report:=public.lc_reclass_report(co,2026,1,0,'proveedor','pending');
  row0:=report#>'{rows,0}';
  IF report->>'total' IS DISTINCT FROM '1' OR row0->>'issue' IS NOT NULL OR (row0->>'amount')::numeric IS DISTINCT FROM 2000
    OR row0->>'date'<>'2026-01-08' OR row0->>'journalDate'<>'2026-01-09'
    OR row0#>>'{lines,0,discount}' IS DISTINCT FROM '1' OR rule->>'version' IS DISTINCT FROM '1'
    THEN RAISE EXCEPTION 'Informe incorrecto %',report; END IF;
  decision:=jsonb_build_object('movementId',row0->>'movementId','fingerprint',row0->>'fingerprint',
    'targetId',co||'c','reason',reason,'ruleId',rule->>'id','ruleVersion',1);

  IF has_table_privilege('authenticated','public.lc_reclassifications','SELECT')
    OR has_table_privilege('authenticated','public.lc_classification_rules','INSERT')
    OR has_function_privilege('authenticated','public.lc_reclass_post(text,text,text,boolean,text)','EXECUTE')
    OR has_function_privilege('anon','public.lc_reclass_report(text,int,int,int,text,text)','EXECUTE')
    THEN RAISE EXCEPTION 'Permisos directos'; END IF;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',stranger,'role','authenticated')::text,true);
  BEGIN
    PERFORM public.lc_reclass_apply(co,jsonb_build_array(decision));
    RAISE EXCEPTION 'Sesión ajena pudo aprobar';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_FORBIDDEN' THEN RAISE; END IF; END;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  BEGIN
    PERFORM public.lc_reclass_apply(co,jsonb_build_array(decision||jsonb_build_object('targetId',co||'b')));
    RAISE EXCEPTION 'Se aceptó reclasificar a bancos';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_RECLASS_TARGET' THEN RAISE; END IF; END;
  UPDATE public.cfdi_documents SET xml_raw=replace(xml0,'</cfdi:Conceptos>',
    '<cfdi:Concepto ClaveProdServ="001" Descripcion="Seguro" Importe="99"/></cfdi:Conceptos>') WHERE id=fiscal;
  IF public.lc_reclass_report(co,2026)#>>'{rows,0,issue}' IS DISTINCT FROM 'mixed'
    THEN RAISE EXCEPTION 'Se ignoró el segundo concepto'; END IF;
  BEGIN
    PERFORM public.lc_reclass_apply(co,jsonb_build_array(decision));
    RAISE EXCEPTION 'Aceptó un XML modificado';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_RECLASS_STALE' THEN RAISE; END IF; END;
  UPDATE public.cfdi_documents SET xml_raw=replace(xml0,'Flete nacional','Flete por cuenta y orden del comitente') WHERE id=fiscal;
  IF public.lc_reclass_report(co,2026)#>>'{rows,0,issue}' IS DISTINCT FROM 'third_party'
    THEN RAISE EXCEPTION 'Se aceptó una erogación de terceros'; END IF;
  UPDATE public.cfdi_documents SET xml_raw=replace(replace(xml0,'78101800','84121603'),
    'Flete nacional','COMPRA USD CON MXN') WHERE id=fiscal;
  IF public.lc_reclass_report(co,2026)#>>'{rows,0,issue}' IS DISTINCT FROM 'fx_trade'
    THEN RAISE EXCEPTION 'Compra de divisas tratada como gasto'; END IF;
  UPDATE public.cfdi_documents SET xml_raw=xml0 WHERE id=fiscal;
  INSERT INTO public.lc_proposals(id,company_id,kind,source,version,digest,data,status)
    VALUES(event_id,co,'purchase','test',1,'qa',jsonb_build_object('uuid',fiscal,'state','cancelled'),'blocked');
  IF public.lc_reclass_report(co,2026)#>>'{rows,0,issue}' IS DISTINCT FROM 'cancelled'
    THEN RAISE EXCEPTION 'Se omitió una cancelación pendiente'; END IF;
  UPDATE public.lc_proposals SET status='superseded' WHERE id=event_id;

  INSERT INTO public.lc_proposals(id,company_id,kind,source,version,digest,data,status)
    VALUES(gen_random_uuid(),co,'purchase','discrepancia',1,'qa',
      jsonb_build_object('uuid',fiscal,'state','active','issue','No coincide el proveedor'),'blocked');
  IF public.lc_reclass_report(co,2026)#>>'{rows,0,issue}' IS DISTINCT FROM 'document'
    THEN RAISE EXCEPTION 'Se omitió discrepancia con LibreCarga'; END IF;
  UPDATE public.lc_proposals SET status='superseded' WHERE company_id=co AND source='discrepancia';
  earlier:=rule;
  rule:=public.lc_reclass_rule(co,earlier||'{"concept":"Flete nacional"}');
  IF rule->>'version' IS DISTINCT FROM '2' OR jsonb_array_length(public.lc_reclass_rules(co))<>1
    THEN RAISE EXCEPTION 'Versión de equivalencia incorrecta'; END IF;
  BEGIN
    PERFORM public.lc_reclass_rule(co,earlier);
    RAISE EXCEPTION 'Edición pisó versión más reciente';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_RECLASS_STALE' THEN RAISE; END IF; END;
  BEGIN
    PERFORM public.lc_reclass_apply(co,jsonb_build_array(decision));
    RAISE EXCEPTION 'Aceptó regla antigua';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_RECLASS_STALE' THEN RAISE; END IF; END;
  row0:=public.lc_reclass_report(co,2026)#>'{rows,0}';
  decision:=decision||jsonb_build_object('fingerprint',row0->>'fingerprint','ruleVersion',2);
  IF (SELECT count(*) FROM public.polizas WHERE company_id=co)<>1 THEN RAISE EXCEPTION 'Impacto antes de aprobar'; END IF;
  SELECT jsonb_agg(m ORDER BY m.id) INTO snap FROM public.poliza_movements m WHERE m.poliza_id=journal;
  BEGIN
    PERFORM public.lc_reclass_apply(co,jsonb_build_array(decision,decision||'{"movementId":"inexistente"}'));
    RAISE EXCEPTION 'Lote incompleto aprobado';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_RECLASS_STALE' THEN RAISE; END IF; END;
  IF EXISTS (SELECT FROM public.lc_reclassifications WHERE company_id=co) THEN RAISE EXCEPTION 'Ajuste parcial'; END IF;
  ack:=public.lc_reclass_apply(co,jsonb_build_array(decision));
  posted:=ack#>>'{0,journalId}';
  IF posted IS NULL OR public.lc_reclass_apply(co,jsonb_build_array(decision))<>ack
    OR (SELECT count(*) FROM public.polizas WHERE company_id=co)<>2 OR NOT EXISTS(
      SELECT FROM public.polizas WHERE id=posted AND approved_by=actor::text AND review_status='APROBADA'
        AND tipo='DIARIO' AND cfdi_uuid IS NULL AND periodo=1 AND ejercicio=2026)
    OR NOT EXISTS (SELECT FROM public.poliza_movements WHERE poliza_id=posted AND account_id=co||'c'
      AND cargo=2000 AND cargo_me=100 AND tipo_cambio=20)
    OR NOT EXISTS (SELECT FROM public.poliza_movements WHERE poliza_id=posted AND account_id=co||'g'
      AND abono=2000 AND abono_me=100 AND tipo_cambio=20)
    OR (SELECT count(*) FROM public.poliza_movements WHERE poliza_id=posted)<>2
    THEN RAISE EXCEPTION 'Ajuste incorrecto'; END IF;
  IF public.lc_reclass_report(co,2026,0,0,'','adjusted')#>>'{rows,0,issue}' IS DISTINCT FROM 'adjusted'
    OR public.lc_reclass_report(co,2026)->>'total'<>'1' THEN RAISE EXCEPTION 'El ajuste se volvió candidato'; END IF;

  -- El original, el ajuste y el vínculo permanecen intactos incluso si se
  -- intenta revertir el CFDI por fuera del módulo.
  BEGIN
    UPDATE public.poliza_movements SET concepto='otro' WHERE id=co||'m';
    RAISE EXCEPTION 'Original editable';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_JOURNAL_LINKED' THEN RAISE; END IF; END;
  BEGIN
    DELETE FROM public.polizas WHERE id=posted;
    RAISE EXCEPTION 'Ajuste editable';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_JOURNAL_LINKED' THEN RAISE; END IF; END;
  BEGIN
    INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto,origin,review_status,reversed_poliza_id)
      VALUES(co||'cancel',co,'DIARIO',99,'2026-01-09',2026,1,'Cancelación','MANUAL','APROBADA',journal);
    RAISE EXCEPTION 'Cancelación sin reversión del ajuste';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_JOURNAL_LINKED' THEN RAISE; END IF; END;
  BEGIN
    UPDATE public.cfdi_documents SET poliza_id=NULL WHERE id=fiscal;
    RAISE EXCEPTION 'El XML quedó huérfano';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_JOURNAL_LINKED' THEN RAISE; END IF; END;
  INSERT INTO public.sat_watch(doc,company_id,uuid,verified,checked_at)
    VALUES(fiscal,co,fiscal,'VIGENTE',now()) ON CONFLICT(doc) DO UPDATE SET verified='VIGENTE',checked_at=now(),priority=0;
  INSERT INTO public.period_locks(company_id,ejercicio,periodo,is_locked) VALUES(co,2026,1,true);
  BEGIN
    PERFORM public.lc_reclass_reverse(co,(ack#>>'{0,adjustmentId}')::uuid,reason);
    RAISE EXCEPTION 'Reversión en periodo cerrado';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_PERIOD_LOCKED' THEN RAISE; END IF; END;
  UPDATE public.period_locks SET is_locked=false WHERE company_id=co AND ejercicio=2026 AND periodo=1;
  PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
  PERFORM public.sync_cfdi_sat_external_status(co,fiscal,'CANCELADO',NULL,NULL,NULL);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  report:=public.lc_reclass_report(co,2026);
  IF report#>>'{rows,0,cancellationPending}' IS DISTINCT FROM 'true' OR report#>>'{rows,0,issue}'<>'adjusted'
    THEN RAISE EXCEPTION 'La baja del SAT no quedó visible'; END IF;
  reverted:=public.lc_reclass_reverse(co,(ack#>>'{0,adjustmentId}')::uuid,'Baja posterior del SAT');
  rev:=reverted->>'journalId';
  IF rev IS NULL OR public.lc_reclass_reverse(co,(ack#>>'{0,adjustmentId}')::uuid,'Baja posterior del SAT')<>reverted
    OR (SELECT count(*) FROM public.polizas WHERE company_id=co)<>3
    OR EXISTS (SELECT FROM public.poliza_movements WHERE poliza_id IN (posted,rev) GROUP BY account_id
      HAVING sum(cargo-abono)<>0 OR sum(cargo_me-abono_me)<>0)
    OR (SELECT jsonb_agg(m ORDER BY m.id) FROM public.poliza_movements m WHERE m.poliza_id=journal)<>snap
    OR NOT EXISTS(SELECT FROM public.lc_reclassifications WHERE company_id=co AND lc_reclassifications.actor=auth.uid() AND reversed_by=auth.uid()
      AND reversal_journal_id=rev AND rule_version=2)
    THEN RAISE EXCEPTION 'Falta reversión exacta'; END IF;
  report:=public.lc_reclass_report(co,2026,0,0,'','reversed');
  IF report#>>'{rows,0,issue}' IS DISTINCT FROM 'cancelled'
    OR report#>>'{rows,0,reversalJournalId}' IS DISTINCT FROM rev
    OR report#>>'{rows,0,reversalReason}' IS DISTINCT FROM 'Baja posterior del SAT'
    THEN RAISE EXCEPTION 'La cancelación SAT se ignoró'; END IF;
  BEGIN
    PERFORM public.lc_reclass_apply(co,jsonb_build_array(decision));
    RAISE EXCEPTION 'Un reintento reactivó el ajuste revertido';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_RECLASS_STALE' THEN RAISE; END IF; END;

  -- Compras nuevas. Una regla obsoleta o que ya no corresponde al XML
  -- revierte toda la decisión sin cambiar la bandeja ni el diario.
  DECLARE
    bill text:=upper(gen_random_uuid()::text);
    pending uuid:=gen_random_uuid();
    entry jsonb;
    header jsonb;
  BEGIN
    INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code)
      VALUES(co||'aux',co,'201-01-001','Proveedor','PASIVO','ACREEDORA',3,true,'201.01');
    INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(co,'party:supplier:demo',co||'aux');
    INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,emisor_rfc,emisor_nombre,
      receptor_rfc,receptor_nombre,concepto_principal,moneda,total,subtotal,metodo_pago,xml_raw,iva_trasladado)
      VALUES(bill,co,bill,'2026-01-08','I','RECIBIDO','CCC010101CC1','Proveedor','XAXX010101001',
        'Empresa','Flete nacional','MXN',116,100,'PPD',xml0,16);
    ack:=public.lc_receive(md5(co)||md5(co),jsonb_build_object('org',org,'kind','purchase','source',gen_random_uuid(),
      'id',pending,'version',1,'data',jsonb_build_object('date','2026-01-08','amount',116,'currency','MXN','rate',1,
      'uuid',bill,'rfc','CCC010101CC1','method','PPD','state','active','reference','C1','thirdParty','demo')));
    IF ack->>'status' IS DISTINCT FROM 'pending' THEN RAISE EXCEPTION 'Factura %',ack; END IF;
    rule_ref:=jsonb_build_object('id',rule->>'id','version',2,'targetId',co||'c');
    header:=jsonb_build_object('tipo','DIARIO','fecha','2026-01-08','reclassRules',jsonb_build_array(rule_ref));
    entry:=jsonb_build_array(
      jsonb_build_object('accountId',co||'c','cargo',100,'abono',0,'reclassRule',rule_ref),
      jsonb_build_object('accountId',co||'t','cargo',16,'abono',0),
      jsonb_build_object('accountId',co||'aux','abono',116,'cargo',0));
    BEGIN
      PERFORM public.lc_review(co,pending,'approve',NULL,jsonb_set(header,'{reclassRules,0,version}','1'),
        jsonb_set(entry,'{0,reclassRule,version}','1'));
      RAISE EXCEPTION 'Aprobó con regla caducada';
    EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_RECLASS_STALE' THEN RAISE; END IF; END;
    BEGIN
      PERFORM public.lc_review(co,pending,'approve',NULL,header,jsonb_set(entry,'{0,accountId}',to_jsonb(co||'g')));
      RAISE EXCEPTION 'Aprobó en otra cuenta';
    EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_RECLASS_RULE' THEN RAISE; END IF; END;
    BEGIN
      UPDATE public.cfdi_documents SET xml_raw=replace(xml0,'Flete nacional','Honorarios') WHERE id=bill;
      PERFORM public.lc_review(co,pending,'approve',NULL,header,entry);
      RAISE EXCEPTION 'Aprobó sobre otro concepto';
    EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_RECLASS_RULE' THEN RAISE; END IF; END;
    ack:=public.lc_review(co,pending,'approve',NULL,header,entry);
    IF ack->>'status' IS DISTINCT FROM 'approved' OR NOT EXISTS (
      SELECT FROM public.lc_approval_rules h WHERE h.company_id=co AND h.event_id=pending
        AND h.version=2 AND h.journal_id=ack->>'poliza_id' AND h.actor=auth.uid())
      THEN RAISE EXCEPTION 'No se registró la decisión %',ack; END IF;
  END;
END $test$;
SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;
