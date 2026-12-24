-- Generar la apertura siguiente no modifica el asiento ni el estado bancario
-- del ejercicio que se cerró. La vigencia para lectura depende del respaldo.
-- exercise_next y exercise_fees siguen rechazando escrituras del libro cerrado.
DO $archive$
DECLARE fn regprocedure; src text;
 closed_check text:='AND NOT EXISTS(SELECT FROM public.rebuild_next_openings n WHERE n.company_id=co AND n.previous_year=yr)';
 entry text:='  IF NOT closed AND (action_close OR p_action=''list'') THEN';
 flag text:=$mark$'feesPending',see_bank AND public.rebuild_vat_pending(p_company,p_year,active_book),$mark$;
BEGIN
 PERFORM set_config('search_path','public',true);
 fn:='public.rebuild_fee_sources(text,int,uuid)'::regprocedure;
 src:=replace(pg_get_functiondef(fn),chr(13),'');
 IF cardinality(string_to_array(src,closed_check))<>2 THEN RAISE EXCEPTION 'Cambió la fuente de comisiones'; END IF;
 EXECUTE replace(src,closed_check,'');
 fn:='public.exercise_next(text,int,text,jsonb)'::regprocedure;
 src:=replace(pg_get_functiondef(fn),chr(13),'');
 IF cardinality(string_to_array(src,flag))<>2 OR cardinality(string_to_array(src,entry))<>2
    OR strpos(src,'IF closed OR p_data')=0 THEN RAISE EXCEPTION 'Cambió el control de cierre'; END IF;
 src:=replace(src,entry,$lock$  IF action_close AND p_action='approve' THEN
    LOCK TABLE public.sat_watch IN SHARE MODE NOWAIT;
  END IF;
$lock$||entry);
 -- Un cambio de vigencia posterior merece otra revisión, sin convertir un
 -- dictamen autorizado en una operación pendiente de un ejercicio cerrado.
 EXECUTE replace(src,flag,$flags$'feesPending',NOT closed AND see_bank AND public.rebuild_vat_pending(p_company,p_year,active_book),
      'closedReview',closed AND see_bank AND public.rebuild_vat_pending(p_company,p_year,active_book),$flags$);
END $archive$;
NOTIFY pgrst,'reload schema';
