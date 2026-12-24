-- Importes y reservas de la simulación exclusivamente. No usar los movimientos bancarios
-- del diario vigente como destino de una confirmación de reconstrucción.
CREATE TABLE public.rebuild_cash_lines (
  book_id uuid NOT NULL, id uuid NOT NULL,
  account_id uuid NOT NULL,
  source_key text NOT NULL CHECK(source_key ~ '^[a-zA-Z0-9:._-]{1,100}$'),
  value_date date NOT NULL CHECK(isfinite(value_date)),
  amount numeric(18,2) NOT NULL CHECK(amount<>0),
  evidence text NOT NULL CHECK(evidence ~ '^sha256:[0-9a-f]{64}$'),
  PRIMARY KEY(book_id,id),
  FOREIGN KEY(book_id,account_id) REFERENCES public.rebuild_accounts(book_id,id),
  UNIQUE(book_id,account_id,source_key)
);
CREATE TABLE public.rebuild_groups (
  book_id uuid NOT NULL REFERENCES public.rebuild_books(id),
  proposal uuid NOT NULL, prepared_by uuid NOT NULL,
  reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 8 AND 300),
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
  reviewed_by uuid, reviewed_at timestamptz, review_reason text,
  PRIMARY KEY(book_id,proposal),
  CHECK ((status='pending' AND reviewed_by IS NULL AND reviewed_at IS NULL) OR
    (status<>'pending' AND reviewed_by IS NOT NULL AND reviewed_by<>prepared_by AND reviewed_at IS NOT NULL))
);
CREATE TABLE public.rebuild_parts (
  book_id uuid NOT NULL, proposal uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(),
  line_id uuid NOT NULL, source_book uuid NOT NULL, movement text NOT NULL,
  nominal numeric(18,2) NOT NULL CHECK(nominal>0),
  rate numeric(23,8) NOT NULL CHECK(rate>0),
  mxn numeric(18,2) NOT NULL CHECK(mxn>0 AND mxn=round(nominal*rate,2)),
  PRIMARY KEY(book_id,id), UNIQUE(book_id,proposal,line_id,movement),
  FOREIGN KEY(book_id,proposal) REFERENCES public.rebuild_groups(book_id,proposal),
  FOREIGN KEY(book_id,line_id) REFERENCES public.rebuild_cash_lines(book_id,id),
  FOREIGN KEY(source_book,movement) REFERENCES public.rebuild_lines(book_id,source_id),
  CHECK(source_book<>book_id)
);
CREATE INDEX rebuild_parts_by_line ON public.rebuild_parts(book_id,line_id);
CREATE INDEX rebuild_parts_by_movement ON public.rebuild_parts(book_id,movement);
ALTER TABLE public.rebuild_lines ADD COLUMN allocation_id uuid,
  ADD CONSTRAINT rebuild_line_allocation FOREIGN KEY(book_id,allocation_id) REFERENCES public.rebuild_parts(book_id,id),
  ADD CONSTRAINT rebuild_line_once UNIQUE(book_id,allocation_id);
ALTER TABLE public.rebuild_cash_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rebuild_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rebuild_parts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rebuild_cash_lines,public.rebuild_groups,public.rebuild_parts
  FROM PUBLIC,anon,authenticated,authenticator,service_role;

-- Una ocurrencia tiene identidad estable dentro de su cuenta. Dos operaciones idénticas
-- en importe y fecha pueden tener distinta clave. La referencia del documento se conserva aparte.
CREATE FUNCTION public.rebuild_record_line(b uuid,yr integer,data jsonb) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  acc public.rebuild_accounts; day_of date; value numeric;
BEGIN
  IF data-ARRAY['request','run','revision','evidence','accountId','sourceKey','currency','date','amount']<>'{}'
     OR jsonb_typeof(data->'sourceKey') IS DISTINCT FROM 'string'
     OR data->>'sourceKey' !~ '^[A-Za-z0-9:._-]{1,100}$'
     OR coalesce(data->>'date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
  THEN RAISE EXCEPTION 'Verifica la fecha y la referencia de la operación.' USING ERRCODE='22023'; END IF;
  day_of:=(data->>'date')::date;
  value:=public.rebuild_money(data->'amount',2);
  SELECT * INTO acc FROM public.rebuild_accounts
    WHERE book_id=b AND id=(data->>'accountId')::uuid AND is_bank AND postable AND bank_id IS NOT NULL;
  IF NOT FOUND OR value IS NULL OR value=0 OR yr<>extract(year FROM day_of)
     OR day_of NOT BETWEEN acc.valid_from AND coalesce(acc.valid_to,'infinity'::date)
     OR acc.currency IS DISTINCT FROM data->>'currency'
     OR NOT EXISTS(SELECT FROM public.rebuild_openings o WHERE o.book_id=b AND o.account_id=acc.id AND o.status='approved')
  THEN RAISE EXCEPTION 'Se requiere apertura aprobada, fecha vigente, moneda de la cuenta e importe distinto de cero.'
    USING ERRCODE='22023'; END IF;
  INSERT INTO public.rebuild_cash_lines(book_id,id,account_id,source_key,value_date,amount,evidence)
    VALUES(b,(data->>'request')::uuid,acc.id,data->>'sourceKey',day_of,value,data->>'evidence');
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'Ya existe esta referencia en la cuenta bancaria.' USING ERRCODE='22023';
END $$;

-- Los pendientes también consumen el remanente. Un rechazo conserva la evidencia
-- y libera la reserva. La misma regla se aplica al proponer y al aprobar el grupo.
CREATE FUNCTION public.rebuild_check_parts(a uuid,b uuid,req uuid) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF (SELECT count(DISTINCT (l.account_id,sign(l.amount)))
      FROM public.rebuild_parts p JOIN public.rebuild_cash_lines l ON l.book_id=b AND l.id=p.line_id
      WHERE p.book_id=b AND p.proposal=req)<>1
  THEN RAISE EXCEPTION 'Separa por cuenta, moneda y sentido los movimientos del grupo.' USING ERRCODE='22023'; END IF;
  IF EXISTS(SELECT FROM public.rebuild_parts p JOIN public.rebuild_clearances c
      ON c.book_id=p.book_id AND c.line_id=p.line_id WHERE p.book_id=b AND p.proposal=req AND c.status<>'rejected')
    THEN RAISE EXCEPTION 'La línea ya corresponde a una partida de apertura.' USING ERRCODE='22023'; END IF;

  IF EXISTS(
    SELECT FROM public.rebuild_parts p
    JOIN public.rebuild_cash_lines l ON l.book_id=b AND l.id=p.line_id
    JOIN public.rebuild_accounts d ON d.book_id=b AND d.id=l.account_id
    JOIN public.rebuild_lines m ON m.book_id=a AND m.source_id=p.movement
    JOIN public.rebuild_accounts x ON x.book_id=a AND x.id=m.account_id
    JOIN public.rebuild_journals j ON j.book_id=a AND j.source_id=m.journal_id
    WHERE p.book_id=b AND p.proposal=req AND (
      p.source_book<>a OR NOT x.is_bank OR NOT x.postable OR NOT d.is_bank OR NOT d.postable OR d.bank_id IS NULL
      OR NOT ((m.debit>0 AND m.credit=0 AND l.amount>0) OR (m.credit>0 AND m.debit=0 AND l.amount<0))
      OR (j.original->>'fecha')::timestamptz::date NOT BETWEEN d.valid_from AND coalesce(d.valid_to,'infinity'::date)
      OR x.currency NOT IN ('MXN','USD') OR (x.currency='USD' AND d.currency<>'USD')
      OR NOT EXISTS(SELECT FROM public.rebuild_openings o WHERE o.book_id=b AND o.account_id=d.id AND o.status='approved')
      OR EXISTS(SELECT FROM public.rebuild_journals already WHERE already.book_id=b AND already.source_id=m.journal_id)
      OR p.mxn IS DISTINCT FROM public.rebuild_value(d.currency,p.nominal,p.rate)
    )
  ) THEN RAISE EXCEPTION 'Revisa la póliza, el sentido, la vigencia y la valuación de las partidas.'
      USING ERRCODE='22023'; END IF;

  IF EXISTS(
    SELECT FROM public.rebuild_parts p JOIN public.rebuild_groups g USING(book_id,proposal)
    JOIN public.rebuild_cash_lines l ON l.book_id=p.book_id AND l.id=p.line_id
    WHERE p.book_id=b AND g.status<>'rejected' AND p.line_id IN
      (SELECT line_id FROM public.rebuild_parts WHERE book_id=b AND proposal=req)
    GROUP BY l.id,l.amount
    HAVING sum(p.nominal)>abs(l.amount) OR min(p.rate)<>max(p.rate)
      -- Un centavo de diferencia no es una comisión ni una diferencia cambiaria automática.
      OR sum(p.mxn)+round((abs(l.amount)-sum(p.nominal))*min(p.rate),2)
           <>round(abs(l.amount)*min(p.rate),2)
      OR (sum(p.nominal)=abs(l.amount))<>(sum(p.mxn)=round(abs(l.amount)*min(p.rate),2))
  ) THEN RAISE EXCEPTION 'Importe bancario excedido o tipos de cambio incompatibles en la misma operación.'
      USING ERRCODE='22023'; END IF;

  -- En dólares un rechazo no debe dejar otra propuesta con redondeo insoluble.
  -- Se permiten varias partes en un grupo. Para seguir fraccionando la misma línea
  -- de divisas es necesario resolver su grupo pendiente.
  IF EXISTS(
    SELECT FROM public.rebuild_parts p
    JOIN public.rebuild_cash_lines l ON l.book_id=b AND l.id=p.line_id
    JOIN public.rebuild_accounts d ON d.book_id=b AND d.id=l.account_id
    JOIN public.rebuild_parts prior ON prior.book_id=b AND prior.line_id=p.line_id AND prior.proposal<>req
    JOIN public.rebuild_groups g ON g.book_id=b AND g.proposal=prior.proposal
    WHERE p.book_id=b AND p.proposal=req AND d.currency='USD' AND g.status='pending'
  ) THEN RAISE EXCEPTION 'Resuelve la propuesta pendiente en dólares antes de volver a repartir la línea.'
      USING ERRCODE='22023'; END IF;

  -- El nominal de origen, si existe, también limita lo aplicado. Cuando un auxiliar
  -- genérico solo tiene pesos, el revisor debe respaldar cada conversión.
  IF EXISTS(
    WITH amounts AS (
      SELECT p.movement,sum(p.mxn) mxn,sum(p.nominal) nominal,bool_and(dest.currency='USD') all_usd,
        min(p.rate) lo,max(p.rate) hi
      FROM public.rebuild_parts p JOIN public.rebuild_groups g USING(book_id,proposal)
        JOIN public.rebuild_cash_lines l ON l.book_id=b AND l.id=p.line_id
        JOIN public.rebuild_accounts dest ON dest.book_id=b AND dest.id=l.account_id
      WHERE p.book_id=b AND g.status<>'rejected' AND p.movement IN
        (SELECT movement FROM public.rebuild_parts WHERE book_id=b AND proposal=req)
      GROUP BY p.movement
    ), original AS (
      SELECT amounts.*,m.debit+m.credit AS total,origin.currency,
        coalesce((m.original->>(CASE WHEN m.debit>0 THEN 'cargo_me' ELSE 'abono_me' END))::numeric,0) AS foreign_amount,
        coalesce((m.original->>(CASE WHEN m.debit>0 THEN 'abono_me' ELSE 'cargo_me' END))::numeric,0) AS opposite,
        (m.original->>'tipo_cambio')::numeric AS original_rate
      FROM amounts JOIN public.rebuild_lines m ON m.book_id=a AND m.source_id=amounts.movement
      JOIN public.rebuild_accounts origin ON origin.book_id=a AND origin.id=m.account_id
    )
    SELECT FROM original WHERE mxn>total OR opposite<>0 OR foreign_amount<0 OR
      (currency='USD' AND foreign_amount=0) OR
      (foreign_amount>0 AND (NOT all_usd OR nominal>foreign_amount OR (mxn=total)<>(nominal=foreign_amount)
        OR lo<>hi OR round(foreign_amount*lo,2)<>total OR round((foreign_amount-nominal)*lo,2)<>total-mxn
        OR (original_rate IS NOT NULL AND (original_rate<=0 OR original_rate=1 OR round(lo,6)<>original_rate
          OR round(foreign_amount*original_rate,2)<>total))))
  ) THEN RAISE EXCEPTION 'El remanente o los datos de moneda extranjera de la partida no coinciden.'
      USING ERRCODE='22023'; END IF;
END $$;

CREATE FUNCTION public.rebuild_allocate(a uuid,b uuid,data jsonb,actor_id uuid) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  req uuid:=(data->>'request')::uuid;
  part jsonb; line_key uuid; mov text; curr text; nominal numeric; fx numeric; equivalent numeric;
BEGIN
  IF data-ARRAY['request','run','revision','evidence','reason','parts']<>'{}'
    OR jsonb_typeof(data->'reason') IS DISTINCT FROM 'string'
    OR length(btrim(data->>'reason')) NOT BETWEEN 8 AND 300
    OR jsonb_typeof(data->'parts') IS DISTINCT FROM 'array'
    OR jsonb_array_length(data->'parts') NOT BETWEEN 1 AND 100
  THEN RAISE EXCEPTION 'Indica el motivo y de una a cien aplicaciones.' USING ERRCODE='22023'; END IF;
  INSERT INTO public.rebuild_groups(book_id,proposal,prepared_by,reason)
    VALUES(b,req,actor_id,btrim(data->>'reason'));
  FOR part IN SELECT value FROM jsonb_array_elements(data->'parts') LOOP
    IF jsonb_typeof(part)<>'object' OR part-ARRAY['line','movement','nominal','rate','mxn']<>'{}'
       OR jsonb_typeof(part->'movement') IS DISTINCT FROM 'string'
    THEN RAISE EXCEPTION 'Aplicación inválida.' USING ERRCODE='22023'; END IF;
    line_key:=(part->>'line')::uuid;
    mov:=part->>'movement';
    SELECT dest.currency INTO curr FROM public.rebuild_cash_lines l
      JOIN public.rebuild_accounts dest ON dest.book_id=b AND dest.id=l.account_id
      WHERE l.book_id=b AND l.id=line_key;
    IF curr IS NULL OR NOT EXISTS(SELECT FROM public.rebuild_lines m WHERE m.book_id=a AND m.source_id=mov)
      THEN RAISE EXCEPTION 'Referencia bancaria o partida ajena al ejercicio.' USING ERRCODE='22023'; END IF;
    nominal:=public.rebuild_money(part->'nominal',2);
    fx:=public.rebuild_money(part->'rate',8);
    equivalent:=public.rebuild_money(part->'mxn',2);
    IF nominal<=0 OR equivalent<=0 OR public.rebuild_value(curr,nominal,fx)<>equivalent
      THEN RAISE EXCEPTION 'Importe, tipo de cambio o equivalente en MXN incorrecto.' USING ERRCODE='22023'; END IF;
    INSERT INTO public.rebuild_parts(book_id,proposal,line_id,source_book,movement,nominal,rate,mxn)
      VALUES(b,req,line_key,a,mov,nominal,fx,equivalent);
  END LOOP;
  PERFORM public.rebuild_check_parts(a,b,req);
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'Se repite una aplicación en el grupo.' USING ERRCODE='22023';
END $$;

-- El remanente se conserva aparte del diario. Solo se crea una póliza íntegra y balanceada
-- cuando todas sus partidas bancarias están cubiertas y aprobadas. Sus contrapartidas
-- se copian una sola vez. Cada desdoblamiento apunta a la aplicación y al movimiento original.
CREATE FUNCTION public.rebuild_materialize(a uuid,b uuid,doc text) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE n integer; actual integer;
BEGIN
  IF EXISTS(
    SELECT FROM public.rebuild_lines m JOIN public.rebuild_accounts x ON x.book_id=a AND x.id=m.account_id
    WHERE m.book_id=a AND m.journal_id=doc AND x.is_bank
      AND m.debit+m.credit IS DISTINCT FROM (
        SELECT sum(p.mxn) FROM public.rebuild_parts p JOIN public.rebuild_groups g USING(book_id,proposal)
        WHERE p.book_id=b AND p.source_book=a AND p.movement=m.source_id AND g.status='approved')
  ) THEN RETURN; END IF;
  SELECT count(*) FILTER(WHERE NOT x.is_bank) INTO n
    FROM public.rebuild_lines m JOIN public.rebuild_accounts x ON x.book_id=a AND x.id=m.account_id
    WHERE m.book_id=a AND m.journal_id=doc
    HAVING bool_or(x.is_bank) AND sum(m.debit)=sum(m.credit) AND sum(m.debit)>0
      AND bool_and((m.debit>0 AND m.credit=0) OR (m.credit>0 AND m.debit=0));
  IF n IS NULL THEN RAISE EXCEPTION 'La póliza original no cumple la partida doble.' USING ERRCODE='22023'; END IF;
  INSERT INTO public.rebuild_journals(book_id,source_id,period,original)
    SELECT b,j.source_id,j.period,j.original FROM public.rebuild_journals j WHERE j.book_id=a AND j.source_id=doc;
  INSERT INTO public.rebuild_lines(book_id,journal_id,source_id,account_id,debit,credit,original)
    SELECT b,doc,m.source_id,d.id,m.debit,m.credit,m.original
      FROM public.rebuild_lines m JOIN public.rebuild_accounts x ON x.book_id=a AND x.id=m.account_id
      JOIN public.rebuild_accounts d ON d.book_id=b AND d.source_id=x.source_id AND d.postable AND NOT d.is_bank
      WHERE m.book_id=a AND m.journal_id=doc AND NOT x.is_bank;
  GET DIAGNOSTICS actual=ROW_COUNT;
  IF actual<>n THEN RAISE EXCEPTION 'Contrapartida ausente en el catálogo de B.' USING ERRCODE='22023'; END IF;
  INSERT INTO public.rebuild_lines(book_id,journal_id,source_id,account_id,debit,credit,original,allocation_id)
    SELECT b,doc,'part:'||p.id,l.account_id,CASE WHEN m.debit>0 THEN p.mxn ELSE 0 END,
      CASE WHEN m.credit>0 THEN p.mxn ELSE 0 END,m.original,p.id
    FROM public.rebuild_parts p JOIN public.rebuild_groups g USING(book_id,proposal)
      JOIN public.rebuild_cash_lines l ON l.book_id=b AND l.id=p.line_id
      JOIN public.rebuild_lines m ON m.book_id=a AND m.source_id=p.movement
    WHERE p.book_id=b AND p.source_book=a AND g.status='approved' AND m.journal_id=doc;
  IF NOT EXISTS(SELECT FROM public.rebuild_lines WHERE book_id=b AND journal_id=doc
      HAVING sum(debit)=sum(credit) AND sum(debit)>0)
    THEN RAISE EXCEPTION 'La propuesta dejaría una póliza descuadrada.' USING ERRCODE='22023'; END IF;
END $$;

CREATE FUNCTION public.rebuild_review_group(a uuid,b uuid,data jsonb,actor_id uuid) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE req uuid:=(data->>'proposal')::uuid; pending public.rebuild_groups; doc text;
BEGIN
  IF data-ARRAY['request','run','revision','proposal','evidence','decision','reason']<>'{}'
     OR coalesce(data->>'decision','') NOT IN ('approve','reject')
     OR ((data?'reason' OR data->>'decision'='reject') AND (jsonb_typeof(data->'reason') IS DISTINCT FROM 'string'
           OR length(btrim(data->>'reason')) NOT BETWEEN 8 AND 300))
  THEN RAISE EXCEPTION 'Decisión inválida o falta explicar el rechazo.' USING ERRCODE='22023'; END IF;
  SELECT * INTO pending FROM public.rebuild_groups WHERE book_id=b AND proposal=req AND status='pending' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'El grupo ya fue revisado o pertenece a otro borrador.' USING ERRCODE='22023'; END IF;
  IF pending.prepared_by=actor_id THEN
    RAISE EXCEPTION 'El grupo debe revisarlo otra persona.' USING ERRCODE='42501'; END IF;
  IF data->>'decision'='approve' THEN PERFORM public.rebuild_check_parts(a,b,req); END IF;
  UPDATE public.rebuild_groups SET status=CASE WHEN data->>'decision'='approve' THEN 'approved' ELSE 'rejected' END,
    reviewed_by=actor_id,reviewed_at=clock_timestamp(),review_reason=btrim(data->>'reason')
    WHERE book_id=b AND proposal=req;
  IF data->>'decision'='approve' THEN
    FOR doc IN SELECT DISTINCT m.journal_id FROM public.rebuild_parts p
      JOIN public.rebuild_lines m ON m.book_id=a AND m.source_id=p.movement
      WHERE p.book_id=b AND p.proposal=req ORDER BY m.journal_id
    LOOP
      PERFORM public.rebuild_materialize(a,b,doc);
    END LOOP;
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.rebuild_record_line(uuid,integer,jsonb),public.rebuild_check_parts(uuid,uuid,uuid),
  public.rebuild_allocate(uuid,uuid,jsonb,uuid),public.rebuild_materialize(uuid,uuid,text),
  public.rebuild_review_group(uuid,uuid,jsonb,uuid) FROM PUBLIC,anon,authenticated,authenticator,service_role;

-- Desahogar una partida de apertura solo explica una línea de banco. Su efecto en el
-- mayor ya está en el saldo inicial. La reserva excluye toda aplicación a una póliza.
CREATE TABLE public.rebuild_clearances (
  book_id uuid NOT NULL,
  proposal uuid NOT NULL,
  opening uuid NOT NULL,
  transit_id text NOT NULL,
  line_id uuid NOT NULL,
  reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 8 AND 300),
  prepared_by uuid NOT NULL,
  prepared_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
  reviewed_by uuid, reviewed_at timestamptz, review_reason text,
  PRIMARY KEY(book_id,proposal),
  FOREIGN KEY(book_id,opening) REFERENCES public.rebuild_openings(book_id,proposal),
  FOREIGN KEY(book_id,line_id) REFERENCES public.rebuild_cash_lines(book_id,id),
  CHECK ((status='pending' AND reviewed_by IS NULL AND reviewed_at IS NULL AND review_reason IS NULL)
      OR (status<>'pending' AND reviewed_by IS NOT NULL AND reviewed_by<>prepared_by AND reviewed_at IS NOT NULL)),
  CHECK (status<>'rejected' OR (review_reason IS NOT NULL AND length(btrim(review_reason)) BETWEEN 8 AND 300))
);
CREATE UNIQUE INDEX rebuild_clearance_item ON public.rebuild_clearances(book_id,opening,transit_id)
  WHERE status<>'rejected';
CREATE UNIQUE INDEX rebuild_clearance_line ON public.rebuild_clearances(book_id,line_id)
  WHERE status<>'rejected';
ALTER TABLE public.rebuild_clearances ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rebuild_clearances FROM PUBLIC,anon,authenticated,authenticator,service_role;

CREATE FUNCTION public.rebuild_clear_transit(b uuid,data jsonb,actor_id uuid,approving boolean)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  selected public.rebuild_clearances;
  explanation text:=btrim(data->>'reason');
BEGIN
  IF actor_id IS NULL OR actor_id IS DISTINCT FROM auth.uid() OR approving IS NULL
    THEN RAISE EXCEPTION 'Se requiere la identidad del operador.' USING ERRCODE='42501'; END IF;
  IF jsonb_typeof(data) IS DISTINCT FROM 'object' OR coalesce(data->>'evidence','') !~ '^sha256:[0-9a-f]{64}$'
    OR ((data?'reason' OR NOT approving OR data->>'decision'='reject')
        AND (jsonb_typeof(data->'reason') IS DISTINCT FROM 'string'
          OR length(explanation) NOT BETWEEN 8 AND 300 OR explanation !~ '[^[:space:]]'))
    THEN RAISE EXCEPTION 'Comprueba el soporte y el motivo del desahogo.' USING ERRCODE='22023'; END IF;

  IF approving THEN
    IF data-ARRAY['request','run','revision','evidence','proposal','decision','reason']<>'{}'
       OR coalesce(data->>'decision','') NOT IN ('approve','reject')
      THEN RAISE EXCEPTION 'Revisa la decisión de desahogo.' USING ERRCODE='22023'; END IF;
    SELECT * INTO selected FROM public.rebuild_clearances
      WHERE book_id=b AND proposal=(data->>'proposal')::uuid AND status='pending' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Falta una propuesta de desahogo pendiente.' USING ERRCODE='22023'; END IF;
    IF selected.prepared_by=actor_id THEN
      RAISE EXCEPTION 'El desahogo debe revisarlo otra persona.' USING ERRCODE='42501';
    END IF;
  ELSE
    IF data-ARRAY['request','run','revision','evidence','opening','transitId','line','reason']<>'{}'
      OR jsonb_typeof(data->'transitId') IS DISTINCT FROM 'string'
      THEN RAISE EXCEPTION 'Indica la apertura, la partida y la línea bancaria.' USING ERRCODE='22023'; END IF;
    selected.opening:=(data->>'opening')::uuid;
    selected.transit_id:=data->>'transitId';
    selected.line_id:=(data->>'line')::uuid;
  END IF;

  IF NOT approving OR data->>'decision'='approve' THEN
    -- Conservar signo y moneda nominal. Nunca generar un cargo nuevo ni una diferencia cambiaria.
    PERFORM 1 FROM public.rebuild_cash_lines l
      JOIN public.rebuild_openings o ON o.book_id=l.book_id AND o.account_id=l.account_id
      JOIN public.rebuild_accounts acc ON acc.book_id=l.book_id AND acc.id=l.account_id
      JOIN public.rebuild_books k ON k.id=l.book_id AND k.kind='draft'
      CROSS JOIN LATERAL jsonb_array_elements(o.transit) item
      WHERE l.book_id=b AND k.run_id=(data->>'run')::uuid AND l.id=selected.line_id
        AND o.proposal=selected.opening AND o.status='approved' AND o.currency=acc.currency
        AND l.value_date>=o.opening_date AND item->>'id'=selected.transit_id
        AND l.amount=(item->>'amount')::numeric
      FOR UPDATE OF l;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'El tránsito y la línea deben coincidir en cuenta, moneda, importe y signo.' USING ERRCODE='22023';
    END IF;
    IF EXISTS(SELECT FROM public.rebuild_parts p JOIN public.rebuild_groups g USING(book_id,proposal)
        WHERE p.book_id=b AND p.line_id=selected.line_id AND g.status<>'rejected')
      THEN RAISE EXCEPTION 'La línea ya tiene aplicaciones a pólizas.' USING ERRCODE='22023'; END IF;
  END IF;

  IF approving THEN
    UPDATE public.rebuild_clearances SET reviewed_by=actor_id,reviewed_at=clock_timestamp(),
      status=CASE WHEN data->>'decision'='approve' THEN 'approved' ELSE 'rejected' END,review_reason=explanation
      WHERE book_id=b AND proposal=selected.proposal;
  ELSE
    INSERT INTO public.rebuild_clearances(book_id,proposal,opening,transit_id,line_id,reason,prepared_by)
      VALUES(b,(data->>'request')::uuid,selected.opening,selected.transit_id,selected.line_id,explanation,actor_id);
  END IF;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'La partida o la línea ya tiene un desahogo reservado o aprobado.' USING ERRCODE='22023';
END $$;

CREATE FUNCTION public.rebuild_transit_summary(b uuid) RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('proposal',proposal,'opening',opening,'transitId',transit_id,
    'line',line_id,'status',status,'reason',CASE WHEN status='rejected' THEN review_reason ELSE reason END)
    ORDER BY prepared_at,proposal),'[]') FROM public.rebuild_clearances WHERE book_id=b
$$;
REVOKE ALL ON FUNCTION public.rebuild_clear_transit(uuid,jsonb,uuid,boolean),public.rebuild_transit_summary(uuid)
  FROM PUBLIC,anon,authenticated,authenticator,service_role;
