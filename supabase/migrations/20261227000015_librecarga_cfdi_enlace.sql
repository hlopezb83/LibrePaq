-- Las equivalencias de enlace reflejan la deuda transitoria de una PUE.
-- La cuenta de banco o caja sólo debe moverse al cobrar/pagar.
CREATE FUNCTION public.lc_clearing_conflict(p_company text,p_key text,p_account text)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT EXISTS (
    SELECT FROM public.accounts a
    WHERE a.company_id=p_company AND a.id=p_account
      AND p_key IN ('clearing:receipt','clearing:payment') AND a.code ~ '^(101|102)'
  ) OR EXISTS (
    SELECT FROM public.lc_mappings m WHERE m.company_id=p_company AND m.account_id=p_account
      AND ((p_key IN ('clearing:receipt','clearing:payment') AND m.key ~ '^(cash|bank):')
        OR (p_key ~ '^(cash|bank):' AND m.key IN ('clearing:receipt','clearing:payment')))
  )
$$;

CREATE FUNCTION public.lc_guard_clearing() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  -- Serializar las dos direcciones del alta, incluso cuando todavía no hay vínculo.
  PERFORM 1 FROM public.accounts WHERE company_id=NEW.company_id AND id=NEW.account_id FOR NO KEY UPDATE;
  IF public.lc_clearing_conflict(NEW.company_id,NEW.key,NEW.account_id) THEN
    RAISE EXCEPTION 'LC_CLEARING_CONFLICT: La cuenta de enlace PUE debe ser distinta de bancos y caja.';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER lc_guard_clearing AFTER INSERT OR UPDATE ON public.lc_mappings FOR EACH ROW
  WHEN (NEW.account_id IS NOT NULL AND (NEW.key IN ('clearing:receipt','clearing:payment') OR NEW.key ~ '^(cash|bank):'))
  EXECUTE FUNCTION public.lc_guard_clearing();

-- También se revisan versiones recibidas antes de instalar este cambio. Al
-- aprobar, la ficha y las partidas ya existen dentro de la misma transacción.
CREATE FUNCTION public.lc_guard_invoice() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  d public.cfdi_documents;
  declared text:=nullif(upper(trim(NEW.data->>'method')),'');
  raw_xml text:=nullif(trim(NEW.data->>'xml'),'');
  replaced text:=nullif(upper(trim(NEW.data->>'replacesUuid')),'');
  proof text;
  xml_method text;
  issue text;
  clearing_key text;
  clearing_id text;
BEGIN
  SELECT * INTO d FROM public.cfdi_documents WHERE company_id=NEW.company_id
    AND upper(uuid)=upper(NEW.data->>'uuid') FOR SHARE;
  IF raw_xml IS NOT NULL THEN
    IF xml_is_well_formed_document(raw_xml) THEN
      xml_method:=upper((xpath('/*[local-name()="Comprobante"]/@MetodoPago',
        xmlparse(document raw_xml)))[1]::text);
    END IF;
    IF (declared IS NOT NULL AND declared IS DISTINCT FROM xml_method)
       OR (d.id IS NOT NULL AND xml_method IS NOT NULL AND xml_method IS DISTINCT FROM upper(trim(d.metodo_pago))) THEN
      issue:='El método de pago PUE o PPD del XML difiere de la factura de origen o de la Bóveda.';
    END IF;
  END IF;
  IF d.id IS NOT NULL AND declared IS NOT NULL AND declared IS DISTINCT FROM upper(trim(d.metodo_pago)) THEN
    issue:='El método de pago PUE o PPD de la factura difiere de la Bóveda.';
  END IF;
  IF issue IS NULL AND replaced IS NOT NULL THEN
    -- Un UUID contabilizado también debe acreditar la sustitución. No basta
    -- otra relación ni una mención del UUID dentro de la Addenda.
    proof:=coalesce(nullif(trim(d.xml_raw),''),raw_xml);
    IF xml_is_well_formed_document(proof) IS NOT TRUE THEN
      issue:='Falta el XML que acredita el UUID sustituido.';
    ELSIF NOT EXISTS (
      SELECT FROM unnest(xpath(
        '/*[local-name()="Comprobante"]/*[local-name()="CfdiRelacionados" and @TipoRelacion="04"]/*[local-name()="CfdiRelacionado"]/@UUID',
        xmlparse(document proof))) AS r(previous_uuid)
      WHERE upper(r.previous_uuid::text)=replaced
    ) THEN
      issue:='El CFDI no acredita el UUID sustituido con relación 04.';
    END IF;
  END IF;
  IF issue IS NOT NULL THEN
    IF TG_OP='UPDATE' THEN RAISE EXCEPTION 'LC_DOCUMENT_MISMATCH: %',issue; END IF;
    NEW.status:='blocked';
    NEW.reason:=issue;
    NEW.poliza_id:=NULL;
    NEW.previous_poliza_id:=NULL;
    RETURN NEW;
  END IF;
  IF NEW.status='approved' AND coalesce(d.metodo_pago,declared)='PUE'
    AND NEW.data->>'opening' IS DISTINCT FROM 'true' AND coalesce(d.tipo_comprobante,'I')='I' THEN
    clearing_key:=CASE WHEN NEW.kind='sale' THEN 'clearing:receipt' ELSE 'clearing:payment' END;
    SELECT account_id INTO clearing_id FROM public.lc_mappings WHERE company_id=NEW.company_id AND key=clearing_key FOR SHARE;
    IF clearing_id IS NULL OR public.lc_clearing_conflict(NEW.company_id,clearing_key,clearing_id)
       OR NOT EXISTS (SELECT FROM public.poliza_movements WHERE poliza_id=NEW.poliza_id AND account_id=clearing_id)
       OR EXISTS (SELECT FROM public.poliza_movements m WHERE m.poliza_id=NEW.poliza_id
         AND public.lc_clearing_conflict(NEW.company_id,clearing_key,m.account_id)) THEN
      RAISE EXCEPTION 'LC_CLEARING_CONFLICT: Revisa la cuenta de enlace PUE antes de aprobar.';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER lc_guard_invoice BEFORE INSERT OR UPDATE OF status ON public.lc_proposals FOR EACH ROW
  WHEN (NEW.kind IN ('sale','purchase') AND NEW.data->>'foreign' IS DISTINCT FROM 'true'
    AND NEW.data->>'state'='active' AND NEW.status IN ('pending','linked','approved'))
  EXECUTE FUNCTION public.lc_guard_invoice();

REVOKE ALL ON FUNCTION public.lc_clearing_conflict(text,text,text),public.lc_guard_clearing(),
  public.lc_guard_invoice() FROM PUBLIC,anon,authenticated,service_role;
