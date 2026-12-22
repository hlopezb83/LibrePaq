-- Insertar dentro de cada prueba sintética justo antes de su ROLLBACK.
-- Evitar UUID, sellos temporales e identificadores aleatorios que cambian entre ensayos.
RESET ROLE;
WITH measures AS (
  SELECT 'balanza' metric, jsonb_build_array(p.ejercicio,p.periodo,a.code,
    sum(m.cargo),sum(m.abono),sum(m.cargo-m.abono))::text sample
  FROM public.polizas p JOIN public.poliza_movements m ON m.poliza_id=p.id
    JOIN public.accounts a ON a.id=m.account_id AND a.company_id=p.company_id
  GROUP BY p.company_id,p.ejercicio,p.periodo,a.code
  UNION ALL
  SELECT 'auxiliar',jsonb_build_array(p.ejercicio,p.periodo,p.tipo,a.code,m.cargo,m.abono,
    m.cargo_me,m.abono_me,m.tipo_cambio,m.cfdi_uuid IS NOT NULL)::text
  FROM public.polizas p JOIN public.poliza_movements m ON m.poliza_id=p.id
    JOIN public.accounts a ON a.id=m.account_id AND a.company_id=p.company_id
  UNION ALL
  SELECT 'banco',jsonb_build_array(ejercicio,periodo,sum(cargo_banco),sum(abono_banco),
    sum(abono_banco-cargo_banco),count(matched_movement_id))::text
  FROM public.bank_statement_lines GROUP BY company_id,account_id,ejercicio,periodo
  UNION ALL
  SELECT 'aplicado',jsonb_build_array(match_type,sum(matched_amount),count(*))::text
  FROM public.bank_statement_matches GROUP BY company_id,match_type
  UNION ALL
  SELECT 'cfdi',jsonb_build_array(c.tipo_comprobante,c.direction,c.moneda,c.tipo_cambio,c.total,
    c.iva_trasladado,c.iva_retenido,c.status_sat,c.xml_raw IS NOT NULL,c.poliza_id IS NOT NULL,
    p.company_id=c.company_id,p.ejercicio,p.periodo,upper(c.uuid)=upper(p.cfdi_uuid))::text
  FROM public.cfdi_documents c LEFT JOIN public.polizas p ON p.id=c.poliza_id
)
SELECT 'QA-'||metric,count(*),md5(string_agg(sample,E'\n' ORDER BY sample COLLATE "C"))
FROM measures GROUP BY metric ORDER BY metric;
