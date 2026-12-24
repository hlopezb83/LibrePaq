-- Informar la apertura pendiente sólo para el borrador explícito y editable.
DO $report$
DECLARE
  ddl text:=pg_get_functiondef('public.erp27_mcp_bank_month(text,public.lc_links,integer,integer,uuid,uuid)'::regprocedure);
  old_mapping text:=$old$          ELSE EXISTS(SELECT FROM public.rebuild_accounts a WHERE a.book_id=b AND a.bank_id::text=(e).payload->>'bankId'
            AND a.is_bank AND a.postable AND a.currency=(e).payload->>'currency'
            AND a.valid_from<=greatest((e).starts,bounds.first) AND coalesce(a.valid_to,(e).ends)>=least((e).ends,bounds.last))
          END,$old$;
  old_item text:=$old$'monthTotals',CASE WHEN (e).payload->>'status'='verified' THEN to_jsonb(totals) END) AS item$old$;
  anchor text:=$old$    CROSS JOIN LATERAL (SELECT public.erp27_mcp_document_current(e) AS valid) proof$old$;
BEGIN
  IF cardinality(string_to_array(ddl,old_mapping))<>2 OR cardinality(string_to_array(ddl,old_item))<>2
    OR cardinality(string_to_array(ddl,anchor))<>2
    THEN RAISE EXCEPTION 'Revisa el informe de recepción antes de mostrar la apertura del borrador.'; END IF;
  ddl:=replace(ddl,old_mapping,$new$          ELSE draft_account.id IS NOT NULL END,$new$);
  ddl:=replace(ddl,old_item,$new$'monthTotals',CASE WHEN (e).payload->>'status'='verified' THEN to_jsonb(totals) END)
        || CASE WHEN (e).payload->>'status'='verified' AND proof.valid AND draft_account.opening_pending
          THEN jsonb_build_object('reason','Aprueba la apertura de la cuenta antes de importar al borrador.')
          ELSE '{}'::jsonb END AS item$new$);
  EXECUTE replace(ddl,anchor,$new$    LEFT JOIN LATERAL (
      SELECT a.id,k.kind='draft'
        AND NOT EXISTS(SELECT FROM public.rebuild_years y WHERE y.run_id=k.run_id AND y.generation>0)
        AND NOT EXISTS(SELECT FROM public.rebuild_openings o WHERE o.book_id=a.book_id AND o.account_id=a.id
          AND o.status='approved' AND o.currency=a.currency) AS opening_pending
      FROM public.rebuild_accounts a JOIN public.rebuild_books k ON k.id=a.book_id
      WHERE a.book_id=b AND a.bank_id::text=(e).payload->>'bankId' AND a.is_bank AND a.postable
        AND a.currency=(e).payload->>'currency' AND a.valid_from<=greatest((e).starts,bounds.first)
        AND coalesce(a.valid_to,(e).ends)>=least((e).ends,bounds.last)
    ) draft_account ON true
    CROSS JOIN LATERAL (SELECT public.erp27_mcp_document_current(e) AS valid) proof$new$);
END $report$;

-- Identificar la moneda sólo después de comprobar el origen autorizado. Una
-- partida ausente, de otro libro o no aprobada sigue teniendo el error anterior.
DO $currency$
DECLARE
  ddl_plan text:=pg_get_functiondef('public.erp27_mcp_rebuild_plan(text,uuid,jsonb)'::regprocedure);
  ddl_user text:=pg_get_functiondef('public.erp27_mcp_user(text,text,uuid,uuid,text)'::regprocedure);
  old_row text:=$old$old_line public.rebuild_lines;$old$;
  old_select text:=$old$    SELECT m.* INTO old_line FROM public.rebuild_lines m JOIN public.rebuild_accounts acc
      ON acc.book_id=m.book_id AND acc.id=m.account_id AND acc.is_bank AND acc.postable
      AND (acc.currency=bank_currency OR (acc.currency='MXN' AND bank_currency='USD'))$old$;
  old_check text:=$old$    IF jsonb_typeof(old_line.original->'tipo_cambio')='number' AND bank_currency='USD'$old$;
  error_list text:=$old$NOT IN ('MCP_LINE','MCP_EVIDENCE','MCP_PERIOD','MCP_ACCOUNT','MCP_ACCESS','MCP_VERSION')$old$;
BEGIN
  IF cardinality(string_to_array(ddl_plan,old_row))<>2 OR cardinality(string_to_array(ddl_plan,old_select))<>2
    OR cardinality(string_to_array(ddl_plan,old_check))<>2 OR cardinality(string_to_array(ddl_user,error_list))<>2
    THEN RAISE EXCEPTION 'Revisa el comparativo antes de distinguir la moneda de origen.'; END IF;
  ddl_plan:=replace(ddl_plan,old_row,'old_line record;');
  ddl_plan:=replace(ddl_plan,old_select,$new$    SELECT m.*,acc.currency AS source_currency INTO old_line FROM public.rebuild_lines m
      JOIN public.rebuild_accounts acc ON acc.book_id=m.book_id AND acc.id=m.account_id AND acc.is_bank AND acc.postable$new$);
  EXECUTE replace(ddl_plan,old_check,$new$    IF NOT coalesce(old_line.source_currency=bank_currency OR
      (old_line.source_currency='MXN' AND bank_currency='USD'),false) THEN RAISE EXCEPTION 'MCP_CURRENCY'; END IF;
    IF jsonb_typeof(old_line.original->'tipo_cambio')='number' AND bank_currency='USD'$new$);
  EXECUTE replace(ddl_user,error_list,$new$NOT IN ('MCP_LINE','MCP_EVIDENCE','MCP_PERIOD','MCP_ACCOUNT','MCP_ACCESS','MCP_VERSION','MCP_CURRENCY')$new$);
END $currency$;
NOTIFY pgrst,'reload schema';
