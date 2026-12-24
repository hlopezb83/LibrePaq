-- Respuestas inventadas, sin certificados ni red. El cierre se simula con
-- el mismo sello que usa una valuación anual aprobada.
BEGIN;
DO $test$
DECLARE
  owner_id uuid:=gen_random_uuid(); co text:='anul-'||owner_id; support uuid; book uuid:=gen_random_uuid();
  batch public.rebuild_runs; snapshot public.cfdi_documents; candidate public.cfdi_documents;
  uuid_i text:=upper(gen_random_uuid()::text); stamp uuid:=gen_random_uuid(); job uuid:=gen_random_uuid();
  auto_lease uuid:=gen_random_uuid(); ticket text; sample text; who text;
  service text:='{"role":"service_role"}';
  cancelled jsonb:='{"code":"S - Comprobado","status":"CANCELADO","cancellation":"Cancelado sin aceptación"}';
  valid jsonb:='{"code":"S - Comprobado","status":"VIGENTE","cancellation":"Solicitud rechazada"}';
  pending jsonb:='{"code":"S - Comprobado","status":"VIGENTE","cancellation":"En proceso"}';
BEGIN
 FOREACH who IN ARRAY ARRAY['anon','authenticated','authenticator','service_role'] LOOP
   IF has_table_privilege(who,'public.rebuild_sat_observations','INSERT,UPDATE,SELECT,DELETE,REFERENCES,TRIGGER,TRUNCATE')
     OR has_sequence_privilege(who,'public.rebuild_sat_observations_id_seq','USAGE,SELECT,UPDATE')
     OR EXISTS(SELECT FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname IN (
       'rebuild_doc_sealed','rebuild_cancel_flag','rebuild_cancel_pending','rebuild_sat_unresolved',
       'rebuild_sat_alert','rebuild_observe_sealed') AND has_function_privilege(who,p.oid,'EXECUTE'))
   THEN RAISE EXCEPTION 'Acceso directo a la bitácora de revisión %',who; END IF;
 END LOOP;
 INSERT INTO auth.users(id,email) VALUES(owner_id,owner_id||'@example.test');
 INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Prueba',owner_id);
 INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
   VALUES(co,owner_id,co,'Prueba','AAA010101AAA','601','64000');
 INSERT INTO public.user_profiles(id,email,platform_role,status)
   VALUES(owner_id,owner_id||'@example.test','NONE','ACTIVO') ON CONFLICT(id) DO UPDATE SET status='ACTIVO';
 INSERT INTO public.fiscal_firms(workspace_id,owner_user_id,verification_ref) VALUES(co,owner_id,'Prueba');
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated')::text,true);
 PERFORM public.fiscal_dossier(co,202612,jsonb_build_object('action','upload',
   'pdf',encode(convert_to(E'%PDF-1.4\nValor de cierre ficticio\n%%EOF','UTF8'),'base64'),
   'data','{"kind":"support","rfc":"AAA010101AAA","name":"Cierre.pdf","folio":"PR-002","reason":"Soporte de valuación inventado",
     "replaces":"","reference":"","paidOn":"","update":0,"surcharge":0,"concepts":[]}'::jsonb));
 SELECT id INTO STRICT support FROM public.fiscal_evidence WHERE company_id=co AND month=202612;
 INSERT INTO public.rebuild_runs(company_id,fiscal_year,captured_by,source_digest,source_catalog)
   VALUES(co,2026,owner_id,repeat('2',64),'{"accounts":[]}') RETURNING * INTO batch;
 INSERT INTO public.rebuild_books(id,run_id,kind) VALUES(book,batch.id,'draft');
 INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,emisor_rfc,emisor_nombre,
   receptor_rfc,receptor_nombre,concepto_principal,moneda,tipo_cambio,total,subtotal,xml_raw,status_sat,metodo_pago)
   VALUES(co,co,uuid_i,'2026-11-11T18:00Z','I','EMITIDO','AAA010101AAA','Prueba','BBB010101BBB',
     'Cliente','Cartera','MXN',1,100,100,'<qa/>','VIGENTE','PPD') RETURNING * INTO snapshot;
 IF public.rebuild_doc_exclusion(snapshot,batch) IS NOT NULL OR public.rebuild_doc_sealed(snapshot) THEN
   RAISE EXCEPTION 'Exclusión inicial inesperada %',public.rebuild_doc_exclusion(snapshot,batch); END IF;
 FOREACH sample IN ARRAY ARRAY['Cancelado sin aceptación','En proceso','Pendiente'] LOOP
   candidate:=snapshot; candidate.sat_estatus_cancelacion:=sample;
   IF public.rebuild_doc_exclusion(candidate,batch) IS NULL THEN RAISE EXCEPTION 'Se ignoró estado SAT'; END IF;
   candidate:=snapshot; candidate.estatus_cancelacion:=sample;
   IF public.rebuild_doc_exclusion(candidate,batch) IS NULL THEN RAISE EXCEPTION 'Se ignoró estado local'; END IF;
 END LOOP;
 candidate:=snapshot; candidate.is_foreign_no_cfdi:=true; candidate.estatus_cancelacion:='Pendiente';
 IF public.rebuild_cancel_pending(candidate) THEN RAISE EXCEPTION 'Invoice extranjera bloqueada por consulta SAT'; END IF;
 INSERT INTO public.rebuild_post_events(run_id,revision,generation,book,actor,request,packet,step,kind,
    reason,evidence,digest,payload,detail,receipt)
 VALUES(batch.id,1,1,book,gen_random_uuid(),stamp,stamp,'prepare','entry','Solicitud simulada',
    support,'prueba','{}','{"valuation":{"items":[]}}','{}'),
   (batch.id,2,1,book,gen_random_uuid(),gen_random_uuid(),stamp,'approve','entry','Valuación simulada',
    support,'prueba','{}','{"valuation":{"items":[]}}','{}');
 IF NOT public.rebuild_doc_sealed(snapshot) THEN RAISE EXCEPTION 'Falta sello'; END IF;
 BEGIN
    UPDATE public.cfdi_documents SET status_sat='CANCELADO' WHERE id=co;
    RAISE EXCEPTION 'Se admitió escritura en el histórico';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
 INSERT INTO public.sat_watch(doc,company_id,uuid,lease,lease_until)
   VALUES(co,co,uuid_i,auto_lease,now()+interval '1 minute');
 UPDATE public.sat_throttle SET rollout_all=true;
 BEGIN
   SET LOCAL ROLE service_role;
   PERFORM public.sat_finish_check(co,co,auto_lease,cancelled);
   RAISE EXCEPTION 'Se aceptó un JWT de usuario';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('request.jwt.claims',service,true);
 SET LOCAL ROLE service_role;
 IF public.sat_finish_check(co,'otra',auto_lease,cancelled) OR public.sat_finish_check(co,co,gen_random_uuid(),cancelled)
   OR NOT public.sat_finish_check(co,co,auto_lease,cancelled) OR public.sat_finish_check(co,co,auto_lease,valid)
   THEN RAISE EXCEPTION 'Ticket de consulta incorrecto'; END IF;
 RESET ROLE;
 IF NOT public.rebuild_sat_unresolved(co) OR NOT public.rebuild_sat_alert(co,2026,2026)
    OR public.rebuild_sat_alert(co,2027,2028) OR public.rebuild_sat_alert('otra',2026,2026)
    OR public.rebuild_tax_alerts(batch)='[]' OR NOT public.rebuild_cancel_pending(snapshot)
    OR NOT EXISTS(SELECT FROM public.sat_checks WHERE doc=co AND status='CANCELADO' AND previous_status='VIGENTE')
   THEN RAISE EXCEPTION 'Aviso perdido o fuga entre ejercicios'; END IF;
 -- Los metadatos coincidentes con la copia anterior no retiran un aviso confirmado.
 INSERT INTO public.sat_meta_jobs(id,company_id,direction,year,started_at,lease)
   VALUES(job,co,'EMITIDOS',2026,now()+interval '2 seconds',stamp);
 IF public.sat_apply_metadata(job,stamp,jsonb_build_array(jsonb_build_object('uuid',uuid_i,'status','VIGENTE')))<>0
    THEN RAISE EXCEPTION 'Se sustituyó una consulta directa por metadatos'; END IF;
 IF NOT EXISTS(SELECT FROM public.sat_watch WHERE doc=co AND verified='CANCELADO' AND priority>=2)
    THEN RAISE EXCEPTION 'Se ignoró una consulta directa por los metadatos'; END IF;
 SET LOCAL ROLE service_role;
 ticket:=public.sat_prepare_manual(co,co,uuid_i);
 BEGIN
   PERFORM public.sat_confirm_manual(co,co,uuid_i,'ajeno',valid);
   RAISE EXCEPTION 'Se aceptó un ticket manual incorrecto';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'SAT_ATTEMPT' THEN RAISE; END IF; END;
 IF NOT public.sat_confirm_manual(co,co,uuid_i,ticket,pending) THEN RAISE EXCEPTION 'Aviso manual no recibido'; END IF;
 RESET ROLE;
 IF NOT public.rebuild_sat_alert(co,2026,2026) OR NOT EXISTS(
      SELECT FROM public.sat_watch WHERE doc=co AND verified='VIGENTE' AND priority=1)
   THEN RAISE EXCEPTION 'Se dio por concluida una cancelación en trámite'; END IF;
 SET LOCAL ROLE service_role;
 ticket:=public.sat_prepare_manual(co,co,uuid_i);
 IF NOT public.sat_confirm_manual(co,co,uuid_i,ticket,valid) THEN RAISE EXCEPTION 'Faltó respuesta individual'; END IF;
 RESET ROLE;
 IF public.rebuild_sat_alert(co,2026,2026) OR public.rebuild_sat_unresolved(co) OR public.rebuild_tax_alerts(batch)<>'[]'
    OR (SELECT count(*) FROM public.rebuild_sat_observations WHERE doc=co)<>3
   THEN RAISE EXCEPTION 'No se resolvió el aviso conservando el histórico'; END IF;
 -- Una consulta manual fuera de la programación automática tampoco cambia el documento.
 UPDATE public.sat_throttle SET rollout_all=false;
 DELETE FROM public.sat_watch WHERE doc=co;
 SET LOCAL ROLE service_role;
 ticket:=public.sat_prepare_manual(co,co,uuid_i);
 IF ticket<>'manual' OR NOT public.sat_confirm_manual(co,co,uuid_i,ticket,cancelled) THEN
   RAISE EXCEPTION 'No se conservó el modo manual'; END IF;
 RESET ROLE;
 IF NOT public.rebuild_sat_unresolved(co) OR EXISTS(SELECT FROM public.sat_watch WHERE doc=co)
    OR (SELECT to_jsonb(d) FROM public.cfdi_documents d WHERE id=co) IS DISTINCT FROM to_jsonb(snapshot)
   THEN RAISE EXCEPTION 'Cambio en la programación o la copia original'; END IF;
 BEGIN
   DELETE FROM public.rebuild_sat_observations WHERE doc=co;
   RAISE EXCEPTION 'Se pudo borrar la bitácora';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
 RAISE NOTICE 'Aviso automático, consulta manual, empresa, permisos, metadatos, resolución y sello comprobados.';
END $test$;
-- Prorrateo acumulado que usan las parcialidades y las notas de crédito.
-- El desglose histórico completo se conserva aunque los pagos pequeños
-- acumulen fracciones de centavo en la base, IVA y retención.
DO $allocation$
DECLARE
 fx numeric; due numeric; paid numeric; source jsonb; allocated jsonb;
 expected numeric[]; total numeric[]; nominal numeric[]; n int; k int;
BEGIN
 FOREACH fx IN ARRAY ARRAY[1,18.35,19.50] LOOP
   expected:=ARRAY[100,112,16,4]; total:=ARRAY[0,0,0,0]; nominal:=ARRAY[0,0,0,0]; due:=112;
   SELECT jsonb_build_object('original',due,'detail',jsonb_build_object('lines',jsonb_agg(
     jsonb_build_object('account',pos,'nominal',amt,
        'debit',CASE WHEN pos IN (2,4) THEN round(amt*fx,2) ELSE 0 END,
        'credit',CASE WHEN pos IN (1,3) THEN round(amt*fx,2) ELSE 0 END) ORDER BY pos)))
   INTO source FROM unnest(expected) WITH ORDINALITY as q(amt,pos);
   FOR n IN 1..1001 LOOP
     paid:=CASE WHEN n<=1000 THEN 0.11 ELSE due END;
     allocated:=public.rebuild_allocation(source||jsonb_build_object('balance',due),paid);
     FOR k IN 1..4 LOOP
       total[k]:=total[k]+(allocated->(k-1)->>'mxn')::numeric;
       nominal[k]:=nominal[k]+(allocated->(k-1)->>'nominal')::numeric;
     END LOOP;
     due:=due-paid;
     IF nominal[2] IS DISTINCT FROM 112-due OR total[2] IS DISTINCT FROM round((112-due)*fx,2)
       THEN RAISE EXCEPTION 'Desfase acumulado en la parcialidad %',n; END IF;
   END LOOP;
   FOR k IN 1..4 LOOP
     IF nominal[k] IS DISTINCT FROM expected[k] OR total[k] IS DISTINCT FROM round(expected[k]*fx,2)
       THEN RAISE EXCEPTION 'Saldo sin liberar en la partida %',k; END IF;
   END LOOP;
   BEGIN
     PERFORM public.rebuild_allocation(source||jsonb_build_object('balance',due),0.01);
     RAISE EXCEPTION 'Se reutilizó un saldo agotado';
   EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 END LOOP;
 RAISE NOTICE '3,003 prorrateos verificados al centavo, con IVA y retención.';
END $allocation$;
ROLLBACK;
