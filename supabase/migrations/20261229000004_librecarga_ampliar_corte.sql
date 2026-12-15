CREATE OR REPLACE FUNCTION public.lc_connect(p_code text,p_org uuid,p_rfc text,p_cutoff date,p_hash text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  company text;
  previous public.lc_links;
BEGIN
  IF p_hash !~ '^[0-9a-f]{64}$' OR p_rfc !~ '^[A-ZÑ&]{3,4}[0-9]{6}[0-9A-Z]{3}$' THEN RAISE EXCEPTION 'LC_BAD_LINK'; END IF;
  SELECT company_id INTO company FROM public.lc_links
    WHERE org_id=p_org AND token_hash=p_hash AND rfc=p_rfc AND cutoff=p_cutoff AND active;
  IF FOUND THEN RETURN company; END IF;
  IF EXISTS (SELECT FROM public.lc_links WHERE token_hash=p_hash AND active) THEN
    RAISE EXCEPTION 'LC_CUTOFF_MISMATCH';
  END IF;
  DELETE FROM public.lc_codes WHERE code_hash=encode(sha256(convert_to(p_code,'UTF8')),'hex')
    AND expires_at>clock_timestamp() RETURNING company_id INTO company;
  IF company IS NULL OR NOT EXISTS(SELECT FROM public.companies WHERE id=company AND upper(trim(rfc))=p_rfc) THEN
    RAISE EXCEPTION 'LC_INVALID_CODE_OR_RFC';
  END IF;
  -- El bloqueo coincide con el del receptor y la aprobación contable.
  PERFORM 1 FROM public.companies WHERE id=company FOR SHARE;
  SELECT * INTO previous FROM public.lc_links WHERE company_id=company FOR UPDATE;
  IF FOUND THEN
    IF previous.active OR previous.org_id<>p_org OR previous.rfc<>p_rfc THEN
      RAISE EXCEPTION 'LC_ALREADY_CONNECTED';
    END IF;
    IF previous.cutoff<p_cutoff THEN RAISE EXCEPTION 'LC_CUTOFF_MISMATCH'; END IF;
    IF previous.cutoff>p_cutoff AND EXISTS (
      SELECT FROM public.lc_proposals e WHERE e.company_id=company
        AND (e.data->>'opening'='true' OR e.source LIKE 'opening:%')
        AND (e.status IN ('approved','linked') OR e.poliza_id IS NOT NULL)
    ) THEN RAISE EXCEPTION 'LC_OPENING_LOCKED'; END IF;
  END IF;
  INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash)
    VALUES(company,p_org,p_rfc,p_cutoff,p_hash)
  ON CONFLICT(company_id) DO UPDATE SET token_hash=p_hash,cutoff=p_cutoff,active=true,revoked_at=null,linked_at=now()
    WHERE NOT lc_links.active AND lc_links.org_id=p_org AND lc_links.rfc=p_rfc AND lc_links.cutoff>=p_cutoff;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_ALREADY_CONNECTED'; END IF;
  INSERT INTO public.lc_changes(company_id,status) VALUES(company,'connected');
  RETURN company;
END $$;
NOTIFY pgrst,'reload schema';
