-- El mismo importe en otra cuenta, otra fecha o con otro RFC no acredita al emisor.
BEGIN;
DO $cases$
DECLARE
 actor uuid:=gen_random_uuid(); co text:='ensayo-issuer'; who text;
 banks jsonb:='[{"bankId":"cuenta","bank":"Simulado","from":"2026-01-01","to":"2026-12-31"}]';
 docs jsonb:='[{"id":"respaldo"}]';
 cmd jsonb:='{"bankId":"cuenta","document":"respaldo","rfc":"BAN010101AAA","from":"2026-10-01","to":"2026-10-31"}';
 authz jsonb:='{"packet":"acuse","bankId":"cuenta","rfc":"BAN010101AAA","from":"2026-10-01","to":"2026-10-31"}';
 plan jsonb:='{"invoice":{"issuer":"BAN010101AAA","day":"2026-10-31"},"items":[
   {"fee":{"bankId":"cuenta","day":"2026-10-01"}},{"fee":{"bankId":"cuenta","day":"2026-10-27"}}]}';
 history jsonb; packet jsonb; diff jsonb; count_bad int:=0;
BEGIN
 FOREACH who IN ARRAY ARRAY['anon','authenticated','service_role','authenticator'] LOOP
   IF has_table_privilege(who,'public.rebuild_issuer_events','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
     OR has_function_privilege(who,'public.exercise_fee_issuers(text,int,text,jsonb)','EXECUTE')<>(who='authenticated')
     OR EXISTS(SELECT FROM pg_proc p WHERE p.pronamespace='public'::regnamespace
       AND p.proname LIKE 'rebuild_issuer_%' AND (p.prosecdef OR has_function_privilege(who,p.oid,'EXECUTE')))
     THEN RAISE EXCEPTION 'Comprueba permisos de %',who; END IF;
 END LOOP;
 BEGIN
   DELETE FROM public.rebuild_issuer_events WHERE false;
   RAISE EXCEPTION 'Se borró la bitácora.';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;
 INSERT INTO auth.users(id,email) VALUES(actor,actor||'@example.test');
 INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Ensayo',actor::text);
 INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
   VALUES(co,actor::text,co,'EMPRESA FICTICIA','AAA010101AAA','601','64000');
 packet:=public.rebuild_issuer_plan(co,cmd,banks,docs,'[]');
 IF packet->'support' IS DISTINCT FROM docs->0 OR packet->'account' IS DISTINCT FROM banks->0
   OR public.rebuild_issuer_packet(jsonb_build_array(authz),plan) IS DISTINCT FROM 'acuse'
   OR public.rebuild_issuer_packet(jsonb_build_array(authz,authz),plan) IS NOT NULL
   OR public.rebuild_issuer_packet('[]',plan) IS NOT NULL
   OR public.rebuild_issuer_packet(jsonb_build_array(authz),jsonb_set(plan,'{items,1,fee,bankId}','"otra"')) IS NOT NULL
   OR public.rebuild_issuer_packet(jsonb_build_array(authz),jsonb_set(plan,'{items,1,fee,day}','"2026-09-30"')) IS NOT NULL
   OR public.rebuild_issuer_packet(jsonb_build_array(authz),jsonb_set(plan,'{invoice,day}','"2026-11-01"')) IS NOT NULL
   OR public.rebuild_issuer_packet(jsonb_build_array(authz),jsonb_set(plan,'{invoice,issuer}','"OTR010101AAA"')) IS NOT NULL
   THEN RAISE EXCEPTION 'La autorización no respeta RFC, identidad o fechas inclusivas.'; END IF;
 history:=jsonb_build_array(packet||'{"packet":"acuse","valid":true}');
 IF public.rebuild_issuer_plan(co,'{"revoke":"acuse"}',banks,docs,history) IS DISTINCT FROM packet||'{"revoke":"acuse"}'
   OR public.rebuild_issuer_plan(co,cmd||'{"rfc":"OTR010101AAA","from":"2026-11-01","to":"2026-12-31"}',banks,docs,history)
       ->>'rfc' IS DISTINCT FROM 'OTR010101AAA' THEN RAISE EXCEPTION 'Baja o cambio de periodo'; END IF;
 FOR diff IN SELECT d FROM (VALUES
   ('{"from":"2025-12-31"}'::jsonb),('{"to":"2027-01-01"}'),('{"from":"2026-12-01","to":"2026-11-30"}'),
   ('{"from":"2026-02-30"}'),('{"rfc":"BAN010132AAA"}'),('{"rfc":"AAA010101AAA"}'),
   ('{"rfc":"XEXX010101000"}'),('{"rfc":null}'),('{"bankId":"otra"}'),('{"document":"otra"}'),
   ('{"revoke":"acuse"}'),('{"from":"2026-10-31","to":"2026-11-01","rfc":"OTR010101AAA"}')
 ) cases(d) LOOP
   BEGIN
     PERFORM public.rebuild_issuer_plan(co,cmd||diff,banks,docs,
       CASE WHEN diff->>'rfc'='OTR010101AAA' THEN history ELSE '[]' END);
     RAISE EXCEPTION 'Se aceptó %',diff;
   EXCEPTION WHEN invalid_parameter_value THEN count_bad:=count_bad+1; END;
 END LOOP;
 RAISE NOTICE 'Emisores por cuenta. % solicitudes rechazadas. Límites inclusivos, baja e historial verificados.',count_bad;
END $cases$;
ROLLBACK;
