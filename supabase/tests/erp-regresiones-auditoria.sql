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
  payload := jsonb_set(payload,'{cfdis,0,fiscalColumns}',
    '{"base_iva_16":200,"iva_16":32,"ieps_retenido":3.55,"sat_es_cancelable":"con aceptación",
      "tax_breakdown_json":{"original":true},"last_sat_check_at":"2026-11-03T00:00:00Z"}');
  payload := jsonb_set(payload,'{accountingRules}',
    '[{"id":"rule36","name":"Prueba","direction":"ANY","operationAccountCode":"102.01","isActive":false,"matchKeyword":"flete"}]');
  payload := payload || '{
    "thirdParties":[{"id":"party36","rfc":"AAA010101AAA","nombre":"Proveedor","tipoOperacionDiot":"87",
      "tipoTerceroDiot":"15","regionFronteriza":"SUR","art5IvaClassification":"MIXTO","deductiblePct":37.625}],
    "polizaPedimentos":[{"id":"customs36","poliza_id":"b36p","num_pedimento":"ENSAYO","aduana":"QA",
      "patente":"TEST","ejercicio":2026,"fecha_pedimento":"2026-10-15","moneda":"EUR","pais_origen":"ESP",
      "valor_aduanal":250,"igi":25,"dta":3,"iva_importacion":40,"tipo_cambio":21.123456,"created_at":"2026-10-15T16:00:00Z"}],
    "accounts":[{"id":"b36a","code":"102.03"},{"id":"b36b","code":"105.03"}],
    "polizas":[{"id":"b36p","tipo":"DIARIO","folio":1,"fecha":"2026-10-15T16:00:00Z","ejercicio":2026,"periodo":10,
      "movements":[{"id":"b36m","accountId":"b36a","cargo":101.25},{"id":"b36n","accountId":"b36b","abono":101.25}]}],
    "bankStatementLines":[{"id":"b36l","accountId":"b36a","fecha":"2026-10-15T16:00:00Z","ejercicio":2026,
      "periodo":10,"abonoBanco":101.25,"matchedMovementId":"b36m"}],
    "bankStatementMatches":[{"id":"b36x","bankLineId":"b36l","movementId":"b36m","polizaId":"b36p",
      "matchedAmount":101.25,"matchType":"MANUAL"}]
  }'::jsonb;
  IF public.restore_company_backup_atomic(payload) IS DISTINCT FROM to_jsonb(company) THEN
    RAISE EXCEPTION 'Identificador de restauración alterado'; END IF;
  IF NOT EXISTS (SELECT FROM public.cfdi_documents WHERE id='doc36' AND tipo_cambio_invalido
    AND base_iva_16=200 AND iva_16=32 AND ieps_retenido=3.55 AND sat_es_cancelable='con aceptación'
    AND tax_breakdown_json->>'original'='true' AND last_sat_check_at='2026-11-03T00:00:00Z'
    AND EXISTS (SELECT FROM public.accounting_rules WHERE id='rule36' AND direction='ANY'
      AND NOT is_active AND match_keyword='flete')
    AND art5_iva_classification='EXENTO' AND exportacion='02' AND informacion_global->>'periodicidad'='01'
    AND carta_porte->>'version'='3.1' AND fecha='2026-11-01T02:00:00Z'::timestamptz)
    OR public.erp_count(company,'pending',2026,10,'') IS DISTINCT FROM 0
    OR (SELECT pending_cfdis_count FROM public.get_despacho_monitor_summary(2026,10) WHERE company_id=company) IS DISTINCT FROM 0
    THEN RAISE EXCEPTION 'El respaldo o el conteo perdió el estado fiscal'; END IF;
  IF NOT EXISTS (SELECT FROM public.third_parties WHERE id='party36' AND company_id=company
     AND tipo_operacion_diot='87' AND region_fronteriza='SUR' AND deductible_pct=37.625 AND art5_iva_classification='MIXTO')
    OR NOT EXISTS (SELECT FROM public.poliza_pedimentos WHERE id='customs36' AND poliza_id='b36p'
     AND moneda='EUR' AND pais_origen='ESP' AND tipo_cambio=21.123456 AND valor_aduanal=250) THEN
    RAISE EXCEPTION 'Restauración incompleta de tercero o pedimento'; END IF;
  IF NOT EXISTS (SELECT FROM public.bank_statement_matches b
    JOIN public.poliza_movements m ON m.id=b.movement_id AND m.poliza_id=b.poliza_id
    WHERE b.id='b36x' AND b.company_id=company AND b.matched_amount=101.25 AND b.match_type='MANUAL')
    THEN RAISE EXCEPTION 'Se perdió el enlace, importe u origen manual de la conciliación'; END IF;
  -- Formato histórico sin metadatos fiscales.
  PERFORM public.restore_company_backup_atomic(payload #- '{cfdis,0,fiscalColumns}' #- '{cfdis,0,tipoCambioInvalido}' #- '{cfdis,0,art5IvaClassification}'
    #- '{cfdis,0,exportacion}' #- '{cfdis,0,cartaPorte}' #- '{cfdis,0,informacionGlobal}');
  IF public.erp_count(company,'pending',2026,10,'') IS DISTINCT FROM 1
     OR public.erp_count(company,'pending',2026,11,'') IS DISTINCT FROM 0
    THEN RAISE EXCEPTION 'El respaldo histórico no conservó el periodo'; END IF;
END $test$;
ROLLBACK;
