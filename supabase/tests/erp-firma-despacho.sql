-- Titular sin invitación, restricciones efectivas y caducidad en una base desechable.
BEGIN;
DO $$
DECLARE
  rel text;
  actor text;
BEGIN
  FOREACH actor IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    FOREACH rel IN ARRAY ARRAY['public.fiscal_firms','public.fiscal_company_grants'] LOOP
      IF has_table_privilege(actor,rel,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
        OR has_any_column_privilege(actor,rel,'SELECT,INSERT,UPDATE,REFERENCES')
        OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid=rel::regclass)
        OR EXISTS (SELECT FROM pg_policy WHERE polrelid=rel::regclass)
      THEN RAISE EXCEPTION 'Padrón expuesto %',rel; END IF;
    END LOOP;
    IF has_function_privilege(actor,'public.fiscal_manage_staff(text,text,text,boolean)','EXECUTE')<>(actor='authenticated')
      OR has_function_privilege(actor,'public.fiscal_firm_team(text)','EXECUTE')
      OR has_function_privilege(actor,'public.fiscal_firm_owner(text)','EXECUTE')
      OR has_function_privilege(actor,'public.fiscal_expire_grants()','EXECUTE')
    THEN RAISE EXCEPTION 'Permisos incorrectos %',actor; END IF;
  END LOOP;
END $$;
INSERT INTO auth.users(id,email) VALUES
  ('51000000-0000-4000-8000-000000000050','owner50@example.test'),
  ('52000000-0000-4000-8000-000000000050','employee50@example.test');
INSERT INTO public.user_profiles(id,email,platform_role,status)
 SELECT id::text,email,'NONE','ACTIVO' FROM auth.users WHERE email IN ('owner50@example.test','employee50@example.test')
 ON CONFLICT (id) DO NOTHING;
INSERT INTO public.organizations(id,name,owner_user_id)
  VALUES ('org50','Ensayo','51000000-0000-4000-8000-000000000050');
INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
  VALUES ('exp50','51000000-0000-4000-8000-000000000050','org50','Ensayo','AAA010101AAA','601','64000');
INSERT INTO public.workspace_members(id,workspace_id,user_id,email,role,status,invited_by,access_scope)
 VALUES ('aux50','org50','52000000-0000-4000-8000-000000000050','employee50@example.test',
  'AUXILIAR','ACTIVO','qa','ALL_COMPANIES');
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims='{"sub":"51000000-0000-4000-8000-000000000050","role":"authenticated"}';
DO $$
BEGIN
  IF public.fiscal_manage_staff('exp50',NULL,NULL,NULL)<>'{"verified":false,"members":[]}'::jsonb
    THEN RAISE EXCEPTION 'Empresa propia habilitada'; END IF;
  BEGIN
    PERFORM public.fiscal_manage_staff('exp50','aux50','52000000-0000-4000-8000-000000000050',true);
    RAISE EXCEPTION 'Se concedió sin verificar';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;
INSERT INTO public.fiscal_firms(workspace_id,owner_user_id,verification_ref)
  SELECT id,owner_user_id,'Ensayo' FROM public.organizations WHERE id='org50';
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  uid text:='52000000-0000-4000-8000-000000000050';
BEGIN
  IF (public.fiscal_dossier('exp50',202610,'{"action":"list"}')->>'canApprove')::boolean IS NOT TRUE
    THEN RAISE EXCEPTION 'Titular sin acceso'; END IF;
  PERFORM public.fiscal_manage_staff('exp50','aux50',uid,true);
  PERFORM public.fiscal_manage_staff('exp50','aux50',uid,true);
END $$;
RESET ROLE;
DO $$
BEGIN
  UPDATE public.workspace_members SET role=role WHERE id='aux50';
  IF (SELECT count(*) FROM public.fiscal_company_grants WHERE member_id='aux50' AND revoked_at IS NULL)<>1
    THEN RAISE EXCEPTION 'Duplicado o caducidad sin cambio'; END IF;
  INSERT INTO public.company_member_access(id,company_id,member_id,role_override)
    VALUES ('scope50','exp50','aux50','CONTADOR');
  IF EXISTS (SELECT FROM public.fiscal_company_grants WHERE member_id='aux50' AND revoked_at IS NULL)
    OR (SELECT can_approve FROM public.fiscal_firm_team('exp50')) IS NOT FALSE
    THEN RAISE EXCEPTION 'Ampliación automática'; END IF;
  PERFORM public.fiscal_manage_staff('exp50','aux50','52000000-0000-4000-8000-000000000050',true);
  UPDATE public.workspace_members SET status='REVOCADO' WHERE id='aux50';
  UPDATE public.workspace_members SET status='ACTIVO' WHERE id='aux50';
  IF EXISTS (SELECT FROM public.fiscal_company_grants WHERE member_id='aux50' AND revoked_at IS NULL)
    THEN RAISE EXCEPTION 'Reactivación heredada'; END IF;
  DELETE FROM public.company_member_access WHERE id='scope50';
  UPDATE public.fiscal_firms SET revoked_at=now() WHERE workspace_id='org50';
  IF public.fiscal_dossier_staff('exp50','AUXILIAR') IS NOT FALSE THEN RAISE EXCEPTION 'Despacho revocado'; END IF;
END $$;
ROLLBACK;
