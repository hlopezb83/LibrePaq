-- El cliente actual usa membresías de despacho. Conservar las antiguas y sus
-- funciones con propietario, pero no conceder escritura directa vía la API.
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['organization_invitations','organization_members','audit_logs','tax_parameters_history'] LOOP
    IF NOT EXISTS (SELECT FROM pg_class WHERE oid=to_regclass('public.'||tbl)
                    AND relkind='r' AND relrowsecurity) THEN
      RAISE EXCEPTION 'Falta tabla con RLS en historial %',tbl;
    END IF;
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated',tbl);
  END LOOP;
END $$;
GRANT SELECT ON public.audit_logs,public.tax_parameters_history TO authenticated;

-- No asignar un estado a las filas históricas. La validación exige correspondencia explícita.
DO $$
BEGIN
  IF EXISTS (SELECT FROM public.sat_efos_69b WHERE status IS NULL OR status IS DISTINCT FROM
    CASE situacion WHEN 'PRESUNTO' THEN 'PRESUNTO_EFOS' WHEN 'DEFINITIVO' THEN 'DEFINITIVO_EFOS'
      WHEN 'DESVIRTUADO' THEN 'DESVIRTUADO' WHEN 'FAVORABLE' THEN 'LIMPIO' END) THEN
    RAISE EXCEPTION 'Hay estados 69-B sin conciliar. Revisar sin reclasificarlos automáticamente';
  END IF;
  ALTER TABLE public.sat_efos_69b ALTER COLUMN status SET NOT NULL, ALTER COLUMN situacion DROP DEFAULT;
  ALTER TABLE public.sat_efos_69b VALIDATE CONSTRAINT sat_efos_69b_situacion_check;
  ALTER TABLE public.companies VALIDATE CONSTRAINT companies_organization_id_fkey;
  ALTER TABLE public.cfdi_documents VALIDATE CONSTRAINT fk_cfdi_documents_poliza;
  ALTER TABLE public.poliza_movements VALIDATE CONSTRAINT chk_poliza_movements_nonneg_xor;
END $$;
