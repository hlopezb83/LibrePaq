import type { CfdiDocument, Poliza } from '../types';
import { fromCents, toCents } from './invariants-and-math';

// Sólo compara pólizas vinculadas de forma unívoca. Nunca se netea todo el saldo 216.
export function reviewGrossIva(cfdis: readonly CfdiDocument[], polizas: readonly Poliza[]) {
  const byUuid = new Map<string,CfdiDocument>();
  const linked = new Map<string, Set<string>>();
  for (const d of cfdis) {
    const key = d.uuid.toUpperCase();
    byUuid.set(key,d);
    if (d.polizaId) {
      const ids = linked.get(d.polizaId) ?? new Set<string>();
      ids.add(key);
      linked.set(d.polizaId,ids);
    }
  }
  const result: { folio: number; uuid: string; amount: number }[] = [];
  for (const p of polizas) {
    const ids = new Set(linked.get(p.id));
    if (p.cfdiUuid) ids.add(p.cfdiUuid.toUpperCase());
    for (const id of p.cfdiUuids ?? []) ids.add(id.toUpperCase());
    let paid = 0, payable = 0, deferred = 0;
    for (const m of p.movements) {
      if (m.cfdiUuid) ids.add(m.cfdiUuid.toUpperCase());
      const net = toCents(m.cargo)-toCents(m.abono);
      if (/^118-0[12]-/.test(m.accountCode)) paid += net;
      if (m.accountCode === '216-01-002') payable -= net;
      if (m.accountCode === '119-01-002') deferred += net;
    }
    if (ids.size !== 1 || paid <= 0 || payable <= 0 || deferred !== 0) continue;
    const doc = byUuid.get([...ids][0]!);
    if (!doc || doc.companyId !== p.companyId || doc.statusSat !== 'VIGENTE' || doc.direction !== 'RECIBIDO'
      || !(doc.tipoComprobante === 'P' || (doc.tipoComprobante === 'I' && doc.metodoPago === 'PUE'))) continue;
    const fx = doc.moneda === 'MXN' ? 1 : doc.tipoCambio;
    if (fx > 0 && paid === toCents(doc.ivaTrasladado*fx) && payable === toCents(doc.ivaRetenido*fx) && payable <= paid)
      result.push({ folio:p.folio, uuid:doc.uuid, amount:fromCents(payable) });
  }
  return result;
}
