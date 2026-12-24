BEGIN;
DO $test$
DECLARE
  actor uuid:=gen_random_uuid(); org uuid:=gen_random_uuid(); ext uuid:=gen_random_uuid();
  co text:='mcp-week-'||actor; link_hash text:=repeat('c',64);
  first jsonb; next_key jsonb; read_key jsonb; list jsonb; old_id uuid; next_id uuid; oauth_id uuid;
  old_hash text; next_hash text; read_hash text; previous_expiry timestamptz; n int;
BEGIN
  IF has_function_privilege('anon','public.erp27_mcp_connections(text,text,uuid,text,text)','execute')
     OR has_function_privilege('service_role','public.erp27_mcp_connections(text,text,uuid,text,text)','execute')
     OR NOT has_function_privilege('authenticated','public.erp27_mcp_connections(text,text,uuid,text,text)','execute')
     THEN RAISE EXCEPTION 'Permisos de administración de conexiones'; END IF;

  INSERT INTO auth.users(id,email) VALUES(actor,actor||'@example.test'),(ext,ext||'@example.test');
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Prueba',actor::text);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,actor::text,co,'Prueba','AAA010101AAA','601','64000');
  INSERT INTO public.user_profiles(id,email,platform_role,status) VALUES(actor::text,actor||'@example.test','NONE','ACTIVO')
    ON CONFLICT(id) DO UPDATE SET platform_role='NONE',status='ACTIVO';
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  PERFORM public.lc_set_enabled(co,true);
  INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash,source_paused)
    VALUES(co,org,'AAA010101AAA','2026-01-01',link_hash,true);
  INSERT INTO public.erp27_pilot VALUES(co);
  INSERT INTO public.fiscal_firms(workspace_id,owner_user_id,verification_ref) VALUES(co,actor,'test-mcp-week');

  SET LOCAL ROLE authenticated;
  first:=public.erp27_mcp_connections(co,'issue',NULL,'prepare','Codex');
  old_id:=(first->>'id')::uuid;
  old_hash:=encode(sha256(convert_to(first->>'secret','UTF8')),'hex');
  RESET ROLE;
  IF NOT EXISTS(SELECT FROM public.erp27_mcp_keys WHERE id=old_id
    AND expires_at-issued_at=interval '168 hours' AND last_used_at IS NULL)
    THEN RAISE EXCEPTION 'Vigencia semanal exacta'; END IF;
  -- Simula una clave de 24 horas emitida antes de la actualización.
  UPDATE public.erp27_mcp_keys SET expires_at=issued_at+interval '24 hours'
    WHERE id=old_id RETURNING expires_at INTO previous_expiry;

  SET LOCAL ROLE authenticated;
  next_key:=public.erp27_mcp_connections(co,'renew',old_id,'read','No reemplaza el nombre');
  next_id:=(next_key->>'id')::uuid;
  next_hash:=encode(sha256(convert_to(next_key->>'secret','UTF8')),'hex');
  BEGIN
    PERFORM public.erp27_mcp_connections(co,'renew',old_id,NULL,NULL);
    RAISE EXCEPTION 'Dos reemplazos simultáneos';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'MCP_REPLACEMENT' THEN RAISE; END IF; END;
  BEGIN
    PERFORM public.erp27_mcp_connections(co,'renew',next_id,NULL,NULL);
    RAISE EXCEPTION 'Cadena de reemplazos sin completar';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'MCP_REPLACEMENT' THEN RAISE; END IF; END;
  BEGIN
    PERFORM public.erp27_mcp_connections(co,'finish',next_id,NULL,NULL);
    RAISE EXCEPTION 'Renovación sin comprobar el reemplazo';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'MCP_REPLACEMENT' THEN RAISE; END IF; END;
  RESET ROLE;
  IF (SELECT expires_at FROM public.erp27_mcp_keys WHERE id=old_id) IS DISTINCT FROM previous_expiry
    THEN RAISE EXCEPTION 'La renovación modificó la clave anterior'; END IF;
  IF NOT EXISTS(SELECT FROM public.erp27_mcp_keys WHERE id=next_id AND assistant_name='Codex'
    AND permission='prepare' AND replaces_id=old_id AND expires_at-issued_at=interval '168 hours')
    THEN RAISE EXCEPTION 'Renovación conservando alcance y nombre'; END IF;

  SET LOCAL ROLE service_role;
  IF public.erp27_mcp_call(old_hash,'access','{"seen":true}')->>'scope'<>'prepare'
      OR public.erp27_mcp_call(next_hash,'access','{"seen":true}')->>'scope'<>'prepare'
    THEN RAISE EXCEPTION 'Debe existir un intervalo de reemplazo verificado'; END IF;
  RESET ROLE;

  SET LOCAL ROLE authenticated;
  list:=public.erp27_mcp_connections(co,'status',NULL,NULL,NULL);
  IF jsonb_array_length(list->'connections')<>2 OR list::text LIKE '%lp_mcp_%' OR list::text LIKE '%digest%'
      OR list->'connections'->0->>'lastUsedAt' IS NULL THEN RAISE EXCEPTION 'Trazas sin datos secretos'; END IF;
  BEGIN
    PERFORM public.erp27_mcp_connections('otra-empresa','revoke',old_id,NULL,NULL);
    RAISE EXCEPTION 'Revocación entre empresas';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'MCP_ACCESS' THEN RAISE; END IF; END;
  BEGIN
    PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',ext,'role','authenticated')::text,true);
    PERFORM public.erp27_mcp_connections(co,'status',NULL,NULL,NULL);
    RAISE EXCEPTION 'Consulta de otra persona';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'MCP_ACCESS' THEN RAISE; END IF; END;
  FOR n IN 1..3 LOOP
    read_key:=public.erp27_mcp_connections(co,'issue',NULL,'read','Conexión de prueba');
  END LOOP;
  BEGIN
    PERFORM public.erp27_mcp_connections(co,'issue',NULL,'read','Sexta conexión');
    RAISE EXCEPTION 'Límite de cinco claves';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'MCP_LIMIT' THEN RAISE; END IF; END;
  PERFORM public.erp27_mcp_connections(co,'finish',next_id,NULL,NULL);
  PERFORM public.erp27_mcp_connections(co,'finish',next_id,NULL,NULL);
  list:=public.erp27_mcp_connections(co,'status',NULL,NULL,NULL);
  IF NOT EXISTS(SELECT FROM jsonb_array_elements(list->'connections') entry
    WHERE entry->>'id'=old_id::text AND entry->>'revokedAt' IS NOT NULL)
    THEN RAISE EXCEPTION 'Falta historial de la clave anterior'; END IF;
  RESET ROLE;

  read_hash:=encode(sha256(convert_to(read_key->>'secret','UTF8')),'hex');
  UPDATE public.erp27_mcp_keys SET issued_at=clock_timestamp()-interval '167 hours 59 minutes 59 seconds',
    expires_at=clock_timestamp()+interval '1 second' WHERE id=(read_key->>'id')::uuid;
  SET LOCAL ROLE service_role;
  IF public.erp27_mcp_call(next_hash,'access','{}')->>'scope'<>'prepare'
      OR public.erp27_mcp_call(read_hash,'access','{}')->>'scope'<>'read'
    THEN RAISE EXCEPTION 'Falta acceso vigente antes del límite'; END IF;
  BEGIN
    PERFORM public.erp27_mcp_call(old_hash,'access','{}');
    RAISE EXCEPTION 'La clave anterior debe perder acceso inmediatamente';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'MCP_ACCESS' THEN RAISE; END IF; END;
  RESET ROLE;
  UPDATE public.erp27_mcp_keys SET issued_at=clock_timestamp()-interval '168 hours',
    expires_at=clock_timestamp() WHERE id=(read_key->>'id')::uuid;
  SET LOCAL ROLE service_role;
  BEGIN
    PERFORM public.erp27_mcp_call(read_hash,'access','{}');
    RAISE EXCEPTION 'Acceso al alcanzar 168 horas';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'MCP_ACCESS' THEN RAISE; END IF; END;
  oauth_id:=public.erp27_mcp_oauth_issue(co,actor,'https://oauth.example.test','test-week',
    'test-assistant',true,clock_timestamp()+interval '30 days');
  PERFORM public.erp27_mcp_oauth_call('https://oauth.example.test','test-week','test-assistant',true,'access','{"seen":true}');
  RESET ROLE;
  IF NOT EXISTS(SELECT FROM public.erp27_mcp_keys WHERE id=oauth_id AND access_method='oauth'
    AND expires_at-issued_at=interval '168 hours' AND last_used_at IS NOT NULL)
    THEN RAISE EXCEPTION 'La concesión OAuth también debe vencer a las 168 horas'; END IF;
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.erp27_mcp_connections(co,'renew',oauth_id,NULL,NULL);
    RAISE EXCEPTION 'Renovación manual de OAuth';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'MCP_REPLACEMENT' THEN RAISE; END IF; END;
  RESET ROLE;
END $test$;
ROLLBACK;
