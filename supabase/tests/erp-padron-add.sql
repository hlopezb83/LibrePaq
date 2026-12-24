BEGIN;
DO $test$
DECLARE
  u uuid:=gen_random_uuid(); f text; a text:='A0000000-0000-4000-8000-000000000016';
  b text:='B0000000-0000-4000-8000-000000000016';
  h jsonb:='{"id":"add-ok","tipo":"INGRESO","fecha":"2026-10-22","ejercicio":2026,"periodo":10,"concepto":"Prueba","origin":"ADD_AUTO"}';
  lines jsonb:='[{"account_id":"a-bank","cargo":25},{"account_id":"a-sale","abono":25}]';
  pay text:='<Pago FechaPago="2026-10-22T12:00:00" FormaDePagoP="03" MonedaP="MXN" Monto="12.50"/>';
  rep text; x record;
BEGIN
  rep:='<Comprobante><Complemento><Pagos>'||pay||pay||'</Pagos></Complemento></Comprobante>';
  INSERT INTO auth.users(id,email) VALUES(u,u||'@example.test');
  INSERT INTO public.user_profiles(id,email,platform_role,status) VALUES(u,u||'@example.test','NONE','ACTIVO')
    ON CONFLICT(id) DO UPDATE SET platform_role='NONE',status='ACTIVO';
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES('qa-add','Ensayo',u);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES ('qa-add',u,'qa-add','Ensayo','AAA010101AAA','601','64000');
  INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,currency)
    VALUES ('a-bank','qa-add','102-01-003','Prueba','ACTIVO','DEUDORA',3,true,'102.01','MXN'),
           ('a-sale','qa-add','401-01-001','Venta','INGRESOS','ACREEDORA',3,true,'401.01','MXN');
  INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,emisor_rfc,emisor_nombre,
    receptor_rfc,receptor_nombre,concepto_principal,total,subtotal,moneda,status_sat,xml_raw,forma_pago)
    SELECT id,'qa-add',uid,'2026-10-22',kind,'EMITIDO','AAA010101AAA','Prueba','BBB010101BBB',
      'Cliente','Ensayo',25,25,'MXN','VIGENTE',raw,form FROM (VALUES
      ('add-a',a,'I','<Comprobante FormaPago="03" MetodoPago="PUE"/>','03'),
      ('add-b',b,'P',rep,'99')) v(id,uid,kind,raw,form);
  INSERT INTO public.erp27_pilot VALUES('qa-add');
  -- Una confirmación SAT simulada mantiene el control de aprobación del piloto.
  PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
  FOR x IN SELECT id,uuid FROM public.cfdi_documents WHERE company_id='qa-add' LOOP
    IF NOT public.sat_confirm_manual('qa-add',x.id,x.uuid,public.sat_prepare_manual('qa-add',x.id,x.uuid),
       '{"status":"VIGENTE","code":"S - PRUEBA"}') THEN RAISE EXCEPTION 'Falta vigencia de ensayo'; END IF;
  END LOOP;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  SET LOCAL ROLE authenticated;
  PERFORM public.bank_registry('qa-add','accredit','{"version":0,"accountId":"a-bank","bank":"Prueba",
    "last4":"0012","validFrom":"2026-01-01","reason":"Documento cotejado"}');
  PERFORM public.bank_registry('qa-add','activate','{"version":1,"reason":"Aplicar control"}');
  RESET ROLE;
  -- Comprobar cada nodo y la suma sin confiar en la forma de la cabecera.
  PERFORM public.bank_registry_rep(rep,'MXN','2026-10-22',12.50,NULL);
  PERFORM public.bank_registry_rep(replace(rep,'MonedaP="MXN"','MonedaP="USD" TipoCambioP="19"'),
     'USD','2026-10-22',12.50,19);
  FOR x IN SELECT * FROM (VALUES
    ('<P/>','MXN'),(replace(rep,'12.50','12.51'),'MXN'),(replace(rep,'2026-10-22','2026-10-21'),'MXN'),
    (replace(rep,pay||pay,pay||replace(pay,'"03"','"04"')),'MXN'),
    (replace(rep,'MonedaP="MXN"','MonedaP="USD" TipoCambioP="1"'),'USD'),
    (replace(rep,'MonedaP="MXN"','MonedaP="USD"'),'USD')) v(body,unit) LOOP
    BEGIN
      PERFORM public.bank_registry_rep(x.body,x.unit,'2026-10-22',12.50,19);
      RAISE EXCEPTION 'Se aceptó REP inválido';
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM NOT LIKE '%del REP.%' AND SQLERRM NOT LIKE 'El nominal bancario%' THEN RAISE; END IF;
    END;
  END LOOP;
  FOREACH f IN ARRAY ARRAY['01','04','15','17','30','99','PPD','03'] LOOP
    UPDATE public.cfdi_documents SET forma_pago=CASE WHEN f='PPD' THEN '03' ELSE f END,
        metodo_pago=CASE WHEN f='PPD' THEN 'PPD' ELSE 'PUE' END WHERE id='add-a';
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM public.upsert_poliza_atomic('qa-add',h||jsonb_build_object('cfdiUuid',a),
        jsonb_set(lines,'{0,cfdi_uuid}',to_jsonb(a)),ARRAY[a],ARRAY['add-a'],NULL);
      IF f<>'03' THEN RAISE EXCEPTION 'Forma % aceptada',f; END IF;
    EXCEPTION WHEN raise_exception THEN
      IF f='03' OR SQLERRM NOT LIKE 'El método o la forma%' THEN RAISE; END IF;
    END;
    RESET ROLE;
  END LOOP;
  IF (SELECT review_status FROM public.polizas WHERE id='add-ok') IS DISTINCT FROM 'BORRADOR'
    THEN RAISE EXCEPTION 'El alta bancaria requiere aprobación'; END IF;
  UPDATE public.cfdi_documents SET forma_pago='04' WHERE id='add-a';
  BEGIN
    UPDATE public.polizas SET review_status='APROBADA' WHERE id='add-ok';
    RAISE EXCEPTION 'Se permitió aprobar evidencia que cambió';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'El método o la forma%' THEN RAISE; END IF;
  END;
  UPDATE public.cfdi_documents SET forma_pago='03' WHERE id='add-a';
  UPDATE public.polizas SET review_status='APROBADA' WHERE id='add-ok';
  IF NOT EXISTS(SELECT FROM public.polizas WHERE id='add-ok' AND approved_by=u::text AND approved_at IS NOT NULL)
    THEN RAISE EXCEPTION 'Falta responsable'; END IF;
  SET LOCAL ROLE authenticated;
  PERFORM public.upsert_poliza_atomic('qa-add',h||jsonb_build_object('cfdiUuid',b,'id','add-p'),
    jsonb_set(jsonb_set(lines,'{0,cfdi_uuid}',to_jsonb(b)),'{0,cargo}','12.50') ||
      jsonb_build_array(jsonb_build_object('account_id','a-bank','cargo',12.50,'cfdi_uuid',b)),ARRAY[b],ARRAY['add-b'],NULL);
  RESET ROLE;
  UPDATE public.cfdi_documents SET xml_raw=replace(rep,pay||pay,pay) WHERE id='add-b';
  BEGIN
    UPDATE public.polizas SET review_status='APROBADA' WHERE id='add-p';
    RAISE EXCEPTION 'Faltó comprobar la cantidad de pagos del REP';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'Coteja la distribución completa%' THEN RAISE; END IF;
  END;
  UPDATE public.cfdi_documents SET xml_raw=rep WHERE id='add-b';
  UPDATE public.polizas SET review_status='APROBADA' WHERE id='add-p';
  IF (SELECT count(*) FROM public.poliza_movements WHERE account_id='a-bank')<>3
    THEN RAISE EXCEPTION 'Se duplicaron o perdieron movimientos'; END IF;
  SET CONSTRAINTS ALL IMMEDIATE;
END $test$;
ROLLBACK;
