// Activar únicamente en los clientes conectados al laboratorio local.
export const pilot2027 =
  import.meta.env?.VITE_CONCILIACION_2027 === 'true' &&
  /^https?:\/\/(127\.0\.0\.1|(?:lp\.)?localhost)(:\d+)?(?:\/|$)/.test(import.meta.env?.VITE_SUPABASE_URL ?? '');
