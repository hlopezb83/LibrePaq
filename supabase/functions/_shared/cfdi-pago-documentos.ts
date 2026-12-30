import type { ExplicitTaxAccum, RelatedPayment } from './cfdi-types.ts';
import { collectExplicitNodeTaxes, type PagoGroup, type PagoReader } from './cfdi-pago-impuestos.ts';

interface PaymentDetail extends RelatedPayment {
  fechaPago?: string;
  impuestosPago?: ExplicitTaxAccum;
}

export function leerDocumentosDePago<Node>(
  reader: PagoReader<Node>, pagoGroups: readonly PagoGroup<Node>[], moneda: string, baseExento: number
) {
  const { getAttr, numAttr, round2, findNodes } = reader;
  let hasInvalidPagoTc = false;
  const relatedDocs: PaymentDetail[] = [];
  let exentoDrFallback = 0;
  let noObjetoDrFallback = 0;
  let drImpPagadoSum = 0;
  for (const g of pagoGroups) {
    const start = relatedDocs.length;
    for (const dr of g.drNodes) {
      const idDocumento = getAttr(dr, 'IdDocumento').toUpperCase();
      if (!idDocumento) continue;
      const numParcialidad = Number.parseInt(getAttr(dr, 'NumParcialidad') || '1', 10) || 1;
      const impSaldoAnt = round2(numAttr(dr, 'ImpSaldoAnt'));
      const impPagado = round2(numAttr(dr, 'ImpPagado'));
      const impSaldoInsoluto = round2(numAttr(dr, 'ImpSaldoInsoluto'));
      const saldoInsolutoInconsistente =
        Math.abs((impSaldoAnt - impPagado) - impSaldoInsoluto) > 0.01;
      const monedaDr = getAttr(dr, 'MonedaDR').toUpperCase() || undefined;
      const rawEq = getAttr(dr, 'EquivalenciaDR') || getAttr(dr, 'TipoCambioDR');
      const parsedEq = rawEq ? parseFloat(rawEq) : NaN;
      const equivalenciaDr = Number.isFinite(parsedEq) && parsedEq > 0 ? parsedEq : undefined;
      const isInvalidMxnEq = Boolean(
        monedaDr === 'MXN' &&
          g.pagoMoneda !== 'MXN' &&
          (equivalenciaDr === undefined || Math.abs(equivalenciaDr - 1) < 1e-6)
      );
      const equivalenciaDrInvalida = Boolean(
        (monedaDr && monedaDr !== 'XXX' && monedaDr !== g.pagoMoneda && equivalenciaDr === undefined) ||
          isInvalidMxnEq
      );
      if (equivalenciaDrInvalida) hasInvalidPagoTc = true;
      // Se divide en moneda del documento antes de convertir a MXN. Si el DR ya
      // está en pesos y falta una equivalencia útil, se conserva el importe.
      const convert = monedaDr && monedaDr !== g.pagoMoneda && equivalenciaDr !== undefined && !isInvalidMxnEq;
      const paid = convert ? impPagado / equivalenciaDr : impPagado;
      const impInHeaderCur = moneda === 'MXN' && !isInvalidMxnEq ? paid * g.pagoTipoCambio : paid;
      drImpPagadoSum += impInHeaderCur;
      const objetoImpDr = getAttr(dr, 'ObjetoImpDR');
      if (objetoImpDr === '01') {
        noObjetoDrFallback += impInHeaderCur;
      } else if ((objetoImpDr === '03' || objetoImpDr === '04') && baseExento <= 0) {
        const exento = findNodes(dr, 'TrasladoDR').some(
          t => (getAttr(t, 'TipoFactorDR') || getAttr(t, 'TipoFactor')) === 'Exento'
        );
        if (!exento) exentoDrFallback += impInHeaderCur;
      }
      relatedDocs.push({
        idDocumento,
        numParcialidad,
        impSaldoAnt,
        impPagado,
        impSaldoInsoluto,
        ...(g.fechaPago ? { fechaPago: g.fechaPago } : {}),
        ...(monedaDr ? { monedaDr } : {}),
        ...(equivalenciaDr !== undefined ? { equivalenciaDr } : {}),
        ...(equivalenciaDrInvalida ? { equivalenciaDrInvalida: true } : {}),
        ...(saldoInsolutoInconsistente ? { saldoInsolutoInconsistente: true } : {}),
        ...(g.pagoMoneda !== 'MXN'
          ? { pagoMoneda: g.pagoMoneda, pagoTipoCambio: g.pagoTipoCambio }
          : {})
      });
    }
    const first = relatedDocs[start];
    if (reader.includePaymentTaxes && first && pagoGroups.length > 1) {
      const taxes = collectExplicitNodeTaxes(reader, [g], moneda);
      if (taxes.hasExplicit || taxes.isrRet || taxes.ivaRet) first.impuestosPago = taxes;
    }
  }
  return { relatedDocs, exentoDrFallback, noObjetoDrFallback, drImpPagadoSum, paridadInvalida: hasInvalidPagoTc };
}
