-- Comprobantes emitidos en febrero con pago en enero y sin fecha indexada.
BEGIN;
DO $test$
DECLARE
  owner_id uuid := gen_random_uuid();
  co text := 'periodo_' || owner_id;
  doc text;
  payload text;
  kind text;
BEGIN
  INSERT INTO auth.users(id,email) VALUES(owner_id,owner_id||'@example.test');
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Prueba de candados',owner_id);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,owner_id,co,'Prueba','XAXX010101001','601','64000');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated')::text,true);
  FOREACH kind IN ARRAY ARRAY['P','N','I','indexado','addenda'] LOOP
    doc := co || kind;
    payload := CASE kind
      WHEN 'N' THEN '<nomina12:Nomina FechaPago="2026-01-30"/>'
      WHEN 'addenda' THEN '<cfdi:Addenda><Pago FechaPago="2026-01-31"/></cfdi:Addenda>'
      ELSE '<pago20:Pago FechaPago="2026-01-31T12:30:00"/>' END;
    INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,emisor_rfc,emisor_nombre,
      receptor_rfc,receptor_nombre,concepto_principal,moneda,tipo_cambio,total,subtotal,metodo_pago,xml_raw,fecha_pago)
      VALUES(doc,co,gen_random_uuid()::text,'2026-02-08T00:00:00Z',CASE WHEN length(kind)=1 THEN kind ELSE 'P' END,
      'RECIBIDO','CCC010101CCC','Prueba','XAXX010101001','Cliente','Operación','MXN',1,100,100,'PUE',
      '<cfdi:Comprobante>'||payload||'</cfdi:Comprobante>',CASE WHEN kind='indexado' THEN '2026-02-02' END);
  END LOOP;

  -- Este escenario mide los candados después de una verificación satisfactoria.
  INSERT INTO public.sat_watch(doc,company_id,uuid,checked_at,verified)
    SELECT id,co,upper(uuid),now(),status_sat FROM public.cfdi_documents WHERE company_id=co;
  INSERT INTO public.period_locks(company_id,ejercicio,periodo,is_locked) VALUES(co,2026,1,true);
  FOREACH kind IN ARRAY ARRAY['P','N'] LOOP
    BEGIN
      DELETE FROM public.cfdi_documents WHERE id=co||kind;
      RAISE EXCEPTION 'El cierre de enero permitió borrar un documento de tipo %', kind;
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM NOT LIKE 'PERIOD_LOCKED:%' THEN RAISE; END IF;
    END;
    BEGIN
      UPDATE public.cfdi_documents SET fecha_pago='2026-02-08' WHERE id=co||kind;
      RAISE EXCEPTION 'El cierre de enero permitió mover un documento de tipo %', kind;
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM NOT LIKE 'PERIOD_LOCKED:%' THEN RAISE; END IF;
    END;
  END LOOP;
  BEGIN
    UPDATE public.cfdi_documents SET fecha_pago=NULL WHERE id=co||'indexado';
    RAISE EXCEPTION 'Se permitió trasladar un pago al mes cerrado';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'PERIOD_LOCKED:%' THEN RAISE; END IF;
  END;
  DELETE FROM public.cfdi_documents WHERE id IN (co||'I',co||'indexado',co||'addenda');
  IF (SELECT count(*) FROM public.cfdi_documents WHERE company_id=co) <> 2 THEN
    RAISE EXCEPTION 'El cierre afectó documentos ajenos a enero';
  END IF;
  UPDATE public.period_locks SET is_locked=false WHERE company_id=co AND ejercicio=2026 AND periodo=1;
  INSERT INTO public.period_locks(company_id,ejercicio,periodo,is_locked) VALUES(co,2026,2,true);
  DELETE FROM public.cfdi_documents WHERE id IN (co||'P',co||'N');
  IF EXISTS (SELECT FROM public.cfdi_documents WHERE company_id=co) THEN
    RAISE EXCEPTION 'El cierre de febrero bloqueó los pagos de enero';
  END IF;
END $test$;
ROLLBACK;
