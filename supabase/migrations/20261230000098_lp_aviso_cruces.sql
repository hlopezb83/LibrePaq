-- Vista de sólo lectura. El guardado vuelve a crear las partidas y puede retirar
-- el componente bancario completo, incluso si abarca otra póliza o periodo.
CREATE FUNCTION public.erp_journal_bank_impact(p_company text, p_journal text, p_actor text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE result jsonb;
BEGIN
  IF auth.uid() IS NULL OR auth.uid()::text IS DISTINCT FROM p_actor THEN
    RAISE EXCEPTION 'BANK_SESSION';
  END IF;
  IF public.erp27_access(p_company)->>'bank' IS DISTINCT FROM 'true' THEN
    RAISE insufficient_privilege;
  END IF;
  IF NOT EXISTS (SELECT FROM public.polizas WHERE company_id=p_company AND id=p_journal) THEN
    RAISE EXCEPTION 'BANK_JOURNAL';
  END IF;

  -- Misma expansión en ambas direcciones que upsert_poliza_atomic.
  -- Una línea puede estar a la vez en el grupo y vinculada a su partida principal.
  WITH RECURSIVE links(line, movement, grouped, amount) AS (
    SELECT b.id,b.matched_movement_id,false,NULL::numeric FROM public.bank_statement_lines b
      WHERE b.company_id=p_company AND b.matched_movement_id IS NOT NULL
    UNION ALL
    SELECT g.bank_line_id,g.movement_id,true,g.matched_amount FROM public.bank_statement_matches g
      WHERE g.company_id=p_company
  ), seeds AS (
    SELECT id FROM public.poliza_movements WHERE poliza_id=p_journal
    UNION SELECT movement_id FROM public.bank_statement_matches
      WHERE company_id=p_company AND poliza_id=p_journal
  ), reach(is_line,id) AS (
    SELECT false,id FROM seeds
    UNION
    SELECT NOT r.is_line,CASE WHEN r.is_line THEN l.movement ELSE l.line END
      FROM reach r JOIN links l ON (CASE WHEN r.is_line THEN l.line ELSE l.movement END)=r.id
  ), affected AS (
    SELECT l.*,m.poliza_id FROM reach r JOIN links l ON r.is_line AND r.id=l.line
      LEFT JOIN public.poliza_movements m ON m.id=l.movement
      LEFT JOIN public.polizas p ON p.id=m.poliza_id AND p.company_id=p_company
      LEFT JOIN public.bank_statement_lines b ON b.id=l.line AND b.company_id=p_company
      WHERE p.id IS NOT NULL AND b.id IS NOT NULL
  ), lines AS (
    SELECT line,bool_or(grouped) OR count(DISTINCT movement)>1 AS grouped FROM affected GROUP BY line
  )
  SELECT jsonb_build_object(
    'company',p_company,'journal',p_journal,
    'individual',count(*) FILTER (WHERE NOT grouped),'grouped',count(*) FILTER (WHERE grouped),
    'otherJournals',(SELECT count(DISTINCT poliza_id) FROM affected WHERE poliza_id<>p_journal),
    'revision',(SELECT encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(a)
      ORDER BY line,movement,grouped)::text,'[]'),'UTF8')),'hex') FROM affected a),
    'complete',(SELECT count(*) FROM affected)=(SELECT count(*) FROM reach r JOIN links l ON r.is_line AND r.id=l.line)
  ) INTO result FROM lines;
  IF result->>'complete' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'BANK_INCOMPLETE'; END IF;
  RETURN result-'complete';
END $fn$;
REVOKE ALL ON FUNCTION public.erp_journal_bank_impact(text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.erp_journal_bank_impact(text,text,text) TO authenticated;
NOTIFY pgrst,'reload schema';
