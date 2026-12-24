-- Recibir el PDF y asignarle un auxiliar son pasos distintos. El mensaje de
-- incorporación requiere el mismo vínculo y catálogo que el borrador ya usa.
DO $bridge$
DECLARE
  ddl text:=pg_get_functiondef('public.rebuild_bridge_candidates(uuid,uuid)'::regprocedure);
  old_account text:=$old$            AND y.id=e.account_id AND y.currency=a.currency AND y.type='ACTIVO' AND y.nature='DEUDORA'$old$;
  old_duplicate text:=$old$              AND other.key<>m.key AND other.account_id=y.id AND other.key ~ '^(bank|cash|clearing):')$old$;
  prior_opening text:=$old$        WHEN NOT EXISTS(SELECT FROM public.rebuild_openings op WHERE op.book_id=b AND op.account_id=a.id$old$;
  prior_message text:=$old$      WHEN 'opening' THEN 'Aprueba la apertura de la cuenta antes de importar.'$old$;
  review_list text:=$old$'account','link','document','overlap','projection'$old$;
BEGIN
  IF cardinality(string_to_array(ddl,old_account))<>2 OR cardinality(string_to_array(ddl,old_duplicate))<>2
    OR cardinality(string_to_array(ddl,prior_opening))<>2 OR cardinality(string_to_array(ddl,prior_message))<>2
    OR cardinality(string_to_array(ddl,review_list))<>2
    THEN RAISE EXCEPTION 'Revisa los requisitos del borrador antes de distinguir la incorporación pendiente.'; END IF;
  ddl:=replace(ddl,old_account,$new$            AND (y.id=e.account_id OR (e.document_only AND e.account_id IS NULL AND NOT public.bank_registry_generic(y.code)))
            AND y.currency=a.currency AND y.type='ACTIVO' AND y.nature='DEUDORA'$new$);
  ddl:=replace(ddl,old_duplicate,$new$              AND other.key<>m.key AND other.account_id=y.id
              AND (e.account_id IS NULL OR other.key ~ '^(bank|cash|clearing):'))$new$);
  ddl:=replace(ddl,prior_opening,$new$        WHEN e.document_only AND e.account_id IS NULL THEN 'incorporation'
        WHEN NOT EXISTS(SELECT FROM public.rebuild_openings op WHERE op.book_id=b AND op.account_id=a.id$new$);
  ddl:=replace(ddl,prior_message,$new$      WHEN 'incorporation' THEN 'En LibrePaq, abre Integraciones → LibreCarga → Estados bancarios. Un contador debe elegir «Incorporar a conciliación».'
      WHEN 'opening' THEN 'Aprueba la apertura de la cuenta antes de importar.'$new$);
  EXECUTE replace(ddl,review_list,$new$'account','link','document','incorporation','overlap','projection'$new$);
END $bridge$;
NOTIFY pgrst,'reload schema';
