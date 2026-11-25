import type { CfdiDocument } from '../types';
import type { DiotInheritedPago } from './diot-pago-amounts';

const splitUuids = (raw?: string | null): string[] =>
  (raw || '').split(/[\s,;]+/).map((u) => u.trim().toUpperCase()).filter(Boolean);

/** UUIDs relacionados de un CFDI (uuidRelacionado + DoctoRelacionado de Pagos 2.0), sin duplicados. */
export function relatedUuidsOf(c: CfdiDocument): string[] {
  const fromDr = (c.relatedDocs ?? []).map((dr) => (dr.idDocumento || '').trim().toUpperCase()).filter(Boolean);
  return Array.from(new Set([...splitUuids(c.uuidRelacionado), ...fromDr]));
}

/** Índice UUID -> CFDI recibido vigente (no pagos ni egresos) para heredar atributos del PPD original. */
export function buildRecibidoByUuid(cfdis: readonly CfdiDocument[]): Map<string, CfdiDocument> {
  const map = new Map<string, CfdiDocument>();
  for (const c of cfdis) {
    if (c.direction !== 'RECIBIDO' || c.statusSat === 'CANCELADO') continue;
    if (c.tipoComprobante === 'P' || c.tipoComprobante === 'E') continue;
    const u = (c.uuid || '').trim().toUpperCase();
    if (u && !map.has(u)) map.set(u, c);
  }
  return map;
}

/** Tasa de IVA y deducibilidad que un REP hereda de su CFDI PPD original. */
export function resolveInheritedPago(
  doc: CfdiDocument,
  byUuid: ReadonlyMap<string, CfdiDocument>
): DiotInheritedPago | undefined {
  if (doc.tipoComprobante !== 'P') return undefined;
  for (const u of relatedUuidsOf(doc)) {
    const orig = byUuid.get(u);
    if (!orig) continue;
    const out: DiotInheritedPago = {};
    if (orig.deductiblePct !== undefined && orig.deductiblePct !== null) out.deductiblePct = orig.deductiblePct;
    const net = Math.max(0, orig.subtotal - (orig.descuento || 0));
    const tb = orig.taxBreakdown;
    if (orig.ivaTrasladado > 0 && net > 0) {
      out.rate = Math.abs(orig.ivaTrasladado / net - 0.08) < 0.015 ? 8 : 16;
    } else if (tb && tb.base16 > 0) out.rate = 16;
    else if (tb && tb.base8 > 0) out.rate = 8;
    else if (tb && tb.baseExento > 0 && tb.base0 === 0) out.exento = true;
    else if (orig.ivaTrasladado === 0) out.rate = 0;
    return out;
  }
  return undefined;
}

/** Acumula el monto efectivamente pagado (MXN) por UUID de factura original. */
export function addPaidToUuidMap(map: Map<string, number>, uuid: string, amountMxn: number): void {
  if (!uuid || amountMxn <= 0) return;
  map.set(uuid, (map.get(uuid) ?? 0) + amountMxn);
}

/**
 * Tope de una nota de crédito (Tipo E) al monto efectivamente pagado de su factura PPD original.
 * Devuelve el factor (0..1) a aplicar a la NC y consume el saldo disponible.
 */
export function creditNoteCapFactor(
  doc: CfdiDocument,
  ppdUuids: ReadonlySet<string>,
  paidRemaining: Map<string, number>,
  totalMxn: number
): number {
  if (doc.tipoComprobante !== 'E' || totalMxn <= 0) return 1;
  const rels = relatedUuidsOf(doc).filter((u) => ppdUuids.has(u));
  if (rels.length === 0) return 1;
  const cap = rels.reduce((s, u) => s + (paidRemaining.get(u) ?? 0), 0);
  const factor = Math.max(0, Math.min(1, cap / totalMxn));
  let toConsume = totalMxn * factor;
  for (const u of rels) {
    const avail = paidRemaining.get(u) ?? 0;
    const take = Math.min(avail, toConsume);
    paidRemaining.set(u, avail - take);
    toConsume -= take;
  }
  return factor > 0.99999 ? 1 : factor;
}
