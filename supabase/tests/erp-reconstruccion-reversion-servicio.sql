-- Datos ficticios. Solo en una base efímera con el esquema completo.
BEGIN;
DO $reverse$
DECLARE
 actor_role text; p uuid:=gen_random_uuid(); q uuid:=gen_random_uuid(); bk uuid:=gen_random_uuid();
 d jsonb:='{"item":{"uuid":"xml","n":2},"bank":{"line":"line"},"document":{"digest":"hash"},
   "lines":[{"account":"bank","debit":"0","credit":"11.60","currency":"MXN","nominal":"11.60","rate":"1"},
           {"account":"expense","debit":"10.00","credit":"0","currency":"MXN","nominal":"10.00","rate":"1"},
           {"account":"vat","debit":"1.60","credit":"0","currency":"MXN","nominal":"1.60","rate":"1"}]}';
 current_detail jsonb; basis jsonb; reverse_cmd jsonb:=jsonb_build_object('reverse',p);
 plan jsonb; bad jsonb; charge jsonb; size int; debt int:=0;
BEGIN
 FOREACH actor_role IN ARRAY ARRAY['anon','authenticated','authenticator','service_role'] LOOP
   IF has_table_privilege(actor_role,'public.rebuild_mixed_holds','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
      OR EXISTS(SELECT FROM pg_proc f WHERE f.pronamespace='public'::regnamespace AND
         (f.proname LIKE 'rebuild_mixed_%' OR f.proname='rebuild_foreign_eligible')
         AND (f.prosecdef OR has_function_privilege(actor_role,f.oid,'EXECUTE')))
     THEN RAISE EXCEPTION 'Control de reservas expuesto a %',actor_role; END IF;
 END LOOP;
 IF NOT EXISTS(SELECT FROM pg_class WHERE oid='public.rebuild_mixed_holds'::regclass AND relrowsecurity) THEN RAISE EXCEPTION 'Falta RLS'; END IF;
 current_detail:=jsonb_build_object('packet',p,'detail',d,'vatLocked',false,'available',true);
 basis:=jsonb_build_object('active',jsonb_build_array(current_detail));
 plan:=public.rebuild_mixed_plan(reverse_cmd,basis,'{}');
 IF plan->'reverse' IS DISTINCT FROM to_jsonb(p) OR plan-ARRAY['reverse','lines'] IS DISTINCT FROM d-'lines'
    OR plan#>>'{lines,0,debit}' IS DISTINCT FROM '11.60' OR plan#>>'{lines,1,credit}' IS DISTINCT FROM '10.00'
    OR plan#>>'{lines,2,credit}' IS DISTINCT FROM '1.60'
    OR public.rebuild_mixed_flip(plan->'lines') IS DISTINCT FROM d->'lines'
    THEN RAISE EXCEPTION 'La contrapartida no coincide'; END IF;
 FOREACH bad IN ARRAY ARRAY[jsonb_build_object('reverse',q),'{"invoice":"xml"}','{"line":"line"}','{"expense":"expense"}',
     '{"document":"hash"}','{"n":2}'] LOOP
   BEGIN
     PERFORM public.rebuild_mixed_plan(reverse_cmd||bad,basis,'{}');
     RAISE EXCEPTION 'Combinación improcedente %',bad;
   EXCEPTION WHEN invalid_parameter_value THEN debt:=debt+1; END;
 END LOOP;
 FOREACH bad IN ARRAY ARRAY[jsonb_set(basis,'{active,0,vatLocked}','true'),jsonb_set(basis,'{active,0,available}','false'),
     jsonb_set(basis,'{active,0,detail}',plan),'{"active":[]}'] LOOP
   BEGIN
     PERFORM public.rebuild_mixed_plan(reverse_cmd,bad,'{}');
     RAISE EXCEPTION 'Se aceptó otra reversión o un gasto sin respaldo vigente';
   EXCEPTION WHEN invalid_parameter_value THEN debt:=debt+1; END;
 END LOOP;
 IF debt<>10 THEN RAISE EXCEPTION 'Faltan pruebas negativas'; END IF;
 charge:='{"payment":{"bank":{"line":"original"},"vatBank":{"line":"iva"}}}';
 INSERT INTO public.rebuild_mixed_holds SELECT h.*,bk,p FROM public.rebuild_mixed_holding('lab',NULL,bk,p,charge) h;
 GET DIAGNOSTICS size=ROW_COUNT;
 IF size<>2 THEN RAISE EXCEPTION 'Falta reservar cargos independientes'; END IF;
 BEGIN
   INSERT INTO public.rebuild_mixed_holds VALUES('bank:lab','line','iva',bk,q);
   RAISE EXCEPTION 'Se permitió duplicar una reserva';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 INSERT INTO public.rebuild_mixed_holds VALUES('bank:otra','line','iva',bk,q);
 INSERT INTO public.rebuild_mixed_events(company_id,fiscal_year,book,revision,request,packet,actor,step,reason,payload,detail,receipt)
 SELECT 'lab',2027,bk,i,CASE WHEN i=1 THEN p WHEN i=3 THEN q ELSE gen_random_uuid() END,CASE WHEN i<=2 THEN p ELSE q END,
    gen_random_uuid(),CASE WHEN i IN (1,3) THEN 'prepare' ELSE 'approve' END,'Reversión de prueba','{}',CASE WHEN i<=2 THEN d ELSE plan END,'{}'
 FROM generate_series(1,4) i;
 IF NOT public.rebuild_mixed_released(bk,p) OR public.rebuild_mixed_released(bk,q)
    OR public.rebuild_mixed_released(gen_random_uuid(),p) OR public.rebuild_vat_pending('lab',2027,bk)
   THEN RAISE EXCEPTION 'Reversión fuera de alcance o saldo fiscal inexistente'; END IF;
 RAISE NOTICE 'Contrapartida exacta, 10 rechazos, RLS, reservas bancarias y alcance por libro comprobados.';
END $reverse$;
ROLLBACK;
