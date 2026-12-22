-- Almacenes de compatibilidad. No crear identidades o invitaciones, ni completar historia con datos actuales.
DO $$
DECLARE
  cnt integer;
BEGIN
  SELECT count(*) INTO cnt FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind='r'
    AND relname IN ('organization_members','organization_invitations','audit_logs','tax_parameters_history');
  IF cnt=0 THEN
    CREATE TABLE public.audit_logs (
      id text DEFAULT ('aud_'::text || replace((gen_random_uuid())::text, '-'::text, ''::text)) NOT NULL,
      company_id text,
      organization_id text,
      actor_user_id text,
      actor_email text,
      actor_role text,
      action text NOT NULL,
      entity_type text NOT NULL,
      entity_id text,
      summary text NOT NULL,
      before_json jsonb,
      after_json jsonb,
      created_at timestamp with time zone DEFAULT now() NOT NULL);
    CREATE TABLE public.organization_invitations (
      id text NOT NULL,
      organization_id text NOT NULL,
      email text NOT NULL,
      role text NOT NULL,
      token text NOT NULL,
      invited_by text,
      status text DEFAULT 'PENDING'::text NOT NULL,
      expires_at timestamp with time zone NOT NULL,
      created_at timestamp with time zone DEFAULT now() NOT NULL);
    CREATE TABLE public.organization_members (
      id text NOT NULL,
      organization_id text NOT NULL,
      user_id text,
      email text NOT NULL,
      full_name text DEFAULT ''::text NOT NULL,
      role text NOT NULL,
      status text DEFAULT 'ACTIVE'::text NOT NULL,
      invited_by text,
      created_at timestamp with time zone DEFAULT now() NOT NULL);
    CREATE TABLE public.tax_parameters_history (
      company_id text NOT NULL,
      ejercicio integer NOT NULL,
      periodo integer NOT NULL,
      coeficiente_utilidad numeric(10,6) DEFAULT 0 NOT NULL,
      perdidas_fiscales_pendientes numeric(14,2) DEFAULT 0 NOT NULL,
      pagos_provisionales_anteriores numeric(14,2) DEFAULT 0 NOT NULL,
      saldo_favor_iva_anterior numeric(14,2) DEFAULT 0 NOT NULL,
      tipo_cambio_dof_cierre numeric(10,4) DEFAULT 0 NOT NULL,
      updated_at timestamp with time zone DEFAULT now() NOT NULL);
    ALTER TABLE public.audit_logs ADD CONSTRAINT audit_logs_pkey PRIMARY KEY (id);
    ALTER TABLE public.organization_invitations ADD CONSTRAINT organization_invitations_pkey PRIMARY KEY (id);
    ALTER TABLE public.organization_invitations ADD CONSTRAINT organization_invitations_role_check CHECK ((role = ANY (ARRAY['SOCIO'::text, 'CONTADOR'::text, 'AUXILIAR'::text, 'CLIENTE_LECTURA'::text])));
    ALTER TABLE public.organization_invitations ADD CONSTRAINT organization_invitations_status_check CHECK ((status = ANY (ARRAY['PENDING'::text, 'ACCEPTED'::text, 'REVOKED'::text, 'EXPIRED'::text])));
    ALTER TABLE public.organization_invitations ADD CONSTRAINT organization_invitations_token_key UNIQUE (token);
    ALTER TABLE public.organization_members ADD CONSTRAINT organization_members_organization_id_email_key UNIQUE (organization_id, email);
    ALTER TABLE public.organization_members ADD CONSTRAINT organization_members_pkey PRIMARY KEY (id);
    ALTER TABLE public.organization_members ADD CONSTRAINT organization_members_role_check CHECK ((role = ANY (ARRAY['SOCIO'::text, 'CONTADOR'::text, 'AUXILIAR'::text, 'CLIENTE_LECTURA'::text])));
    ALTER TABLE public.organization_members ADD CONSTRAINT organization_members_status_check CHECK ((status = ANY (ARRAY['ACTIVE'::text, 'SUSPENDED'::text])));
    ALTER TABLE public.tax_parameters_history ADD CONSTRAINT tax_parameters_history_periodo_check CHECK (((periodo >= 1) AND (periodo <= 13)));
    ALTER TABLE public.tax_parameters_history ADD CONSTRAINT tax_parameters_history_pkey PRIMARY KEY (company_id, ejercicio, periodo);
    CREATE INDEX idx_audit_logs_company ON public.audit_logs USING btree (company_id, created_at DESC);
    CREATE INDEX idx_org_members_org_email ON public.organization_members USING btree (organization_id, lower(email));
    CREATE INDEX idx_org_members_user ON public.organization_members USING btree (user_id);
    CREATE INDEX idx_organization_invitations_organization_id ON public.organization_invitations USING btree (organization_id);
    ALTER TABLE public.organization_invitations ADD CONSTRAINT organization_invitations_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON DELETE CASCADE;
    ALTER TABLE public.organization_members ADD CONSTRAINT organization_members_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON DELETE CASCADE;
    ALTER TABLE public.tax_parameters_history ADD CONSTRAINT tax_parameters_history_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;
    ALTER TABLE public.organization_invitations ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.organization_members ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.tax_parameters_history ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON public.organization_members,public.organization_invitations,public.audit_logs,
      public.tax_parameters_history FROM PUBLIC,anon,authenticated;
    GRANT SELECT ON public.audit_logs,public.tax_parameters_history TO authenticated;
  ELSIF cnt<>4 OR EXISTS (SELECT FROM pg_class WHERE relnamespace='public'::regnamespace
    AND relname IN ('organization_members','organization_invitations','audit_logs','tax_parameters_history')
    AND NOT relrowsecurity) THEN
    RAISE EXCEPTION 'Esquema parcial o sin seguridad de fila en historial';
  END IF;
END $$;

-- Limitar el detalle histórico al personal contable activo con acceso efectivo.
CREATE POLICY erp_audit_read ON public.audit_logs FOR SELECT TO authenticated
  USING (public.lc_customer_actor() AND public.has_company_role(company_id,'CONTADOR'));
CREATE POLICY erp_history_read ON public.tax_parameters_history FOR SELECT TO authenticated
  USING (public.lc_customer_actor() AND public.has_company_role(company_id,'CONTADOR'));
CREATE POLICY erp_audit_company ON public.audit_logs AS RESTRICTIVE FOR SELECT TO authenticated
  USING (public.is_platform_superadmin() OR (public.lc_customer_actor() AND public.has_company_role(company_id,'CONTADOR')));
CREATE POLICY erp_history_company ON public.tax_parameters_history AS RESTRICTIVE FOR ALL TO authenticated
  USING (public.lc_customer_actor() AND public.has_company_role(company_id,'CONTADOR'))
  WITH CHECK (public.lc_customer_actor() AND public.has_company_role(company_id,'CONTADOR'));
REVOKE INSERT,UPDATE,DELETE,TRUNCATE ON public.audit_logs FROM anon,authenticated;

-- Identidad de auditoría desde el contexto autenticado. Nunca suponer que un miembro es propietario.
CREATE OR REPLACE FUNCTION public.fn_audit_log_row() RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER SET search_path='' AS $$
DECLARE
  payload jsonb := CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
  company text := CASE WHEN TG_TABLE_NAME='companies' THEN payload->>'id' ELSE payload->>'company_id' END;
  org text := payload->>'organization_id';
  actor text := auth.uid()::text;
  role_name text;
  entity text := coalesce(payload->>'id',company);
  exclude_keys text[] := ARRAY['xml_raw','key_base64','private_key_pem','cer_base64','token','password'];
BEGIN
  IF company IS NOT NULL AND org IS NULL THEN
    SELECT organization_id INTO org FROM public.companies WHERE id=company;
  END IF;
  role_name:=CASE WHEN actor IS NULL THEN NULL
    WHEN public.is_platform_superadmin() THEN 'SUPERADMIN'
    WHEN (TG_TABLE_NAME='companies' AND payload->>'user_id'=actor)
      OR EXISTS (SELECT FROM public.companies WHERE id=company AND user_id=actor) THEN 'OWNER'
    WHEN public.get_platform_role()<>'NONE' THEN public.get_platform_role()
    WHEN public.has_company_role(company,'SOCIO') THEN 'SOCIO'
    WHEN public.has_company_role(company,'CONTADOR') THEN 'CONTADOR'
    WHEN public.has_company_role(company,'AUXILIAR') THEN 'AUXILIAR'
    WHEN public.has_company_role(company,'CLIENTE_LECTURA') THEN 'CLIENTE_LECTURA' END;
  INSERT INTO public.audit_logs(company_id,organization_id,actor_user_id,actor_email,actor_role,action,
    entity_type,entity_id,summary,before_json,after_json)
  VALUES (company,org,actor,nullif(lower(auth.jwt()->>'email'),''),role_name,TG_OP,TG_TABLE_NAME,entity,
    format('%s en %s (%s)',TG_OP,TG_TABLE_NAME,coalesce(entity,'registro')),
    CASE WHEN TG_OP<>'INSERT' THEN to_jsonb(OLD)-exclude_keys END,
    CASE WHEN TG_OP<>'DELETE' THEN to_jsonb(NEW)-exclude_keys END);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.fn_audit_log_row() FROM PUBLIC,anon,authenticated,service_role;

DO $$
DECLARE
  tbl text;
  name text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['companies','accounts','polizas','cfdi_documents','period_locks',
                            'tax_parameters','organization_members'] LOOP
    name:='trg_audit_'||tbl;
    IF NOT EXISTS(SELECT FROM pg_trigger WHERE tgrelid=to_regclass('public.'||tbl) AND tgname=name) THEN
      EXECUTE format('CREATE TRIGGER %I AFTER INSERT OR DELETE OR UPDATE ON public.%I
        FOR EACH ROW EXECUTE FUNCTION public.fn_audit_log_row()',name,tbl);
    ELSIF NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid=to_regclass('public.'||tbl) AND tgname=name
      AND tgfoid='public.fn_audit_log_row()'::regprocedure AND tgenabled IN ('O','A') AND tgtype=29) THEN
      RAISE EXCEPTION 'Disparador de auditoría inesperado en %',tbl;
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.enforce_poliza_movements_double_entry()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_poliza_id TEXT;
  v_count INTEGER;
  v_total_cargo NUMERIC;
  v_total_abono NUMERIC;
BEGIN
  v_poliza_id := COALESCE(NEW.poliza_id, OLD.poliza_id);
  IF v_poliza_id IS NULL THEN
    RETURN NULL;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.polizas WHERE id = v_poliza_id) THEN
    RETURN NULL;
  END IF;

  SELECT COUNT(*), COALESCE(SUM(cargo), 0), COALESCE(SUM(abono), 0)
  INTO v_count, v_total_cargo, v_total_abono
  FROM public.poliza_movements
  WHERE poliza_id = v_poliza_id;

  IF v_count = 0 THEN
    RETURN NULL;
  END IF;

  IF v_count < 2 THEN
    RAISE EXCEPTION 'DOUBLE_ENTRY_VIOLATION: La póliza % requiere al menos 2 movimientos (actual: %).', v_poliza_id, v_count;
  END IF;

  IF v_total_cargo <= 0 THEN
    RAISE EXCEPTION 'ZERO_POLIZA_TOTAL: El total de la póliza % debe ser mayor a $0.00.', v_poliza_id;
  END IF;

  IF ABS(v_total_cargo - v_total_abono) >= 0.01 THEN
    RAISE EXCEPTION 'UNBALANCED_POLIZA: Póliza % descuadrada (Cargos %, Abonos %).', v_poliza_id, v_total_cargo, v_total_abono;
  END IF;

  RETURN NULL;
END;
$function$
;
REVOKE ALL ON FUNCTION public.enforce_poliza_movements_double_entry() FROM PUBLIC,anon,authenticated,service_role;
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid='public.poliza_movements'::regclass
    AND tgname='trg_enforce_poliza_movements_double_entry') THEN
    CREATE CONSTRAINT TRIGGER trg_enforce_poliza_movements_double_entry
    AFTER INSERT OR DELETE OR UPDATE ON public.poliza_movements DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION public.enforce_poliza_movements_double_entry();
  END IF;
  IF (SELECT count(*) FROM pg_trigger WHERE tgrelid='public.poliza_movements'::regclass
      AND tgname IN ('trg_enforce_poliza_balanced','trg_enforce_poliza_movements_double_entry')
      AND tgdeferrable AND tginitdeferred AND tgenabled IN ('O','A') AND tgtype=29
      AND tgfoid=to_regprocedure('public.'||substr(tgname,5)||'()'))<>2 THEN
    RAISE EXCEPTION 'Falta un control de partida doble';
  END IF;
END $$;
