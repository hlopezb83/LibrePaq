import { z } from 'zod';
import { getRequiredSupabase } from '../supabase';

export const dossierLookup = /^[A-Za-z0-9][A-Za-z0-9_-]{0,59}$/;
const day = z.iso.date();
const amount = z.string().regex(/^\d{1,14}(\.\d{1,6})?$/);
const localId = z.string().min(1).max(180);
const kinds = z.enum(['sale', 'purchase', 'sale_credit', 'purchase_credit', 'rep', 'receipt', 'payment']);
const document = z.object({
  kind: kinds, sourceId: z.guid(), eventId: z.guid().nullish(), version: z.int().positive().nullish(),
  uuid: z.guid().nullish(), relatedUuid: z.guid().nullish(), reference: z.string().max(80).nullish(),
  date: day, currency: z.enum(['MXN', 'USD', 'EUR', 'XXX']), amount: amount.nullish(),
  vaultUnique: z.boolean(), vaultStatus: z.string().nullable(), journalConflict: z.boolean(),
  ack: z.object({
    eventId: z.guid(), version: z.int().positive(), status: z.enum(['blocked', 'pending', 'linked', 'approved', 'rejected', 'superseded']),
    journalId: localId.nullable(), asOf: z.iso.datetime({ offset: true }),
  }).nullable(),
  journal: z.object({
    journalId: localId, type: z.string(), folio: z.int(), year: z.int(), month: z.int(),
    approved: z.boolean(), temporary: z.boolean(),
  }).nullable(),
});
const application = z.object({
  id: z.guid(), documentUuid: z.guid(), paymentId: z.guid(), statementId: z.guid(), statementVersion: z.int().positive(),
  lineId: z.guid(), bankId: z.guid(), date: day, direction: z.enum(['deposit', 'withdrawal']),
  currency: z.enum(['MXN', 'USD']), amount, rate: amount.nullish(),
  bank: z.object({
    status: z.enum(['missing', 'outdated', 'unverified', 'unconfirmed', 'not_incorporated', 'incorporated']),
    version: z.int().positive().nullable(), lineId: localId.nullable(), accountId: localId.nullable(),
    hasLedgerMatch: z.boolean(),
  }),
});
const dossierSchema = z.discriminatedUnion('found', [
  z.object({ found: z.literal(false), company: localId }),
  z.object({
    found: z.literal(true), company: localId, shipmentId: z.guid(), reference: z.string().regex(dossierLookup),
    capturedAt: z.iso.datetime({ offset: true }), originStale: z.boolean(), sourcePaused: z.boolean(),
    documents: z.array(document).max(100), applications: z.array(application).max(200),
  }),
]);

export async function reconciliationDossier(company: string, lookup: string, db = getRequiredSupabase()) {
  if (!dossierLookup.test(lookup)) throw Error('Escribe el folio o UUID del embarque.');
  const { data, error } = await db.rpc('lc_reconciliation_dossier', { p_company: company, p_lookup: lookup });
  if (error) throw Error(error.message === 'LC_DOSSIER_AMBIGUOUS'
    ? 'Más de un embarque coincide con ese folio. Consulta por UUID.'
    : 'No se pudo consultar el expediente. Verifica tus permisos y la conexión.');
  const result = dossierSchema.parse(data);
  if (result.company !== company || (result.found &&
    result.reference.toUpperCase() !== lookup.toUpperCase() && result.shipmentId.toLowerCase() !== lookup.toLowerCase())) {
    throw Error('El expediente no coincide con la empresa o el embarque consultado.');
  }
  return result;
}

export type Dossier = Extract<z.infer<typeof dossierSchema>, { found: true }>;
