import { z } from 'zod';
import type { CfdiDocument } from './types';

export const vaultQuery = z.object({
  year: z.number().int().min(1).max(9999),
  month: z.number().int().min(1).max(13),
  scope: z.enum(['CURRENT', 'ALL']),
  tab: z.enum(['ALL', 'EMITIDO', 'RECIBIDO', 'PENDING']),
  kind: z.enum(['ALL', 'I', 'E', 'P', 'N', 'T', 'RET']),
  status: z.enum(['ALL', 'VIGENTE', 'CANCELADO', 'CANCELADO_CON_POLIZA', 'TC_INVALIDO']),
  method: z.enum(['ALL', 'PUE', 'PPD']),
  payment: z.enum(['ALL','01','02','03','04','05','06','08','12','13','14','15','17','23','24','25','26','27','28','29','30','31','99']),
  search: z.string(),
  sort: z.enum(['fecha', 'total']).nullable(),
  dir: z.enum(['asc', 'desc'])
});
const count = z.number().int().nonnegative();
const ids = z.array(z.string().min(1));
export const vaultBlockSize = 100;
export const vaultBlock = ids.min(1).max(vaultBlockSize);
export const vaultIndex = z.object({
  ids,
  month: count,
  year: count,
  issued: count,
  received: count,
  invalid: count,
  pending: ids,
  cancelled: z.array(z.object({ id: z.string(), uuid: z.string(), polizaId: z.string() })),
  totals: z.object({ subtotal: z.number(), iva: z.number(), retenciones: z.number(), total: z.number() })
});
export type VaultQuery = z.infer<typeof vaultQuery>;
export type VaultIndex = z.infer<typeof vaultIndex> & { first?: CfdiDocument[] };
export type VaultReader = {
  getVaultIndex: (companyId: string, filters: VaultQuery) => Promise<VaultIndex>;
  getVaultRows: (companyId: string, ids: string[], xml?: boolean) => Promise<CfdiDocument[]>;
};

export function orderVaultRows(company: string, keys: string[], rows: CfdiDocument[]) {
  const byId = new Map(rows.map(row => [row.id, row]));
  return keys.map(key => {
    const row = byId.get(key);
    if (!row || row.companyId !== company) throw Error('Cambió la Bóveda. Vuelve a consultar los comprobantes.');
    return row;
  });
}

export function defaultVaultQuery(year: number, month: number): VaultQuery {
  return { year, month, scope: 'CURRENT', tab: 'ALL', kind: 'ALL', status: 'ALL',
    method: 'ALL', payment: 'ALL', search: '', sort: null, dir: 'desc' };
}
