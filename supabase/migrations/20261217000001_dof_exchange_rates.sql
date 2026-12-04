CREATE TABLE IF NOT EXISTS public.dof_exchange_rates (
  fecha DATE PRIMARY KEY,
  usd_rate NUMERIC(10, 4) NOT NULL CHECK (usd_rate > 0),
  source TEXT NOT NULL DEFAULT 'DOF_BANXICO',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.dof_exchange_rates ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "dof_exchange_rates_select_authenticated" ON public.dof_exchange_rates;
CREATE POLICY "dof_exchange_rates_select_authenticated"
  ON public.dof_exchange_rates
  FOR SELECT
  TO authenticated
  USING (true);
