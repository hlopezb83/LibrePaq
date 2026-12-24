-- El circuito de ensayo sólo acepta relaciones preexistentes y conserva
-- ambas patas en el diario, aun con importes y referencias iguales.
BEGIN;
DO $test$
DECLARE co text:='prueba'; bk uuid:=gen_random_uuid(); pack uuid:=gen_random_uuid(); doc uuid:=gen_random_uuid();
 acc uuid:=gen_random_uuid(); bank uuid:=gen_random_uuid(); orders jsonb; d jsonb; m jsonb; cmd jsonb;
BEGIN
 IF EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','service_role','authenticator']) r
   WHERE has_table_privilege(r,'public.rebuild_mandate_sources','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
      OR EXISTS(SELECT FROM pg_proc p WHERE p.pronamespace='public'::regnamespace
           AND p.proname LIKE 'rebuild_mandate_%' AND has_function_privilege(r,p.oid,'EXECUTE')))
   OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.rebuild_mandate_sources'::regclass)
   THEN RAISE EXCEPTION 'El ensayo expone instrucciones o funciones internas.'; END IF;
 SELECT jsonb_agg(jsonb_build_object('ref','LAB-'||n,'date','2027-01-04','currency','USD',
     'amount','2.50','mxn','48.13','rate','19.25','account',acc,
     'deposit',gen_random_uuid(),'payout',gen_random_uuid(),
     'depositBank',jsonb_build_object('account',bank),'payoutBank',jsonb_build_object('account',bank)) ORDER BY n)
 INTO orders FROM generate_series(1,30) n;
 d:=jsonb_build_object('period',1,'mandates',orders,'manifest',doc);
 m:=public.rebuild_mandate_moves(co,2027,pack,d);
 IF jsonb_array_length(m)<>120 OR (SELECT count(DISTINCT v->>'poliza_id') FROM jsonb_array_elements(m) v)<>60
   OR (SELECT count(DISTINCT v->>'source') FROM jsonb_array_elements(m) v)<>120
   OR EXISTS(SELECT FROM jsonb_array_elements(m) v GROUP BY v->>'poliza_id'
      HAVING count(*)<>2 OR count(DISTINCT v->>'account_id')<>2
        OR sum((v->>'cargo')::numeric)<>48.13 OR sum((v->>'abono')::numeric)<>48.13
        OR sum((v->>'cargo_me')::numeric)<>2.5 OR sum((v->>'abono_me')::numeric)<>2.5)
   OR (SELECT count(DISTINCT k) FROM public.rebuild_mixed_holding(co,NULL,bk,pack,d)
          WHERE kind='line' AND scope='bank:'||co)<>60
   OR (SELECT count(DISTINCT k) FROM public.rebuild_mixed_holding(co,NULL,bk,pack,d)
          WHERE kind='item' AND scope='company:'||co)<>30
   OR m#>>'{0,account_id}'<>bank::text OR m#>>'{3,account_id}'<>bank::text
   OR m#>>'{1,account_id}'<>acc::text OR m#>>'{2,account_id}'<>acc::text
   OR (m#>>'{0,cargo}')::numeric<>48.13 OR (m#>>'{3,abono}')::numeric<>48.13
   THEN RAISE EXCEPTION 'Se perdió una fecha, referencia, partida o vínculo.'; END IF;
 BEGIN
   PERFORM public.rebuild_mandate_plan(co,2027,doc,'{}');
   RAISE EXCEPTION 'No se exigió un encargo preexistente';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 FOREACH cmd IN ARRAY ARRAY[jsonb_build_object('manifest',doc),d] LOOP
   BEGIN
     PERFORM public.rebuild_next_payment(co,2027,cmd,'[]','[]','[]');
     RAISE EXCEPTION 'Se admitió una relación sin permiso bancario';
   EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 END LOOP;
END $test$;
ROLLBACK;
