BEGIN;
DO $bridge$
DECLARE
  co text:='registry-bridge'; actor uuid:=gen_random_uuid(); alternate uuid:=gen_random_uuid();
  org uuid:=gen_random_uuid(); bank uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid();
  h text:=repeat('d',64); acct text:='fx-test'; mapped text:='bank:'||bank;
  why jsonb:='{"reason":"Validación del titular sobre la constancia bancaria"}';
  bank_data jsonb:=jsonb_build_object('bankId',bank,'currency','USD','bank','BASE','last4','0041');
  config jsonb:=why||(bank_data-'currency')||jsonb_build_object('accountId',acct,
    'validFrom','2026-09-01','validTo','2026-10-31');
  doc jsonb:=jsonb_build_object('org',org,'bankId',bank,'id',sid,'version',1,'status','received',
    'currency','USD','from','2026-10-01','to','2026-10-31','support','sha256:'||repeat('a',64));
  lines jsonb:=jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'date','2026-10-02','reference','DOC',
    'description','Cobro ficticio','amount',10,'page',1));
  complete jsonb:=doc||jsonb_build_object('version',2,'status','verified','lines',lines,'opening',0,'closing',10);
  catalog jsonb:=jsonb_build_array(bank_data); view_data jsonb; ack jsonb; path text;
BEGIN
  INSERT INTO auth.users(id,email) VALUES(actor,actor||'@example.test'),(alternate,alternate||'@example.test');
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Ensayo del puente',actor::text);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,actor::text,co,'Ensayo','AAA010101AAA','601','64000');
  INSERT INTO public.user_profiles(id,email,platform_role,status)
    VALUES(actor::text,actor||'@example.test','NONE','ACTIVO'),(alternate::text,alternate||'@example.test','NONE','ACTIVO')
    ON CONFLICT(id) DO UPDATE SET platform_role='NONE',status='ACTIVO';
  INSERT INTO public.workspace_members(id,workspace_id,user_id,email,role,invited_by,status,access_scope)
    VALUES('registry-contador',co,alternate,alternate||'@example.test','CONTADOR',actor,'ACTIVO','ALL_COMPANIES');
  INSERT INTO public.company_member_access(id,company_id,member_id) VALUES('bridge-reg-access',co,'registry-contador');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  PERFORM public.lc_set_enabled(co,true);
  INSERT INTO public.fiscal_firms(workspace_id,owner_user_id,verification_ref) VALUES(co,actor,'ensayo');
  INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash,source_paused)
    VALUES(co,org,'AAA010101AAA','2026-01-01',h,true);
  INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,currency)
    VALUES(acct,co,'102.03','Divisa','ACTIVO','DEUDORA',1,true,'102.01','USD'),
      ('unverified',co,'102.04','Otro','ACTIVO','DEUDORA',1,true,'102.01','USD'),
      ('local',co,'102.05','Pesos','ACTIVO','DEUDORA',1,true,'102.01','MXN');
  INSERT INTO public.erp27_pilot VALUES(co);
  PERFORM public.erp27_publish_banks(h,org,catalog);
  view_data:=public.bank_registry(co);
  IF view_data->>'active'<>'false' OR view_data->'sources'<>catalog OR view_data->>'canManage'<>'true'
    THEN RAISE EXCEPTION 'Un piloto no activa el padrón. La pausa no oculta las fuentes.'; END IF;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',alternate,'role','authenticated')::text,true);
  SET LOCAL ROLE authenticated;
  view_data:=public.bank_registry(co);
  IF view_data->'sources'<>'[]' OR view_data->>'canManage'<>'false'
    THEN RAISE EXCEPTION 'El perfil de contador sin autorización ve orígenes'; END IF;
  BEGIN
    PERFORM public.bank_registry(co,'activate',why||'{"version":0}');
    RAISE EXCEPTION 'Activación sin autorización del despacho';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  PERFORM public.bank_registry(co,'activate',why||'{"version":0}');
  BEGIN
    PERFORM public.bank_registry(co,'accredit',config||'{"version":1,"last4":"0042"}');
    RAISE EXCEPTION 'Aceptó terminación distinta';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE 'Comprueba el origen%' THEN RAISE; END IF; END;
  BEGIN
    PERFORM public.bank_registry(co,'accredit',config||'{"version":1,"accountId":"local"}');
    RAISE EXCEPTION 'Aceptó cuenta MXN con origen USD';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE 'Comprueba el origen%' THEN RAISE; END IF; END;
  BEGIN
    INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(co,mapped,acct);
    RAISE EXCEPTION 'Equivalencia antes de acreditar';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_BANK_ACCOUNT' THEN RAISE; END IF; END;
  PERFORM public.bank_registry(co,'accredit',config||'{"version":1}');
  SET LOCAL ROLE authenticated;
  INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(co,mapped,acct);
  RESET ROLE;
  IF public.erp27_bank_preflight(h,org,bank,'BASE','0041','USD','2026-10-01','2026-10-31')->>'ready'<>'true'
    THEN RAISE EXCEPTION 'No aceptó el destino vigente'; END IF;
  BEGIN
    PERFORM public.erp27_bank_preflight(h,org,bank,'BASE','0041','USD','2026-08-31','2026-09-01');
    RAISE EXCEPTION 'Prevalidación fuera de vigencia';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_BANK_ACCOUNT' THEN RAISE; END IF; END;
  BEGIN
    PERFORM public.erp27_receive_bank(h,doc||'{"to":"2026-11-01"}',true);
    RAISE EXCEPTION 'Sonda después de la vigencia';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_BANK_ACCOUNT' THEN RAISE; END IF; END;
  PERFORM public.erp27_publish_banks(h,org,jsonb_build_array(bank_data||'{"last4":"0042"}'));
  BEGIN
    PERFORM public.erp27_receive_bank(h,doc,true);
    RAISE EXCEPTION 'Catálogo cambiado después de acreditar';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_BANK_CATALOG' THEN RAISE; END IF; END;
  PERFORM public.erp27_publish_banks(h,org,catalog);
  path:=public.erp27_receive_bank(h,doc,true)->>'objectName';
  -- Metadatos ficticios sin objetos ni documentos reales.
  INSERT INTO storage.objects(bucket_id,name,metadata) VALUES('librecarga-bank',path,'{"mimetype":"application/pdf","size":500}');
  ack:=public.erp27_receive_bank(h,doc,false);
  PERFORM public.bank_registry(co,'suspend',why||jsonb_build_object('version',2,'accountId',acct));
  IF public.erp27_receive_bank(h,doc,false) IS DISTINCT FROM ack THEN RAISE EXCEPTION 'Se perdió el acuse'; END IF;
  BEGIN
    PERFORM public.erp27_receive_bank(h,complete,false);
    RAISE EXCEPTION 'La suspensión permitió una versión nueva';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_BANK_ACCOUNT' THEN RAISE; END IF; END;
  PERFORM public.bank_registry(co,'accredit',config||'{"version":3}');
  ack:=public.erp27_receive_bank(h,complete,false);
  IF public.erp27_receive_bank(h,complete,false) IS DISTINCT FROM ack THEN RAISE EXCEPTION 'Duplicación'; END IF;
  BEGIN
    PERFORM public.erp27_reassign_bank(co,bank,acct,'unverified','Origen nuevo sin validar');
    RAISE EXCEPTION 'Cambió a un auxiliar no acreditado';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM<>'LC_BANK_ACCOUNT' AND SQLERRM NOT LIKE 'Selecciona un banco acreditado%' THEN RAISE; END IF; END;
  IF (SELECT count(*) FROM public.bank_statement_lines WHERE company_id=co AND account_id=acct)<>1
    OR (SELECT count(*) FROM public.erp27_bank_evidence WHERE company_id=co AND account_id=acct)<>2
    OR NOT EXISTS(SELECT FROM public.lc_mappings WHERE company_id=co AND key=mapped AND account_id=acct)
    OR EXISTS(SELECT FROM public.polizas WHERE company_id=co)
    THEN RAISE EXCEPTION 'Cambio de mapeo, efecto monetario o pérdida de historia'; END IF;
END $bridge$;
ROLLBACK;
