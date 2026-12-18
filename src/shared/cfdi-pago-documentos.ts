import type { CfdiRelatedDoc } from './types';
import { getAttr, round2, type XmlNode } from './cfdi-xml-nodes';
import { collectExplicitNodeTaxes, hasExentoTrasladoDr } from './cfdi-xml-pago-helpers';

type GrupoPago = {
  pNode: XmlNode | null;
  pagoMoneda: string;
  pagoTipoCambio: number;
  fechaPago: string | null;
  drNodes: XmlNode[];
};

export function leerDocumentosDePago(pagoGroups: readonly GrupoPago[], moneda: string, baseExento: number) {
  let hasInvalidPagoTc = false;
  const relatedDocs: CfdiRelatedDoc[] = [];
  let exentoDrFallback = 0;
  let noObjetoDrFallback = 0;
  let drImpPagadoSum = 0;
  for (const g of pagoGroups) {
    const start = relatedDocs.length;
    for (const dr of g.drNodes) {
      const idDocumento = getAttr(dr, 'IdDocumento').toUpperCase();
      if (!idDocumento) continue;
      const numParcialidad = Number.parseInt(getAttr(dr, 'NumParcialidad') || '1', 10) || 1;
      const impSaldoAnt = round2(parseFloat(getAttr(dr, 'ImpSaldoAnt') || '0') || 0);
      const impPagado = round2(parseFloat(getAttr(dr, 'ImpPagado') || '0') || 0);
      const impSaldoInsoluto = round2(parseFloat(getAttr(dr, 'ImpSaldoInsoluto') || '0') || 0);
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
      const hasValidDrEq =
        equivalenciaDr !== undefined &&
        !(monedaDr === 'MXN' && g.pagoMoneda !== 'MXN' && Math.abs(equivalenciaDr - 1) < 1e-6);
      const impInHeaderCur =
        moneda === 'MXN'
          ? monedaDr === 'MXN'
            ? g.pagoMoneda !== 'MXN' && hasValidDrEq
              ? (impPagado / equivalenciaDr!) * g.pagoTipoCambio
              : impPagado
            : (monedaDr || g.pagoMoneda) !== 'MXN'
              ? monedaDr === g.pagoMoneda || !monedaDr
                ? impPagado * g.pagoTipoCambio
                : hasValidDrEq
                  ? (impPagado / equivalenciaDr!) * g.pagoTipoCambio
                  : impPagado * g.pagoTipoCambio
              : impPagado
          : monedaDr && monedaDr !== g.pagoMoneda && hasValidDrEq
            ? impPagado / equivalenciaDr!
            : impPagado;
      drImpPagadoSum += impInHeaderCur;
      const objetoImpDr = getAttr(dr, 'ObjetoImpDR');
      if (objetoImpDr === '01') {
        noObjetoDrFallback += impInHeaderCur;
      } else if ((objetoImpDr === '03' || objetoImpDr === '04') && baseExento <= 0 && !hasExentoTrasladoDr(dr)) {
        exentoDrFallback += impInHeaderCur;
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
    if (first && pagoGroups.length > 1) {
      const taxes = collectExplicitNodeTaxes([g], moneda);
      if (taxes.hasExplicit || taxes.isrRet || taxes.ivaRet) first.impuestosPago = taxes;
    }
  }
  return { relatedDocs, exentoDrFallback, noObjetoDrFallback, drImpPagadoSum, paridadInvalida: hasInvalidPagoTc };
}
