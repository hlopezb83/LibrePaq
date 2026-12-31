import type { Account, CfdiDocument, CfdiRelatedDocMeta } from '../types';
import { parseXmlRetencionDrByDocUuid } from './auto-poliza-rep-retention-xml';
import { resolveFiscalAccount } from './auto-poliza-account-resolver';
import { computeRepDocBreakdown } from './auto-poliza-related';
import type { AutoPolizaMovementDraft, AutoPolizaOverrides } from './auto-poliza-types';
import { clampDeductiblePct } from './auto-poliza-deductible';
import { toCents } from './invariants-and-math';
import { makeDraft, toMxnCents } from './auto-poliza-movement';
import { resolveRecibidoIsrRetentionAccount, resolvePendingIvaRetentionAccount, findPendingRetentionAccount } from './rep-accounting-lines';

type Retention = { historical: number; paid: number };

function prorate(amount: number, ratio: number, payScale: number): Retention {
  // Ambos importes parten del prorrateo sin redondear.
  const share = toCents(amount) * ratio;
  return { historical: Math.round(share), paid: Math.round(share * payScale) };
}

export function appendRepRetentions(
  cfdi: CfdiDocument,
  accounts: readonly Account[],
  movements: AutoPolizaMovementDraft[],
  ref: string,
  totalCents: number,
  counterpartyCents: number,
  breakdown: ReturnType<typeof computeRepDocBreakdown>,
  overrides?: AutoPolizaOverrides
): { histIsr: number; payIsr: number; histIva: number; payIva: number; deferredIva: number } {
  const esRecibido = cfdi.direction === 'RECIBIDO';
  let histIsr = 0;
  let payIsr = 0;
  let histIva = 0;
  let payIva = 0;
  let deferredIva = 0;

  const pushPair = (
    label: 'ISR' | 'IVA',
    { historical: hCents, paid: pCents }: Retention,
    meta?: CfdiRelatedDocMeta,
    paidIva = 0,
    pct = 100
  ) => {
    if (hCents <= 0 && pCents <= 0) return;
    const isIsr = label === 'ISR';
    if (esRecibido && !isIsr) {
      if (pCents > paidIva) throw new Error('La retención excede el IVA asignado al comprobante. Revise el REP.');
      deferredIva += Math.round(paidIva * pct / 100) - Math.round((paidIva - pCents) * pct / 100);
    }
    const pend = isIsr ? getPendIsr() : getPendIva();
    if (!pend) return;
    const payAcc = isIsr
      ? esRecibido
        ? resolveRecibidoIsrRetentionAccount(cfdi, accounts, meta)
        : resolveFiscalAccount(accounts, 'ISR_ACREDITABLE_RETENIDO')
      : resolveFiscalAccount(accounts, esRecibido ? 'IVA_RETENIDO_POR_PAGAR' : 'IVA_ACREDITABLE_RETENIDO');
    if (!esRecibido && pend.id === payAcc.id) return;
    if (esRecibido) {
      movements.push(
        makeDraft(pend, ref, hCents, 0, `Reclasificación ${label} Retenido Pagado REP ${ref}`),
        makeDraft(payAcc, ref, 0, pCents, `${label} Retenido Exigible REP ${ref}`)
      );
    } else {
      movements.push(
        makeDraft(payAcc, ref, pCents, 0, `${label} Retenido Acreditable Cobrado REP ${ref}`),
        makeDraft(pend, ref, 0, hCents, `Reclasificación ${label} Retenido Pendiente Cobro REP ${ref}`)
      );
    }
    if (isIsr) {
      histIsr += hCents;
      payIsr += pCents;
    } else {
      histIva += hCents;
      payIva += pCents;
    }
  };

  const getPendIsr = () =>
    esRecibido
      ? findPendingRetentionAccount(accounts, 'ISR')
      : accounts.find((a) => a.isAffectable && a.code === '113-02-003');
  const getPendIva = () =>
    esRecibido
      ? resolvePendingIvaRetentionAccount(accounts)
      : accounts.find((a) => a.isAffectable && a.code === '113-01-003');

  const headerCur = (cfdi.moneda || 'MXN').toUpperCase();
  const headerTc = headerCur !== 'MXN' && cfdi.tipoCambio > 0 ? cfdi.tipoCambio : 1;
  const xmlRet = parseXmlRetencionDrByDocUuid(cfdi.xmlRaw, headerCur, headerTc);
  const hasPerDocRetMeta =
    breakdown.entries.some(
      (e) => (e.meta?.isrRetenidoMxn ?? 0) > 0 || (e.meta?.ivaRetenidoMxn ?? 0) > 0
    ) || breakdown.entries.some((e) => xmlRet.has(e.docUuid));

  if (hasPerDocRetMeta) {
    const singleDoc = breakdown.entries.length === 1;
    for (const e of breakdown.entries) {
      const docRatio =
        e.meta?.totalMxn && e.meta.totalMxn > 0
          ? Math.min(1, Math.max(0, e.histMxnCents / toCents(e.meta.totalMxn)))
          : 1;
      const fxScale = e.histMxnCents > 0 ? e.payMxnCents / e.histMxnCents : 1;
      const rawIsrMxn = e.meta?.isrRetenidoMxn ?? 0;
      const rawIvaMxn = e.meta?.ivaRetenidoMxn ?? 0;
      const xr = rawIsrMxn <= 0 && rawIvaMxn <= 0 ? xmlRet.get(e.docUuid) : undefined;
      const amounts = (header: number, rawMxn: number, xml = 0): Retention => {
        const fromHeader = singleDoc && header > 0;
        if (!fromHeader && !(xml > 0)) {
          return rawMxn > 0 ? prorate(rawMxn, docRatio, fxScale) : { historical: 0, paid: 0 };
        }
        const paid = fromHeader ? toMxnCents(header, cfdi) : xml;
        const historical = e.payMxnCents > 0
          ? Math.round(paid * (e.histMxnCents / e.payMxnCents))
          : xml > 0 ? paid : Math.round(toCents(rawMxn) * docRatio);
        return { historical, paid };
      };
      pushPair('ISR', amounts(cfdi.isrRetenido, rawIsrMxn, xr?.isrCents), e.meta);
      pushPair('IVA', amounts(cfdi.ivaRetenido, rawIvaMxn, xr?.ivaCents), e.meta, e.payIvaCents, e.deductiblePct);
    }
    if (esRecibido && !singleDoc && cfdi.ivaRetenido > 0 && Math.abs(payIva - toMxnCents(cfdi.ivaRetenido,cfdi)) > 1)
      throw new Error('La retención de IVA por UUID no coincide con el total del REP.');
    return { histIsr, payIsr, histIva, payIva, deferredIva };
  }

  const singleMeta =
    breakdown.entries[0]?.meta ??
    (cfdi.uuidRelacionado ? overrides?.relatedDocsMetaByUuid?.[cfdi.uuidRelacionado.trim().toUpperCase()] : undefined);
  const ratio =
    overrides?.relatedPpdTotal && overrides.relatedPpdTotal > 0
      ? Math.min(1, Math.max(0, counterpartyCents / toCents(overrides.relatedPpdTotal)))
      : 1;
  const payScale = counterpartyCents > 0 ? totalCents / counterpartyCents : 1;
  const histScale = totalCents > 0 ? counterpartyCents / totalCents : 1;

  const amounts = (header: number, related?: number): Retention => {
    if (header > 0) {
      const paid = toMxnCents(header, cfdi);
      return { historical: Math.round(paid * histScale), paid };
    }
    return related ? prorate(related, ratio, payScale) : { historical: 0, paid: 0 };
  };

  const isr = amounts(cfdi.isrRetenido, overrides?.relatedPpdIsrRetenido);
  const iva = amounts(cfdi.ivaRetenido, overrides?.relatedPpdIvaRetenido);
  pushPair('ISR', isr, singleMeta);
  if (esRecibido && iva.paid > 0 && breakdown.entries.length > 1) {
    throw new Error('Falta el desglose de IVA retenido por UUID del REP múltiple.');
  }
  pushPair('IVA', iva, singleMeta, breakdown.totalPayIvaCents,
    clampDeductiblePct(overrides?.deductiblePct ?? singleMeta?.deductiblePct));
  return { histIsr, payIsr, histIva, payIva, deferredIva };
}
