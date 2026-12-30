-- Contratos SQL de las consultas de investigación. Se ejecuta en la instalación
-- vacía y en la actualización de scripts/ci/librecarga-sql.mjs.
BEGIN;
DO $test$
DECLARE
  u uuid:=gen_random_uuid(); co text:='lectura-'||u; org uuid:=gen_random_uuid();
  a text:=co||'_a'; b text:=co||'_b'; temp_id text:=co||'_tmp';
  base jsonb:='{"book":"traditional","year":2026,"fromPeriod":11,"toPeriod":11,"limit":1}';
  key_hash text; oauth_id uuid; grant_ jsonb; result jsonb; expected text;
  action text; query jsonb; version_ text; ledger text; next_ text; role_ text;
  private_ oid; n integer:=0;
BEGIN
  FOR private_ IN SELECT oid FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname=ANY(ARRAY[
    'erp27_mcp_hash','erp27_mcp_fiscal_read','erp27_mcp_cut','erp27_mcp_page','erp27_mcp_catalog',
    'erp27_mcp_accounts_in','erp27_mcp_journals','erp27_mcp_moves','erp27_mcp_links','erp27_mcp_excerpt',
    'erp27_mcp_money','erp27_mcp_find_journals','erp27_mcp_dates','erp27_mcp_find_docs','erp27_mcp_finance',
    'erp27_mcp_ledger','erp27_mcp_audit_journals','erp27_mcp_audit_vault','erp27_mcp_audit_banks',
    'erp27_mcp_audit_sources','erp27_mcp_rebuild_page','erp27_mcp_read'])
  LOOP
    n:=n+1;
    FOREACH role_ IN ARRAY ARRAY['anon','authenticated','authenticator','service_role'] LOOP
      IF has_function_privilege(role_,private_,'EXECUTE')
        THEN RAISE EXCEPTION 'Proyección privada expuesta a % en %',role_,private_::regprocedure; END IF;
    END LOOP;
  END LOOP;
  IF n<>22 THEN RAISE EXCEPTION 'Inventario de lectura inesperado %',n; END IF;
  INSERT INTO auth.users(id,email) VALUES(u,u||'@example.test');
  INSERT INTO organizations(id,name,owner_user_id) VALUES(co,'Laboratorio',u::text);
  INSERT INTO companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,u::text,co,'Muestra','AAA010101AAA','601','64000');
  INSERT INTO user_profiles(id,email,platform_role,status) VALUES(u::text,u||'@example.test','NONE','ACTIVO')
    ON CONFLICT(id) DO UPDATE SET platform_role='NONE',status='ACTIVO';
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  PERFORM public.lc_set_enabled(co,true);
  INSERT INTO lc_links(company_id,org_id,rfc,cutoff,token_hash,source_paused)
    VALUES(co,org,'AAA010101AAA','2026-01-01',public.erp27_mcp_hash(org::text),true);
  INSERT INTO erp27_pilot VALUES(co);
  INSERT INTO fiscal_firms(workspace_id,owner_user_id,verification_ref) VALUES(co,u,'test-contable');
  INSERT INTO accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,currency,initial_balance)
    VALUES(a,co,'102.01','Caja','ACTIVO','DEUDORA',1,true,'102.01','MXN',0),
          (b,co,'301.01','Capital','CAPITAL','ACREEDORA',1,true,'301.01','MXN',0);
  INSERT INTO polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto,origin,review_status)
    VALUES(temp_id,co,'DIARIO',1,'2026-11-03',2026,11,'Referencia 123456789012345678','MANUAL','APROBADA'),
          (temp_id||'b',co,'DIARIO',2,'2026-11-04',2026,11,'Ajuste posterior','MANUAL','APROBADA');
  INSERT INTO poliza_movements(id,poliza_id,account_id,account_code,account_name,cargo,abono)
    VALUES(a,temp_id,a,'102.01','Caja',11.01,0),(b,temp_id,b,'301.01','Capital',0,11.01),
          (a||'b',temp_id||'b',a,'102.01','Caja',0.01,0),(b||'b',temp_id||'b',b,'301.01','Capital',0,0.01);
  SET LOCAL ROLE authenticated;
  grant_:=public.erp27_mcp_user(co,'issue',NULL,NULL,'read');
  key_hash:=encode(sha256(convert_to(grant_->>'secret','UTF8')),'hex');
  RESET ROLE;
  SET LOCAL ROLE service_role;
  oauth_id:=public.erp27_mcp_oauth_issue(co,u,'https://id.example.test','contador','cliente-lp',true,clock_timestamp()+interval '1 day');
  FOREACH action IN ARRAY ARRAY['consultar_polizas','consultar_cfdi','consultar_balanza','consultar_auxiliar',
    'estados_financieros','auditar_periodo','consultar_hallazgos'] LOOP
    query:=base;
    IF action='consultar_auxiliar' THEN query:=query||jsonb_build_object('accountId',a); END IF;
    IF action='consultar_hallazgos' THEN query:=query||jsonb_build_object('dataVersion',version_); END IF;
    result:=public.erp27_mcp_call(key_hash,action,query);
    IF result#>>'{scope,company}' IS DISTINCT FROM co OR result#>>'{scope,simulation}' IS DISTINCT FROM 'false'
      OR result->>'ledgerVersion' IS NULL OR (ledger IS NOT NULL AND result->>'ledgerVersion'<>ledger)
      OR result::text LIKE '%123456789012345678%'
      THEN RAISE EXCEPTION 'Corte o proyección incorrecta en %',action; END IF;
    ledger:=result->>'ledgerVersion';
    IF action='consultar_polizas' THEN
      next_:=result#>>'{page,next}';
      IF result#>>'{payload,totals,debit}' IS DISTINCT FROM '11.02' OR next_ IS NULL
        THEN RAISE EXCEPTION 'Total previo a paginación'; END IF;
    END IF;
    IF action='auditar_periodo' THEN version_:=result->>'dataVersion'; END IF;
    IF public.erp27_mcp_oauth_call('https://id.example.test','contador','cliente-lp',false,action,query)->'payload'
      IS DISTINCT FROM result->'payload' THEN RAISE EXCEPTION 'Lectura clave/OAuth diferente en %',action; END IF;
  END LOOP;
  result:=public.erp27_mcp_call(key_hash,'consultar_polizas',base||jsonb_build_object('cursor',next_));
  IF result#>>'{payload,rows,0,journalId}' IS DISTINCT FROM temp_id||'b' THEN RAISE EXCEPTION 'Fin de página'; END IF;
  RESET ROLE;
  UPDATE polizas SET concepto='Ajuste revisado' WHERE id=temp_id;
  SET LOCAL ROLE service_role;
  FOREACH expected IN ARRAY ARRAY['MCP_CUT','MCP_INPUT','MCP_ACCOUNT'] LOOP
    query:=base||CASE expected WHEN 'MCP_CUT' THEN jsonb_build_object('cursor',next_)
      WHEN 'MCP_ACCOUNT' THEN '{"accountId":"ajena"}'::jsonb ELSE '{"companyId":"ajena"}'::jsonb END;
    BEGIN
      PERFORM public.erp27_mcp_call(key_hash,'consultar_polizas',query);
      RAISE EXCEPTION 'Faltó %',expected;
    EXCEPTION WHEN OTHERS THEN IF SQLERRM<>expected THEN RAISE; END IF; END;
  END LOOP;
  RESET ROLE;
  IF EXISTS (SELECT FROM erp27_mcp_requests WHERE key_id IN ((grant_->>'id')::uuid,oauth_id)) OR NOT (SELECT source_paused FROM lc_links WHERE company_id=co)
    THEN RAISE EXCEPTION 'Efecto inesperado'; END IF;
END $test$;
ROLLBACK;
