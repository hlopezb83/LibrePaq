-- CIE-01. Consultar el trabajo vigente sin eliminar la decisión histórica.
-- Las versiones superseded que llegaron tarde no resuelven un rechazo.
CREATE VIEW public.lc_closing_exceptions WITH (security_invoker=true) AS
SELECT p.company_id,p.id AS event_id,p.version,p.kind,p.data->>'reference' AS reference,
       p.data->>'date' AS day,p.data->>'uuid' AS uuid,p.reason,p.status,p.poliza_id
  FROM public.lc_proposals p
 WHERE p.status IN ('blocked','pending','rejected')
   AND NOT EXISTS (
     SELECT FROM public.lc_proposals n
      WHERE n.company_id=p.company_id AND n.source=p.source
        AND (n.kind=p.kind OR (p.source LIKE 'opening:%' AND p.kind IN ('receipt','payment')
          AND n.kind IN ('receipt','payment')))
        AND n.version>p.version AND n.status<>'superseded'
   );
REVOKE ALL ON public.lc_closing_exceptions FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.lc_closing_exceptions TO service_role;
NOTIFY pgrst,'reload schema';
