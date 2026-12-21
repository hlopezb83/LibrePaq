-- El bloqueo y el asiento comparten transacción. El vínculo permite recuperar
-- una respuesta perdida, sin confundirla con una conciliación manual posterior.
CREATE FUNCTION public.erp_post_bank_line(p_company text, p_line text, p_movements jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $post$
DECLARE
  line public.bank_statement_lines%ROWTYPE;
  journal text;
  movement text;
  result jsonb;
BEGIN
  SELECT * INTO STRICT line FROM public.bank_statement_lines
    WHERE id = p_line AND company_id = p_company FOR UPDATE;

  IF line.matched_movement_id IS NOT NULL THEN
    SELECT p.id INTO journal FROM public.polizas p JOIN public.poliza_movements m ON m.poliza_id = p.id
     WHERE p.company_id = p_company AND m.id = line.matched_movement_id
       AND p.system_job_key = 'BANK_LINE:' || line.id || ':' || p.id;
    IF journal IS NULL THEN RAISE EXCEPTION 'El movimiento ya fue conciliado con otra póliza.'; END IF;
    -- Una solicitud con otras cuentas o importes es un conflicto, no un reintento.
    IF (SELECT jsonb_agg(jsonb_build_array(m.account_id, m.cargo, m.abono, m.referencia, m.concepto)
                         ORDER BY m.line_position) FROM public.poliza_movements m WHERE m.poliza_id = journal)
      IS DISTINCT FROM
       (SELECT jsonb_agg(jsonb_build_array(item->>'accountId', round((item->>'cargo')::numeric, 2),
          round((item->>'abono')::numeric, 2), coalesce(item->>'referencia',''),
          coalesce(nullif(item->>'concepto',''), p.concepto)) ORDER BY ord)
        FROM jsonb_array_elements(p_movements) WITH ORDINALITY t(item,ord)
        JOIN public.polizas p ON p.id = journal)
    THEN RAISE EXCEPTION 'La línea bancaria ya se contabilizó con otras partidas.'; END IF;
    RETURN jsonb_build_object('id', journal, 'reused', true);
  END IF;
  IF (line.cargo_banco > 0) = (line.abono_banco > 0) OR least(line.cargo_banco, line.abono_banco) < 0 THEN
    RAISE EXCEPTION 'El importe de la línea bancaria no es válido.';
  END IF;
  journal := 'pol_' || gen_random_uuid()::text;
  result := public.upsert_poliza_atomic(p_company, jsonb_build_object(
    'id', journal, 'tipo', CASE WHEN line.cargo_banco > 0 THEN 'EGRESO' ELSE 'INGRESO' END,
    'fecha', line.fecha, 'ejercicio', line.ejercicio, 'periodo', line.periodo,
    'concepto', coalesce(nullif(btrim(line.descripcion), ''), 'Póliza de estado de cuenta bancario'),
    'origin','MANUAL','systemJobKey','BANK_LINE:' || line.id || ':' || journal
  ), p_movements, ARRAY[]::text[], NULL::text[], NULL::numeric);
  -- La cuenta del estado debe figurar una sola vez y en el lado contrario.
  SELECT m.id INTO STRICT movement FROM public.poliza_movements m
    WHERE m.poliza_id = journal AND m.account_id = line.account_id;
  IF NOT EXISTS (SELECT FROM public.poliza_movements m WHERE m.id = movement
    AND m.cargo = line.abono_banco AND m.abono = line.cargo_banco) THEN
    RAISE EXCEPTION 'La partida bancaria no coincide con el estado de cuenta.';
  END IF;
  UPDATE public.bank_statement_lines SET matched_movement_id = movement
    WHERE company_id = p_company AND id = line.id AND matched_movement_id IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'El movimiento fue conciliado concurrentemente.'; END IF;
  -- Incluso si el navegador pierde la respuesta, registrar una sola creación.
  INSERT INTO public.company_audit_logs(id, company_id, actor_user_id, actor_email, action, entity_type, entity_id, metadata)
    VALUES ('log_' || gen_random_uuid()::text, p_company, auth.uid()::text, coalesce(auth.jwt()->>'email', ''),
      'POLIZA_CREATE', 'poliza', journal, jsonb_build_object(
        'tipo', CASE WHEN line.cargo_banco > 0 THEN 'EGRESO' ELSE 'INGRESO' END,
        'folio', result->'folio', 'ejercicio', line.ejercicio, 'periodo', line.periodo, 'lineId', line.id));
  RETURN result || '{"reused":false}'::jsonb;
END $post$;
REVOKE ALL ON FUNCTION public.erp_post_bank_line(text,text,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.erp_post_bank_line(text,text,jsonb) TO authenticated;
NOTIFY pgrst, 'reload schema';
