-- Validación de catálogo y operaciones con datos sintéticos. Ninguna llamada a RPC de borrado.
BEGIN;
SET LOCAL search_path=public;
DO $catalog$
DECLARE
  legacy oid:=to_regnamespace('erp_legacy');
  spec record;
  fn oid;
  names text[]:=ARRAY['admin_delete_company_cascade','admin_delete_workspace_data',
    'assert_period_unlocked','create_poliza_atomic','create_organization_for_company'];
BEGIN
  IF (SELECT count(*) FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname=ANY(names))
     <>(CASE WHEN legacy IS NULL THEN 0 ELSE 5 END) THEN RAISE EXCEPTION 'Firmas de compatibilidad inesperadas'; END IF;
  IF legacy IS NULL THEN RETURN; END IF;
  FOR spec IN SELECT * FROM (VALUES
    ('admin_delete_company_cascade(text)','13b0f74da42ff3176ffcf835bfdf9351',false),
    ('admin_delete_workspace_data(text)','5cdb9f1928af9b079d465f9e9d6e7cc2',false),
    ('assert_period_unlocked(text,integer,integer)','fcb7ecbd3b7645461b20c3b99db7200b',true),
    ('create_poliza_atomic(jsonb,jsonb,text)','18a07f1a74f36ba08ea3955326e09fe7',true),
    ('create_organization_for_company(text,text,text,text,text)','a5d6b8ae9d58d576d26c7b5af6ceb6e6',true)
  ) AS reviewed(signature,expected,app_user) LOOP
    fn:=to_regprocedure('public.'||spec.signature);
    IF fn IS NULL OR md5(replace(pg_get_functiondef(fn),chr(13),'')) IS DISTINCT FROM spec.expected
       OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=fn AND proowner='postgres'::regrole)
       OR has_function_privilege('anon',fn,'EXECUTE') OR has_function_privilege('authenticator',fn,'EXECUTE')
       OR has_function_privilege('authenticated',fn,'EXECUTE') IS DISTINCT FROM spec.app_user
       OR NOT has_function_privilege('service_role',fn,'EXECUTE')
       OR EXISTS (SELECT FROM pg_proc p,aclexplode(p.proacl) a WHERE p.oid=fn AND
         (a.grantee NOT IN ('postgres'::regrole,'service_role'::regrole,'authenticated'::regrole) OR a.is_grantable))
    THEN RAISE EXCEPTION 'Definición o permisos inesperados para %',spec.signature; END IF;
  END LOOP;
  IF NOT EXISTS (SELECT FROM pg_event_trigger WHERE evtname='ensure_rls' AND evtenabled='O'
      AND evtfoid=to_regprocedure('public.rls_auto_enable()') AND evtowner='postgres'::regrole
      AND evtevent='ddl_command_end' AND evttags=ARRAY['CREATE TABLE','CREATE TABLE AS','SELECT INTO']) THEN
    RAISE EXCEPTION 'Evento de plataforma inesperado';
  END IF;
END $catalog$;

INSERT INTO auth.users(id,email) VALUES ('81000000-0000-4000-8000-000000000041','prueba41@example.test');
INSERT INTO public.organizations(id,name,owner_user_id) VALUES ('org41','Ensayo','81000000-0000-4000-8000-000000000041');
INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
  VALUES ('comp41','81000000-0000-4000-8000-000000000041','org41','Ensayo','AAA010101AAA','601','64000');
INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,sat_group_code)
  SELECT 'acc41-'||n,'comp41',c,c,'ACTIVO','DEUDORA',3,'102.01' FROM (VALUES('a','102.01'),('b','102.02')) acct(n,c);
INSERT INTO public.period_locks(company_id,ejercicio,periodo,is_locked) VALUES ('comp41',2026,11,true);
INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,emisor_rfc,emisor_nombre,
  receptor_rfc,receptor_nombre,concepto_principal,total,subtotal,moneda,status_sat,xml_raw)
  VALUES ('doc41','comp41','00000000-0000-4000-8000-000000000041','2026-10-22','I','EMITIDO','AAA010101AAA',
    'Prueba','BBB010101BBB','Cliente','Prueba',25,25,'MXN','VIGENTE','<test/>');
DO $legacy$
DECLARE
  header jsonb:='{"id":"pol41","cfdi_uuid":"00000000-0000-4000-8000-000000000041","company_id":"comp41","tipo":"DIARIO","fecha":"2026-10-22","ejercicio":2026,"periodo":10,"concepto":"Prueba"}';
  closed_header jsonb:=(header-'cfdi_uuid')||'{"fecha":"2026-11-22","periodo":11,"id":"closed41"}';
  moves jsonb:='[{"account_id":"acc41-a","account_code":"102.01","account_name":"Prueba","cargo":25},
                 {"account_id":"acc41-b","account_code":"102.02","account_name":"Prueba","abono":25}]';
BEGIN
  PERFORM set_config('request.jwt.claims','{"sub":"81000000-0000-4000-8000-000000000041","email":"prueba41@example.test","role":"authenticated"}',true);
  SET LOCAL ROLE authenticated;
  IF to_regnamespace('erp_legacy') IS NULL THEN
    -- El mapper de LibrePaq envía el UUID de cabecera en las partidas sin UUID explícito.
    moves:=jsonb_set(jsonb_set(moves,'{0,cfdi_uuid}',header->'cfdi_uuid'),'{1,cfdi_uuid}',header->'cfdi_uuid');
    PERFORM public.upsert_poliza_atomic('comp41',header,moves,p_cfdi_ids=>ARRAY['doc41']);
  ELSE
    BEGIN
      PERFORM public.create_poliza_atomic(header||'{"cfdi_uuid":"00000000-0000-4000-8000-000000000099"}',moves,'doc41');
      RAISE EXCEPTION 'Se aceptó un UUID diferente al del CFDI';
    EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'CFDI_UUID_MISMATCH:%' THEN RAISE; END IF; END;
    -- El documento bloqueado de esta empresa es la fuente del UUID si falta en cabecera.
    IF public.create_poliza_atomic(header-'cfdi_uuid',moves,'doc41') IS DISTINCT FROM 'pol41' THEN
      RAISE EXCEPTION 'Falta póliza';
    END IF;
  END IF;
  SET CONSTRAINTS ALL IMMEDIATE;
  IF (SELECT count(*) FROM public.poliza_movements WHERE poliza_id='pol41')<>2 THEN RAISE EXCEPTION 'Partidas incompletas'; END IF;
  IF NOT EXISTS(SELECT FROM public.cfdi_documents WHERE id='doc41' AND poliza_id='pol41')
    OR NOT EXISTS(SELECT FROM public.polizas WHERE id='pol41' AND cfdi_uuid=header->>'cfdi_uuid')
    OR (SELECT count(*) FROM public.poliza_cfdis WHERE company_id='comp41' AND poliza_id='pol41'
          AND cfdi_uuid=header->>'cfdi_uuid')<>1
    OR (SELECT count(*) FROM public.poliza_movements WHERE poliza_id='pol41' AND cfdi_uuid=header->>'cfdi_uuid')<>2 THEN
    RAISE EXCEPTION 'Falta el vínculo del CFDI';
  END IF;
  BEGIN
    IF to_regnamespace('erp_legacy') IS NULL THEN
      PERFORM public.upsert_poliza_atomic('comp41',closed_header,moves);
    ELSE
      PERFORM public.create_poliza_atomic(closed_header,moves);
    END IF;
    RAISE EXCEPTION 'Se ignoró el cierre de noviembre';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'PERIOD_LOCKED:%' THEN RAISE; END IF; END;
  IF to_regnamespace('erp_legacy') IS NULL THEN
    RESET ROLE;
    RETURN;
  END IF;
  PERFORM public.create_organization_for_company('new41','Prueba','prueba41@example.test','Prueba');
  RESET ROLE;
  IF NOT EXISTS (SELECT FROM public.organizations WHERE id='new41' AND owner_user_id='81000000-0000-4000-8000-000000000041') THEN
    RAISE EXCEPTION 'Falta despacho nuevo';
  END IF;
  PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
  UPDATE public.user_profiles SET status='SUSPENDIDO' WHERE id='81000000-0000-4000-8000-000000000041';
  PERFORM set_config('request.jwt.claims','{"sub":"81000000-0000-4000-8000-000000000041","role":"authenticated"}',true);
  SET LOCAL ROLE authenticated;
  IF NOT public.is_user_suspended() THEN RAISE EXCEPTION 'Falta perfil de prueba suspendido'; END IF;
  BEGIN
    PERFORM public.create_organization_for_company('bad41','Prueba','prueba41@example.test','Prueba');
    RAISE EXCEPTION 'Perfil suspendido creó un despacho';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'UNAUTHORIZED:%' THEN RAISE; END IF; END;
  RESET ROLE;
END $legacy$;
ROLLBACK;
