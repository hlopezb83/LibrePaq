-- Datos sintéticos aislados. Se ejerce la API como usuario, nunca como dueño SQL.
BEGIN;
INSERT INTO auth.users(id,email) VALUES
 ('81000000-0000-4000-8000-000000000001','vault-a@example.test'),
 ('81000000-0000-4000-8000-000000000002','vault-b@example.test');
INSERT INTO public.organizations(id,name,owner_user_id)
SELECT 'vault_'||right(id::text,1),'Demo',id FROM auth.users WHERE email IN ('vault-a@example.test','vault-b@example.test');
INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
SELECT id,owner_user_id,id,'Demo','PRF010101AA'||right(id,1),'601','64000' FROM public.organizations WHERE id IN ('vault_1','vault_2');
INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,serie,folio,emisor_rfc,emisor_nombre,
 receptor_rfc,receptor_nombre,concepto_principal,clave_prod_serv,moneda,tipo_cambio,subtotal,descuento,iva_trasladado,total,
 metodo_pago,forma_pago,uso_cfdi,status_sat,xml_raw)
SELECT 'doc'||i,'vault_1','00000000-0000-4000-8000-'||lpad(i::text,12,'0'),'2026-10-01T00:00:00Z',CASE WHEN i=3 THEN 'E' ELSE 'I' END,
 'EMITIDO','F',i,'PRF010101AA1','Demo','AAA010101AAA','Cliente','Renta','80101500','USD',18.5,
 100,0,16,116,'PPD','03','G03',CASE WHEN i=4 THEN 'CANCELADO' ELSE 'VIGENTE' END,'<test/>'
FROM generate_series(1,4) t(i);
INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,sat_group_code)
VALUES ('vault_acc','vault_1','102','Banco','ACTIVO','DEUDORA',1,'102');
INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto,created_at)
VALUES ('vault_pol','vault_1','DIARIO',1,'2026-10-15',2026,10,'Saldos','2026-10-15');
INSERT INTO public.poliza_movements(id,poliza_id,account_id,account_code,account_name,cargo,abono,line_position)
SELECT 'vault_mov_'||i,'vault_pol','vault_acc','102','Banco',i%2,1-i%2,i FROM generate_series(1,1002) t(i);
SET LOCAL ROLE authenticated;
DO $test$
DECLARE
  q jsonb := '{"year":2026,"month":10,"scope":"CURRENT","tab":"ALL","kind":"ALL","method":"ALL","payment":"ALL","status":"ALL","search":"","sort":null,"dir":"desc"}';
  res jsonb;
BEGIN
  IF has_function_privilege('anon','public.erp_cfdi_index(text,jsonb)','EXECUTE') THEN RAISE EXCEPTION 'Acceso anónimo'; END IF;
  PERFORM set_config('request.jwt.claims','{"sub":"81000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
  IF public.erp_count('vault_1','documents',2026,10,NULL) IS DISTINCT FROM 4
    OR public.erp_count('vault_1','pending',2026,10,NULL) IS DISTINCT FROM 3
    OR public.erp_count('vault_1','pending',2026,11,NULL) IS DISTINCT FROM 0
    OR has_function_privilege('authenticated','public.erp_existing_uuids(text,text[])','EXECUTE')
    OR has_function_privilege('anon','public.erp_count(text,text,integer,integer,text)','EXECUTE')
    THEN RAISE EXCEPTION 'Conteos o privilegios incorrectos'; END IF;
  IF jsonb_array_length(public.erp_journal_rows('vault_1',ARRAY['vault_pol'])->0->'poliza_movements') IS DISTINCT FROM 1002
    OR public.erp_journal_rows('vault_1',array_fill('vault_pol'::text,ARRAY[101])) IS NOT NULL
    THEN RAISE EXCEPTION 'Partidas truncadas o límite incorrecto'; END IF;
  res := public.erp_cfdi_index('vault_1',q||'{"preview":true}');
  IF jsonb_array_length(res->'first') IS DISTINCT FROM 4 OR EXISTS (
    SELECT FROM jsonb_array_elements(res->'first') d WHERE d ? 'xml_raw' OR d->>'company_id'<>'vault_1'
  ) THEN RAISE EXCEPTION 'Primer bloque inválido'; END IF;
  IF res->'ids' IS DISTINCT FROM '["doc1","doc2","doc3","doc4"]'::jsonb OR res->'totals' IS DISTINCT FROM
     '{"subtotal":1850,"iva":296,"retenciones":0,"total":2146}'::jsonb OR jsonb_array_length(res->'pending')<>3
    THEN RAISE EXCEPTION 'Orden, impuestos o pendientes incorrectos %',res; END IF;
  IF public.erp_cfdi_index('vault_1',q||'{"search":"f-2"}')->'ids' IS DISTINCT FROM '["doc2"]'::jsonb
    OR public.erp_cfdi_index('vault_1',q||'{"month":13}')->'ids' IS DISTINCT FROM '[]'::jsonb
    THEN RAISE EXCEPTION 'Filtro incorrecto'; END IF;
  PERFORM set_config('request.jwt.claims','{"sub":"81000000-0000-4000-8000-000000000002","role":"authenticated"}',true);
  IF public.erp_journal_rows('vault_1',ARRAY['vault_pol']) IS DISTINCT FROM '[]'::jsonb
    OR public.erp_cfdi_index('vault_1',q)->'ids' IS DISTINCT FROM '[]'::jsonb OR EXISTS (
    SELECT FROM public.cfdi_documents WHERE company_id='vault_1') THEN RAISE EXCEPTION 'Lectura ajena'; END IF;
  UPDATE public.cfdi_documents SET folio='otro' WHERE id='doc1';
  IF FOUND THEN RAISE EXCEPTION 'Escritura ajena'; END IF;
END $test$;
RESET ROLE;
INSERT INTO public.workspace_members(id,workspace_id,user_id,email,role,status,invited_by,access_scope)
VALUES ('vault_member','vault_1','81000000-0000-4000-8000-000000000002','vault-b@example.test',
  'CLIENTE_LECTURA','ACTIVO','81000000-0000-4000-8000-000000000001','RESTRICTED');
INSERT INTO public.company_member_access(id,company_id,member_id,user_id)
VALUES ('vault_access','vault_1','vault_member','81000000-0000-4000-8000-000000000002');
SET LOCAL ROLE authenticated;
DO $test$ BEGIN
  IF public.erp_count('vault_1','documents',2026,10,NULL) IS DISTINCT FROM 4
    THEN RAISE EXCEPTION 'El lector perdió acceso'; END IF;
  UPDATE public.cfdi_documents SET folio='otro' WHERE id='doc1';
  IF FOUND THEN RAISE EXCEPTION 'El lector puede modificar CFDI'; END IF;
END $test$;
RESET ROLE;
UPDATE public.workspace_members SET status='REVOCADO' WHERE id='vault_member';
SET LOCAL ROLE authenticated;
DO $test$ BEGIN
  IF public.erp_count('vault_1','documents',2026,10,NULL) IS DISTINCT FROM 0
    THEN RAISE EXCEPTION 'Permiso revocado'; END IF;
END $test$;
RESET ROLE;
SET LOCAL ROLE service_role;
DO $test$
DECLARE ids text[] := ARRAY['00000000-0000-4000-8000-000000000001'];
BEGIN
  IF public.erp_existing_uuids('vault_1',ids) IS DISTINCT FROM to_jsonb(ids)
    OR public.erp_existing_uuids('vault_2',ids) IS DISTINCT FROM '[]'::jsonb
    OR public.erp_existing_uuids('vault_1',array_fill('a'::text,ARRAY[2501])) IS NOT NULL
    THEN RAISE EXCEPTION 'Detección de duplicados fuera de límite o empresa'; END IF;
END $test$;
ROLLBACK;
