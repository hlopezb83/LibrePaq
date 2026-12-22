-- Ensayo de actualización. Si el catálogo o los datos no admiten el contrato,
-- cancelar la transacción completa antes de intentar rellenar o redondear históricos.
DO $$
DECLARE signature text;
BEGIN
  PERFORM set_config('search_path','public',true);
  SELECT (SELECT md5(string_agg(jsonb_build_array(c.relname,a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull,pg_get_expr(d.adbin,d.adrelid))::text,E'\n' ORDER BY c.relname COLLATE "C",a.attname COLLATE "C"))
  FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid
  LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum
  WHERE c.relnamespace='public'::regnamespace AND a.attnum>0 AND NOT a.attisdropped
    AND c.relname IN ('user_profiles','third_parties','poliza_pedimentos','fiel_credentials')) INTO signature;
  IF signature IS NULL OR signature NOT IN ('f946b1a236c326751cd2e0a9d58f2f70','4212c19981c78533de2659d9bc863629') THEN
    RAISE EXCEPTION 'Catálogo fiscal sin revisar';
  END IF;
  IF EXISTS (SELECT FROM public.user_profiles WHERE email IS NULL OR status IS NULL
             OR created_at IS NULL OR is_superadmin IS NULL) THEN
    RAISE EXCEPTION 'Revisar perfiles incompletos sin activarlos ni asignarles un rol';
  END IF;
  IF EXISTS (SELECT FROM public.poliza_pedimentos WHERE ejercicio IS NULL OR nullif(trim(num_pedimento),'') IS NULL
    OR nullif(trim(aduana),'') IS NULL OR nullif(trim(patente),'') IS NULL OR nullif(trim(fecha_pedimento),'') IS NULL
    OR nullif(trim(moneda),'') IS NULL OR nullif(trim(pais_origen),'') IS NULL
    OR tipo_cambio IS NULL OR tipo_cambio<=0 OR tipo_cambio>=100000000 OR tipo_cambio<>round(tipo_cambio,6)) THEN
    RAISE EXCEPTION 'Revisar datos de importación antes de modificar pedimentos';
  END IF;
  IF EXISTS (SELECT FROM public.third_parties WHERE deductible_pct IS NULL OR deductible_pct NOT BETWEEN 0 AND 100
    OR region_fronteriza NOT IN ('NORTE','SUR') OR tipo_operacion_diot NOT IN ('02','03','06','07','08','85','87')) THEN
    RAISE EXCEPTION 'Hay terceros con datos fiscales sin conciliar';
  END IF;
  IF signature='f946b1a236c326751cd2e0a9d58f2f70' THEN
    ALTER TABLE public.third_parties ALTER COLUMN deductible_pct TYPE numeric;
  ELSE
    ALTER TABLE public.poliza_pedimentos ALTER COLUMN tipo_cambio TYPE numeric(14,6);
    ALTER TABLE public.third_parties
      ADD CONSTRAINT chk_third_parties_region_fronteriza CHECK (region_fronteriza IN ('NORTE','SUR')),
      ADD CONSTRAINT chk_third_parties_tipo_operacion_diot CHECK (tipo_operacion_diot IN ('02','03','06','07','08','85','87'));
  END IF;
END $$;

ALTER TABLE public.user_profiles ALTER COLUMN email SET NOT NULL, ALTER COLUMN status SET NOT NULL,
  ALTER COLUMN created_at SET NOT NULL, ALTER COLUMN is_superadmin SET NOT NULL;
-- No inferir ni reescribir el material de e.firma histórico. La sincronización
-- programada puede seguir actualizando su calendario sin sustituir credenciales.
ALTER TABLE public.fiel_credentials ALTER COLUMN encryption_version DROP DEFAULT,
  ALTER COLUMN encryption_version SET NOT NULL;
CREATE FUNCTION public.erp_fiel_storage_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $guard$
BEGIN
  IF NEW.encryption_version IS DISTINCT FROM 'aes-256-gcm-v1'
    OR NEW.has_private_key IS NOT TRUE
    OR coalesce(NEW.private_key_pem,'') !~ '^ENC:v1:[A-Za-z0-9+/]{16}:[A-Za-z0-9+/]+={0,2}$' THEN
    RAISE EXCEPTION 'Revise el formato de la nueva e.firma' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $guard$;
REVOKE ALL ON FUNCTION public.erp_fiel_storage_v1() FROM PUBLIC,anon,authenticated,authenticator,service_role;
CREATE TRIGGER erp_fiel_storage_v1 BEFORE INSERT OR UPDATE OF
  company_id,rfc_titular,nombre_titular,numero_serie,valid_from,valid_to,sha1_fingerprint,
  cer_base64,key_base64,private_key_pem,has_private_key,encryption_version
  ON public.fiel_credentials FOR EACH ROW EXECUTE FUNCTION public.erp_fiel_storage_v1();
ALTER TABLE public.poliza_pedimentos ALTER COLUMN num_pedimento DROP DEFAULT,
  ALTER COLUMN aduana DROP DEFAULT, ALTER COLUMN patente DROP DEFAULT, ALTER COLUMN ejercicio SET NOT NULL,
  ALTER COLUMN fecha_pedimento SET NOT NULL, ALTER COLUMN pais_origen SET NOT NULL, ALTER COLUMN pais_origen DROP DEFAULT,
  ALTER COLUMN moneda SET NOT NULL, ALTER COLUMN moneda DROP DEFAULT, ALTER COLUMN tipo_cambio SET NOT NULL,
  ALTER COLUMN tipo_cambio DROP DEFAULT,
  ADD CONSTRAINT erp_pedimento_completo CHECK (trim(num_pedimento)<>'' AND trim(aduana)<>'' AND trim(patente)<>''
    AND trim(fecha_pedimento)<>'' AND trim(moneda)<>'' AND trim(pais_origen)<>'' AND tipo_cambio>0 AND tipo_cambio<100000000);
ALTER TABLE public.third_parties ALTER COLUMN deductible_pct SET NOT NULL,
  ADD CONSTRAINT erp_tercero_porcentaje CHECK (deductible_pct BETWEEN 0 AND 100);

-- La restauración anterior convertía el porcentaje del tercero a entero y omitía su clasificación.
DO $$
DECLARE
  source text := pg_get_functiondef('public._restore_company_backup_atomic_impl(jsonb)'::regprocedure);
  pct constant text := $q$round(coalesce((tp ->> 'deductiblePct')::numeric, 100))::integer$q$;
  cols constant text := 'id_fiscal, pais, jurisdiccion_fiscal, region_fronteriza, updated_at';
  vals constant text := $q$coalesce(nullif(tp ->> 'updatedAt', '')::timestamptz, pg_catalog.now())$q$;
BEGIN
  IF cardinality(string_to_array(source,pct))<>2 OR cardinality(string_to_array(source,cols))<>2
    OR cardinality(string_to_array(source,vals))<>2 THEN
    RAISE EXCEPTION 'Contrato de restauración de terceros inesperado';
  END IF;
  source:=replace(source,pct,$q$coalesce((tp ->> 'deductiblePct')::numeric, 100)$q$);
  source:=replace(source,cols,cols||', art5_iva_classification');
  source:=replace(source,vals,vals||$q$, nullif(tp ->> 'art5IvaClassification','')$q$);
  EXECUTE source;
END $$;
