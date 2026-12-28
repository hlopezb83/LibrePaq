-- Cobro de agosto. El sustituto se emitió en diciembre por un monto distinto.
BEGIN;
INSERT INTO auth.users(id,email) VALUES
 ('81000000-0000-4000-8000-000000000001','reps-a@example.test'),
 ('81000000-0000-4000-8000-000000000002','reps-b@example.test');
INSERT INTO public.organizations(id,name,owner_user_id)
VALUES ('reps','Demo','81000000-0000-4000-8000-000000000001');
INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
SELECT id,owner_user_id,id,'Demo','PRF010101AA1','601','64000' FROM public.organizations WHERE id='reps';
INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,sat_group_code)
VALUES ('rep-acc','reps','102','Banco','ACTIVO','DEUDORA',1,'102');
INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto,created_at)
SELECT 'rep-pol-'||i,'reps','INGRESO',i,'2026-08-14',2026,8,'Cobro','2026-08-14' FROM generate_series(5,6) i;
INSERT INTO public.poliza_movements(id,poliza_id,account_id,account_code,account_name,cargo,abono,line_position)
SELECT 'rep-mov-'||i||j,'rep-pol-'||i,'rep-acc','102','Banco',j,1-j,j+1
FROM generate_series(5,6) i CROSS JOIN generate_series(0,1) j;
INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,fecha_pago,tipo_comprobante,direction,serie,folio,
 emisor_rfc,emisor_nombre,receptor_rfc,receptor_nombre,concepto_principal,clave_prod_serv,moneda,tipo_cambio,
 subtotal,descuento,iva_trasladado,total,metodo_pago,forma_pago,uso_cfdi,status_sat,xml_raw)
SELECT 'rep-'||i,'reps',stamp,CASE WHEN i=187 THEN '2026-12-28' ELSE '2026-08-19' END::timestamptz,
 '2026-08-14','P','EMITIDO','P',i,'PRF010101AA1','Demo','AAA010101AAA','Cliente','Pago','84111506','MXN',1,
 100,0,16,116,'PUE','03','CP01',CASE WHEN i=30 THEN 'CANCELADO' ELSE 'VIGENTE' END,
 CASE WHEN i=31 THEN '<CfdiRelacionados' ELSE format(
 '<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:p="http://www.sat.gob.mx/Pagos20"
    xmlns:t="http://www.sat.gob.mx/TimbreFiscalDigital" TipoDeComprobante="P">%s
    <cfdi:Emisor Rfc="PRF010101AA1"/><cfdi:Receptor Rfc="AAA010101AAA"/>
    <cfdi:Complemento><p:Pagos><p:Pago FechaPago="2026-08-14T00:00:00" MonedaP="MXN" Monto="%s">
    <p:DoctoRelacionado IdDocumento="55555555-5555-4555-8555-555555555555" NumParcialidad="%s"/>
    </p:Pago></p:Pagos><t:TimbreFiscalDigital UUID="%s"/></cfdi:Complemento></cfdi:Comprobante>',
 CASE WHEN i=21 THEN '' ELSE format(
    '<cfdi:CfdiRelacionados TipoRelacion="%s"><cfdi:CfdiRelacionado UUID="00000000-0000-4000-8000-000000000021"/></cfdi:CfdiRelacionados>',
    CASE WHEN i=29 THEN '01' ELSE '04' END) END,
 CASE WHEN i=187 THEN '113.01' ELSE '116.00' END,CASE WHEN i=28 THEN 2 ELSE 1 END,stamp) END
FROM (SELECT i,'00000000-0000-4000-8000-'||lpad(i::text,12,'0') stamp FROM unnest(ARRAY[21,28,29,30,31,187]) i) t;
UPDATE public.cfdi_documents SET estatus_cancelacion='En proceso' WHERE id='rep-21';
INSERT INTO public.sat_checks(company_id,doc,uuid,status,source,checked_at)
  SELECT company_id,id,uuid,status_sat,'manual','2026-12-28T15:00:00Z' FROM public.cfdi_documents WHERE id='rep-21';
DO $file$
DECLARE res jsonb; term text;
BEGIN
  FOREACH term IN ARRAY ARRAY['P21','P187'] LOOP
    res:=public.erp27_mcp_file('reps',jsonb_build_object('folio',term));
    IF jsonb_array_length(res->'documents') IS DISTINCT FROM 2
      OR jsonb_array_length(res->'substitutions') IS DISTINCT FROM 1
      OR res#>>'{substitutions,0,cancellationReceipt}' IS DISTINCT FROM 'unknown'
      OR res#>>'{documents,0,cancellationStatus}' IS DISTINCT FROM 'En proceso'
      OR res#>>'{documents,0,satSource}' IS DISTINCT FROM 'manual'
      OR res#>>'{documents,1,satSource}' IS DISTINCT FROM 'vault'
      OR res#>>'{documents,1,satCheckedAt}' IS NOT NULL
      THEN RAISE EXCEPTION 'REP, fuente o trámite incorrectos %',res; END IF;
  END LOOP;
  IF has_function_privilege('anon','public.erp_cfdi_checks(text,text[])','EXECUTE')
    OR public.erp_cfdi_checks('reps',array_fill('rep-21'::text,ARRAY[101]))<>'{}'
    THEN RAISE EXCEPTION 'Comprobación sin límites'; END IF;
  UPDATE public.cfdi_documents SET estatus_cancelacion='Solicitud rechazada' WHERE id='rep-21';
  res:=public.erp27_mcp_file('reps','{"folio":"P187"}');
  IF res#>>'{documents,0,cancellationStatus}' IS DISTINCT FROM 'Solicitud rechazada'
    OR res#>>'{documents,0,satStatus}' IS DISTINCT FROM 'VIGENTE'
    OR res#>>'{substitutions,0,cancellationReceipt}' IS DISTINCT FROM 'unknown'
    THEN RAISE EXCEPTION 'El rechazo no acredita la cancelación ni el acuse'; END IF;
  UPDATE public.cfdi_documents SET estatus_cancelacion='En proceso' WHERE id='rep-21';
END $file$;
SET LOCAL ROLE authenticated;
DO $test$
DECLARE
  q jsonb := '{"year":2026,"month":8,"scope":"CURRENT","tab":"PENDING","kind":"ALL","method":"ALL","payment":"ALL","status":"ALL","search":"","sort":null,"dir":"desc"}';
  res jsonb; lookup jsonb; term text;
BEGIN
  PERFORM set_config('request.jwt.claims','{"sub":"81000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
  IF (public.erp_cfdi_checks('reps',ARRAY['rep-21'])#>>'{rep-21,satCheckedAt}')::timestamptz
        IS DISTINCT FROM '2026-12-28T15:00:00Z'::timestamptz
    THEN RAISE EXCEPTION 'No se conservó la fecha verificada'; END IF;
  FOREACH term IN ARRAY ARRAY['rep-21','rep-187'] LOOP
    res:=public.erp_cfdi_checks('reps',ARRAY[term])->term;
    IF res->>'uuid' IS DISTINCT FROM (SELECT uuid FROM public.cfdi_documents WHERE id=term)
      OR res->>'satStatus' IS DISTINCT FROM 'VIGENTE'
      OR res#>>'{substitutions,0,originalFolio}' IS DISTINCT FROM 'P21'
      OR res#>>'{substitutions,0,replacementFolio}' IS DISTINCT FROM 'P187'
      OR res#>>'{substitutions,0,cancellationStatus}' IS DISTINCT FROM 'En proceso'
      OR res#>>'{substitutions,0,cancellationReceipt}' IS DISTINCT FROM 'unknown'
      THEN RAISE EXCEPTION 'Faltó el par autorizado del REP %',res; END IF;
  END LOOP;
  IF has_function_privilege('anon','public.erp_rep_sustitutos(text,text[])','EXECUTE')
     OR (SELECT count(*) FROM public.erp_rep_pares('reps'))<>1 THEN RAISE EXCEPTION 'Relaciones incorrectas'; END IF;
  res:=public.erp_cfdi_index('reps',q);
  IF res->'ids' ? 'rep-21' OR NOT (res->'pending' ?& ARRAY['rep-187','rep-28','rep-29'])
     OR public.erp_count('reps','pending',2026,8,'')<>4 THEN RAISE EXCEPTION 'Pendientes %',res; END IF;
  lookup:=q || '{"month":12,"tab":"ALL","kind":"P","scope":"ALL"}'::jsonb;
  FOREACH term IN ARRAY ARRAY['P187',' p187 ','P-187','00000000-0000-4000-8000-000000000187'] LOOP
    lookup:=lookup || jsonb_build_object('search',term);
    IF public.erp_cfdi_index('reps',lookup)->'ids' IS DISTINCT FROM '["rep-187"]'::jsonb
       OR public.erp_cfdi_index('reps',lookup || '{"scope":"CURRENT"}')->'ids' IS DISTINCT FROM '[]'::jsonb
       OR public.erp_cfdi_index('reps',lookup || '{"scope":"CURRENT","month":8}')->'ids' IS DISTINCT FROM '["rep-187"]'::jsonb
       OR public.erp_cfdi_index('reps',lookup || '{"year":2025}')->'ids' IS DISTINCT FROM '[]'::jsonb
       OR public.erp_cfdi_index('reps',lookup || '{"tab":"RECIBIDO"}')->'ids' IS DISTINCT FROM '[]'::jsonb
       THEN RAISE EXCEPTION 'Búsqueda por fecha del pago y folio %',term; END IF;
  END LOOP;
  BEGIN
    UPDATE public.cfdi_documents SET poliza_id='rep-pol-6' WHERE id='rep-21';
    RAISE EXCEPTION 'Permitió contabilizar el original';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'Este cobro tiene un REP%' THEN RAISE; END IF; END;
  UPDATE public.cfdi_documents SET poliza_id='rep-pol-5' WHERE id='rep-187';
  BEGIN
    INSERT INTO public.poliza_cfdis(id,company_id,poliza_id,cfdi_uuid)
    SELECT 'rep-enlace','reps','rep-pol-6',uuid FROM public.cfdi_documents WHERE id='rep-21';
    RAISE EXCEPTION 'Permitió asociar un segundo soporte';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'Este cobro tiene un REP%' THEN RAISE; END IF; END;
  res:=public.erp_rep_sustitutos('reps',ARRAY['rep-21','rep-28']);
  IF res IS DISTINCT FROM '{"rep-21":{"uuid":"00000000-0000-4000-8000-000000000187","folio":"P187","polizaId":"rep-pol-5","polizaFolio":"INGRESO-5"}}'::jsonb
     OR public.erp_count('reps','pending',2026,8,'')<>3
     OR NOT EXISTS (SELECT FROM public.cfdi_documents WHERE id='rep-21' AND status_sat='VIGENTE' AND poliza_id IS NULL)
     THEN RAISE EXCEPTION 'Vínculo incorrecto %',res; END IF;
  PERFORM set_config('request.jwt.claims','{"sub":"81000000-0000-4000-8000-000000000002","role":"authenticated"}',true);
  IF public.erp_cfdi_checks('reps',ARRAY['rep-21'])<>'{}'::jsonb
    THEN RAISE EXCEPTION 'La fecha revela un comprobante ajeno'; END IF;
  IF public.erp_rep_sustitutos('reps',ARRAY['rep-21'])<>'{}'::jsonb THEN RAISE EXCEPTION 'Cruce entre empresas'; END IF;
  IF public.erp_cfdi_index('reps',lookup || '{"search":"P187"}')->'ids' IS DISTINCT FROM '[]'::jsonb
    THEN RAISE EXCEPTION 'Búsqueda fuera de la empresa autorizada'; END IF;
END $test$;

-- Reproducir el editor manual. Primero se registró P21, después se importó P187.
DO $editor$
DECLARE
  anterior text:='00000000-0000-4000-8000-000000000021';
  vigente text:='00000000-0000-4000-8000-000000000187';
  h jsonb:='{"id":"rep-pol-5","tipo":"INGRESO","fecha":"2026-08-14","ejercicio":2026,"periodo":8,"concepto":"Cobro"}';
  m jsonb:='[{"account_id":"rep-acc","cargo":1},{"account_id":"rep-acc","abono":1}]';
BEGIN
  PERFORM set_config('request.jwt.claims','{"sub":"81000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
  UPDATE public.cfdi_documents SET poliza_id=NULL, status_sat='CANCELADO' WHERE id='rep-187';
  PERFORM public.upsert_poliza_atomic('reps',h||jsonb_build_object('cfdiUuid',anterior),m);
  UPDATE public.cfdi_documents SET status_sat='VIGENTE' WHERE id='rep-187';
  PERFORM public.upsert_poliza_atomic('reps',h||jsonb_build_object('cfdiUuid',anterior),m);
  BEGIN
    PERFORM public.upsert_poliza_atomic('reps',h||jsonb_build_object('cfdiUuid',anterior),
      jsonb_set(m,'{1,cfdi_uuid}',to_jsonb(vigente)));
    RAISE EXCEPTION 'Permitió el original y el sustituto en una póliza';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'Este cobro tiene un REP%' THEN RAISE; END IF; END;
  UPDATE public.cfdi_documents SET status_sat='CANCELADO' WHERE id='rep-21';
  PERFORM public.upsert_poliza_atomic('reps',h||jsonb_build_object('cfdiUuid',vigente),m);
  PERFORM public.upsert_poliza_atomic('reps',h||jsonb_build_object('cfdiUuid',vigente),m);
  BEGIN
    PERFORM public.upsert_poliza_atomic('reps',h||jsonb_build_object('id','rep-pol-6','cfdiUuid',vigente),m);
    RAISE EXCEPTION 'Permitió otra póliza con el sustituto ya contabilizado';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'Este cobro tiene un REP%' THEN RAISE; END IF; END;
  BEGIN
    UPDATE public.cfdi_documents SET poliza_id='rep-pol-6' WHERE id='rep-187';
    RAISE EXCEPTION 'Permitió reasignar el sustituto a otra póliza';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'Este cobro tiene un REP%' THEN RAISE; END IF; END;
  IF NOT EXISTS (SELECT FROM public.cfdi_documents WHERE id='rep-21' AND poliza_id IS NULL)
    OR NOT EXISTS (SELECT FROM public.cfdi_documents WHERE id='rep-187' AND poliza_id='rep-pol-5')
    OR NOT EXISTS (SELECT FROM public.poliza_cfdis WHERE poliza_id='rep-pol-5' AND cfdi_uuid=vigente)
    OR EXISTS (SELECT FROM public.poliza_cfdis WHERE poliza_id='rep-pol-6' OR cfdi_uuid=anterior)
    THEN RAISE EXCEPTION 'Se alteró la póliza del cobro'; END IF;
END $editor$;
RESET ROLE;
DO $accepted$
DECLARE report jsonb;
BEGIN
  report:=public.erp27_mcp_file('reps','{"folio":"P21"}');
  IF report#>>'{documents,0,satStatus}' IS DISTINCT FROM 'CANCELADO'
    OR report#>>'{documents,0,satCheckedAt}' IS NOT NULL
    OR report#>>'{journals,0,journalId}' IS DISTINCT FROM 'rep-pol-5'
    THEN RAISE EXCEPTION 'Se heredó una fecha de otro estado o se perdió el asiento'; END IF;
END $accepted$;
ROLLBACK;
