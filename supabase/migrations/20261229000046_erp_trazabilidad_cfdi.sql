-- Cuando el cliente identifica los documentos, sólo ellos pueden respaldar la póliza.
-- Sin ID se conserva el flujo manual por UUID. No reconstruir enlaces históricos.
DO $trace$
DECLARE
  fn oid:=to_regprocedure('public.upsert_poliza_atomic(text,jsonb,jsonb,text[],text[],numeric)');
  ddl text;
BEGIN
  PERFORM set_config('search_path','public',true);
  ddl:=replace(pg_get_functiondef(fn),chr(13),'');
  IF md5(ddl) IS DISTINCT FROM 'c1c4e31c253362b246376e7fe4fdd1db'
    OR NOT EXISTS (SELECT FROM pg_proc WHERE oid=fn AND prosecdef AND proowner='postgres'::regrole)
    OR EXISTS (SELECT FROM pg_proc p,aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
      WHERE p.oid=fn AND (a.is_grantable OR a.grantee NOT IN
        ('postgres'::regrole,'authenticated'::regrole,'service_role'::regrole)))
    OR NOT has_function_privilege('authenticated',fn,'EXECUTE')
    OR NOT has_function_privilege('service_role',fn,'EXECUTE')
    THEN RAISE EXCEPTION 'Definición o permisos sin revisar para el registro de pólizas'; END IF;

  -- El UPDATE por ID ya bloqueó los documentos de esta empresa. Contrastar cabecera,
  -- partidas y lista contra esos UUID, sin depender de su orden ni de las mayúsculas.
  ddl:=replace(ddl,'  SELECT coalesce(array_agg(pc.cfdi_uuid),', $body$  IF v_claimed_count IS NOT NULL AND (
    v_claimed_count <> cardinality(p_cfdi_ids)
    OR v_claimed_count <> cardinality(v_claimed_uuids)
    OR NOT (v_all_uuids <@ v_claimed_uuids)
    OR (cardinality(p_cfdi_uuids) > 0 AND NOT (
      v_claimed_uuids <@ ARRAY(SELECT upper(trim(x)) FROM unnest(p_cfdi_uuids) x)
    ))
  ) THEN
    RAISE EXCEPTION 'CFDI_UUID_MISMATCH: Los comprobantes seleccionados no coinciden con los UUID de la póliza.';
  END IF;

  SELECT coalesce(array_agg(pc.cfdi_uuid),$body$);

  -- Impedir una segunda actualización por UUID que alcanzaría filas fuera de los ID.
  ddl:=replace(ddl,'WHERE company_id = p_company_id AND upper(uuid) = ANY(v_all_uuids)',
    'WHERE v_claimed_count IS NULL AND company_id = p_company_id AND upper(uuid) = ANY(v_all_uuids)');
  EXECUTE ddl;
  IF md5(replace(pg_get_functiondef(fn),chr(13),'')) IS DISTINCT FROM '80897aa07a22ed3a712086e5a48a5f45' THEN
    RAISE EXCEPTION 'No se pudo comprobar la definición de registro de pólizas';
  END IF;
END $trace$;
