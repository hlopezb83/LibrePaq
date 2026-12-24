-- La pertenencia al piloto se administra fuera de las RPC. Se comprueba
-- además del rol, la acreditación y los permisos anuales ya exigidos.
-- No se inscriben empresas ni se crean permisos, libros, envíos o asientos.
CREATE FUNCTION public.rebuild_pilot_lock(co text) RETURNS boolean
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF auth.role() IS DISTINCT FROM 'authenticated' OR auth.uid() IS NULL
    OR public.has_company_role(co,'CLIENTE_LECTURA') IS NOT TRUE
    OR public.is_user_suspended() IS NOT FALSE
 THEN RAISE EXCEPTION 'No tienes acceso a esta empresa.' USING ERRCODE='42501'; END IF;
 -- Una revocación no puede intercalarse con una firma ya iniciada.
 PERFORM FROM public.erp27_pilot p WHERE p.company_id=co FOR SHARE;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.rebuild_pilot_lock(text)
 FROM PUBLIC,anon,authenticated,authenticator,service_role;

-- Preservar firmas, OID, propietario, ACL y las comprobaciones específicas.
-- La lista es cerrada. No se añade SQL de cliente ni se generan RPC paralelas.
DO $pilot$
DECLARE
 api regprocedure; name text; ddl text; guard text; body text;
 marker constant text:=E'\nBEGIN\n';
BEGIN
 PERFORM set_config('search_path','public',true);
 FOREACH api IN ARRAY ARRAY[
   'public.bank_registry(text,text,jsonb)'::regprocedure,
   'public.rebuild_exercise(text,int,text,jsonb)'::regprocedure,
   'public.rectify_exercise(text,int,text,jsonb)'::regprocedure,
   'public.unapply_exercise(text,int,text,jsonb)'::regprocedure,
   'public.exercise_version(text,int,text,jsonb)'::regprocedure,
   'public.exercise_journals(text,int,text,jsonb)'::regprocedure,
   'public.exercise_posting(text,int,text,jsonb)'::regprocedure,
   'public.exercise_documents(text,int,jsonb)'::regprocedure,
   'public.exercise_document_open(text,int)'::regprocedure,
   'public.exercise_ledger(text,int,int,uuid)'::regprocedure,
   'public.exercise_next(text,int,text,jsonb)'::regprocedure,
   'public.exercise_next_access(text,int,text,jsonb)'::regprocedure,
   'public.exercise_fees(text,int,text,jsonb)'::regprocedure,
   'public.exercise_fee_vat(text,int,text,jsonb)'::regprocedure,
   'public.exercise_fee_issuers(text,int,text,jsonb)'::regprocedure,
   'public.exercise_mixed_services(text,int,text,jsonb)'::regprocedure
 ] LOOP
   SELECT p.proname,replace(pg_get_functiondef(p.oid),chr(13),''),replace(p.prosrc,chr(13),'')
     INTO STRICT name,ddl,body FROM pg_proc p JOIN pg_language l ON l.oid=p.prolang
     WHERE p.oid=api AND p.prosecdef AND p.provolatile='v' AND l.lanname='plpgsql'
       AND p.proargnames[1]='p_company' AND has_function_privilege('authenticated',api,'EXECUTE');
   IF cardinality(string_to_array(body,marker))<>2 OR cardinality(string_to_array(ddl,marker))<>2
     OR strpos(body,'public.rebuild_pilot_lock(')>0 THEN
     RAISE EXCEPTION 'Revisar la entrada del piloto en %',api;
   END IF;
   guard:=CASE name
     WHEN 'bank_registry' THEN $check$
 IF NOT public.rebuild_pilot_lock(p_company) THEN
   IF p_action IS DISTINCT FROM 'list' THEN RAISE insufficient_privilege; END IF;
   -- Si se suspende tras activar controles, mantener las restricciones
   -- del mayor y el catálogo de consulta. Nunca reabrir los genéricos.
   IF public.bank_registry_active(p_company) THEN RETURN public.bank_registry_snapshot(p_company,false); END IF;
   RETURN '{"active":false,"canManage":false,"version":0,"accounts":[],"sources":[]}'::jsonb;
 END IF;
$check$
     WHEN 'exercise_document_open' THEN $check$
 IF NOT public.rebuild_pilot_lock(p_company) THEN RETURN NOT public.exercise_protected(p_company,p_year); END IF;
$check$
     WHEN 'exercise_ledger' THEN $check$
 IF NOT public.rebuild_pilot_lock(p_company) THEN
   -- NULL selecciona el diario normal. No ofrecerlo como vigente después
   -- de una sustitución, ni devolver una versión distinta de la solicitada.
   IF p_generation IS NOT NULL OR p_book IS NOT NULL OR public.exercise_protected(p_company,p_year)
     THEN RAISE insufficient_privilege; END IF;
   RETURN NULL;
 END IF;
$check$
     WHEN 'exercise_next_access' THEN $check$
 IF NOT public.rebuild_pilot_lock(p_company) THEN
   IF p_action='status' AND p_data='{}' THEN RETURN NULL; END IF;
   RAISE insufficient_privilege;
 END IF;
$check$
     ELSE $check$
 IF NOT public.rebuild_pilot_lock(p_company) THEN RAISE insufficient_privilege; END IF;
$check$ END;
   EXECUTE replace(ddl,marker,marker||guard);
 END LOOP;
END $pilot$;
-- exercise_protected sigue comprobando el libro vigente aun fuera del piloto.
-- Revocar el piloto no puede abrir un diario histórico ni sus salidas oficiales.
NOTIFY pgrst,'reload schema';
