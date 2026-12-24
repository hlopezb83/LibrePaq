-- Se evalúan únicamente servicios y movimientos de prueba. La suma debe
-- cubrir el concepto completo y las claves de todo el grupo quedar reservadas.
BEGIN;
DO $group$
DECLARE
 bank uuid:=gen_random_uuid(); account uuid:=gen_random_uuid(); bill uuid:=gen_random_uuid(); issuer uuid:=gen_random_uuid();
 expense uuid:=gen_random_uuid(); tax uuid:=gen_random_uuid(); evidence uuid:=gen_random_uuid(); packet uuid:=gen_random_uuid();
 service jsonb; other_service jsonb; paid jsonb; other_paid jsonb; proof jsonb; cmd jsonb; opts jsonb;
 cash jsonb; part jsonb; combined jsonb; v jsonb; p jsonb; ledger jsonb; invalid jsonb; rejects integer:=0;
BEGIN
 IF EXISTS(SELECT FROM pg_proc p CROSS JOIN unnest(ARRAY['anon','service_role','authenticated','authenticator']) role_name
   WHERE p.pronamespace='public'::regnamespace AND p.proname IN ('rebuild_mixed_payment_banks','rebuild_mixed_payments_plan',
     'rebuild_mixed_keys','rebuild_mixed_evidence','rebuild_mixed_vat_items','rebuild_mixed_payment_summary')
     AND has_function_privilege(role_name,p.oid,'EXECUTE')) THEN RAISE EXCEPTION 'Funciones internas expuestas'; END IF;
 service:=jsonb_build_object('uuid',bill,'bankId',bank,'issuerPacket',issuer,'issuer','BAN010101AAA',
   'day','2027-01-31','invoice','cfdi-local','base','10.00','vat','1.60','vatRate','16','other',true,'n',2);
 other_service:=service||'{"base":"5.00","vat":"0.80","n":3}';
 paid:=jsonb_build_object('line',gen_random_uuid(),'account',account,'bankId',bank,'amount','0.58','currency','USD',
   'support','estado-simulado','opening',true,'date','2027-01-12');
 other_paid:=paid||jsonb_build_object('line',gen_random_uuid(),'amount','0.29','date','2027-01-20');
 proof:=jsonb_build_object('id',evidence,'digest','soporte-conjunto','month',202701);
 opts:=jsonb_build_object('services',jsonb_build_array(service,other_service),'accounts',jsonb_build_array(jsonb_build_object('id',expense)),
   'documents',jsonb_build_array(proof),'paymentBanks',jsonb_build_array(paid,other_paid),
   'issuers',jsonb_build_array(jsonb_build_object('packet',issuer,'bankId',bank,'rfc','BAN010101AAA',
     'from','2027-01-01','to','2027-01-31')));
 ledger:=jsonb_build_object('company','ejemplo','accounts',jsonb_build_array(jsonb_build_object('id',tax,
   'company_id','ejemplo','type','ACTIVO','is_affectable',true,'code','119-01-001','sat_group_code','119.01',
   'currency','MXN','nature','DEUDORA')));
 part:=jsonb_build_object('n',2,'expense',expense);
 cash:=jsonb_build_object('line',paid->'line','rate','20.0000');
 cmd:=jsonb_build_object('invoice','cfdi-local','document',evidence,'special',jsonb_build_object(
   'services',jsonb_build_array(part),'banks',jsonb_build_array(cash)));
 v:=public.rebuild_mixed_plan(cmd,opts,ledger);
 IF NOT (v#>'{lines,0}') @> '{"nominal":"0.58","rate":"20.0000","credit":"11.60","currency":"USD"}'
   OR v#>'{special,banks,0,mxn}'<>'"11.60"' OR public.rebuild_mixed_evidence(v->'bank')->>'amount'<>'-0.58'
   THEN RAISE EXCEPTION 'Conversión USD incorrecta %',v; END IF;
 combined:=jsonb_set(jsonb_set(cmd,'{special,services,1}',part||'{"n":3}'),
   '{special,banks,1}',jsonb_build_object('line',other_paid->'line','rate','20'));
 v:=public.rebuild_mixed_plan(combined,opts,ledger);
 IF NOT (v#>'{lines,0}') @> '{"nominal":"0.87","credit":"17.40","currency":"USD"}'
   OR v->>'date'<>'2027-01-20' OR (SELECT count(*) FROM public.rebuild_mixed_keys(v))<>5
   OR jsonb_array_length(public.rebuild_mixed_vat_items(v,packet))<>2
   OR public.rebuild_mixed_payment_summary(v)->>'vat'<>'2.40'
   OR (SELECT sum((l->>'debit')::numeric-(l->>'credit')::numeric) FROM jsonb_array_elements(v->'lines') l)<>0
   THEN RAISE EXCEPTION 'Grupo incompleto o descuadrado %',v; END IF;
 FOR invalid IN SELECT bad FROM (VALUES
  (cmd||'{"reverse":"otro"}'::jsonb),(cmd||'{"n":2}'),(cmd||'{"document":"otro"}'),
  (jsonb_set(cmd,'{special,banks,1}',cash)),(jsonb_set(cmd,'{special,services,1}',part)),
  (jsonb_set(cmd,'{special,banks,0,rate}','"19.99"')),(jsonb_set(cmd,'{special,banks,0,rate}','20')),
  (jsonb_set(cmd,'{special,banks,0,amount}','"0.58"')),(combined#-'{special,banks,0}'),
  (combined#-'{special,services,0}'),(jsonb_set(combined,'{special,banks,0,rate}','"20.00001"'))
 ) q(bad) LOOP
   BEGIN
     PERFORM public.rebuild_mixed_plan(invalid,opts,ledger);
     RAISE EXCEPTION 'Se admitió una instrucción inválida %',invalid;
   EXCEPTION WHEN invalid_parameter_value THEN rejects:=rejects+1; END;
 END LOOP;
 FOR invalid IN SELECT bad FROM (VALUES
   (jsonb_set(opts,'{paymentBanks,0,account}','"otra"')),(jsonb_set(opts,'{paymentBanks,0,bankId}','"otra"')),
   (jsonb_set(opts,'{paymentBanks,0,date}','"2027-02-01"')),(jsonb_set(opts,'{issuers,0,from}','"2027-01-15"')),
   (jsonb_set(opts,'{services,0,digest}','"otro"')),(jsonb_set(opts,'{paymentBanks,1,support}','"soporte-conjunto"')),
   (jsonb_set(opts,'{paymentBanks,1,currency}','"MXN"')),(jsonb_set(opts,'{services,1,vatRate}','"8"'))
 ) q(bad) LOOP
   BEGIN
     PERFORM public.rebuild_mixed_plan(combined,invalid,ledger);
     RAISE EXCEPTION 'Se admitió un origen inválido %',invalid;
   EXCEPTION WHEN invalid_parameter_value THEN rejects:=rejects+1; END;
 END LOOP;
 -- Un registro en B debe respetar el TC de la conciliación ya documentada.
 p:=paid||'{"opening":false,"rate":"20.00","mxn":"11.60","accountCurrency":"MXN"}';
 opts:=jsonb_set(opts,'{paymentBanks,0}',p);
 v:=public.rebuild_mixed_plan(cmd,opts,ledger);
 IF NOT (v#>'{lines,0}') @> '{"nominal":"11.60","rate":"1","credit":"11.60","currency":"MXN"}'
   THEN RAISE EXCEPTION 'Conversión repetida al reclasificar'; END IF;
 BEGIN
   PERFORM public.rebuild_mixed_plan(cmd,jsonb_set(opts,'{paymentBanks,0,rate}','"20.00001"'),ledger);
   RAISE EXCEPTION 'No respetó el TC conciliado';
 EXCEPTION WHEN invalid_parameter_value THEN rejects:=rejects+1; END;
 IF rejects<>20 THEN RAISE EXCEPTION 'Faltaron rechazos'; END IF;
 RAISE NOTICE 'Pago USD, grupo y revisión de TC validados. % variantes rechazadas.',rejects;
END $group$;
ROLLBACK;
