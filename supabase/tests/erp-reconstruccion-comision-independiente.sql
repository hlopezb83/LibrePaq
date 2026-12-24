-- Una comisión exclusiva no es una transferencia a proveedores.
-- Importes, identidad del banco y soporte enteramente sintéticos.
BEGIN;
DO $standalone$
DECLARE
 co text:='laboratorio-comision-separada'; actor uuid:=gen_random_uuid();
 main uuid:=gen_random_uuid(); vat uuid:=gen_random_uuid(); bank uuid:=gen_random_uuid();
 proof uuid; accounts jsonb; choice jsonb; source jsonb; pick jsonb; result jsonb;
 account jsonb; bad jsonb; annual jsonb; rejected int:=0;
BEGIN
 IF EXISTS(SELECT FROM pg_proc p CROSS JOIN unnest(ARRAY['authenticated','anon','service_role','authenticator']) role_name
    WHERE p.pronamespace='public'::regnamespace AND p.proname IN ('rebuild_fee_breakdown','rebuild_payment_fee',
     'rebuild_standalone_fee','rebuild_fee_outflows','rebuild_annual_fee','rebuild_fee_pair','rebuild_fee_pair_guard') AND has_function_privilege(role_name,p.oid,'EXECUTE'))
    THEN RAISE EXCEPTION 'Lectores expuestos a la API'; END IF;
 INSERT INTO auth.users(id,email) VALUES(actor,actor||'@example.test');
 INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Ensayo',actor);
 INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
   VALUES(co,actor,co,'Prueba de comisiones','AAA010101AAA','601','64000');
 INSERT INTO public.user_profiles(id,email,platform_role,status) VALUES(actor::text,actor||'@example.test','NONE','ACTIVO')
   ON CONFLICT(id) DO UPDATE SET platform_role='NONE',status='ACTIVO';
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
 PERFORM public.lc_set_enabled(co,true);
 INSERT INTO public.fiscal_firms(workspace_id,owner_user_id,verification_ref) VALUES(co,actor,'ensayo');
 INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash,source_paused)
    VALUES(co,gen_random_uuid(),'AAA010101AAA','2026-01-01',repeat('e',64),true);
 INSERT INTO public.erp27_pilot VALUES(co);
 INSERT INTO public.rebuild_access VALUES(co,2026,actor,'prepare');
 proof:=(public.fiscal_dossier(co,202610,jsonb_build_object('action','upload',
   'pdf',encode(convert_to(E'%PDF-1.4\nDesglose simulado\n%%EOF','UTF8'),'base64'),
   'data','{"kind":"support","rfc":"AAA010101AAA","name":"Desglose.pdf","folio":"S-2026","reason":"Desglose de comisión de prueba",
     "replaces":"","reference":"","paidOn":"","update":0,"surcharge":0,"concepts":[]}'::jsonb))->>'id')::uuid;
 account:=jsonb_build_object('company_id',co,'nature','DEUDORA','currency','MXN','is_affectable',true);
 accounts:=jsonb_build_array(account||jsonb_build_object('id',main,'code','601-01-005','type','GASTOS','sat_group_code','701.10'),
    account||jsonb_build_object('id',vat,'code','119-01-001','type','ACTIVO','sat_group_code','119.01'));
 source:=jsonb_build_object('line',gen_random_uuid(),'statement',gen_random_uuid(),'version',3);
 choice:=source||jsonb_build_object('standalone',true,'rate','19.20','fee',
   jsonb_build_object('amount','5.00','vat','0.80','document',proof));
 pick:=source||jsonb_build_object('date','2026-10-22','currency','USD','amount','-5.80','account',bank,
   'support','sha256:'||repeat('9',64),'label','Comisión de prueba');
 result:=public.rebuild_standalone_fee(co,2026,choice,pick,accounts,true);
 IF result#>'{payment,bank}' IS DISTINCT FROM pick OR result#>'{payment,items}' IS DISTINCT FROM '[]'
    OR result#>'{payment,fee,expense}' IS DISTINCT FROM to_jsonb(main)
    OR result#>'{payment,fee,vatAccount}' IS DISTINCT FROM to_jsonb(vat)
    OR (result#>>'{payment,fee,principal}')::numeric IS DISTINCT FROM 0
    OR result#>'{lines,0,account}' IS DISTINCT FROM to_jsonb(bank)
    OR (result#>>'{lines,0,credit}')::numeric IS DISTINCT FROM 111.36
    OR (result#>>'{lines,1,debit}')::numeric IS DISTINCT FROM 96
    OR (result#>>'{lines,2,debit}')::numeric IS DISTINCT FROM 15.36
    OR jsonb_array_length(result->'lines') IS DISTINCT FROM 3
    THEN RAISE EXCEPTION 'Cargo separado en USD incorrecto'; END IF;
 -- El total por sí solo no prueba que el cargo y su IVA formen un par.
 DECLARE
   principal jsonb:=pick||jsonb_build_object('amount','-5.00','bankId',gen_random_uuid(),'previous',gen_random_uuid());
   impuesto jsonb:=principal||jsonb_build_object('line',gen_random_uuid(),'amount','-0.80');
   cmd jsonb:=choice||jsonb_build_object('vatLine',impuesto->'line');
   p jsonb; t jsonb; r jsonb;
 BEGIN
   r:=public.rebuild_fee_pair(co,2026,cmd,principal,impuesto,accounts,true);
   IF r#>'{payment,bank}' IS DISTINCT FROM principal OR r#>'{payment,vatBank}' IS DISTINCT FROM impuesto
      OR (r#>>'{lines,0,credit}')::numeric IS DISTINCT FROM 111.36
      OR jsonb_array_length(r->'lines') IS DISTINCT FROM 3 THEN RAISE EXCEPTION 'Par USD sin linaje o total incorrecto'; END IF;
   FOR t IN SELECT impuesto||v FROM (VALUES
     ('{"amount":"0.80"}'::jsonb),('{"amount":"-0.79"}'),('{"date":"2026-10-23"}'),('{"version":2}'),
     ('{"statement":"otro"}'),('{"currency":"MXN"}'),('{"support":"distinto"}'),('{"account":"otra"}'),
     ('{"bankId":"otro"}'),('{"previous":"otro"}'),(jsonb_build_object('line',principal->'line'))) q(v)
   LOOP
     BEGIN
       PERFORM public.rebuild_fee_pair(co,2026,cmd||jsonb_build_object('vatLine',t->'line'),principal,t,accounts,true);
       RAISE EXCEPTION 'Se aceptó IVA de otro cargo';
     EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
   END LOOP;
   BEGIN
     PERFORM public.rebuild_fee_pair(co,2026,cmd,principal||'{"amount":"-4.99"}',impuesto||'{"amount":"-0.81"}',accounts,true);
     RAISE EXCEPTION 'Se aceptó un par con desglose incorrecto y el mismo total';
   EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
   p:=(principal-'amount')||'{"journal":"j1","rate":"19.20","nominal":"5.00","mxn":"96.00","clearing":"ab","accountCurrency":"USD"}';
   t:=(impuesto-'amount')||'{"journal":"j2","rate":"19.20","nominal":"0.80","mxn":"15.36","clearing":"cd","accountCurrency":"USD"}';
   cmd:=(cmd-'rate')||'{"clearing":"ab"}';
   r:=public.rebuild_fee_pair(co,2026,cmd,p,t,accounts,false);
   IF r#>'{settlement,vatBank}' IS DISTINCT FROM t OR r#>'{settlement,line}' IS DISTINCT FROM p->'line'
     OR (r#>>'{lines,0,credit}')::numeric IS DISTINCT FROM 111.36 OR r ? 'payment'
     THEN RAISE EXCEPTION 'Transitoria no liberada por ambos cargos'; END IF;
   BEGIN
     PERFORM public.rebuild_fee_pair(co,2026,cmd,p,t||'{"clearing":"ab"}',accounts,false);
     RAISE EXCEPTION 'Transitoria reutilizada';
   EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 END;
 -- Fechas separadas: un solo paquete autorizado, dos pólizas con importes originales.
 DECLARE
   p jsonb:=pick||jsonb_build_object('amount','-5.00','bankId',gen_random_uuid(),'previous',gen_random_uuid(),'currency','MXN');
   t jsonb:=p||jsonb_build_object('line',gen_random_uuid(),'amount','-0.80','date','2026-10-24');
   cmd jsonb:=choice||jsonb_build_object('rate','1','vatLine',t->'line');
   d jsonb; m jsonb; split jsonb;
 BEGIN
   BEGIN
     PERFORM public.rebuild_fee_pair(co,2026,cmd,p,t,accounts,true);
     RAISE EXCEPTION 'Se omitió confirmar la fecha del IVA';
   EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
   cmd:=cmd||'{"confirmVatDate":true}';
   FOR bad IN SELECT t||v FROM (VALUES ('{"date":"2026-11-01"}'::jsonb),('{"date":"2026-10-22"}'),
      ('{"currency":"USD"}'),('{"statement":"otro"}')) q(v)
   LOOP
     BEGIN
       PERFORM public.rebuild_fee_pair(co,2026,cmd,p,bad,accounts,true);
       RAISE EXCEPTION 'Se admitió un par de periodos, fecha o moneda incorrectos';
     EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
   END LOOP;
   d:=public.rebuild_fee_pair(co,2026,cmd,p,t,accounts,true);
   SELECT jsonb_agg(jsonb_build_object('account_id',l->'account','poliza_id','next:prueba',
     'source','next:prueba:'||n,'polizas',jsonb_build_object('periodo',10),'cargo',l->'debit','abono',l->'credit') ORDER BY n) INTO m
   FROM jsonb_array_elements(d->'lines') WITH ORDINALITY u(l,n);
   split:=public.rebuild_next_fee_dates(d,m);
   IF jsonb_array_length(split)<>4 OR split#>>'{0,polizas,fecha}' IS DISTINCT FROM '2026-10-22'
      OR split#>>'{2,polizas,fecha}' IS DISTINCT FROM '2026-10-24'
      OR (split#>>'{0,abono}')::numeric IS DISTINCT FROM 5 OR (split#>>'{2,abono}')::numeric IS DISTINCT FROM 0.80
      OR split#>'{0,poliza_id}'=split#>'{2,poliza_id}'
      OR public.rebuild_fee_bank_check(d,split) IS DISTINCT FROM m
      OR public.rebuild_fee_bank_check(d,jsonb_set(split,'{2,abono}','"0.79"')) IS DISTINCT FROM '[]'
     THEN RAISE EXCEPTION 'Desglose por fecha incorrecto'; END IF;
 END;
 -- Mismo importe sin traslado de IVA. Solo puede usarse con dato explícito.
 result:=public.rebuild_standalone_fee(co,2026,jsonb_set(jsonb_set(choice,'{fee,vat}','"0"'),
   '{fee,amount}','"5.80"'),pick,accounts,true);
 IF jsonb_array_length(result->'lines') IS DISTINCT FROM 2 OR result#>'{payment,fee,vatAccount}' IS DISTINCT FROM 'null'
   THEN RAISE EXCEPTION 'Se inventó un IVA para el cargo'; END IF;
 -- En la reconstrucción solo se libera la transitoria, sin saldo de proveedor.
 annual:=(pick-'amount')||'{"rate":"19.20","nominal":"5.80","mxn":"111.36","clearing":"ab","accountCurrency":"USD"}';
 result:=public.rebuild_standalone_fee(co,2026,(choice-'rate')||'{"clearing":"ab"}',annual,accounts,false);
 IF result ? 'payment' OR result ? 'invoiceSource' OR result ? 'source'
   OR result#>>'{settlement,kind}' IS DISTINCT FROM 'standalone' OR result#>'{settlement,line}' IS DISTINCT FROM pick->'line'
   OR result#>>'{lines,0,nominal}' IS DISTINCT FROM '5.80' OR result#>>'{lines,0,rate}' IS DISTINCT FROM '19.20'
   OR (result#>>'{lines,0,credit}')::numeric IS DISTINCT FROM 111.36 THEN RAISE EXCEPTION 'Transitoria incorrecta'; END IF;
 FOR bad IN SELECT value FROM (VALUES
   (choice-'standalone'),(choice||'{"standalone":false}'),(choice||'{"version":2}'),
   (choice||'{"allocations":[]}'),(choice||'{"rep":"mezcla"}'),(choice||'{"rate":"1"}'),
   (choice||'{"statement":"ajeno"}'),(choice||'{"line":"otro"}'),(choice#-'{fee,vat}'),
   (jsonb_set(choice,'{fee,amount}','"5.01"')),(jsonb_set(choice,'{fee,amount}','"4.99"')),
   (jsonb_set(choice,'{fee,document}',to_jsonb(gen_random_uuid()))),
   (jsonb_set(choice,'{fee,status}','"approved"')),(jsonb_set(choice,'{fee,vat}','0.80'))
 ) values_to_reject(value) LOOP
   BEGIN
     PERFORM public.rebuild_standalone_fee(co,2026,bad,pick,accounts,true);
     RAISE EXCEPTION 'Desglose contradictorio aceptado %',bad;
   EXCEPTION WHEN invalid_parameter_value THEN rejected:=rejected+1; END;
 END LOOP;
 FOR bad IN SELECT value FROM (VALUES
   (pick||'{"amount":"5.80"}'),(pick||'{"date":"2026-11-15"}'),(pick||'{"date":"2025-10-15"}'),
   (pick||'{"currency":"MXN"}'),(pick||'{"amount":"-5.81"}'),(pick||'{"amount":"-5.79"}')
 ) bank_to_reject(value) LOOP
   BEGIN
     PERFORM public.rebuild_standalone_fee(co,2026,choice,bad,accounts,true);
     RAISE EXCEPTION 'Origen incompatible aceptado %',bad;
   EXCEPTION WHEN invalid_parameter_value THEN rejected:=rejected+1; END;
 END LOOP;
 BEGIN
   PERFORM public.rebuild_payment_fee(co,'2026-10-22',choice->'fee','USD',19.2,5.80,accounts);
   RAISE EXCEPTION 'Se permitió generar una transferencia sin principal';
 EXCEPTION WHEN invalid_parameter_value THEN rejected:=rejected+1; END;
 BEGIN
   PERFORM public.rebuild_standalone_fee('ajena',2026,choice,pick,accounts,true);
   RAISE EXCEPTION 'Consulta bancaria ajena';
 EXCEPTION WHEN insufficient_privilege THEN rejected:=rejected+1; END;
 IF rejected<>22 THEN RAISE EXCEPTION 'Faltan casos de rechazo'; END IF;
 RAISE NOTICE 'Comisión independiente validada con 22 casos de rechazo';
END $standalone$;
ROLLBACK;
