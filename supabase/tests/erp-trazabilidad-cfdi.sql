-- Mismo contrato que usan lc_review y las pólizas automáticas, con datos ficticios.
BEGIN;
INSERT INTO auth.users(id,email) VALUES ('81000000-0000-4000-8000-000000000046','prueba46@example.test');
INSERT INTO public.organizations(id,name,owner_user_id) VALUES ('org46','Ensayo','81000000-0000-4000-8000-000000000046');
INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
  VALUES ('comp46','81000000-0000-4000-8000-000000000046','org46','Ensayo','AAA010101AAA','601','64000');
INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,sat_group_code)
  SELECT 'acc46-'||n,'comp46',c,c,'ACTIVO','DEUDORA',3,'102.01' FROM (VALUES('a','102.01'),('b','102.02')) acct(n,c);
INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,emisor_rfc,emisor_nombre,
  receptor_rfc,receptor_nombre,concepto_principal,total,subtotal,moneda,status_sat,xml_raw,deductible_pct)
  SELECT 'doc46-'||n,'comp46',n||'0000000-0000-4000-8000-000000000046','2026-10-22','I','RECIBIDO',
    'BBB010101BBB','Proveedor','AAA010101AAA','Prueba','Ensayo',25,25,'MXN','VIGENTE','<test/>',90
  -- La clave histórica es sensible a mayúsculas. El ID distingue b de B.
  FROM unnest(ARRAY['a','b','B','c','d']) AS n;

DO $trace$
DECLARE
  a text:='A0000000-0000-4000-8000-000000000046';
  b text:='B0000000-0000-4000-8000-000000000046';
  c text:='C0000000-0000-4000-8000-000000000046';
  d text:='D0000000-0000-4000-8000-000000000046';
  header jsonb:='{"id":"pol46","tipo":"DIARIO","fecha":"2026-10-22","ejercicio":2026,"periodo":10,"concepto":"Prueba"}';
  moves jsonb:='[{"account_id":"acc46-a","cargo":25},{"account_id":"acc46-b","abono":25}]';
  batch jsonb;
  attempt record;
BEGIN
  PERFORM set_config('request.jwt.claims','{"sub":"81000000-0000-4000-8000-000000000046","role":"authenticated"}',true);
  SET LOCAL ROLE authenticated;
  FOR attempt IN SELECT * FROM (VALUES
    ('cabecera',header||jsonb_build_object('cfdiUuid',c),moves,ARRAY[a],ARRAY['doc46-a']),
    ('partida',header,jsonb_set(moves,'{0,cfdi_uuid}',to_jsonb(b)),ARRAY[a],ARRAY['doc46-a']),
    ('lista',header,moves,ARRAY[a,b],ARRAY['doc46-a']),
    ('lista incompleta',header,moves,ARRAY[a],ARRAY['doc46-a','doc46-b']),
    ('id repetido',header,moves,ARRAY[a],ARRAY['doc46-a','doc46-a']),
    ('UUID duplicado',header,moves,ARRAY[b],ARRAY['doc46-b','doc46-B']),
    ('id vacío',header,moves,ARRAY[b],ARRAY[' '])
  ) AS cases(label,h,m,uuids,ids) LOOP
    BEGIN
      PERFORM public.upsert_poliza_atomic('comp46',attempt.h,attempt.m,attempt.uuids,attempt.ids,35);
      RAISE EXCEPTION 'Se aceptó una contradicción en % y se actualizaron % comprobantes',attempt.label,
        (SELECT count(*) FROM public.cfdi_documents WHERE company_id='comp46' AND poliza_id='pol46' AND deductible_pct=35);
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM NOT LIKE 'CFDI_UUID_MISMATCH:%' THEN RAISE; END IF;
    END;
    IF EXISTS (SELECT FROM public.polizas WHERE id='pol46')
      OR EXISTS (SELECT FROM public.poliza_movements WHERE poliza_id='pol46')
      OR EXISTS (SELECT FROM public.poliza_cfdis WHERE poliza_id='pol46')
      OR EXISTS (SELECT FROM public.cfdi_documents WHERE company_id='comp46' AND (poliza_id IS NOT NULL OR deductible_pct<>90))
      THEN RAISE EXCEPTION 'Quedaron cambios tras rechazar %',attempt.label; END IF;
  END LOOP;

  -- Dos documentos, cada uno con su propia partida doble. El orden de los ID no determina el UUID.
  batch:=jsonb_set(jsonb_set(moves,'{0,cfdi_uuid}',to_jsonb(a)),'{1,cfdi_uuid}',to_jsonb(a))
      || jsonb_set(jsonb_set(moves,'{0,cfdiUuid}',to_jsonb(b)),'{1,cfdiUuid}',to_jsonb(b));
  PERFORM public.upsert_poliza_atomic('comp46',header||jsonb_build_object('cfdiUuid',lower(a)),
    batch,ARRAY[a,b],ARRAY['doc46-b','doc46-a'],35);
  IF (SELECT count(*) FROM public.cfdi_documents WHERE company_id='comp46' AND id IN ('doc46-a','doc46-b')
       AND poliza_id='pol46' AND deductible_pct=35)<>2
    OR (SELECT array_agg(cfdi_uuid ORDER BY cfdi_uuid) FROM public.poliza_cfdis WHERE poliza_id='pol46')
        IS DISTINCT FROM ARRAY[a,b]
    OR (SELECT array_agg(cfdi_uuid ORDER BY line_position) FROM public.poliza_movements WHERE poliza_id='pol46')
        IS DISTINCT FROM ARRAY[a,a,b,b]
    OR NOT EXISTS (SELECT FROM public.cfdi_documents WHERE id='doc46-B' AND poliza_id IS NULL AND deductible_pct=90)
    OR NOT EXISTS (SELECT FROM public.cfdi_documents WHERE id='doc46-c' AND poliza_id IS NULL AND deductible_pct=90)
    THEN RAISE EXCEPTION 'Se alteraron las partidas, los enlaces o las deducciones del lote'; END IF;

  -- Reintento con otro ID de póliza y un documento ya ocupado. No reclamar parcialmente el nuevo.
  BEGIN
    PERFORM public.upsert_poliza_atomic('comp46',header||'{"id":"retry46"}',moves,ARRAY[b,c],ARRAY['doc46-b','doc46-c'],15);
    RAISE EXCEPTION 'Se duplicó un CFDI en una segunda póliza';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'CFDI_ALREADY_LINKED:%' THEN RAISE; END IF; END;
  IF EXISTS (SELECT FROM public.polizas WHERE id='retry46')
    OR NOT EXISTS (SELECT FROM public.cfdi_documents WHERE id='doc46-c' AND poliza_id IS NULL AND deductible_pct=90)
    THEN RAISE EXCEPTION 'El reintento dejó cambios parciales'; END IF;

  -- La revisión de LibreCarga envía los ID y deja vacía la lista explícita de UUID.
  PERFORM public.upsert_poliza_atomic('comp46',header||jsonb_build_object('id','lc46','cfdiUuid',c),
    jsonb_set(jsonb_set(moves,'{0,cfdiUuid}',to_jsonb(c)),'{1,cfdiUuid}',to_jsonb(c)),
    ARRAY[]::text[],ARRAY['doc46-c'],NULL);
  -- Las pólizas manuales sin ID conservan el enlace por UUID.
  PERFORM public.upsert_poliza_atomic('comp46',header||'{"id":"manual46"}',moves,ARRAY[d]);
  SET CONSTRAINTS ALL IMMEDIATE;
  IF NOT EXISTS (SELECT FROM public.cfdi_documents WHERE id='doc46-c' AND poliza_id='lc46' AND deductible_pct=90)
    OR NOT EXISTS (SELECT FROM public.poliza_cfdis WHERE poliza_id='lc46' AND cfdi_uuid=c)
    THEN RAISE EXCEPTION 'Se perdió el vínculo usado por LibreCarga'; END IF;
  IF NOT EXISTS (SELECT FROM public.cfdi_documents WHERE id='doc46-d' AND poliza_id='manual46')
    OR NOT EXISTS (SELECT FROM public.poliza_cfdis WHERE poliza_id='manual46' AND cfdi_uuid=d)
    THEN RAISE EXCEPTION 'Se perdió el vínculo manual'; END IF;
  RESET ROLE;
END $trace$;
ROLLBACK;
