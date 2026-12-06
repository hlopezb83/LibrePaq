import type {
  BankStatementLine,
  CfdiDocument,
  CfdiRelatedDoc,
  CxcCxpAgingBucket,
  CxcCxpDocumentRow
} from '../types';
import { parseCalendarDate } from '../date-utils';
import { fromCents, sumCents, toCents } from './invariants-and-math';

export interface ParcialidadEntry {
  paymentUuid: string;
  fechaPago: string;
  numParcialidad: number;
  impPagadoMxn: number;
  impPagadoOrig?: number;
  impSaldoInsolutoDr?: number;
  drIsValidZero?: boolean;
  drCurrency?: string;
  paymentTc?: number;
  paymentCurrency?: string;
  isCreditNote?: boolean;
}

export function resolveCurrencyRate(doc: Pick<CfdiDocument, 'moneda' | 'tipoCambio'>): number {
  const cur = (doc.moneda || 'MXN').toUpperCase();
  return cur !== 'MXN' && doc.tipoCambio > 0 ? doc.tipoCambio : 1;
}

export function diffCalendarDays(fromIso: string, toIso: string): number {
  const a = parseCalendarDate(fromIso);
  const b = parseCalendarDate(toIso);
  const utcA = Date.UTC(a.year, a.month - 1, a.day);
  const utcB = Date.UTC(b.year, b.month - 1, b.day);
  return Math.max(0, Math.round((utcB - utcA) / 86_400_000));
}

export function resolveDrPaymentInfo(
  paymentDoc: CfdiDocument,
  dr: CfdiRelatedDoc,
  targetDoc: CfdiDocument | undefined,
  singleRelatedDoc: boolean
): {
  paidMxn: number;
  paidOrig: number | undefined;
  effectiveTc: number;
  paymentCurrency: string;
  drCurrency: string;
} {
  const pCurrency = (dr.pagoMoneda || paymentDoc.moneda || 'MXN').toUpperCase();
  const hasExplicitPagoTc =
    pCurrency !== 'MXN' &&
    ((Boolean(dr.pagoMoneda) && (dr.pagoTipoCambio ?? 0) > 0) ||
      (!dr.pagoMoneda && (paymentDoc.moneda || 'MXN').toUpperCase() === pCurrency && paymentDoc.tipoCambio > 0));
  const pTc = dr.pagoMoneda
    ? pCurrency !== 'MXN' && (dr.pagoTipoCambio ?? 0) > 0
      ? dr.pagoTipoCambio!
      : 1
    : resolveCurrencyRate(paymentDoc);
  const drCurrency = (dr.monedaDr || pCurrency).toUpperCase();
  const invCurrency = (targetDoc?.moneda || 'MXN').toUpperCase();
  const invTc = targetDoc ? resolveCurrencyRate(targetDoc) : 1;
  const hasInvForeignTc = invCurrency !== 'MXN' && invTc > 0;

  let paidMxn: number;
  if (drCurrency === 'MXN') {
    paidMxn = dr.impPagado;
  } else if (drCurrency === pCurrency) {
    const rate =
      pCurrency !== 'MXN' && hasExplicitPagoTc && pTc > 0
        ? pTc
        : invCurrency === drCurrency && hasInvForeignTc
          ? invTc
          : pTc;
    paidMxn = dr.impPagado * rate;
  } else if (dr.equivalenciaDr && dr.equivalenciaDr > 0) {
    paidMxn = (dr.impPagado / dr.equivalenciaDr) * pTc;
  } else if (singleRelatedDoc && paymentDoc.total > 0 && pCurrency === 'MXN') {
    paidMxn = paymentDoc.total;
  } else {
    paidMxn = dr.impPagado * invTc;
  }

  let paidOrig: number | undefined;
  if (invCurrency !== 'MXN') {
    if (drCurrency === invCurrency) {
      paidOrig = dr.impPagado;
    } else if (drCurrency === 'MXN' && pCurrency === invCurrency && dr.equivalenciaDr && dr.equivalenciaDr > 0) {
      paidOrig = dr.impPagado / dr.equivalenciaDr;
    } else {
      paidOrig = invTc > 0 ? paidMxn / invTc : 0;
    }
  }

  const effectiveTc =
    pCurrency !== 'MXN' && hasExplicitPagoTc && pTc > 0
      ? pTc
      : drCurrency === invCurrency && hasInvForeignTc
        ? invTc
        : 1;
  const paymentCurrency =
    pCurrency !== 'MXN' && hasExplicitPagoTc && pTc > 0
      ? pCurrency
      : drCurrency === invCurrency && hasInvForeignTc
        ? invCurrency
        : 'MXN';
  return { paidMxn, paidOrig, effectiveTc, paymentCurrency, drCurrency };
}

export function allocateCreditNoteEntries(
  doc: CfdiDocument,
  fechaPago: string,
  ppdByUuid: ReadonlyMap<string, CfdiDocument>,
  appliedMxnCentsByUuid: Map<string, number>,
  pushParcialidad: (targetUuid: string, entry: ParcialidadEntry) => void,
  cancelledInvoiceUuids?: ReadonlySet<string>
): void {
  const docCur = (doc.moneda || 'MXN').toUpperCase();
  const docRate = resolveCurrencyRate(doc);
  const rawDocs: CfdiRelatedDoc[] = doc.relatedDocs && doc.relatedDocs.length > 0
    ? doc.relatedDocs
    : doc.uuidRelacionado
      ? doc.uuidRelacionado
          .split(/[\s,;]+/)
          .map((u) => u.trim().toUpperCase())
          .filter(Boolean)
          .map((u): CfdiRelatedDoc => ({ idDocumento: u, numParcialidad: 0, impSaldoAnt: 0, impPagado: 0, impSaldoInsoluto: 0 }))
      : [];
  if (rawDocs.length === 0) return;

  const pushAllocated = (targetUuid: string, mxnCents: number, explicitOrig?: number) => {
    if (mxnCents <= 0) return;
    const targetDoc = ppdByUuid.get(targetUuid);
    const invCur = (targetDoc?.moneda || 'MXN').toUpperCase();
    const invRate = targetDoc ? resolveCurrencyRate(targetDoc) : 1;
    const paidOrig =
      explicitOrig !== undefined
        ? explicitOrig
        : invCur !== 'MXN'
          ? fromCents(Math.round(mxnCents / (docCur === invCur ? docRate : invRate)))
          : undefined;
    appliedMxnCentsByUuid.set(targetUuid, (appliedMxnCentsByUuid.get(targetUuid) ?? 0) + mxnCents);
    pushParcialidad(targetUuid, {
      paymentUuid: doc.uuid,
      fechaPago,
      numParcialidad: 0,
      impPagadoMxn: fromCents(mxnCents),
      impPagadoOrig: paidOrig,
      paymentTc: docRate,
      paymentCurrency: docCur,
      isCreditNote: true
    });
  };

  if (rawDocs.some((dr) => dr.impPagado > 0)) {
    for (const dr of rawDocs) {
      const targetUuid = (dr.idDocumento || '').trim().toUpperCase();
      if (!targetUuid || dr.impPagado <= 0 || cancelledInvoiceUuids?.has(targetUuid)) continue;
      const targetDoc = ppdByUuid.get(targetUuid);
      const drCur = (dr.monedaDr || docCur).toUpperCase();
      const drRate = drCur === docCur ? docRate : (targetDoc ? resolveCurrencyRate(targetDoc) : 1);
      const mxnCents = drCur === 'MXN' ? toCents(dr.impPagado) : Math.round(toCents(dr.impPagado) * drRate);
      const invCur = (targetDoc?.moneda || 'MXN').toUpperCase();
      pushAllocated(targetUuid, mxnCents, invCur !== 'MXN' && drCur === invCur ? dr.impPagado : undefined);
    }
    return;
  }

  const targetUuids = [...new Set(rawDocs.map((r) => (r.idDocumento || '').trim().toUpperCase()).filter((u) => Boolean(u) && !cancelledInvoiceUuids?.has(u)))];
  if (targetUuids.length === 0) return;
  const totalCreditMxnCents = Math.max(0, Math.round(toCents(doc.total) * docRate));
  if (totalCreditMxnCents <= 0) return;

  if (targetUuids.length === 1) {
    pushAllocated(targetUuids[0]!, totalCreditMxnCents);
    return;
  }

  const capacities = targetUuids.map((u) => {
    const inv = ppdByUuid.get(u);
    if (!inv) return 0;
    const origMxnCents = toCents(inv.total * resolveCurrencyRate(inv));
    return Math.max(0, origMxnCents - (appliedMxnCentsByUuid.get(u) ?? 0));
  });
  const totalCap = capacities.reduce((s, c) => s + c, 0);
  const allocs = new Array<number>(targetUuids.length).fill(0);

  if (totalCap > 0) {
    let assigned = 0;
    for (let i = 0; i < targetUuids.length; i += 1) {
      const share = Math.min(capacities[i]!, Math.floor((totalCreditMxnCents * capacities[i]!) / totalCap));
      allocs[i] = share;
      assigned += share;
    }
    let rem = totalCreditMxnCents - assigned;
    for (let i = 0; i < targetUuids.length && rem > 0; i += 1) {
      const room = Math.max(0, capacities[i]! - allocs[i]!);
      const add = Math.min(rem, room);
      allocs[i] = allocs[i]! + add;
      rem -= add;
    }
    if (rem > 0) allocs[targetUuids.length - 1] = allocs[targetUuids.length - 1]! + rem;
  } else {
    const base = Math.floor(totalCreditMxnCents / targetUuids.length);
    let rem = totalCreditMxnCents - base * targetUuids.length;
    for (let i = 0; i < targetUuids.length; i += 1) {
      allocs[i] = base + (rem > 0 ? 1 : 0);
      if (rem > 0) rem -= 1;
    }
  }

  for (let i = 0; i < targetUuids.length; i += 1) {
    pushAllocated(targetUuids[i]!, allocs[i]!);
  }
}

export interface CxcCxpBankMatchInfo {
  bankLineId: string;
  fecha: string;
  referencia: string;
  descripcion: string;
  amount: number;
  matchReason: 'MONTO_EXACTO' | 'RFC_O_NOMBRE';
}

export interface CxcCxpPartyStatementGroup {
  rfc: string;
  nombre: string;
  docCount: number;
  maxDaysPast: number;
  totalOriginalMxn: number;
  totalPagadoMxn: number;
  saldoInsolutoMxn: number;
  buckets: Record<CxcCxpAgingBucket, number>;
  documents: CxcCxpDocumentRow[];
}

export function groupCxcCxpByCounterparty(
  items: readonly CxcCxpDocumentRow[]
): CxcCxpPartyStatementGroup[] {
  const byParty = new Map<string, CxcCxpDocumentRow[]>();
  for (const row of items) {
    const rfcClean = row.rfc.trim().toUpperCase() || 'XAXX010101000';
    const isForeign = rfcClean === 'XEXX010101000' || rfcClean.startsWith('XEXX');
    const key = isForeign ? `${rfcClean}::${row.nombre.trim().toUpperCase()}` : rfcClean;
    const list = byParty.get(key) ?? [];
    list.push(row);
    byParty.set(key, list);
  }
  const groups: CxcCxpPartyStatementGroup[] = [];
  for (const docs of byParty.values()) {
    const bucketsCents: Record<CxcCxpAgingBucket, number> = { '0_30': 0, '31_60': 0, '61_90': 0, '90_PLUS': 0 };
    let maxDaysPast = 0;
    for (const d of docs) {
      bucketsCents[d.bucket] += toCents(d.saldoInsolutoMxn);
      if (d.daysPast > maxDaysPast) maxDaysPast = d.daysPast;
    }
    const sortedDocs = [...docs].sort((a, b) => a.fecha.localeCompare(b.fecha));
    const rfc = sortedDocs[0]?.rfc.trim().toUpperCase() || 'XAXX010101000';
    groups.push({
      rfc,
      nombre: sortedDocs[0]?.nombre ?? rfc,
      docCount: sortedDocs.length,
      maxDaysPast,
      totalOriginalMxn: fromCents(sumCents(sortedDocs.map((d) => d.totalOriginalMxn))),
      totalPagadoMxn: fromCents(sumCents(sortedDocs.map((d) => d.totalPagadoMxn))),
      saldoInsolutoMxn: fromCents(sumCents(sortedDocs.map((d) => d.saldoInsolutoMxn))),
      buckets: {
        '0_30': fromCents(bucketsCents['0_30']),
        '31_60': fromCents(bucketsCents['31_60']),
        '61_90': fromCents(bucketsCents['61_90']),
        '90_PLUS': fromCents(bucketsCents['90_PLUS'])
      },
      documents: sortedDocs
    });
  }
  return groups.sort((a, b) => b.saldoInsolutoMxn - a.saldoInsolutoMxn || b.maxDaysPast - a.maxDaysPast);
}

const GENERIC_RFCS = new Set(['XAXX010101000', 'XEXX010101000']);
const STOP_WORDS = new Set([
  'SA', 'DE', 'CV', 'SAPI', 'SRL', 'SC', 'AC', 'SAS', 'SOCIEDAD', 'ANONIMA', 'EMPRESA',
  'SERVICIOS', 'SERVICIO', 'COMERCIAL', 'COMERCIALIZADORA', 'MEXICO', 'MEXICANA', 'MEXICANO',
  'GRUPO', 'INDUSTRIAL', 'CONSULTORIA', 'CONSTRUCTORA', 'DISTRIBUIDORA', 'SOLUCIONES',
  'TECNOLOGIA', 'TECNOLOGIAS', 'SISTEMAS', 'CORPORATIVO', 'CORPORACION', 'INMOBILIARIA',
  'TRANSPORTES', 'LOGISTICA', 'INTERNACIONAL', 'NACIONAL', 'ASOCIADOS', 'CAPITAL', 'VARIABLE',
  'RESPONSABILIDAD', 'LIMITADA', 'CIVIL', 'PROMOTORA', 'INVERSION', 'INVERSIONES', 'DESARROLLO',
  'PRODUCTOS', 'VENTAS', 'COMPRAS', 'GENERAL', 'NORTE', 'CENTRO', 'BANCO', 'PAGOS', 'COBRO'
]);

function normalizeTextTokens(raw: string): string {
  return raw.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
}

export function findPossibleBankPaymentsForCxcCxp(
  items: readonly CxcCxpDocumentRow[],
  bankLines: readonly BankStatementLine[],
  mode: 'CXC' | 'CXP'
): Map<string, CxcCxpBankMatchInfo[]> {
  const result = new Map<string, CxcCxpBankMatchInfo[]>();
  const pendingLines = bankLines.filter((l) => !l.matchedMovementId);
  if (items.length === 0 || pendingLines.length === 0) return result;

  for (const doc of items) {
    const targetCents = toCents(doc.saldoInsolutoMxn);
    const origCents = toCents(doc.totalOriginalMxn);
    const rfcUpper = doc.rfc.trim().toUpperCase();
    const docDateIso = parseCalendarDate(doc.fecha).isoDate;
    const nameTokens = normalizeTextTokens(doc.nombre)
      .replace(/[^A-Z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 5 && !STOP_WORDS.has(t));

    const matches: CxcCxpBankMatchInfo[] = [];
    for (const line of pendingLines) {
      const lineDateIso = parseCalendarDate(line.fecha).isoDate;
      if (lineDateIso < docDateIso) continue;
      const bankAmt = mode === 'CXC' ? line.abonoBanco : line.cargoBanco;
      const bankCents = toCents(bankAmt);
      if (bankCents <= 0) continue;

      const exactAmt = Math.abs(bankCents - targetCents) <= 5 || Math.abs(bankCents - origCents) <= 5;
      const text = normalizeTextTokens(`${line.referencia} ${line.descripcion}`);
      const textHit =
        (!GENERIC_RFCS.has(rfcUpper) && rfcUpper.length >= 12 && text.includes(rfcUpper)) ||
        nameTokens.some((tok) => text.includes(tok));

      if (exactAmt || textHit) {
        matches.push({
          bankLineId: line.id,
          fecha: line.fecha,
          referencia: line.referencia,
          descripcion: line.descripcion,
          amount: bankAmt,
          matchReason: exactAmt ? 'MONTO_EXACTO' : 'RFC_O_NOMBRE'
        });
      }
    }
    if (matches.length > 0) {
      matches.sort((a, b) => {
        if (a.matchReason !== b.matchReason) return a.matchReason === 'MONTO_EXACTO' ? -1 : 1;
        return a.fecha.localeCompare(b.fecha);
      });
      result.set(doc.cfdiId, matches);
    }
  }
  return result;
}
