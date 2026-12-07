-- Notificaciones transaccionales por correo (Resend) al completar descargas SAT masivas
ALTER TABLE public.sat_download_requests
  ADD COLUMN IF NOT EXISTS notified_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_sat_download_requests_unnotified
  ON public.sat_download_requests (company_id, estado_solicitud)
  WHERE notified_at IS NULL;
