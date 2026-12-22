-- Resumen de las provisiones identificadas por concepto de origen. No inferir por folio o por monto.
CREATE FUNCTION public.erp27_costos_anteriores(p_company text,p_coverage jsonb)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('source',c->>'source','journal',j.id,'folio',j.folio::text,
   'date',j.fecha::date,'amount',a.data->'amount','currency',a.data->>'currency','conflict',
    coalesce((c->>'review')::boolean,true) OR (j.id IS NOT NULL AND
     (a.data->>'currency' IS DISTINCT FROM c->>'currency' OR (a.data->>'amount')::numeric IS DISTINCT FROM
       (c->>'remaining')::numeric OR (a.data->>'coveredAmount')::numeric IS DISTINCT FROM (c->>'covered')::numeric)))
   ORDER BY c->>'source',j.id),'[]')
 FROM jsonb_array_elements(p_coverage) c
 LEFT JOIN LATERAL (
   SELECT DISTINCT ON (p.poliza_id) p.poliza_id,p.data
    FROM public.lc_proposals p WHERE p.company_id=p_company AND p.kind='accrual_cost'
     AND p.source=c->>'source' AND p.data->>'state'='active' AND p.status IN ('approved','linked')
     AND public.lc_posted(p_company,p.poliza_id,NULL)
    ORDER BY p.poliza_id,p.version DESC
 ) a ON true
 LEFT JOIN public.polizas j ON j.company_id=p_company AND j.id=a.poliza_id
$$;
REVOKE ALL ON FUNCTION public.erp27_costos_anteriores(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.erp27_invoice_history(p_company text,p_event uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE compra public.lc_proposals;
BEGIN
 IF public.erp27_access(p_company)->>'bank' IS DISTINCT FROM 'true'
   OR public.has_company_role(p_company,'CONTADOR') IS NOT TRUE
   THEN RAISE EXCEPTION 'LC_FORBIDDEN'; END IF;
 SELECT p.* INTO STRICT compra FROM public.lc_proposals p WHERE p.company_id=p_company AND p.id=p_event
   AND p.kind='purchase' AND p.data->>'foreign'='true';
 RETURN public.erp27_costos_anteriores(p_company,compra.data->'costCoverage');
END $$;
REVOKE ALL ON FUNCTION public.erp27_invoice_history(text,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.erp27_invoice_history(text,uuid) TO authenticated;

-- Las aprobaciones individual y en lote pasan por el mismo control transaccional.
-- Si ya se reconoció el costo, resolver antes el devengo parcial o su reversión.
CREATE FUNCTION public.erp27_control_devengo()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE concepto text;
BEGIN
 IF NOT EXISTS(SELECT FROM public.erp27_pilot WHERE company_id=NEW.company_id)
   OR NEW.data->>'state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
 IF NEW.kind='purchase' AND NEW.data->>'foreign'='true' AND NEW.data ? 'costCoverage' THEN
   FOR concepto IN SELECT x->>'source' FROM jsonb_array_elements(NEW.data->'costCoverage') x ORDER BY 1 LOOP
     PERFORM pg_advisory_xact_lock(hashtextextended(NEW.company_id||'/'||concepto,0));
   END LOOP;
   IF EXISTS(SELECT FROM jsonb_array_elements(public.erp27_costos_anteriores(NEW.company_id,NEW.data->'costCoverage')) x
       GROUP BY x->>'source' HAVING count(*)>1 OR bool_or(x->>'conflict'='true'))
     THEN RAISE EXCEPTION 'LC_COST_COVERAGE'; END IF;
 ELSIF NEW.kind='accrual_cost' THEN
   PERFORM pg_advisory_xact_lock(hashtextextended(NEW.company_id||'/'||NEW.source,0));
   IF EXISTS(SELECT FROM public.lc_proposals p CROSS JOIN LATERAL jsonb_array_elements(p.data->'costCoverage') x
     WHERE p.company_id=NEW.company_id AND p.kind='purchase' AND p.status IN ('approved','linked')
       AND p.data->>'state'='active' AND x->>'source'=NEW.source
       AND public.lc_posted(p.company_id,p.poliza_id,NULL)
       AND (x->>'currency' IS DISTINCT FROM NEW.data->>'currency'
          OR coalesce((NEW.data->>'coveredAmount')::numeric,0)<(x->>'covered')::numeric))
     THEN RAISE EXCEPTION 'LC_COST_COVERAGE'; END IF;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.erp27_control_devengo() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER erp27_control_devengo BEFORE INSERT OR UPDATE OF status ON public.lc_proposals
 FOR EACH ROW WHEN (NEW.status IN ('approved','linked') AND NEW.kind IN ('purchase','accrual_cost'))
 EXECUTE FUNCTION public.erp27_control_devengo();
-- Pregunta sin datos bancarios ni escrituras antes de transferir un documento al otro ERP.
CREATE FUNCTION public.erp27_document_capabilities(p_hash text,p_org uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT jsonb_build_object('company',l.company_id,'org',l.org_id,'rfc',l.rfc,
   'cutoff',l.cutoff,'suspended',l.receive_suspended OR l.source_suspended,
   'bankStatements',1,'costCoverage',1)
 FROM public.lc_links l JOIN public.erp27_pilot p USING(company_id)
 JOIN public.companies c ON c.id=l.company_id AND upper(trim(c.rfc))=l.rfc AND c.librecarga_enabled
 WHERE l.token_hash=p_hash AND l.org_id=p_org AND l.active AND l.revoked_at IS NULL
$$;
REVOKE ALL ON FUNCTION public.erp27_document_capabilities(text,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.erp27_document_capabilities(text,uuid) TO service_role;
NOTIFY pgrst,'reload schema';
