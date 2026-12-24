-- Una sola autorización para dos periodos dentro del mismo ejercicio.
-- Sin documentos ni cuentas reales.
BEGIN;
DO $test$
DECLARE
  co text:='qa-transito'; via uuid:=gen_random_uuid(); src jsonb; dst jsonb; acc jsonb;
  catalog jsonb; req jsonb; row1 jsonb; row2 jsonb; lines jsonb; detail jsonb; pair record; bad jsonb;
  bank1 jsonb; bank2 jsonb; wrong record; rejects int:=0;
BEGIN
 IF EXISTS(SELECT FROM pg_proc p CROSS JOIN unnest(ARRAY['authenticated','anon','authenticator','service_role']) r
   WHERE p.pronamespace='public'::regnamespace AND (p.proname LIKE 'rebuild_transfer_%' OR p.proname='rebuild_transit_eligible')
     AND has_function_privilege(r,p.oid,'EXECUTE')) THEN RAISE EXCEPTION 'Ayudante de tránsito expuesto'; END IF;
 acc:=jsonb_build_object('id',via,'code','121-01-074','company_id',co,'name','Fondos en tránsito',
    'currency','MXN','initial_balance','0.00','type','ACTIVO','nature','DEUDORA','sat_group_code','121',
    'is_affectable',true);
 FOR bad IN SELECT x FROM (VALUES
    ('{"company_id":"otra"}'::jsonb),('{"type":"PASIVO"}'),('{"nature":"ACREEDORA"}'),('{"is_affectable":false}'),
    ('{"initial_balance":"0.01"}'),('{"currency":"USD"}'),('{"name":"Pagos por identificar"}'),('{"code":"102-01-001"}'),
    ('{"sat_group_code":"119.01"}'),('{"parent_code":"102-01-000"}')
 ) t(x) LOOP
   catalog:=public.rebuild_next_catalog(jsonb_build_object('company',co,'accounts',jsonb_build_array(acc||bad),'movements','[]'::jsonb));
   IF EXISTS(SELECT FROM jsonb_array_elements(catalog) a WHERE a->'transitEligible'='true') THEN
     RAISE EXCEPTION 'Se mostró un auxiliar ajeno o incompatible %',bad; END IF;
 END LOOP;
 catalog:=public.rebuild_next_catalog(jsonb_build_object('company',co,'accounts',jsonb_build_array(acc),'movements','[]'::jsonb));
 src:=jsonb_build_object('date','2027-04-30','amount','-2.50','line',gen_random_uuid(),'previous',gen_random_uuid(),
    'bankId',gen_random_uuid(),'account',gen_random_uuid(),'statement',gen_random_uuid(),'support','sha256:'||repeat('1',64));
 dst:=jsonb_build_object('date','2027-05-02','line',gen_random_uuid(),'previous',gen_random_uuid(),'bankId',gen_random_uuid(),
    'account',gen_random_uuid(),'statement',gen_random_uuid(),'support','sha256:'||repeat('2',64));
 FOR pair IN SELECT * FROM (VALUES
    ('MXN','MXN','1','2.50','2.50','2.50'),('USD','MXN','19.64','2.50','49.10','49.10'),
    ('MXN','USD','19.64','49.10','2.50','49.10'),('USD','USD','19.64','2.50','2.50','49.10')
 ) q(from_ccy,to_ccy,rate,sent,received,mxn) LOOP
   bank1:=src||jsonb_build_object('currency',pair.from_ccy,'amount','-'||pair.sent);
   bank2:=dst||jsonb_build_object('currency',pair.to_ccy,'amount',pair.received);
   req:=jsonb_build_object('transit',via,'confirmTransit',true,'rate',pair.rate);
   detail:=public.rebuild_transfer_route(2027,bank1,bank2,req,catalog,'[]');
   row1:=jsonb_build_object('poliza_id','next:qa','source','next:qa:1','account_id',bank1->'account',
     'polizas','{"periodo":4}'::jsonb,'cargo','0.00','abono',pair.mxn);
   row2:=row1||jsonb_build_object('source','next:qa:2','account_id',bank2->'account','cargo',pair.mxn,'abono','0.00');
   lines:=public.rebuild_transfer_split(detail,jsonb_build_array(row1,row2));
   IF detail#>>'{payment,transit,account}' IS DISTINCT FROM via::text OR detail#>>'{payment,paidMxn}' IS DISTINCT FROM pair.mxn
      OR jsonb_array_length(lines)<>4 OR lines#>'{0,polizas,fecha}' IS DISTINCT FROM bank1->'date'
      OR lines#>'{2,polizas,fecha}' IS DISTINCT FROM bank2->'date' OR lines#>>'{1,polizas,periodo}' IS DISTINCT FROM '4'
      OR lines#>>'{3,polizas,periodo}' IS DISTINCT FROM '5' OR lines#>'{0,poliza_id}'=lines#>'{2,poliza_id}'
      OR lines#>>'{1,account_id}' IS DISTINCT FROM via::text OR lines#>>'{3,account_id}' IS DISTINCT FROM via::text
      OR lines#>>'{1,cargo}' IS DISTINCT FROM pair.mxn OR lines#>>'{3,abono}' IS DISTINCT FROM pair.mxn
      OR (SELECT count(DISTINCT j->>'source') FROM jsonb_array_elements(lines) j)<>4
      OR EXISTS(SELECT FROM jsonb_array_elements(lines) j GROUP BY j->>'poliza_id'
        HAVING count(*)<>2 OR sum((j->>'cargo')::numeric-(j->>'abono')::numeric)<>0 OR count(DISTINCT j->'polizas')<>1)
      OR (SELECT count(*) FROM public.rebuild_mixed_holding(co,NULL,gen_random_uuid(),gen_random_uuid(),detail) h WHERE h.kind='line')<>2
      THEN RAISE EXCEPTION 'Traspaso inválido %',lines; END IF;
 END LOOP;
 FOR wrong IN SELECT * FROM (VALUES
    (req-'transit',bank2,catalog,'[]'::jsonb),(req-'confirmTransit',bank2,catalog,'[]'),
    (req||'{"confirmTransit":false}',bank2,catalog,'[]'),(req,bank2,'[]','[]'),
    (req,bank2,catalog||catalog,'[]'),(req,bank2,jsonb_set(catalog,'{0,balance}','"0.01"'),'[]'),
    (req,bank2,catalog,jsonb_build_array(jsonb_build_object('account',via))),
    (req,bank2||'{"date":"2027-04-30"}',catalog,'[]'),(req,bank2||'{"date":"2027-03-31"}',catalog,'[]'),
    (req,bank2||'{"date":"2028-01-01"}',catalog,'[]'),(req,bank2||'{"amount":"2.51"}',catalog,'[]'),
    (req||jsonb_build_object('transit',bank1->'account'),bank2,catalog,'[]'),
    (req,bank2||jsonb_build_object('support',bank1->'support'),catalog,'[]'),
    (req,bank2||jsonb_build_object('bankId',bank1->'bankId'),catalog,'[]')
 ) v(cmd,target,accounts,items) LOOP
   BEGIN
     PERFORM public.rebuild_transfer_route(2027,bank1,wrong.target,wrong.cmd,wrong.accounts,wrong.items);
     RAISE EXCEPTION 'Se aceptó un tránsito no autorizado';
   EXCEPTION WHEN invalid_parameter_value THEN rejects:=rejects+1; END;
 END LOOP;
 IF rejects<>14 THEN RAISE EXCEPTION 'Faltan rechazos'; END IF;
 RAISE NOTICE 'Tránsito en cuatro rutas, diez cuentas incompatibles y % rechazos',rejects;
END $test$;
ROLLBACK;
