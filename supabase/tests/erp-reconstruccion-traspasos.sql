-- Sólo datos ficticios. El traspaso no alimenta cartera, IVA ni resultados.
BEGIN;
DO $test$
DECLARE
 co text:='ensayo-traspaso'; src jsonb; dst jsonb; original jsonb; receiving jsonb; d jsonb; m jsonb;
 pack uuid:=gen_random_uuid(); entry text:='next:'||pack; sample record; bad jsonb; rejected int:=0;
BEGIN
 IF EXISTS(SELECT FROM pg_proc p CROSS JOIN unnest(ARRAY['authenticated','anon','authenticator','service_role']) r
     WHERE p.pronamespace='public'::regnamespace AND p.proname IN ('rebuild_transfer_plan','rebuild_transfer_valid')
       AND has_function_privilege(r,p.oid,'EXECUTE')) THEN RAISE EXCEPTION 'Helper de traspaso expuesto'; END IF;
 original:=jsonb_build_object('date','2027-04-07','version',2,'line',gen_random_uuid(),'account',gen_random_uuid(),
    'bankId',gen_random_uuid(),'previous',gen_random_uuid(),'statement',gen_random_uuid(),'support','sha256:'||repeat('1',64),
    'amount','-20.00','currency','MXN');
 receiving:=jsonb_build_object('date','2027-04-08','version',3,'line',gen_random_uuid(),'account',gen_random_uuid(),
    'bankId',gen_random_uuid(),'previous',gen_random_uuid(),'statement',gen_random_uuid(),'support','sha256:'||repeat('2',64),
    'amount','20.00','currency','MXN');
 FOR sample IN SELECT * FROM (VALUES
   ('MXN','MXN','20.00','1','20.00'),('USD','USD','20.00','19.17139215','383.43'),('USD','MXN','383.43','19.17139215','383.43'),
   ('USD','MXN','400.01','20.00025','400.01'),('MXN','USD','1.00','20','20.00')
 ) s(c1,c2,received,rate,paid)
 LOOP
   src:=original||jsonb_build_object('currency',sample.c1);
   dst:=receiving||jsonb_build_object('currency',sample.c2,'amount',sample.received);
   IF sample.c1='USD' AND sample.c2='MXN' THEN dst:=dst||jsonb_build_object('date',src->'date'); END IF;
   d:=public.rebuild_transfer_plan(2027,src,dst,sample.rate);
   IF d#>'{payment,bank}' IS DISTINCT FROM src OR d#>'{payment,targetBank}' IS DISTINCT FROM dst
     OR d#>'{payment,items}' IS DISTINCT FROM '[]' OR d#>'{payment,kind}' IS DISTINCT FROM '"transfer"'
     OR d#>>'{lines,0,credit}' IS DISTINCT FROM sample.paid OR d#>>'{lines,1,debit}' IS DISTINCT FROM sample.paid
     OR d#>>'{lines,0,rate}' IS DISTINCT FROM (CASE WHEN sample.c1='USD' THEN sample.rate ELSE '1' END)
     OR d#>>'{lines,1,rate}' IS DISTINCT FROM (CASE WHEN sample.c2='USD' THEN sample.rate ELSE '1' END)
     OR d#>'{payment,rate}' IS DISTINCT FROM d#>'{lines,0,rate}'
     OR d#>>'{payment,paidMxn}' IS DISTINCT FROM sample.paid OR d#>>'{payment,fx}' IS DISTINCT FROM '0.00'
     OR d#>>'{lines,1,nominal}' IS DISTINCT FROM sample.received OR jsonb_array_length(d->'lines')<>2
      THEN RAISE EXCEPTION 'Traslado incorrecto %',d; END IF;
   IF (SELECT count(DISTINCT h.k) FROM public.rebuild_mixed_holding(co,NULL,gen_random_uuid(),pack,d) h
       WHERE h.scope='bank:'||co AND h.kind='line' AND h.k IN (src->>'line',dst->>'line'))<>2
      THEN RAISE EXCEPTION 'Faltó una clave de reserva'; END IF;
   SELECT jsonb_agg(jsonb_build_object('account_id',b->'account','poliza_id',entry,'source',entry||':'||n,
      'cargo',CASE n WHEN 2 THEN sample.paid ELSE '0.00' END,'abono',CASE n WHEN 1 THEN sample.paid ELSE '0.00' END,
      'polizas',jsonb_build_object('company_id',co,'ejercicio',2027,'periodo',4,'origin','TRASPASO_PROPIO'))
      ||CASE WHEN b->>'currency'='USD' THEN jsonb_build_object('moneda','USD','tipo_cambio',sample.rate,
         'cargo_me',CASE n WHEN 2 THEN sample.received ELSE '0' END,'abono_me',CASE n WHEN 1 THEN '20.00' ELSE '0' END)
         ELSE '{}'::jsonb END ORDER BY n) INTO m FROM (VALUES(1,src),(2,dst)) q(n,b);
   IF NOT public.rebuild_transfer_valid(co,2027,pack,d,m)
      OR public.rebuild_transfer_valid(co,2027,pack,d,jsonb_set(m,'{1,cargo}','"19.99"'))
      OR public.rebuild_transfer_valid(co,2027,pack,d,jsonb_set(m,'{0,abono_me}','"5.00"'))
      OR public.rebuild_transfer_valid(co,2027,pack,d,jsonb_set(m,'{1,tipo_cambio}','"22"'))
      OR public.rebuild_transfer_valid(co,2027,pack,jsonb_set(d,'{lines,1,rate}','"22"'),m)
      OR public.rebuild_transfer_valid(co,2027,pack,jsonb_set(d,'{lines,0,rate}','"22"'),m)
      OR public.rebuild_transfer_valid(co,2027,pack,jsonb_set(d,'{payment,bank,date}','"2027-03-31"'),m)
      OR public.rebuild_transfer_valid('otro',2027,pack,d,m)
      OR public.rebuild_transfer_valid(co,2027,pack,d,m||m)
      OR public.rebuild_transfer_valid(co,2027,pack,d,jsonb_set(m,'{1,account_id}',src->'account'))
      THEN RAISE EXCEPTION 'No se detectó una alteración de movimientos'; END IF;
 END LOOP;
 FOR bad IN SELECT x FROM (VALUES
   ('{"amount":"19.99"}'::jsonb),('{"amount":"-20.00"}'),('{"date":"2027-05-01"}'),('{"date":"2027-04-06"}'),
   (jsonb_build_object('account',original->'account')),(jsonb_build_object('bankId',original->'bankId')),
   (jsonb_build_object('statement',original->'statement')),(jsonb_build_object('previous',original->'previous')),
   (jsonb_build_object('support',original->'support')),(jsonb_build_object('line',original->'line')),
   ('{"currency":"EUR"}'),('{"currency":"USD"}')
 ) q(x) LOOP
   BEGIN
     PERFORM public.rebuild_transfer_plan(2027,original,receiving||bad,'1');
     RAISE EXCEPTION 'Se aceptó una contraparte inválida %',bad;
   EXCEPTION WHEN invalid_parameter_value THEN rejected:=rejected+1; END;
 END LOOP;
 FOR sample IN SELECT * FROM (VALUES
    (2026,original,receiving,'1'),(2027,original,receiving,'2'),
    (2027,original||'{"currency":"USD"}',receiving,'20'),
    (2027,src||'{"currency":"USD"}',receiving,'1'),
    (2027,src||'{"currency":"USD"}',receiving||'{"amount":"383.42"}','19.17139215'),
    (2027,src||'{"currency":"USD"}',receiving||'{"amount":"383.44"}','19.17139215'),
    (2027,src||'{"currency":"USD"}',receiving||'{"amount":"400.00"}','20.00025'),
    (2027,src||'{"currency":"USD"}',receiving||'{"amount":"400.00","date":"2027-05-01"}','20'),
    (2027,src||'{"currency":"USD"}',receiving||'{"amount":"400.00","date":"2027-04-06"}','20'),
    (2027,src||'{"currency":"USD","date":"2027-12-31"}',receiving||'{"amount":"400.00","date":"2028-01-01"}','20'),
    (2027,src||'{"currency":"USD"}',receiving||'{"amount":"400.00"}','0.05'),
    (2027,src||'{"currency":"USD"}',receiving||'{"amount":"400.00"}',NULL),
    (2027,src||'{"currency":"USD"}',receiving||jsonb_build_object('amount','400.00','support',src->'support'),'20'),
    (2027,original,dst,'20.01'),(2027,original,dst,'20.000000000'),
    (2027,original,dst,'2e1'),(2027,original,dst,NULL),(2027,original,NULL,'1')
 ) q(yr,b1,b2,fx) LOOP
   BEGIN
     PERFORM public.rebuild_transfer_plan(sample.yr,sample.b1,sample.b2,sample.fx);
     RAISE EXCEPTION 'Se aceptó una conversión incorrecta';
   EXCEPTION WHEN invalid_parameter_value THEN rejected:=rejected+1; END;
 END LOOP;
 IF rejected<>30 THEN RAISE EXCEPTION 'Faltan validaciones'; END IF;
 RAISE NOTICE 'Verificados MXN, USD, compra, venta de USD y % rechazos.',rejected;
END $test$;
ROLLBACK;
