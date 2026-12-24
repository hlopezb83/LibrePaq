-- El estado de banco y el dictamen sólo se comparten DENTRO de la llamada.
-- No se admite estado desde el cliente, una variable de sesión o otra petición.
-- Las firmas públicas y las consultas independientes conservan los controles.
DO $inner$
DECLARE r record; body text;
BEGIN
 FOR r IN SELECT * FROM (VALUES
  ('rebuild_fee_sources','co text, yr integer, bk uuid','bank_changed boolean','SETOF jsonb','sql',
   'public.rebuild_next_bank_changed(co,yr)','coalesce(bank_changed,public.rebuild_next_bank_changed(co,yr))',
   'co,yr,bk,NULL'),
  ('rebuild_vat_pending','co text, yr integer, bk uuid','bank_changed boolean','boolean','plpgsql',
   'public.rebuild_fee_sources(co,yr,bk)','public.rebuild_fee_sources_checked(co,yr,bk,bank_changed)',
   'co,yr,bk,NULL'),
  ('rebuild_next_close_reasons','co text, yr integer, bk uuid, live jsonb, banks jsonb, items jsonb',
   'tax_pending boolean','jsonb','plpgsql','public.rebuild_vat_pending(co,yr,bk)',
   'coalesce(tax_pending,public.rebuild_vat_pending(co,yr,bk))','co,yr,bk,live,banks,items,NULL')
 ) t(name,params,extra,ret,lang,prev,updated,args) LOOP
   SELECT replace(p.prosrc,chr(13),'') INTO STRICT body FROM pg_proc p
   JOIN pg_language l ON p.prolang=l.oid
   WHERE p.pronamespace='public'::regnamespace AND p.proname=r.name AND l.lanname=r.lang
     AND pg_get_function_arguments(p.oid)=r.params AND p.provolatile='s' AND NOT p.prosecdef
     AND NOT EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','authenticator','service_role']) u
       WHERE has_function_privilege(u,p.oid,'EXECUTE'));
   IF cardinality(string_to_array(body,r.prev))<>2 THEN RAISE EXCEPTION 'Revisa el control en %',r.name; END IF;
   EXECUTE format('CREATE FUNCTION public.%I(%s,%s) RETURNS %s LANGUAGE %I STABLE SET search_path='''' SET timezone=''UTC'' AS %L',
      r.name||'_checked',r.params,r.extra,r.ret,r.lang,replace(body,r.prev,r.updated));
   EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s,%s) FROM PUBLIC,anon,authenticated,authenticator,service_role',
      r.name||'_checked',r.params,r.extra);
   EXECUTE format('CREATE OR REPLACE FUNCTION public.%I(%s) RETURNS %s LANGUAGE sql STABLE SET search_path='''' SET timezone=''UTC'' AS %L',
      r.name,r.params,r.ret,'SELECT * FROM public.'||r.name||'_checked('||r.args||')');
 END LOOP;
END $inner$;

DO $patch$
DECLARE rec record; fn regprocedure; src text;
BEGIN
 FOR rec IN SELECT * FROM (VALUES
   ('rebuild_next_bank_state(text,int)',$o$), invalid AS ($o$,$n$), invalid AS MATERIALIZED ($n$),
   ('exercise_next(text,int,text,jsonb)',$o$see_bank boolean; fx_basis$o$,
    $n$tax_pending boolean; see_bank boolean; fx_basis$n$),
   ('exercise_next(text,int,text,jsonb)',
    $o$IF NOT closed AND (action_close OR p_action='list') THEN
    closing_reasons:=public.rebuild_next_close_reasons(p_company,p_year,active_book,live,banks,items);$o$,
    $n$IF (NOT closed AND (action_close OR p_action='list')) OR (closed AND p_action='list' AND see_bank) THEN
    tax_pending:=public.rebuild_vat_pending_checked(p_company,p_year,active_book,(banks->>'changed')::boolean);
  END IF;
  IF NOT closed AND (action_close OR p_action='list') THEN
    closing_reasons:=public.rebuild_next_close_reasons_checked(p_company,p_year,active_book,live,banks,items,tax_pending);$n$),
   ('exercise_next(text,int,text,jsonb)',
    $o$'feesPending',NOT closed AND see_bank AND public.rebuild_vat_pending(p_company,p_year,active_book),
      'closedReview',closed AND see_bank AND public.rebuild_vat_pending(p_company,p_year,active_book)$o$,
    $n$'feesPending',NOT closed AND see_bank AND tax_pending,
      'closedReview',closed AND see_bank AND tax_pending$n$)
 ) t(sig,prev,next) LOOP
   fn:=('public.'||rec.sig)::regprocedure;
   src:=replace(pg_get_functiondef(fn),chr(13),'');
   IF cardinality(string_to_array(src,rec.prev))<>2 OR has_function_privilege('anon',fn,'EXECUTE')
     OR has_function_privilege('service_role',fn,'EXECUTE') OR has_function_privilege('authenticated',fn,'EXECUTE')<>(rec.sig LIKE 'exercise_%')
     THEN RAISE EXCEPTION 'Revisa el contrato de lectura en %',fn; END IF;
   EXECUTE replace(src,rec.prev,rec.next);
 END LOOP;
END $patch$;
NOTIFY pgrst,'reload schema';
