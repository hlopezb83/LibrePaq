-- Los abonos de apertura anteriores a las comisiones independientes tienen
-- partidas pero no contienen payment.kind. Solo el tipo explícito standalone
-- identifica una comisión sin partidas de cartera.
DO $patch$
DECLARE fn regprocedure:='public.rebuild_next_portfolio_state(text,int)'::regprocedure;
 ddl text; before_text text:=$a$IS DISTINCT FROM (e.detail#>>'{payment,kind}'='standalone')$a$;
BEGIN
 PERFORM set_config('search_path','public',true);
 ddl:=replace(pg_get_functiondef(fn),chr(13),'');
 IF md5(ddl)<>'10eb4529b97b7a51e23d0dbe8bf5662c' OR cardinality(string_to_array(ddl,before_text))<>2
   OR has_function_privilege('anon',fn,'EXECUTE') OR has_function_privilege('authenticated',fn,'EXECUTE')
   OR has_function_privilege('service_role',fn,'EXECUTE') THEN
   RAISE EXCEPTION 'Revisa el control de cartera de apertura y sus permisos.';
 END IF;
 EXECUTE replace(ddl,before_text,$a$IS DISTINCT FROM coalesce(e.detail#>>'{payment,kind}'='standalone',false)$a$);
END $patch$;
