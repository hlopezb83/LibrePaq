-- Controles al aprobar. Se conserva el contrato de entrega y no se modifican
-- los asientos ni las equivalencias ya registradas por una empresa.
CREATE FUNCTION public.lc_foreign_check(p_company text,p_event uuid,p_supplier text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  e public.lc_proposals;
  tax text;
  v_country text;
  party text;
  v_folio text;
BEGIN
  IF public.lc_customer_actor() IS NOT TRUE OR public.has_company_role(p_company,'CONTADOR') IS NOT TRUE
    THEN RAISE EXCEPTION 'LC_FORBIDDEN'; END IF;
  PERFORM 1 FROM public.lc_links l JOIN public.companies c ON c.id=l.company_id AND c.librecarga_enabled
    AND upper(trim(c.rfc))=l.rfc WHERE l.company_id=p_company AND l.active FOR SHARE OF l;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_NOT_CONNECTED'; END IF;
  SELECT * INTO e FROM public.lc_proposals WHERE id=p_event AND company_id=p_company
    AND kind IN ('purchase','purchase_credit') AND data->>'foreign'='true' AND data->>'state'='active';
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_UNKNOWN_EVENT'; END IF;
  SELECT upper(trim(t.id_fiscal)),upper(trim(t.pais)),upper(trim(t.nombre)) INTO tax,v_country,party
    FROM public.third_parties t JOIN public.accounts a ON a.company_id=t.company_id
      AND a.code=t.cuenta_contrapartida_code AND a.is_affectable AND a.type='PASIVO'
    WHERE t.company_id=p_company AND t.id=p_supplier AND t.rol<>'CLIENTE' FOR SHARE OF t,a;
  v_folio:=upper(trim(e.data->>'reference'));
  IF NOT FOUND OR coalesce(tax,'') IN ('','XEXX010101000','XAXX010101000','N/A')
    OR coalesce(v_country,'') IN ('','MX','MEX','MEXICO','MÉXICO','OTRO','SIN PAÍS','SIN PAIS','N/A')
    OR nullif(party,'') IS NULL OR nullif(v_folio,'') IS NULL OR v_folio=upper(trim(e.source)) OR nullif(trim(e.data->>'thirdParty'),'') IS NULL
    THEN RAISE EXCEPTION 'LC_FOREIGN_IDENTITY'; END IF;
  -- La revisión y las versiones de la misma fuente mantienen su propio PDF.
  -- Un PDF ya usado por otra fuente no se vuelve nuevo por cambiar el folio.
  IF EXISTS (
    SELECT FROM public.lc_pdf_files f JOIN public.lc_proposals p ON p.company_id=f.company_id AND p.id=f.event_id
    WHERE f.company_id=p_company AND p.id<>p_event AND p.status IN ('approved','linked')
      AND (p.source,p.kind) IS DISTINCT FROM (e.source,e.kind)
      AND (p.data->>'support'=e.data->>'support' OR
        (p.kind=e.kind AND f.tax_id=tax AND f.country=v_country AND f.folio=v_folio))
  ) OR EXISTS (
    SELECT FROM public.cfdi_documents d WHERE d.company_id=p_company AND d.is_foreign_no_cfdi
      AND d.direction='RECIBIDO' AND d.tipo_comprobante=CASE WHEN e.kind='purchase_credit' THEN 'E' ELSE 'I' END
      AND upper(trim(d.folio))=v_folio AND upper(trim(d.emisor_nombre))=party
      AND NOT EXISTS (SELECT FROM public.lc_pdf_files f WHERE f.company_id=p_company AND f.document_id=d.id)
  ) THEN RAISE EXCEPTION 'LC_FOREIGN_DUPLICATE'; END IF;
  IF EXISTS (
    SELECT FROM public.lc_pdf_files f JOIN public.lc_proposals p ON p.company_id=f.company_id AND p.id=f.event_id
    WHERE f.company_id=p_company AND p.id<>p_event AND p.status='approved'
      AND p.data->>'thirdParty'=e.data->>'thirdParty' AND f.tax_id IS NOT NULL
      AND (f.tax_id,f.country) IS DISTINCT FROM (tax,v_country)
  ) THEN RAISE EXCEPTION 'LC_FOREIGN_IDENTITY'; END IF;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.lc_foreign_check(text,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.lc_foreign_check(text,uuid,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.lc_bank_unique() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NEW.key ~ '^(bank|cash):' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.company_id||':bank:'||NEW.account_id,0));
    IF EXISTS (SELECT FROM public.lc_mappings WHERE company_id=NEW.company_id AND account_id=NEW.account_id
       AND key ~ '^(bank|cash):' AND key<>NEW.key) THEN RAISE EXCEPTION 'LC_BANK_SHARED'; END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION public.lc_money_account(c text,k text,unit text) RETURNS text
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE a public.accounts;
BEGIN
  SELECT acct.* INTO a FROM public.lc_mappings m JOIN public.accounts acct
    ON acct.company_id=m.company_id AND acct.id=m.account_id
    WHERE m.company_id=c AND m.key=k FOR SHARE OF m,acct;
  IF NOT FOUND OR a.type<>'ACTIVO' OR NOT a.is_affectable
    OR (k LIKE 'bank:%' AND a.code !~ '^102([.-]|$)') OR (k LIKE 'cash:%' AND a.code !~ '^101([.-]|$)')
    THEN RAISE EXCEPTION 'LC_BANK_ACCOUNT'; END IF;
  IF unit IS NULL OR unit NOT IN ('MXN','USD','EUR') OR
    (a.currency<>unit AND NOT (unit='EUR' AND a.currency='MXN')) THEN RAISE EXCEPTION 'LC_BANK_CURRENCY'; END IF;
  IF EXISTS (SELECT FROM public.lc_mappings m WHERE m.company_id=c AND m.account_id=a.id
    AND m.key ~ '^(bank|cash):' AND m.key<>k) THEN RAISE EXCEPTION 'LC_BANK_SHARED'; END IF;
  RETURN a.id;
END $$;

-- La línea bancaria lleva el signo en pesos y, si corresponde, el nominal y
-- la paridad. No se toma la moneda de la factura para deducir la del banco.
CREATE FUNCTION public.lc_money_line(row0 jsonb,account text,unit text,mxn numeric,nominal numeric,rate numeric)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF account IS NULL OR row0->>'accountId' IS DISTINCT FROM account OR mxn IS NULL OR mxn=0
    OR nominal IS NULL OR nominal=0 OR rate IS NULL OR rate<=0
    OR (row0->>'cargo')::numeric-(row0->>'abono')::numeric IS DISTINCT FROM mxn
    OR unit<>'MXN' AND ((row0->>'cargoMe')::numeric-(row0->>'abonoMe')::numeric IS DISTINCT FROM nominal
      OR row0->>'monedaOrigen' IS DISTINCT FROM unit OR round((row0->>'tipoCambio')::numeric,6) IS DISTINCT FROM round(rate,6))
    OR unit='MXN' AND (rate<>1 OR nominal<>mxn OR coalesce(row0->>'monedaOrigen','MXN')<>'MXN')
    THEN RAISE EXCEPTION 'LC_SETTLEMENT_MISMATCH'; END IF;
END $$;

CREATE FUNCTION public.lc_money_check(e public.lc_proposals,lines jsonb)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  d jsonb:=e.data;
  unit text:=d->>'currency';
  bank_unit text:=coalesce(d->>'bankCurrency',unit);
  bank_key text:=coalesce('bank:'||(d->>'bankId'),'cash:'||unit);
  target_unit text:=d->>'targetCurrency';
  amount numeric:=(d->>'amount')::numeric;
  rate numeric:=CASE WHEN unit='MXN' THEN 1 ELSE (d->>'rate')::numeric END;
  pesos numeric:=round(amount*rate,2);
  nominal numeric:=coalesce((d->>'bankAmount')::numeric,amount);
  bank_rate numeric:=coalesce((d->>'bankRate')::numeric,rate);
  target_amount numeric:=(d->>'targetAmount')::numeric;
  fee numeric:=coalesce((d->>'fee')::numeric,0);
  fx numeric:=coalesce((d->>'fx')::numeric,0);
  destination numeric;
  account text;
  target text;
  pos int:=2;
  signum int:=CASE WHEN e.kind IN ('receipt','advance_refund') THEN 1 ELSE -1 END;
BEGIN
  -- Los REP y la aplicación de un anticipo solo saldan auxiliares e impuestos.
  IF e.kind IN ('rep','advance_apply') THEN
    IF EXISTS (SELECT FROM jsonb_array_elements(lines) m JOIN public.accounts a ON a.id=m->>'accountId'
      WHERE a.company_id=e.company_id AND (a.code ~ '^10[12]([.-]|$)' OR EXISTS (
        SELECT FROM public.lc_mappings x WHERE x.company_id=e.company_id AND x.account_id=a.id
          AND x.key ~ '^(bank|cash):'))) THEN RAISE EXCEPTION 'LC_BANK_FISCAL'; END IF;
    RETURN;
  END IF;
  IF d->>'bankId' IS NULL AND e.kind IN ('receipt','payment') AND NOT EXISTS(
    SELECT FROM public.lc_mappings WHERE company_id=e.company_id AND key=bank_key
  ) THEN
    -- Solo los eventos antiguos sin método ni conversión carecían de clave.
    -- Un cobro en efectivo (EFECTIVO / 01) requiere su equivalencia de caja.
    IF d->>'method' IS NOT NULL OR d->>'bankCurrency' IS NOT NULL
      OR d->>'bankAmount' IS NOT NULL OR d->>'bankRate' IS NOT NULL
      THEN RAISE EXCEPTION 'LC_BANK_ACCOUNT'; END IF;
    RETURN;
  END IF;
  account:=public.lc_money_account(e.company_id,bank_key,bank_unit);
  IF e.source LIKE 'opening:%' THEN RETURN; END IF;
  IF amount<=0 OR rate<=0 OR nominal<=0 OR bank_rate<=0 THEN RAISE EXCEPTION 'LC_SETTLEMENT_MISMATCH'; END IF;
  IF d->>'bankCurrency' IS NOT NULL OR d->>'bankAmount' IS NOT NULL OR d->>'bankRate' IS NOT NULL THEN
    IF e.kind NOT IN ('receipt','payment') OR d->>'bankId' IS NULL OR d->>'bankCurrency' IS NULL
      OR d->>'bankAmount' IS NULL OR d->>'bankRate' IS NULL OR e.source LIKE 'bank:%' OR NOT (
        (bank_unit='USD' AND unit='MXN' AND bank_rate>1 AND round(amount/bank_rate,2)=nominal)
        OR (bank_unit='MXN' AND unit='USD' AND bank_rate=1 AND rate>1 AND pesos=nominal)
      ) THEN RAISE EXCEPTION 'LC_BANK_CURRENCY'; END IF;
  END IF;
  PERFORM public.lc_money_line(lines->(CASE WHEN e.kind='advance' THEN 1 ELSE 0 END),
    account,bank_unit,signum*pesos,signum*nominal,bank_rate);
  IF e.kind<>'transfer' THEN RETURN; END IF;
  target:=public.lc_money_account(e.company_id,'bank:'||(d->>'targetBankId'),target_unit);
  IF d->>'bankId' IS NULL OR target=account OR target_amount IS NULL OR target_amount<=0 OR fee<0
    OR unit=target_unit AND (target_amount<>amount OR fx<>0)
    THEN RAISE EXCEPTION 'LC_TRANSFER_MISMATCH'; END IF;
  destination:=CASE WHEN target_unit='MXN' THEN target_amount ELSE pesos+fx END;
  IF target_unit='MXN' AND d->>'fx' IS NULL THEN fx:=destination-pesos; END IF;
  IF destination<=0 OR destination-pesos<>fx THEN RAISE EXCEPTION 'LC_TRANSFER_MISMATCH'; END IF;
  PERFORM public.lc_money_line(lines->1,target,target_unit,destination,target_amount,destination/target_amount);
  IF fx<>0 THEN
    IF NOT EXISTS (SELECT FROM public.lc_mappings WHERE company_id=e.company_id
         AND key=CASE WHEN fx>0 THEN 'role:fx_gain' ELSE 'role:fx_loss' END AND account_id=lines->pos->>'accountId')
      OR (lines->pos->>'cargo')::numeric-(lines->pos->>'abono')::numeric IS DISTINCT FROM -fx
      THEN RAISE EXCEPTION 'LC_TRANSFER_MISMATCH'; END IF;
    pos:=pos+1;
  END IF;
  IF fee>0 THEN
    PERFORM public.lc_money_line(lines->pos,account,unit,-round(fee*rate,2),-fee,rate);
    pos:=pos+1;
    IF NOT EXISTS (SELECT FROM public.lc_mappings WHERE company_id=e.company_id
        AND key='role:fee' AND account_id=lines->pos->>'accountId')
      OR (lines->pos->>'cargo')::numeric-(lines->pos->>'abono')::numeric IS DISTINCT FROM round(fee*rate,2)
      THEN RAISE EXCEPTION 'LC_TRANSFER_MISMATCH'; END IF;
    pos:=pos+1;
  END IF;
  IF pos<>jsonb_array_length(lines) THEN RAISE EXCEPTION 'LC_TRANSFER_MISMATCH'; END IF;
END $$;

-- Un cambio de versión debe volver a cotejar el depósito, ignorando únicamente
-- el asiento que la propia aprobación sustituye. Conservamos la detección de
-- cuentas 102 tanto con punto como con guion y las reglas de baja fiscal.
DO $patch$
DECLARE
  body text:=pg_get_functiondef('public.lc_historical_payment_guard()'::regprocedure);
  restrict_old text:=' AND NEW.previous_poliza_id IS NULL THEN';
  exclude_this text:='AND p.id IS DISTINCT FROM NEW.poliza_id';
BEGIN
  IF position(restrict_old IN body)=0 OR position(exclude_this IN body)=0
    OR position('^102([.-]|$)' IN body)=0 THEN RAISE EXCEPTION 'Revisar lc_historical_payment_guard'; END IF;
  body:=replace(body,restrict_old,' THEN');
  body:=replace(body,exclude_this,exclude_this||' AND p.id IS DISTINCT FROM NEW.previous_poliza_id');
  EXECUTE body;
END $patch$;

CREATE FUNCTION public.lc_debt_rows(d jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT CASE WHEN jsonb_typeof(d->'applications')='array' AND d->'applications'<>'[]'::jsonb
    THEN d->'applications'
    WHEN nullif(d->>'relatedUuid','') IS NOT NULL THEN jsonb_build_array(jsonb_build_object(
      'uuid',d->>'relatedUuid','currency',d->>'currency','applied',d->'amount','rate',d->'rate'))
    ELSE '[]'::jsonb END
$$;

CREATE FUNCTION public.lc_debt_check(e public.lc_proposals,lines jsonb)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  sale boolean:=e.kind='receipt';
  doc_type text:=CASE WHEN sale THEN 'sale' ELSE 'purchase' END;
  apps jsonb:=public.lc_debt_rows(e.data);
  origin public.lc_proposals;
  doc public.cfdi_documents;
  app jsonb;
  fiscal text;
  src text;
  capacity numeric;
  already numeric;
  nominal numeric;
  seen text[]:='{}';
  pos int:=CASE WHEN e.kind='advance_apply' THEN 0 ELSE 1 END;
  peso numeric;
BEGIN
  IF e.source LIKE 'bank:%' THEN RETURN; END IF;
  FOR app IN SELECT value FROM jsonb_array_elements(apps) LOOP
    src:=nullif(trim(app->>'id'),'');
    fiscal:=upper(nullif(trim(app->>'uuid'),''));
    nominal:=(app->>'applied')::numeric;
    IF nominal IS NULL OR nominal<=0 OR (src IS NULL AND fiscal IS NULL)
      THEN RAISE EXCEPTION 'LC_DOCUMENT_ACCOUNT'; END IF;
    SELECT * INTO origin FROM public.lc_proposals p
      WHERE p.company_id=e.company_id AND p.kind=doc_type AND p.status IN ('approved','linked')
        AND p.data->>'state'='active' AND public.lc_posted(p.company_id,p.poliza_id,p.data->>'uuid')
        AND (p.source=src OR upper(p.data->>'uuid')=fiscal)
      ORDER BY (p.source=src) DESC,p.version DESC LIMIT 1;
    IF FOUND AND (
      src IS NOT NULL AND src<>origin.source OR fiscal IS NOT NULL AND fiscal<>upper(origin.data->>'uuid')
      OR origin.data->>'currency' IS DISTINCT FROM app->>'currency'
      OR e.data->>'thirdParty' IS NOT NULL AND origin.data->>'thirdParty' IS NOT NULL
        AND e.data->>'thirdParty'<>origin.data->>'thirdParty'
    ) THEN RAISE EXCEPTION 'LC_DOCUMENT_ACCOUNT'; END IF;
    src:=coalesce(src,origin.source);
    fiscal:=coalesce(fiscal,upper(origin.data->>'uuid'));
    IF ('id:'||src)=ANY(seen) OR ('uuid:'||fiscal)=ANY(seen) THEN RAISE EXCEPTION 'LC_DEBT_BALANCE'; END IF;
    seen:=seen||ARRAY['id:'||src,'uuid:'||fiscal];
    SELECT * INTO doc FROM public.cfdi_documents d
      WHERE d.company_id=e.company_id AND upper(d.uuid)=fiscal FOR SHARE;
    IF fiscal IS NOT NULL AND (
      (doc.id IS NULL AND origin.data->>'opening' IS DISTINCT FROM 'true')
      OR doc.id IS NOT NULL AND (doc.status_sat<>'VIGENTE' OR doc.tipo_comprobante<>'I'
        OR doc.direction<>CASE WHEN sale THEN 'EMITIDO' ELSE 'RECIBIDO' END
        OR doc.moneda IS DISTINCT FROM app->>'currency' OR doc.tipo_cambio_invalido
        OR doc.moneda<>'MXN' AND (app->>'rate')::numeric IS DISTINCT FROM doc.tipo_cambio
        OR nullif(e.data->>'rfc','') IS NOT NULL AND upper(trim(e.data->>'rfc'))
          <>upper(trim(CASE WHEN sale THEN doc.receptor_rfc ELSE doc.emisor_rfc END))))
      THEN RAISE EXCEPTION 'LC_DOCUMENT_ACCOUNT'; END IF;
    capacity:=CASE WHEN origin.data->>'opening'='true' THEN (origin.data->>'openAmount')::numeric
      ELSE coalesce(doc.total,(origin.data->>'amount')::numeric) END;
    -- La misma póliza puede tener varios acuses enlazados. Se cuenta solo una
    -- vez y se excluyen el asiento que se corrige y sus versiones revertidas.
    IF capacity IS NOT NULL THEN
      WITH settled AS (
        SELECT DISTINCT ON (p.poliza_id) p.data
        FROM public.lc_proposals p WHERE p.company_id=e.company_id
          AND (sale AND p.kind='receipt' OR NOT sale AND p.kind IN ('payment','advance_apply'))
          AND p.status IN ('approved','linked') AND p.data->>'state'='active'
          AND p.id<>e.id AND p.poliza_id IS DISTINCT FROM e.previous_poliza_id
          AND public.lc_posted(e.company_id,p.poliza_id,NULL)
        ORDER BY p.poliza_id,p.version DESC
      )
      SELECT coalesce(sum((x->>'applied')::numeric),0) INTO already FROM settled s
        CROSS JOIN LATERAL jsonb_array_elements(public.lc_debt_rows(s.data)) x
        WHERE x->>'id'=src OR upper(x->>'uuid')=fiscal;
      IF already+nominal>capacity THEN RAISE EXCEPTION 'LC_DEBT_BALANCE'; END IF;
    END IF;
    IF e.kind='advance_apply' THEN
      peso:=round(nominal*CASE WHEN app->>'currency'='MXN' THEN 1 ELSE (app->>'rate')::numeric END,2);
      IF peso IS NULL OR peso<=0 OR abs(peso-coalesce((app->>'appliedMxn')::numeric,peso))>0.01
        OR (lines->pos->>'cargo')::numeric-(lines->pos->>'abono')::numeric
          IS DISTINCT FROM coalesce((app->>'appliedMxn')::numeric,peso)
        THEN RAISE EXCEPTION 'LC_SETTLEMENT_MISMATCH'; END IF;
    END IF;
    pos:=pos+1;
  END LOOP;
END $$;

CREATE FUNCTION public.lc_opening_check(e public.lc_proposals,header jsonb,lines jsonb,posted text)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  d jsonb:=e.data;
  available numeric:=(d->>'existingBalance')::numeric;
  amount numeric:=(d->>'openAmount')::numeric;
  rate numeric:=(d->>'rate')::numeric;
  taken numeric:=(header->>'openingSourceAmount')::numeric;
  offset_id text;
  target numeric;
BEGIN
  IF e.source LIKE 'opening:%' THEN
    -- La incorporación bancaria conserva su fecha efectiva, aunque el vínculo
    -- se haya creado para reconstruir meses anteriores.
    IF e.previous_poliza_id IS NULL AND left(header->>'fecha',10)::date IS DISTINCT FROM (d->>'cutoff')::date
      OR (d->>'cutoff')::date<(d->>'date')::date THEN RAISE EXCEPTION 'LC_VERIFY_BANK'; END IF;
    -- Una apertura manual en la misma fecha no forma parte de la víspera.
    -- La contrapartida de capital distingue el asiento de un cobro ordinario.
    target:=round(amount*rate,2)*CASE WHEN e.kind='payment' THEN -1 ELSE 1 END;
    IF target<>available AND EXISTS (
      SELECT FROM public.polizas p JOIN public.poliza_movements m ON m.poliza_id=p.id
      WHERE p.company_id=e.company_id AND p.id IS DISTINCT FROM posted
        AND p.id IS DISTINCT FROM e.previous_poliza_id AND public.lc_posted(e.company_id,p.id,NULL)
        AND (p.fecha AT TIME ZONE 'America/Mexico_City')::date=(d->>'cutoff')::date
        AND m.account_id=d->>'openingAccount' AND m.cargo-m.abono IN (target,target-available)
        AND EXISTS (SELECT FROM public.poliza_movements other JOIN public.accounts a ON a.id=other.account_id
          WHERE other.poliza_id=p.id AND a.company_id=e.company_id AND a.type='CAPITAL'
          AND sign(other.abono-other.cargo)=sign(m.cargo-m.abono))
    ) THEN RAISE EXCEPTION 'LC_VERIFY_BANK'; END IF;
    RETURN;
  END IF;
  IF available IS NULL OR amount IS NULL OR amount<=0 OR rate IS NULL OR rate<=0
    OR taken IS NULL OR taken<0 OR left(header->>'fecha',10)::date IS DISTINCT FROM (d->>'cutoff')::date
    THEN RAISE EXCEPTION 'LC_VERIFY_OPENING'; END IF;
  IF e.kind IN ('purchase_credit','sale_credit') THEN available:=-available; END IF;
  IF round(taken*rate,2)>greatest(0,round(amount*rate,2)-greatest(0,available))
    THEN RAISE EXCEPTION 'LC_VERIFY_OPENING'; END IF;
  IF taken=0 THEN RETURN; END IF;
  SELECT account_id INTO offset_id FROM public.lc_mappings WHERE company_id=e.company_id AND key='role:opening' FOR SHARE;
  IF jsonb_array_length(lines)<>2 OR NOT EXISTS (
    SELECT FROM jsonb_array_elements(lines) x JOIN public.accounts a ON a.id=x->>'accountId'
    WHERE a.company_id=e.company_id AND a.type='CAPITAL' AND a.is_affectable
      AND (offset_id IS NULL OR a.id=offset_id)) THEN RAISE EXCEPTION 'LC_VERIFY_OPENING'; END IF;
  IF EXISTS (
    SELECT FROM public.lc_proposals old WHERE old.company_id=e.company_id AND old.status IN ('approved','linked')
      AND old.kind=e.kind AND old.data->>'state'='active' AND old.source<>e.source
      AND upper(old.data->>'uuid')=upper(d->>'uuid') AND public.lc_posted(e.company_id,old.poliza_id,d->>'uuid')
  ) THEN RAISE EXCEPTION 'LC_ALREADY_POSTED'; END IF;
END $$;

-- Evitar dos caminos de aprobación. La rutina anterior conserva sus candados y
-- reglas originales. Una discrepancia posterior revierte toda la transacción,
-- incluyendo PDF, reserva de aplicaciones, acuse y póliza.
ALTER FUNCTION public.lc_customer_review(text,uuid,text,text,jsonb,jsonb,jsonb) RENAME TO lc_review_before_treasury;
CREATE FUNCTION public.lc_customer_review(p_company text,p_event uuid,p_action text,p_reason text,
  p_poliza jsonb,p_movements jsonb,p_cfdi jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  e public.lc_proposals;
  ack jsonb;
  supplier text;
  party public.third_parties;
  expected numeric;
BEGIN
  IF public.lc_customer_actor() IS NOT TRUE OR public.has_company_role(p_company,'CONTADOR') IS NOT TRUE
    THEN RAISE EXCEPTION 'LC_FORBIDDEN'; END IF;
  IF p_action='approve' THEN
    PERFORM 1 FROM public.lc_links l JOIN public.companies c ON c.id=l.company_id AND c.librecarga_enabled
      AND upper(trim(c.rfc))=l.rfc WHERE l.company_id=p_company AND l.active FOR UPDATE OF l;
    IF NOT FOUND THEN RAISE EXCEPTION 'LC_NOT_CONNECTED'; END IF;
    SELECT * INTO e FROM public.lc_proposals WHERE company_id=p_company AND id=p_event FOR UPDATE;
    IF e.status='pending' AND e.kind IN ('purchase','purchase_credit')
      AND e.data->>'state'='active' AND e.data->>'foreign'='true' THEN
      supplier:=CASE WHEN e.data->>'opening'='true' THEN p_poliza->>'foreignSupplierId' ELSE p_cfdi->>'third_party_id' END;
      PERFORM public.lc_foreign_check(p_company,p_event,supplier);
      SELECT * INTO party FROM public.third_parties WHERE company_id=p_company AND id=supplier;
      IF (p_cfdi ? 'foreign_tax_id' AND upper(trim(p_cfdi->>'foreign_tax_id')) IS DISTINCT FROM upper(trim(party.id_fiscal)))
        OR (p_cfdi ? 'foreign_country' AND upper(trim(p_cfdi->>'foreign_country')) IS DISTINCT FROM upper(trim(party.pais)))
        OR (p_poliza ? 'foreignTaxId' AND upper(trim(p_poliza->>'foreignTaxId')) IS DISTINCT FROM upper(trim(party.id_fiscal)))
        OR (p_poliza ? 'foreignCountry' AND upper(trim(p_poliza->>'foreignCountry')) IS DISTINCT FROM upper(trim(party.pais)))
        OR EXISTS (SELECT FROM public.lc_mappings m JOIN public.accounts a ON a.id=m.account_id
          WHERE m.company_id=p_company AND m.key='party:supplier:'||(e.data->>'thirdParty')
          AND a.code IS DISTINCT FROM trim(party.cuenta_contrapartida_code))
        THEN RAISE EXCEPTION 'LC_FOREIGN_IDENTITY'; END IF;
    END IF;
  END IF;
  ack:=public.lc_review_before_treasury(p_company,p_event,p_action,p_reason,p_poliza,p_movements,p_cfdi);
  IF e.status IN ('pending','blocked') AND ack->>'status' IN ('approved','linked')
    AND e.data->>'state' IS DISTINCT FROM 'cancelled' THEN
    IF e.data->>'opening'='true' THEN
      PERFORM public.lc_opening_check(e,p_poliza,p_movements,ack->>'poliza_id');
      IF e.source LIKE 'opening:%' THEN PERFORM public.lc_money_check(e,p_movements); END IF;
    ELSIF e.kind IN ('payment','receipt','transfer','advance','advance_refund','advance_apply','rep') THEN
      PERFORM public.lc_money_check(e,p_movements);
      IF e.kind IN ('payment','receipt','advance_apply') THEN PERFORM public.lc_debt_check(e,p_movements); END IF;
    END IF;
    IF supplier IS NOT NULL THEN
      expected:=round((CASE WHEN e.data->>'opening'='true' THEN p_poliza->>'openingSourceAmount'
        ELSE e.data->>'amount' END)::numeric*(e.data->>'rate')::numeric,2)
        *CASE WHEN e.kind='purchase' THEN 1 ELSE -1 END;
      IF expected<>0 AND NOT EXISTS (
        SELECT FROM jsonb_array_elements(p_movements) m JOIN public.accounts a ON a.id=m->>'accountId'
        WHERE a.company_id=p_company AND a.code=trim(party.cuenta_contrapartida_code)
          AND (m->>'abono')::numeric-(m->>'cargo')::numeric=expected
      ) THEN RAISE EXCEPTION 'LC_FOREIGN_IDENTITY'; END IF;
      IF e.data->>'opening'='true' THEN
        UPDATE public.lc_pdf_files SET third_party_id=party.id,tax_id=upper(trim(party.id_fiscal)),
          country=upper(trim(party.pais)),folio=upper(trim(e.data->>'reference'))
          WHERE company_id=p_company AND event_id=e.id;
      END IF;
    END IF;
  END IF;
  RETURN ack;
END $$;
REVOKE ALL ON FUNCTION public.lc_review_before_treasury(text,uuid,text,text,jsonb,jsonb,jsonb),
  public.lc_customer_review(text,uuid,text,text,jsonb,jsonb,jsonb),
  public.lc_money_account(text,text,text),public.lc_money_line(jsonb,text,text,numeric,numeric,numeric),
  public.lc_money_check(public.lc_proposals,jsonb),public.lc_debt_rows(jsonb),
  public.lc_debt_check(public.lc_proposals,jsonb),public.lc_opening_check(public.lc_proposals,jsonb,jsonb,text)
  FROM PUBLIC,anon,authenticated,service_role;
NOTIFY pgrst,'reload schema';
