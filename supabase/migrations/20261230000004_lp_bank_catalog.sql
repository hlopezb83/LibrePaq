-- Un catálogo por vínculo, independiente del diario y de las equivalencias ya aprobadas.
CREATE TABLE public.erp27_bank_catalogs (
  company_id text PRIMARY KEY REFERENCES public.companies(id) ON DELETE CASCADE,
  org_id uuid NOT NULL,
  accounts jsonb NOT NULL CHECK (jsonb_typeof(accounts)='array' AND jsonb_array_length(accounts)<=100),
  received_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.erp27_bank_catalogs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.erp27_bank_catalogs FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.erp27_expire_catalog() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  DELETE FROM public.erp27_bank_catalogs WHERE company_id=OLD.company_id;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.erp27_expire_catalog() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER erp27_expire_catalog AFTER UPDATE OF active,token_hash,org_id ON public.lc_links
  FOR EACH ROW WHEN (NEW.active IS DISTINCT FROM OLD.active OR NEW.token_hash IS DISTINCT FROM OLD.token_hash
    OR NEW.org_id IS DISTINCT FROM OLD.org_id) EXECUTE FUNCTION public.erp27_expire_catalog();

-- Conservar la respuesta anterior para las empresas ajenas al piloto.
CREATE OR REPLACE FUNCTION public.lc_status(p_hash text,p_org uuid,p_paused boolean,p_suspended boolean,
  p_queued integer,p_failed integer,p_success timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE link public.lc_links; counts public.lc_inbox_counts; ack jsonb;
BEGIN
  IF p_paused IS NULL OR p_suspended IS NULL OR p_queued IS NULL OR p_failed IS NULL OR
    p_queued<0 OR p_failed<0 OR NOT isfinite(p_success) THEN RAISE EXCEPTION 'LC_INVALID_REQUEST'; END IF;
  link:=public.lc_lock_delivery(p_hash,p_org);
  UPDATE public.lc_links SET source_paused=p_paused,source_suspended=p_suspended,
    source_queued=p_queued,source_failed=p_failed,last_contact_at=clock_timestamp(),
    source_success_at=greatest(source_success_at,p_success) WHERE company_id=link.company_id;
  SELECT * INTO counts FROM public.lc_inbox_counts WHERE company_id=link.company_id;
  ack:=jsonb_build_object('suspended',link.receive_suspended,'pending',coalesce(counts.pending,0),
    'blocked',coalesce(counts.blocked,0),'rejected',coalesce(counts.rejected,0));
  IF NOT (link.receive_suspended OR p_suspended) AND link.revoked_at IS NULL
    AND EXISTS(SELECT FROM public.erp27_pilot WHERE company_id=link.company_id)
    THEN ack:=ack||'{"bankCatalog":true}'::jsonb; END IF;
  RETURN ack;
END $$;

CREATE FUNCTION public.erp27_publish_banks(p_hash text,p_org uuid,p_accounts jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE link public.lc_links;
BEGIN
  link:=public.lc_lock_delivery(p_hash,p_org);
  PERFORM FROM public.erp27_pilot WHERE company_id=link.company_id FOR SHARE;
  IF NOT FOUND OR link.revoked_at IS NOT NULL THEN RAISE EXCEPTION 'LC_NOT_CONNECTED'; END IF;
  IF link.receive_suspended OR link.source_suspended THEN RAISE EXCEPTION 'LC_SUSPENDED'; END IF;
  IF jsonb_typeof(p_accounts) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'LC_INVALID_CATALOG'; END IF;
  IF jsonb_array_length(p_accounts)>100 OR EXISTS(
    SELECT FROM jsonb_array_elements(p_accounts) a WHERE jsonb_typeof(a) IS DISTINCT FROM 'object'
      OR a-ARRAY['bankId','bank','last4','currency']<>'{}'
      OR jsonb_typeof(a->'bankId') IS DISTINCT FROM 'string'
      OR a->>'bankId' !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
      OR jsonb_typeof(a->'bank') IS DISTINCT FROM 'string' OR a->>'bank' NOT IN ('BBVA','BASE')
      OR jsonb_typeof(a->'currency') IS DISTINCT FROM 'string' OR a->>'currency' NOT IN ('MXN','USD')
      OR jsonb_typeof(a->'last4') IS DISTINCT FROM 'string' OR a->>'last4' !~ '^[0-9]{4}$')
    OR jsonb_array_length(p_accounts)<>(SELECT count(DISTINCT a->>'bankId') FROM jsonb_array_elements(p_accounts) a)
    THEN RAISE EXCEPTION 'LC_INVALID_CATALOG'; END IF;
  INSERT INTO public.erp27_bank_catalogs(company_id,org_id,accounts)
    VALUES(link.company_id,link.org_id,p_accounts)
    ON CONFLICT(company_id) DO UPDATE SET org_id=excluded.org_id,accounts=excluded.accounts,received_at=excluded.received_at;
  RETURN '{"accepted":true}'::jsonb;
END $$;
REVOKE ALL ON FUNCTION public.erp27_publish_banks(text,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.erp27_publish_banks(text,uuid,jsonb) TO service_role;

-- Resumen para la bandeja. Únicamente el contador acreditado ve las sugerencias de equivalencia.
CREATE FUNCTION public.erp27_bank_catalog(p_company text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path='' AS $$
DECLARE link public.lc_links; allowed boolean; snapshot public.erp27_bank_catalogs; pilot boolean;
BEGIN
  IF public.lc_customer_actor() IS NOT TRUE OR public.has_company_role(p_company,'CONTADOR') IS NOT TRUE
    THEN RAISE EXCEPTION 'BANK_ACCESS'; END IF;
  SELECT l.* INTO link FROM public.lc_links l JOIN public.companies c ON c.id=l.company_id
    WHERE l.company_id=p_company AND l.active AND l.revoked_at IS NULL
    AND upper(trim(c.rfc))=l.rfc AND c.librecarga_enabled;
  pilot:=EXISTS(SELECT FROM public.erp27_pilot WHERE company_id=p_company);
  allowed:=pilot AND link.company_id IS NOT NULL AND public.fiscal_dossier_staff(p_company,'CONTADOR') IS TRUE;
  IF allowed THEN
    SELECT * INTO snapshot FROM public.erp27_bank_catalogs WHERE company_id=p_company AND org_id=link.org_id;
  END IF;
  RETURN jsonb_build_object('pilot',pilot,'authorized',allowed,'connected',link.company_id IS NOT NULL,
    'lastContactAt',link.last_contact_at,'paused',coalesce(link.source_paused,false),
    'suspended',coalesce(link.source_suspended OR link.receive_suspended,false),
    'queued',link.source_queued,'failed',link.source_failed,'receivedAt',snapshot.received_at,
    'accounts',coalesce(snapshot.accounts,'[]'));
END $$;
REVOKE ALL ON FUNCTION public.erp27_bank_catalog(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.erp27_bank_catalog(text) TO authenticated;

-- El cliente normal conserva sus políticas anteriores. En el piloto también se valida la escritura directa.
CREATE FUNCTION public.erp27_bank_mapping_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE co text; k text; link public.lc_links; currency_code text;
BEGIN
  IF TG_OP='UPDATE' AND (NEW.company_id<>OLD.company_id OR NEW.key<>OLD.key)
    AND (OLD.key LIKE 'bank:%' OR NEW.key LIKE 'bank:%')
    AND EXISTS(SELECT FROM public.erp27_pilot WHERE company_id IN (NEW.company_id,OLD.company_id))
    THEN RAISE EXCEPTION 'LC_BANK_CONFLICT'; END IF;
  co:=CASE WHEN TG_OP='DELETE' THEN OLD.company_id ELSE NEW.company_id END;
  k:=CASE WHEN TG_OP='DELETE' THEN OLD.key ELSE NEW.key END;
  IF NOT EXISTS(SELECT FROM public.erp27_pilot WHERE company_id=co) THEN
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF k NOT LIKE 'bank:%' THEN
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
    PERFORM FROM public.accounts WHERE company_id=co AND id=NEW.account_id FOR UPDATE;
    IF EXISTS(SELECT FROM public.lc_mappings m WHERE m.company_id=co
      AND m.account_id=NEW.account_id AND m.key LIKE 'bank:%') THEN RAISE EXCEPTION 'LC_BANK_OCCUPIED'; END IF;
    RETURN NEW;
  END IF;
  IF public.fiscal_dossier_staff(co,'CONTADOR') IS NOT TRUE THEN RAISE EXCEPTION 'LC_BANK_STAFF'; END IF;
  SELECT l.* INTO link FROM public.lc_links l JOIN public.companies c ON c.id=l.company_id
    WHERE l.company_id=co AND l.active AND l.revoked_at IS NULL
      AND upper(trim(c.rfc))=l.rfc AND c.librecarga_enabled FOR UPDATE OF l;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_NOT_CONNECTED'; END IF;
  IF EXISTS(SELECT FROM public.erp27_bank_evidence e WHERE e.company_id=co AND e.version=1
      AND 'bank:'||(e.payload->>'bankId')=k AND (TG_OP='DELETE' OR e.account_id IS DISTINCT FROM NEW.account_id))
    THEN RAISE EXCEPTION 'LC_BANK_IN_USE'; END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;

  SELECT a->>'currency' INTO currency_code FROM public.erp27_bank_catalogs c,
    LATERAL jsonb_array_elements(c.accounts) a
    WHERE c.company_id=co AND c.org_id=link.org_id AND 'bank:'||(a->>'bankId')=k
      AND NOT EXISTS(SELECT FROM jsonb_array_elements(c.accounts) b WHERE a->>'bankId'<>b->>'bankId'
       AND a->>'bank'=b->>'bank' AND a->>'currency'=b->>'currency' AND a->>'last4'=b->>'last4');
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_BANK_CATALOG'; END IF;
  PERFORM FROM public.accounts a WHERE a.id=NEW.account_id AND a.company_id=co
    AND a.currency=currency_code AND a.type='ACTIVO' AND a.is_affectable AND a.code ~ '^102([.-]|$)' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_BANK_ACCOUNT'; END IF;
  IF EXISTS(SELECT FROM public.lc_mappings m WHERE m.company_id=co
    AND m.account_id=NEW.account_id AND m.key<>k) THEN RAISE EXCEPTION 'LC_BANK_OCCUPIED'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.erp27_bank_mapping_guard() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER erp27_bank_mapping_guard BEFORE INSERT OR UPDATE OR DELETE ON public.lc_mappings
  FOR EACH ROW EXECUTE FUNCTION public.erp27_bank_mapping_guard();
NOTIFY pgrst,'reload schema';
