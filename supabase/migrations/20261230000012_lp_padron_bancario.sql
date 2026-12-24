-- Opt-in por empresa. Una acreditación preparada por sí sola no activa las guardas.
CREATE TABLE public.bank_registry_settings (
  company_id text PRIMARY KEY REFERENCES public.companies(id) ON DELETE CASCADE,
  active boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 0 CHECK (version>=0)
);
CREATE TABLE public.bank_registry_entries (
  company_id text NOT NULL REFERENCES public.bank_registry_settings(company_id) ON DELETE CASCADE,
  account_id text NOT NULL REFERENCES public.accounts(id),
  bank text NOT NULL,
  last4 text NOT NULL CHECK (last4 ~ '^[0-9]{4}$'),
  currency text NOT NULL CHECK (currency IN ('MXN','USD')),
  bank_id uuid,
  valid_from date NOT NULL CHECK (isfinite(valid_from)),
  valid_to date CHECK (isfinite(valid_to) AND valid_to>=valid_from),
  suspended boolean NOT NULL DEFAULT false,
  PRIMARY KEY (company_id,account_id),
  UNIQUE (company_id,bank_id)
);
-- No atribuir a dos auxiliares una misma identidad enmascarada, ni siquiera al suspender uno.
CREATE UNIQUE INDEX bank_registry_identity ON public.bank_registry_entries
  (company_id,upper(bank),last4,currency);
CREATE TABLE public.bank_registry_history (
  company_id text NOT NULL REFERENCES public.bank_registry_settings(company_id) ON DELETE CASCADE,
  version integer NOT NULL,
  actor uuid NOT NULL,
  decided_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  action text NOT NULL CHECK (action IN ('activate','accredit','suspend')),
  reason text NOT NULL CHECK (length(reason) BETWEEN 8 AND 300),
  account_id text,
  previous_entry jsonb,
  next_entry jsonb,
  PRIMARY KEY (company_id,version)
);
ALTER TABLE public.bank_registry_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bank_registry_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bank_registry_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.bank_registry_settings,public.bank_registry_entries,public.bank_registry_history
  FROM PUBLIC,anon,authenticated,service_role,authenticator;

CREATE FUNCTION public.bank_registry_active(p_company text) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT EXISTS(SELECT FROM public.bank_registry_settings WHERE company_id=p_company AND active)
$$;

-- La configuración y una captura concurrente se ordenan aun si no había fila al activar.
CREATE FUNCTION public.bank_registry_guard_active(p_company text) RETURNS boolean
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  PERFORM pg_advisory_xact_lock_shared(hashtextextended('bank_registry:'||p_company,0));
  RETURN public.bank_registry_active(p_company);
END $$;

CREATE FUNCTION public.bank_registry_is_bank(p_account public.accounts) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
  WITH RECURSIVE path(code,sat,parent) AS (
    SELECT p_account.code,p_account.sat_group_code,p_account.parent_code
    UNION
    SELECT a.code,a.sat_group_code,a.parent_code FROM path p JOIN public.accounts a
      ON a.company_id=p_account.company_id AND a.code=p.parent
  )
  SELECT EXISTS(SELECT FROM path WHERE btrim(code) ~ '^102([.-]|$)'
    OR btrim(sat) ~ '^102([.-]|$)' OR btrim(parent) ~ '^102([.-]|$)')
$$;
CREATE FUNCTION public.bank_registry_generic(p_code text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT btrim(p_code) ~ '^102[.-]01[.-]00[12]$'
$$;

-- Un despacho ya registrado sigue sujeto a su acreditación, incluso durante una revocación.
-- Un contador independiente de LibrePaq no necesita un vínculo de LibreCarga.
CREATE FUNCTION public.bank_registry_manager(p_company text) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT public.lc_customer_actor() IS TRUE AND public.has_company_role(p_company,'CONTADOR') IS TRUE
    AND EXISTS(SELECT FROM public.user_profiles u WHERE u.id=auth.uid()::text AND u.status='ACTIVO')
    AND (public.fiscal_dossier_staff(p_company,'CONTADOR') IS TRUE OR NOT EXISTS (
      SELECT FROM public.companies c JOIN public.fiscal_firms f ON f.workspace_id=c.organization_id
      WHERE c.id=p_company))
$$;

CREATE FUNCTION public.bank_registry_sources(p_company text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT coalesce((
    SELECT b.accounts FROM public.erp27_bank_catalogs b
    JOIN public.lc_links l ON l.company_id=b.company_id AND b.org_id=l.org_id
    JOIN public.companies c ON c.id=b.company_id
    WHERE b.company_id=p_company AND c.librecarga_enabled AND upper(trim(c.rfc))=l.rfc
      AND l.active AND l.revoked_at IS NULL AND NOT l.receive_suspended AND NOT l.source_suspended
      AND EXISTS(SELECT FROM public.erp27_pilot WHERE company_id=p_company)
      AND public.fiscal_dossier_staff(p_company,'CONTADOR') IS TRUE
  ),'[]'::jsonb)
$$;

CREATE FUNCTION public.bank_registry_snapshot(p_company text,p_manage boolean) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT jsonb_build_object(
    'version',coalesce((SELECT version FROM public.bank_registry_settings WHERE company_id=p_company),0),
    'active',public.bank_registry_active(p_company),'canManage',p_manage,
    'sources',CASE WHEN p_manage THEN public.bank_registry_sources(p_company) ELSE '[]'::jsonb END,
    'accounts',coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'accountId',a.id,'code',a.code,'name',a.name,'currency',a.currency,
        'generic',public.bank_registry_generic(a.code),
        'status',CASE WHEN e.account_id IS NULL THEN 'unverified'
                      WHEN e.suspended THEN 'suspended' ELSE 'accredited' END,
        'bank',e.bank,'last4',e.last4,'bankId',e.bank_id,
        'validFrom',e.valid_from,'validTo',e.valid_to
      ) ORDER BY a.code,a.id)
      FROM public.accounts a LEFT JOIN public.bank_registry_entries e
        ON e.company_id=a.company_id AND e.account_id=a.id
      WHERE a.company_id=p_company AND a.is_affectable AND public.bank_registry_is_bank(a)
    ),'[]'::jsonb))
$$;

REVOKE ALL ON FUNCTION public.bank_registry_active(text),public.bank_registry_guard_active(text),
  public.bank_registry_is_bank(public.accounts),public.bank_registry_generic(text),
  public.bank_registry_manager(text),public.bank_registry_sources(text),public.bank_registry_snapshot(text,boolean)
  FROM PUBLIC,anon,authenticated,service_role,authenticator;
