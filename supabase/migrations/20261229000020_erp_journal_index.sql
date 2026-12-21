-- El total y la búsqueda abarcan todas las partidas, incluidas las de otras páginas.
CREATE FUNCTION public.erp_journal_index(p_company text, filters jsonb)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
WITH scope AS MATERIALIZED (
  SELECT id, tipo, folio, fecha, periodo, concepto, cfdi_uuid, lower(btrim(filters->>'search')) q
    FROM public.polizas WHERE company_id=p_company AND ejercicio=(filters->>'year')::int
    AND periodo BETWEEN (filters->>'from')::int AND (filters->>'to')::int
), lines AS (
  SELECT p.id, sum(round(m.cargo,2)) debit, sum(round(m.abono,2)) credit,
    bool_or(nullif(btrim(m.cfdi_uuid),'') IS NOT NULL) linked,
    bool_or(q<>'' AND strpos(lower(concat_ws(chr(31),m.account_code,m.account_name,m.referencia,m.concepto,m.cfdi_uuid)),q)>0) found
  FROM scope p JOIN public.poliza_movements m ON m.poliza_id=p.id GROUP BY p.id
), links AS (
  SELECT p.id, bool_or(q<>'' AND strpos(lower(l.cfdi_uuid),q)>0) found
  FROM scope p JOIN public.poliza_cfdis l ON l.poliza_id=p.id AND l.company_id=p_company
  WHERE nullif(btrim(l.cfdi_uuid),'') IS NOT NULL GROUP BY p.id
), data AS MATERIALIZED (
  SELECT p.*,coalesce(m.debit,0) debit,coalesce(m.credit,0) credit,
    (nullif(btrim(p.cfdi_uuid),'') IS NOT NULL OR l.id IS NOT NULL OR coalesce(m.linked,false)) linked,
    (p.q='' OR m.found OR l.found OR strpos(lower(concat_ws(chr(31),p.concepto,p.cfdi_uuid,
       p.tipo||' #'||p.folio,left(p.tipo,3)||'-'||p.folio)),p.q)>0) found
  FROM scope p LEFT JOIN lines m USING(id) LEFT JOIN links l USING(id)
), matches AS MATERIALIZED (
  SELECT * FROM data WHERE (filters->>'kind'='ALL' OR tipo=filters->>'kind')
    AND (filters->>'origin'='ALL' OR linked=(filters->>'origin'='WITH_CFDI'))
    AND (filters->>'min' IS NULL OR debit>=round((filters->>'min')::numeric,2))
    AND (filters->>'max' IS NULL OR debit<=round((filters->>'max')::numeric,2))
    AND CASE WHEN filters->'target'->>'id' IS NOT NULL
      THEN id=filters->'target'->>'id' AND periodo=(filters->'target'->>'period')::int
        AND p_company=filters->'target'->>'companyId' ELSE found END
), counts AS (
  SELECT tipo, count(*) n, coalesce(max(folio) FILTER (WHERE periodo=(filters->>'month')::int),0) last
  FROM data GROUP BY tipo
)
SELECT jsonb_build_object(
  'ids',coalesce(jsonb_agg(id ORDER BY periodo DESC,fecha DESC,folio DESC,id),'[]'),
  'total',(SELECT count(*) FROM data),'linked',(SELECT count(*) FROM data WHERE linked),
  'types',coalesce((SELECT jsonb_object_agg(tipo,n) FROM counts),'{}'),
  'last',coalesce((SELECT jsonb_object_agg(tipo,last) FROM counts),'{}'),
  'periods',coalesce((SELECT jsonb_object_agg(periodo,n) FROM (SELECT periodo,count(*) n FROM matches GROUP BY periodo) c),'{}'),
  'totals',jsonb_build_object('cargos',coalesce(sum(debit),0),'abonos',coalesce(sum(credit),0))
) FROM matches
$$;
REVOKE ALL ON FUNCTION public.erp_journal_index(text,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.erp_journal_index(text,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
