-- La RPC anterior ya bloquea el CFDI de la empresa antes de insertar la póliza.
-- Conservar INSERT, permisos del invocador y validación del periodo. No tocar históricos.
DO $compat$
DECLARE
  fn oid:=to_regprocedure('public.create_poliza_atomic(jsonb,jsonb,text)');
  ddl text;
BEGIN
  IF to_regnamespace('erp_legacy') IS NULL AND fn IS NULL THEN RETURN; END IF;
  PERFORM set_config('search_path','public',true);
  IF to_regnamespace('erp_legacy') IS NULL OR NOT EXISTS (
    SELECT FROM pg_proc WHERE oid=fn AND NOT prosecdef AND proowner='postgres'::regrole
  ) THEN RAISE EXCEPTION 'Falta el contrato de creación heredado'; END IF;
  ddl:=replace(pg_get_functiondef(fn),chr(13),'');
  IF md5(ddl) IS DISTINCT FROM '6b426da6617d4d8dce2d719737519eac' THEN
    RAISE EXCEPTION 'Definición de creación heredada sin revisar';
  END IF;
  ddl:=replace(ddl,'v_existing_cfdi_poliza TEXT;',E'v_existing_cfdi_poliza TEXT;\n  v_document_uuid TEXT;');
  ddl:=replace(ddl,'SELECT poliza_id INTO v_existing_cfdi_poliza',
    'SELECT poliza_id, upper(btrim(uuid)) INTO v_existing_cfdi_poliza, v_document_uuid');
  ddl:=replace(ddl,'IF v_existing_cfdi_poliza IS NOT NULL', $body$IF nullif(v_document_uuid,'') IS NULL OR
       (v_cfdi_uuid IS NOT NULL AND upper(btrim(v_cfdi_uuid))<>v_document_uuid) THEN
      RAISE EXCEPTION 'CFDI_UUID_MISMATCH: El comprobante no coincide con el UUID de la póliza.';
    END IF;
    v_cfdi_uuid:=v_document_uuid;
    IF v_existing_cfdi_poliza IS NOT NULL$body$);
  ddl:=replace(ddl,'RETURN v_poliza_id;', $body$IF nullif(p_cfdi_id,'') IS NOT NULL AND NOT FOUND THEN
    RAISE EXCEPTION 'CFDI_NOT_LINKED: No se pudo asociar el comprobante.';
  END IF;
  IF v_cfdi_uuid IS NOT NULL AND EXISTS (
    SELECT FROM public.cfdi_documents d
    WHERE d.company_id=v_company_id AND d.poliza_id=v_poliza_id
      AND upper(btrim(d.uuid))=upper(btrim(v_cfdi_uuid))
  ) THEN
    INSERT INTO public.poliza_cfdis(id,company_id,poliza_id,cfdi_uuid)
      VALUES ('pc_'||gen_random_uuid()::text,v_company_id,v_poliza_id,upper(btrim(v_cfdi_uuid)));
  END IF;
  RETURN v_poliza_id;$body$);
  EXECUTE ddl;
  IF md5(replace(pg_get_functiondef(fn),chr(13),'')) IS DISTINCT FROM '18a07f1a74f36ba08ea3955326e09fe7' THEN
    RAISE EXCEPTION 'Resultado sin revisar';
  END IF;
END $compat$;
