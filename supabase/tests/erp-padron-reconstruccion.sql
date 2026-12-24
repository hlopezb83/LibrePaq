-- Comparación de dos escenarios independientes con importes inventados, sin cargar archivos.
BEGIN;
DO $trial$
DECLARE
  u uuid:=gen_random_uuid(); item text; block_name text; starting numeric; rebuilt numeric;
  expected int:=783; settings jsonb:='{"reason":"Ejercicio local de control","version":0}';
BEGIN
  INSERT INTO auth.users(id,email) VALUES(u,u||'@example.test');
  INSERT INTO public.user_profiles(id,email,platform_role,status) VALUES(u,u||'@example.test','NONE','ACTIVO')
    ON CONFLICT(id) DO UPDATE SET platform_role='NONE',status='ACTIVO';
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES('qa-compare','Ensayo',u);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    SELECT c,u,'qa-compare','Ensayo',r,'601','64000' FROM (VALUES
      ('qa-history','AAA010101AAA'),('qa-empty','BBB010101BBB')) v(c,r);
  INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,currency)
    SELECT c.id||n,c.id,k,'Prueba',t,nat,3,true,s,'MXN'
    FROM public.companies c CROSS JOIN (VALUES
      ('bank','102-01-001','ACTIVO','DEUDORA','102.01'),
      ('other','401-01-010','INGRESOS','ACREEDORA','401.01')) v(n,k,t,nat,s)
    WHERE c.id IN ('qa-history','qa-empty');
  INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto,origin,review_status)
    SELECT 'ph-'||i,'qa-history','INGRESO',i,make_date(2026,period_number,8),2026,period_number,'Prueba','ADD_AUTO','APROBADA'
    FROM (SELECT i,CASE WHEN i<=576 THEN 1+(i-1)%9 WHEN i<=682 THEN 10 WHEN i<=751 THEN 11 ELSE 12 END AS period_number
      FROM generate_series(1,expected) i) s;
  INSERT INTO public.poliza_movements(id,poliza_id,account_id,account_code,account_name,cargo,abono)
    SELECT j.id||a.id,j.id,a.id,a.code,a.name,CASE WHEN a.type='ACTIVO' THEN j.folio ELSE 0 END,
      CASE WHEN a.type='ACTIVO' THEN 0 ELSE j.folio END
    FROM public.polizas j JOIN public.accounts a ON a.company_id=j.company_id WHERE j.company_id='qa-history';
  -- Metadato de ensayo con bytes inventados. No es un PDF ni usa Storage.
  INSERT INTO public.fiscal_evidence(id,company_id,month,payload,digest,pdf)
    VALUES(gen_random_uuid(),'qa-history',202601,'{}',repeat('f',64),decode('0102','hex'));
  INSERT INTO public.erp27_pilot VALUES('qa-empty'),('qa-history');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.delete_company_cascade('qa-history');
    RAISE EXCEPTION 'La empresa con evidencia debió quedar protegida.';
  EXCEPTION WHEN foreign_key_violation THEN
    GET STACKED DIAGNOSTICS block_name=CONSTRAINT_NAME;
    IF block_name<>'fiscal_evidence_company_id_fkey' THEN RAISE; END IF;
  END;
  IF (SELECT count(*) FROM public.polizas WHERE company_id='qa-history')<>expected THEN
    RAISE EXCEPTION 'Se perdió la trazabilidad de las pólizas originales.'; END IF;
  SELECT sum(cargo) INTO starting FROM public.get_company_movement_summary_rpc('qa-history',2026)
    WHERE account_id='qa-historybank';
  IF starting IS DISTINCT FROM 306936::numeric THEN RAISE EXCEPTION 'Saldo anterior inesperado.'; END IF;
  FOREACH item IN ARRAY ARRAY['qa-history','qa-empty'] LOOP
    PERFORM public.bank_registry(item,'activate',settings);
  END LOOP;
  SELECT sum(cargo) INTO rebuilt FROM public.get_company_movement_summary_rpc('qa-history',2026)
    WHERE account_id='qa-historybank';
  IF starting IS DISTINCT FROM rebuilt OR EXISTS(SELECT FROM public.get_company_movement_summary_rpc('qa-empty',2026))
    THEN RAISE EXCEPTION 'El control cambió el mayor histórico o inventó un saldo en los libros nuevos.'; END IF;
  IF EXISTS(SELECT FROM public.bank_statement_lines WHERE company_id IN ('qa-history','qa-empty'))
    THEN RAISE EXCEPTION 'La activación no puede generar renglones bancarios.'; END IF;
  RESET ROLE;
  IF (SELECT count(*) FROM public.fiscal_evidence WHERE company_id='qa-history')<>1
    OR (SELECT count(*) FROM public.poliza_movements WHERE account_id='qa-historybank')<>expected
    THEN RAISE EXCEPTION 'No se preservó el expediente o detalle.'; END IF;
END $trial$;
ROLLBACK;
