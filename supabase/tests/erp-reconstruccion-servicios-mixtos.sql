-- Datos sintéticos. Ejecútese en una base aislada con todo el esquema.
BEGIN;
DO $mixed$
DECLARE
 basis jsonb:='{
  "services":[{"invoice":"xml","n":2,"day":"2026-10-31","bankId":"bank","issuer":"BAN010101AAA",
      "issuerPacket":"permit","base":"12.07","vat":"1.93","vatRate":"16"}],
  "banks":[{"line":"cash","amount":"14.00","account":"clearing","date":"2026-10-16","bankId":"bank","support":"A"}],
  "documents":[{"id":"evidence","month":202610,"digest":"B"}],
  "issuers":[{"packet":"permit","bankId":"bank","rfc":"BAN010101AAA","from":"2026-10-01","to":"2026-10-31"}]
 }';
 ledger jsonb:='{"company":"lab","accounts":[]}';
 expense jsonb:='{"company_id":"lab","id":"expense","code":"601-01-004","name":"Internet","type":"GASTOS",
    "nature":"DEUDORA","is_affectable":true,"currency":"MXN","sat_group_code":"601.04"}';
 vat jsonb:='{"company_id":"lab","id":"pending","code":"119-01-001","type":"ACTIVO","nature":"DEUDORA",
   "is_affectable":true,"currency":"MXN","sat_group_code":"119.01"}';
 cmd jsonb:='{"invoice":"xml","n":2,"expense":"expense","line":"cash","document":"evidence"}';
 item jsonb; wrong jsonb; result jsonb; profile text; failed int:=0;
BEGIN
 FOREACH profile IN ARRAY ARRAY['anon','authenticated','authenticator','service_role'] LOOP
   IF has_table_privilege(profile,'public.rebuild_mixed_events','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
      OR has_function_privilege(profile,'public.exercise_mixed_services(text,int,text,jsonb)','EXECUTE')<>(profile='authenticated')
      OR EXISTS(SELECT FROM pg_proc f WHERE f.pronamespace='public'::regnamespace AND f.proname LIKE 'rebuild_mixed_%'
        AND (f.prosecdef OR has_function_privilege(profile,f.oid,'EXECUTE')))
      THEN RAISE EXCEPTION 'Permisos mixtos incorrectos para %',profile; END IF;
 END LOOP;
 IF NOT EXISTS(SELECT FROM pg_class WHERE oid='public.rebuild_mixed_events'::regclass AND relrowsecurity) THEN RAISE EXCEPTION 'Falta RLS'; END IF;
 FOR item IN SELECT x FROM jsonb_array_elements('[{"company_id":"otro"},{"currency":"USD"},{"type":"ACTIVO"},
    {"nature":"ACREEDORA"},{"is_affectable":false},{"code":"601-01-005"},{"code":"601-01-012"},
    {"sat_group_code":"601.84"},{"sat_group_code":"701.10"},{"code":"102-01-001"}]') x LOOP
   IF public.rebuild_mixed_accounts('lab',jsonb_build_object('accounts',jsonb_build_array(expense||item)))<>'[]'
     THEN RAISE EXCEPTION 'Auxiliar indebido %',item; END IF;
 END LOOP;
 ledger:=jsonb_set(ledger,'{accounts}',jsonb_build_array(expense,vat,vat||'{"id":"pending8","code":"119-01-008"}'::jsonb));
 basis:=basis||jsonb_build_object('accounts',public.rebuild_mixed_accounts('lab',ledger));
 result:=public.rebuild_mixed_plan(cmd,basis,ledger);
 IF result->'period'<>'10' OR jsonb_array_length(result->'lines')<>3 OR NOT result->'lines' @> '[
    {"account":"clearing","credit":"14.00","debit":"0"},{"account":"expense","debit":"12.07","credit":"0"},
    {"account":"pending","debit":"1.93","credit":"0"}]' THEN RAISE EXCEPTION 'Asiento del servicio %',result; END IF;
 FOR wrong IN SELECT x FROM jsonb_array_elements('[
    {"n":1},{"invoice":"otro"},{"line":"ajeno"},{"document":"repetido"},{"expense":"pending"},{"expense":"clearing"}]') x LOOP
   BEGIN
     PERFORM public.rebuild_mixed_plan(cmd||wrong,basis,ledger);
     RAISE EXCEPTION 'Se aceptó una selección incorrecta %',wrong;
   EXCEPTION WHEN invalid_parameter_value THEN failed:=failed+1; END;
 END LOOP;
 FOREACH wrong IN ARRAY ARRAY[
   jsonb_set(basis,'{banks,0,amount}','"13.99"'),jsonb_set(basis,'{banks,0,amount}','"14.01"'),
   jsonb_set(basis,'{banks,0,bankId}','"otro"'),jsonb_set(basis,'{banks,0,date}','"2026-11-01"'),
   jsonb_set(basis,'{documents,0,month}','202609'),jsonb_set(basis,'{documents,0,digest}','"A"'),
   jsonb_set(basis,'{issuers,0,from}','"2026-10-17"'),jsonb_set(basis,'{issuers,0,to}','"2026-10-30"'),
   jsonb_set(basis,'{issuers,0,packet}','"otro"'),jsonb_set(basis,'{services,0,vatRate}','"8"')] LOOP
   BEGIN
     PERFORM public.rebuild_mixed_plan(cmd,wrong,ledger);
     RAISE EXCEPTION 'Se aceptó una discrepancia en el servicio';
   EXCEPTION WHEN invalid_parameter_value THEN failed:=failed+1; END;
 END LOOP;
 IF failed<>16 THEN RAISE EXCEPTION 'Faltan pruebas negativas'; END IF;
 basis:=jsonb_set(jsonb_set(basis,'{services,0,vatRate}','"8"'),'{services,0,vat}','"0.97"');
 basis:=jsonb_set(basis,'{banks,0,amount}','"13.04"');
 result:=public.rebuild_mixed_plan(cmd,basis,ledger);
 IF result#>>'{lines,2,account}' IS DISTINCT FROM 'pending8' THEN RAISE EXCEPTION 'Tasa incorrecta'; END IF;
 basis:=jsonb_set(jsonb_set(basis,'{services,0,vatRate}','"0"'),'{services,0,vat}','"0.00"');
 basis:=jsonb_set(basis,'{banks,0,amount}','"12.07"');
 result:=public.rebuild_mixed_plan(cmd,basis,ledger);
 IF jsonb_array_length(result->'lines')<>2 THEN RAISE EXCEPTION 'IVA ficticio'; END IF;
 RAISE NOTICE 'Servicios mixtos con IVA de 0, 8 y 16 por ciento. Acceso restringido, gasto explícito y 16 rechazos comprobados.';
END $mixed$;
-- La prueba aísla el vínculo de cobertura. No hay comisiones en este libro,
-- igual que al retirar el último cotejo que justificaba el servicio.
DO $orphan$
DECLARE
 co text:='mixtos-lab-58'; bk uuid:=gen_random_uuid(); service uuid:=gen_random_uuid();
 packet uuid; approval uuid; i int; details jsonb; doc jsonb:=jsonb_build_object('uuid',gen_random_uuid(),'digest',repeat('a',64));
BEGIN
 INSERT INTO public.rebuild_mixed_events(company_id,fiscal_year,book,revision,request,packet,actor,step,reason,payload,detail,receipt)
 SELECT co,2026,bk,k,CASE k WHEN 1 THEN service ELSE gen_random_uuid() END,service,gen_random_uuid(),
    CASE k WHEN 1 THEN 'prepare' ELSE 'approve' END,'Servicio de prueba','{}',
    jsonb_build_object('item',doc||'{"n":2,"vat":"0.00"}'::jsonb),'{}' FROM generate_series(1,2) k;
 IF NOT public.rebuild_vat_pending(co,2026,bk) OR public.rebuild_vat_pending(co,2027,bk)
    OR public.rebuild_vat_pending('ajena',2026,bk) OR public.rebuild_vat_pending(co,2026,gen_random_uuid())
   THEN RAISE EXCEPTION 'Servicio huérfano o contaminación entre empresas, ejercicios o libros'; END IF;
 FOR i IN 1..3 LOOP
   packet:=gen_random_uuid();
   IF i=2 THEN approval:=packet; END IF;
   details:=jsonb_build_object('doc',doc,'links',jsonb_build_array(CASE WHEN i=1 THEN gen_random_uuid() ELSE service END));
   IF i=3 THEN details:=details||jsonb_build_object('reverse',approval); END IF;
   INSERT INTO public.rebuild_fee_vat_events(company_id,fiscal_year,book,revision,request,packet,actor,step,reason,payload,detail,receipt)
   SELECT co,2026,bk,(i-1)*2+k,CASE k WHEN 1 THEN packet ELSE gen_random_uuid() END,packet,gen_random_uuid(),
     CASE k WHEN 1 THEN 'prepare' ELSE 'approve' END,'Dictamen de prueba','{}',details,'{}' FROM generate_series(1,2) k;
   IF public.rebuild_vat_pending(co,2026,bk) IS DISTINCT FROM (i<>2)
     THEN RAISE EXCEPTION 'Cobertura incorrecta del servicio en el escenario %',i; END IF;
 END LOOP;
 RAISE NOTICE 'Servicio sin IVA, dictamen ajeno, cobertura exacta y reversión comprobados.';
END $orphan$;
ROLLBACK;
