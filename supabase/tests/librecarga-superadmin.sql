-- Datos sintéticos, autorización por rol real y concurrencia optimista sin persistir nada.
BEGIN;
CREATE FUNCTION pg_temp.check_admin(ok boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'Panel de LibreCarga: %',label; END IF; END $$;
CREATE FUNCTION pg_temp.denied(cmd text,expected text DEFAULT 'LC_FORBIDDEN')
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE cmd;
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM=expected THEN RETURN; END IF;
    RAISE;
  END;
  RAISE EXCEPTION 'Faltó % para %',expected,cmd;
END $$;
DO $suite$
DECLARE
  owner_id uuid:=gen_random_uuid(); tech uuid:=gen_random_uuid(); accountant uuid:=gen_random_uuid();
  session_key uuid:=gen_random_uuid(); other uuid:=gen_random_uuid();
  org uuid:=gen_random_uuid(); co text:='integracion_'||org; ws text:='ws_'||left(owner_id::text,8);
  rfc text:='XAXX010101002'; h text:=encode(sha256(convert_to(co,'UTF8')),'hex');
  ev uuid:=gen_random_uuid(); file_name text:=org||'/'||repeat('1',64)||'.pdf';
  event jsonb; dto jsonb; details jsonb; response jsonb; rev uuid; request uuid:=gen_random_uuid();
  customer text:=jsonb_build_object('sub',owner_id,'role','authenticated','session_id',gen_random_uuid())::text;
  admin_claims text:=jsonb_build_object('sub',tech,'role','authenticated','session_id',session_key)::text;
  admin_role text;
BEGIN
  PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
  INSERT INTO auth.users(id,email) SELECT id,id||'@example.test' FROM unnest(ARRAY[owner_id,tech,accountant]) id;
  INSERT INTO public.user_profiles(id,email,platform_role,status)
    VALUES(tech::text,tech||'@example.test','SUPERADMIN','ACTIVO')
    ON CONFLICT (id) DO UPDATE SET platform_role='SUPERADMIN',status='ACTIVO';
  IF NOT EXISTS(SELECT FROM public.organizations WHERE id=ws AND owner_user_id::text=owner_id::text) THEN
    RAISE EXCEPTION 'El alta de Auth no creó el despacho del propietario';
  END IF;
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal) VALUES
    (co,owner_id,ws,co,rfc,'601','64000'),(co||'_independiente',owner_id,ws,co||'_independiente','XAXX010101003','601','64000');
  INSERT INTO public.workspace_members(id,workspace_id,user_id,email,role,status,invited_by)
    VALUES(tech::text,ws,tech,tech||'@example.test','SOCIO','ACTIVO',owner_id),
      (accountant::text,ws,accountant,accountant||'@example.test','CONTADOR','ACTIVO',owner_id);
  INSERT INTO public.company_member_access(id,company_id,member_id,user_id,role_override)
    VALUES(tech::text,co,tech::text,tech,'SOCIO'),(accountant::text,co,accountant::text,accountant,'CONTADOR');

  PERFORM set_config('request.jwt.claims',customer,true);
  PERFORM pg_temp.denied('SELECT public.lc_admin_panel()');
  PERFORM public.lc_set_enabled(co,true);
  PERFORM public.lc_connect(public.lc_issue_code(co),org,rfc,'2026-11-01',h);
  INSERT INTO storage.objects(bucket_id,name,metadata)
    VALUES('librecarga-pdf',file_name,'{"mimetype":"application/pdf","size":1050}');
  event:=jsonb_build_object('id',ev,'org',org,'kind','purchase','source',gen_random_uuid(),'version',1,
    'data',jsonb_build_object('date','2026-11-10','state','active','currency','USD','amount',1292,'rate',18.2,
      'foreign',true,'thirdParty',org,'reference','NO_INCLUIR_EN_PANEL','support','sha256:'||repeat('1',64)));
  PERFORM pg_temp.check_admin(public.lc_receive(h,event)->>'status'='pending','recepción inicial');
  PERFORM pg_temp.denied(format('SELECT public.lc_status(%L,%L,false,false,0,0,null)',h,other),'LC_NOT_CONNECTED');
  dto:=public.lc_status(h,org,false,false,4,1,NULL);
  PERFORM pg_temp.check_admin(dto='{"pending":1,"blocked":0,"rejected":0,"suspended":false}', 'métricas del acuse');
  PERFORM public.lc_status(h,org,false,false,4,1,NULL);
  PERFORM pg_temp.check_admin((SELECT count(*)=1 FROM public.lc_incidents
    WHERE company_id=co AND code='delivery_failed' AND resolved_at IS NULL),'deduplicación de alertas');

  -- Probar los permisos de las funciones y las políticas con el rol API efectivo.
  PERFORM set_config('request.jwt.claims',admin_claims,true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM pg_temp.check_admin(public.has_company_role(co,'SOCIO') AND NOT public.lc_customer_actor(),
    'un administrador con doble rol queda separado del cliente');
  PERFORM pg_temp.check_admin(NOT EXISTS(SELECT FROM public.lc_proposals WHERE company_id=co)
    AND NOT EXISTS(SELECT FROM public.lc_links WHERE company_id=co)
    AND NOT EXISTS(SELECT FROM public.lc_changes WHERE company_id=co)
    AND public.lc_pdf(co,ev,NULL) IS NULL,'las políticas ocultan las propuestas y el PDF');
  IF has_table_privilege('authenticated','storage.objects','SELECT') THEN
    PERFORM pg_temp.check_admin(NOT EXISTS(SELECT FROM storage.objects WHERE bucket_id='librecarga-pdf' AND name=file_name),
      'el rol de plataforma no obtiene el PDF de Storage');
  END IF;
  PERFORM pg_temp.check_admin(NOT has_function_privilege('authenticated',
    'public.lc_customer_review(text,uuid,text,text,jsonb,jsonb,jsonb)','EXECUTE')
    AND NOT has_function_privilege('authenticated','public.lc_status(text,uuid,boolean,boolean,integer,integer,timestamptz)','EXECUTE')
    AND NOT has_function_privilege('anon','public.lc_admin_panel(text,text,integer,text)','EXECUTE')
    AND NOT has_table_privilege('authenticated','public.lc_admin_log','SELECT'),'sin rutas directas ni anónimas');
  BEGIN
    INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(co,'bank:registro',co);
    RAISE EXCEPTION 'Se permitió editar equivalencias';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM pg_temp.denied(format('SELECT public.lc_set_enabled(%L,false)',co));
  PERFORM pg_temp.denied(format('SELECT public.lc_issue_code(%L)',co));
  PERFORM pg_temp.denied(format('SELECT public.lc_revoke(%L)',co));
  PERFORM pg_temp.denied(format('SELECT public.lc_review_context(%L,%L)',co,ev));
  PERFORM pg_temp.denied(format('SELECT public.lc_review(%L,%L,''reject'',''Prohibido'',null,null)',co,ev));
  PERFORM pg_temp.denied(format('SELECT public.lc_change_concept(%L,null,null,null)',co));

  dto:=public.lc_admin_panel(co,'all',1,co);
  details:=dto->'detail';
  PERFORM pg_temp.check_admin(dto->>'total'='1' AND details->>'companyId'=co
    AND details->>'state'='error' AND details->'alerts'='["delivery_failed"]'
    AND dto::text NOT LIKE '%NO_INCLUIR_EN_PANEL%' AND dto::text NOT LIKE '%'||h||'%'
    AND dto::text NOT LIKE '%'||ev||'%' AND dto::text NOT LIKE '%"amount"%','directorio aislado y sin contenido');
  rev:=(details->>'revision')::uuid;
  PERFORM pg_temp.check_admin(public.lc_support_session('start',co)=co,'soporte iniciado');
  PERFORM public.lc_support_session('start',co);
  PERFORM pg_temp.denied('SELECT public.lc_admin_panel()');
  PERFORM pg_temp.denied(format('SELECT public.lc_admin_action(%L,''suspend'',''bloqueada durante soporte'',%L,%L)',co,rev,request));
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',tech,'role','authenticated','session_id',other)::text,true);
  PERFORM pg_temp.check_admin(public.lc_support_session('status') IS NULL,'sesiones de Auth independientes');
  PERFORM set_config('request.jwt.claims',admin_claims,true);
  PERFORM pg_temp.check_admin(public.lc_support_session('status')=co,'la restricción persiste');
  PERFORM public.lc_support_session('end',co);
  PERFORM public.lc_support_session('end',co);
  PERFORM pg_temp.denied(format('SELECT public.lc_admin_action(%L,''suspend'',''corto'',%L,%L)',co,rev,request),'LC_INVALID_REQUEST');
  response:=public.lc_admin_action(co,'suspend','Prueba de suspensión',rev,request);
  PERFORM pg_temp.check_admin(EXISTS(SELECT FROM jsonb_array_elements(public.lc_admin_panel('', 'error')->'items') x
    WHERE x->>'companyId'=co AND x->>'state'='suspended' AND x->'alerts' ? 'delivery_failed'),
    'la suspensión no oculta fallos activos');
  RAISE NOTICE 'PUENTE_OK H07';
  PERFORM pg_temp.check_admin(response->>'localSuspended'='true' AND
    public.lc_admin_action(co,'suspend','Prueba de suspensión',rev,request)=response,'repetición de la misma operación');
  PERFORM pg_temp.denied(format('SELECT public.lc_admin_action(%L,''resume'',''Petición obsoleta'',%L,%L)',co,rev,gen_random_uuid()),'LC_STALE');
  rev:=(response->>'revision')::uuid;
  PERFORM pg_temp.denied(format('SELECT public.lc_admin_action(%L,''resume'',''Cambio de intención'',%L,%L)',co,rev,request),'LC_INVALID_REQUEST');
  EXECUTE 'RESET ROLE';
  PERFORM pg_temp.check_admin((SELECT count(*)=1 FROM public.lc_admin_log WHERE request_id=request)
    AND (SELECT count(*)=3 FROM public.admin_audit_logs WHERE actor_user_id=tech::text AND target_id=co),
    'una apertura, una salida y una suspensión auditadas');
  PERFORM pg_temp.denied(format('SELECT public.lc_receive(%L,%L)',h,event),'LC_SUSPENDED');
  dto:=public.lc_status(h,org,true,true,5,0,now());
  PERFORM pg_temp.check_admin(dto->>'suspended'='true' AND NOT EXISTS (
    SELECT FROM public.lc_incidents WHERE company_id=co AND resolved_at IS NULL),'contacto durante suspensión y recuperación');

  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',accountant,'role','authenticated','session_id',other)::text,true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM pg_temp.denied(format('SELECT public.lc_revoke(%L)',co));
  PERFORM pg_temp.check_admin(public.lc_pdf(co,ev,NULL)=file_name,'el contador conserva sus documentos');
  PERFORM pg_temp.check_admin(public.lc_review(co,ev,'reject','Falta un dato contable',NULL,NULL)->>'status'='rejected',
    'la suspensión técnica no impide decidir sobre eventos recibidos');
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims',admin_claims,true);
  PERFORM public.lc_admin_action(co,'resume','Condición resuelta',rev,gen_random_uuid());
  details:=public.lc_admin_panel(co,'suspended',1,co)->'detail';
  PERFORM pg_temp.check_admin(details->>'localSuspended'='false' AND details->>'remoteSuspended'='true'
    AND details->>'paused'='true' AND details->>'state'='suspended','la reanudación no altera el origen');
  PERFORM public.lc_status(h,org,true,false,5,0,now());
  UPDATE public.lc_links SET last_contact_at=now()-interval '16 minutes' WHERE company_id=co;
  PERFORM pg_temp.check_admin((public.lc_admin_panel(co,'paused',1,co)->'detail'->'alerts')='[]',
    'una pausa de cliente no genera alerta de desconexión');
  PERFORM public.lc_status(h,org,false,false,0,0,now());
  UPDATE public.lc_links SET last_contact_at=now()-interval '16 minutes' WHERE company_id=co;
  details:=public.lc_admin_panel(co,'error',1,co)->'detail';
  PERFORM pg_temp.check_admin(details->'alerts'='["no_contact"]','umbral de 15 minutos');
  dto:=public.lc_admin_action(co,'diagnose',NULL,(details->>'revision')::uuid,gen_random_uuid());
  PERFORM pg_temp.check_admin(dto->'alerts'='["no_contact"]','diagnóstico local conserva la marca de tiempo');
  dto:=public.lc_status(h,org,false,false,0,0,now());
  PERFORM pg_temp.check_admin(dto->>'rejected'='1' AND NOT EXISTS (
    SELECT FROM public.lc_incidents WHERE company_id=co AND resolved_at IS NULL),'recuperación al siguiente contacto');
  UPDATE public.lc_links SET rfc='XAXX010101004' WHERE company_id=co;
  PERFORM pg_temp.denied(format('SELECT public.lc_status(%L,%L,false,false,0,0,null)',h,org),'LC_RFC_CHANGED');
  PERFORM pg_temp.denied(format('SELECT public.lc_receive(%L,%L)',h,event),'LC_RFC_CHANGED');
  PERFORM pg_temp.check_admin((public.lc_admin_panel(co,'error',1,co)->'detail'->'alerts')='["rfc_changed"]','RFC modificado');
  UPDATE public.lc_links SET rfc='XAXX010101002' WHERE company_id=co;
  PERFORM public.lc_refresh_incidents(co);
  PERFORM pg_temp.check_admin((SELECT count(*)=3 AND bool_and(resolved_at IS NOT NULL)
    FROM public.lc_incidents WHERE company_id=co),'se conservan tres episodios resueltos');

  FOREACH admin_role IN ARRAY ARRAY['SUPPORT_READONLY','BILLING_OPS','SUPERADMIN'] LOOP
    PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
    UPDATE public.user_profiles SET platform_role=admin_role,
      status=CASE WHEN admin_role='SUPERADMIN' THEN 'SUSPENDIDO' ELSE 'ACTIVO' END WHERE id=tech::text;
    PERFORM set_config('request.jwt.claims',admin_claims,true);
    PERFORM pg_temp.denied('SELECT public.lc_admin_panel()');
    PERFORM pg_temp.denied(format('SELECT public.lc_set_enabled(%L,false)',co));
    IF admin_role='SUPPORT_READONLY' THEN
      PERFORM public.lc_support_session('start',co);
      PERFORM public.lc_support_session('end',co);
    ELSE
      PERFORM pg_temp.denied(format('SELECT public.lc_support_session(''start'',%L)',co));
    END IF;
  END LOOP;
  PERFORM set_config('request.jwt.claims',customer,true);
  PERFORM public.lc_revoke(co);
  PERFORM public.lc_connect(public.lc_issue_code(co),org,rfc,'2026-11-01',repeat('b',64));
  PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
  PERFORM pg_temp.denied(format('SELECT public.lc_remote_revoke(%L,%L)',co,h),'LC_NOT_CONNECTED');
  PERFORM pg_temp.check_admin((SELECT active FROM public.lc_links WHERE company_id=co),
    'una baja tardía no afecta a la nueva conexión');
  PERFORM public.lc_remote_revoke(co,repeat('b',64));
  PERFORM pg_temp.check_admin((SELECT NOT active FROM public.lc_links WHERE company_id=co),
    'la credencial exacta permite la revocación del origen');
  PERFORM set_config('request.jwt.claims',customer,true);
  PERFORM public.lc_set_enabled(co,false);
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM pg_temp.check_admin(public.lc_pdf(co,ev,NULL)=file_name,'PDF histórico después de la desactivación');
  EXECUTE 'RESET ROLE';
  PERFORM pg_temp.check_admin(NOT EXISTS(SELECT FROM public.polizas WHERE company_id=co)
    AND NOT EXISTS(SELECT FROM public.lc_links WHERE company_id=co AND active),'sin movimientos contables y revocación efectiva');
END $suite$;
ROLLBACK;
