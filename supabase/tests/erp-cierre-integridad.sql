-- Empresa sintética. Probar por importe, cuenta y ejercicio con ambos contratos públicos.
BEGIN;
INSERT INTO auth.users(id,email) VALUES ('81000000-0000-4000-8000-000000000045','cierre45@example.test');
INSERT INTO public.organizations(id,name,owner_user_id)
  VALUES ('org45','Ensayo','81000000-0000-4000-8000-000000000045');
INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal,current_year,current_period)
  VALUES ('comp45','81000000-0000-4000-8000-000000000045','org45','Ensayo','AAA010101AAA','601','64000',2026,12);
INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,sat_group_code,initial_balance)
  VALUES ('bank45','comp45','102-01-001','Bancos','ACTIVO','DEUDORA',3,'102.01',50),
         ('cash45','comp45','101-01-001','Caja','ACTIVO','DEUDORA',3,'101.01',0),
         ('income45','comp45','401-01-001','Ingresos','INGRESOS','ACREEDORA',3,'401.01',50),
         ('cost45','comp45','501-01-001','Costos','COSTOS','DEUDORA',3,'501.01',0),
         ('expense45','comp45','601-01-001','Gastos','GASTOS','DEUDORA',3,'601.01',0),
         ('profit45','comp45','305-01-001','Utilidad','CAPITAL','ACREEDORA',3,'305.01',0),
         ('loss45','comp45','305-02-001','Pérdida','CAPITAL','DEUDORA',3,'305.02',0);
INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto)
  VALUES ('prior45','comp45','DIARIO',1,'2025-11-30',2025,11,'Ejercicio anterior'),
         ('dec45','comp45','DIARIO',1,'2026-12-31',2026,12,'Diciembre'),
         ('usd45','comp45','DIARIO',1,'2026-12-31',2026,13,'Ajuste USD');
INSERT INTO public.poliza_movements(id,poliza_id,account_id,account_code,account_name,cargo,abono,referencia)
  SELECT t.id,t.pid,a.id,a.code,a.name,t.cargo,t.abono,CASE WHEN t.pid='usd45' THEN 'CIERRE-USD-13' ELSE '' END
  FROM (VALUES ('a45','prior45','bank45',9,0),('b45','prior45','income45',0,9),
    ('c45','dec45','income45',0,100.01),('d45','dec45','cost45',40,0),
    ('e45','dec45','expense45',10.01,0),('f45','dec45','bank45',50,0),
    ('g45','usd45','expense45',4.99,0),('h45','usd45','bank45',0,4.99))
    t(id,pid,aid,cargo,abono) JOIN public.accounts a ON a.id=t.aid;
INSERT INTO public.period_locks(company_id,ejercicio,periodo,is_locked) VALUES ('comp45',2026,12,true);
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims='{"sub":"81000000-0000-4000-8000-000000000045","role":"authenticated"}';
DO $tests$
DECLARE
  profit jsonb:='[{"account_id":"income45","cargo":100.01,"account_code":"ignorar"},
    {"account_id":"cost45","abono":40},{"account_id":"expense45","abono":15},
    {"account_id":"profit45","abono":45.01}]';
  loss jsonb:='[{"accountId":"loss45","cargo":4.99},{"accountId":"income45","cargo":100.01},
    {"accountId":"cost45","abono":40},{"accountId":"expense45","abono":65}]';
  even jsonb:='[{"accountId":"income45","cargo":105},{"accountId":"cost45","abono":40},
    {"accountId":"expense45","abono":65}]';
  invalid jsonb;
  first_close jsonb;
  next_close jsonb;
  closing_id text;
BEGIN
  SET CONSTRAINTS ALL IMMEDIATE;
  SET CONSTRAINTS ALL DEFERRED;
  FOREACH invalid IN ARRAY ARRAY[
    '[{"account_id":"bank45","cargo":20},{"account_id":"cash45","abono":20}]'::jsonb,
    jsonb_set(profit,'{3,account_id}','"loss45"'),
    jsonb_set(jsonb_set(profit,'{0,cargo}','100.02'),'{3,abono}','45.02'),
    profit||'[{"account_id":"cost45","cargo":1},{"account_id":"cost45","abono":1}]'::jsonb
  ] LOOP
    BEGIN
      PERFORM public.close_year_poliza_atomic('comp45',2026,'{}',invalid);
      RAISE EXCEPTION 'Se aceptó una partida cuadrada ajena al resultado vigente';
    EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'CIERRE_DESACTUALIZADO:%' THEN RAISE; END IF; END;
  END LOOP;
  FOREACH invalid IN ARRAY ARRAY[
    jsonb_set(profit,'{0,referencia}','"CIERRE-USD-13"'),
    jsonb_set(profit,'{0,cargo_me}','1'),
    jsonb_set(profit,'{0,accountId}','"bank45"'),
    jsonb_set(profit,'{0,cfdi_uuid}','"ajeno"')
  ] LOOP
    BEGIN
      PERFORM public.erp_close_year('comp45',2026,'{}',invalid,true);
      RAISE EXCEPTION 'Se admitió una mezcla de ajustes, documentos o identificadores';
    EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'Partida doble%' THEN RAISE; END IF; END;
  END LOOP;
  first_close:=public.erp_close_year('comp45',2026,'{}',profit,false);
  closing_id:=first_close->>'polizaId';
  IF (first_close->>'utilidadTraspasada')::numeric IS DISTINCT FROM 45.01
    OR NOT EXISTS (SELECT FROM public.poliza_movements WHERE poliza_id=closing_id
      AND account_code='401-01-001' AND cargo=100.01 AND referencia='CIERRE-13')
    OR NOT EXISTS (SELECT FROM public.companies WHERE id='comp45' AND current_period=12)
    THEN RAISE EXCEPTION 'Falló el cierre con diciembre bloqueado y ajuste USD'; END IF;
  -- Otro usuario guardó un gasto P13 entre la lectura del navegador y el reintento.
  PERFORM public.upsert_poliza_atomic('comp45',
    '{"id":"extra45","fecha":"2026-12-31","ejercicio":2026,"periodo":13,"tipo":"DIARIO","concepto":"Gasto"}',
    '[{"accountId":"expense45","cargo":50},{"accountId":"bank45","abono":50}]');
  BEGIN
    PERFORM public.close_year_poliza_atomic('comp45',2026,'{}',profit);
    RAISE EXCEPTION 'La copia desactualizada sustituyó el cierre';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'CIERRE_DESACTUALIZADO:%' THEN RAISE; END IF; END;
  IF NOT EXISTS (SELECT FROM public.poliza_movements WHERE poliza_id=closing_id
      AND account_id='profit45' AND abono=45.01)
    OR NOT EXISTS (SELECT FROM public.companies WHERE id='comp45' AND current_period=12)
    THEN RAISE EXCEPTION 'El fallo alteró el cierre o el periodo'; END IF;
  next_close:=public.close_year_poliza_atomic('comp45',2026,'{}',loss);
  IF (next_close->>'utilidadTraspasada')::numeric IS DISTINCT FROM -4.99
    OR next_close->>'polizaId' IS DISTINCT FROM closing_id
    OR next_close->>'folio' IS DISTINCT FROM first_close->>'folio'
    OR NOT EXISTS (SELECT FROM public.poliza_movements WHERE poliza_id=closing_id
      AND account_id='loss45' AND cargo=4.99) THEN RAISE EXCEPTION 'Traspaso de pérdida incorrecto'; END IF;
  PERFORM public.upsert_poliza_atomic('comp45',
    '{"id":"extra45b","fecha":"2026-12-31","ejercicio":2026,"periodo":13,"tipo":"DIARIO","concepto":"Ingreso"}',
    '[{"accountId":"bank45","cargo":4.99},{"accountId":"income45","abono":4.99}]');
  next_close:=public.erp_close_year('comp45',2026,'{}',even,false);
  SET CONSTRAINTS ALL IMMEDIATE;
  IF (next_close->>'utilidadTraspasada')::numeric IS DISTINCT FROM 0
    OR (SELECT count(*) FROM public.poliza_movements WHERE poliza_id=closing_id)<>3
    OR EXISTS (SELECT FROM public.polizas p JOIN public.poliza_movements m ON p.id=m.poliza_id
      WHERE p.company_id='comp45' AND p.ejercicio=2026 AND m.account_id IN ('income45','cost45','expense45')
      GROUP BY m.account_id HAVING sum(cargo-abono)<>0)
    OR (SELECT count(*) FROM public.poliza_movements WHERE poliza_id='usd45'
      AND referencia='CIERRE-USD-13' AND cargo+abono=4.99 AND id IN ('g45','h45'))<>2
    OR NOT public.is_period_locked('comp45',2026,12)
    THEN RAISE EXCEPTION 'El cierre en cero dejó saldos o alteró un ajuste'; END IF;
END $tests$;

-- Sin códigos 305 ni alias, el motor elige la primera cuenta afectable de capital por código.
RESET ROLE;
INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal,current_year,current_period)
  VALUES ('other45','81000000-0000-4000-8000-000000000045','org45','Ensayo B','BBB010101BBB','601','64000',2027,10);
INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,sat_group_code,initial_balance)
  VALUES ('income45b','other45','401-01-001','Ventas','INGRESOS','ACREEDORA',3,'401.01',21),
         ('bank45b','other45','102-01-001','Banco','ACTIVO','DEUDORA',3,'102.01',21),
         ('capital45c','other45','320-01-001','Capital B','CAPITAL','ACREEDORA',3,'320.01',0),
         ('capital45b','other45','310-01-001','Capital A','CAPITAL','ACREEDORA',3,'310.01',0);
SET LOCAL ROLE authenticated;
DO $fallback$
DECLARE
  answer jsonb;
  many jsonb;
BEGIN
  SET CONSTRAINTS ALL DEFERRED;
  answer:=public.erp_close_year('other45',2027,'{}',
    '[{"accountId":"income45b","cargo":21},{"accountId":"capital45b","abono":21}]',false);
  SET CONSTRAINTS ALL IMMEDIATE;
  IF NOT EXISTS (SELECT FROM public.poliza_movements WHERE poliza_id=answer->>'polizaId'
      AND account_id='capital45b' AND abono=21) THEN RAISE EXCEPTION 'Se perdió la compatibilidad sin 305'; END IF;
  SELECT jsonb_agg(CASE WHEN n%2=0 THEN '{"accountId":"income45b","cargo":1}'::jsonb
    ELSE '{"accountId":"capital45b","abono":1}'::jsonb END) INTO many FROM generate_series(1,500) n;
  BEGIN
    PERFORM public.erp_close_year('other45',2027,'{}',many,false);
    RAISE EXCEPTION 'Se permitió un cierre duplicado';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'CIERRE_DESACTUALIZADO:%' THEN RAISE; END IF; END;
  BEGIN
    PERFORM public.erp_close_year('other45',2027,'{}',many||(many->0),false);
    RAISE EXCEPTION 'Se aceptaron 501 partidas';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'Datos de cierre incompletos%' THEN RAISE; END IF; END;
END $fallback$;
ROLLBACK;
