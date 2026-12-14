-- Las restricciones se comprueban en el catálogo que dejaron las migraciones.
BEGIN;
DO $qa$
DECLARE fn record; tbl text; n integer;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['companies','accounts','polizas','poliza_movements','lc_proposals','lc_links','lc_line_roles'] LOOP
    IF NOT EXISTS (SELECT FROM pg_class WHERE oid=to_regclass('public.'||tbl) AND relrowsecurity)
      THEN RAISE EXCEPTION 'Tabla ausente o sin RLS %',tbl; END IF;
  END LOOP;
  IF EXISTS (SELECT FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind IN ('r','p')
      AND left(relname,3)='lc_' AND NOT relrowsecurity)
    THEN RAISE EXCEPTION 'RLS desactivada en el puente'; END IF;
  SELECT count(DISTINCT proname) INTO n FROM pg_proc WHERE pronamespace='public'::regnamespace
    AND proname IN ('lc_admin_panel','lc_review','lc_receive','lc_set_enabled','lc_connect',
                     'lc_status','lc_pin_lines','lc_issue_code','lc_balances','lc_pdf');
  IF n<>10 THEN RAISE EXCEPTION 'Catálogo de RPC incompleto'; END IF;
  FOR fn IN SELECT oid,proname FROM pg_proc WHERE pronamespace='public'::regnamespace
    AND proname IN ('lc_admin_panel','lc_review','lc_receive','lc_set_enabled','lc_connect',
                     'lc_status','lc_pin_lines','lc_issue_code','lc_balances','lc_pdf') LOOP
    IF has_function_privilege('anon',fn.oid,'EXECUTE') OR
       has_function_privilege('authenticated',fn.oid,'EXECUTE') IS DISTINCT FROM
         (fn.proname IN ('lc_admin_panel','lc_review','lc_set_enabled','lc_issue_code','lc_pdf'))
    THEN RAISE EXCEPTION 'Permisos incorrectos %',fn.proname; END IF;
  END LOOP;
  IF EXISTS (SELECT FROM public.polizas p JOIN public.poliza_movements m ON m.poliza_id=p.id
    WHERE p.review_status='APROBADA' GROUP BY p.id HAVING sum(m.cargo)<>sum(m.abono))
    THEN RAISE EXCEPTION 'Póliza descuadrada'; END IF;
END $qa$;
ROLLBACK;
