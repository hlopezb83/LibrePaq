BEGIN;
CREATE FUNCTION pg_temp.bank_rows(bank text,equity text,difference numeric) RETURNS jsonb
LANGUAGE sql AS $$
 SELECT jsonb_build_array(jsonb_build_object('accountId',bank,'cargo',greatest(difference,0),'abono',greatest(-difference,0)),
   jsonb_build_object('accountId',equity,'cargo',greatest(-difference,0),'abono',greatest(difference,0)))
$$;
DO $$
DECLARE
  usr uuid:=gen_random_uuid(); org uuid:=gen_random_uuid(); co text:='b_'||org;
  h text:=encode(sha256(convert_to(co,'UTF8')),'hex'); bank text:=co||':b'; equity text:=co||':e';
  msg jsonb:=jsonb_build_object('org',org,'source','opening:b','kind','receipt');
  data jsonb:='{"date":"2026-11-01","bankId":"b","currency":"MXN","rate":1,"amount":500,"openAmount":500,"state":"active","category":"apertura_bancaria","reference":"Banco de prueba"}';
  hdr jsonb:='{"fecha":"2026-11-01","tipo":"DIARIO","concepto":"Apertura verificada","openingVerified":true}';
  ev uuid; ack jsonb; previous text; failed boolean:=false;
BEGIN
  INSERT INTO auth.users(id,email) VALUES(usr,usr||'@example.test');
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Pruebas de apertura',usr);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,usr,co,'Banco de prueba','AAA010101AAA','601','64000');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',usr,'role','authenticated')::text,true);
  PERFORM public.lc_set_enabled(co,true);
  INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash) VALUES(co,org,'AAA010101AAA','2026-11-01',h);
  INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,initial_balance)
    VALUES(bank,co,'102.01','Bancos','ACTIVO','DEUDORA',1,true,'102.01',100),
      (equity,co,'301.01','Apertura','CAPITAL','ACREEDORA',1,true,'301.01',0);
  INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(co,'bank:b',bank),(co,'role:opening',equity);
  ev:=gen_random_uuid();
  ack:=public.lc_receive(h,msg||jsonb_build_object('id',ev,'version',1,'data',data));
  IF ack->>'status'<>'pending' OR NOT EXISTS (SELECT FROM public.lc_proposals WHERE id=ev
       AND (lc_proposals.data->>'existingBalance')::numeric=100 AND lc_proposals.data->>'opening'='true'
       AND lc_proposals.data->>'cutoff'='2026-11-01') THEN RAISE EXCEPTION 'Apertura el día del corte'; END IF;
  BEGIN PERFORM public.lc_review(co,ev,'approve',null,hdr,pg_temp.bank_rows(bank,equity,-400));
  EXCEPTION WHEN raise_exception THEN failed:=SQLERRM='LC_VERIFY_BANK'; END;
  IF NOT failed THEN RAISE EXCEPTION 'Signo contrario aceptado'; END IF;
  ack:=public.lc_review(co,ev,'approve',null,hdr,pg_temp.bank_rows(bank,equity,400));
  previous:=ack->>'poliza_id';
  IF (public.lc_balances(co,'2026-11-01')->>'banks')::numeric<>500 THEN RAISE EXCEPTION 'Sólo faltante real'; END IF;
  ack:=public.lc_receive(h,msg||jsonb_build_object('id',gen_random_uuid(),'version',2,'data',data));
  IF ack->>'status'<>'linked' OR ack->>'poliza_id' IS DISTINCT FROM previous THEN RAISE EXCEPTION 'Reenvío idéntico'; END IF;

  -- El viejo signo se excluye y el nuevo sustituye el anterior en una aprobación.
  data:=data||'{"date":"2026-11-04","amount":90,"openAmount":90}';
  ev:=gen_random_uuid();
  ack:=public.lc_receive(h,msg||jsonb_build_object('id',ev,'kind','payment','version',4,'data',data));
  IF ack->>'status'<>'pending' OR NOT EXISTS (SELECT FROM public.lc_proposals WHERE id=ev AND previous_poliza_id=previous
    AND (lc_proposals.data->>'existingBalance')::numeric=100 AND lc_proposals.data->>'cutoff'='2026-11-04')
    THEN RAISE EXCEPTION 'Cambio de fecha y signo'; END IF;
  PERFORM public.lc_receive(h,msg||jsonb_build_object('id',gen_random_uuid(),'version',5,'data',data||'{"state":"excluded"}'));
  ack:=public.lc_receive(h,msg||jsonb_build_object('id',gen_random_uuid(),'version',3,'data',data));
  IF ack->>'status'<>'superseded' THEN RAISE EXCEPTION 'Versión tardía del otro signo'; END IF;
  failed:=false;
  BEGIN PERFORM public.lc_review(co,ev,'approve',null,hdr,pg_temp.bank_rows(bank,equity,-190));
  EXCEPTION WHEN raise_exception THEN failed:=SQLERRM IN ('LC_VERIFY_BANK','LC_REVERSAL_DATE'); END;
  IF NOT failed THEN RAISE EXCEPTION 'Apertura retroactiva'; END IF;
  ack:=public.lc_review(co,ev,'approve',null,hdr||'{"fecha":"2026-11-04"}',pg_temp.bank_rows(bank,equity,-190));
  IF (public.lc_balances(co,'2026-11-04')->>'banks')::numeric<>-90 OR
     (public.lc_balances(co,'2026-11-03')->>'banks')::numeric<>500 THEN RAISE EXCEPTION 'Sustitución doble'; END IF;

  -- Una segunda corrección desplaza la fecha entre dos versiones anteriores.
  ev:=gen_random_uuid();
  data:=data||'{"date":"2026-11-03","amount":300,"openAmount":300}';
  ack:=public.lc_receive(h,msg||jsonb_build_object('id',ev,'version',6,'data',data));
  IF NOT EXISTS (SELECT FROM public.lc_proposals WHERE id=ev AND (lc_proposals.data->>'existingBalance')::numeric=100)
    THEN RAISE EXCEPTION 'La apertura antigua se sumó a su propio saldo'; END IF;
  ack:=public.lc_review(co,ev,'approve',null,hdr||'{"fecha":"2026-11-05"}',pg_temp.bank_rows(bank,equity,200));
  IF (public.lc_balances(co,'2026-11-05')->>'banks')::numeric<>300 THEN RAISE EXCEPTION 'Importe final'; END IF;
  ev:=gen_random_uuid();
  PERFORM public.lc_receive(h,msg||jsonb_build_object('id',ev,'version',7,'data',data||'{"state":"cancelled","amount":0,"openAmount":0,"cancelledOn":"2026-11-06"}'));
  PERFORM public.lc_review(co,ev,'approve',null,hdr||'{"fecha":"2026-11-06"}','[]');
  IF (public.lc_balances(co,'2026-11-06')->>'banks')::numeric<>100 THEN RAISE EXCEPTION 'Reversión de apertura conserva el saldo manual'; END IF;
  IF has_function_privilege('service_role','public.lc_receive_movement(text,jsonb)','EXECUTE')
    OR has_function_privilege('authenticated','public.lc_bank_baseline(text,text,date,text)','EXECUTE')
    THEN RAISE EXCEPTION 'Acceso directo indebido'; END IF;
  PERFORM public.lc_revoke(co);
  BEGIN
    PERFORM public.lc_connect(public.lc_issue_code(co),org,'AAA010101AAA','2026-01-01',repeat('e',64));
    RAISE EXCEPTION 'Ampliación con apertura contabilizada';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_OPENING_LOCKED' THEN RAISE; END IF;
  END;
END $$;
ROLLBACK;
