-- ============================================================================
-- LIBREPAQ PRO — Código SAT 5004 ("No se encontró información" / 0 CFDIs)
-- Convierte solicitudes marcadas erróneamente como ERROR con código 5004
-- en TERMINADA (0 comprobantes en el periodo).
-- ============================================================================

UPDATE public.sat_download_requests
SET
  estado_solicitud = 'TERMINADA',
  mensaje_sat = 'SAT 5004: El SAT confirmó 0 comprobantes en el rango solicitado.',
  last_error = NULL
WHERE codigo_estado_sat = '5004'
  AND estado_solicitud = 'ERROR';
