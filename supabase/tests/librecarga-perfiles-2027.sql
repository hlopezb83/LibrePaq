BEGIN;
DO $test$
DECLARE actor uuid:='11110000-1000-4000-8000-000000000001'; co text:='demo'; l text;
 org uuid:='21210000-1000-4000-8000-000000000001'; bank_id uuid:=gen_random_uuid();
 pdf jsonb; object_path text; token_hash text:=repeat('b',64);
BEGIN
 INSERT INTO auth.users(id,email) VALUES(actor,actor||'@example.test');
 INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Prueba',actor::text);
 INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
 VALUES(co,actor::text,co,'Prueba','AAA010101AAA','601','64000');
 INSERT INTO public.user_profiles(id,email,platform_role,status) VALUES(actor::text,actor||'@example.test','NONE','ACTIVO')
 ON CONFLICT(id) DO UPDATE SET platform_role='NONE',status='ACTIVO';
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
 IF public.erp27_access(co) IS DISTINCT FROM '{"bank":false,"review":false,"legacy":true}'::jsonb
 THEN RAISE EXCEPTION 'Empresa sin piloto no conserva su flujo anterior'; END IF;
 INSERT INTO public.erp27_pilot VALUES(co);
 INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,initial_balance)
 VALUES(co||'ar',co,'105.01','Clientes','ACTIVO','DEUDORA',1,true,'105.01',0),
 (co||'bank',co,'102.01','Banco','ACTIVO','DEUDORA',1,true,'102.01',0);
 FOREACH l IN ARRAY ARRAY['a','b','c'] LOOP
   INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto,review_status)
    VALUES(co||l,co,'INGRESO',ascii(l),'2026-10-03',2026,10,'Ejemplo','APROBADA');
   INSERT INTO public.poliza_movements(id,poliza_id,account_id,account_code,account_name,referencia,cargo,abono,line_position)
    VALUES(co||l||'1',co||l,co||'bank','102.01','Banco',CASE WHEN l='c' THEN 'unique' ELSE 'same' END,123,0,1),
          (co||l||'2',co||l,co||'ar','105.01','Clientes','',0,123,2);
   INSERT INTO public.bank_statement_lines(id,company_id,account_id,fecha,ejercicio,periodo,descripcion,referencia,abono_banco,cargo_banco)
   VALUES(co||l,co,co||'bank','2026-10-03',2026,10,'Prueba',CASE WHEN l='c' THEN 'unique' ELSE 'same' END,123,0);
 END LOOP;
 INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,serie,folio,emisor_rfc,emisor_nombre,receptor_rfc,receptor_nombre,
 concepto_principal,xml_raw,moneda,total,is_foreign_no_cfdi,review_origin,poliza_id)
 VALUES(co||'doc',co,'EXT-TEST-1','2026-10-03','I','RECIBIDO','EXT','INV-01','XEXX010101000','Prueba exterior','AAA010101AAA','Prueba',
 'Flete','','USD',120,true,'{"country":"CHN","taxId":"123"}',NULL);
 UPDATE public.cfdi_documents SET poliza_id=co||'a' WHERE id=co||'doc';
 INSERT INTO public.fiscal_firms(workspace_id,owner_user_id,verification_ref,verified_at)
 VALUES(co,actor::text,'TEST',statement_timestamp()-interval '1 minute');
 -- Noviembre llega sin intervención del cliente, con los envíos contables en pausa.
 PERFORM public.lc_set_enabled(co,true);
 INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash,source_paused)
   VALUES(co,org,'AAA010101AAA','2026-01-01',token_hash,true);
 PERFORM public.erp27_publish_banks(token_hash,org,jsonb_build_array(jsonb_build_object(
   'bankId',bank_id,'currency','MXN','bank','BBVA','last4','0001')));
 INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(co,'bank:'||bank_id,co||'bank');
 pdf:=jsonb_build_object('org',org,'bankId',bank_id,'id','21210000-1000-4000-8000-000000000002',
   'version',1,'status','received','currency','MXN','from','2026-11-01','to','2026-11-30',
   'support','sha256:'||repeat('a',64));
 object_path:=public.erp27_receive_bank(token_hash,pdf,true)->>'objectName';
 INSERT INTO storage.objects(bucket_id,name,metadata) VALUES('librecarga-bank',object_path,'{"mimetype":"application/pdf","size":500}');
 PERFORM public.erp27_receive_bank(token_hash,pdf,false);
END $test$;

-- Matriz por empresa. En solicitudes reales el rol de PostgreSQL es authenticated.
-- Aprovisionamiento de identidades sintéticas con el mecanismo de servicio.
SET LOCAL request.jwt.claims='{"role":"service_role"}';
DO $setup$
DECLARE r text; uid uuid;
BEGIN
 FOREACH r IN ARRAY ARRAY['SOCIO','CONTADOR','AUXILIAR','CLIENTE_LECTURA','RESTRINGIDO','REVOCADO','INVITADO','SUSPENDIDO','AJENO','SUPERADMIN','SUPPORT_READONLY','BILLING_OPS'] LOOP
   uid:=md5('qa27-'||r)::uuid;
   INSERT INTO auth.users(id,email) VALUES(uid,r||'@example.test');
   INSERT INTO public.user_profiles(id,email,platform_role,status)
   VALUES(uid::text,r||'@example.test',CASE WHEN r IN ('SUPERADMIN','SUPPORT_READONLY','BILLING_OPS') THEN r ELSE 'NONE' END,
       CASE WHEN r='SUSPENDIDO' THEN 'SUSPENDIDO' ELSE 'ACTIVO' END)
   ON CONFLICT (id) DO UPDATE SET status=excluded.status,platform_role=excluded.platform_role;
   IF NOT EXISTS(SELECT FROM public.user_profiles WHERE id=uid::text
      AND (status='SUSPENDIDO')=(r='SUSPENDIDO') AND platform_role=CASE WHEN r IN ('SUPERADMIN','SUPPORT_READONLY','BILLING_OPS') THEN r ELSE 'NONE' END)
   THEN RAISE EXCEPTION 'No se creó el perfil %',r; END IF;
   IF r<>'AJENO' THEN
     INSERT INTO public.workspace_members(id,workspace_id,user_id,email,role,status,invited_by,access_scope)
     VALUES('qa27-'||r,'demo',uid::text,r||'@example.test',CASE WHEN r IN ('SOCIO','AUXILIAR','CLIENTE_LECTURA') THEN r ELSE 'CONTADOR' END,
       CASE WHEN r IN ('REVOCADO','INVITADO') THEN r ELSE 'ACTIVO' END,'qa',CASE WHEN r='RESTRINGIDO' THEN 'RESTRICTED' ELSE 'ALL_COMPANIES' END);
   END IF;
 END LOOP;
 IF has_table_privilege('authenticated','public.erp27_reviews','SELECT') OR
    has_table_privilege('authenticated','public.erp27_matches','INSERT') OR
    has_function_privilege('anon','public.erp27_fiscal(text,integer,integer,jsonb)','EXECUTE') OR
    has_function_privilege('anon','public.erp27_bank(text,text,integer,integer,jsonb)','EXECUTE')
 THEN RAISE EXCEPTION 'Expone tablas o procedimientos'; END IF;
END $setup$;
SET LOCAL ROLE authenticated;
DO $roles$
DECLARE r text; actor text; owner_id text:='11110000-1000-4000-8000-000000000001';
 bank boolean; fiscal boolean; trial int; proposed jsonb; current_review jsonb;
 object_path text:='21210000-1000-4000-8000-000000000001/21210000-1000-4000-8000-000000000002/'||repeat('a',64)||'.pdf';
BEGIN
 FOREACH r IN ARRAY ARRAY['TITULAR','SOCIO','CONTADOR','AUXILIAR','CLIENTE_LECTURA','RESTRINGIDO','REVOCADO','INVITADO','SUSPENDIDO','AJENO','SUPERADMIN','SUPPORT_READONLY','BILLING_OPS'] LOOP
   actor:=CASE WHEN r='TITULAR' THEN owner_id ELSE md5('qa27-'||r)::uuid::text END;
   bank:=r IN ('TITULAR','SOCIO','CONTADOR','AUXILIAR');
   FOR trial IN 0..CASE WHEN r IN ('SOCIO','CONTADOR','AUXILIAR') THEN 2 ELSE 0 END LOOP
     IF trial>0 THEN
       PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated')::text,true);
       PERFORM public.fiscal_manage_staff('demo','qa27-'||r,actor,trial=1);
     END IF;
     PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated','email',r||'@example.test')::text,true);
     fiscal:=r='TITULAR' OR (trial=1 AND r IN ('SOCIO','CONTADOR'));
     IF public.erp27_access('demo') IS DISTINCT FROM jsonb_build_object('bank',bank,'review',fiscal,'legacy',false)
        OR public.erp27_access('otro') IS DISTINCT FROM '{"bank":false,"review":false,"legacy":false}'::jsonb
     THEN RAISE EXCEPTION 'Permisos de interfaz %',r; END IF;
     IF public.erp27_read_pdf(object_path) IS DISTINCT FROM bank THEN RAISE EXCEPTION 'Acceso a PDF %',r; END IF;
     BEGIN
       proposed:=public.erp27_statements('demo','demobank',2026,11,NULL,NULL);
       IF NOT bank OR proposed->0->>'objectName' IS DISTINCT FROM object_path
         THEN RAISE EXCEPTION 'Acuse bancario %',r; END IF;
     EXCEPTION WHEN OTHERS THEN IF bank OR SQLERRM<>'BANK_ACCESS' THEN RAISE; END IF; END;
     BEGIN
       proposed:=public.erp27_mcp_user('demo','issue',NULL,NULL,'prepare');
       IF NOT fiscal OR proposed->>'secret' IS NULL THEN RAISE EXCEPTION 'Credencial MCP %',r; END IF;
     EXCEPTION WHEN OTHERS THEN IF fiscal OR SQLERRM<>'MCP_ACCESS' THEN RAISE; END IF; END;
     IF NOT fiscal AND NOT (trial=1 AND r='AUXILIAR') THEN
       BEGIN
         PERFORM public.fiscal_dossier('demo',202611,'{"action":"upload"}'::jsonb);
         RAISE EXCEPTION 'Carga al expediente fiscal indebida %',r;
       EXCEPTION WHEN insufficient_privilege THEN NULL; END;
     END IF;
     BEGIN
       proposed:=public.erp27_bank('demo','demobank',2026,10);
       IF NOT bank OR jsonb_array_length(proposed)=0 THEN RAISE EXCEPTION 'Banco inesperado %',r; END IF;
       SELECT value INTO STRICT proposed FROM jsonb_array_elements(proposed) WHERE value->>'exact'='true';
       PERFORM public.erp27_bank('demo','demobank',2026,10,jsonb_build_array(proposed));
       -- Revertir sólo esta prueba para que el siguiente perfil encuentre la misma línea.
       RAISE SQLSTATE 'Z2701';
     EXCEPTION WHEN SQLSTATE 'Z2701' THEN NULL;
       WHEN OTHERS THEN IF bank OR SQLERRM<>'BANK_ACCESS' THEN RAISE; END IF; END;
     BEGIN
       current_review:=public.erp27_fiscal('demo',2026,10)->0;
       IF NOT fiscal OR current_review IS NULL THEN RAISE EXCEPTION 'Dictamen indebido %',r; END IF;
       PERFORM public.erp27_fiscal('demo',2026,10,current_review||'{"nature":"Costo","decision":"Parcial","percentage":"42.50","reason":"Ensayo"}'::jsonb);
     EXCEPTION WHEN OTHERS THEN IF fiscal OR SQLERRM<>'REVIEW_STAFF' THEN RAISE; END IF; END;
     RAISE NOTICE 'Perfil % etapa % banco=% dictamen=%',r,trial,bank,fiscal;
   END LOOP;
 END LOOP;
END $roles$;
ROLLBACK;
