import type { CfdiDocument, TaxParametersRecord } from '../types';
import { SAFETY_BOUNDS } from '../sat-constants';
import { toCents } from './invariants-and-math';

export interface UsdMonetaryItemInput {
  total: number;
  saldoInsolutoUsd?: number;
  tipoCambio: number;
  direction: 'EMITIDO' | 'RECIBIDO';
  metodoPago?: 'PUE' | 'PPD';
  statusSat?: 'VIGENTE' | 'CANCELADO';
  tipoComprobante?: CfdiDocument['tipoComprobante'];
}

export function computeUsdPosition(parameters: TaxParametersRecord, usdCfdis: readonly UsdMonetaryItemInput[]) {
  const tcDof = parameters.tipoCambioDofCierre > 0 ? parameters.tipoCambioDofCierre : 19.85;
  let netUsdCents = 0;
  let bookMxnCents = 0;
  let grossUsdCents = 0;
  let grossBookMxnCents = 0;
  let validUsdCount = 0;
  const boundUsd = Math.min(usdCfdis.length, SAFETY_BOUNDS.MAX_BATCH_CFDI);

  for (let i = 0; i < boundUsd; i += 1) {
    const doc = usdCfdis[i];
    if (!doc) continue;
    if (doc.statusSat === 'CANCELADO') continue;
    if (doc.metodoPago !== undefined && doc.metodoPago !== 'PPD') continue;
    if (
      doc.tipoComprobante !== undefined &&
      doc.tipoComprobante !== 'I' &&
      doc.tipoComprobante !== 'E'
    ) {
      continue;
    }

    const creditNoteFlip = doc.tipoComprobante === 'E' ? -1 : 1;
    const sign = (doc.direction === 'EMITIDO' ? 1 : -1) * creditNoteFlip;
    const effectiveUsd = doc.saldoInsolutoUsd !== undefined ? doc.saldoInsolutoUsd : doc.total;
    const usdAmountCents = toCents(effectiveUsd);
    if (usdAmountCents <= 0) continue;
    const tcDoc = doc.tipoCambio > 0 ? doc.tipoCambio : 19.5;
    const mxnAmountCents = Math.round(usdAmountCents * tcDoc);
    netUsdCents += sign * usdAmountCents;
    bookMxnCents += sign * mxnAmountCents;
    grossUsdCents += Math.abs(usdAmountCents);
    grossBookMxnCents += Math.abs(mxnAmountCents);
    validUsdCount += 1;
  }

  const closingDofMxnCents = Math.round(netUsdCents * tcDof);
  const diffCambiariaCents = closingDofMxnCents - bookMxnCents;
  const tcPromedio =
    grossUsdCents > 0
      ? Number((grossBookMxnCents / grossUsdCents).toFixed(4))
      : Number(tcDof.toFixed(4));
  return {
    tcDof, netUsdCents, bookMxnCents, validUsdCount, closingDofMxnCents, diffCambiariaCents,
    tcPromedio
  };
}
