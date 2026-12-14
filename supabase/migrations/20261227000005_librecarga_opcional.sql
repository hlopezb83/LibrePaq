-- El listado habitual de empresas ya incluye esta columna, sin otra petición al entrar.
ALTER TABLE public.companies ADD COLUMN librecarga_enabled boolean NOT NULL DEFAULT false;

-- No convertir vínculos de una instalación previa en autorizaciones implícitas.
-- Se conservan las pólizas, la bitácora, las equivalencias y los documentos históricos.
DELETE FROM public.lc_codes;
WITH stopped AS (
  UPDATE public.lc_links SET active=false, revoked_at=now() WHERE active RETURNING company_id
)
INSERT INTO public.lc_changes(company_id,status) SELECT company_id,'disabled' FROM stopped;

CREATE FUNCTION public.lc_set_enabled(p_company text,p_enabled boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  previous boolean;
BEGIN
  IF p_enabled IS NULL OR auth.uid() IS NULL OR NOT public.has_company_role(p_company,'SOCIO')
    THEN RAISE EXCEPTION 'LC_FORBIDDEN'; END IF;
  SELECT librecarga_enabled INTO previous FROM public.companies WHERE id=p_company FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_FORBIDDEN'; END IF;
  IF previous=p_enabled THEN RETURN previous; END IF;
  IF NOT p_enabled THEN PERFORM public.lc_revoke(p_company); END IF;
  UPDATE public.companies SET librecarga_enabled=p_enabled WHERE id=p_company;
  INSERT INTO public.lc_changes(company_id,status)
    VALUES (p_company,CASE WHEN p_enabled THEN 'enabled' ELSE 'disabled' END);
  RETURN p_enabled;
END $$;
REVOKE ALL ON FUNCTION public.lc_set_enabled(text,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.lc_set_enabled(text,boolean) TO authenticated;

-- Un PATCH general de empresa, una importación o un respaldo no pueden habilitar el puente.
CREATE FUNCTION public.lc_guard_setting() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.librecarga_enabled THEN RAISE EXCEPTION 'LC_USE_SETTINGS'; END IF;
  ELSIF NEW.librecarga_enabled IS DISTINCT FROM OLD.librecarga_enabled AND (
    current_user<>pg_get_userbyid((SELECT proowner FROM pg_proc WHERE oid='public.lc_set_enabled(text,boolean)'::regprocedure))
    OR auth.uid() IS NULL OR NOT public.has_company_role(OLD.id,'SOCIO')
  ) THEN RAISE EXCEPTION 'LC_USE_SETTINGS';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.lc_guard_setting() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER lc_setting_guard BEFORE INSERT OR UPDATE OF librecarga_enabled ON public.companies
  FOR EACH ROW EXECUTE FUNCTION public.lc_guard_setting();

-- Bloquear la empresa también durante el alta del código y la vinculación.
-- La recepción, la aprobación y la API privada ya exigen el vínculo activo.
CREATE FUNCTION public.lc_require_enabled() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM 1 FROM public.companies WHERE id=NEW.company_id AND librecarga_enabled FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_DISABLED'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.lc_require_enabled() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER lc_code_enabled BEFORE INSERT OR UPDATE ON public.lc_codes
  FOR EACH ROW EXECUTE FUNCTION public.lc_require_enabled();
CREATE TRIGGER lc_link_enabled BEFORE INSERT OR UPDATE ON public.lc_links
  FOR EACH ROW WHEN (NEW.active) EXECUTE FUNCTION public.lc_require_enabled();

-- Las políticas originales conservan sus restricciones por rol. Sólo se añade
-- el requisito de activación. Los originales ya contabilizados siguen en la Bóveda.
DO $policies$
DECLARE
  relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['lc_links','lc_proposals','lc_changes','lc_mappings','lc_shipments','lc_foreign_currency']
  LOOP
    EXECUTE format('CREATE POLICY lc_company_enabled ON public.%I AS RESTRICTIVE FOR ALL TO authenticated
      USING (EXISTS (SELECT FROM public.companies c WHERE c.id=%I.company_id AND c.librecarga_enabled))',
      relation,relation);
  END LOOP;
END $policies$;
NOTIFY pgrst,'reload schema';
