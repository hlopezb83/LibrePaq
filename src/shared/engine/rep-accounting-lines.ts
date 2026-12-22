import type { Account, CfdiDocument, CfdiRelatedDocMeta } from '../types';
import { resolveFiscalAccount } from './auto-poliza-account-resolver';
import { extractRegimenEmisorFromXml } from './auto-poliza-related';
import type { AutoPolizaMovementDraft } from './auto-poliza-types';
import { fromCents, toCents } from './invariants-and-math';

export function makeDraft(
  acc: Account,
  referencia: string,
  cargoCents: number,
  abonoCents: number,
  concepto: string
): AutoPolizaMovementDraft {
  return {
    accountId: acc.id,
    accountCode: acc.code,
    accountName: acc.name,
    referencia,
    cargo: fromCents(cargoCents),
    abono: fromCents(abonoCents),
    concepto
  };
}

export function toMxnCents(amount: number, cfdi: CfdiDocument): number {
  const rate =
    cfdi.moneda && cfdi.moneda.toUpperCase() !== 'MXN' && cfdi.tipoCambio && cfdi.tipoCambio > 0
      ? cfdi.tipoCambio
      : 1;
  return Math.round(toCents(amount) * rate);
}

export function resolveRecibidoIsrRetentionAccount(
  cfdi: CfdiDocument,
  accounts: readonly Account[],
  relatedMeta?: CfdiRelatedDocMeta
): Account {
  const findByCodeOrSat = (code: string, sat: string): Account | undefined =>
    accounts.find((a) => a.isAffectable && a.code === code) ??
    accounts.find((a) => a.isAffectable && a.satGroupCode === sat);

  const regimen = (relatedMeta?.regimenEmisor || extractRegimenEmisorFromXml(cfdi.xmlRaw) || '').trim();
  const netSub =
    relatedMeta?.subtotalMxn && relatedMeta.subtotalMxn > 0
      ? relatedMeta.subtotalMxn
      : relatedMeta?.totalMxn && relatedMeta.totalMxn > 0
        ? (relatedMeta.totalMxn + (relatedMeta.isrRetenidoMxn ?? 0) + (relatedMeta.ivaRetenidoMxn ?? 0)) / 1.16
        : Math.max(0, cfdi.subtotal - (cfdi.descuento || 0));
  const isrAmount = relatedMeta?.isrRetenidoMxn !== undefined ? relatedMeta.isrRetenidoMxn : cfdi.isrRetenido;
  const rate = netSub > 0 ? isrAmount / netSub : 0;
  const text = `${relatedMeta?.conceptoPrincipal || cfdi.conceptoPrincipal} ${relatedMeta?.emisorNombre || cfdi.emisorNombre}`.toLowerCase();
  const clave = (relatedMeta?.claveProdServ || cfdi.claveProdServ || '').trim();
  const uso = (relatedMeta?.usoCfdi || cfdi.usoCfdi || '').trim().toUpperCase();

  if (regimen === '605' || /asimilado/i.test(text)) {
    return findByCodeOrSat('216-01-006', '216.02') ?? resolveFiscalAccount(accounts, 'ISR_RETENIDO_POR_PAGAR');
  }
  if (regimen === '626' || Math.abs(rate - 0.0125) < 0.0025 || /resico|r[eé]gimen simplificado/i.test(text)) {
    const resico = accounts.find(a => a.isAffectable && a.satGroupCode === '216.09' && a.type === 'PASIVO' && /isr/i.test(a.name) && !/imss/i.test(a.name));
    if (!resico) throw new Error('Revise ISR RESICO 216-01-005, agrupador 216.09. No use la cuenta de IMSS.');
    return resico;
  }
  if (regimen === '606' || /arrendamiento|renta|alquiler|inmueble|local comercial|oficina/i.test(text) || clave.startsWith('801315')) {
    return findByCodeOrSat('216-01-003', '216.03') ?? resolveFiscalAccount(accounts, 'ISR_RETENIDO_POR_PAGAR');
  }
  if (
    Math.abs(rate - 0.1) < 0.01 ||
    /honorario|servicio|profesional|consultor|asesor|contable|legal|m[eé]dic/i.test(text) ||
    /^(801|841|851)/.test(clave) ||
    (uso === 'G03' && (regimen === '612' || (isrAmount > 0 && netSub > 0 && Math.abs(rate - 0.1) < 0.02)))
  ) {
    return findByCodeOrSat('216-01-004', '216.04') ?? resolveFiscalAccount(accounts, 'ISR_RETENIDO_POR_PAGAR');
  }
  return resolveFiscalAccount(accounts, 'ISR_RETENIDO_POR_PAGAR');
}

export function findPendingRetentionAccount(accounts: readonly Account[], kind: 'ISR' | 'IVA'): Account | undefined {
  const targetCode = kind === 'ISR' ? '216-02-001' : '216-02-002';
  const nameRe = kind === 'ISR' ? /isr/i : /iva/i;
  return (
    accounts.find((a) => a.isAffectable && a.code === targetCode) ??
    accounts.find((a) => a.isAffectable && a.code.startsWith('216-02') && nameRe.test(a.name)) ??
    accounts.find((a) => a.isAffectable && a.code.startsWith('216-') && /pendiente/i.test(a.name) && nameRe.test(a.name))
  );
}

export function resolvePendingIsrRetentionAccount(cfdi: CfdiDocument, accounts: readonly Account[]): Account {
  return findPendingRetentionAccount(accounts, 'ISR') ?? resolveRecibidoIsrRetentionAccount(cfdi, accounts);
}

export function resolvePendingIvaRetentionAccount(accounts: readonly Account[]): Account {
  const pending = accounts.find(a => a.isAffectable && a.code === '216-02-002' && a.type === 'PASIVO'
    && a.satGroupCode === '216.10' && /iva/i.test(a.name) && /pendiente|ppd/i.test(a.name));
  if (!pending) throw new Error('Revise o dé de alta 216-02-002, IVA retenido PPD pendiente de pago, agrupador 216.10.');
  return pending;
}
