-- Sólo PostgreSQL local. Ninguna fila sobrevive a esta prueba.
BEGIN;
INSERT INTO auth.users(id,email) VALUES ('81000000-0000-4000-8000-000000000036','audit@example.test');
INSERT INTO public.organizations(id,name,owner_user_id)
  VALUES ('org36','Ensayo','81000000-0000-4000-8000-000000000036');
INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
SELECT v, '81000000-0000-4000-8000-000000000036','org36','Empresa',r,'601','64000'
FROM (VALUES ('bank36','ABC010101ZA0'), ('53ac239a-c77d-4116-9426-62ef50194036','ABC010101ZA1')) c(v,r);
INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,sat_group_code)
SELECT a,'bank36',a,a,'ACTIVO','DEUDORA',3,'102.01' FROM unnest(ARRAY['102.01','102.02','105.01']) AS a;
INSERT INTO public.bank_statement_lines(id,company_id,account_id,fecha,ejercicio,periodo,referencia,descripcion,cargo_banco,abono_banco)
SELECT 'line'||i,'bank36','102.02','2026-10-02',2026,10,'test','Prueba',200,0 FROM generate_series(1,2) i;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"81000000-0000-4000-8000-000000000036","role":"authenticated"}',true);

DO $test$
DECLARE
  plan jsonb := '[{"accountId":"105.01","cargo":200,"abono":0},{"accountId":"102.02","cargo":0,"abono":200}]';
  first_id text;
  replay jsonb;
  company text := '53ac239a-c77d-4116-9426-62ef50194036';
  payload jsonb := '{
    "company":{"id":"53ac239a-c77d-4116-9426-62ef50194036","name":"Empresa","rfc":"ABC010101ZA1","regimenFiscal":"601","codigoPostal":"64000"},
    "cfdis":[{"id":"doc36","uuid":"F463218A-1166-401E-A502-000000000036","fecha":"2026-11-01T02:00:00Z",
      "tipoComprobante":"I","direction":"RECIBIDO","emisorRfc":"AAA010101AAA","emisorNombre":"P",
      "receptorRfc":"ABC010101ZA1","receptorNombre":"Empresa","conceptoPrincipal":"Servicio",
      "moneda":"USD","tipoCambio":1,"subtotal":200,"total":232,"ivaTrasladado":32,
      "art5IvaClassification":"EXENTO","tipoCambioInvalido":true,"exportacion":"02",
      "informacionGlobal":{"periodicidad":"01"},"cartaPorte":{"version":"3.1"}}]
  }';
BEGIN
  IF public.erp_count('bank36','bank',2026,10,'') IS DISTINCT FROM 2
     OR public.erp_count('bank36','bank',2026,10,'102.01') IS DISTINCT FROM 0
     OR public.erp_count('bank36','bank',2026,9,'') IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'Corte bancario incorrecto'; END IF;
  first_id := public.erp_post_bank_line('bank36','line1',plan)->>'id';
  replay := public.erp_post_bank_line('bank36','line1',plan);
  IF first_id IS NULL OR replay->>'id' IS DISTINCT FROM first_id OR replay->>'reused' IS DISTINCT FROM 'true'
    OR public.erp_count('bank36','bank',2026,10,'') IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'El reintento no recuperó el vínculo'; END IF;
  BEGIN
    PERFORM public.erp_post_bank_line('bank36','line1',replace(plan::text,'105.01','102.01')::jsonb);
    RAISE EXCEPTION 'Se ignoró una contracuenta distinta';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE '%otras partidas%' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.erp_post_bank_line('bank36','line2',replace(plan::text,'200','150')::jsonb);
    RAISE EXCEPTION 'Se aceptó un importe distinto';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'La partida bancaria no coincide%' THEN RAISE; END IF;
  END;
  IF (SELECT count(*) FROM public.company_audit_logs WHERE company_id='bank36' AND action='POLIZA_CREATE' AND entity_id=first_id) <> 1
    OR (SELECT count(*) FROM public.polizas WHERE company_id='bank36') <> 1
    OR (SELECT sum(m.abono) FROM public.poliza_movements m WHERE account_id='102.02') IS DISTINCT FROM 200
    OR EXISTS(SELECT FROM public.bank_statement_lines WHERE id='line2' AND matched_movement_id IS NOT NULL)
    THEN RAISE EXCEPTION 'Quedó un asiento o enlace parcial'; END IF;

  -- Desconciliar explícitamente abre una nueva operación, no un reintento.
  UPDATE public.bank_statement_lines SET matched_movement_id=NULL WHERE id='line1';
  IF public.erp_post_bank_line('bank36','line1',plan)->>'id' IS NOT DISTINCT FROM first_id
    THEN RAISE EXCEPTION 'Se reutilizó un asiento desconciliado'; END IF;
  IF public.restore_company_backup_atomic(payload) IS DISTINCT FROM to_jsonb(company) THEN
    RAISE EXCEPTION 'Identificador de restauración alterado'; END IF;
  IF NOT EXISTS (SELECT FROM public.cfdi_documents WHERE id='doc36' AND tipo_cambio_invalido
    AND art5_iva_classification='EXENTO' AND exportacion='02' AND informacion_global->>'periodicidad'='01'
    AND carta_porte->>'version'='3.1' AND fecha='2026-11-01T02:00:00Z'::timestamptz)
    OR public.erp_count(company,'pending',2026,10,'') IS DISTINCT FROM 0
    OR (SELECT pending_cfdis_count FROM public.get_despacho_monitor_summary(2026,10) WHERE company_id=company) IS DISTINCT FROM 0
    THEN RAISE EXCEPTION 'El respaldo o el conteo perdió el estado fiscal'; END IF;
  -- Formato histórico sin metadatos fiscales.
  PERFORM public.restore_company_backup_atomic(payload #- '{cfdis,0,tipoCambioInvalido}' #- '{cfdis,0,art5IvaClassification}'
    #- '{cfdis,0,exportacion}' #- '{cfdis,0,cartaPorte}' #- '{cfdis,0,informacionGlobal}');
  IF public.erp_count(company,'pending',2026,10,'') IS DISTINCT FROM 1
     OR public.erp_count(company,'pending',2026,11,'') IS DISTINCT FROM 0
    THEN RAISE EXCEPTION 'El respaldo histórico no conservó el periodo'; END IF;
END $test$;
ROLLBACK;
