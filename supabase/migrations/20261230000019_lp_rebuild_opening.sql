-- Los importes entran como texto decimal. Ninguna cifra pasa por punto flotante
-- y la validación precede a cualquier cast que pudiera redondear centavos.
CREATE FUNCTION public.rebuild_money(raw jsonb,scale_n integer) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE v text:=raw#>>'{}';
BEGIN
  IF jsonb_typeof(raw) IS DISTINCT FROM 'string' OR scale_n IS NULL OR scale_n NOT BETWEEN 0 AND 8
     OR v !~ '^-?[0-9]{1,15}([.][0-9]{1,8})?$' OR length(split_part(v,'.',2))>scale_n
    THEN RAISE EXCEPTION 'Importe decimal inválido. Revisa el signo y la precisión.'; END IF;
  RETURN v::numeric;
END $$;

-- Una paridad USD de uno queda fuera de la vía automática de este piloto.
CREATE FUNCTION public.rebuild_value(currency text,nominal numeric,rate numeric) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE mxn numeric;
BEGIN
  IF currency IS NULL OR currency NOT IN ('MXN','USD') OR rate IS NULL OR rate<=0
     OR rate>=1000000000000000 OR rate<>trunc(rate,8)
     OR (currency='MXN' AND rate<>1) OR (currency='USD' AND rate=1)
    THEN RAISE EXCEPTION 'Tipo de cambio inválido. Para USD acredita una tasa positiva distinta de uno.'; END IF;
  IF nominal IS NULL OR abs(nominal)>=1000000000000000 OR nominal<>trunc(nominal,2)
    THEN RAISE EXCEPTION 'Importe decimal inválido para el nominal.'; END IF;
  mxn:=round(nominal*rate,2);
  IF abs(mxn)>=1000000000000000 THEN RAISE EXCEPTION 'El equivalente en MXN excede el límite.'; END IF;
  RETURN mxn;
END $$;

CREATE TABLE public.rebuild_openings (
  book_id uuid NOT NULL,
  account_id uuid NOT NULL,
  proposal uuid NOT NULL,
  opening_date date NOT NULL CHECK(isfinite(opening_date)),
  currency text NOT NULL CHECK(currency IN ('MXN','USD')),
  nominal numeric(17,2) NOT NULL,
  bank_balance numeric(17,2) NOT NULL,
  mxn numeric(17,2) NOT NULL,
  rate numeric(23,8) NOT NULL,
  transit jsonb NOT NULL CHECK(jsonb_typeof(transit)='array'),
  evidence text NOT NULL CHECK(evidence ~ '^sha256:[0-9a-f]{64}$'),
  proposed_by uuid NOT NULL,
  proposed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
  decided_by uuid,
  decided_at timestamptz,
  decision_evidence text CHECK(decision_evidence ~ '^sha256:[0-9a-f]{64}$'),
  reason text,
  PRIMARY KEY(book_id,proposal),
  FOREIGN KEY(book_id,account_id) REFERENCES public.rebuild_accounts(book_id,id),
  CHECK(mxn=public.rebuild_value(currency,nominal,rate)),
  CHECK((status='pending' AND decided_by IS NULL AND decided_at IS NULL AND decision_evidence IS NULL AND reason IS NULL)
     OR (status IN ('approved','rejected') AND decided_by IS NOT NULL AND decided_by<>proposed_by
         AND decided_at IS NOT NULL AND decision_evidence IS NOT NULL)),
  CHECK(status<>'rejected' OR (reason IS NOT NULL AND length(btrim(reason)) BETWEEN 1 AND 300))
);
CREATE UNIQUE INDEX rebuild_opening_once ON public.rebuild_openings(book_id,account_id) WHERE status<>'rejected';
ALTER TABLE public.rebuild_openings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rebuild_openings FROM PUBLIC,anon,authenticated,authenticator,service_role;

-- El RPC exterior autoriza empresa, ejercicio, perfil y revisión antes de invocar este helper.
-- El saldo del borrador solo se materializa al aprobar. No se inserta una segunda póliza de apertura.
CREATE FUNCTION public.rebuild_opening(b uuid,yr integer,data jsonb,actor_id uuid,approving boolean)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  acc public.rebuild_accounts;
  pending public.rebuild_openings;
  start_day date:=make_date(yr,1,1);
  first_day date;
  book_amount numeric; statement_amount numeric; equivalent numeric; fx numeric;
  item jsonb; reference_id text; seen text[]:=ARRAY[]::text[];
  difference numeric:=0; movement numeric; motive text;
BEGIN
  IF actor_id IS NULL OR actor_id IS DISTINCT FROM auth.uid() OR approving IS NULL
    THEN RAISE EXCEPTION 'Se requiere la identidad del operador.' USING ERRCODE='42501'; END IF;
  IF jsonb_typeof(data) IS DISTINCT FROM 'object' OR coalesce(data->>'evidence','') !~ '^sha256:[0-9a-f]{64}$'
    THEN RAISE EXCEPTION 'Se requiere una referencia de evidencia para la apertura.'; END IF;
  SELECT a.* INTO acc FROM public.rebuild_accounts a
    JOIN public.rebuild_books k ON k.id=a.book_id AND k.kind='draft'
    JOIN public.rebuild_runs r ON r.id=k.run_id AND r.fiscal_year=yr
    WHERE a.book_id=b AND r.id=(data->>'run')::uuid AND a.id=(data->>'accountId')::uuid
      AND a.is_bank AND a.postable AND a.bank_id IS NOT NULL
    FOR UPDATE OF a;
  IF NOT FOUND THEN RAISE EXCEPTION 'La cuenta bancaria no pertenece al borrador del ejercicio.'; END IF;
  IF acc.opening IS NOT NULL THEN RAISE EXCEPTION 'La cuenta ya tiene una apertura aprobada.'; END IF;
  first_day:=greatest(start_day,acc.valid_from);
  IF first_day>make_date(yr,12,31) OR first_day>acc.valid_to
    THEN RAISE EXCEPTION 'Apertura fuera de vigencia de la cuenta.'; END IF;

  IF approving THEN
    motive:=btrim(data->>'reason');
    IF data-ARRAY['request','run','revision','evidence','accountId','proposal','decision','reason']<>'{}'
       OR coalesce(data->>'decision','') NOT IN ('approve','reject')
       OR (data?'reason' AND (jsonb_typeof(data->'reason') IS DISTINCT FROM 'string' OR length(motive)>300))
       OR (data->>'decision'='reject' AND coalesce(motive,'') !~ '[^[:space:]]')
      THEN RAISE EXCEPTION 'Revisa la decisión de apertura y el motivo de rechazo.'; END IF;
    SELECT * INTO pending FROM public.rebuild_openings
      WHERE book_id=b AND account_id=acc.id AND proposal=(data->>'proposal')::uuid AND status='pending'
      FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Se requiere una apertura pendiente de esta cuenta.'; END IF;
    IF pending.proposed_by=actor_id THEN
      RAISE EXCEPTION 'La apertura debe revisarla otra persona.' USING ERRCODE='42501';
    END IF;
    IF data->>'decision'='approve' THEN
      IF pending.currency<>acc.currency OR pending.opening_date<>first_day
        THEN RAISE EXCEPTION 'Apertura fuera de vigencia o moneda distinta a la cuenta.'; END IF;
      UPDATE public.rebuild_accounts SET opening=pending.mxn WHERE book_id=b AND id=acc.id;
    END IF;
    UPDATE public.rebuild_openings SET decided_by=actor_id,decided_at=clock_timestamp(),
      status=CASE WHEN data->>'decision'='approve' THEN 'approved' ELSE 'rejected' END,
      decision_evidence=data->>'evidence',reason=nullif(motive,'')
      WHERE book_id=b AND proposal=pending.proposal;
    RETURN;
  END IF;

  IF EXISTS(SELECT FROM public.rebuild_openings WHERE book_id=b AND account_id=acc.id AND status<>'rejected')
    THEN RAISE EXCEPTION 'La cuenta ya tiene una propuesta de apertura.'; END IF;
  IF data-ARRAY['request','run','revision','evidence','accountId','date','currency','nominal','bankBalance','mxn','rate','transit']<>'{}'
     OR data->>'currency' IS DISTINCT FROM acc.currency OR jsonb_typeof(data->'transit') IS DISTINCT FROM 'array'
    THEN RAISE EXCEPTION 'Comprueba los campos, la moneda y las partidas en tránsito de la apertura.'; END IF;
  IF data->>'date' IS DISTINCT FROM to_char(first_day,'YYYY-MM-DD')
    THEN RAISE EXCEPTION 'Apertura fuera de vigencia. Usa la fecha inicial del ejercicio o la del alta posterior.'; END IF;
  book_amount:=public.rebuild_money(data->'nominal',2);
  statement_amount:=public.rebuild_money(data->'bankBalance',2);
  equivalent:=public.rebuild_money(data->'mxn',2);
  fx:=public.rebuild_money(data->'rate',8);
  IF first_day>start_day AND (book_amount<>0 OR statement_amount<>0 OR equivalent<>0 OR data->'transit'<>'[]')
    THEN RAISE EXCEPTION 'La apertura de una cuenta nueva durante el ejercicio debe ser cero y sin partidas en tránsito.'; END IF;
  -- Cada partida lleva el signo del ajuste al saldo bancario para llegar al saldo en libros.
  FOR item IN SELECT value FROM jsonb_array_elements(data->'transit') LOOP
    IF jsonb_typeof(item)<>'object' THEN RAISE EXCEPTION 'Partida en tránsito inválida.'; END IF;
    reference_id:=upper(btrim(item->>'id'));
    IF item-ARRAY['id','amount','evidence']<>'{}' OR jsonb_typeof(item->'id') IS DISTINCT FROM 'string'
       OR length(reference_id) NOT BETWEEN 1 AND 120 OR reference_id ~ '[[:cntrl:]]'
       OR reference_id=ANY(seen) OR coalesce(item->>'evidence','') !~ '^sha256:[0-9a-f]{64}$'
      THEN RAISE EXCEPTION 'Partida en tránsito inválida. Comprueba su referencia única y su evidencia.'; END IF;
    movement:=public.rebuild_money(item->'amount',2);
    IF movement=0 THEN RAISE EXCEPTION 'Partida en tránsito inválida. El ajuste debe tener importe.'; END IF;
    seen:=array_append(seen,reference_id);
    difference:=difference+movement;
  END LOOP;
  IF statement_amount+difference<>book_amount
    THEN RAISE EXCEPTION 'El saldo bancario y las partidas en tránsito no explican el saldo contable nominal.'; END IF;
  IF equivalent<>public.rebuild_value(acc.currency,book_amount,fx)
    THEN RAISE EXCEPTION 'El equivalente en MXN difiere del nominal por el tipo de cambio.'; END IF;
  INSERT INTO public.rebuild_openings(book_id,account_id,proposal,opening_date,currency,
    nominal,bank_balance,mxn,rate,transit,evidence,proposed_by)
    VALUES(b,acc.id,(data->>'request')::uuid,first_day,acc.currency,
      book_amount,statement_amount,equivalent,fx,data->'transit',data->>'evidence',actor_id);
END $$;

CREATE FUNCTION public.rebuild_opening_summary(b uuid) RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('accountId',account_id,'proposal',proposal,
    'date',to_char(opening_date,'YYYY-MM-DD'),'currency',currency,'nominal',nominal::text,
    'bankBalance',bank_balance::text,'mxn',mxn::text,'rate',rate::text,'transit',transit,
    'status',status,'reason',reason) ORDER BY proposed_at,proposal),'[]')
  FROM public.rebuild_openings WHERE book_id=b
$$;

REVOKE ALL ON FUNCTION public.rebuild_money(jsonb,integer),public.rebuild_value(text,numeric,numeric),
  public.rebuild_opening(uuid,integer,jsonb,uuid,boolean),public.rebuild_opening_summary(uuid)
  FROM PUBLIC,anon,authenticated,authenticator,service_role;
