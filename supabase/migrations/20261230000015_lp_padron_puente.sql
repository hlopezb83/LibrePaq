-- Una equivalencia útil para el histórico no se valida contra la fecha de hoy.
-- Cada entrega y cada movimiento deben caer completos dentro de la vigencia acreditada.
CREATE FUNCTION public.bank_registry_bridge(c text,a text,k text,s date,t date)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE e public.bank_registry_entries;
BEGIN
  IF NOT public.bank_registry_guard_active(c) THEN RETURN; END IF;
  SELECT * INTO e FROM public.bank_registry_entries
    WHERE company_id=c AND account_id=a AND bank_id::text=k AND NOT suspended FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_BANK_ACCOUNT'; END IF;
  IF s IS NOT NULL OR t IS NOT NULL THEN
    IF s IS NULL OR t IS NULL OR NOT isfinite(s) OR NOT isfinite(t) OR t<s
      OR e.valid_from>s OR e.valid_to<t THEN RAISE EXCEPTION 'LC_BANK_ACCOUNT'; END IF;
  END IF;
  IF NOT EXISTS(
    SELECT FROM public.erp27_bank_catalogs b
    JOIN public.lc_links l ON l.company_id=b.company_id AND b.org_id=l.org_id
    JOIN public.companies x ON x.id=b.company_id
    JOIN public.accounts y ON y.company_id=b.company_id AND y.id=a
    WHERE b.company_id=c AND l.active AND l.revoked_at IS NULL AND upper(trim(x.rfc))=l.rfc
      AND x.librecarga_enabled AND NOT l.receive_suspended AND NOT l.source_suspended
      AND EXISTS(SELECT FROM public.erp27_pilot WHERE company_id=c)
      AND y.currency=e.currency AND y.is_affectable AND y.type='ACTIVO' AND y.nature='DEUDORA'
      AND y.code ~ '^102([.-]|$)' AND NOT public.bank_registry_generic(y.code)
      AND EXISTS(SELECT FROM jsonb_array_elements(b.accounts) u WHERE u->>'bankId'=k
        AND u->>'bank'=e.bank AND u->>'currency'=e.currency AND u->>'last4'=e.last4)
      AND NOT EXISTS(SELECT FROM jsonb_array_elements(b.accounts) u WHERE u->>'bankId'<>k
        AND u->>'bank'=e.bank AND u->>'currency'=e.currency AND u->>'last4'=e.last4)
  ) THEN RAISE EXCEPTION 'LC_BANK_CATALOG'; END IF;
END $$;

CREATE FUNCTION public.bank_registry_link_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE source_key text; d date; target text;
BEGIN
  IF NOT public.bank_registry_guard_active(NEW.company_id) THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME='lc_mappings' THEN
    IF NEW.key LIKE 'bank:%' THEN
      PERFORM public.bank_registry_bridge(NEW.company_id,NEW.account_id,substr(NEW.key,6),NULL,NULL);
    ELSIF EXISTS (SELECT FROM public.accounts a WHERE a.company_id=NEW.company_id
        AND a.id=NEW.account_id AND public.bank_registry_is_bank(a)) THEN
      RAISE EXCEPTION 'LC_BANK_OCCUPIED';
    END IF;
  ELSIF TG_TABLE_NAME='erp27_bank_evidence' THEN
    IF NEW.payload->>'status'<>'withdrawn' THEN
      PERFORM public.bank_registry_bridge(NEW.company_id,NEW.account_id,NEW.payload->>'bankId',NEW.starts,NEW.ends);
    END IF;
  ELSIF NEW.kind IN ('receipt','payment','advance','advance_refund','transfer')
      AND NEW.status IN ('approved','linked') AND NEW.data->>'state' IS DISTINCT FROM 'cancelled' THEN
    d:=CASE WHEN NEW.source LIKE 'opening:%' THEN (NEW.data->>'cutoff')::date ELSE (NEW.data->>'date')::date END;
    FOR source_key IN SELECT unnest(ARRAY[NEW.data->>'bankId',NEW.data->>'targetBankId']) LOOP
      CONTINUE WHEN source_key IS NULL;
      SELECT account_id INTO target FROM public.lc_mappings
        WHERE company_id=NEW.company_id AND key='bank:'||source_key FOR SHARE;
      IF NOT FOUND OR d IS NULL THEN RAISE EXCEPTION 'LC_BANK_ACCOUNT'; END IF;
      PERFORM public.bank_registry_bridge(NEW.company_id,target,source_key,d,d);
    END LOOP;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER bank_registry_mapping BEFORE INSERT OR UPDATE ON public.lc_mappings
  FOR EACH ROW EXECUTE FUNCTION public.bank_registry_link_guard();
CREATE TRIGGER bank_registry_evidence BEFORE INSERT OR UPDATE OF account_id ON public.erp27_bank_evidence
  FOR EACH ROW EXECUTE FUNCTION public.bank_registry_link_guard();
CREATE TRIGGER bank_registry_delivery BEFORE INSERT OR UPDATE OF status ON public.lc_proposals
  FOR EACH ROW EXECUTE FUNCTION public.bank_registry_link_guard();
REVOKE ALL ON FUNCTION public.bank_registry_bridge(text,text,text,date,date),
  public.bank_registry_link_guard() FROM PUBLIC,anon,authenticated,service_role,authenticator;

-- Validar antes de transferir el objeto, incluso si se llama directamente a la sonda.
-- Conservar la recuperación de un acuse idéntico y la retirada de documentos históricos.
-- El RPC de reclasificación por intervalo elimina cruces antes de cambiar las partidas.
-- Evitar esa ruta en ambos sentidos cuando una de las cuentas pertenece al padrón activo.
DO $patch$
DECLARE r record; ddl text;
BEGIN
  PERFORM set_config('search_path','public',true);
  FOR r IN SELECT * FROM (VALUES
    ('public.erp27_bank_preflight(text,uuid,uuid,text,text,text,date,date)'::regprocedure,
      'd993d425942c89cbea83a426aa899f49','  IF EXISTS(SELECT FROM generate_series(',
      '  PERFORM public.bank_registry_bridge(link.company_id,acct,p_bank::text,p_from,p_to);'),
    ('public.erp27_receive_bank(text,jsonb,boolean)'::regprocedure,
      '4334741524931d16af0355e1b429df28','  IF v<>coalesce(prior.version,0)+1 THEN',
      '  PERFORM public.bank_registry_bridge(link.company_id,acct,bank::text,s,t);'),
    ('public.reclassify_account_movements_atomic(text,text,text,integer,integer,integer)'::regprocedure,
      'a3ecbdfc083668b8c05dfe037e5cf7ed','  v_p_from := greatest(1, least(13, coalesce(p_period_from, 1)));',
      $guard$  IF public.bank_registry_guard_active(p_company_id) AND EXISTS(
      SELECT FROM public.accounts a WHERE a.company_id=p_company_id AND a.id IN (p_from_account_id,p_to_account_id)
        AND public.bank_registry_is_bank(a)) THEN
      RAISE EXCEPTION 'Revisa las partidas bancarias individualmente. La reclasificación por periodo desharía sus cruces.';
    END IF;$guard$)
  ) AS checks(fn,digest,anchor,addition) LOOP
    ddl:=replace(pg_get_functiondef(r.fn),chr(13),'');
    -- Las dos formas de esta función están inventariadas en erp-reviewed.json.
    -- La versión instalada carece de sangría. Preservar su texto y exigir su huella exacta.
    IF r.fn='public.reclassify_account_movements_atomic(text,text,text,integer,integer,integer)'::regprocedure
       AND md5(ddl)='77d5ad7dc19a7deec3f90d90c55be259' THEN
      r.digest:='77d5ad7dc19a7deec3f90d90c55be259';
      r.anchor:=ltrim(r.anchor);
    END IF;
    IF md5(ddl) IS DISTINCT FROM r.digest OR cardinality(string_to_array(ddl,r.anchor))<>2
      OR has_function_privilege('anon',r.fn,'EXECUTE')
      OR NOT has_function_privilege('service_role',r.fn,'EXECUTE')
      OR has_function_privilege('authenticated',r.fn,'EXECUTE') IS DISTINCT FROM
         (r.fn='public.reclassify_account_movements_atomic(text,text,text,integer,integer,integer)'::regprocedure)
      OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=r.fn AND prosecdef AND proowner='postgres'::regrole)
      THEN RAISE EXCEPTION 'Revisar definición y propietario de % antes de aplicar el padrón.',r.fn; END IF;
    ddl:=replace(ddl,r.anchor,r.addition||chr(10)||r.anchor);
    EXECUTE ddl;
    IF replace(pg_get_functiondef(r.fn),chr(13),'') IS DISTINCT FROM ddl
      THEN RAISE EXCEPTION 'No se comprobó la validación bancaria para %.',r.fn; END IF;
  END LOOP;
END $patch$;
