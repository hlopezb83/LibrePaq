import { z } from 'zod';
import { toCents } from '../../shared/engine/invariants-and-math';
import { mapSupabaseAccount } from './supabase-mappers';
import { mxnCents,validRate } from '../rebuild-fx';

const invalid = 'No se pudo verificar el libro del ejercicio. Actualiza el reporte antes de continuar.';
const text = z.string().trim().min(1);
const amount = z.string().refine(value => {
  if (!/^-?\d{1,16}(?:\.\d{1,2})?$/.test(value)) return false;
  // El motor usa centavos enteros. Rechaza también números que perderían un centavo al convertirlos.
  const cents = toCents(Number(value));
  const [whole, fraction = ''] = value.split('.');
  return Number.isSafeInteger(cents) && BigInt(cents) === BigInt(whole + fraction.padEnd(2, '0'));
}).transform(Number);
const account = z.strictObject({
  id: z.guid(), company_id: text, code: text, name: text, parent_code: text.nullable(),
  type: z.enum(['ACTIVO','PASIVO','CAPITAL','INGRESOS','COSTOS','GASTOS','ORDEN']),
  nature: z.enum(['DEUDORA','ACREEDORA']), currency: z.enum(['MXN','USD']),
  level: z.int().positive(), sat_group_code: z.string(), is_affectable: z.boolean(),
  initial_balance: amount.nullable()
});
const movement = z.strictObject({
  account_id: z.guid(), poliza_id: text, source: text, cargo: amount, abono: amount,
  moneda:z.literal('USD').optional(),tipo_cambio:z.string().refine(validRate).optional(),
  cargo_me:z.string().regex(/^\d{1,16}(?:\.\d{1,2})?$/).optional(),
  abono_me:z.string().regex(/^\d{1,16}(?:\.\d{1,2})?$/).optional(),
  polizas: z.strictObject({ company_id:text, ejercicio:z.int(), periodo:z.int().min(1).max(13),
    origin:z.string().nullable(), fecha:z.iso.date().optional() })
    .refine(({fecha,ejercicio,periodo})=>!fecha || (Number(fecha.slice(0,4))===ejercicio &&
      (periodo===13 ? fecha.endsWith('-12-31') : Number(fecha.slice(5,7))===periodo)))
}).refine(({moneda,tipo_cambio:rate,cargo_me:dr,abono_me:cr,cargo,abono})=>{
  if (!moneda) return rate===undefined && dr===undefined && cr===undefined;
  if (!rate || !validRate(rate) || !dr || !cr || ![dr,cr].every(s=>/^\d{1,16}(?:\.\d{1,2})?$/.test(s))) return false;
  return (cargo>0)!==(abono>0) && mxnCents(dr,rate)===BigInt(toCents(cargo)) &&
    mxnCents(cr,rate)===BigInt(toCents(abono)) && (cargo>0)===(Number(dr)>0) && (abono>0)===(Number(cr)>0);
});
const ledger = z.object({
  simulation: z.literal(true), active: z.literal(true), generation: z.int().nonnegative(),
  company: text, year: z.int(), book: z.guid(), revision:z.int().nonnegative().optional(),
  accounts: z.array(account).min(1), movements: z.array(movement)
});

// La RPC resuelve libro, generación y los 13 periodos en la misma transacción.
// Las cuentas A y B pueden compartir código, nunca identidad.
export function readExerciseReport(data: unknown, company: string, year: number) {
  const parsed = ledger.safeParse(data);
  if (!parsed.success || parsed.data.company !== company || parsed.data.year !== year) throw Error(invalid);
  const { accounts, movements, generation, book } = parsed.data;
  const ids = new Map(accounts.map(a => [a.id,a]));
  const codes = new Map(accounts.map(a => [a.code,a]));
  if (ids.size !== accounts.length || codes.size !== accounts.length) throw Error(invalid);
  for (const row of accounts) {
    const parent = row.parent_code && codes.get(row.parent_code);
    if (row.company_id !== company || (row.parent_code && (!parent || parent.is_affectable || parent.level >= row.level))) {
      throw Error(invalid);
    }
    if (row.initial_balance === null) throw Error('Falta verificar una apertura bancaria. Revísala en el expediente del ejercicio.');
  }
  const lines = new Set<string>();
  // Las pólizas previas sin fecha siguen siendo válidas. Si viene fecha,
  // todas las partidas del mismo asiento deben conservarla.
  const journals = new Map<string,typeof movements[number]['polizas']>();
  for (const { source, account_id, poliza_id, polizas: p } of movements) {
    const prior = journals.get(poliza_id);
    if (!ids.get(account_id)?.is_affectable || lines.has(source) || p.company_id !== company || p.ejercicio !== year ||
        (prior && (prior.periodo !== p.periodo || prior.fecha !== p.fecha))) throw Error(invalid);
    lines.add(source);
    journals.set(poliza_id,p);
  }
  const revision=parsed.data.revision;
  return { simulation: { book, generation, ...(revision===undefined ? {} : {revision}) },
    accounts: accounts.map(mapSupabaseAccount), movements };
}
