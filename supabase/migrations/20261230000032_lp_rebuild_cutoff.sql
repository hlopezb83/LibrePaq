-- Completa los controles del diario una vez instalada la continuidad anual.
-- Una apertura posterior no admite altas tardías en el año que la generó.
CREATE OR REPLACE FUNCTION public.rebuild_sealed_documents() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP<>'INSERT' AND EXISTS(SELECT FROM public.rebuild_next_origin(
      OLD.company_id,extract(year FROM public.rebuild_doc_day(OLD))::int+1)) THEN
    RAISE EXCEPTION 'El ejercicio de origen ya está cerrado.' USING ERRCODE='55000';
 END IF;
 IF TG_OP<>'DELETE' AND EXISTS(SELECT FROM public.rebuild_next_origin(
      NEW.company_id,extract(year FROM public.rebuild_doc_day(NEW))::int+1)) THEN
    RAISE EXCEPTION 'El ejercicio de destino ya está cerrado.' USING ERRCODE='55000';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;

-- El total del comprobante de pagos suele ser cero. Su conciliación sigue
-- requiriendo una póliza identificable antes del cierre del ejercicio.
CREATE OR REPLACE FUNCTION public.rebuild_unposted(r public.rebuild_runs) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS(SELECT FROM public.cfdi_documents d WHERE d.company_id=r.company_id
   AND extract(year FROM public.rebuild_doc_day(d))=r.fiscal_year AND d.tipo_comprobante<>'T'
   AND (d.total>0 OR d.tipo_comprobante='P')
   AND NOT EXISTS(SELECT FROM public.rebuild_post_events e WHERE e.run_id=r.id AND e.step='approve'
     AND e.detail#>>'{source,id}'=d.id AND e.detail#>>'{source,uuid}'=d.uuid)
   AND NOT EXISTS(SELECT FROM public.polizas j WHERE j.company_id=d.company_id AND j.ejercicio=r.fiscal_year
      AND j.review_status='APROBADA' AND (j.id=d.poliza_id OR upper(j.cfdi_uuid)=upper(d.uuid)
      OR EXISTS(SELECT FROM public.poliza_movements m WHERE m.poliza_id=j.id AND upper(m.cfdi_uuid)=upper(d.uuid)))))
$$;

-- Los dos auxiliares automáticos de IVA pendiente de esta versión se destinan
-- al 16 %. Si hay tasas mixtas u otro desglose, no sumar todo en ese auxiliar.
ALTER FUNCTION public.rebuild_doc_exclusion(public.cfdi_documents,public.rebuild_runs)
 RENAME TO rebuild_doc_exclusion_base;
CREATE FUNCTION public.rebuild_doc_exclusion(d public.cfdi_documents,r public.rebuild_runs) RETURNS text
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE prior text:=public.rebuild_doc_exclusion_base(d,r);
BEGIN
 IF prior IS NOT NULL THEN RETURN prior; END IF;
 IF coalesce(d.iva_8,0)<>0 OR coalesce(d.base_iva_8,0)<>0 OR
    (coalesce(d.iva_trasladado,0)>0 AND (d.is_foreign_no_cfdi OR
     coalesce(d.iva_16,0) NOT IN (0,d.iva_trasladado) OR
     coalesce(d.base_iva_16,0) NOT IN (0,d.subtotal-coalesce(d.descuento,0)) OR
     d.iva_trasladado<>round((d.subtotal-coalesce(d.descuento,0))*0.16,2))) THEN
    RETURN 'Verifica por separado las tasas y bases de IVA antes de contabilizar.';
 END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.rebuild_sealed_documents(),public.rebuild_unposted(public.rebuild_runs),
 public.rebuild_doc_exclusion_base(public.cfdi_documents,public.rebuild_runs),
 public.rebuild_doc_exclusion(public.cfdi_documents,public.rebuild_runs) FROM PUBLIC,anon,authenticated,service_role;
