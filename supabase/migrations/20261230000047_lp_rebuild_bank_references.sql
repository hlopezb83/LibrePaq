-- El puente identifica una aplicación por bankEvidence[].line, aun cuando la
-- fecha de pago y la fecha bancaria difieran. Cuenta cualquier versión y estado
-- de propuesta de la empresa, como en las referencias directas del piloto.
CREATE OR REPLACE FUNCTION public.rebuild_next_bank_evidence(co text,yr int) RETURNS SETOF jsonb
LANGUAGE sql STABLE SET search_path='' SET timezone='UTC' AS $$
 WITH latest AS MATERIALIZED (
   SELECT DISTINCT ON (e.statement_id) e.*
   FROM public.erp27_bank_evidence e WHERE e.company_id=co
   ORDER BY e.statement_id,e.version DESC
 ), active AS MATERIALIZED (
   SELECT e.* FROM latest e WHERE e.payload->>'status' IS DISTINCT FROM 'withdrawn'
 ), documents AS MATERIALIZED (
   SELECT d.statement_id,d.version,d.payload->'lines' AS rows_in,d.payload->>'support' AS support,
     (d.payload->>'opening')::numeric AS opening_amount,(d.payload->>'closing')::numeric AS closing_amount,
     d.starts,d.ends,b.account,b.previous,b.bank_info,b.bank_id,
     encode(sha256(convert_to(jsonb_build_array(d.company_id,d.account_id,d.object_name,d.payload,d.receipt,
       b.account,b.previous,b.bank_info)::text,'UTF8')),'hex') AS fingerprint
   FROM active d JOIN public.rebuild_next_bank_catalog(co,yr) b ON b.source=d.account_id
      AND d.payload->>'bankId'=b.bank_id::text AND d.payload->>'org'=b.org::text
      AND d.payload->>'currency'=b.bank_info->>'currency'
   JOIN public.erp27_bank_evidence original ON original.company_id=co AND original.statement_id=d.statement_id
     AND original.version=1 AND original.account_id=d.account_id AND original.object_name=d.object_name
     AND original.starts=d.starts AND original.ends=d.ends AND original.payload->>'status'='received'
     AND original.payload-ARRAY['version','status']=d.payload-ARRAY['version','status','lines','opening','closing']
   JOIN storage.objects o ON o.bucket_id='librecarga-bank' AND o.name=d.object_name
     AND o.metadata->>'mimetype'='application/pdf' AND (o.metadata->>'size')::bigint BETWEEN 16 AND 10485760
   WHERE d.starts>=make_date(yr,1,1) AND d.ends<=make_date(yr,12,31)
     AND b.valid_from<=d.starts AND (b.valid_to IS NULL OR b.valid_to>=d.ends)
     AND d.payload->>'status'='verified' AND d.version>1 AND d.payload->>'version'=d.version::text
     AND d.payload->>'id'=d.statement_id::text AND d.payload->>'from'=d.starts::text AND d.payload->>'to'=d.ends::text
     AND d.payload->>'support' ~ '^sha256:[a-f0-9]{64}$'
     AND d.object_name=b.org||'/'||d.statement_id||'/'||substr(d.payload->>'support',8)||'.pdf'
     AND d.receipt @> jsonb_build_object('id',d.statement_id,'version',d.version,
        'status','verified','support',d.payload->>'support')
     AND jsonb_typeof(d.payload->'lines')='array' AND jsonb_typeof(d.payload->'opening')='number'
     AND jsonb_typeof(d.payload->'closing')='number'
     AND NOT EXISTS(SELECT FROM public.erp27_bank_withdrawals w WHERE w.company_id=co AND w.statement_id=d.statement_id)
     AND NOT EXISTS(SELECT FROM active z WHERE z.statement_id<>d.statement_id AND
       (z.payload->>'support'=d.payload->>'support' OR ((z.account_id=d.account_id OR z.payload->>'bankId'=b.bank_id::text)
         AND z.starts<=d.ends AND z.ends>=d.starts)))
     AND NOT EXISTS(SELECT FROM public.erp27_bank_origin p WHERE p.company_id=co AND p.statement_id=d.statement_id)
     AND NOT EXISTS(SELECT FROM public.rebuild_bridge_origins p JOIN public.rebuild_books k ON k.id=p.book_id
       JOIN public.rebuild_runs r ON r.id=k.run_id WHERE r.company_id=co AND p.statement_id=d.statement_id)
 ), bridge_refs AS MATERIALIZED (
   -- Extraer las claves una vez por propuesta, nunca por cada línea del estado.
   -- Las claves de banco sin fecha conservan el bloqueo de todo el banco.
   SELECT DISTINCT ref.kind,ref.id,ref.day
   FROM public.lc_proposals e
   CROSS JOIN LATERAL (
     VALUES ('line',regexp_replace(lower(e.source),'^bank:',''),NULL::text),
            ('line',regexp_replace(lower(e.data->>'support'),'^bank:',''),NULL),
            ('line',lower(e.data->>'bankLineId'),NULL),
            ('statement',lower(e.data->>'statementId'),NULL),
            ('bank',lower(e.data->>'bankId'),e.data->>'date'),
            ('bank',lower(e.data->>'targetBankId'),e.data->>'date')
     UNION ALL
     SELECT 'line',lower(item->>'line'),NULL
     FROM jsonb_array_elements(CASE WHEN jsonb_typeof(e.data->'bankEvidence')='array'
       THEN e.data->'bankEvidence' ELSE '[]'::jsonb END) item
   ) ref(kind,id,day)
   WHERE e.company_id=co AND ref.id IS NOT NULL
 ), movements AS MATERIALIZED (
   SELECT d.statement_id,d.version,d.starts,d.ends,d.account,d.previous,d.bank_info,d.bank_id,d.fingerprint,
     d.support,d.opening_amount,d.closing_amount,v.row,lower(v.row->>'id') AS line,(v.row->>'amount')::numeric AS amount,
     sum((v.row->>'amount')::numeric) OVER (PARTITION BY d.statement_id) AS net,
     count(*) OVER (PARTITION BY lower(v.row->>'id')) AS copies
   FROM documents d CROSS JOIN LATERAL jsonb_array_elements(d.rows_in) v(row)
 )
 SELECT jsonb_build_object('statement',m.statement_id,'version',m.version,'line',m.line,'account',m.account,
    'date',m.row->>'date','currency',m.bank_info->>'currency','amount',(m.amount::numeric(18,2))::text,
    'support',m.support,'previous',m.previous,'bankId',m.bank_id,'hash',m.fingerprint,
    'label',concat_ws(' · ',m.bank_info->>'bank','•••• '||(m.bank_info->>'last4'),
      m.row->>'date',left(m.row->>'reference',80),m.amount::text||' '||(m.bank_info->>'currency')))
 FROM movements m
 WHERE m.opening_amount+m.net=m.closing_amount
   AND m.copies=1 AND m.line ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
   AND m.row->>'date' BETWEEN m.starts::text AND m.ends::text AND jsonb_typeof(m.row->'amount')='number'
   AND abs(m.amount)>0 AND abs(m.amount)<1e12 AND round(m.amount,2)=m.amount
   AND NOT EXISTS(SELECT FROM public.erp27_bank_origin p WHERE p.company_id=co AND p.source_id::text=m.line)
   AND NOT EXISTS(SELECT FROM public.rebuild_bridge_origins p JOIN public.rebuild_books k ON k.id=p.book_id
     JOIN public.rebuild_runs r ON r.id=k.run_id WHERE r.company_id=co AND p.source_id::text=m.line)
   -- bridge_refs excluye ids nulos. Comparar conjuntos sin volver a recorrer
   -- las aplicaciones por cada candidato, incluso con miles de movimientos.
   AND m.line NOT IN (SELECT id FROM bridge_refs WHERE kind='line')
   AND m.statement_id::text NOT IN (SELECT id FROM bridge_refs WHERE kind='statement')
   AND m.bank_id::text NOT IN (SELECT id FROM bridge_refs WHERE kind='bank' AND day IS NULL)
   AND (m.bank_id::text,m.row->>'date') NOT IN
     (SELECT id,day FROM bridge_refs WHERE kind='bank' AND day IS NOT NULL)
$$;

REVOKE ALL ON FUNCTION public.rebuild_next_bank_evidence(text,int)
 FROM PUBLIC,anon,authenticated,service_role,authenticator;
