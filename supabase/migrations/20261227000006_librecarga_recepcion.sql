-- Un UUID identifica el comprobante. La baja también requiere la misma fuente
-- contable, su identidad fiscal y confirmación expresa (nunca la papelera).
CREATE FUNCTION public.lc_posted(p_company text,p_poliza text,p_uuid text)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS (
   SELECT FROM public.polizas p
   WHERE p.company_id=p_company AND p.id=p_poliza AND p.review_status='APROBADA'
     AND p.reversed_poliza_id IS NULL AND coalesce(p.system_job_key,'') NOT LIKE 'REVERSE_PARTIAL:%'
     AND NOT EXISTS (
       SELECT FROM public.polizas r WHERE r.company_id=p.company_id AND
         (r.reversed_poliza_id=p.id OR upper(r.system_job_key)='REVERSE_PARTIAL:'||upper(p.id)||':'||upper(p_uuid))
     )
 )
$$;

CREATE FUNCTION public.lc_fiscal_matches(p_kind text,p_source text,p_item jsonb,p_rfc text,d public.cfdi_documents)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 WITH side AS (SELECT p_kind IN ('purchase','purchase_credit') OR p_source LIKE 'supplier:%' AS received)
 SELECT coalesce(
   upper(d.uuid)=upper(p_item->>'uuid') AND NOT coalesce(d.is_foreign_no_cfdi,false)
   AND d.direction=CASE WHEN received THEN 'RECIBIDO' ELSE 'EMITIDO' END
   AND upper(trim(CASE WHEN received THEN d.receptor_rfc ELSE d.emisor_rfc END))=p_rfc
   AND (nullif(trim(p_item->>'rfc'),'') IS NULL OR
     upper(trim(CASE WHEN received THEN d.emisor_rfc ELSE d.receptor_rfc END))=upper(trim(p_item->>'rfc')))
   AND CASE WHEN p_kind='rep' THEN d.tipo_comprobante='P'
            WHEN p_kind LIKE '%credit' THEN d.tipo_comprobante='E'
            ELSE d.tipo_comprobante IN ('I','T') END
   AND public.lc_amount_matches(p_kind,p_item,d.moneda,d.total)
   AND (d.moneda='MXN' OR (NOT coalesce(d.tipo_cambio_invalido,false)
     AND d.tipo_cambio>0 AND abs(d.tipo_cambio-(p_item->>'rate')::numeric)<=0.0001))
   AND ((p_kind='rep' AND received) OR (d.fecha AT TIME ZONE 'UTC')::date=(p_item->>'date')::date)
   AND (p_kind NOT IN ('sale','purchase') OR nullif(p_item->>'method','') IS NULL
        OR upper(trim(p_item->>'method'))=upper(trim(d.metodo_pago)))
   AND (nullif(p_item->>'relatedUuid','') IS NULL OR upper(d.uuid_relacionado)=upper(p_item->>'relatedUuid')
        OR EXISTS (SELECT FROM jsonb_array_elements(coalesce(nullif(d.related_docs,'null'::jsonb),'[]')) x
                    WHERE upper(x->>'idDocumento')=upper(p_item->>'relatedUuid')))
   AND (nullif(trim(d.xml_raw),'') IS NULL OR p_item->>'xml' IS NULL OR trim(d.xml_raw)=trim(p_item->>'xml')),
   false) FROM side
$$;

CREATE FUNCTION public.lc_fiscal_cancellation(p_company text,p_kind text,p_source text,p_item jsonb,
  p_original text,d public.cfdi_documents)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(
   d.company_id=p_company AND d.poliza_id IS NOT DISTINCT FROM p_original
   AND p_item->>'state'='cancelled' AND nullif(p_item->>'issue','') IS NULL
   AND (d.status_sat='CANCELADO' OR (
     p_item->'fiscalCancellationConfirmed'='true'::jsonb
     AND (p_item->>'cancelledOn')::date >= (p_item->>'date')::date))
   AND public.lc_fiscal_matches(p_kind,p_source,p_item,
     (SELECT upper(trim(c.rfc)) FROM public.companies c WHERE c.id=p_company),d)
   AND EXISTS (
     SELECT FROM public.lc_proposals old
     WHERE old.company_id=p_company AND old.kind=p_kind AND old.source=p_source
       AND old.status IN ('approved','linked') AND old.poliza_id IS NOT DISTINCT FROM p_original
       AND old.data->>'state'='active' AND upper(old.data->>'uuid')=upper(d.uuid)
       AND old.data->>'thirdParty' IS NOT DISTINCT FROM p_item->>'thirdParty'
       AND upper(trim(old.data->>'rfc')) IS NOT DISTINCT FROM upper(trim(p_item->>'rfc'))
       AND old.data->>'reference' IS NOT DISTINCT FROM p_item->>'reference'
       AND old.data->>'currency'=p_item->>'currency'
       AND (old.data->>'amount')::numeric=(p_item->>'amount')::numeric
       AND public.lc_fiscal_matches(p_kind,p_source,old.data,
         (SELECT upper(trim(c.rfc)) FROM public.companies c WHERE c.id=p_company),d)
   )
   AND NOT EXISTS (
     SELECT FROM public.lc_proposals other
     WHERE other.company_id=p_company AND other.kind=p_kind AND other.source<>p_source
       AND other.status='approved' AND other.poliza_id=p_original
       AND other.data->>'state'='active' AND upper(other.data->>'uuid')=upper(d.uuid)
   ),false)
$$;

-- Sólo una baja que el contador ya aprobó contra esta póliza puede recibir
-- confirmación fiscal posterior sin generar una nueva inversión.
CREATE FUNCTION public.lc_prior_reversal(p_company text,p_kind text,p_source text,p_original text,p_uuid text)
RETURNS text LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT r.id FROM public.lc_proposals e JOIN public.polizas r
   ON r.company_id=e.company_id AND r.id=e.poliza_id
 WHERE e.company_id=p_company AND e.source=p_source AND e.kind=p_kind AND e.status='approved'
   AND e.data->>'state'='cancelled' AND upper(e.data->>'uuid')=upper(p_uuid)
   AND e.previous_poliza_id=p_original AND e.reviewed_by IS NOT NULL
   AND (r.reversed_poliza_id=p_original OR upper(r.system_job_key)='REVERSE_PARTIAL:'||upper(p_original)||':'||upper(p_uuid))
 ORDER BY e.version DESC LIMIT 1
$$;

-- Revisar otra vez dentro de la aprobación incluye propuestas antiguas y cambios
-- posteriores de Bóveda. Si algo cambió se deshace también la póliza inversa.
CREATE FUNCTION public.lc_finish_fiscal_cancellation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  d public.cfdi_documents;
  reversal text:=NEW.poliza_id;
  saved text:=current_setting('app.allow_sat_status_sync',true);
BEGIN
  IF NEW.data->>'state'<>'cancelled' OR NEW.kind NOT IN ('sale','purchase','sale_credit','purchase_credit','rep')
     OR (NEW.data->>'foreign'='true' AND NEW.data->>'uuid' IS NULL) THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' THEN
    IF NEW.status<>'approved' OR OLD.status='approved' THEN RETURN NEW; END IF;
  ELSIF NEW.status<>'linked' OR NEW.poliza_id IS NOT NULL THEN RETURN NEW; END IF;
  SELECT * INTO d FROM public.cfdi_documents
    WHERE company_id=NEW.company_id AND upper(uuid)=upper(NEW.data->>'uuid') FOR UPDATE;
  IF TG_OP='INSERT' THEN
    IF d.id IS NULL OR (d.poliza_id IS NULL AND d.status_sat='CANCELADO') THEN RETURN NEW; END IF;
    reversal:=public.lc_prior_reversal(NEW.company_id,NEW.kind,NEW.source,d.poliza_id,d.uuid);
  ELSIF NEW.previous_poliza_id IS DISTINCT FROM d.poliza_id THEN
    RAISE EXCEPTION 'LC_DOCUMENT_MISMATCH';
  END IF;
  IF d.id IS NULL OR NOT public.lc_fiscal_cancellation(NEW.company_id,NEW.kind,NEW.source,NEW.data,d.poliza_id,d)
     THEN RAISE EXCEPTION 'LC_DOCUMENT_MISMATCH'; END IF;
  IF d.status_sat IS DISTINCT FROM 'CANCELADO' THEN
    -- El guard nativo permite exclusivamente la sincronización de metadatos
    -- fiscales en meses cerrados. Restaurar el contexto antes de desvincular.
    PERFORM set_config('app.allow_sat_status_sync','on',true);
    UPDATE public.cfdi_documents SET status_sat='CANCELADO' WHERE id=d.id AND company_id=NEW.company_id;
    PERFORM set_config('app.allow_sat_status_sync',coalesce(saved,''),true);
  END IF;
  IF d.poliza_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT FROM public.polizas r WHERE r.company_id=NEW.company_id AND r.id=reversal
       AND (r.reversed_poliza_id=d.poliza_id OR upper(r.system_job_key)='REVERSE_PARTIAL:'||upper(d.poliza_id)||':'||upper(d.uuid)))
       THEN RAISE EXCEPTION 'LC_REVIEW_ORIGINAL'; END IF;
    UPDATE public.cfdi_documents SET poliza_id=NULL WHERE company_id=NEW.company_id AND id=d.id AND poliza_id=d.poliza_id;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.lc_posted(text,text,text),
  public.lc_prior_reversal(text,text,text,text,text),
  public.lc_fiscal_matches(text,text,jsonb,text,public.cfdi_documents),
  public.lc_fiscal_cancellation(text,text,text,jsonb,text,public.cfdi_documents),
  public.lc_finish_fiscal_cancellation() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER lc_finish_fiscal_cancellation AFTER INSERT OR UPDATE OF status ON public.lc_proposals
  FOR EACH ROW WHEN (NEW.status IN ('approved','linked') AND NEW.data->>'state'='cancelled')
  EXECUTE FUNCTION public.lc_finish_fiscal_cancellation();

CREATE OR REPLACE FUNCTION public.lc_receive(p_hash text,p_event jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  link public.lc_links;
  result public.lc_proposals;
  last_event public.lc_proposals;
  item jsonb := p_event->'data';
  ev_id uuid := (p_event->>'id')::uuid;
  ev_kind text := p_event->>'kind';
  ev_source text := p_event->>'source';
  ev_version bigint := (p_event->>'version')::bigint;
  fingerprint text := encode(sha256(convert_to(item::text,'UTF8')),'hex');
  doc public.cfdi_documents;
  account text;
  balance numeric;
  opening boolean;
  state text := 'pending';
  issue text := nullif(item->>'issue','');
  prior text;
  same_payload boolean;
  fiscal boolean;
  matched text;
BEGIN
  SELECT l.* INTO link FROM public.lc_links l JOIN public.companies c ON c.id=l.company_id
    WHERE l.token_hash=p_hash AND l.org_id=(p_event->>'org')::uuid AND l.active AND upper(trim(c.rfc))=l.rfc FOR UPDATE OF l;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_NOT_CONNECTED'; END IF;
  SELECT * INTO result FROM public.lc_proposals WHERE id=ev_id;
  IF FOUND THEN
    IF result.company_id<>link.company_id OR result.digest<>fingerprint OR result.kind<>ev_kind
       OR result.source<>ev_source OR result.version<>ev_version THEN RAISE EXCEPTION 'LC_EVENT_CONFLICT'; END IF;
  ELSE
    SELECT * INTO last_event FROM public.lc_proposals WHERE company_id=link.company_id
      AND kind=ev_kind AND source=ev_source ORDER BY version DESC LIMIT 1;
    opening := (item->>'date')::date < link.cutoff;
    IF ev_version=last_event.version THEN RAISE EXCEPTION 'LC_VERSION_CONFLICT'; END IF;
    IF ev_version<last_event.version THEN state:='superseded';
    ELSE
      SELECT p.poliza_id INTO prior FROM public.lc_proposals p
        WHERE p.company_id=link.company_id AND p.kind=ev_kind AND p.source=ev_source AND p.status IN ('approved','linked')
          AND p.poliza_id IS NOT NULL AND p.data->>'state'='active'
          AND public.lc_posted(p.company_id,p.poliza_id,p.data->>'uuid')
        ORDER BY p.version DESC LIMIT 1;
      same_payload:=last_event.digest=fingerprint AND last_event.status IN ('approved','linked');
      fiscal:=ev_kind IN ('sale','purchase','sale_credit','purchase_credit','rep')
        AND (item->>'foreign' IS DISTINCT FROM 'true' OR nullif(item->>'uuid','') IS NOT NULL
          OR ev_kind NOT IN ('purchase','purchase_credit') OR EXISTS (
            SELECT FROM public.lc_proposals e WHERE e.company_id=link.company_id AND e.kind=ev_kind
              AND e.source=ev_source AND e.poliza_id=prior AND e.data->>'uuid' IS NOT NULL));
      IF item->>'state'='excluded' AND prior IS NOT NULL THEN
        state:='blocked'; issue:=coalesce(issue,'El movimiento contabilizado quedó excluido. Verificar su baja en el origen.');
      ELSIF item->>'state'='excluded' THEN
        state:='superseded'; issue:=coalesce(issue,'Fuera del alcance del corte');
      ELSIF issue IS NOT NULL AND (item->>'state'<>'cancelled' OR fiscal) THEN
        state:='blocked';
      ELSIF opening AND coalesce((item->>'openAmount')::numeric,0)<=0 AND prior IS NULL THEN
        state:='superseded'; issue:='Fuera del alcance del corte';
      ELSIF item->>'state'='cancelled' THEN
        IF prior IS NULL AND opening AND coalesce((item->>'openAmount')::numeric,0)>0 THEN
          state:='blocked'; issue:='Verificar la apertura y la baja posterior al corte antes de ajustar';
        ELSIF prior IS NULL THEN state:='linked'; issue:='Cancelación sin póliza activa'; END IF;
      ELSIF item->>'state'='pending' THEN
        state:='blocked'; issue:='Falta confirmación del origen';
      ELSIF (item->>'rate')::numeric IS NULL OR (item->>'rate')::numeric<=0 THEN
        state:='blocked'; issue:='Tipo de cambio pendiente';
      END IF;

      -- Nunca sobrescribir un diagnóstico, una exclusión o una propuesta
      -- pendiente de datos sólo porque el UUID ya figure en la Bóveda.
      IF fiscal AND state IN ('pending','linked') THEN
        SELECT * INTO doc FROM public.cfdi_documents d
         WHERE d.company_id=link.company_id AND upper(d.uuid)=upper(item->>'uuid') FOR UPDATE;
        IF item->>'state'='cancelled' THEN
          IF doc.id IS NOT NULL AND doc.status_sat='CANCELADO' AND prior IS NULL AND doc.poliza_id IS NULL THEN
            state:='linked'; issue:='Baja fiscal ya registrada sin póliza activa';
          ELSIF prior IS NULL AND doc.poliza_id IS NOT NULL AND
              public.lc_prior_reversal(link.company_id,ev_kind,ev_source,doc.poliza_id,doc.uuid) IS NOT NULL AND
              public.lc_fiscal_cancellation(link.company_id,ev_kind,ev_source,item,doc.poliza_id,doc) THEN
            state:='linked'; issue:='Confirmación fiscal de una reversión ya aprobada';
          ELSIF (prior IS NOT NULL OR doc.id IS NOT NULL) AND (doc.id IS NULL OR
            NOT public.lc_fiscal_cancellation(link.company_id,ev_kind,ev_source,item,prior,doc)) THEN
            state:='blocked'; issue:='Verifica la confirmación de cancelación, el origen y el CFDI antes de revertir';
          END IF;
        ELSIF doc.id IS NOT NULL THEN
          IF doc.status_sat='CANCELADO' OR NOT public.lc_fiscal_matches(ev_kind,ev_source,item,link.rfc,doc) THEN
            state:='blocked'; issue:='CFDI cancelado o discrepancia con la Bóveda';
          ELSIF doc.poliza_id IS NOT NULL AND (NOT public.lc_posted(link.company_id,doc.poliza_id,doc.uuid)
              OR (prior IS NOT NULL AND prior<>doc.poliza_id)) THEN
            state:='blocked'; issue:='La póliza del CFDI se revirtió o no coincide. Verifica su vigencia y el asiento';
          ELSIF doc.poliza_id IS NOT NULL AND prior IS NULL THEN
            state:='linked'; matched:=doc.poliza_id; issue:='Ya contabilizado en LibrePaq';
          ELSIF doc.poliza_id IS NULL AND EXISTS (
            SELECT FROM public.lc_proposals x WHERE x.company_id=link.company_id
              AND upper(x.data->>'uuid')=upper(doc.uuid) AND x.status='approved' AND x.data->>'state'='cancelled') THEN
            state:='blocked'; issue:='El CFDI tenía una baja aprobada. Verifica su vigencia y el asiento';
          END IF;
        END IF;
      END IF;
      IF state='blocked' AND item->>'state'='cancelled' THEN prior:=NULL; END IF;
      IF same_payload AND ev_kind='rep' AND ev_source LIKE 'supplier:%' AND item->>'state'='pending'
          AND prior IS NOT NULL AND prior=last_event.poliza_id AND EXISTS (
            SELECT FROM public.cfdi_documents d WHERE d.company_id=link.company_id AND d.poliza_id=prior
              AND d.tipo_comprobante='P' AND d.status_sat='VIGENTE'
              AND public.lc_posted(link.company_id,prior,d.uuid)) THEN
        state:='linked'; matched:=prior; prior:=NULL; issue:='REP de proveedor ya contabilizado';
      END IF;
      IF state='pending' AND same_payload AND item->>'state'='active' AND (
        (prior IS NOT NULL AND prior=last_event.poliza_id) OR
        (last_event.poliza_id IS NULL AND prior IS NULL AND doc.poliza_id IS NULL)
      ) THEN
        state:='linked'; matched:=last_event.poliza_id; prior:=NULL; issue:='Mismo contenido, sin nuevo asiento';
      END IF;
      IF opening AND state='pending' AND item->>'state'='active' THEN
        SELECT account_id INTO account FROM public.lc_mappings WHERE company_id=link.company_id AND key=CASE
          WHEN ev_source LIKE 'opening:%' THEN 'bank:'||(item->>'bankId')
          WHEN ev_kind IN ('sale','sale_credit') THEN 'role:receivable'
          WHEN ev_kind IN ('purchase','purchase_credit') THEN 'role:payable'
          ELSE 'role:advance_supplier' END;
        IF ev_kind IN ('sale','purchase','sale_credit','purchase_credit') AND item->>'thirdParty' IS NOT NULL THEN
          account:=coalesce((SELECT account_id FROM public.lc_mappings WHERE company_id=link.company_id
            AND key='party:'||CASE WHEN ev_kind IN ('sale','sale_credit') THEN 'customer:' ELSE 'supplier:' END
              ||(item->>'thirdParty')),account);
        END IF;
        balance := (public.lc_balances(link.company_id,link.cutoff-1)->'accounts'->>account)::numeric;
        IF account IS NULL THEN state:='blocked'; issue:='Asigna la cuenta de apertura y reprocesa el movimiento'; END IF;
        item:=item||jsonb_build_object('opening',true,'cutoff',link.cutoff,'existingBalance',balance);
      END IF;
      UPDATE public.lc_proposals SET status='superseded' WHERE company_id=link.company_id AND kind=ev_kind
        AND source=ev_source AND status IN ('pending','blocked');
    END IF;
    INSERT INTO public.lc_proposals(id,company_id,kind,source,version,digest,data,status,reason,poliza_id,previous_poliza_id)
      VALUES(ev_id,link.company_id,ev_kind,ev_source,ev_version,fingerprint,item,state,issue,matched,prior) RETURNING * INTO result;
  END IF;
  RETURN jsonb_build_object('id',result.id,'status',result.status,'reason',result.reason,'poliza_id',result.poliza_id);
END $$;
REVOKE ALL ON FUNCTION public.lc_receive(text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.lc_receive(text,jsonb) TO service_role;
