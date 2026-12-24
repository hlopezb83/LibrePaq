-- Conservar la distinción entre una autorización que ya no existe (42501)
-- y una firma obsoleta tras conceder un nuevo permiso (40001).
-- En ambos casos se permite leer el aviso y devolver el paquete.
DO $status$
DECLARE rec record; fn regprocedure; src text;
 marker text:='IF NOT public.rebuild_signature_current(p_company,p_year,original.actor,''prepare'',original.recorded)';
BEGIN
 PERFORM set_config('search_path','public',true);
 FOR rec IN SELECT * FROM (VALUES ('exercise_next','last_row'),('exercise_posting','last_event')) v(name,step_row)
 LOOP
   fn:=('public.'||rec.name||'(text,int,text,jsonb)')::regprocedure;
   src:=replace(pg_get_functiondef(fn),chr(13),'');
   IF cardinality(string_to_array(src,marker))<>2 THEN RAISE EXCEPTION 'Revisa las firmas de %',fn; END IF;
   EXECUTE replace(src,marker,format($check$IF p_action IN ('review','approve') AND
       (NOT public.rebuild_valid_actor(p_company,p_year,original.actor,'prepare') OR
        (%1$I.step='review' AND NOT public.rebuild_valid_actor(p_company,p_year,%1$I.actor,'review')))
      THEN RAISE insufficient_privilege; END IF;
    $check$,rec.step_row)||marker);
 END LOOP;
END $status$;
NOTIFY pgrst,'reload schema';
