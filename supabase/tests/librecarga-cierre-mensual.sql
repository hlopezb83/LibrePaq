BEGIN;
CREATE FUNCTION pg_temp.check_month(ok boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS NOT TRUE THEN RAISE EXCEPTION 'Conciliación mensual: %',label; END IF; END $$;
CREATE FUNCTION pg_temp.fail_month(cmd text,reason text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE cmd;
  RAISE EXCEPTION 'Se esperaba %',reason;
EXCEPTION WHEN raise_exception THEN IF SQLERRM<>reason THEN RAISE; END IF;
END $$;
DO $test$
DECLARE
  actor uuid:=gen_random_uuid(); tech uuid:=gen_random_uuid(); org uuid:=gen_random_uuid();
  co text:='monthly-'||org; token text:=md5(co)||md5(co); rfc text:='QZT010101A99';
  client text:=jsonb_build_object('sub',actor,'role','authenticated')::text;
  server text:='{"role":"service_role"}';
  src uuid:=gen_random_uuid(); ev uuid:=gen_random_uuid(); fiscal text:=upper(gen_random_uuid()::text);
  day0 date:='2025-01-31'; request jsonb; actual jsonb; snapshot jsonb; answer jsonb;
  doc jsonb; lines jsonb; entries jsonb; journal text; stored timestamptz; past jsonb;
  issue uuid:=gen_random_uuid(); another uuid:=gen_random_uuid();
BEGIN
  PERFORM pg_temp.check_month(
    public.lc_posting_day('2026-10-01T00:00:00Z',2026,10)='2026-10-01' AND
    public.lc_posting_day('2026-12-01T00:00:00Z',2026,12)='2026-12-01' AND
    public.lc_posting_day('2026-01-01T00:00:00Z',2026,1)='2026-01-01' AND
    public.lc_posting_day('2026-01-01T00:00:00Z',2025,12)='2025-12-31' AND
    public.lc_posting_day('2026-10-01T00:00:01Z',2026,10)='2026-09-30' AND
    public.lc_posting_day('2026-10-01T12:00:00-06:00',2026,10)='2026-10-01',
    'día fiscal de pólizas importadas e instantes reales');
  PERFORM pg_temp.check_month((SELECT relrowsecurity FROM pg_class WHERE oid='public.lc_monthly_snapshots'::regclass)
    AND NOT has_table_privilege('authenticated','public.lc_monthly_snapshots','SELECT,INSERT,UPDATE,DELETE')
    AND NOT has_function_privilege('authenticated','public.lc_monthly_exchange(text,uuid,date,jsonb)','EXECUTE')
    AND NOT has_function_privilege('authenticated','public.lc_monthly_sources(text,uuid,date,text,jsonb)','EXECUTE')
    AND NOT has_function_privilege('anon','public.lc_monthly_close(text,date)','EXECUTE')
    AND NOT has_function_privilege('service_role','public.lc_monthly_detail(text,date,text,integer)','EXECUTE')
    AND has_function_privilege('authenticated','public.lc_monthly_detail(text,date,text,integer)','EXECUTE')
    AND has_function_privilege('service_role','public.lc_monthly_exchange(text,uuid,date,jsonb)','EXECUTE'),'ACL');
  PERFORM set_config('request.jwt.claims',server,true);
  INSERT INTO auth.users(id,email) VALUES(actor,actor||'@example.test'),(tech,tech||'@example.test');
  INSERT INTO public.user_profiles(id,email,platform_role,status)
    VALUES(tech::text,tech||'@example.test','SUPERADMIN','ACTIVO')
    ON CONFLICT(id) DO UPDATE SET platform_role='SUPERADMIN',status='ACTIVO';
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Prueba',actor);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,actor,co,'Prueba',rfc,'601','64000');
  PERFORM set_config('request.jwt.claims',client,true);
  PERFORM pg_temp.fail_month(format('SELECT public.lc_monthly_close(%L,%L)',co,day0),'LC_FORBIDDEN');
  PERFORM public.lc_set_enabled(co,true);
  PERFORM public.lc_connect(public.lc_issue_code(co),org,rfc,'2025-01-01',token);
  PERFORM pg_temp.fail_month(format('SELECT public.lc_monthly_close(%L,%L)',co,'2024-12-31'),'LC_MONTHLY_PERIOD');
  PERFORM pg_temp.fail_month(format('SELECT public.lc_monthly_close(%L,current_date+2)',co),'LC_MONTHLY_PERIOD');
  PERFORM pg_temp.fail_month(format('SELECT public.lc_monthly_detail(%L,%L,''cxp'',-1)',co,day0),'LC_PAGE');
  PERFORM pg_temp.fail_month(format('SELECT public.lc_monthly_detail(%L,%L,''bad'',0)',co,day0),'LC_CATEGORY');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',tech,'role','authenticated')::text,true);
  PERFORM pg_temp.fail_month(format('SELECT public.lc_monthly_close(%L,%L)',co,day0),'LC_FORBIDDEN');
  PERFORM pg_temp.fail_month(format('SELECT public.lc_monthly_detail(%L,%L,''cxp'')',co,day0),'LC_FORBIDDEN');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',gen_random_uuid(),'role','authenticated')::text,true);
  PERFORM pg_temp.fail_month(format('SELECT public.lc_monthly_close(%L,%L)',co,day0),'LC_FORBIDDEN');
  PERFORM set_config('request.jwt.claims',client,true);

  INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,initial_balance)
    VALUES(co||'due',co,'201-01-001','Proveedor','PASIVO','ACREEDORA',3,true,'201.01',0),
      (co||'op',co,'501-01-001','Costo','COSTOS','DEUDORA',3,true,'501.01',0),
      (co||'bank',co,'102-01-001','Banco','ACTIVO','DEUDORA',3,true,'102.01',50),
      (co||'income',co,'401-01-001','Ingreso','INGRESOS','ACREEDORA',3,true,'401.01',0);
  INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,emisor_rfc,emisor_nombre,
    receptor_rfc,receptor_nombre,concepto_principal,moneda,tipo_cambio,total,subtotal,metodo_pago,xml_raw)
    VALUES(fiscal,co,fiscal,'2025-01-10T12:00Z','I','RECIBIDO','CCC010101CC1','Proveedor',rfc,'Cliente',
      'Transporte','MXN',1,100,100,'PPD','<prueba/>');
  doc:=jsonb_build_object('org',org,'kind','purchase','source',src,'id',ev,'version',1,'data',jsonb_build_object(
    'date','2025-01-10','amount',100,'currency','MXN','rate',1,'uuid',fiscal,'state','active','reference','INTERNO'));
  PERFORM public.lc_receive(token,doc);
  answer:=public.lc_monthly_close(co,day0);
  PERFORM pg_temp.check_month(answer#>>'{coverage,pending}'='1' AND (answer#>>'{actual,costs}')::numeric=0
    AND answer->'origin'='null' AND answer->'difference'='null','sin efecto de propuestas');
  lines:=jsonb_build_array(jsonb_build_object('accountId',co||'op','cargo',40.01,'abono',0),
    jsonb_build_object('accountId',co||'op','cargo',59.99,'abono',0),
    jsonb_build_object('accountId',co||'due','cargo',0,'abono',100));
  journal:=public.lc_review(co,ev,'approve',NULL,'{"tipo":"DIARIO","fecha":"2025-01-10"}',lines)->>'poliza_id';
  PERFORM public.lc_receive(token,doc||jsonb_build_object('id',gen_random_uuid(),'version',2));
  actual:=public.lc_balances(co,day0)-'accounts';
  answer:=public.lc_monthly_close(co,day0);
  PERFORM pg_temp.check_month(answer->'actual'=actual AND actual='{"cxp":100,"costs":100,"cxc":0,"banks":50,"revenue":0}'
    AND answer#>'{coverage,unmapped}'='["cxc"]' AND answer#>>'{coverage,linked}'='1'
    AND answer#>>'{coverage,approved}'='0','mismos saldos, una operación');
  answer:=public.lc_monthly_close(co,'2025-02-01');
  PERFORM pg_temp.check_month((answer#>>'{actual,costs}')::numeric=0 AND (answer#>>'{actual,cxp}')::numeric=100,
    'flujo del mes frente a saldo acumulado');
  entries:=public.lc_monthly_detail(co,day0,'costs');
  PERFORM pg_temp.check_month(jsonb_array_length(entries->'rows')=2 AND entries#>>'{rows,0,poliza_id}'=journal
    AND entries->>'more'='false','partidas de la póliza');

  PERFORM set_config('request.jwt.claims',server,true);
  PERFORM pg_temp.fail_month(format('SELECT public.lc_monthly_exchange(%L,%L,%L)',token,gen_random_uuid(),day0),'LC_NOT_CONNECTED');
  PERFORM pg_temp.fail_month(format('SELECT public.lc_monthly_exchange(%L,%L,%L)',repeat('b',64),org,day0),'LC_NOT_CONNECTED');
  request:=jsonb_build_array(jsonb_build_object('kind','purchase','source',src),
    jsonb_build_object('kind','purchase_credit','source',another));
  answer:=public.lc_monthly_sources(token,org,day0,'costs',request);
  PERFORM pg_temp.check_month((answer#>>'{rows,0,amount}')::numeric=100 AND answer#>'{rows,0,polizas}'=jsonb_build_array(journal)
    AND answer#>'{rows,1,amount}'='null' AND answer#>'{rows,1,polizas}'='[]','cruce agrupado sin inventar ceros');
  PERFORM pg_temp.fail_month(format('SELECT public.lc_monthly_sources(%L,%L,%L,''banks'',%L)',token,org,day0,request),'LC_MONTHLY_INVALID');
  PERFORM pg_temp.fail_month(format('SELECT public.lc_monthly_sources(%L,%L,%L,''costs'',%L)',token,org,day0,request||request),'LC_MONTHLY_INVALID');
  answer:=public.lc_monthly_exchange(token,org,day0);
  PERFORM pg_temp.check_month(answer->'actual'=actual AND NOT EXISTS(
    SELECT FROM public.lc_monthly_snapshots WHERE company_id=co),'consulta sin guardar');

  snapshot:=jsonb_build_object('org',org,'cutoff','2025-01-01','period',day0,'asOf',clock_timestamp(),
    'expected','{"cxc":0,"cxp":100,"banks":null,"revenue":0,"costs":100.01}'::jsonb,
    'sources',3,'covered',1,'unacknowledged',1,'incomplete',1);
  FOREACH past IN ARRAY ARRAY[snapshot||'{"note":"privado"}',snapshot||'{"cutoff":"2025-01-02"}',
    snapshot||'{"sources":4}',snapshot||'{"period":"2025-01-10"}',snapshot||jsonb_build_object('org',another),
    jsonb_set(snapshot,'{expected,cxc}','2.001'),jsonb_set(snapshot,'{expected,xml}','"privado"'),
    jsonb_set(snapshot,'{expected,banks}','"1"'),snapshot-'asOf',snapshot||'{"asOf":"2025-02-30T12:00:00Z"}'] LOOP
    PERFORM pg_temp.fail_month(format('SELECT public.lc_monthly_exchange(%L,%L,%L,%L)',token,org,day0,past),'LC_MONTHLY_INVALID');
  END LOOP;
  past:=snapshot||jsonb_build_object('asOf',clock_timestamp()+interval '10 minutes');
  PERFORM pg_temp.fail_month(format('SELECT public.lc_monthly_exchange(%L,%L,%L,%L)',token,org,day0,past),'LC_MONTHLY_STALE');
  answer:=public.lc_monthly_exchange(token,org,day0,snapshot);
  PERFORM pg_temp.check_month(answer#>>'{origin,stale}'='false' AND answer#>'{difference,cxc}'='null'
    AND answer#>'{difference,banks}'='null' AND (answer#>>'{difference,costs}')::numeric=0.01
    AND (answer#>>'{difference,revenue}')::numeric=0 AND answer::text NOT LIKE '%INTERNO%'
    AND NOT (answer->'origin' ? 'org') AND NOT (answer->'actual' ? 'accounts'),'diferencia y cobertura por indicador');
  SELECT received_at INTO STRICT stored FROM public.lc_monthly_snapshots WHERE company_id=co AND period=day0;
  PERFORM public.lc_monthly_exchange(token,org,day0,snapshot);
  PERFORM pg_temp.check_month((SELECT received_at=stored FROM public.lc_monthly_snapshots WHERE company_id=co),'reenvío idéntico');
  past:=snapshot||jsonb_build_object('asOf',clock_timestamp()-interval '1 hour');
  PERFORM pg_temp.fail_month(format('SELECT public.lc_monthly_exchange(%L,%L,%L,%L)',token,org,day0,past),'LC_MONTHLY_STALE');
  past:=jsonb_set(snapshot,'{expected,costs}','100');
  PERFORM pg_temp.fail_month(format('SELECT public.lc_monthly_exchange(%L,%L,%L,%L)',token,org,day0,past),'LC_MONTHLY_CONFLICT');

  -- Las propuestas posteriores sólo vuelven obsoleto el corte si pertenecen al intervalo.
  INSERT INTO public.lc_proposals(id,company_id,kind,source,version,digest,status,data)
    VALUES(another,co,'adjustment',another,1,'qa','pending','{"date":"2025-02-01","state":"active"}');
  PERFORM pg_temp.check_month(public.lc_monthly_exchange(token,org,day0)#>>'{origin,stale}'='false','otro mes');
  INSERT INTO public.lc_proposals(id,company_id,kind,source,version,digest,status,data)
    SELECT gen_random_uuid(),co,'adjustment',gen_random_uuid(),1,'qa','blocked','{"date":"2025-01-21","state":"pending"}'
      FROM generate_series(1,51);
  INSERT INTO public.lc_proposals(id,company_id,kind,source,version,digest,status,data)
    VALUES(issue,co,'adjustment',issue,1,'qa','rejected','{"date":"2025-01-22","state":"pending"}');
  PERFORM set_config('request.jwt.claims',client,true);
  answer:=public.lc_monthly_close(co,day0);
  PERFORM pg_temp.check_month(answer#>>'{origin,stale}'='true' AND answer#>>'{coverage,blocked}'='51'
    AND answer#>>'{coverage,rejected}'='1' AND answer#>>'{coverage,pending}'='0','corte desactualizado');
  entries:=public.lc_monthly_detail(co,day0,'exceptions',0);
  PERFORM pg_temp.check_month(jsonb_array_length(entries->'rows')=50 AND entries->>'more'='true'
    AND jsonb_array_length(public.lc_monthly_detail(co,day0,'exceptions',1)->'rows')=2,'paginación real');
  PERFORM pg_temp.check_month(NOT EXISTS(SELECT FROM public.period_locks WHERE company_id=co)
    AND (SELECT count(*) FROM public.polizas WHERE company_id=co)=1,'ningún cierre ni asiento automático');

  PERFORM set_config('request.jwt.claims',server,true);
  snapshot:=past||jsonb_build_object('asOf',clock_timestamp());
  answer:=public.lc_monthly_exchange(token,org,day0,snapshot);
  PERFORM pg_temp.check_month((answer#>>'{difference,costs}')::numeric=0 AND answer#>>'{origin,stale}'='false',
    'corrección posterior al centavo');
  UPDATE public.lc_monthly_snapshots SET generated_at=clock_timestamp()-interval '25 hours' WHERE company_id=co;
  UPDATE public.lc_links SET receive_suspended=true WHERE company_id=co;
  PERFORM pg_temp.fail_month(format('SELECT public.lc_monthly_exchange(%L,%L,%L,%L)',token,org,day0,snapshot),'LC_SUSPENDED');
  PERFORM pg_temp.check_month(public.lc_monthly_exchange(token,org,day0)#>>'{origin,stale}'='true',
    'vigencia de 24 horas y lectura suspendida');
  UPDATE public.lc_links SET receive_suspended=false,token_hash=repeat('a',64),linked_at=clock_timestamp() WHERE company_id=co;
  PERFORM pg_temp.fail_month(format('SELECT public.lc_monthly_exchange(%L,%L,%L)',token,org,day0),'LC_NOT_CONNECTED');
  PERFORM pg_temp.check_month(public.lc_monthly_exchange(repeat('a',64),org,day0)->'origin'='null','vínculo nuevo');
  INSERT INTO public.sat_watch(doc,company_id,uuid,verified,checked_at)
    SELECT d.id,co,upper(d.uuid),d.status_sat,now() FROM public.cfdi_documents d WHERE d.company_id=co;
  -- La versión enlazada no duplica renglones de la póliza aprobada. Los
  -- acuses sin póliza ni antecedente siguen en cobertura, nunca en el libro.
  INSERT INTO public.lc_proposals(id,company_id,kind,source,version,digest,status,data)
    SELECT gen_random_uuid(),co,'adjustment',gen_random_uuid(),1,'qa','linked',
      jsonb_build_object('reference','SIN POLIZA','date',day0,'state','active')
    FROM generate_series(1,150);
  PERFORM pg_temp.check_month((SELECT count(*)=3 AND bool_and(event_id IS NOT DISTINCT FROM ev
      AND reference IS NOT DISTINCT FROM 'INTERNO')
    FROM public.lc_ledger(co,day0) WHERE poliza_id=journal),'sin duplicados ni cambio de procedencia');
  PERFORM set_config('request.jwt.claims',client,true);
  answer:=public.lc_monthly_close(co,day0);
  PERFORM pg_temp.check_month(answer->'actual'=actual AND answer#>>'{coverage,linked}'='151',
    'los acuses sin asiento cuentan para cobertura y conservan los cinco saldos');
  PERFORM set_config('request.jwt.claims',server,true);
  INSERT INTO public.period_locks(company_id,ejercicio,periodo,is_locked) VALUES(co,2025,1,true),(co,2025,13,true);
  PERFORM set_config('request.jwt.claims',client,true);
  answer:=public.lc_monthly_close(co,day0);
  PERFORM pg_temp.check_month(answer->>'closed'='true' AND answer->>'yearClosed'='true','estado mensual y anual');
  PERFORM public.lc_set_enabled(co,false);
  PERFORM pg_temp.fail_month(format('SELECT public.lc_monthly_close(%L,%L)',co,day0),'LC_FORBIDDEN');
  PERFORM set_config('request.jwt.claims',server,true);
  PERFORM pg_temp.fail_month(format('SELECT public.lc_monthly_exchange(%L,%L,%L)',repeat('a',64),org,day0),'LC_NOT_CONNECTED');
END $test$;
ROLLBACK;
