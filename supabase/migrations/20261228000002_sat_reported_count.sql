-- El total anunciado por el SAT es distinto del número de altas en Bóveda.
-- En bases históricas esta columna ya existe. No recalcular datos anteriores.
ALTER TABLE public.sat_download_requests
  ADD COLUMN IF NOT EXISTS sat_numero_cfdis integer;
