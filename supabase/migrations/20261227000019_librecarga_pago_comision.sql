-- Una liquidación SPEI salda pagos por identificar. La cartola autorizada
-- ya acreditó el banco, así que repetir el abono sería duplicar la salida.
CREATE FUNCTION public.lc_check_commission_bank() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  statement public.lc_proposals;
  ref text:=NEW.data->>'support';
  amount numeric:=(NEW.data->>'amount')::numeric;
  clearing text;
  payable text;
  cash text;
BEGIN
  IF NEW.kind<>'commission_payment' OR NEW.status<>'approved' OR OLD.status='approved'
     OR NEW.data->>'state'='cancelled' THEN RETURN NEW; END IF;
  IF upper(NEW.data->>'method') IN ('01','EFECTIVO') AND NEW.data->>'bankId' IS NULL THEN RETURN NEW; END IF;
  IF ref IS NULL OR ref !~ '^bank:[a-f0-9-]{36}$' OR NEW.data->>'currency' IS DISTINCT FROM 'MXN'
    THEN RAISE EXCEPTION 'LC_COMMISSION_BANK_PENDING'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.company_id||':commission:'||ref,0));
  IF EXISTS (SELECT FROM public.lc_proposals p WHERE p.company_id=NEW.company_id
     AND p.kind=NEW.kind AND p.source<>NEW.source AND p.data->>'support'=ref
     AND p.status='approved' AND p.data->>'state'='active' AND public.lc_posted(p.company_id,p.poliza_id,NULL))
    THEN RAISE EXCEPTION 'LC_COMMISSION_BANK_USED'; END IF;
  SELECT * INTO statement FROM public.lc_proposals p WHERE p.company_id=NEW.company_id
    AND p.source=ref AND p.kind='payment' AND p.status<>'superseded'
    ORDER BY p.version DESC LIMIT 1 FOR UPDATE;
  IF NOT FOUND OR statement.status<>'approved'
    OR NOT public.lc_posted(NEW.company_id,statement.poliza_id,NULL)
    OR statement.data->>'category' IS DISTINCT FROM 'banco_sin_aplicacion'
    OR statement.data->>'state' IS DISTINCT FROM 'active'
    OR statement.data->>'currency' IS DISTINCT FROM 'MXN'
    OR statement.data->>'bankId' IS DISTINCT FROM NEW.data->>'bankId'
    OR statement.data->>'date' IS DISTINCT FROM NEW.data->>'date'
    OR (statement.data->>'amount')::numeric IS DISTINCT FROM amount
    OR upper(btrim(statement.data->>'reference')) IS DISTINCT FROM NEW.data->>'reference'
    THEN RAISE EXCEPTION 'LC_COMMISSION_BANK_PENDING'; END IF;
  SELECT max(account_id) FILTER (WHERE key='role:unapplied_payment'),
         max(account_id) FILTER (WHERE key='role:commission_payable'),
         max(account_id) FILTER (WHERE key='bank:'||(NEW.data->>'bankId'))
    INTO clearing,payable,cash FROM public.lc_mappings WHERE company_id=NEW.company_id;
  IF clearing=cash OR payable IN (clearing,cash)
     OR NOT EXISTS (SELECT FROM public.poliza_movements WHERE poliza_id=statement.poliza_id AND account_id=clearing AND cargo=amount)
     OR NOT EXISTS (SELECT FROM public.poliza_movements WHERE poliza_id=statement.poliza_id AND account_id=cash AND abono=amount)
     OR NOT EXISTS (SELECT FROM public.poliza_movements WHERE poliza_id=NEW.poliza_id AND account_id=payable AND cargo=amount)
     OR NOT EXISTS (SELECT FROM public.poliza_movements WHERE poliza_id=NEW.poliza_id AND account_id=clearing AND abono=amount)
    THEN RAISE EXCEPTION 'LC_COMMISSION_BANK_PENDING'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.lc_check_commission_bank() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER lc_verified_commission BEFORE UPDATE OF status ON public.lc_proposals
FOR EACH ROW WHEN (NEW.kind='commission_payment' AND NEW.status='approved')
EXECUTE FUNCTION public.lc_check_commission_bank();
