-- Los REP y recibos de nómina anteriores a fecha_pago conservan el dato en el XML.
-- La lectura respeta el primer pago del comprobante, igual que la Bóveda.
CREATE OR REPLACE FUNCTION public.cfdi_fecha_candado(
  tipo text, fecha_pago text, fecha timestamptz, xml_raw text
) RETURNS date
LANGUAGE plpgsql STABLE
SET search_path = ''
AS $date$
DECLARE
  recorded text := nullif(btrim(fecha_pago), '');
  content text;
  tag text;
BEGIN
  IF tipo IN ('P','N') THEN
    IF recorded IS NULL AND xml_raw IS NOT NULL THEN
      tag := CASE tipo WHEN 'P' THEN 'Pago' ELSE 'Nomina' END;
      content := regexp_replace(xml_raw, '<!--.*?-->|<!\[CDATA\[.*?\]\]>', '', 'g');
      content := regexp_replace(content, '<(?:[[:alpha:]_][[:alnum:]_.-]*:)?Addenda\M.*$', '', 'i');
      recorded := substring(content FROM
        '(?i)<(?:[[:alpha:]_][[:alnum:]_.-]*:)?' || tag ||
        '\M[^>]*\mFechaPago[[:space:]]*=[[:space:]]*["''][[:space:]]*([0-9]{4}-[0-9]{2}-[0-9]{2})');
    END IF;
    IF recorded ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN
      RETURN left(recorded, 10)::date;
    END IF;
  END IF;
  RETURN CASE WHEN (fecha AT TIME ZONE 'UTC')::time = TIME '00:00:00'
    THEN (fecha AT TIME ZONE 'UTC')::date
    ELSE (fecha AT TIME ZONE 'America/Mexico_City')::date END;
END
$date$;

REVOKE ALL ON FUNCTION public.cfdi_fecha_candado(text, text, timestamptz, text) FROM PUBLIC, anon, authenticated;

-- La función de candados se comparte con otras tablas. Sustituir únicamente las
-- dos expresiones conocidas de CFDI y abortar si la instalación tiene otra versión.
DO $migration$
DECLARE
  source text := replace(pg_get_functiondef('public.enforce_period_lock()'::regprocedure), E'\r\n', E'\n');
  ref text;
  previous text;
  replacement text;
BEGIN
  FOREACH ref IN ARRAY ARRAY['OLD', 'NEW'] LOOP
    previous := format($case$v_eff_date := CASE
        WHEN %1$s.tipo_comprobante IN ('P', 'N')
             AND nullif(trim(coalesce(%1$s.fecha_pago, '')), '') IS NOT NULL
             AND trim(%1$s.fecha_pago) ~ '^\d{4}-\d{2}-\d{2}'
          THEN left(trim(%1$s.fecha_pago), 10)::date
        WHEN (%1$s.fecha AT TIME ZONE 'UTC')::time = TIME '00:00:00'
          THEN (%1$s.fecha AT TIME ZONE 'UTC')::date
        ELSE (%1$s.fecha AT TIME ZONE 'America/Mexico_City')::date
      END;$case$, ref);
    replacement := format('v_eff_date := public.cfdi_fecha_candado(%1$s.tipo_comprobante, %1$s.fecha_pago, %1$s.fecha, %1$s.xml_raw);', ref);
    IF cardinality(string_to_array(source, previous)) <> 2 THEN
      RAISE EXCEPTION 'Definición de enforce_period_lock no reconocida para %. Revisar antes de actualizar.', ref;
    END IF;
    source := replace(source, previous, replacement);
  END LOOP;
  EXECUTE source;
END
$migration$;
