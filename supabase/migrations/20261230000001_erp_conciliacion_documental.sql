-- Habilitación exclusiva por empresa. La migración no habilita ninguna empresa.
CREATE TABLE public.erp27_pilot(company_id text PRIMARY KEY REFERENCES public.companies(id) ON DELETE CASCADE);
ALTER TABLE public.erp27_pilot ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.erp27_pilot FROM PUBLIC,authenticated,anon,service_role;

CREATE TABLE public.erp27_matches (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, company_id text NOT NULL,
 line_id text NOT NULL, movement_id text NOT NULL, reviewer uuid NOT NULL,
 reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(), explanation text NOT NULL,
 snapshot jsonb NOT NULL
);
ALTER TABLE public.erp27_matches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.erp27_matches FROM PUBLIC,authenticated,anon,service_role;

-- Cuenta y moneda nominal, nunca comparar el equivalente MXN con el importe de la cartola USD.
CREATE FUNCTION public.erp27_candidates(c text,a text,y int,p int)
RETURNS TABLE(line_id text,movement_id text,bank_date date,book_date date,amount numeric,
 currency text,bank_ref text,book_ref text,bank_label text,book_label text,token text,exact boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $fn$
WITH bank AS (
 SELECT b.id,b.fecha::date AS dt,b.abono_banco-b.cargo_banco amt,b.referencia ref,b.descripcion label,
 b.xmin::text v,upper(trim(coalesce(b.referencia,''))) k,ac.currency cur
 FROM public.bank_statement_lines b JOIN public.accounts ac ON ac.company_id=c AND ac.id=a
 WHERE b.company_id=c AND b.account_id=a AND b.ejercicio=y AND b.periodo=p AND b.matched_movement_id IS NULL
 AND NOT EXISTS(SELECT FROM public.bank_statement_matches t WHERE t.company_id=c AND t.bank_line_id=b.id)
 AND NOT public.is_period_locked(c,y,p) AND NOT public.is_period_locked(c,y,13)
), book AS (
 SELECT m.id,j.fecha::date AS dt,m.referencia ref,m.concepto label,m.xmin::text||'/'||j.xmin::text v,
 upper(trim(coalesce(m.referencia,''))) k,
 CASE WHEN ac.currency='MXN' THEN m.cargo-m.abono
 WHEN m.tipo_cambio>0 THEN coalesce(m.cargo_me,0)-coalesce(m.abono_me,0) END amt
 FROM public.poliza_movements m JOIN public.polizas j ON j.id=m.poliza_id
 JOIN public.accounts ac ON ac.id=m.account_id AND ac.company_id=j.company_id
 WHERE j.company_id=c AND m.account_id=a AND j.review_status='APROBADA'
 AND j.fecha::date BETWEEN make_date(y,p,1)-3 AND (make_date(y,p,1)+interval '1 month')::date+2
 AND NOT public.is_period_locked(c,j.ejercicio,j.periodo) AND NOT public.is_period_locked(c,j.ejercicio,13)
 AND NOT EXISTS(SELECT FROM public.bank_statement_lines bx WHERE bx.company_id=c AND bx.matched_movement_id=m.id)
 AND NOT EXISTS(SELECT FROM public.bank_statement_matches t WHERE t.company_id=c AND t.movement_id=m.id)
), possible AS (
 SELECT b.id bid,m.id mid,b.dt bd,m.dt md,b.amt,b.cur,b.ref br,m.ref mr,b.label bl,m.label ml,
 b.v||'/'||m.v||'/'||b.cur fingerprint,b.k<>'' AND b.k=m.k AND b.dt=m.dt strong
 FROM bank b JOIN book m ON b.amt=m.amt AND b.amt<>0 AND abs(b.dt-m.dt)<=3
)
SELECT bid,mid,bd,md,amt,cur,br,mr,bl,ml,fingerprint,strong
 AND count(*) FILTER(WHERE strong) OVER(PARTITION BY bid)=1
 AND count(*) FILTER(WHERE strong) OVER(PARTITION BY mid)=1
FROM possible ORDER BY bd,bid,md,mid
$fn$;
REVOKE ALL ON FUNCTION public.erp27_candidates(text,text,int,int) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.erp27_bank(p_company text,p_account text,p_year int,p_month int,p_selection jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE proposals jsonb; item jsonb; chosen jsonb; total int;
BEGIN
 IF public.lc_customer_actor() IS NOT TRUE OR public.has_company_role(p_company,'AUXILIAR') IS NOT TRUE
 OR NOT EXISTS(SELECT FROM public.erp27_pilot WHERE company_id=p_company)
 OR p_month NOT BETWEEN 1 AND 12 THEN RAISE EXCEPTION 'BANK_ACCESS'; END IF;
 IF p_selection IS NOT NULL THEN
   total:=jsonb_array_length(p_selection);
   IF total NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'BANK_SELECTION'; END IF;
   PERFORM 1 FROM public.accounts WHERE id=p_account AND company_id=p_company FOR UPDATE;
   PERFORM 1 FROM public.bank_statement_lines b JOIN jsonb_array_elements(p_selection) x ON b.id=x->>'line_id'
      WHERE b.company_id=p_company AND b.account_id=p_account ORDER BY b.id FOR UPDATE OF b;
   PERFORM 1 FROM public.poliza_movements m JOIN public.polizas j ON j.id=m.poliza_id
      JOIN jsonb_array_elements(p_selection) x ON m.id=x->>'movement_id'
      WHERE m.account_id=p_account AND j.company_id=p_company ORDER BY m.id FOR UPDATE OF j,m;
 END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(z)),'[]') INTO proposals FROM public.erp27_candidates(p_company,p_account,p_year,p_month) z;
 IF p_selection IS NULL THEN RETURN proposals; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p_selection) LOOP
   SELECT value INTO chosen FROM jsonb_array_elements(proposals) WHERE value->>'line_id'=item->>'line_id'
     AND value->>'movement_id'=item->>'movement_id' AND value->>'token'=item->>'token';
   IF chosen IS NULL OR (total>1 AND chosen->>'exact'<>'true') OR
     (chosen->>'exact'<>'true' AND nullif(trim(item->>'reason'),'') IS NULL)
   THEN RAISE EXCEPTION 'BANK_REVIEW_CHANGED'; END IF;
   UPDATE public.bank_statement_lines SET matched_movement_id=chosen->>'movement_id'
     WHERE company_id=p_company AND account_id=p_account AND id=chosen->>'line_id' AND matched_movement_id IS NULL;
   IF NOT FOUND THEN RAISE EXCEPTION 'BANK_ALREADY_MATCHED'; END IF;
   INSERT INTO public.erp27_matches(company_id,line_id,movement_id,reviewer,explanation,snapshot)
     VALUES(p_company,chosen->>'line_id',chosen->>'movement_id',auth.uid(),coalesce(nullif(trim(item->>'reason'),''),'Coincidencia exacta confirmada'),chosen);
 END LOOP;
 RETURN jsonb_build_object('matchedCount',total);
END $fn$;
REVOKE ALL ON FUNCTION public.erp27_bank(text,text,int,int,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.erp27_bank(text,text,int,int,jsonb) TO authenticated;

-- Mismo cerrojo para los vínculos individuales y los grupos de la conciliación anterior.
CREATE FUNCTION public.erp27_claim() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE k text; l text;
BEGIN
 IF NOT EXISTS(SELECT FROM public.erp27_pilot WHERE company_id=NEW.company_id) THEN RETURN NEW; END IF;
 IF TG_TABLE_NAME='bank_statement_lines' THEN k:=NEW.matched_movement_id; l:=NEW.id;
 ELSE k:=NEW.movement_id; l:=NEW.bank_line_id; END IF;
 IF k IS NULL THEN RETURN NEW; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(NEW.company_id||':bank:'||k,0));
 IF TG_TABLE_NAME='bank_statement_lines' THEN
   IF EXISTS(SELECT FROM public.bank_statement_lines b WHERE b.company_id=NEW.company_id AND b.id<>l AND b.matched_movement_id=k)
   OR EXISTS(SELECT FROM public.bank_statement_matches m WHERE m.company_id=NEW.company_id AND (m.movement_id=k OR m.bank_line_id=l))
   THEN RAISE EXCEPTION 'BANK_ALREADY_MATCHED'; END IF;
 ELSE
   IF EXISTS(SELECT FROM public.bank_statement_lines b WHERE b.company_id=NEW.company_id
     AND (b.matched_movement_id=k OR (b.id=l AND b.matched_movement_id IS NOT NULL)))
   THEN RAISE EXCEPTION 'BANK_ALREADY_MATCHED'; END IF;
 END IF;
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION public.erp27_claim() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER erp27_claim BEFORE INSERT OR UPDATE OF matched_movement_id ON public.bank_statement_lines
 FOR EACH ROW EXECUTE FUNCTION public.erp27_claim();
CREATE TRIGGER erp27_group_claim BEFORE INSERT OR UPDATE OF movement_id,bank_line_id ON public.bank_statement_matches
 FOR EACH ROW EXECUTE FUNCTION public.erp27_claim();

-- Las decisiones pertenecen al despacho. Una fila anterior al piloto conserva su valor histórico.
ALTER TABLE public.cfdi_documents ALTER COLUMN deductible_pct TYPE numeric(5,2),
 ALTER COLUMN deductible_pct DROP NOT NULL;
ALTER TABLE public.cfdi_documents ADD COLUMN review_origin jsonb;
CREATE TABLE public.erp27_reviews (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,company_id text NOT NULL,
 document_id text NOT NULL,document_uuid text NOT NULL,period_date date NOT NULL,
 decision text NOT NULL CHECK(decision IN ('Pendiente','Procedente','Parcial','Improcedente','No aplica')),
 percentage numeric(5,2),reason text NOT NULL,nature text NOT NULL,
 reviewer uuid,reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK ((decision IN ('Pendiente','No aplica') AND percentage IS NULL)
   OR (percentage IS NOT NULL AND ((decision='Procedente' AND percentage=100) OR
    (decision='Improcedente' AND percentage=0) OR (decision='Parcial' AND percentage>0 AND percentage<100))))
);
ALTER TABLE public.erp27_reviews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.erp27_reviews FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX erp27_reviews_doc ON public.erp27_reviews(company_id,document_id,id DESC);
CREATE INDEX erp27_reviews_period ON public.erp27_reviews(company_id,period_date);

CREATE FUNCTION public.erp27_document() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE prior public.erp27_reviews; active boolean;
BEGIN
 IF TG_OP IN ('UPDATE','DELETE') THEN
   SELECT * INTO prior FROM public.erp27_reviews r WHERE r.company_id=OLD.company_id AND r.document_id=OLD.id ORDER BY id DESC LIMIT 1;
   IF TG_OP='DELETE' THEN
     IF prior.id IS NOT NULL THEN RAISE EXCEPTION 'REVIEW_HISTORY'; END IF;
     RETURN OLD;
   END IF;
   IF prior.id IS NOT NULL THEN
     IF (NEW.company_id,NEW.id,NEW.uuid,NEW.fecha,NEW.is_foreign_no_cfdi,NEW.direction,NEW.review_origin)
       IS DISTINCT FROM (OLD.company_id,OLD.id,OLD.uuid,OLD.fecha,OLD.is_foreign_no_cfdi,OLD.direction,OLD.review_origin)
       THEN RAISE EXCEPTION 'REVIEW_IDENTITY'; END IF;
     IF NEW.deductible_pct IS DISTINCT FROM prior.percentage THEN RAISE EXCEPTION 'REVIEW_REQUIRED'; END IF;
     IF prior.decision<>'Pendiente' AND
       (NEW.total,NEW.moneda,NEW.tipo_cambio,NEW.folio,NEW.emisor_nombre,NEW.subtotal,NEW.iva_trasladado,NEW.iva_retenido,NEW.isr_retenido)
       IS DISTINCT FROM (OLD.total,OLD.moneda,OLD.tipo_cambio,OLD.folio,OLD.emisor_nombre,OLD.subtotal,OLD.iva_trasladado,OLD.iva_retenido,OLD.isr_retenido)
       THEN RAISE EXCEPTION 'REVIEW_REOPEN'; END IF;
   ELSIF NEW.is_foreign_no_cfdi AND NEW.direction='RECIBIDO'
     AND (NEW.is_foreign_no_cfdi,NEW.direction,NEW.company_id) IS DISTINCT FROM (OLD.is_foreign_no_cfdi,OLD.direction,OLD.company_id)
     AND EXISTS(SELECT FROM public.erp27_pilot WHERE company_id=NEW.company_id)
   THEN RAISE EXCEPTION 'REVIEW_IDENTITY';
   END IF;
   RETURN NEW;
 END IF;
 IF NOT NEW.is_foreign_no_cfdi OR NEW.direction<>'RECIBIDO' THEN RETURN NEW; END IF;
 SELECT EXISTS(SELECT FROM public.erp27_pilot WHERE company_id=NEW.company_id) INTO active;
 IF NOT active THEN
   IF NEW.review_origin IS NOT NULL OR NEW.deductible_pct IS NULL THEN RAISE EXCEPTION 'REVIEW_DISABLED'; END IF;
   RETURN NEW;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(NEW.company_id||':fiscal27',0));
 IF public.is_period_locked(NEW.company_id,extract(year from NEW.fecha)::int,extract(month from NEW.fecha)::int)
   OR public.is_period_locked(NEW.company_id,extract(year from NEW.fecha)::int,13) THEN RAISE EXCEPTION 'REVIEW_LOCKED'; END IF;
 IF NEW.uuid NOT LIKE 'EXT-LC-%' AND NEW.serie='EXT' AND
   (coalesce(upper(trim(NEW.review_origin->>'country')),'') !~ '^[A-Z]{3}$' OR upper(trim(NEW.review_origin->>'country'))='MEX' OR nullif(trim(NEW.review_origin->>'taxId'),'') IS NULL
    OR nullif(trim(NEW.folio),'') IS NULL) THEN RAISE EXCEPTION 'REVIEW_ORIGIN'; END IF;
 IF NEW.serie='EXT' AND NEW.uuid NOT LIKE 'EXT-LC-%' AND EXISTS (
   SELECT FROM public.cfdi_documents d WHERE d.company_id=NEW.company_id AND d.is_foreign_no_cfdi AND d.direction=NEW.direction
    AND d.tipo_comprobante=NEW.tipo_comprobante AND upper(trim(d.folio))=upper(trim(NEW.folio))
    AND (upper(trim(d.emisor_nombre))=upper(trim(NEW.emisor_nombre)) OR
      (upper(d.review_origin->>'taxId')=upper(NEW.review_origin->>'taxId') AND upper(d.review_origin->>'country')=upper(NEW.review_origin->>'country')))
    AND d.status_sat<>'CANCELADO') THEN RAISE EXCEPTION 'REVIEW_DUPLICATE'; END IF;
 NEW.deductible_pct:=NULL;
 RETURN NEW;
END $fn$;
-- AFTER evita crear pendientes cuando una inserción repetida termina en DO NOTHING.
CREATE FUNCTION public.erp27_enqueue_review() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
BEGIN
 IF NEW.is_foreign_no_cfdi AND NEW.direction='RECIBIDO' AND EXISTS(SELECT FROM public.erp27_pilot WHERE company_id=NEW.company_id) THEN
   INSERT INTO public.erp27_reviews(company_id,document_id,document_uuid,period_date,decision,reason,nature)
   VALUES(NEW.company_id,NEW.id,NEW.uuid,NEW.fecha::date,'Pendiente','Recepción de documento','Por identificar');
 END IF;
 RETURN NEW;
END $fn$;
CREATE TRIGGER erp27_document BEFORE INSERT OR UPDATE OR DELETE ON public.cfdi_documents FOR EACH ROW EXECUTE FUNCTION public.erp27_document();
CREATE TRIGGER erp27_enqueue_review AFTER INSERT ON public.cfdi_documents FOR EACH ROW EXECUTE FUNCTION public.erp27_enqueue_review();
REVOKE ALL ON FUNCTION public.erp27_document(),public.erp27_enqueue_review() FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.erp27_fiscal(p_company text,p_year int,p_month int,p_decision jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE initial date:=make_date(p_year,p_month,1); rec public.cfdi_documents;
 prev public.erp27_reviews; pct numeric; decision text; nature text; reason text;
BEGIN
 IF public.fiscal_dossier_staff(p_company,'CONTADOR') IS NOT TRUE OR NOT EXISTS (
     SELECT FROM public.erp27_pilot WHERE company_id=p_company) THEN RAISE EXCEPTION 'REVIEW_STAFF'; END IF;
 IF p_decision IS NOT NULL THEN
   SELECT * INTO STRICT rec FROM public.cfdi_documents d WHERE d.company_id=p_company AND d.id=p_decision->>'document' FOR UPDATE;
   PERFORM pg_advisory_xact_lock(hashtextextended(p_company||':fiscal27',0));
   IF public.is_period_locked(p_company,p_year,p_month) OR public.is_period_locked(p_company,p_year,13)
     THEN RAISE EXCEPTION 'REVIEW_LOCKED'; END IF;
   SELECT * INTO STRICT prev FROM public.erp27_reviews r WHERE r.company_id=p_company AND r.document_id=rec.id
     AND r.document_uuid=rec.uuid AND r.period_date>=initial AND r.period_date<initial+interval '1 month' ORDER BY r.id DESC LIMIT 1;
   IF EXISTS (SELECT FROM public.polizas j WHERE j.id=rec.poliza_id AND j.company_id=p_company
     AND (public.is_period_locked(p_company,j.ejercicio,j.periodo) OR public.is_period_locked(p_company,j.ejercicio,13)))
     THEN RAISE EXCEPTION 'REVIEW_LOCKED'; END IF;
   IF prev.id::text IS DISTINCT FROM p_decision->>'version' THEN RAISE EXCEPTION 'REVIEW_STALE'; END IF;
   decision:=p_decision->>'decision'; nature:=p_decision->>'nature'; reason:=nullif(trim(p_decision->>'reason'),'');
   IF nature IS NULL OR nature NOT IN ('Costo','Gasto','Anticipo','Activo','Préstamo','Traspaso','Terceros','Otro')
     OR reason IS NULL THEN RAISE EXCEPTION 'REVIEW_REASON'; END IF;
   pct:=CASE decision WHEN 'Procedente' THEN 100 WHEN 'Improcedente' THEN 0
     WHEN 'Parcial' THEN (p_decision->>'percentage')::numeric ELSE NULL END;
   IF pct IS NOT NULL AND (pct::text='NaN' OR pct<>round(pct,2)) THEN RAISE EXCEPTION 'REVIEW_PRECISION'; END IF;
   INSERT INTO public.erp27_reviews(company_id,document_id,document_uuid,period_date,decision,percentage,reason,nature,reviewer)
     VALUES(p_company,rec.id,rec.uuid,prev.period_date,decision,pct,reason,nature,auth.uid());
   UPDATE public.cfdi_documents SET deductible_pct=round(pct,2) WHERE id=rec.id AND company_id=p_company;
 END IF;
 RETURN coalesce((SELECT jsonb_agg(to_jsonb(v) ORDER BY v.fecha,v.document) FROM (
   SELECT d.id AS document,d.folio,d.emisor_nombre,d.fecha,d.total,d.moneda,d.poliza_id,
     r.id::text AS version,r.decision,r.percentage,r.reason,r.nature
   FROM public.cfdi_documents d CROSS JOIN LATERAL (
     SELECT x.* FROM public.erp27_reviews x WHERE x.company_id=d.company_id AND x.document_id=d.id AND x.document_uuid=d.uuid
       ORDER BY x.id DESC LIMIT 1) r
   WHERE d.company_id=p_company AND r.period_date>=initial AND r.period_date<initial+interval '1 month'
 ) v),'[]');
END $fn$;
REVOKE ALL ON FUNCTION public.erp27_fiscal(text,int,int,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.erp27_fiscal(text,int,int,jsonb) TO authenticated;

CREATE FUNCTION public.erp27_close_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
BEGIN
 IF NEW.is_locked AND EXISTS(SELECT FROM public.erp27_pilot WHERE company_id=NEW.company_id) THEN
   PERFORM pg_advisory_xact_lock(hashtextextended(NEW.company_id||':fiscal27',0));
   IF EXISTS(SELECT FROM public.erp27_reviews r WHERE r.company_id=NEW.company_id
      AND ((extract(year from r.period_date)=NEW.ejercicio AND (NEW.periodo=13 OR extract(month from r.period_date)=NEW.periodo))
        OR EXISTS (SELECT FROM public.cfdi_documents d JOIN public.polizas j ON j.id=d.poliza_id AND j.company_id=d.company_id
          WHERE d.id=r.document_id AND d.company_id=NEW.company_id AND j.ejercicio=NEW.ejercicio
          AND (NEW.periodo=13 OR NEW.periodo=j.periodo)))
      AND r.decision='Pendiente'
      AND NOT EXISTS(SELECT FROM public.erp27_reviews x WHERE x.company_id=r.company_id AND x.document_id=r.document_id AND x.id>r.id))
     THEN RAISE EXCEPTION 'Dictamen fiscal pendiente. Revisa las facturas extranjeras y los documentos sin CFDI antes de cerrar.'; END IF;
 END IF;
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION public.erp27_close_guard() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER erp27_close_guard BEFORE INSERT OR UPDATE OF is_locked,company_id,ejercicio,periodo ON public.period_locks
 FOR EACH ROW EXECUTE FUNCTION public.erp27_close_guard();
