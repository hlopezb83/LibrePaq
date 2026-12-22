-- Prueba transaccional con una empresa ficticia y sin archivos fiscales reales.
BEGIN;
DO $$
DECLARE
  actor text;
  fn text;
BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.fiscal_evidence'::regclass) THEN
    RAISE EXCEPTION 'El expediente requiere RLS';
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.fiscal_staff_accreditations'::regclass)
    OR EXISTS (SELECT FROM pg_policy WHERE polrelid='public.fiscal_staff_accreditations'::regclass) THEN
    RAISE EXCEPTION 'Padrón accesible';
  END IF;
  FOREACH actor IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF has_table_privilege(actor,'public.fiscal_staff_accreditations','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      OR has_any_column_privilege(actor,'public.fiscal_staff_accreditations','SELECT,INSERT,UPDATE,REFERENCES') THEN
      RAISE EXCEPTION 'Acceso al padrón para %',actor;
    END IF;
    IF has_sequence_privilege(actor,'public.fiscal_evidence_seq_seq','USAGE,SELECT,UPDATE')
      OR has_table_privilege(actor,'public.fiscal_evidence','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      OR has_any_column_privilege(actor,'public.fiscal_evidence','SELECT,INSERT,UPDATE,REFERENCES') THEN
      RAISE EXCEPTION 'Acceso directo al expediente o a sus versiones para %', actor;
    END IF;
    FOREACH fn IN ARRAY ARRAY['public.fiscal_dossier(text,integer,jsonb)',
        'public.fiscal_iva_monitor(jsonb)','public.fiscal_iva_projection(text,integer,integer)'] LOOP
      IF has_function_privilege(actor,fn,'EXECUTE') IS DISTINCT FROM (actor='authenticated') THEN
        RAISE EXCEPTION 'Permiso de ejecución incorrecto para % en %', actor, fn;
      END IF;
    END LOOP;
  END LOOP;
END $$;
INSERT INTO auth.users(id,email) VALUES ('81000000-0000-4000-8000-000000000027','expediente@example.test');
INSERT INTO public.organizations(id,name,owner_user_id)
  VALUES ('org27','Ensayo','81000000-0000-4000-8000-000000000027');
INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
  VALUES ('exp27','81000000-0000-4000-8000-000000000027','org27','Ensayo','AAA010101AAA','601','64000');
INSERT INTO auth.users(id,email) VALUES
  ('81000000-0000-4000-8000-000000000028','auxiliar27@example.test'),
  ('81000000-0000-4000-8000-000000000029','cliente27@example.test');
-- Asegurar perfiles activos independientemente de los disparadores del entorno.
INSERT INTO public.user_profiles(id,email,platform_role,status)
  SELECT id::text,email,'NONE','ACTIVO' FROM auth.users
  WHERE id IN ('81000000-0000-4000-8000-000000000027','81000000-0000-4000-8000-000000000028',
    '81000000-0000-4000-8000-000000000029')
  ON CONFLICT (id) DO NOTHING;
INSERT INTO public.workspace_members(id,workspace_id,user_id,email,role,status,invited_by,access_scope)
  VALUES ('aux27','org27','81000000-0000-4000-8000-000000000028','auxiliar27@example.test',
          'AUXILIAR','ACTIVO','81000000-0000-4000-8000-000000000027','ALL_COMPANIES'),
         ('client27','org27','81000000-0000-4000-8000-000000000029','cliente27@example.test',
          'CLIENTE_LECTURA','ACTIVO','81000000-0000-4000-8000-000000000027','RESTRICTED');
INSERT INTO public.company_member_access(id,company_id,member_id,user_id,role_override)
  VALUES ('exp-access27','exp27','client27','81000000-0000-4000-8000-000000000029','CONTADOR');
INSERT INTO public.fiscal_staff_accreditations(workspace_id,user_id,approved_by,approved_at,reason)
 SELECT workspace_id,user_id,'revisor',now(),'Ensayo' FROM public.workspace_members WHERE id IN ('aux27','client27');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"81000000-0000-4000-8000-000000000027","role":"authenticated"}',true);
DO $$
DECLARE
  cmd jsonb := jsonb_build_object('action','upload','pdf',encode(convert_to(E'%PDF-1.4\nprueba\n%%EOF','UTF8'),'base64'),
    'data','{"kind":"declaration","rfc":"AAA010101AAA","name":"test.pdf","folio":"A1","reason":"Ensayo local",
        "replaces":"","filedOn":"2024-03-15","reference":"","paidOn":"","update":0,"surcharge":0,
        "concepts":[{"code":"IVA","cents":0,"favor":100},{"code":"IVA-RET","cents":400,"update":3,"surcharge":5}]}'::jsonb);
  invalid jsonb;
  result jsonb;
BEGIN
  -- El dueño directo sin membresía de personal no puede operar el expediente.
  IF public.has_company_role('exp27','CONTADOR') IS NOT TRUE THEN RAISE EXCEPTION 'Falta propietario'; END IF;
  FOREACH invalid IN ARRAY ARRAY[cmd,'{"action":"list"}'::jsonb,'{"action":"approve"}'::jsonb,
      '{"action":"download","id":"81000000-0000-4000-8000-000000000027"}'::jsonb] LOOP
    BEGIN
      PERFORM public.fiscal_dossier('exp27',202402,invalid);
      RAISE EXCEPTION 'La propiedad de la empresa otorgó acceso al expediente';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
  END LOOP;
  IF has_function_privilege('authenticated','public.fiscal_dossier_staff(text,text)','EXECUTE') OR
     has_function_privilege('anon','public.fiscal_dossier_staff(text,text)','EXECUTE') OR
     has_function_privilege('service_role','public.fiscal_dossier_staff(text,text)','EXECUTE')
    THEN RAISE EXCEPTION 'Auxiliar del expediente expuesto'; END IF;
  PERFORM set_config('request.jwt.claims','{"sub":"81000000-0000-4000-8000-000000000028","role":"authenticated"}',true);
  FOREACH invalid IN ARRAY ARRAY[
    jsonb_set(cmd,'{data,concepts,0,cents}','1'),jsonb_set(cmd,'{data,concepts,0,update}','1'),
    jsonb_set(cmd,'{data,concepts,1,surcharge}','-1'),jsonb_set(cmd,'{data,concepts,1,update}','"3"'),
    jsonb_set(cmd,'{data,kind}','"receipt"')] LOOP
    BEGIN
      PERFORM public.fiscal_dossier('exp27',202402,invalid);
      RAISE EXCEPTION 'Se admitió un desglose inválido';
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM <> 'Verifique RFC, conceptos e importes del PDF' THEN RAISE; END IF;
    END;
  END LOOP;
  PERFORM public.fiscal_dossier('exp27',202402,cmd);
  result := public.fiscal_dossier('exp27',202402,'{"action":"list"}');
  IF result#>'{documents,0,concepts}' IS DISTINCT FROM cmd#>'{data,concepts}'
    OR result->'reviews' IS DISTINCT FROM '[]'::jsonb THEN
    RAISE EXCEPTION 'El desglose no se preservó o se aprobó automáticamente';
  END IF;
  IF result->'canApprove' IS DISTINCT FROM 'false'::jsonb THEN RAISE EXCEPTION 'Auxiliar con aprobación'; END IF;
  BEGIN
    PERFORM public.fiscal_dossier('exp27',202402,jsonb_set(cmd,'{action}','"approve"'));
    RAISE EXCEPTION 'Se admitió la aprobación del auxiliar';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  -- Un cliente con acceso de lectura a la empresa sigue sin acceso documental.
  PERFORM set_config('request.jwt.claims','{"sub":"81000000-0000-4000-8000-000000000029","role":"authenticated"}',true);
  IF public.has_company_role('exp27','CLIENTE_LECTURA') IS NOT TRUE THEN RAISE EXCEPTION 'Falta la asignación'; END IF;
  FOREACH invalid IN ARRAY ARRAY[cmd,'{"action":"list"}'::jsonb,
      jsonb_build_object('action','download','id',result#>>'{documents,0,id}')] LOOP
    BEGIN
      PERFORM public.fiscal_dossier('exp27',202402,invalid);
      RAISE EXCEPTION 'Se admitió acceso del cliente';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
  END LOOP;
  RESET ROLE;
  INSERT INTO public.workspace_members(id,workspace_id,user_id,email,role,status,invited_by,access_scope)
    VALUES ('owner27','org27','81000000-0000-4000-8000-000000000027','expediente@example.test',
      'CLIENTE_LECTURA','ACTIVO','81000000-0000-4000-8000-000000000028','ALL_COMPANIES');
  PERFORM set_config('request.jwt.claims','{"sub":"81000000-0000-4000-8000-000000000027","role":"authenticated","email":"expediente@example.test"}',true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.fiscal_dossier('exp27',202402,cmd);
    RAISE EXCEPTION 'Cliente propietario con membresía de lectura pudo cargar';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;
  UPDATE public.workspace_members SET role='CONTADOR',user_id=NULL WHERE id='owner27';
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.fiscal_dossier('exp27',202402,cmd);
    RAISE EXCEPTION 'Coincidencia de correo sin ID aceptada';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;
  UPDATE public.workspace_members SET user_id='81000000-0000-4000-8000-000000000027' WHERE id='owner27';
  -- Un dueño con membresía válida tampoco se puede autoacreditar.
  BEGIN
    INSERT INTO public.fiscal_staff_accreditations(workspace_id,user_id,approved_by,approved_at,reason)
      SELECT workspace_id,user_id,user_id,now(),'autoalta' FROM public.workspace_members WHERE id='owner27';
    RAISE EXCEPTION 'Se admitió la autoacreditación';
  EXCEPTION WHEN check_violation THEN NULL; END;
  FOR i IN 0..4 LOOP
    IF i>0 THEN
      INSERT INTO public.fiscal_staff_accreditations(workspace_id,user_id,approved_by,approved_at,revoked_at,reason)
        SELECT CASE WHEN i=1 THEN 'org-otra' ELSE workspace_id END,user_id,'revisor',
          CASE WHEN i=2 THEN now()+interval '1 day' ELSE now() END,
          CASE WHEN i=3 THEN now() END,'Ensayo' FROM public.workspace_members WHERE id='owner27';
    END IF;
    IF i=4 THEN EXIT; END IF;
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM public.fiscal_dossier('exp27',202402,'{"action":"list"}');
      RAISE EXCEPTION 'Se admitió acreditación ausente, ajena, futura o revocada (%)',i;
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    RESET ROLE;
    DELETE FROM public.fiscal_staff_accreditations WHERE user_id='81000000-0000-4000-8000-000000000027';
  END LOOP;
  INSERT INTO public.company_member_access(id,company_id,member_id,user_id,role_override)
    VALUES ('owner-access27','exp27','owner27','81000000-0000-4000-8000-000000000028','AUXILIAR');
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.fiscal_dossier('exp27',202402,'{"action":"list"}');
    RAISE EXCEPTION 'Asignación a otro usuario aceptada';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;
  UPDATE public.company_member_access SET user_id='81000000-0000-4000-8000-000000000027' WHERE id='owner-access27';
  SET LOCAL ROLE authenticated;
  IF public.fiscal_dossier('exp27',202402,'{"action":"list"}')->'canApprove' IS DISTINCT FROM 'false'::jsonb THEN
    RAISE EXCEPTION 'El rol efectivo de auxiliar no se respetó';
  END IF;
  RESET ROLE;
  UPDATE public.company_member_access SET role_override='CONTADOR' WHERE id='owner-access27';
  SET LOCAL ROLE authenticated;
  IF public.fiscal_dossier('exp27',202402,'{"action":"list"}')->'canApprove' IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'Falta aprobación de contador asignado';
  END IF;
END $$;
ROLLBACK;
