import { z } from 'zod';
import { getRequiredSupabase } from '../supabase';

const history = z.array(z.object({
  source: z.guid(), journal: z.string().nullable(), folio: z.string().nullable(),
  date: z.iso.date().nullable(), amount: z.number().nullable(), currency: z.string().nullable(),
  conflict: z.boolean(),
}));
export async function invoiceHistory(company: string, event: string, signal: AbortSignal) {
  const { data, error } = await getRequiredSupabase().rpc('erp27_invoice_history', {
    p_company: company, p_event: event,
  }).abortSignal(signal);
  if (error) throw Error('Revisa el acceso contable y la empresa activa.');
  return history.parse(data);
}
