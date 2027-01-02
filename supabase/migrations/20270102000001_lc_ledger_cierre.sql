-- El auxiliar se comparte entre saldos, detalle y cierre mensual.
-- No reemplazar otra versión ni cambiar los permisos de ejecución.
DO $previo$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_catalog.pg_proc
      WHERE oid='public.lc_ledger(text,date)'::regprocedure) IS DISTINCT FROM 'd9f33572cbdf69bca62b92608cd83db5'
    THEN RAISE EXCEPTION 'Revisar lc_ledger antes de optimizar el cierre mensual'; END IF;
END $previo$;

CREATE OR REPLACE FUNCTION public.lc_ledger(p_company text, p_period date)
 RETURNS TABLE(account_id text, category text, amount numeric, day date, poliza_id text, reference text, uuid text, event_id uuid, shipment text, code text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- Una propuesta sin póliza ni antecedente no puede coincidir por ninguna
  -- de las cuatro rutas. Extraer las claves una vez, no por cada movimiento.
  WITH posted AS MATERIALIZED (
    SELECT z.id,z.kind,z.poliza_id,z.previous_poliza_id,z.status,z.version,
      z.data->>'reference' AS reference,z.data->>'uuid' AS uuid,
      'REVERSE_PARTIAL:'||z.previous_poliza_id||':'||upper(z.data->>'uuid') AS partial_key
    FROM public.lc_proposals z
    WHERE z.company_id=p_company AND z.status IN ('approved','linked')
      AND (z.poliza_id IS NOT NULL OR z.previous_poliza_id IS NOT NULL)
  ), classified AS (
    SELECT a.*,r.category
    FROM public.accounts a JOIN public.lc_account_roles r ON r.id=a.id AND r.company_id=a.company_id
    WHERE a.company_id=p_company AND (a.is_affectable OR coalesce(a.initial_balance,0)<>0 OR EXISTS (
      SELECT FROM public.poliza_movements m WHERE m.account_id=a.id))
  ), journal AS (
    SELECT a.id,CASE
      WHEN a.type='GASTOS' AND e.kind IN ('purchase','purchase_credit') AND s.shipment_id IS NOT NULL
        THEN 'costs'
      WHEN e.kind IN ('sale','sale_credit','receipt') AND a.is_receipt THEN 'cxc'
      WHEN e.kind IN ('purchase','purchase_credit','payment') AND a.is_payment THEN 'cxp'
      ELSE a.category END AS category, (m.cargo-m.abono) *
      CASE WHEN e.kind IN ('sale','sale_credit','receipt') AND a.is_receipt THEN 1
        WHEN e.kind IN ('purchase','purchase_credit','payment') AND a.is_payment THEN -1
        WHEN a.category='revenue' THEN -1 WHEN a.category='costs' THEN 1
        WHEN a.nature='ACREEDORA' THEN -1 ELSE 1 END AS amount,
      public.lc_posting_day(p.fecha,p.ejercicio,p.periodo) AS day,p.id AS poliza_id,
      coalesce(e.reference,nullif(m.referencia,''),p.concepto) AS reference,
      coalesce(m.cfdi_uuid,e.uuid) AS uuid,e.id AS event_id,s.reference AS shipment,a.code
    FROM public.polizas p JOIN public.poliza_movements m ON p.id=m.poliza_id
    JOIN public.accounts acct ON acct.id=m.account_id AND acct.company_id=p_company
    LEFT JOIN public.lc_line_roles snap ON snap.company_id=p_company AND snap.movement_id=m.id
    JOIN public.lc_account_roles curr ON curr.id=acct.id AND curr.company_id=p_company
    CROSS JOIN LATERAL (SELECT acct.id,acct.type,acct.code,acct.nature,
      CASE WHEN snap.movement_id IS NULL THEN curr.category ELSE snap.category END AS category,
      coalesce(snap.is_receipt,curr.is_receipt) AS is_receipt,
      coalesce(snap.is_payment,curr.is_payment) AS is_payment) a
    LEFT JOIN public.lc_shipments s ON s.company_id=p_company AND s.movement_id=m.id
    LEFT JOIN LATERAL (SELECT z.* FROM posted z
      WHERE (z.poliza_id=p.id OR z.poliza_id=p.reversed_poliza_id
        OR (z.previous_poliza_id=p.reversed_poliza_id AND z.status='approved')
        OR p.system_job_key=z.partial_key)
      ORDER BY (z.poliza_id=p.id) DESC,(z.previous_poliza_id IS NOT DISTINCT FROM p.reversed_poliza_id) DESC,z.version LIMIT 1) e ON true
    WHERE p.company_id=p_company AND p.periodo<>13 AND p.review_status='APROBADA'
      AND (a.category IS NULL OR a.category NOT IN ('costs','revenue') OR
        e.kind IN ('sale','purchase','sale_credit','purchase_credit') OR e.id IS NULL)
  )
  SELECT a.id,a.category,CASE WHEN a.category IN ('revenue','costs') THEN 0 ELSE coalesce(a.initial_balance,0) END,
    NULL::date,NULL::text,'Saldo inicial',NULL::text,NULL::uuid,NULL::text,a.code FROM classified a
  UNION ALL SELECT j.* FROM journal j WHERE j.day<=p_period
    AND (j.category IS NULL OR j.category NOT IN ('costs','revenue') OR j.day>=date_trunc('month',p_period)::date)
$function$;
