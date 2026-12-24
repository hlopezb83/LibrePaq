-- Las líneas de un lote ADD llevan su propio UUID. La cabecera puede mencionar sólo el primero.
-- Los pagos de cartera posteriores, invoices extranjeras y traspasos tienen flujos separados.
CREATE FUNCTION public.bank_registry_rep(document text, unit text, day date, amount numeric, fx numeric)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  p record; expected jsonb:='[]'; raw xml;
BEGIN
  IF document IS NULL OR document ~* '<!DOCTYPE' OR NOT xml_is_well_formed_document(document) THEN
    RAISE EXCEPTION 'Se requiere el XML íntegro del REP.';
  END IF;
  raw:=xmlparse(document document);
  FOR p IN SELECT * FROM XMLTABLE(
    '/*[local-name()="Comprobante"]/*[local-name()="Complemento"]/*[local-name()="Pagos"]/*[local-name()="Pago"]'
    PASSING raw COLUMNS form text PATH '@FormaDePagoP', currency text PATH '@MonedaP',
      paid text PATH '@FechaPago', value text PATH '@Monto', rate text PATH '@TipoCambioP')
  LOOP
    IF coalesce(p.form,'') NOT IN ('02','03','28') OR p.currency IS DISTINCT FROM unit
      OR left(p.paid,10) IS DISTINCT FROM day::text
      OR p.paid !~ '^[0-9-]{10}(T[0-9]{2}:[0-9]{2}:[0-9]{2})?$'
      OR coalesce(p.value,'') !~ '^[0-9]+([.][0-9]{1,2}0*)?$'
      THEN RAISE EXCEPTION 'Verifica el medio, moneda, fecha e importe de cada pago del REP.'; END IF;
    IF p.value::numeric<=0 OR (unit='USD' AND (
         coalesce(p.rate,'') !~ '^[0-9]+([.][0-9]{1,6})?$' OR p.rate::numeric<=1))
      OR (unit='MXN' AND p.rate IS NOT NULL AND p.rate !~ '^1([.]0+)?$')
      THEN RAISE EXCEPTION 'Revisa el importe y tipo de cambio de cada pago del REP.'; END IF;
    expected:=expected||jsonb_build_array(jsonb_build_array(p.value::numeric,coalesce(p.rate::numeric,1)));
  END LOOP;
  IF NOT EXISTS(SELECT FROM jsonb_array_elements(expected) q
        WHERE q=jsonb_build_array(amount,CASE WHEN unit='USD' THEN fx ELSE 1 END)) THEN
    RAISE EXCEPTION 'El nominal bancario debe corresponder a un pago documentado en el REP.';
  END IF;
  RETURN expected;
END $$;

CREATE FUNCTION public.bank_registry_add_detail(j public.polizas,m public.poliza_movements,approving boolean)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  a public.accounts; d public.cfdi_documents;
  expected jsonb; actual jsonb; nominal numeric; day date:=public.lc_posting_day(j.fecha,j.ejercicio,j.periodo);
BEGIN
  SELECT * INTO STRICT a FROM public.accounts WHERE id=m.account_id AND company_id=j.company_id;
  IF NOT public.bank_registry_is_bank(a) THEN RETURN; END IF;
  BEGIN
    SELECT * INTO STRICT d FROM public.cfdi_documents
      WHERE company_id=j.company_id AND upper(uuid)=upper(nullif(trim(m.cfdi_uuid),'')) FOR SHARE;
  EXCEPTION WHEN no_data_found OR too_many_rows THEN
    RAISE EXCEPTION 'Identifica un solo comprobante de la empresa por cada partida bancaria ADD.';
  END;
  IF (approving AND d.poliza_id IS DISTINCT FROM j.id) OR (d.poliza_id IS NOT NULL AND d.poliza_id<>j.id)
    OR d.status_sat IS DISTINCT FROM 'VIGENTE' THEN
    RAISE EXCEPTION 'Verifica el vínculo y la vigencia del comprobante antes de continuar.';
  END IF;
  IF d.is_foreign_no_cfdi IS TRUE THEN RETURN; END IF;
  nominal:=CASE WHEN a.currency='USD' THEN abs(public.erp27_usd_amount(
     m.cargo_me,m.abono_me,m.tipo_cambio,m.cargo,m.abono)) ELSE abs(m.cargo-m.abono) END;
  IF d.tipo_comprobante='P' THEN
    expected:=public.bank_registry_rep(d.xml_raw,a.currency,day,nominal,m.tipo_cambio);
    IF approving THEN
      -- Comparar multiconjuntos. Dos pagos iguales requieren dos movimientos y viceversa.
      SELECT jsonb_agg(q ORDER BY q) INTO expected FROM jsonb_array_elements(expected) q;
      SELECT jsonb_agg(pair ORDER BY pair) INTO actual FROM (
        SELECT jsonb_build_array(CASE WHEN a.currency='USD' THEN abs(public.erp27_usd_amount(
          t.cargo_me,t.abono_me,t.tipo_cambio,t.cargo,t.abono)) ELSE abs(t.cargo-t.abono) END,
          CASE WHEN a.currency='USD' THEN t.tipo_cambio ELSE 1 END) AS pair
        FROM public.poliza_movements t WHERE t.poliza_id=j.id AND t.account_id=a.id
          AND upper(trim(t.cfdi_uuid))=upper(d.uuid)
      ) parts;
      IF expected IS DISTINCT FROM actual THEN
        RAISE EXCEPTION 'Coteja la distribución completa de los pagos del REP.';
      END IF;
    END IF;
  ELSE
    IF d.tipo_comprobante NOT IN ('I','E','N') OR d.metodo_pago='PPD'
      OR (btrim(d.forma_pago) NOT IN ('02','03','28') AND
         NOT (d.tipo_comprobante='N' AND btrim(d.forma_pago) IN ('','99')))
      OR (d.tipo_comprobante='E' AND EXISTS(SELECT FROM public.cfdi_documents related
          WHERE related.company_id=j.company_id AND upper(related.uuid)=upper(d.uuid_relacionado)
             AND related.metodo_pago='PPD')) THEN
      RAISE EXCEPTION 'El método o la forma de pago del CFDI no permiten afectar bancos en ADD.';
    END IF;
    IF a.currency<>d.moneda OR (a.currency='USD' AND (d.tipo_cambio<=1 OR d.tipo_cambio IS DISTINCT FROM m.tipo_cambio))
      THEN RAISE EXCEPTION 'La cuenta y la paridad deben coincidir con la moneda del comprobante.'; END IF;
  END IF;
END $$;

CREATE FUNCTION public.bank_registry_add_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j public.polizas; m public.poliza_movements; has_bank boolean:=false;
BEGIN
  IF TG_TABLE_NAME='poliza_movements' THEN
    SELECT * INTO STRICT j FROM public.polizas WHERE id=NEW.poliza_id FOR SHARE;
    IF j.origin='ADD_AUTO' AND public.bank_registry_guard_active(j.company_id) THEN
      IF j.review_status='APROBADA' THEN RAISE EXCEPTION 'Revisa la póliza ADD antes de modificar sus partidas.'; END IF;
      PERFORM public.bank_registry_add_detail(j,NEW,false);
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.origin<>'ADD_AUTO' AND (TG_OP='INSERT' OR OLD.origin<>'ADD_AUTO') THEN RETURN NEW; END IF;
  IF NOT public.bank_registry_guard_active(NEW.company_id) THEN RETURN NEW; END IF;
  IF TG_OP='INSERT' THEN
    NEW.review_status:='BORRADOR';
    NEW.approved_at:=NULL; NEW.approved_by:=NULL; NEW.reviewed_at:=NULL; NEW.reviewed_by:=NULL;
    RETURN NEW;
  END IF;
  IF OLD.origin IS DISTINCT FROM NEW.origin THEN RAISE EXCEPTION 'Conserva el origen de la póliza ADD.'; END IF;
  IF NEW.review_status='APROBADA' AND OLD.review_status IS DISTINCT FROM NEW.review_status THEN
    IF public.bank_registry_manager(NEW.company_id) IS NOT TRUE OR
      public.is_period_locked(NEW.company_id,NEW.ejercicio,NEW.periodo) THEN
      RAISE EXCEPTION 'Se requiere al contador autorizado y un periodo abierto.';
    END IF;
    FOR m IN SELECT pm.* FROM public.poliza_movements pm JOIN public.accounts a ON a.id=pm.account_id
        WHERE pm.poliza_id=NEW.id AND public.bank_registry_is_bank(a) FOR SHARE OF pm LOOP
      has_bank:=true;
      PERFORM public.bank_registry_add_detail(NEW,m,true);
    END LOOP;
    IF has_bank AND EXISTS(SELECT FROM public.poliza_movements pm JOIN public.accounts a ON a.id=pm.account_id
        WHERE pm.poliza_id=NEW.id AND public.bank_registry_is_bank(a)
        GROUP BY upper(trim(pm.cfdi_uuid)) HAVING count(DISTINCT pm.account_id)>1 OR
          (count(*)>1 AND upper(trim(pm.cfdi_uuid)) NOT IN
            (SELECT upper(x.uuid) FROM public.cfdi_documents x WHERE x.company_id=NEW.company_id AND x.tipo_comprobante='P'))) THEN
      RAISE EXCEPTION 'Revisa por separado la distribución bancaria de un mismo comprobante.';
    END IF;
    NEW.approved_by:=auth.uid()::text; NEW.approved_at:=clock_timestamp();
  END IF;
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.bank_registry_rep(text,text,date,numeric,numeric),
  public.bank_registry_add_detail(public.polizas,public.poliza_movements,boolean),public.bank_registry_add_guard()
  FROM PUBLIC,anon,authenticated,service_role,authenticator;
CREATE TRIGGER bank_registry_verify_add BEFORE INSERT OR UPDATE OF origin,review_status ON public.polizas
  FOR EACH ROW EXECUTE FUNCTION public.bank_registry_add_guard();
CREATE TRIGGER bank_registry_verify_add_line BEFORE INSERT OR UPDATE ON public.poliza_movements
  FOR EACH ROW EXECUTE FUNCTION public.bank_registry_add_guard();
