BEGIN;
DO $test$
DECLARE
  actor uuid:=gen_random_uuid(); org uuid:=gen_random_uuid(); co text:='test-'||actor;
  acct text:=co||'-bank'; h text:=repeat('c',64); k text:='bank:'||gen_random_uuid();
  row1 jsonb:=jsonb_build_object('bankId',substr(k,6),'bank','BBVA','last4','0042','currency','USD');
  row2 jsonb:=jsonb_build_object('bankId',gen_random_uuid(),'bank','BASE','last4','0043','currency','USD');
  body jsonb:=jsonb_build_array(row1,row2); snapshot jsonb;
BEGIN
  IF has_function_privilege('authenticated','public.erp27_publish_banks(text,uuid,jsonb)','execute')
    OR has_function_privilege('anon','public.erp27_bank_catalog(text)','execute')
    OR has_table_privilege('authenticated','public.erp27_bank_catalogs','select')
    OR EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r
      WHERE has_function_privilege(r,'public.erp27_protect_bank_account()','execute'))
    OR NOT has_function_privilege('service_role','public.erp27_publish_banks(text,uuid,jsonb)','execute')
    THEN RAISE EXCEPTION 'Privilegios de catálogo'; END IF;
  INSERT INTO auth.users(id,email) VALUES(actor,actor||'@example.test');
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Prueba',actor::text);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,actor::text,co,'Prueba','AAA010101AAA','601','64000');
  INSERT INTO public.user_profiles(id,email,platform_role,status) VALUES(actor::text,actor||'@example.test','NONE','ACTIVO')
    ON CONFLICT(id) DO UPDATE SET platform_role='NONE',status='ACTIVO';
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  PERFORM public.lc_set_enabled(co,true);
  INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash)
    VALUES(co,org,'AAA010101AAA','2026-01-01',h);
  INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,currency)
    VALUES(acct,co,'102.02','USD','ACTIVO','DEUDORA',1,true,'102.01','USD'),
      (co||'mx',co,'102.01','MXN','ACTIVO','DEUDORA',1,true,'102.01','MXN'),
      (co||'ar',co,'105.01','Clientes','ACTIVO','DEUDORA',1,true,'105.01','USD');
  IF public.erp27_bank_catalog(co)->>'lastContactAt' IS NOT NULL
    OR public.lc_status(h,org,true,false,0,0,NULL) ? 'bankCatalog' THEN RAISE EXCEPTION 'Contacto sin piloto'; END IF;
  -- Un vínculo fuera del piloto sigue usando el contrato previo.
  INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(co,k,acct);
  UPDATE public.accounts SET currency='MXN' WHERE id=acct;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cambio fuera del piloto'; END IF;
  UPDATE public.accounts SET currency='USD' WHERE id=acct;
  DELETE FROM public.lc_mappings WHERE company_id=co AND key=k;
  INSERT INTO public.erp27_pilot VALUES(co);
  IF public.lc_status(h,org,true,true,0,0,NULL) ? 'bankCatalog' THEN RAISE EXCEPTION 'Contacto suspendido'; END IF;
  BEGIN
    PERFORM public.erp27_publish_banks(h,org,body);
    RAISE EXCEPTION 'Publicación suspendida';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_SUSPENDED' THEN RAISE; END IF; END;
  IF public.lc_status(h,org,true,false,3,1,NULL)->>'bankCatalog' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Pausa'; END IF;
  BEGIN
    PERFORM public.erp27_publish_banks(h,gen_random_uuid(),body);
    RAISE EXCEPTION 'Empresa incorrecta';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_NOT_CONNECTED' THEN RAISE; END IF; END;
  BEGIN
    PERFORM public.erp27_publish_banks(h,org,jsonb_build_array(row1||'{"number":"12345678"}'));
    RAISE EXCEPTION 'Cuenta completa';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_INVALID_CATALOG' THEN RAISE; END IF; END;
  BEGIN
    PERFORM public.erp27_publish_banks(h,org,jsonb_build_array(row1,row1));
    RAISE EXCEPTION 'Duplicado';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_INVALID_CATALOG' THEN RAISE; END IF; END;
  IF public.erp27_publish_banks(h,org,body)<>'{"accepted":true}'::jsonb
    OR public.erp27_bank_catalog(co)->'accounts'<>'[]'::jsonb THEN RAISE EXCEPTION 'Exposición sin acreditar'; END IF;
  BEGIN
    INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(co,k,acct);
    RAISE EXCEPTION 'Cambio sin acreditación';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_BANK_STAFF' THEN RAISE; END IF; END;
  INSERT INTO public.fiscal_firms(workspace_id,owner_user_id,verification_ref) VALUES(co,actor,'test-catalog');
  snapshot:=public.erp27_bank_catalog(co);
  IF snapshot->'accounts'<>body OR snapshot->>'receivedAt' IS NULL OR snapshot->>'lastContactAt' IS NULL
    OR snapshot->>'queued'<>'3' OR snapshot->>'failed'<>'1' OR snapshot->>'paused'<>'true'
    OR EXISTS(SELECT FROM public.lc_mappings WHERE company_id=co) THEN RAISE EXCEPTION 'Catálogo'; END IF;
  BEGIN
    INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(co,k,co||'mx');
    RAISE EXCEPTION 'Moneda incorrecta';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_BANK_ACCOUNT' THEN RAISE; END IF; END;
  BEGIN
    INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(co,k,co||'ar');
    RAISE EXCEPTION 'Grupo incorrecto';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_BANK_ACCOUNT' THEN RAISE; END IF; END;
  PERFORM public.erp27_publish_banks(h,org,jsonb_build_array(row1,row1||jsonb_build_object('bankId',gen_random_uuid())));
  BEGIN
    INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(co,k,acct);
    RAISE EXCEPTION 'Terminación ambigua';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_BANK_CATALOG' THEN RAISE; END IF; END;
  PERFORM public.erp27_publish_banks(h,org,body);
  SET LOCAL ROLE authenticated;
  INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(co,k,acct);
  -- El titular puede seguir editando otros auxiliares y los datos compatibles de un banco asignado.
  UPDATE public.accounts SET currency='USD' WHERE id=co||'mx';
  IF NOT FOUND THEN RAISE EXCEPTION 'Cambio del auxiliar libre'; END IF;
  UPDATE public.accounts SET currency='MXN' WHERE id=co||'mx';
  UPDATE public.accounts SET name='Nombre revisado',code='102-99',currency='USD',type='ACTIVO',is_affectable=true WHERE id=acct;
  IF NOT FOUND THEN RAISE EXCEPTION 'Edición compatible del auxiliar'; END IF;
  UPDATE public.accounts SET code='102.02' WHERE id=acct;
  BEGIN
    UPDATE public.accounts SET currency='MXN' WHERE id=acct;
    RAISE EXCEPTION 'Cambio de divisa con equivalencia';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE 'Este auxiliar de LibreCarga debe conservar%' THEN RAISE; END IF; END;
  BEGIN
    UPDATE public.accounts SET type='PASIVO' WHERE id=acct;
    RAISE EXCEPTION 'Cambio de rubro con equivalencia';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE 'Este auxiliar de LibreCarga debe conservar%' THEN RAISE; END IF; END;
  BEGIN
    UPDATE public.accounts SET code='1029' WHERE id=acct;
    RAISE EXCEPTION 'Cambio a otra agrupación';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE 'Este auxiliar de LibreCarga debe conservar%' THEN RAISE; END IF; END;
  BEGIN
    UPDATE public.accounts SET is_affectable=false WHERE id=acct;
    RAISE EXCEPTION 'Conversión a cuenta acumulativa';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE 'Este auxiliar de LibreCarga debe conservar%' THEN RAISE; END IF; END;
  BEGIN
    INSERT INTO public.accounts(id,company_id,code,parent_code,name,type,nature,level,is_affectable,sat_group_code,currency)
      VALUES(co||'sub',co,'102.02.01','102.02','Hija','ACTIVO','DEUDORA',2,true,'102.01','USD');
    RAISE EXCEPTION 'Subcuenta bajo el banco asignado';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE 'Este auxiliar de LibreCarga debe seguir%' THEN RAISE; END IF; END;
  BEGIN
    UPDATE public.accounts SET parent_code='102.02' WHERE id=co||'mx';
    RAISE EXCEPTION 'Cambio de cuenta padre';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE 'Este auxiliar de LibreCarga debe seguir%' THEN RAISE; END IF; END;
  -- Mientras no haya originales puede retirarse deliberadamente la equivalencia.
  DELETE FROM public.lc_mappings WHERE company_id=co AND key=k;
  UPDATE public.accounts SET currency='MXN' WHERE id=acct;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cuenta liberada'; END IF;
  UPDATE public.accounts SET currency='USD' WHERE id=acct;
  INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(co,k,acct);
  BEGIN
    INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(co,'bank:'||(row2->>'bankId'),acct);
    RAISE EXCEPTION 'Auxiliar ocupado';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_BANK_OCCUPIED' THEN RAISE; END IF; END;
  BEGIN
    INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(co,'role:fee',acct);
    RAISE EXCEPTION 'Reutilización del banco';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_BANK_OCCUPIED' THEN RAISE; END IF; END;
  RESET ROLE;
  PERFORM public.erp27_publish_banks(h,org,'[]');
  IF public.erp27_bank_catalog(co)->'accounts'<>'[]'::jsonb OR NOT EXISTS(
    SELECT FROM public.lc_mappings WHERE company_id=co AND key=k AND account_id=acct)
    THEN RAISE EXCEPTION 'Se sobrescribió la equivalencia'; END IF;
  PERFORM public.erp27_publish_banks(h,org,body);
  UPDATE public.lc_links SET active=false,revoked_at=now() WHERE company_id=co;
  IF EXISTS(SELECT FROM public.erp27_bank_catalogs WHERE company_id=co) THEN RAISE EXCEPTION 'Catálogo caduco'; END IF;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',gen_random_uuid(),'role','authenticated')::text,true);
  BEGIN
    PERFORM public.erp27_bank_catalog(co);
    RAISE EXCEPTION 'Otra empresa';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'BANK_ACCESS' THEN RAISE; END IF; END;
END $test$;
ROLLBACK;
